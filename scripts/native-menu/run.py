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
BASE = "browser/android/selection/brave_selection_popup_extra_items"
TEST = BASE + "_unittest.cc"
FOLDER = "chrome/browser/android/selection/"
DELEGATE = "chrome_selection_dropdown_menu_delegate.cc"
LIMITATIONS = (
    "Unmodified release GoogleTests and menu-selection methods. Synthetic frame, "
    "feature switches and a single extension command. No Android UI, real "
    "extension discovery, execution, printing or DevTools process."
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


def patched(sources, name=DELEGATE, prefix=FOLDER):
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


def assemble(sources):
    """Only literal production methods and the complete reviewed GoogleTest fixture."""
    original = sources[TEST]
    fixture = section(original, "namespace {")
    methods = re.findall(r"^TEST_F\((\w+),\s*(\w+)\)", fixture, re.M)
    expected = {f"{suite}.{name}": TEST for suite, name in methods}
    if len(methods) != 3 or len(expected) != 3:
        raise ValueError("Unexpected selection case count")
    text = patched(sources)
    selection = section(text, "std::unique_ptr<ui::MenuModel>\nChromeSelectionDropdownMenuDelegate::GetSelectionPopupExtraItems(",
                        "void ChromeSelectionDropdownMenuDelegate::OnShowSelectionPopup(")
    line = original[:original.index(fixture)].count("\n") + 1
    return "\n".join([
        '#include "bindings.h"',
        section(sources[BASE + ".h"], "namespace brave {", "#endif  // BRAVE_BROWSER_ANDROID_SELECTION_"),
        section(sources[BASE + ".cc"], "namespace brave {"),
        "namespace android {", selection, "}",
        f'#line {line} "{TEST}"', fixture,
    ]), expected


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
    report = output_root / "menu-results.json"
    result = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        result = run(source_root)
    finally:
        report.write_text(json.dumps(result, indent=2) + "\n")
    sys.exit(0 if result["status"] == "passed" else 1)
