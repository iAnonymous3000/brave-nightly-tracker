"""Observe a preconfigured, disposable, local Appium session. No session discovery."""

import argparse
from contextlib import closing
from datetime import datetime, timezone
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import time


IOS = "com.brave.ios.BrowserBeta"  # Nightly.xcconfig, distinct from browser.beta
ANDROID = "com.brave.browser_nightly"
# Xcode's simctl launcher can invoke first-launch setup on an older
# installation. Require the existing CoreSimulator utility instead.
SIMCTL = "/Library/Developer/PrivateFrameworks/CoreSimulator.framework/Versions/A/Resources/bin/simctl"
ELEMENT = "element-6066-11e4-a52e-4f735466cecf"
UUID = r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"
TARGETS = {
    "ios-simulator": UUID,
    "iphone": r"(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{8}-[0-9a-fA-F]{16})",
    "android": r"[A-Za-z0-9][A-Za-z0-9_.-]{3,63}",
}
RECAP = ("recap-action-visible", "recap-action-not-seen")
OBSERVATIONS = {
    "recap-menu": RECAP, "recap-hold": RECAP,
    "metrics-layout": ("both-switches-fit",),
    "icon-picker": ("picker-visible",),
}


def require(condition):
    if not condition:
        raise ValueError("Inconclusive device observation")


def distinct(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs))
    return result


def request(session, path, body=None):
    # Fixed origin, no redirects, proxies, authentication or server discovery.
    with closing(HTTPConnection("127.0.0.1", 4723, timeout=10)) as connection:
        payload = None if body is None else json.dumps(body).encode()
        connection.request("GET" if body is None else "POST", f"/session/{session}/{path}",
                           body=payload, headers={"Content-Type": "application/json"})
        response = connection.getresponse()
        require(response.status == 200)
        raw = response.read(1024 * 1024 + 1)
        require(len(raw) <= 1024 * 1024)
        value = json.loads(raw, object_pairs_hook=distinct)["value"]
        require(not isinstance(value, dict) or "error" not in value)
        return value


def simulator_metadata(udid):
    # Only the target's installed app bundle, never its data container.
    location = subprocess.check_output(
        [SIMCTL, "get_app_container", udid, IOS, "app"],
        env={"PATH": "/usr/bin:/bin", "HOME": str(Path.home())},
        text=True, timeout=10, stderr=subprocess.DEVNULL,
    ).strip()
    path = Path(location)
    require(path.is_absolute() and path.suffix == ".app" and udid.upper() in location.upper())
    with (path / "Info.plist").open("rb") as handle:
        raw = handle.read(256 * 1024 + 1)
    require(len(raw) <= 256 * 1024)
    return plistlib.loads(raw)


class Device:
    def __init__(self, target, build, session, udid):
        require(re.fullmatch(UUID, session) and re.fullmatch(TARGETS[target], udid))
        self.target, self.build = target, build
        self.session, self.udid = session, udid
        self.android = target == "android"
        self.package = ANDROID if self.android else IOS
        self.deadline = time.monotonic() + 60

    def call(self, path, body=None):
        require(time.monotonic() < self.deadline)
        return request(self.session, path, body)

    def mobile(self, command, **params):
        return self.call("execute/sync", {"script": "mobile: " + command, "args": [params]})

    def foreground(self):
        require(self.call("appium/context") == "NATIVE_APP")
        if self.android:
            require(self.mobile("getCurrentPackage") == ANDROID)
        else:
            require(self.mobile("activeAppInfo")["bundleId"] == IOS)

    def preflight(self):
        caps = self.call("appium/capabilities")["capabilities"]

        def cap(key):
            values = {caps[k] for k in (key, "appium:" + key) if k in caps}
            require(len(values) == 1)
            return values.pop()

        require(cap("udid") == self.udid)
        require(cap("platformName").lower() == ("android" if self.android else "ios"))
        require(cap("automationName").lower() == ("uiautomator2" if self.android else "xcuitest"))
        require(cap("appPackage" if self.android else "bundleId") == self.package)
        self.foreground()
        if self.android:
            require(str(self.mobile("listApps")[ANDROID]["versionCode"]) == self.build)
        else:
            info = self.mobile("deviceInfo")
            simulator = self.target == "ios-simulator"
            require(info["isSimulator"] == int(simulator) and info["model"] == "iPhone")
            if simulator:
                app = simulator_metadata(self.udid)
            else:
                app = self.mobile("listApps", applicationType="User",
                                  returnAttributes=["CFBundleIdentifier", "CFBundleVersion"])[IOS]
            require(app["CFBundleIdentifier"] == IOS and app["CFBundleVersion"] == self.build)

    def find(self, selector):
        using = "xpath" if self.android else "-ios predicate string"
        matches = self.call("elements", {"using": using, "value": selector})
        require(isinstance(matches, list) and len(matches) <= 1)
        if not matches:
            return None
        element = matches[0][ELEMENT]
        require(re.fullmatch(r"[a-zA-Z0-9-]{1,80}", element))
        return element

    def wait(self, selector):
        for _ in range(10):
            element = self.find(selector)
            if element:
                return element
            time.sleep(0.25)
        raise ValueError("Missing control")

    def press(self, element, hold=False):
        if not self.android:
            require(self.find("type == 'XCUIElementTypeWebView' AND visible == 1") is None)
        self.foreground()
        if hold:
            self.mobile("touchAndHold", elementId=element, duration=1.0)
        else:
            self.call(f"element/{element}/click", {})


def ios(label, kind="Button", prefix=False):
    op = "BEGINSWITH" if prefix else "=="
    return (f"type == 'XCUIElementType{kind}' AND label {op} '{label}' "
            "AND visible == 1 AND enabled == 1")


def recap(device, hold):
    control, action = ios("Hide Privacy Stats"), ios("Launch Brave Recap")
    require(not device.find(control) and not device.find(action))
    hub = device.wait(ios("Privacy Hub", prefix=True))
    device.press(hub if hold else device.wait(ios("More Options")), hold)
    # The adjacent, unconditional menu entry distinguishes a real menu
    # without Recap from an unsuccessful gesture or the wrong menu.
    device.wait(control)
    seen = bool(device.find(action))
    time.sleep(0.4)
    require(device.find(control) and bool(device.find(action)) == seen)
    return RECAP[0 if seen else 1]


def compact(width, height):
    return (type(width) is int and type(height) is int
            and 320 <= width <= 375 and 568 <= height <= 667)


def metrics(device):
    require(device.find("type == 'XCUIElementTypeWebView' AND visible == 1") is None)
    window = device.call("window/rect")
    width, height = window["width"], window["height"]
    require(compact(width, height))
    previous = 0
    for selector in (ios("Make Brave Better", "StaticText", True),
                     ios("Send crash reports", "Switch", True),
                     ios("Private product insights", "Switch", True), ios("Start Browsing")):
        element = device.wait(selector)
        rect = device.call(f"element/{element}/rect")
        x, y, w, h = (rect[k] for k in ("x", "y", "width", "height"))
        require(all(type(v) in (float, int) for v in (x, y, w, h)))
        require(0 <= x < x + w <= width and previous <= y < y + h <= height)
        previous = y + h
    require(device.call("window/rect") == window)
    return [width, height]


def picker(device):
    def row(label):
        return (f"//*[@package='{ANDROID}' and @text='{label}' "
                "and @displayed='true' and not(ancestor::android.webkit.WebView)]")
    device.wait(row("Settings"))
    require(not device.find(row("Brave icons")))
    device.press(device.wait(row("Change app icon") + "[@enabled='true']"))
    for label in ("Change app icon", "Brave icons", "Default", "3D"):
        device.wait(row(label))


def timestamp():
    return datetime.now(timezone.utc).replace(microsecond=0)


def selection(target, case, build):
    require(target in TARGETS and case in OBSERVATIONS)
    require((target == "android") == (case == "icon-picker"))
    require(re.fullmatch(r"[0-9]{1,16}(?:\.[0-9]{1,8}){0,2}", build))
    require(target != "android" or build.isdigit())


def validate(data, target, case, build):
    selection(target, case, build)
    require(isinstance(data, dict))
    require(type(data["schema"]) is int and data["schema"] == 1)
    require(data["scope"] == "local-device" and data["target"] == target and data["case"] == case)
    require(data["package"] == (ANDROID if target == "android" else IOS) and data["build"] == build)
    require(data["observation"] in OBSERVATIONS[case])
    require(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00", data["checked_at"]))
    age = timestamp() - datetime.fromisoformat(data["checked_at"])
    require(0 <= age.total_seconds() <= 86400)
    fields = {"schema", "scope", "target", "case", "package", "build", "observation", "checked_at"}
    if case == "metrics-layout":
        fields.add("window_points")
        require(isinstance(data["window_points"], list) and compact(*data["window_points"]))
    require(set(data) == fields)


def run(args):
    require(args.disposable and (args.target == "ios-simulator" or args.allow_physical))
    selection(args.target, args.case, args.build)
    device = Device(args.target, args.build, os.environ["TRACKER_APPIUM_SESSION"],
                    os.environ["TRACKER_TEST_UDID"])
    device.preflight()
    data = {"schema": 1, "scope": "local-device", "target": args.target, "case": args.case,
            "package": device.package, "build": args.build}
    if args.case == "metrics-layout":
        data["window_points"] = metrics(device)
        data["observation"] = "both-switches-fit"
    elif args.case == "icon-picker":
        picker(device)
        data["observation"] = "picker-visible"
    else:
        data["observation"] = recap(device, args.case == "recap-hold")
    device.preflight()
    data["checked_at"] = timestamp().isoformat()
    return data


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("mode", choices=("run", "validate"))
    parser.add_argument("--target", choices=TARGETS, required=True)
    parser.add_argument("--case", choices=OBSERVATIONS, required=True)
    parser.add_argument("--build", required=True, help="Expected CFBundleVersion or Android versionCode")
    parser.add_argument("--disposable", action="store_true")
    parser.add_argument("--allow-physical", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.mode == "validate":
            raw = sys.stdin.read(4097)
            require(len(raw) <= 4096)
            data = json.loads(raw, object_pairs_hook=distinct)
        else:
            data = run(args)
        validate(data, args.target, args.case, args.build)
        print(json.dumps(data, sort_keys=True))
        return 0
    except (ValueError, KeyError, TypeError, AttributeError, OSError, HTTPException,
            subprocess.SubprocessError, plistlib.InvalidFileException, RecursionError):
        if args.mode == "validate":
            print("Invalid, stale or mismatched local report.", file=sys.stderr)
        else:
            print("Inconclusive. Check consent, Appium 4, target, build and starting screen.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
