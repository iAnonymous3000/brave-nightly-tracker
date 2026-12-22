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
        commands = patch.object(probe, "shell")
        self.addCleanup(commands.stop)
        self.shell = commands.start()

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

    def test_onboarding_stops_at_opt_in_and_records_only_seen_pages(self):
        pages = [
            ui("Choose a toolbar shortcut", "Next"),
            ui("Customize your menu", "Continue"),
            ui("Help improve Brave", "Continue"),
        ]
        with patch.object(probe, "screen", side_effect=pages), self.assertRaises(RuntimeError):
            probe.onboarding()
        self.assertEqual(self.shell.call_count, 2)
        self.assertEqual(probe.observed, {"android-onboard-menu", "android-onboard-toolbar"})

    def test_missing_lock_row_or_remaining_summary_is_inconclusive(self):
        probe.lock_rows(ui("Settings"))
        row = element()
        title = element("Browser lock")
        title.set("clickable", "false")
        row.extend([title, element("Turn on screen lock in Android")])
        probe.lock_rows(ui(row))
        self.assertFalse(probe.observed)

    def test_no_pin_claim_needs_separate_system_evidence(self):
        self.shell.return_value = "isSecure=true"
        probe.lock_rows(ui("Browser lock"))
        self.assertEqual(probe.observed, {"android-lock-row"})
        self.shell.return_value = "isSecure=false"
        probe.lock_rows(ui("Browser lock"))
        self.assertIn("android-lock-no-pin", probe.observed)

    def test_toggle_must_be_visible_below_title_and_menu_enabled(self):
        for enabled in (False, True):
            toggle = element("Developer mode", rect="[25,620][680,710]" if enabled else "[25,450][680,540]")
            menu = ui("Settings", element("Extensions", enabled=enabled))
            pages = [ui(), ui("Extensions", toggle)]
            with patch.object(probe, "navigate", side_effect=pages), patch.object(probe, "open_menu", return_value=menu):
                probe.internal_pages()
            self.assertEqual(probe.observed, {"android-extension-toolbar", "android-extension-menu"} if enabled else set())


if __name__ == "__main__":
    unittest.main()
