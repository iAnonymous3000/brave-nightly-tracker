"""Local tests for the disposable Android activity recreation experiment."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import call, patch

import probe
import shred_journey as shred
from test_probe import element, ui


SAVED = "0fedcba9-8765-4321-a123-0123456789ab"
ACTIVITY = f"""  ACTIVITY {probe.PACKAGE}/org.chromium.chrome.browser.ChromeTabbedActivity 7bdc pid=300
      Local FragmentActivity 571a State:
"""
ATTACHED = f"""      Added Fragments:
        #0: Dialog{{beef}} ({SAVED} tag=FPStorageCleanerAnimFrag)
"""
MESSAGE = "Shredding will delete site data and close all 'https://shred-fixture.invalid/' tabs. This cannot be undone."


class ShredJourney(unittest.TestCase):
    def test_diagnostic_and_main_suite_are_exclusive(self):
        for marker, diagnostic in ((True, True), (False, False), ("true", False), (None, False)):
            with tempfile.TemporaryDirectory() as path, patch.object(probe, "check_emulator"), \
                    patch.object(probe, "shell", return_value="versionName=1.104.17"), \
                    patch.object(probe.sys, "argv", ["probe.py", path]), \
                    patch.object(probe, "exercise", return_value={}) as normal, \
                    patch.object(probe, "shred_trial") as trial:
                directory = Path(path)
                asset = {"version": "v1.104.17", "selected": ["android-sync-flag"], "sha256": "d" * 64,
                         "trialShred": True, "trialShredOnly": marker}
                (directory / "asset.json").write_text(json.dumps(asset))
                probe.main()
                self.assertEqual(trial.called, diagnostic)
                self.assertEqual(normal.called, not diagnostic)
                self.assertEqual((directory / "results.json").exists(), not diagnostic)

    def test_short_diagnostic_uses_no_other_web_or_native_assertions(self):
        version = ui(element("brave://version. Connection is not secure", resource="url_bar"), "See 1 tab")
        with patch.object(probe, "launch_browser"), patch.object(probe, "onboarding") as onboard, \
                patch.object(probe, "navigate", return_value=version) as navigate, \
                patch.object(probe, "open_menu", return_value=ui("New tab")), patch.object(probe, "shell"), \
                patch.object(probe.subprocess, "run") as run:
            probe.shred_trial(Path("test"))
            onboard.assert_called_once_with(set())
            self.assertEqual(navigate.call_args_list, [call("version"), call("flags")])
            self.assertEqual(run.call_args.args[0][-1], "--shred-recreate")
            self.assertEqual(run.call_args.kwargs, {"check": True, "timeout": 90})

    def test_only_a_currently_attached_animation_counts(self):
        expected = shred.Activity("300", "571a", ("beef", SAVED))
        self.assertEqual(shred.read_activity(ACTIVITY + ATTACHED), expected)
        self.assertEqual(shred.read_activity(ACTIVITY), shred.Activity("300", "571a", None))
        for dump in (ACTIVITY.replace(probe.PACKAGE, "other"), ACTIVITY * 2,
                     ACTIVITY + ATTACHED * 2, ACTIVITY + ATTACHED.replace("Added", "Saved")):
            self.assertIsNone(shred.read_activity(dump))

    def test_recreation_needs_the_same_process_and_saved_state_with_new_instances(self):
        first = shred.read_activity(ACTIVITY + ATTACHED)
        second = shred.Activity("300", "571b", ("cafe", SAVED))
        self.assertTrue(shred.recreated(first, second))
        for invalid in (None, first, second._replace(pid="301"), second._replace(instance="571a"),
                        second._replace(animation=None), second._replace(animation=first.animation),
                        second._replace(animation=("cafe", "different"))):
            self.assertFalse(shred.recreated(first, invalid))

    def test_shred_only_the_synthetic_tab_with_control_and_the_exact_confirmation(self):
        browser = ui(element("shred-fixture.invalid. Connection is not secure", resource="url_bar"), "See 2 tabs")
        menu = ui("Settings", element("Shred site data", resource="brave_shred_id"))
        with patch.object(shred, "open_menu", return_value=menu) as opened, patch.object(probe, "shell") as shell:
            for address, count in (("other.invalid", 2), ("shred-fixture.invalid.evil", 2), ("shred-fixture.invalid", 1)):
                with self.assertRaises(RuntimeError):
                    shred.confirm_fixture(ui(element(address, resource="url_bar"),
                                             "See 1 tab" if count == 1 else "See 2 tabs"))
            opened.assert_not_called()
            for text, allowed in ((MESSAGE, True), (MESSAGE.replace("shred-fixture", "other"), False),
                                  (MESSAGE.replace("invalid/", "invalid/other"), False)):
                shell.reset_mock()
                dialog = ui("Shred site data?", "Cancel", element(text, resource="brave_shred_data_confirmation_dialog"),
                            element("Shred data", resource="android:id/button1"))
                with patch.object(shred, "screen", return_value=dialog):
                    if allowed:
                        shred.confirm_fixture(browser)
                    else:
                        with self.assertRaises(RuntimeError):
                            shred.confirm_fixture(browser)
                self.assertEqual(shell.call_count, 2 if allowed else 1)

    def test_close_animation_and_verify_browser_action_before_restoring_locale(self):
        initial = shred.Activity("300", "571a", None)
        active = shred.Activity("300", "571a", ("beef", SAVED))
        restored = shred.Activity("300", "712e", ("cafe", SAVED))
        after = restored._replace(animation=None)
        toolbar = ui(element(resource="menu_button"), element("brave://version", resource="url_bar"), "See 1 tab")
        with patch.object(shred, "check_locale") as check, patch.object(shred, "shell") as shell, \
                patch.object(shred, "snapshot", side_effect=[initial, active, restored, after, after]), \
                patch.object(shred, "screen", return_value=toolbar), patch.object(shred, "confirm_fixture"), \
                patch.object(shred, "open_menu", return_value=ui("History", "New tab")):
            shred.exercise()
        self.assertEqual(check.call_args_list, [call(""), call("en-GB"), call("")])
        self.assertEqual(shell.call_args_list, [
            call("cmd", "locale", "set-app-locales", probe.PACKAGE, "--user", "0", "--locales", "en-GB"),
            call("input", "keyevent", "BACK"),
            call("cmd", "locale", "set-app-locales", probe.PACKAGE, "--user", "0"),
        ])

    def test_failure_still_restores_the_disposable_app_locale(self):
        initial = shred.Activity("300", "571a", None)
        active = shred.Activity("300", "571a", ("beef", SAVED))
        with patch.object(shred, "check_locale") as check, patch.object(shred, "shell") as shell, \
                patch.object(shred, "snapshot", side_effect=[initial, active, RuntimeError("Interrupted")]), \
                patch.object(shred, "screen"), patch.object(shred, "confirm_fixture"), self.assertRaisesRegex(
                    RuntimeError, "Interrupted"):
            shred.exercise()
        self.assertEqual(check.call_args_list, [call(""), call("")])
        self.assertEqual(shell.call_args_list[-1],
                         call("cmd", "locale", "set-app-locales", probe.PACKAGE, "--user", "0"))
