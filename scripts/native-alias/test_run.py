"""Guard extraction, pinned input set and receipt scope."""

import io
import json
import tempfile
import unittest
from pathlib import Path

import run


class AliasTests(unittest.TestCase):
    row = (f'<testcase file="{run.TEST}" name="{run.CASE}" classname="{run.SUITE}" '
           'status="run" result="completed"/>')

    def receipt(self, row, code=0):
        xml = ('<testsuites tests="1" errors="0" failures="0" disabled="0">'
               f'<testsuite>{row}</testsuite></testsuites>')
        return run.receipt(io.StringIO(xml), code)

    def test_input_scope(self):
        pins = json.loads((run.HERE / "pins.json").read_text())
        self.assertEqual(set(pins), {run.BASE + ".cc", run.TEST, "chromium/base/files/file_path.cc",
                                     "chromium/base/files/file_path.h"})
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for path in pins:
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text("not reviewed")
            with self.assertRaisesRegex(ValueError, "Unreviewed"):
                run.load_sources(root)

    def test_block_is_verbatim_and_unambiguous(self):
        code = "void Alias() {\n  if (ok) {\n    call();\n  }\n}"
        self.assertEqual(run.block("before\n" + code + "\nafter", "void Alias()"), code)
        for bad in ("", code + "\n" + code, code[:-1]):
            with self.assertRaises(ValueError):
                run.block(bad, "void Alias()")

    def test_exact_filename_test_only(self):
        for invalid in ("", self.row * 2, self.row.replace(run.TEST, "other.cc"),
                        self.row.replace(run.CASE, "Other"), self.row.replace(run.SUITE, "Other")):
            with self.assertRaises(ValueError):
                self.receipt(invalid)

    def test_only_complete_run_counts(self):
        self.assertEqual(self.receipt(self.row)["status"], "passed")
        self.assertEqual(self.receipt(self.row, code=1)["status"], "failed")
        for old, new in (("completed", "skipped"), ('"run"', '"notrun"'), ("/>", "><failure/></testcase>")):
            self.assertEqual(self.receipt(self.row.replace(old, new))["results"][0]["status"], "failed")
