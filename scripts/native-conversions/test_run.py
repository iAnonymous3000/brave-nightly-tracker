"""Offline evidence and boundary tests for conversions."""
import importlib.util
from io import StringIO
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("conversion_runner", Path(__file__).with_name("run.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class ConversionHarnessTest(unittest.TestCase):
    def test_inventory(self):
        self.assertEqual(len(runner.TEST_RANGES), 20)
        self.assertEqual(len(runner.PANEL_RANGES), 3)
        self.assertIn(runner.SOURCE, runner.PINS)
        self.assertIn(runner.PANEL, runner.PINS)
        self.assertIn(runner.INTERNALS + ".cc", runner.PINS)
        for name in ("conversions.cc", "conversions.h", "conversions_test_base.cc"):
            self.assertIn(runner.CV + name, runner.PINS)
        for pin in runner.PINS.values():
            self.assertRegex(pin, r"^[a-f0-9]{64}$")

    def test_selected_bodies(self):
        body = "TEST_F(\n  BraveAdsConversionsTest, Example) {\n EXPECT_TRUE(Check());\n}\n"
        with patch.object(runner, "TEST_RANGES", [(2, 5)]):
            selected, expected = runner.select("\n" + body + "void Other() {}\n")
            self.assertEqual(selected, '#line 2 "' + runner.SOURCE + '"\n' + body)
            self.assertEqual(expected, {"BraveAdsConversionsTest.Example": runner.SOURCE})
            for invalid in ("", body, "\n" + body.replace("Example", "DISABLED_Example")):
                with self.assertRaises(ValueError):
                    runner.select(invalid)

    def test_panel_cases_use_their_own_source(self):
        body = "TEST_F(BraveAdsAdsInternalsUtilTest, Example) {\n EXPECT_TRUE(Check());\n}\n"
        with patch.object(runner, "PANEL_RANGES", [(1, 3)]):
            selected, expected = runner.select(body, runner.PANEL)
            self.assertEqual(selected, '#line 1 "' + runner.PANEL + '"\n' + body)
            self.assertEqual(expected, {"BraveAdsAdsInternalsUtilTest.Example": runner.PANEL})
            with self.assertRaises(ValueError):
                runner.select(body.replace("AdsInternalsUtil", "Conversions"), runner.PANEL)

    def test_changed_input_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp).resolve()
            target = source / next(iter(runner.PINS))
            target.parent.mkdir(parents=True)
            target.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "Changed source"):
                runner.stage(source, source / "build")
            self.assertFalse((source / "build").exists())

    def test_receipts_bind_name_and_file(self):
        expected = {"Suite.Test": "test.cc"}
        case = '<testcase classname="Suite" name="Test" file="test.cc" status="run" result="completed"/>'
        def check(row, rc=0):
            return runner.parse_results(StringIO(
                '<testsuites tests="1" errors="0" failures="0" disabled="0"><testsuite>'
                + row + '</testsuite></testsuites>'), expected, rc)
        self.assertEqual(check(case)["status"], "passed")
        for invalid in ("", case + case, case.replace("test.cc", "other.cc"), case.replace("Suite", "Other")):
            with self.assertRaises(ValueError):
                check(invalid)
        self.assertEqual(check(case, 1)["status"], "failed")
        self.assertEqual(check(case.replace("completed", "skipped"))["status"], "failed")
        self.assertEqual(check(case.replace("/>", "><failure/></testcase>"))["status"], "failed")


if __name__ == "__main__":
    unittest.main()
