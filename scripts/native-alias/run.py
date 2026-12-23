"""One filename-only GoogleTest. No Windows initialization or platform calls."""

import hashlib
import json
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = "browser/brave_vpn/win/brave_vpn_wireguard_service/service/wireguard_firewall"
TEST = BASE + "_unittest.cc"
SUITE = "WireguardFirewallWinTest"
CASE = "GetTunnelInterfaceAlias"
LIMITATIONS = (
    "Only the original interface alias filename test using Chromium's Windows path methods "
    "on synthetic strings. No OS services, firewall, LAN policy or tunnel behavior."
)


def load_sources(root):
    sources = {}
    for path, expected in json.loads((HERE / "pins.json").read_text()).items():
        raw = (root / path).read_bytes()
        if hashlib.sha256(raw).hexdigest() != expected:
            raise ValueError("Unreviewed alias input")
        sources[path] = raw.decode("utf-8")
    return sources


def block(text, start):
    if text.count(start) != 1:
        raise ValueError("Ambiguous alias definition")
    pos = text.index(start)
    return text[pos:text.index("\n}", pos) + 2]


def assemble(sources):
    path = sources["chromium/base/files/file_path.cc"]
    header = sources["chromium/base/files/file_path.h"]
    test = sources[TEST]
    case = block(test, f"TEST_F({SUITE}, {CASE})")
    line = test.count("\n", 0, test.index(case)) + 1
    return "\n".join([
        '#include "strings.h.inc"',
        "struct FilePath { using CharType = wchar_t; using StringType = std::wstring; "
        "using StringViewType = std::wstring_view; StringType path_;",
        header[header.index("  static constexpr CharType kSeparators[]"):
               header.index("  static constexpr CharType kExtensionSeparator")].rstrip(),
        next(s for s in header.splitlines() if "static constexpr CharType kExtensionSeparator" in s),
        next(s for s in header.splitlines() if "const StringType& value() const" in s),
        "explicit FilePath(StringViewType); FilePath BaseName() const; StringType Extension() const;"
        "FilePath RemoveExtension() const; static bool IsSeparator(CharType);"
        "static span<const CharType> SeparatorsAsSpan(); void StripTrailingSeparatorsInternal(); };",
        path[path.index("using StringType = FilePath::StringType;"):path.index("namespace {", path.index("using StringType = FilePath::StringType;"))],
        path[path.index("const char* const kCommonDoubleExtensionSuffixes"):path.index("// If this FilePath contains a drive")],
        *[block(path, mark) for mark in (
            "StringViewType::size_type FindDriveLetter(", "StringType::size_type FinalExtensionSeparatorPosition(",
            "StringType::size_type ExtensionSeparatorPosition(", "FilePath::FilePath(StringViewType path)",
            "span<const FilePath::CharType> FilePath::SeparatorsAsSpan()", "bool FilePath::IsSeparator(",
            "void FilePath::StripTrailingSeparatorsInternal()", "FilePath FilePath::BaseName() const",
            "StringType FilePath::Extension() const", "FilePath FilePath::RemoveExtension() const")],
        "}  // namespace base",
        block(sources[BASE + ".cc"], "std::wstring GetTunnelInterfaceAlias("),
        f"class {SUITE} : public testing::Test {{}};",
        f'#line {line} "{TEST}"', case,
    ])


def receipt(xml, code):
    root = ET.parse(xml).getroot()
    case, = root.findall("./testsuite/testcase")
    if (root.tag != "testsuites" or root.get("tests") != "1" or case.get("file") != TEST
            or case.get("classname") != SUITE or case.get("name") != CASE):
        raise ValueError("Unexpected alias result")
    clean = (code == 0 and all(root.get(k) == "0" for k in ("errors", "failures", "disabled"))
             and case.get("status") == "run" and case.get("result") == "completed" and not len(case))
    status = "passed" if clean else "failed"
    return {"status": status, "limitations": LIMITATIONS,
            "results": [{"path": TEST, "name": SUITE + "." + CASE, "status": status}]}


def run(root):
    code = assemble(load_sources(root))
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        (work / "cases.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": temp, "TMPDIR": temp, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), "cases.cc", "-o", "cases",
                        "-lgtest_main", "-lgtest", "-pthread"],
                       cwd=work, env=env, timeout=120, check=True)
        result = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                                cwd=work, env=env, timeout=30)
        return receipt(work / "cases.xml", result.returncode)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    report = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        report = run(source)
    finally:
        (output / "alias-results.json").write_text(json.dumps(report, indent=2) + "\n")
    if report["status"] != "passed":
        sys.exit(1)
