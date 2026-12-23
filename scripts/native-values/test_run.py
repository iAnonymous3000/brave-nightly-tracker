"""Run with python3 -B -m unittest discover -s scripts/native-values."""

import io
import unittest

import run


class Results(unittest.TestCase):
    name = "ValueConversionUtilsUnitTest.Example"
    case = (f'<testcase classname="ValueConversionUtilsUnitTest" name="Example" file="{run.TEST}" '
            'status="run" result="completed"/>')
    probe = ('endpointCount="7" requestedIndex="7" parsedIndex="7" '
             'inputMicros="1700000000123750" outputMillis="1700000000123"')

    def parse(self, case, probe=None, code=0):
        attributes = self.probe if probe is None else probe
        xml = (f'<testsuites tests="1" errors="0" disabled="0" failures="0" {attributes}>'
               f'<testsuite>{case}</testsuite></testsuites>')
        return run.parse_results(io.StringIO(xml), {self.name}, code)

    def test_probe_is_distinct_from_test_inventory(self):
        result = self.parse(self.case)
        self.assertEqual(result["status"], "passed")
        self.assertEqual(len(result["results"]), 1)
        self.assertEqual(result["endpointProbe"]["parsedIndex"], 7)
        self.assertFalse(result["endpointProbe"]["inRange"])
        fixed = self.parse(self.case, self.probe.replace('parsedIndex="7"', 'parsedIndex="0"'))
        self.assertTrue(fixed["endpointProbe"]["inRange"])

    def test_clock_probe_preserves_observed_fraction(self):
        fractional = self.probe.replace('outputMillis="1700000000123"', 'outputMillis="1700000000123.75"')
        self.assertTrue(self.parse(self.case)["permissionDateProbe"]["wholeMillis"])
        self.assertFalse(self.parse(self.case, fractional)["permissionDateProbe"]["wholeMillis"])

    def test_requires_matching_observation(self):
        with self.assertRaises(KeyError):
            self.parse(self.case, "")
        with self.assertRaises(ValueError):
            self.parse(self.case, self.probe.replace('requestedIndex="7"', 'requestedIndex="8"'))

    def test_unexpected_result_never_passes(self):
        for case in ("", self.case * 2, self.case.replace(run.TEST, "other.cc"),
                     self.case.replace("Example", "Different")):
            with self.subTest(case=case), self.assertRaises(ValueError):
                self.parse(case)
        for case in (self.case.replace("completed", "skipped"),
                     self.case.replace("/>", "><failure/></testcase>")):
            self.assertEqual(self.parse(case)["status"], "failed")
        self.assertEqual(self.parse(self.case, code=1)["status"], "failed")
