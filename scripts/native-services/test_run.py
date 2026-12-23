"""Offline inventory, extraction and receipt checks."""

import io
import json
import tempfile
import unittest
from pathlib import Path

import run


class ServiceTests(unittest.TestCase):
    name = "Fixture.Case"
    case = '<testcase classname="Fixture" name="Case" file="test.cc" status="run" result="completed"/>'

    def parse(self, case, code=0):
        xml = ('<testsuites tests="1" errors="0" disabled="0" failures="0">'
               f'<testsuite>{case}</testsuite></testsuites>')
        return run.parse_results(io.StringIO(xml), {self.name: "test.cc"}, code)

    def test_inventory(self):
        self.assertEqual([len(names) for _, names in run.SUITES.values()], [2, 3])
        pins = json.loads((run.HERE / "pins.json").read_text())
        self.assertEqual(set(pins), {
            "browser/ai_chat/file_text_extractor_base.cc",
            "components/ai_chat/content/browser/pdf_text_helper.cc",
            *(base + suffix for base in run.SUITES for suffix in (".cc", ".h", "_unittest.cc")),
        })
        for digest in pins.values():
            self.assertRegex(digest, r"^[a-f0-9]{64}$")

    def test_rejected_source_precedes_compilation(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for path in json.loads((run.HERE / "pins.json").read_text()):
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text("changed")
            with self.assertRaisesRegex(ValueError, "Unreviewed source"):
                run.load_sources(root)

    def test_extract_is_verbatim_and_unambiguous(self):
        block = "void Fn() {\n  if (x) {\n    call();\n  }\n}"
        self.assertEqual(run.extract("before\n" + block + "\nafter", "void Fn("), block)
        for bad in ("", block + "\n" + block, block[:-1]):
            with self.assertRaises(ValueError):
                run.extract(bad, "void Fn(")

    def test_reject_displaced_or_incomplete_results(self):
        for case in ("", self.case * 2, self.case.replace("test.cc", "other.cc"),
                     self.case.replace("Fixture", "Other")):
            with self.subTest(case=case), self.assertRaises(ValueError):
                self.parse(case)

    def test_only_completed_tests_and_clean_exit_are_credited(self):
        self.assertEqual(self.parse(self.case)["status"], "passed")
        self.assertEqual(self.parse(self.case, code=1)["status"], "failed")
        for case in (self.case.replace("completed", "skipped"), self.case.replace("run", "notrun"),
                     self.case.replace("/>", "><failure/></testcase>")):
            self.assertEqual(self.parse(case)["status"], "failed")
