"""Tests of the offline release, assembly and receipt boundaries."""

import io
import json
import tempfile
import unittest
from pathlib import Path

import run


class SourceTests(unittest.TestCase):
    def test_only_the_reviewed_five_inputs_can_be_loaded(self):
        pins = json.loads((run.HERE / "pins.json").read_text())
        self.assertEqual(set(pins), {
            run.BASE + ".cc", run.BASE + ".h", run.TEST,
            "chromium/" + run.FOLDER + run.DELEGATE,
            "patches/" + run.FOLDER.replace("/", "-") + run.DELEGATE + ".patch",
        })
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            file = root / next(iter(pins))
            file.parent.mkdir(parents=True)
            file.write_bytes(b"unreviewed data")
            with self.assertRaisesRegex(ValueError, "Unreviewed bytes"):
                run.load_sources(root)

    def test_requires_exact_base_result_and_patch_context(self):
        before = "unchanged\nold\n"
        after = "unchanged\nnew\n"
        diff = (f"index {run.blob_id(before)}..{run.blob_id(after)} 100644\n"
                "@@ -1,2 +1,2 @@\n unchanged\n-old\n+new\n")
        base = "chromium/" + run.FOLDER + run.DELEGATE
        patch = "patches/" + run.FOLDER.replace("/", "-") + run.DELEGATE + ".patch"
        self.assertEqual(run.patched({base: before, patch: diff}), after)
        for raw, change in [(after, diff), (before, diff.replace("+new", "+other")),
                            (before, diff.replace(" unchanged", " changed"))]:
            with self.assertRaises(ValueError):
                run.patched({base: raw, patch: change})

    def test_duplicate_or_missing_methods_cannot_decrease_expected_count(self):
        case = "TEST_F(Selection, First) {}\n"
        for contents in (case * 3, case, ""):
            with self.assertRaisesRegex(ValueError, "case count"):
                run.assemble({run.TEST: "namespace {\n" + contents})


class ReceiptTests(unittest.TestCase):
    case = (f'<testcase classname="Menu" name="First" file="{run.TEST}" '
            'status="run" result="completed"/>')

    def parse(self, case, code=0):
        xml = ('<testsuites tests="1" failures="0" disabled="0" errors="0">'
               f'<testsuite>{case}</testsuite></testsuites>')
        return run.parse_results(io.StringIO(xml), {"Menu.First": run.TEST}, code)

    def test_incomplete_duplicate_or_unknown_receipts_are_rejected(self):
        for bad in ("", self.case * 2, self.case.replace(run.TEST, "other.cc"),
                    self.case.replace("First", "Other")):
            with self.assertRaises(ValueError):
                self.parse(bad)

    def test_only_completed_assertions_from_a_successful_process_count(self):
        self.assertEqual(self.parse(self.case)["status"], "passed")
        self.assertEqual(self.parse(self.case, 1)["status"], "failed")
        for bad in ("skipped", "suppressed"):
            self.assertEqual(self.parse(self.case.replace("completed", bad))["status"], "failed")
        result = self.parse(self.case.replace("/>", "><failure/></testcase>"))
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["results"][0]["status"], "failed")
