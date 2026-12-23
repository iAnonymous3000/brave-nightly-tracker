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
        self.addCleanup(probe.absent.clear)
        commands = patch.object(probe, "shell")
        self.addCleanup(commands.stop)
        self.shell = commands.start()

    def test_empty_splash_is_not_an_onboarding_screen(self):
        self.shell.side_effect = ["dumped", ET.tostring(ui(element()).root),
                                  "dumped", ET.tostring(ui("Continue").root)]
        with patch.object(probe.time, "sleep"):
            page = probe.screen("first run")
        self.assertEqual(page.text, "Continue")
        self.assertEqual(self.shell.call_count, 4)

    def test_logo_then_disabled_controls_are_not_completed_onboarding(self):
        logo = element()
        logo.set("content-desc", "Brave logo")
        frames = [ui(element()), ui(logo), ui(logo), ui("Continue", element("Next", enabled=False)),
                  ui(logo, element("Continue", enabled=False)), ui(logo, "Continue")]
        # No action is enabled until the final frame.
        for frame in frames[:-1]:
            for node in frame.nodes:
                node.set("clickable", "false")
        self.shell.side_effect = [value for frame in frames for value in ("dumped", ET.tostring(frame.root))]
        with patch.object(probe.time, "sleep"):
            page = probe.screen("first run")
        self.assertIsNotNone(page.control(page.find("Continue")))
        self.assertEqual(self.shell.call_count, 2 * len(frames))
        self.assertFalse(any(call.args[0] == "input" for call in self.shell.call_args_list))

    def test_stalled_logo_times_out_without_observations_or_taps(self):
        frame = ET.tostring(ui("Brave logo").root)
        self.shell.side_effect = ["dumped", frame] * 9
        with patch.object(probe.time, "sleep"), self.assertRaisesRegex(RuntimeError, "No readable browser UI"):
            probe.onboarding(set(probe.IDS))
        self.assertFalse(probe.observed or probe.absent)
        self.assertFalse(any(call.args[0] == "input" for call in self.shell.call_args_list))

    def test_selection_is_a_distinct_subset_of_fixed_actions(self):
        self.assertEqual(probe.selected_checks({}), set(probe.IDS))
        for bad in [None, "android-icon", ["unknown"], [None], [["android-icon"]], ["android-icon"] * 2]:
            with self.assertRaises(ValueError):
                probe.selected_checks({"selected": bad})
        self.shell.assert_not_called()

    def test_flag_only_omits_settings_and_extensions(self):
        with patch.object(probe, "launch_browser"), patch.object(probe, "onboarding"), \
                patch.object(probe, "main_settings") as settings, patch.object(probe, "web_checks") as web:
            selected = probe.selected_checks({"selected": ["android-sync-flag"]})
            probe.exercise(None, selected)
            settings.assert_not_called()
            web.assert_called_once_with(None, selected)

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

    def test_never_provision_a_pin_without_explicit_emulator_and_no_lock(self):
        for responses in (["0"], ["1", "secure=true"], ["1", "no lock state"]):
            self.shell.reset_mock()
            self.shell.side_effect = responses
            with self.assertRaises(RuntimeError):
                probe.search_with_lock()
            self.assertFalse(any(call.args[0] == "locksettings" for call in self.shell.call_args_list))

    def test_lock_search_does_not_count_the_typed_query_as_a_result(self):
        query = element("Browser lock", resource="test/search_query")
        clear = element(resource="clear_text")
        back = element(resource="back_arrow_icon")
        settings = ui(element(resource="search_box"), element(resource="close_menu_id"))
        for results in ([], ["Browser lock"]):
            response = ui(query, clear, back, *results)
            with patch.object(probe, "screen", side_effect=[response, settings]), \
                    patch.object(probe, "secure_device", return_value=True), patch.object(probe.time, "sleep"):
                probe.inspect_settings(settings, {"android-lock-search"})
            self.assertEqual("android-lock-search" in probe.observed, bool(results))

    def test_only_recent_offline_search_can_be_selected(self):
        browser = ui(element("search-fixture.invalid/find?q=synthetic. Connection is not secure", resource="url_bar"))
        recent = element("Recently visited", rect="[5,270][455,350]")
        engine = "search-fixture.invalid"
        for choices, expected in ((ui(engine), False), (ui(engine, "Recently visited"), False),
                                  (ui(recent, engine), True)):
            self.shell.reset_mock()
            with patch.object(probe, "main_settings", return_value=ui("Search engines")), \
                    patch.object(probe, "return_to_browser", return_value=True), \
                    patch.object(probe.time, "sleep"), \
                    patch.object(probe, "screen", side_effect=[ui("Standard tab"), choices, browser]):
                self.assertEqual(probe.recent_search(browser), expected)
            self.assertEqual(("input", "text", "trackercheck") in [call.args for call in self.shell.call_args_list],
                             expected)
        self.shell.reset_mock()
        self.assertFalse(probe.recent_search(ui(element(engine + ".other", resource="url_bar"))))
        self.shell.assert_not_called()

    def test_install_dialog_uses_its_own_label_and_never_taps_a_choice(self):
        browser = ui(element("tracker.invalid. Connection is not secure", resource="url_bar"))
        install = element(resource="universal_install")
        install.append(element("Install and create shortcut"))
        menu = ui("New tab", install, "Settings")
        for sheet, expected in (
            (menu, "inconclusive"),
            (ui("Add to Home screen"), "inconclusive"),
            (ui("Add to home screen", "Shortcuts open in Brave"), "inconclusive"),
            (ui("Add to Home screen", "Shortcuts open in Brave"), "present"),
        ):
            self.shell.reset_mock()
            with patch.object(probe, "open_menu", return_value=menu), patch.object(probe, "screen", return_value=sheet):
                self.assertEqual(probe.install_sheet(browser), expected)
            self.assertEqual([call.args for call in self.shell.call_args_list],
                             [("input", "tap", 347, 495), ("input", "keyevent", "BACK")])

    def test_install_waits_through_an_intermediate_page_without_navigating_back(self):
        browser = ui(element("tracker.invalid", resource="url_bar"))
        menu = ui("Settings", element("Install and create shortcut", resource="universal_install"))
        sheet = ui("Add to Home screen", "Shortcuts open in Brave")
        with patch.object(probe, "open_menu", return_value=menu):
            with patch.object(probe, "screen", side_effect=[browser, browser, sheet]):
                self.assertEqual(probe.install_sheet(browser), "present")
            self.shell.reset_mock()
            with patch.object(probe, "screen", return_value=browser):
                self.assertEqual(probe.install_sheet(browser), "inconclusive")
            self.shell.assert_called_once_with("input", "tap", 347, 495)

    def test_unrelated_install_page_never_triggers_a_menu(self):
        with patch.object(probe, "open_menu") as menu:
            for address in ("tracker.invalid.example", "brave://flags", "tracker.invalid/path"):
                self.assertEqual(probe.install_sheet(ui(element(address, resource="url_bar"))), "inconclusive")
            menu.assert_not_called()
        self.shell.assert_not_called()

    def test_only_the_exact_universal_install_menu_row_opens_the_sheet(self):
        browser = ui(element("tracker.invalid", resource="url_bar"))
        for row in (element("Install and create shortcut", resource="other"),
                    element("Install app", resource="universal_install"),
                    element("Install and create shortcut", resource="universal_install", enabled=False)):
            self.shell.reset_mock()
            with patch.object(probe, "open_menu", return_value=ui("Settings", row)), \
                    patch.object(probe, "screen") as sheet:
                self.assertEqual(probe.install_sheet(browser), "inconclusive")
                sheet.assert_not_called()
            self.shell.assert_called_once_with("input", "keyevent", "BACK")

    def test_menu_must_be_loaded_and_enabled(self):
        menus = [(ui("Settings", element("Extensions", enabled=False)), "absent"),
                 (ui("New tab", "Settings"), "absent"), (ui("Settings"), "inconclusive"),
                 (ui("Settings", "Extensions"), "present")]
        for menu, result in menus:
            with patch.object(probe, "open_menu", return_value=menu):
                self.assertEqual(probe.extension_menu(ui()), result)

    def test_web_results_are_bound_to_requested_action_and_feature(self):
        key = "android-extension-menu"
        valid = dict(id=key, baseline="absent", positive="present", negative="absent",
                     flag_id="brave-android-extensions", enabled=None)
        self.assertEqual(probe.web_results({"results": [valid]}, {key}), {key: valid})
        for results in ([valid, valid], [dict(valid, flag_id="brave-recap")],
                        [dict(valid, id="android-lock-search")], [dict(valid, negative=None)]):
            with self.assertRaises(ValueError):
                probe.web_results({"results": results}, {key})
        with self.assertRaises(ValueError):
            probe.web_results({"results": [valid]}, {"android-sync-flag"})

    def test_unavailable_web_runner_keeps_native_results_and_no_flag_claims(self):
        selected = {"android-onboard-menu", "android-recap"}
        with patch.object(probe, "launch_browser"), patch.object(probe, "onboarding"), \
                patch.object(probe, "web_checks", side_effect=RuntimeError("unavailable")):
            probe.observed.add("android-onboard-menu")
            self.assertEqual(probe.exercise(None, selected), {})
        self.assertEqual(probe.result_for("android-onboard-menu")["baseline"], "present")
        self.assertEqual(probe.result_for("android-recap")["positive"], "inconclusive")


if __name__ == "__main__":
    unittest.main()
