"""Offline UI fixtures. No SDK, package, device, or network access required."""
import os
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

import probe


def element(text="", *, enabled=True, package=probe.PACKAGE, resource="", rect="[25,450][670,540]"):
    return ET.Element("node", {
        "text": text, "package": package, "resource-id": resource, "bounds": rect,
        "enabled": str(enabled).lower(), "clickable": "true",
    })


def ui(*items):
    root = ET.Element("hierarchy")
    for item in items:
        root.append(element(item) if isinstance(item, str) else item)
    return probe.Screen(ET.tostring(root))


class AndroidChecks(unittest.TestCase):
    def setUp(self):
        probe.observed.clear()
        self.addCleanup(probe.observed.clear)
        self.addCleanup(probe.controls.clear)
        self.addCleanup(probe.absent.clear)
        commands = patch.object(probe, "shell")
        self.addCleanup(commands.stop)
        self.shell = commands.start()

    def test_selection_is_a_distinct_subset_of_fixed_actions(self):
        self.assertEqual(probe.selected_checks({}), set(probe.IDS))
        for bad in [None, "android-icon", ["unknown"], [None], [["android-icon"]], ["android-icon"] * 2]:
            with self.assertRaises(ValueError):
                probe.selected_checks({"selected": bad})
        self.shell.assert_not_called()

    def test_flag_only_omits_settings_and_extensions(self):
        with patch.object(probe.time, "sleep"), patch.object(probe, "onboarding"), \
                patch.object(probe, "main_settings") as settings, patch.object(probe, "sync_flag") as flag, \
                patch.object(probe, "extension_page") as extensions:
            self.shell.return_value = "fixture"
            probe.exercise(probe.selected_checks({"selected": ["android-sync-flag"]}))
            settings.assert_not_called()
            flag.assert_called_once()
            extensions.assert_not_called()

    def test_workstation_entry_point_never_calls_adb(self):
        with patch.dict(os.environ, {}, clear=True), self.assertRaises(RuntimeError):
            probe.main()
        self.shell.assert_not_called()

    def test_external_disabled_or_clipped_buttons_are_never_tapped(self):
        screen = ui(
            element("Allow", package="com.android.permissioncontroller"),
            element("Disabled", enabled=False),
            element("Clipped", rect="[25,2100][750,2350]"),
        )
        for name in ("Allow", "Disabled", "Clipped"):
            self.assertFalse(screen.tap(screen.find(name)))
        self.shell.assert_not_called()

    def test_only_explicit_denial_is_tapped_on_permission_screens(self):
        controller = "com.google.android.permissioncontroller"
        allow = element("Allow", package=controller, resource="permission_allow_button")
        deny = element("Don't allow", package=controller, resource="permission_deny_button")
        self.assertFalse(probe.dismiss_system_prompt(ui(allow)))
        self.shell.assert_not_called()
        self.assertTrue(probe.dismiss_system_prompt(ui(allow, deny)))
        self.shell.assert_called_once_with("input", "tap", 347, 495)

    def test_disable_only_the_reporting_switch_that_was_already_on(self):
        crash = element(resource="send_crash_reports")
        stats = element(resource="send_p3a_reports")
        for toggle in (crash, stats):
            toggle.set("checkable", "true")
            toggle.set("checked", "false")
        disabled = ui(crash, stats)
        stats.set("checked", "true")
        with patch.object(probe, "screen", return_value=disabled):
            probe.decline_diagnostics(ui(crash, stats))
        self.shell.assert_called_once()
        stats.set("checkable", "false")
        with self.assertRaises(RuntimeError):
            probe.decline_diagnostics(ui(crash, stats))

    def test_only_the_browser_menu_and_url_bar_are_selected(self):
        ntp = ui(element("More options", resource="widget_more_option"),
                 element(resource="location_bar"),
                 element(resource="menu_button", rect="[800,1000][900,1120]"),
                 element(resource="url_bar", rect="[200,10][600,110]"))
        with patch.object(probe, "screen", return_value=ntp), patch.object(probe.time, "sleep"):
            probe.open_menu(ntp)
            probe.navigate("flags")
        self.shell.assert_any_call("input", "tap", 850, 1060)
        self.shell.assert_any_call("input", "tap", 400, 60)

    def test_absence_needs_first_step_diagnostics_and_new_tab(self):
        home = ui("New tab", element(resource="url_bar"), element(resource="menu_button"))
        start = ui("Block interruptions when you stream", "Continue")
        end = ui(element(resource="send_crash_reports"), element(resource="onboarding_start_browsing"))
        for pages in ([home], [start, home], [end, home], [start, end, home]):
            with patch.object(probe, "screen", side_effect=pages), patch.object(probe, "decline_diagnostics", return_value=end):
                probe.onboarding(set(probe.IDS))
            self.assertEqual(probe.result_for("android-onboard-toolbar")["baseline"],
                             "absent" if len(pages) == 3 else "inconclusive")

    def test_onboarding_stops_at_opt_in_and_records_only_seen_pages(self):
        pages = [
            ui("Choose a toolbar shortcut", "Next"),
            ui("Customize your menu", "Continue"),
            ui("Help improve Brave", "Continue"),
        ]
        with patch.object(probe, "screen", side_effect=pages), self.assertRaises(RuntimeError):
            probe.onboarding(set(probe.IDS))
        self.assertEqual(self.shell.call_count, 2)
        self.assertEqual(probe.observed, {"android-onboard-menu", "android-onboard-toolbar"})

    def test_missing_lock_row_or_remaining_summary_is_inconclusive(self):
        probe.lock_rows(ui("Settings"), probe.SETTINGS)
        row = element()
        title = element("Browser lock")
        title.set("clickable", "false")
        row.extend([title, element("Turn on screen lock in Android")])
        probe.lock_rows(ui(row), probe.SETTINGS)
        self.assertFalse(probe.observed)

    def test_no_pin_claim_needs_separate_system_evidence(self):
        self.shell.return_value = "isSecure=true"
        probe.lock_rows(ui("Browser lock"), probe.SETTINGS)
        self.assertEqual(probe.observed, {"android-lock-row"})
        self.shell.return_value = "isSecure=false"
        probe.lock_rows(ui("Browser lock"), probe.SETTINGS)
        self.assertIn("android-lock-no-pin", probe.observed)

    def test_flag_search_does_not_accept_generic_password_text(self):
        for label in ("Password manager uses profile store", "brave-android-sync-passwords-in-profile-store"):
            with patch.object(probe, "navigate", return_value=ui("Search flags")), \
                    patch.object(probe, "screen", return_value=ui(label)), patch.object(probe.time, "sleep"):
                probe.sync_flag()
            self.assertEqual("android-sync-flag" in probe.observed, label.startswith("brave-"))

    def test_toggle_must_be_visible_below_title_and_menu_enabled(self):
        for enabled in (False, True):
            toggle = element("Developer mode", rect="[25,620][680,710]" if enabled else "[25,450][680,540]")
            menu = ui("Settings", element("Extensions", enabled=enabled))
            self.assertEqual(probe.extension_toolbar(ui("Extensions", toggle)),
                             "present" if enabled else "inconclusive")
            with patch.object(probe, "open_menu", return_value=menu):
                self.assertEqual(probe.extension_menu(ui()), "present" if enabled else "absent")

    def test_flag_selection_rejects_unrelated_or_ambiguous_controls(self):
        for page in (ui("Unrelated experiment", "Default"), ui("Brave extension support", "Enabled"),
                     ui("Brave extension support", "Default", "Disabled")):
            with self.assertRaises(RuntimeError):
                probe.extension_selector(page, "Default")
        self.shell.assert_not_called()

    def test_flag_change_requires_restart_and_persistent_value(self):
        first = ui("Brave extension support", "Default")
        chosen = ui("Brave extension support", "Enabled", "Relaunch")
        before = (first, probe.extension_selector(first, "Default"))
        with patch.object(probe, "read_extension_flag", side_effect=[before, RuntimeError("reset")]) as read, \
                patch.object(probe, "screen", side_effect=[ui("Enabled", "Disabled"), chosen]), \
                patch.object(probe.time, "sleep"):
            self.shell.side_effect = ["", "", "104", "", "105"]
            with self.assertRaisesRegex(RuntimeError, "reset"):
                probe.set_extension_flag("Default", "Enabled")
            read.assert_called_with("Enabled")
            self.assertEqual(probe.result_for("android-extension-menu")["positive"], "inconclusive")

    def test_all_three_extension_arms_are_measured_separately(self):
        with patch.object(probe, "read_extension_flag", return_value=(ui(), None)), \
                patch.object(probe, "set_extension_flag", return_value=ui()) as change, \
                patch.object(probe, "extension_menu", side_effect=["absent", "present", "absent"]), \
                patch.object(probe, "navigate") as navigate:
            probe.extension_page({"android-extension-menu"})
            self.assertEqual(change.call_count, 2)
            navigate.assert_not_called()
            self.assertEqual(probe.result_for("android-extension-menu"), {
                "id": "android-extension-menu", "flag_id": "brave-android-extensions", "enabled": None,
                "baseline": "absent", "positive": "present", "negative": "absent",
            })
            self.assertEqual(probe.result_for("android-extension-toolbar")["baseline"], "inconclusive")


if __name__ == "__main__":
    unittest.main()
