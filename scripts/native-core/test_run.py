"""Offline guardrail tests. Run with python3 -B -m unittest discover -s scripts/native-core."""

import io
import unittest

import run


class ResultTests(unittest.TestCase):
    expected = {"Example.Foo": "example_unittest.cc"}
    case = ('<testcase classname="Example" name="Foo" file="example_unittest.cc" '
            'status="run" result="completed"/>')

    def parse(self, contents, exit_code=0):
        xml = ('<testsuites tests="1" failures="0" disabled="0" errors="0">'
               f'<testsuite>{contents}</testsuite></testsuites>')
        return run.parse_results(io.StringIO(xml), self.expected, exit_code)

    def test_requires_successful_process(self):
        self.assertEqual(self.parse(self.case)["status"], "passed")
        self.assertEqual(self.parse(self.case, 1)["status"], "failed")

    def test_requires_exact_inventory(self):
        for bad in ("", self.case * 2, self.case.replace("Foo", "Bar"),
                    self.case.replace("example_unittest.cc", "elsewhere.cc")):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.parse(bad)

    def test_rejects_skipped_and_failed_cases(self):
        for case, expected in [
            (self.case.replace("completed", "skipped"), "skipped"),
            (self.case.replace('status="run"', 'status="notrun"'), "skipped"),
            (self.case.replace("/>", "><failure/></testcase>"), "failed"),
        ]:
            result = self.parse(case)
            self.assertEqual(result["status"], "failed")
            self.assertEqual(result["results"][0]["status"], expected)


class PatchTests(unittest.TestCase):
    def test_base_and_result_are_both_bound(self):
        path = "chromium/components/sync/base/fixture.cc"
        patch = "patches/components-sync-base-fixture.cc.patch"
        before, after = "old\n", "new\n"
        diff = (f"index {run.blob_id(before)}..{run.blob_id(after)} 100644\n"
                "@@ -1,1 +1,1 @@\n-old\n+new\n")
        self.assertEqual(run.patched({path: before, patch: diff}, "fixture.cc"), after)
        for raw, change in [(after, diff), (before, diff.replace("+new", "+other"))]:
            with self.assertRaises(ValueError):
                run.patched({path: raw, patch: change}, "fixture.cc")
