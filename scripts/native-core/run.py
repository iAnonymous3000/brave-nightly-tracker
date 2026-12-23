"""Offline C++ tests from reviewed release sources. See README.md for scope."""

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
NEWS = "components/brave_news/browser/"
WAYBACK = "components/brave_wayback_machine/brave_wayback_machine_utils"
SYNC = "components/sync/base/"
LIMITATIONS = (
    "Standalone C++ GoogleTests with compatibility adapters. News uses synthetic "
    "Mojo values, time and seeded random inputs. Sync covers type metadata and "
    "name/list mapping and the per-type preference registration loop with an in-memory "
    "boolean store and a reduced fixture. Wayback covers HTTP status decisions only. "
    "No browser, network, profile, sync service, encryption or UI was exercised."
)


def load_sources(root):
    pins = json.loads((HERE / "pins.json").read_text())
    sources = {}
    for path, expected in pins.items():
        raw = (root / path).read_bytes()
        if hashlib.sha256(raw).hexdigest() != expected:
            raise ValueError(f"Unreviewed bytes in {path}")
        sources[path] = raw.decode("utf-8")
    return sources


def blob_id(text):
    raw = text.encode()
    return hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()


def patched(sources, name, prefix=SYNC):
    """Apply only the reviewed single-file hunks, checking both Git blob IDs."""
    original = sources["chromium/" + prefix + name]
    diff = sources["patches/" + prefix.replace("/", "-") + name + ".patch"]
    before, after = re.search(r"^index (\w+)\.\.(\w+) ", diff, re.M).groups()
    if blob_id(original) != before:
        raise ValueError(f"Unexpected Chromium base for {name}")
    lines = original.splitlines(keepends=True)
    for block in reversed(diff.split("\n@@ ")[1:]):
        header, content = block.split("\n", 1)
        line = int(header.split(",")[0][1:]) - 1
        body = content.splitlines(keepends=True)
        old = [s[1:] for s in body if s.startswith((" ", "-"))]
        new = [s[1:] for s in body if s.startswith((" ", "+"))]
        # A hunk boundary consumes its preceding line break.
        if old and not old[-1].endswith("\n"):
            old[-1] += "\n"
        if new and not new[-1].endswith("\n"):
            new[-1] += "\n"
        if lines[line:line + len(old)] != old:
            raise ValueError(f"Patch context mismatch for {name}")
        lines[line:line + len(old)] = new
    output = "".join(lines)
    if blob_id(output) != after:
        raise ValueError(f"Unexpected patched Chromium source for {name}")
    return output


def section(text, start, stop=None):
    """Take a literal interval from the pinned source without rewriting its body."""
    begin = text.index(start)
    end = text.index(stop, begin) if stop else len(text)
    return text[begin:end]


def sync_parts(sources):
    # Use Brave's real overlay macros around the Chromium definitions.
    data = patched(sources, "data_type.cc")
    data_h = patched(sources, "data_type.h")
    select = patched(sources, "user_selectable_type.cc")
    select_h = patched(sources, "user_selectable_type.h")
    overlay = sources["chromium_src/" + SYNC + "data_type.cc"]
    names = sources["chromium_src/" + SYNC + "user_selectable_type.cc"]
    fixture = sources["chromium/" + SYNC + "user_selectable_type_unittest.cc"]
    yield '#include "sync_adapters.h"'
    yield section(data_h, "namespace syncer {", "// LINT.ThenChange(")
    yield "}"
    yield section(select_h, "namespace syncer {", "#if BUILDFLAG(IS_CHROMEOS)")
    yield "}"

    # Field IDs aren't read by these functions. Retain the unmodified metadata
    # table and supply only symbolic constants for the unused protobuf fields.
    table = section(data, "namespace syncer {", "constexpr const DataTypeInfo&")
    fields = sorted(set(re.findall(r"sync_pb::EntitySpecifics::\s*(\w+)", table)))
    yield "namespace sync_pb { struct EntitySpecifics { enum { " + ", ".join(fields) + " }; }; }"
    yield section(overlay, "#define Encryptable", "#include <components")
    yield table
    yield "}"
    yield section(data, "DataTypeSet UserTypes() {", "std::string_view DataTypeToDebugString")
    yield "}"
    yield section(overlay, "#undef LowPriority")
    # Used only to format diagnostic messages on assertion failures.
    yield """
    namespace syncer {
    std::string DataTypeToDebugString(DataType v) { return std::to_string(int(v)); }
    std::string DataTypeSetToDebugString(DataTypeSet set) {
      std::string s;
      for (auto v : set) s += DataTypeToDebugString(v) + " ";
      return s;
    }
    }
    """
    yield section(names, "constexpr char kAIChat", "#include")
    yield section(select, "namespace syncer {", "std::string UserSelectableTypeSetToString")
    yield section(select, "DataTypeSet UserSelectableTypeToAllDataTypes", "#if BUILDFLAG(IS_CHROMEOS)")
    yield "}"
    yield section(fixture, "namespace syncer {", "TEST_F(")
    yield "} }"


def pref_parts(sources):
    prefs = patched(sources, "sync_prefs.cc", "components/sync/service/")
    yield section(sources["chromium/" + SYNC + "pref_names.h"], "namespace syncer::prefs {",
                  "#endif  // COMPONENTS_SYNC_BASE_PREF_NAMES_H_")
    yield section(sources["chromium_src/" + SYNC + "pref_names.h"],
                  "namespace syncer::prefs::internal", "#endif")
    yield "namespace syncer {"
    yield section(prefs, "const char* SyncPrefs::GetPrefNameForTypeForTesting(",
                  "void SyncPrefs::SetTypeDisabledByPolicy(")
    yield section(prefs, "void SyncPrefs::RegisterTypeSelectedPref(",
                  "bool SyncPrefs::IsLocalSyncEnabled()")
    # Scope the fixture to Chromium's actual loop registering each selected type.
    register = section(prefs, "void SyncPrefs::RegisterProfilePrefs(", "#if BUILDFLAG")
    yield register.split("{", 1)[0] + "{"
    yield section(register, "for (UserSelectableType type : UserSelectableTypeSet::All())")
    yield "} }"


def assemble(sources):
    expected = {}
    parts = ['#include "adapters.h"']

    def tests(path, code, count):
        cases = re.findall(r"^TEST(?:_F)?\((\w+),\s*(\w+)\)", code, re.M)
        if len(cases) != count:
            raise ValueError(f"Unexpected case count in {path}")
        for suite, case in cases:
            key = f"{suite}.{case}"
            if key in expected:
                raise ValueError(f"Duplicate case {key}")
            expected[key] = path
        line = sources[path][:sources[path].index(code)].count("\n") + 1
        parts.extend([f'#line {line} "{path}"', code, '#line 1 "standalone.cc"'])

    for stem, count in [("feed_sampling", 5), ("feed_generation_info", 8)]:
        path = NEWS + stem
        parts.append(section(sources[path + ".h"], "namespace brave_news {", "#endif"))
        parts.append(section(sources[path + ".cc"], "namespace brave_news {"))
        test = path + "_unittest.cc"
        tests(test, section(sources[test], "namespace brave_news {"), count)

    parts.extend([
        "namespace net { enum HttpStatusCode {",
        "#define HTTP_STATUS_ENUM_VALUE(label, number, reason) HTTP_##label = number,",
        sources["chromium/net/http/http_status_code_list.h"],
        "#undef HTTP_STATUS_ENUM_VALUE",
        "}; }",
        section(sources[WAYBACK + ".cc"], "bool ShouldCheckWaybackMachine(", "GURL Fixup"),
    ])
    path = WAYBACK + "_unittest.cc"
    tests(path, section(sources[path], "TEST(BraveWaybackMachineUtilsTest, ShouldCheck",
                        "TEST(BraveWaybackMachineUtilsTest, Fixup"), 2)

    parts.extend(sync_parts(sources))
    for stem in ["data_type", "user_selectable_type"]:
        path = "chromium_src/" + SYNC + stem + "_unittest.cc"
        tests(path, section(sources[path], "namespace syncer {"), 8)
    parts.extend(pref_parts(sources))
    path = "chromium_src/components/sync/service/sync_prefs_unittest.cc"
    tests(path, section(sources[path], "namespace syncer {"), 3)
    return "\n".join(parts), expected


def parse_results(path, expected, exit_code):
    root = ET.parse(path).getroot()
    if root.tag != "testsuites" or int(root.attrib["tests"]) != len(expected):
        raise ValueError("GoogleTest case count mismatch")
    seen = set()
    results = []
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        if name not in expected or name in seen or case.get("file") != expected[name]:
            raise ValueError(f"Unexpected GoogleTest identity {name}")
        seen.add(name)
        if case.find("failure") is not None or case.find("error") is not None:
            status = "failed"
        elif case.get("status") != "run" or case.get("result") != "completed" or len(case):
            status = "skipped"
        else:
            status = "passed"
        results.append({"path": expected[name], "name": name, "status": status})
    if seen != set(expected):
        raise ValueError("Incomplete GoogleTest inventory")
    passed = (exit_code == 0 and all(root.get(k) == "0" for k in ("failures", "errors", "disabled"))
              and all(row["status"] == "passed" for row in results))
    return {"status": "passed" if passed else "failed", "results": results,
            "limitations": LIMITATIONS}


def run(source):
    code, expected = assemble(load_sources(source))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "cases.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(
            ["/usr/bin/g++-13", "-std=c++20", "-I", str(HERE), "cases.cc",
             "-o", "cases", "-lgtest_main", "-lgtest", "-pthread"],
            cwd=work, env=env, timeout=120, check=True,
        )
        proc = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                              cwd=work, env=env, timeout=30)
        return parse_results(work / "cases.xml", expected, proc.returncode)


if __name__ == "__main__":
    source_root, output_root = map(Path, sys.argv[1:])
    report = output_root / "core-results.json"
    result = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        result = run(source_root)
    finally:
        report.write_text(json.dumps(result, indent=2) + "\n")
    sys.exit(0 if result["status"] == "passed" else 1)
