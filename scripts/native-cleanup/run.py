"""Pinned startup cleanup logic and original GoogleTest methods with inert fixtures."""

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
SHIELDS = "components/brave_shields/core/browser/brave_shields_settings_service"
STORAGE = "components/ephemeral_storage/ephemeral_storage_service"
SUITES = {
    SHIELDS: ("BraveShieldsSettingsServiceShredFeatureTest", [
        "GetUrlsWithAutoShredMode", "GetUrlsWithAutoShredModeSkipsDefault"]),
    STORAGE: ("EphemeralStorageServiceAutoShredForgetFirstPartyTest", [
        "CleanupOnStartupUrlsFromDelegate", "CleanupOnStartupDoesntCleanupDelegateUrlTwice",
        "CleanupOnStartupIgnoresInvalidDelegateUrls"]),
}
LIMITATIONS = (
    "Release methods and original GoogleTest cases with synthetic HTTPS hosts, in-memory "
    "settings and preferences, mocked cleanup calls and a manual startup callback. "
    "No real profile, timers, data deletion, Android preview or browser startup."
)


def load_sources(root):
    sources = {}
    for path, expected in json.loads((HERE / "pins.json").read_text()).items():
        data = (root / path).read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f"Unreviewed source bytes in {path}")
        sources[path] = data.decode("utf-8")
    return sources


def extract(text, start, end="\n}"):
    if text.count(start) != 1:
        raise ValueError("Expected one reviewed definition")
    pos = text.index(start)
    return text[pos:text.index(end, pos) + len(end)]


def assemble(sources):
    shields = sources[SHIELDS + ".cc"]
    storage = sources[STORAGE + ".cc"]
    parts = [
        '#include "adapters.h"',
        "namespace brave_shields {",
        extract(shields, "void BraveShieldsSettingsService::SetDefaultAutoShredMode("),
        extract(shields, "void BraveShieldsSettingsService::SetAutoShredMode("),
        extract(shields, "std::vector<GURL> BraveShieldsSettingsService::GetUrlsWithAutoShredMode("),
        "}",
        "namespace ephemeral_storage {",
        extract(storage, "std::optional<std::pair<GURL, content::StoragePartitionConfig>>\n"
                        "GetFirstPartyStorageURLAndStoragePartitionConfig("),
        extract(storage, "void CleanupFirstPartyStorageAreaAndBrowsingHistory("),
        extract(storage, "void EphemeralStorageService::CleanupOnStartup()"),
        extract(sources[STORAGE + "_unittest.cc"], "class ScopedVerifyAndClearExpectations {", "\n};"),
        "}",
    ]
    expected = {}
    for base, (suite, names) in SUITES.items():
        path = base + "_unittest.cc"
        text = sources[path]
        if base == STORAGE:
            parts.append("namespace ephemeral_storage {")
        for name in names:
            header, = re.findall(rf"^TEST_F\({suite},\s*{name}\) \{{", text, re.M)
            line = text.count("\n", 0, text.index(header)) + 1
            parts.extend([f'#line {line} "{path}"', extract(text, header)])
            expected[f"{suite}.{name}"] = path
        if base == STORAGE:
            parts.append("}")
    return "\n".join(parts), expected


def parse_results(xml, expected, exit_code):
    root = ET.parse(xml).getroot()
    if root.tag != "testsuites" or int(root.attrib["tests"]) != len(expected):
        raise ValueError("Unexpected cleanup test inventory")
    results = []
    seen = set()
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        if name in seen or name not in expected or case.get("file") != expected[name]:
            raise ValueError("Unexpected cleanup test result")
        seen.add(name)
        passed = case.get("status") == "run" and case.get("result") == "completed" and not len(case)
        results.append({"path": expected[name], "name": name, "status": "passed" if passed else "failed"})
    if seen != set(expected):
        raise ValueError("Missing cleanup test")
    clean = exit_code == 0 and all(root.get(k) == "0" for k in ("errors", "failures", "disabled"))
    clean = clean and all(case["status"] == "passed" for case in results)
    return {"status": "passed" if clean else "failed", "results": results, "limitations": LIMITATIONS}


def run(root):
    code, expected = assemble(load_sources(root))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "cases.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), "cases.cc", "-o", "cases",
                        "-lgmock", "-lgtest_main", "-lgtest", "-pthread"],
                       cwd=work, env=env, timeout=120, check=True)
        proc = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                              cwd=work, env=env, timeout=30)
        return parse_results(work / "cases.xml", expected, proc.returncode)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    result = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        result = run(source)
    finally:
        (output / "cleanup-results.json").write_text(json.dumps(result, indent=2) + "\n")
    if result["status"] != "passed":
        sys.exit(1)
