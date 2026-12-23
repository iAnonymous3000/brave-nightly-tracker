"""Offline checks of the source and GoogleTest receipt gates."""

import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("client_runner", Path(__file__).with_name("run.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class ClientRunnerTest(unittest.TestCase):
    case = ('<testcase classname="Session" name="Notify" file="client_unittest.cc" '
            'status="run" result="completed"/>')

    def parse(self, xml, code=0):
        root = ('<testsuites tests="1" failures="0" errors="0" disabled="0">'
                f'<testsuite>{xml}</testsuite></testsuites>')
        return runner.parse(io.StringIO(root), {"Session.Notify": "client_unittest.cc"}, code)

    def test_requires_successful_process(self):
        self.assertEqual(self.parse(self.case)["status"], "passed")
        self.assertEqual(self.parse(self.case, 1)["status"], "failed")

    def test_requires_one_result_per_expected_file_and_name(self):
        for xml in ("", self.case * 2, self.case.replace("Session", "Other"),
                    self.case.replace("client_unittest.cc", "other.cc")):
            with self.subTest(xml=xml), self.assertRaises(ValueError):
                self.parse(xml)

    def test_skips_and_failures_are_not_passes(self):
        for xml in [self.case.replace("completed", "skipped"),
                    self.case.replace('"run"', '"notrun"'),
                    self.case.replace("/>", "><failure/></testcase>")]:
            with self.subTest(xml=xml):
                self.assertEqual(self.parse(xml)["status"], "failed")

    def test_changed_dependency_stops_before_compilation(self):
        manifest = json.loads((runner.HERE / "pins.json").read_text())
        with tempfile.TemporaryDirectory() as root:
            first = Path(root, next(iter(manifest)))
            first.parent.mkdir(parents=True)
            first.write_text("different content")
            with self.assertRaisesRegex(ValueError, "Unreviewed dependency"):
                runner.run(Path(root))
