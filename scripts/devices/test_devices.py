"""Appium protocol fixtures only. No server, app, device, or simulator needed."""

from contextlib import redirect_stderr, redirect_stdout
import importlib.util
import io
import json
from pathlib import Path
import plistlib
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("device_checks", Path(__file__).with_name("check.py"))
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)

SESSION = "11111111-1111-4111-8111-111111111111"
SIM = "22222222-2222-4222-8222-222222222222"
PHONE = "00000000-1234567890ABCDEF"
APP = {"CFBundleIdentifier": "com.brave.ios.BrowserBeta", "CFBundleVersion": "321"}
ANDROID = "com.brave.browser_nightly"


class Session:
    def __init__(self):
        self.caps = {"platformName": "iOS", "appium:automationName": "XCUITest",
                     "appium:udid": SIM, "appium:bundleId": APP["CFBundleIdentifier"]}
        self.active = APP["CFBundleIdentifier"]
        self.simulator = 1
        self.context = "NATIVE_APP"
        self.opened = []
        self.missing = set()
        self.duplicate = None
        self.webview = False
        self.switch_y = 380
        self.rect = {"width": 375, "height": 667}
        self.screens = {
            "Privacy Hub": "hub", "More Options": "menu",
            "Make Brave Better": "title", "Send crash reports": "crash",
            "Private product insights": "metrics", "Start Browsing": "start",
            "Settings": "settings", "Change app icon": "picker",
        }

    def command(self, session, path, body):
        assert session == SESSION
        if path == "appium/capabilities":
            return {"capabilities": self.caps}
        if path == "appium/context":
            return self.context
        if path == "execute/sync":
            cmd, args = body["script"], body["args"][0]
            if cmd == "mobile: deviceInfo":
                return {"model": "iPhone", "isSimulator": self.simulator}
            if cmd == "mobile: activeAppInfo":
                return {"bundleId": self.active, "processArguments": {"args": ["private"]}}
            if cmd == "mobile: getCurrentPackage":
                return self.active
            if cmd == "mobile: listApps":
                return {APP["CFBundleIdentifier"]: APP, ANDROID: {"versionCode": 321}}
            if cmd == "mobile: touchAndHold" and args == {"elementId": "hub", "duration": 1.0}:
                self.opened.append("hold")
                return None
        if path == "window/rect":
            return self.rect
        if path.endswith("/rect"):
            y = {"title": 50, "crash": 290, "metrics": self.switch_y, "start": 540}[path.split("/")[1]]
            return {"x": 25, "width": 270, "y": y, "height": 60}
        if path == "elements":
            if "XCUIElementTypeWebView" in body["value"]:
                return [{check.ELEMENT: "web"}] if self.webview else []
            visible = self.screens.copy()
            if self.opened:
                visible.update({"Hide Privacy Stats": "hide", "Launch Brave Recap": "recap",
                                "Brave icons": "brave", "Default": "default", "3D": "icon"})
            for label, name in visible.items():
                if f"'{label}'" in body["value"] and name not in self.missing:
                    return [{check.ELEMENT: name}] * (2 if name == self.duplicate else 1)
            return []
        if path in ("element/menu/click", "element/picker/click") and body == {}:
            self.opened.append(path.split("/")[1])
            return None
        raise AssertionError((path, body))


class Checks(unittest.TestCase):
    def setUp(self):
        self.session = Session()
        self.env = {"TRACKER_TEST_UDID": SIM, "TRACKER_APPIUM_SESSION": SESSION}
        self.request = self.mock(check, "request", side_effect=self.session.command)
        self.simulator = self.mock(check, "simulator_metadata", return_value=APP)
        self.mock(check.time, "sleep")
        self.args = ["run", "--target", "ios-simulator", "--case", "recap-menu",
                     "--build", "321", "--disposable"]

    def mock(self, module, name, **kwargs):
        stub = patch.object(module, name, **kwargs)
        self.addCleanup(stub.stop)
        return stub.start()

    def invoke(self, success=True, data=None):
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch.dict(check.os.environ, self.env), redirect_stdout(stdout), redirect_stderr(stderr), \
             patch.object(sys, "stdin", io.StringIO(data or "")):
            status = check.main(self.args)
        self.assertEqual(status, 0 if success else 1)
        for secret in (SESSION, SIM, PHONE, "private"):
            self.assertNotIn(secret, stdout.getvalue() + stderr.getvalue())
        if not success:
            self.assertFalse(stdout.getvalue())
            return None
        return json.loads(stdout.getvalue())

    def test_no_session_commands_without_consent_and_an_explicit_target(self):
        self.args.pop()
        self.invoke(False)
        self.args.append("--disposable")
        self.args[2] = "iphone"
        self.env["TRACKER_TEST_UDID"] = PHONE
        self.invoke(False)
        self.args.append("--allow-physical")
        self.env["TRACKER_APPIUM_SESSION"] = "../sessions"
        self.invoke(False)
        self.env["TRACKER_APPIUM_SESSION"] = SESSION
        self.args[6] = "any"
        self.invoke(False)
        self.request.assert_not_called()

    def test_identity_context_and_build_must_match_before_interaction(self):
        for key, value in (("appium:udid", PHONE), ("appium:bundleId", "other.app"), ("udid", PHONE)):
            with patch.dict(self.session.caps, {key: value}):
                self.invoke(False)
        for key, value in (("context", "WEBVIEW_1"), ("active", "other.app"), ("simulator", 0),
                           ("duplicate", "menu"), ("webview", True)):
            with patch.object(self.session, key, value):
                self.invoke(False)
        self.simulator.return_value = {**APP, "CFBundleVersion": "320"}
        self.invoke(False)
        self.assertFalse(self.session.opened)

    def test_menu_and_control(self):
        self.assertEqual(self.invoke()["observation"], "recap-action-visible")
        self.assertEqual(self.session.opened, ["menu"])
        self.session.opened.clear()
        self.session.missing.add("hide")
        self.invoke(False)

    def test_iphone_long_press_without_recap(self):
        self.args[2], self.args[4] = "iphone", "recap-hold"
        self.args.append("--allow-physical")
        self.env["TRACKER_TEST_UDID"] = self.session.caps["appium:udid"] = PHONE
        self.session.simulator = 0
        self.session.missing.add("recap")
        self.assertEqual(self.invoke()["observation"], "recap-action-not-seen")
        self.assertEqual(self.session.opened, ["hold"])
        self.simulator.assert_not_called()

    def test_app_change_after_interaction_suppresses_receipt(self):
        self.simulator.side_effect = [APP, {**APP, "CFBundleVersion": "322"}]
        self.invoke(False)
        self.assertEqual(self.session.opened, ["menu"])

    def test_metrics_requires_both_switches_in_a_small_unchanged_window(self):
        self.args[4] = "metrics-layout"
        self.assertEqual(self.invoke()["window_points"], [375, 667])
        self.session.missing.add("crash")
        self.invoke(False)
        self.session.missing.clear()
        self.session.switch_y = 620
        self.invoke(False)
        self.session.switch_y = 380
        self.session.rect["height"] = 812
        self.invoke(False)
        self.assertFalse(self.session.opened)

    def test_android_opens_picker_without_selecting_an_icon(self):
        self.args[2], self.args[4] = "android", "icon-picker"
        self.env["TRACKER_TEST_UDID"] = "phone123"
        self.session.active = ANDROID
        self.session.caps = {"platformName": "Android", "automationName": "UiAutomator2",
                             "appPackage": ANDROID, "udid": "phone123"}
        self.invoke(False)
        self.request.assert_not_called()
        self.args.append("--allow-physical")
        self.assertEqual(self.invoke()["observation"], "picker-visible")
        self.assertEqual(self.session.opened, ["picker"])
        self.simulator.assert_not_called()

    def test_validate_only_checks_fresh_matching_scoped_reports(self):
        data = self.invoke()
        self.request.reset_mock()
        self.args[0] = "validate"
        self.assertEqual(self.invoke(data=json.dumps(data)), data)
        for changes in ({"schema": True}, {"scope": "runtime"}, {"case": "recap-hold"},
                        {"build": "322"}, {"package": ANDROID}, {"target": "iphone"},
                        {"observation": "passed"}, {"checked_at": "2000-01-01T00:00:00+00:00"},
                        {"checked_at": "2099-01-01T00:00:00+00:00"}, {"session": SESSION}):
            self.invoke(False, json.dumps({**data, **changes}))
        self.invoke(False, '{"schema":1,' + json.dumps(data)[1:])
        self.invoke(False, " " * 4096 + json.dumps(data))
        self.request.assert_not_called()


class Protocol(unittest.TestCase):
    def test_simctl_reads_only_the_named_simulator_app(self):
        with TemporaryDirectory() as root, patch.object(check.subprocess, "check_output") as command:
            bundle = Path(root, SIM, "Brave.app")
            bundle.mkdir(parents=True)
            (bundle / "Info.plist").write_bytes(plistlib.dumps(APP, fmt=plistlib.FMT_BINARY))
            command.return_value = str(bundle) + "\n"
            self.assertEqual(check.simulator_metadata(SIM), APP)
            self.assertEqual(command.call_args.args[0], [
                check.SIMCTL, "get_app_container", SIM, APP["CFBundleIdentifier"], "app"])
            self.assertTrue(check.SIMCTL.startswith("/Library/Developer/PrivateFrameworks/CoreSimulator."))
            self.assertEqual(set(command.call_args.kwargs["env"]), {"PATH", "HOME"})
            with self.assertRaises(ValueError):
                check.simulator_metadata(SESSION)

    def test_fixed_loopback_only_no_redirects_and_bounded_response(self):
        with patch.object(check, "HTTPConnection") as connection:
            client = connection.return_value
            response = client.getresponse.return_value
            response.status = 302
            with self.assertRaises(ValueError):
                check.request(SESSION, "appium/context")
            connection.assert_called_once_with("127.0.0.1", 4723, timeout=10)
            client.request.assert_called_once_with("GET", f"/session/{SESSION}/appium/context",
                                                   body=None, headers={"Content-Type": "application/json"})
            response.status = 200
            response.read.return_value = b" " * (1024 * 1024 + 1)
            with self.assertRaises(ValueError):
                check.request(SESSION, "appium/context")
            response.read.return_value = b'{"value":"NATIVE_APP"}'
            self.assertEqual(check.request(SESSION, "appium/context"), "NATIVE_APP")


if __name__ == "__main__":
    unittest.main()
