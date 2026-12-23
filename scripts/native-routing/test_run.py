"""Offline guard checks for isolated download probes."""

import io
import json
import tempfile
import unittest
from pathlib import Path

import run


class RoutingTests(unittest.TestCase):
    def setUp(self):
        self.rows = [
            f'<testcase classname="{run.SUITE}" name="{name}" file="{run.TEST}" '
            'status="run" result="completed"/>' for name in run.CASES
        ]

    def parse(self, rows, code=0):
        xml = ('<testsuites tests="3" errors="0" disabled="0" failures="0">'
               f'<testsuite>{"".join(rows)}</testsuite></testsuites>')
        return run.receipt(io.StringIO(xml), code)

    def test_unreviewed_inputs_cannot_be_compiled(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name in json.loads((run.HERE / "pins.json").read_text()):
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_text("unreviewed")
            with self.assertRaisesRegex(ValueError, "Unreviewed source"):
                run.load_sources(root)

    def test_patches_check_inputs_context_and_final_blob(self):
        old = "a\nb\nc\nd\n"
        new = "a\nadded\nb\nc\nreplaced\n"
        diff = (f"index {run.blob(old)}..{run.blob(new)} 100644\n"
                "@@ -1,2 +1,3 @@\n a\n+added\n b\n"
                "@@ -4,1 +5,1 @@\n-d\n+replaced\n")
        def apply(text, changes):
            return run.patched({"chromium/test.cc": text, "patches/test.cc.patch": changes}, "test.cc")
        self.assertEqual(apply(old, diff), new)
        for data, patch in ((new, diff), (old, diff.replace("-d", "-wrong")),
                            (old, diff.replace("+added", "+other"))):
            with self.assertRaises(ValueError):
                apply(data, patch)

    def test_probes_never_count_as_full_browser_tests(self):
        report = self.parse(self.rows)
        self.assertEqual(report["status"], "passed")
        self.assertEqual(report["results"], [])
        self.assertEqual([r["id"] for r in report["probes"]], list(run.CASES.values()))
        self.assertEqual(self.parse(self.rows, code=1)["status"], "failed")
        for old, new in (("completed", "skipped"), ('"run"', '"notrun"'), ("/>", "><failure/></testcase>")):
            report = self.parse([self.rows[0].replace(old, new), *self.rows[1:]])
            self.assertEqual(report["status"], "failed")
            self.assertEqual(report["probes"][0]["status"], "failed")
            self.assertEqual(report["results"], [])

    def test_exact_inventory_only(self):
        first, second, third = self.rows
        for rows in ([first, second], [first, second, second], [first, second, third, first],
                     [first, second, third.replace(run.SUITE, "Other")],
                     [first, second, third.replace(run.TEST, "different.cc")]):
            with self.assertRaises(ValueError):
                self.parse(rows)
