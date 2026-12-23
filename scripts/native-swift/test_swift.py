"""Offline controls for Swift source acquisition and XCTest receipt parsing."""

import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("swift_checks", Path(__file__).with_name("check.py"))
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)


class SwiftChecks(unittest.TestCase):
    def test_requires_clean_matching_case_names_and_totals(self):
        expected = ["Example.testFirst", "Example.testSecond"]
        summary = "Executed 2 tests, with 0 failures (0 unexpected)"
        for style in ("Example.{}", "-[TrackerSwift.Example {}]"):
            cases = [f"Test Case '{style.format(method)}' passed (0.001 seconds)."
                     for method in ("testFirst", "testSecond")]
            output = "\n".join([*cases, summary])
            self.assertTrue(check.named_passes(output, expected))
            for changed in (output.replace("testFirst", "testSecond"),
                            output.replace("testFirst", "testOther"),
                            output.replace("passed", "skipped"), output + "\n" + cases[0],
                            output.replace("0 failures", "1 failure"), summary):
                self.assertFalse(check.named_passes(changed, expected))

    def test_verified_bytes_are_checked_again_before_compilation(self):
        data = b"// synthetic fixture\n"
        path = "ios/brave-ios/Tests/Sample.swift"
        oid = hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()
        suite = {"files": [{"path": path, "sha256": hashlib.sha256(data).hexdigest()}]}
        row = {"files": [{"filename": path, "tagBlob": oid, "mergeBlob": oid, "hasDiff": True}]}
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            with patch.object(check, "download", return_value=data):
                check.verified_files(suite, row, root, "1" * 40, True)
            self.assertEqual(check.verified_files(suite, row, root, "1" * 40, False), [data.decode()])
            with patch.dict(row["files"][0], mergeBlob="0" * 40), self.assertRaises(ValueError):
                check.verified_files(suite, row, root, "1" * 40, False)
            (root / path).write_bytes(data + b"// changed")
            with self.assertRaises(ValueError):
                check.verified_files(suite, row, root, "1" * 40, False)

    def test_no_execution_for_unreviewed_or_inconsistent_inputs(self):
        suite = check.PINS[0]
        source = {"schema": 2, "version": "v1.104.17", "tag_sha": "1" * 40,
                  "browser_sha": "2" * 40, "run_id": "1", "attempt": "1", "batch_id": "snapshot",
                  "results": [{"pr": suite["pr"], "merge": "3" * 40}]}
        with patch.object(check, "execute") as execute:
            self.assertFalse(check.report(source, Path("."), False)["results"])
            source["results"][0].update(merge=suite["merge"], files=[])
            item, = check.report(source, Path("."), False)["results"]
            self.assertEqual((item["status"], item["tests"], item["files"]), ("unavailable", [], []))
            with self.assertRaises(ValueError):
                check.report({**source, "tag_sha": "../master"}, Path("."), True)
            execute.assert_not_called()

    def test_linux_needs_isolated_network_and_unprivileged_user(self):
        with patch.object(check.sys, "platform", "linux"), patch.object(check.os, "geteuid", return_value=0):
            with self.assertRaises(ValueError):
                check.execute({}, [])
        with patch.object(check.sys, "platform", "linux"), patch.object(check.os, "geteuid", return_value=1000), \
             patch.object(check.socket, "if_nameindex", return_value=[(1, "lo"), (2, "eth0")]):
            with self.assertRaises(ValueError):
                check.execute({}, [])


if __name__ == "__main__":
    unittest.main()
