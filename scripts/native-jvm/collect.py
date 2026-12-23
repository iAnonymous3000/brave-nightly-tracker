"""Reject partial, duplicated or unexpected JUnit output."""
import json
from pathlib import Path
import sys


MISSING_LAYOUTS = {
    "org.chromium.components.browser_ui.modaldialog.BraveModalDialogTouchFilterTest#testModalDialogView_fullyObscuredTapOnButton_runsOptedInCallback",
    "org.chromium.components.browser_ui.modaldialog.BraveModalDialogTouchFilterTest#testModalDialogView_fullyObscuredTapOnButton_doesNotRunPlainCallback",
    "org.chromium.components.browser_ui.modaldialog.BraveModalDialogTouchFilterTest#testModalDialogView_partiallyObscuredTapOnButton_runsCallbackOnce",
}
LIMITS = ("Release logic and unmodified JUnit methods on Robolectric Android 35, including exact Brave-patched Chromium. "
          "Reduced Chromium environment with SDK 31 XML attribute metadata, substitute resources, "
          "Android Button for AppCompatButton, "
          "one-activity lifecycle adapter, test-supplied fake child services, PDF interfaces, "
          "feature annotations, flat menu models, "
          "mock window, tab, notification, URL and JNI boundaries. The extension popup uses compiled "
          "release layouts with substitute theme tokens, a mock toolbar bridge and no renderer. "
          "The reduced NTP adapter checks only disclosure and logo spacing on AndroidX RecyclerView. "
          "Its null profile and disabled Stats cannot verify profile forwarding. "
          "Search icon checks cover resource selection only. The test checks a different favicon overload. "
          "APK, device, native service, navigation and modal XML integration remain unverified.")


def collect(plan, lines, exit_code):
    metadata = {k: v for k, v in plan.items() if k != "suites"}
    expected = {s["class"] + "#" + name: (s, name) for s in plan["suites"] for name in s["methods"]}
    events = {}
    counts = []
    valid = True
    for line in lines:
        fields = line.strip().split()
        if fields[:1] == ["FINISHED"]:
            counts.append(fields[1:])
        elif fields[:1] == ["JUNIT"]:
            if (len(fields) != 3 or fields[1] not in expected or fields[1] in events
                    or fields[2] not in {"passed", "failed", "skipped"} or counts):
                valid = False
            else:
                events[fields[1]] = fields[2]
    valid = (valid and set(events) == set(expected) - MISSING_LAYOUTS
             and (not expected or counts == [[str(len(events))]]))
    passed = valid and exit_code == 0 and all(value == "passed" for value in events.values())
    results = []
    for key, (suite, name) in expected.items():
        if name not in suite["matches"]:
            continue
        path = suite["paths"][0]
        status = events.get(key, "skipped") if valid else "skipped"
        results.append(dict(path=path, name=name, status=status, matches=suite["matches"][name],
                            release_blob=plan["sources"][path]["blob"]))
    return dict(metadata, schema=1, status="passed" if passed else "failed", results=results,
                limitations=LIMITS, harness="reduced-robolectric", executed=len(events) if valid else 0)


if __name__ == "__main__":
    root = Path(sys.argv[1])
    data = collect(json.loads((root / "plan.json").read_text()),
                   (root / "events.log").read_text().splitlines(), int(sys.argv[2]))
    with (root / "receipt.json").open("x") as output:
        json.dump(data, output)
    print("Reduced Robolectric replay", data["status"], "executed", data["executed"])
    if data["status"] != "passed":
        raise SystemExit(1)
