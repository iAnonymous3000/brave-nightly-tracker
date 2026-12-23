"""Offline source and result integrity checks for the Ads policy harness."""

import io
import json
import tempfile
import unittest
from pathlib import Path

import run


class PolicyTests(unittest.TestCase):
    def setUp(self):
        self.rows = [
            f'<testcase classname="{run.SUITE}" name="{name}" file="{run.TEST}" '
            'status="run" result="completed"/>' for name in run.CASES
        ]

    def parse(self, rows, code=0, errors=0):
        xml = (f'<testsuites tests="3" errors="{errors}" disabled="0" failures="0">'
               f'<testsuite>{"".join(rows)}</testsuite></testsuites>')
        return run.parse_results(io.StringIO(xml), code)

    def test_edited_source_rejected_before_assembly(self):
        pins = json.loads((run.HERE / "pins.json").read_text())
        self.assertEqual(set(pins), {run.SERVICE, run.TEST})
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for path in pins:
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text("different")
            with self.assertRaisesRegex(ValueError, "Unreviewed Ads source"):
                run.load_sources(root)

    def test_definitions_are_selected_exactly_once_and_verbatim(self):
        service = [f"void AdsServiceImpl::{name}() {{\n  if (b) {{\n    call();\n  }}\n}}"
                   for name in run.METHODS]
        tests = [f"TEST_F(\n  {run.SUITE},\n  {name}) {{\n  EXPECT_TRUE(b);\n}}" for name in run.CASES]
        source = "\n".join(service)
        bodies = "\n".join(tests)
        code = run.assemble({run.SERVICE: source + "\nvoid Other() {\n}", run.TEST: bodies})
        self.assertNotIn("Other", code)
        for part in service + tests:
            self.assertEqual(code.count(part), 1)
        for changed in (source + "\n" + service[0], source[:-1], ""):
            with self.subTest(source=changed[-12:]), self.assertRaises(ValueError):
                run.assemble({run.SERVICE: changed, run.TEST: bodies})
        for changed in (bodies + "\n" + tests[0], bodies.replace("TEST_F", "DISABLED_TEST_F")):
            with self.assertRaises(ValueError):
                run.assemble({run.SERVICE: source, run.TEST: changed})

    def test_inventory_must_be_exact(self):
        first, second, third = self.rows
        for rows in ([first, second], [first, second, second], [first, second, third, first],
                     [first, second, third.replace(run.SUITE, "Other")],
                     [first, second, third.replace(run.TEST, "different.cc")]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                self.parse(rows)

    def test_only_clean_execution_gets_credit(self):
        report = self.parse(self.rows)
        self.assertEqual(report["status"], "passed")
        self.assertEqual([r["name"] for r in report["results"]], [run.SUITE + "." + n for n in run.CASES])
        self.assertEqual(self.parse(self.rows, code=1)["status"], "failed")
        self.assertEqual(self.parse(self.rows, errors=1)["status"], "failed")
        for old, new in (("completed", "skipped"), ('"run"', '"notrun"'), ("/>", "><failure/></testcase>")):
            rows = [self.rows[0].replace(old, new), *self.rows[1:]]
            self.assertEqual(self.parse(rows)["status"], "failed")
