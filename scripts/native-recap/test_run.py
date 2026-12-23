"""Check that only the pinned fixture and complete matching GoogleTests can pass."""

import io
import json
import tempfile
import unittest
from pathlib import Path

import run


class RecapTests(unittest.TestCase):
    def test_manifest_and_rejection_of_changed_inputs(self):
        pins = json.loads((run.HERE / "pins.json").read_text())
        self.assertEqual(set(pins), {
            run.BASE + ".mm", run.BASE + ".h", run.TEST, run.CHROME,
            run.RECAP + "features.cc", run.RECAP + "webui_constants.h",
        })
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            first = root / next(iter(pins))
            first.parent.mkdir(parents=True)
            first.write_bytes(b"unreviewed revision")
            with self.assertRaisesRegex(ValueError, "Unreviewed bytes"):
                run.load_sources(root)

    def test_inventory_includes_three_distinct_declarations(self):
        case = "TEST_F(Recap, First) {}\n"
        for contents in (case * 3, case, ""):
            with self.assertRaisesRegex(ValueError, "inventory"):
                run.assemble({run.TEST: "namespace {\n" + contents})

    case = (f'<testcase classname="Recap" name="First" file="{run.TEST}" '
            'status="run" result="completed"/>')

    def parse(self, case, code=0):
        xml = ('<testsuites tests="1" failures="0" disabled="0" errors="0">'
               f'<testsuite>{case}</testsuite></testsuites>')
        return run.parse_results(io.StringIO(xml), {"Recap.First": run.TEST}, code)

    def test_only_a_successful_complete_run_passes(self):
        self.assertEqual(self.parse(self.case)["status"], "passed")
        self.assertEqual(self.parse(self.case, 1)["status"], "failed")
        for bad in (self.case.replace("completed", "skipped"), self.case.replace("/>", "><failure/></testcase>")):
            self.assertEqual(self.parse(bad)["status"], "failed")
        for bad in ("", self.case * 2, self.case.replace(run.TEST, "other.mm"),
                    self.case.replace("First", "Other")):
            with self.assertRaises(ValueError):
                self.parse(bad)
