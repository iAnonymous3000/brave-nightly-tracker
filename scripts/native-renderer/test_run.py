"""Guard the boundary between a parameter invocation and its parent test."""
from copy import deepcopy
import unittest

import run


class InventoryTests(unittest.TestCase):
    def setUp(self):
        suite, test = run.PARAMETER.split(".")
        self.names = [test + suffix for suffix in ["/Dollar", "/Euro"]]
        self.expected = {suite + "." + name: ("tests.cc", run.PARAMETER) for name in self.names}
        self.tests = [{"name": name, "status": "RUN", "result": "COMPLETED"} for name in self.names]
        self.report = {"tests": 2, "failures": 0, "testsuites": [{"name": suite, "testsuite": self.tests}]}

    def test_parameters_count_once(self):
        receipt = run.collect(self.expected, self.report, 0)
        self.assertEqual(receipt["invocations"], 2)
        self.assertEqual(len(receipt["results"]), 1)
        self.assertEqual(receipt["results"][0]["name"], run.PARAMETER)

    def test_all_invocations_must_finish(self):
        for change in [{"name": self.names[0]}, {"name": "Unrelated"}, {"result": "SKIPPED"},
                       {"failures": ["Mismatch"]}, {"status": "NOTRUN"}]:
            report = deepcopy(self.report)
            report["testsuites"][0]["testsuite"][1].update(change)
            with self.assertRaises(ValueError):
                run.collect(self.expected, report, 0)
        with self.assertRaises(ValueError):
            run.collect(self.expected, self.report, 1)
        self.tests.pop()
        with self.assertRaises(ValueError):
            run.collect(self.expected, self.report, 0)

    def test_pins_cover_all_fixtures_and_implementations(self):
        self.assertEqual(sum(key.startswith(run.DATA) for key in run.PINS), 15)
        for name in ["order_extractor", "order_extractor_selector_util",
                     "order_id_extractor_util", "order_value_extractor_util"]:
            self.assertIn(run.PREFIX + name + ".cc", run.PINS)
        for digest in run.PINS.values():
            self.assertRegex(digest, "^[0-9a-f]{64}$")
