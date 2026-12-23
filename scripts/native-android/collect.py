"""Separate local Android probes never credit upstream test methods."""
import json
from pathlib import Path
import sys

CASES = {
    "org.chromium.chrome.browser.toolbar.adaptive.settings.ToolbarProbe": "ToolbarPolicy",
    "org.chromium.brave.browser.extensions.PanelProbe": "SidePanelSizing",
}
LIMITS = ("Robolectric component checks only. Toolbar policy uses extracted release methods with "
          "synthetic profile, policy, form factor, preference and radio button adapters. The panel "
          "uses unchanged fitter and bounds classes with controlled geometry and a recording JNI "
          "boundary. No policy delivery, saved preferences, live extension, keyboard or device.")


def collect(plan, lines, code):
    classes = plan["classes"]
    expected = {name + "#" + CASES[name] for name in classes}
    seen = set()
    complete = False
    # The parent validates this two-probe receipt as a unit. A missing pin should
    # fail this step so the parent can still reconcile the other, independent suites.
    valid = set(classes) == set(CASES) and len(expected) == len(classes)
    for line in lines:
        fields = line.split()
        if fields[:1] == ["JUNIT"]:
            if (complete or len(fields) != 3 or fields[1] not in expected
                    or fields[1] in seen or fields[2] != "passed"):
                valid = False
            else:
                seen.add(fields[1])
        elif fields[:1] == ["FINISHED"]:
            if complete or fields[1:] != [str(len(expected))] or expected != seen:
                valid = False
            complete = True
    passed = valid and complete and code == 0
    return dict({k: v for k, v in plan.items() if k != "classes"},
                schema=1, harness="android-component", limitations=LIMITS,
                status="passed" if passed else "failed", results=[],
                probes=["AndroidProbe." + CASES[name] for name in classes] if passed else [])


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    receipt = collect(json.loads((directory / "plan.json").read_text()),
                      (directory / "events.log").read_text().splitlines(), int(sys.argv[2]))
    with (directory / "receipt.json").open("x") as output:
        json.dump(receipt, output, indent=2)
    print("Android component probes", receipt["status"], receipt["probes"])
    if receipt["status"] != "passed":
        raise SystemExit(1)
