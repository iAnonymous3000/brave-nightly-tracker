"""Release AdsTabHelper probes. No upstream browser test runs in this worker."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET


HERE = Path(__file__).resolve().parent
TAB = "browser/brave_ads/tabs/ads_tab_helper"
BROWSER = "components/brave_ads/content/browser/"
FOCUS = BROWSER + "credit_card_field_focus_observer"
DELAY = BROWSER + "order_fetcher_feature.h"
PINS = json.loads((HERE / "pins.json").read_text())
PROBES = tuple("AdHelperProbe." + name for name in (
    "FocusRequest", "FocusRetryBudget", "SupersededResponse", "CancelPendingRetry"))
LIMITS = (
    "Custom probes of the release focus observer, request guards and retry lifecycle. "
    "Synthetic field groups and navigation, manual timer and deferred service and fetcher "
    "callbacks. No Chromium browser tests, Autofill parsing, renderer, payment data or network."
)


def load_sources(root):
    if set(PINS) != {p + ext for p in (TAB, FOCUS) for ext in (".cc", ".h")} | {DELAY}:
        raise ValueError("Unexpected ad helper inputs")
    sources = {}
    for name, pin in PINS.items():
        path = root / name
        if path.resolve() != path or path.stat().st_size > 100000:
            raise ValueError("Unexpected ad helper input")
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != pin:
            raise ValueError("Changed ad helper input " + name)
        sources[name] = data.decode("utf8")
    return sources


def assemble(sources):
    def lines(name, start, end):
        selected = sources[name].splitlines(keepends=True)[start - 1:end]
        if len(selected) != end - start + 1 or not selected[0].strip() or not selected[-1].strip():
            raise ValueError("Invalid source range")
        return f'#line {start} "{name}"\n' + "".join(selected)

    def declarations(a, b):
        return lines(TAB + ".h", a, b)

    def definitions(a, b):
        return lines(TAB + ".cc", a, b)

    # Keep the release field declarations, timer accessor, and complete
    # methods. Supply only the unrelated browser notifications locally.
    return "\n".join([
        '#include "fixture.h"',
        lines(FOCUS + ".h", 17, 68),
        lines(FOCUS + ".cc", 16, 87),
        "namespace brave_ads {",
        lines(DELAY, 39, 47),
        "struct AdsTabHelper {",
        "content::WebContents page;",
        "content::WebContents* web_contents() { return &page; }",
        "void MaybeNotifyUserGestureEventTriggered(content::NavigationHandle*) {}",
        "void MaybeNotifyTabDidChange() {}",
        "void MaybeNotifyTabDidFailToLoad() {}",
        "void MaybeNotifyTabDidLoad() {}",
        "void MaybeNotifyTabTextContentDidChange() {}",
        "void DidStartNavigation(content::NavigationHandle*);",
        "void DidFinishNavigation(content::NavigationHandle*);",
        "void DocumentOnLoadCompletedInPrimaryMainFrame();",
        declarations(67, 69), declarations(82, 88), declarations(102, 102),
        declarations(108, 123), declarations(160, 223), declarations(234, 234),
        "};",
        definitions(46, 47), definitions(54, 59), definitions(63, 92),
        definitions(188, 262), definitions(343, 349), definitions(377, 633),
        definitions(720, 838),
        "}",
        '#include "checks.h"',
    ])


def parse_results(xml, exit_code):
    root = ET.parse(xml).getroot()
    if root.tag != "testsuites" or int(root.attrib["tests"]) != len(PROBES):
        raise ValueError("Unexpected ad helper probe count")
    seen, passed = set(), set()
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        if (name not in PROBES or name in seen
                or case.get("file") not in ("checks.h", str(HERE / "checks.h"))):
            raise ValueError("Unexpected ad helper probe")
        seen.add(name)
        if case.get("status") == "run" and case.get("result") == "completed" and not len(case):
            passed.add(name)
    if seen != set(PROBES):
        raise ValueError("Missing ad helper probe")
    clean = exit_code == 0 and passed == seen and all(
        root.get(key) == "0" for key in ("errors", "failures", "disabled"))
    return dict(status="passed" if clean else "failed", results=[],
                probes=list(PROBES) if clean else [], limitations=LIMITS)


def run(source):
    if sys.platform != "linux" or os.geteuid() == 0:
        raise ValueError("Use the isolated unprivileged Linux worker")
    unit = assemble(load_sources(source.resolve()))
    with tempfile.TemporaryDirectory(prefix="adhelper-", dir="/tmp") as temp:
        work = Path(temp)
        (work / "probes.cc").write_text(unit)
        env = {"PATH": "/usr/bin:/bin", "TMPDIR": temp, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I" + str(HERE),
                        "probes.cc", "-lgtest_main", "-lgtest", "-pthread", "-o", "probes"],
                       env=env, cwd=work, timeout=120, check=True)
        proc = subprocess.run(["./probes", "--gtest_output=xml:probes.xml"],
                              env=env, cwd=work, timeout=30)
        return parse_results(work / "probes.xml", proc.returncode)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    result = dict(status="failed", results=[], probes=[], limitations=LIMITS)
    try:
        result = run(source)
    finally:
        with (output / "adhelper-results.json").open("x") as out:
            json.dump(result, out)
    sys.exit(0 if result["status"] == "passed" else 1)
