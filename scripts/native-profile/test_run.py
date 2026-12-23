"""Offline checks of the source and GoogleTest receipt gates."""

import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("profile_runner", Path(__file__).with_name("run.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class ProfileRunnerTest(unittest.TestCase):
    case = ('<testcase classname="Session" name="Notify" file="migration_unittest.cc" '
            'status="run" result="completed"/>')

    def parse(self, xml, code=0):
        root = ('<testsuites tests="1" failures="0" errors="0" disabled="0">'
                f'<testsuite>{xml}</testsuite></testsuites>')
        return runner.parse(io.StringIO(root), {"Session.Notify": "migration_unittest.cc"}, code)

    def test_requires_successful_process(self):
        self.assertEqual(self.parse(self.case)["status"], "passed")
        self.assertEqual(self.parse(self.case, 1)["status"], "failed")

    def test_requires_one_result_per_expected_file_and_name(self):
        for xml in ("", self.case * 2, self.case.replace("Session", "Other"),
                    self.case.replace("migration_unittest.cc", "other.cc")):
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

    def test_patch_verifies_old_and_new_blob_identity(self):
        source = runner.CHROMIUM + "sync/example.cc"
        change = "patches/components-password_manager-core-browser-sync-example.cc.patch"
        before, after = "a\nold\nz\n", "a\nnew\nz\n"
        diff = (f"index {runner.blob_id(before)}..{runner.blob_id(after)} 100644\n"
                "@@ -1,3 +1,3 @@\n a\n-old\n+new\n z\n")
        files = {source: before, change: diff}
        self.assertEqual(runner.patched(files, "sync/example"), after)
        for broken in [{source: after}, {change: diff.replace("+new", "+other")}]:
            with self.subTest(change=broken), self.assertRaises(ValueError):
                runner.patched(files | broken, "sync/example")
