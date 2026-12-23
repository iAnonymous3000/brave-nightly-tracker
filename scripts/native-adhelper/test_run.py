"""Offline tests for the AdsTabHelper inputs and probe receipts."""
import importlib.util
from io import StringIO
from pathlib import Path
import re
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("adhelper_runner", Path(__file__).with_name("run.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


def receipt(rows, code=0, failures=0):
    return runner.parse_results(StringIO(
        f'<testsuites tests="4" errors="0" failures="{failures}" disabled="0"><testsuite>'
        + "".join(rows) + '</testsuite></testsuites>'), code)


class AdHelperTest(unittest.TestCase):
    def setUp(self):
        self.rows = [
            f'<testcase classname="AdHelperProbe" name="{probe.split(".")[1]}" '
            'file="checks.h" status="run" result="completed"/>'
            for probe in runner.PROBES
        ]

    def test_inventory(self):
        tests = (runner.HERE / "checks.h").read_text()
        names = re.findall(r"^TEST\(AdHelperProbe, (\w+)\)", tests, re.M)
        self.assertEqual(len(names), 4)
        self.assertEqual(tuple("AdHelperProbe." + n for n in names), runner.PROBES)
        for pin in runner.PINS.values():
            self.assertRegex(pin, r"^[a-f0-9]{64}$")

    def test_changed_or_unexpected_inputs_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            target = root / next(iter(runner.PINS))
            target.parent.mkdir(parents=True)
            target.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "Changed ad helper input"):
                runner.load_sources(root)
            with patch.dict(runner.PINS, {"other.cc": "0" * 64}):
                with self.assertRaisesRegex(ValueError, "Unexpected ad helper inputs"):
                    runner.load_sources(root)

    def test_custom_probes_only(self):
        result = receipt(self.rows[::-1])
        self.assertEqual(result["status"], "passed")
        self.assertEqual(result["probes"], list(runner.PROBES))
        self.assertEqual(result["results"], [])

    def test_missing_and_unrecognized_results_rejected(self):
        first, *rest = self.rows
        for invalid in ("", rest[0], first.replace("AdHelperProbe", "Other"),
                        first.replace("checks.h", "browser_test.cc")):
            with self.assertRaises(ValueError):
                receipt([invalid, *rest])

    def test_failed_or_skipped_case_withholds_all_evidence(self):
        first, *rest = self.rows
        for result in (receipt(self.rows, code=1), receipt(self.rows, failures=1),
                       receipt([first.replace("completed", "skipped"), *rest]),
                       receipt([first.replace("/>", "><failure/></testcase>"), *rest])):
            self.assertEqual(result["status"], "failed")
            self.assertEqual(result["results"], [])
            self.assertEqual(result["probes"], [])


if __name__ == "__main__":
    unittest.main()
