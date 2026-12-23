"""Toolbar icon component probes. Never issue a browser-test receipt."""

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
TEST = "browser/ui/views/download/bubble/download_toolbar_ui_controller_browsertest.cc"
VIEWS = "chrome/browser/ui/views/"
CONTROLLER = VIEWS + "download/bubble/download_toolbar_ui_controller.cc"
BUTTON = VIEWS + "toolbar/pinned_action_toolbar_button.cc"
BASE = VIEWS + "toolbar/toolbar_button.cc"
SUITE = "DownloadToolbarInsecureIconTest"
CASES = {
    "InsecureDownloadIcon": "download-status-icon",
    "InsecureDownloadIconOnButtonCreated": "download-recreated-button",
    "InsecureDownloadColorSurvivesEngagedIconUpdate": "download-engaged-color",
}
LIMITATIONS = (
    "Component checks using the original icon assertions, Brave hooks and patched Chromium "
    "methods. Synthetic actions, colors and synchronous toolbar lifecycle. No downloads, "
    "browser, rendering or full in-process test execution."
)


def load_sources(root):
    sources = {}
    for path, expected in json.loads((HERE / "pins.json").read_text()).items():
        raw = (root / path).read_bytes()
        if hashlib.sha256(raw).hexdigest() != expected:
            raise ValueError(f"Unreviewed source in {path}")
        sources[path] = raw.decode("utf-8")
    return sources


def blob(text):
    raw = text.encode()
    return hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()


def patched(sources, path):
    text = sources["chromium/" + path]
    diff = sources["patches/" + path.replace("/", "-") + ".patch"]
    ids, = re.findall(r"^index ([0-9a-f]{40})\.\.([0-9a-f]{40}) ", diff, re.M)
    if blob(text) != ids[0]:
        raise ValueError("Chromium input blob mismatch")
    lines = text.splitlines(keepends=True)
    blocks = re.split(r"(?=^@@ -)", diff, flags=re.M)[1:]
    for block in reversed(blocks):
        head, body = block.split("\n", 1)
        start = int(head[4:].split(",")[0]) - 1
        before = [line[1:] for line in body.splitlines(True) if line.startswith((" ", "-"))]
        after = [line[1:] for line in body.splitlines(True) if line.startswith((" ", "+"))]
        if start < 0 or lines[start:start + len(before)] != before:
            raise ValueError("Patch context mismatch")
        lines[start:start + len(before)] = after
    result = "".join(lines)
    if not blocks or blob(result) != ids[1]:
        raise ValueError("Patched blob mismatch")
    return result


def methods(text, prefix, names):
    result = []
    for name in names:
        start, = re.finditer(r"^void " + prefix + name + r"\(", text, re.M)
        result.append(text[start.start():text.index("\n}", start.end()) + 2])
    return "\n".join(result)


def assemble(sources):
    tests = sources[TEST]
    original = tests[tests.index("IN_PROC_BROWSER_TEST_F("):]
    if re.findall(r"^IN_PROC_BROWSER_TEST_F\(" + SUITE + r",\s*(\w+)\)", original, re.M) != list(CASES):
        raise ValueError("Unexpected icon test inventory")
    line = tests.count("\n", 0, tests.index(original)) + 1
    toolbar = patched(sources, BUTTON)
    base = sources["chromium_src/" + BASE]
    header = sources["chromium_src/" + BASE[:-2] + "h"]
    display = sources["chromium_src/" + CONTROLLER]
    action = sources["chromium_src/" + BUTTON]
    return "\n".join([
        '#include "bindings.h"',
        "struct ToolbarButton : ToolbarButton_ChromiumImpl {",
        header[header.index("  void SetIconEnabledColorsOverride"):header.index("  // ToolbarButton_ChromiumImpl overrides:")],
        "  std::optional<SkColor> icon_enabled_colors_override_; void UpdateIcon() override; };",
        tests[tests.index("class FakeDownloadBubbleUpdateService"):tests.index("std::unique_ptr<KeyedService>")],
        '#include "fixture.h"',
        methods(patched(sources, BASE), "ToolbarButton_ChromiumImpl::",
                ["SetVectorIcon", "SetVectorIcons", "UpdateIcon", "UpdateIconsWithStandardColors", "UpdateIconsWithColors"]),
        base[base.index("bool ToolbarButton_ChromiumImpl::HasVectorIcons"):base.index("ToolbarButton::~ToolbarButton")],
        methods(base, "ToolbarButton::", ["UpdateIcon"]),
        methods(action, "", ["BraveUpdateInsecureIconColor"]),
        methods(toolbar, "PinnedActionToolbarButton::", ["UpdateIcon", "SetEngagedIndicatorStyle", "SetActionEngaged"]),
        methods(toolbar, "PinnedActionToolbarButtonActionViewInterface::", ["ActionItemChangedImpl"]),
        display[display.index("SkColor GetIconColor"):display.index("void UpdateIcon_BraveImpl")],
        display[display.rindex("void UpdateIcon_BraveImpl"):display.rindex("}  // namespace")],
        methods(patched(sources, CONTROLLER), "DownloadToolbarUIController::",
                ["Show", "Hide", "UpdateDownloadIcon", "UpdateIcon"]),
        f'#line {line} "{TEST}"', original,
    ])


def receipt(xml, exit_code):
    root = ET.parse(xml).getroot()
    if root.tag != "testsuites" or root.get("tests") != str(len(CASES)):
        raise ValueError("Unexpected probe count")
    pending = CASES.copy()
    probes = []
    for case in root.findall("./testsuite/testcase"):
        name = case.get("name")
        if case.get("classname") != SUITE or case.get("file") != TEST or name not in pending:
            raise ValueError("Unexpected probe identity")
        ok = case.get("status") == "run" and case.get("result") == "completed" and not len(case)
        probes.append({"id": pending.pop(name), "name": SUITE + "." + name, "path": TEST,
                       "status": "passed" if ok else "failed"})
    if pending:
        raise ValueError("Missing probe")
    clean = (exit_code == 0 and all(root.get(k) == "0" for k in ("errors", "disabled", "failures"))
             and all(p["status"] == "passed" for p in probes))
    return {"status": "passed" if clean else "failed", "results": [], "probes": probes, "limitations": LIMITATIONS}


def run(root):
    code = assemble(load_sources(root))
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        (work / "cases.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": temp, "TMPDIR": temp, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), "cases.cc", "-o", "cases",
                        "-lgmock", "-lgtest_main", "-lgtest", "-pthread"],
                       cwd=work, env=env, timeout=120, check=True)
        result = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                                cwd=work, env=env, timeout=30)
        return receipt(work / "cases.xml", result.returncode)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    report = {"status": "failed", "results": [], "probes": [], "limitations": LIMITATIONS}
    try:
        report = run(source)
    finally:
        (output / "routing-results.json").write_text(json.dumps(report, indent=2) + "\n")
    if report["status"] != "passed":
        sys.exit(1)
