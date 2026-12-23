"""Pinned standalone GoogleTests over disposable in-memory strings only."""

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
ANDROID = "browser/password_manager/android/"
CHROMIUM = "chromium/components/password_manager/core/browser/"
KEY = CHROMIUM + "password_store/stored_credential"
FLAG_TEST = "chromium_src/components/password_manager/core/browser/features/brave_account_storage_flag_unittest.cc"
LIMITATIONS = (
    "Standalone Android migration logic with synthetic strings, two in-memory "
    "vectors, a sequential queue, mock sync delegates and mock bridge collaborators. No profile, "
    "persistent storage, login, cryptography, sync service or Android runtime."
)


def read_sources(root):
    sources = {}
    for path, digest in json.loads((HERE / "pins.json").read_text()).items():
        raw = (root / path).read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError("Unreviewed dependency " + path)
        sources[path] = raw.decode("utf-8")
    return sources


def blob_id(text):
    raw = text.encode("utf-8")
    return hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()


def patched(sources, name):
    """Verify and apply the release's single Android-specific Chromium hunk."""
    original = sources[CHROMIUM + name + ".cc"]
    patch = sources["patches/components-password_manager-core-browser-" + name.replace("/", "-") + ".cc.patch"]
    before, after = re.search(r"^index (\w+)\.\.(\w+) ", patch, re.M).groups()
    if blob_id(original) != before:
        raise ValueError("Unexpected Chromium input")
    hunk = patch.split("\n@@ ", 1)[1].split("\n", 1)[1].splitlines(keepends=True)
    context = "".join(line[1:] for line in hunk if line.startswith((" ", "-")))
    revised = "".join(line[1:] for line in hunk if line.startswith((" ", "+")))
    patched = original.replace(context, revised)
    if blob_id(patched) != after:
        raise ValueError("Unexpected patched source")
    return patched


def storage_decision(sources):
    return section(patched(sources, "features/password_manager_features_util"),
                   "namespace password_manager::features_util {",
                   "PasswordAccountStorageUserState Compute") + "}"


def section(text, start, stop=None):
    begin = text.index(start)
    return text[begin:text.index(stop, begin) if stop else len(text)]


def sync_parts(sources):
    yield '#include "sync_fixture.h"'
    base = sources["chromium/components/sync/service/data_type_controller.cc"]
    # Use the actual Chromium constructor, populated-delegate path, map lookup
    # and dispatch. The fixture always supplies both delegates.
    yield "namespace syncer {"
    yield section(base, "DataTypeController::DataTypeController(", "} else {")
    yield "} else { std::abort(); } }"
    yield section(base, "void DataTypeController::LoadModels(",
                  "std::unique_ptr<DataTypeActivationResponse> DataTypeController::Connect()")
    yield "}"
    prefix = CHROMIUM + "sync/password_data_type_controller"
    yield section(sources[prefix + ".h"], "namespace password_manager {", "#endif")
    yield section(patched(sources, "sync/password_data_type_controller"), "namespace password_manager {")
    yield section(sources[prefix + "_unittest.cc"], "namespace password_manager {",
                  "#if BUILDFLAG(IS_ANDROID)")
    yield "} }"
    yield "namespace password_manager {"
    bridge = patched(sources, "sync/password_sync_bridge")
    yield section(bridge, "void PasswordSyncBridge::ApplyDisableSyncChanges(",
                  "sync_pb::EntitySpecifics\nPasswordSyncBridge::TrimAllSupportedFields")
    fixture = sources[CHROMIUM + "sync/password_sync_bridge_unittest.cc"]
    yield section(fixture, "constexpr char kSignonRealm1[]", "\n")
    yield section(fixture, "class PasswordSyncBridgeAccountStoreTest :", "TEST_F(")
    yield "}"


def assemble(sources):
    parts = [
        '#include "fixture.h"',
        section(sources["components/brave_sync/features.cc"], "namespace brave_sync::features {"),
        "namespace password_manager {",
        section(sources[KEY + ".h"], "inline auto StoredCredentialUniqueKey(", "using BackendLogins"),
        section(sources[KEY + ".cc"], "bool AreStoredCredentialUniqueKeysEqual(", "std::optional<"),
        "}",
        '#include "store.h"',
        storage_decision(sources),
    ]
    tests = [(FLAG_TEST, 2)]
    for stem, count in [
        ("brave_account_to_profile_password_migration", 16),
        ("brave_wipe_model_upon_sync_disabled_behavior", 1),
    ]:
        for suffix in [".h", ".cc"]:
            path = ANDROID + stem + suffix
            parts.append(section(sources[path], "namespace brave_password_manager {",
                                 "#endif" if suffix == ".h" else None))
        tests.append((ANDROID + stem + "_unittest.cc", count))
    parts.extend(sync_parts(sources))
    for stem in ["password_data_type_controller", "password_sync_bridge"]:
        tests.append(("chromium_src/components/password_manager/core/browser/sync/" +
                      stem + "_unittest.cc", 2))
    expected = {}
    for path, count in tests:
        text = sources[path]
        if "/sync/" in path:
            body = section(text, "#if BUILDFLAG(IS_ANDROID)")
        else:
            body = section(text, "namespace brave_password_manager {")
        line = text[:text.index(body)].count("\n") + 1
        parts.extend([f'#line {line} "{path}"', body])
        names = re.findall(r"^TEST(?:_F)?\((\w+),\s*(\w+)\)", body, re.M)
        if len(names) != count:
            raise ValueError("Unexpected inventory in " + path)
        for suite, name in names:
            key = suite + "." + name
            if key in expected:
                raise ValueError("Duplicate test " + key)
            expected[key] = path
    return {"cases.cc": "\n".join(parts)}, expected


def parse(path, expected, returncode):
    root = ET.parse(path).getroot()
    if root.tag != "testsuites" or int(root.attrib["tests"]) != len(expected):
        raise ValueError("Unexpected test count")
    remaining = dict(expected)
    results = []
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        if name not in remaining or case.get("file") != remaining.pop(name):
            raise ValueError("Unrecognized or duplicate case " + name)
        if case.find("failure") is not None or case.find("error") is not None:
            status = "failed"
        elif case.get("status") != "run" or case.get("result") != "completed" or len(case):
            status = "skipped"
        else:
            status = "passed"
        results.append({"name": name, "path": expected[name], "status": status})
    if remaining:
        raise ValueError("Incomplete receipt")
    passed = (returncode == 0 and all(root.get(k) == "0" for k in ("failures", "errors", "disabled"))
              and all(item["status"] == "passed" for item in results))
    return {"status": "passed" if passed else "failed", "results": results,
            "limitations": LIMITATIONS}


def run(source):
    units, expected = assemble(read_sources(source))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        for path, code in units.items():
            (work / path).write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), *units,
                        "-o", "cases", "-lgtest_main", "-lgmock", "-lgtest", "-pthread"],
                       cwd=work, env=env, check=True, timeout=150)
        result = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                                cwd=work, env=env, timeout=30)
        return parse(work / "cases.xml", expected, result.returncode)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    report = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        report = run(source)
    finally:
        (output / "profile-results.json").write_text(json.dumps(report, indent=2) + "\n")
    sys.exit(0 if report["status"] == "passed" else 1)
