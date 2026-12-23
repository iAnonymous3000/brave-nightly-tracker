"""Offline Android launcher state transitions. No device, SDK or ADB."""
import os
import subprocess
import unittest
from unittest.mock import call, patch

import probe
from test_probe import element, ui


def picker(selected):
    rows = []
    for name in ("Default", "3D"):
        row = element()
        title = element(name)
        title.set("clickable", "false")
        row.append(title)
        if name == selected:
            marker = element()
            marker.set("content-desc", "Selected")
            row.append(marker)
        rows.append(row)
    return ui("Change app icon", "Brave icons", *rows)


def confirmation(title="Change app icon?", button="android:id/button1"):
    return ui(title, "Brave needs to restart to change its icon.\n\nYour home screen shortcut may be removed.",
              "Cancel", element("Restart", resource=button))


class IconJourney(unittest.TestCase):
    def setUp(self):
        probe.observed.clear()
        self.addCleanup(probe.observed.clear)
        self.shell = self.enter(patch.object(probe, "shell", return_value="1"))
        self.enter(patch.object(probe.time, "sleep"))
        self.enter(patch.dict(os.environ, TRACKER_AVD="tracker35"))

    def enter(self, context):
        self.addCleanup(context.stop)
        return context.start()

    def test_only_one_exact_nightly_launcher_entry_is_valid(self):
        for expected in (probe.DEFAULT_LAUNCHER, probe.THREE_D_LAUNCHER):
            self.shell.return_value = expected
            self.assertEqual(probe.launcher_entry(), expected)
        for invalid in ("", "other/.Main", probe.PACKAGE + "/com.example.Main", "No activities found",
                        probe.DEFAULT_LAUNCHER + "\n" + probe.THREE_D_LAUNCHER):
            self.shell.return_value = invalid
            with self.assertRaises(RuntimeError):
                probe.launcher_entry()

    def test_marker_must_belong_to_the_expected_row(self):
        self.assertTrue(probe.selected_icon(picker("3D"), "3D"))
        self.assertFalse(probe.selected_icon(picker("Default"), "3D"))
        self.assertFalse(probe.selected_icon(picker(None), "Default"))
        self.assertFalse(probe.selected_icon(ui("3D", "Default", "Selected"), "3D"))

    def test_never_confirm_an_unrelated_dialog_or_button(self):
        for dialog in (confirmation("Relaunch?"), confirmation(button="button2"),
                       ui("Change app icon?", "Cancel", element("Restart", resource="button1"))):
            self.shell.reset_mock()
            with patch.object(probe, "screen", return_value=dialog), self.assertRaises(RuntimeError):
                probe.switch_icon(picker("Default"), "3D")
            self.assertEqual(self.shell.call_args_list, [call("pidof", probe.PACKAGE), call("input", "tap", 347, 495)])

    def test_wait_for_a_new_process_after_an_explicit_confirmation(self):
        self.shell.side_effect = ["345", "", "", "345", subprocess.CalledProcessError(1, "pidof"), "392"]
        with patch.object(probe, "screen", return_value=confirmation()):
            probe.switch_icon(picker("Default"), "3D")
        self.assertEqual(self.shell.call_count, 6)

    def test_no_success_if_the_old_browser_stays_alive(self):
        with patch.object(probe, "screen", return_value=confirmation()), self.assertRaisesRegex(RuntimeError, "No new"):
            probe.switch_icon(picker("Default"), "3D")

    def test_workstation_and_nondefault_start_never_open_picker(self):
        with patch.object(probe, "open_icon_picker") as opening:
            with patch.dict(os.environ, {}, clear=True), self.assertRaises(RuntimeError):
                probe.icon_roundtrip()
            self.shell.assert_not_called()
            self.shell.return_value = "0"
            with self.assertRaises(RuntimeError):
                probe.icon_roundtrip()
            self.shell.side_effect = ["1", probe.THREE_D_LAUNCHER]
            with self.assertRaises(RuntimeError):
                probe.icon_roundtrip()
            opening.assert_not_called()

    def test_both_persisted_selections_and_both_switches_are_required(self):
        for middle, final, last_alias, passed in (
            ("3D", "Default", probe.DEFAULT_LAUNCHER, True),
            ("Default", "Default", probe.DEFAULT_LAUNCHER, False),
            ("3D", "3D", probe.DEFAULT_LAUNCHER, False),
            ("3D", "Default", probe.THREE_D_LAUNCHER, False),
        ):
            probe.observed.clear()
            entries = [probe.DEFAULT_LAUNCHER, probe.THREE_D_LAUNCHER, probe.THREE_D_LAUNCHER, last_alias]
            frames = [picker("Default"), picker(middle), picker(final)]
            with patch.object(probe, "launcher_entry", side_effect=entries), \
                    patch.object(probe, "open_icon_picker", side_effect=frames), \
                    patch.object(probe, "switch_icon") as switch:
                if passed:
                    probe.icon_roundtrip()
                else:
                    with self.assertRaises(RuntimeError):
                        probe.icon_roundtrip()
                self.assertEqual(switch.call_args_list, [call(frames[0], "3D"), call(frames[1], "Default")])
                self.assertEqual("android-icon-roundtrip" in probe.observed, passed)

    def test_restore_after_incomplete_restart_cannot_turn_into_a_pass(self):
        frames = [picker("Default"), picker("3D")]
        with patch.object(probe, "launcher_entry", side_effect=[probe.DEFAULT_LAUNCHER, probe.THREE_D_LAUNCHER]), \
                patch.object(probe, "open_icon_picker", side_effect=frames), \
                patch.object(probe, "switch_icon", side_effect=[RuntimeError("No restart"), None]) as switch, \
                patch.object(probe, "launch_browser") as recovery, self.assertRaisesRegex(RuntimeError, "No restart"):
            probe.icon_roundtrip()
        recovery.assert_called_once()
        self.assertEqual(switch.call_args_list[-1], call(frames[1], "Default"))
        self.assertNotIn("android-icon-roundtrip", probe.observed)

    def test_failed_journey_keeps_separate_picker_and_web_evidence(self):
        selected = {"android-icon", "android-icon-roundtrip", "android-sync-flag"}
        results = {"android-sync-flag": probe.result_for("android-sync-flag")}
        with patch.object(probe, "launch_browser"), patch.object(probe, "onboarding"), \
                patch.object(probe, "main_settings"), patch.object(probe, "inspect_settings"), \
                patch.object(probe, "web_checks", return_value=results), \
                patch.object(probe, "icon_roundtrip", side_effect=RuntimeError("Rejected")):
            probe.observed.add("android-icon")
            self.assertEqual(probe.exercise(None, selected), results)
        self.assertEqual(probe.result_for("android-icon")["baseline"], "present")
        self.assertEqual(probe.result_for("android-icon-roundtrip")["baseline"], "inconclusive")
