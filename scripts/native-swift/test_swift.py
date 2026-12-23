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
    def future_audit(self):
        suite = next(s for s in check.PINS if s["template"] == "TabManager")
        path = suite["files"][0]["path"]
        item = {"filename": path, "hasDiff": True, "mergeBlob": "a" * 40, "tagBlob": "a" * 40}
        row = {"pr": 100, "merge": "b" * 40, "files": [item]}
        candidate = {"name": suite["tests"][0].split(".")[1],
                     "matches": [{"pr": row["pr"], "merge_sha": row["merge"]}]}
        file = {"path": path, "framework": "xctest", "release_blob": item["tagBlob"], "candidates": [candidate]}
        return suite, {"schema": 2, "version": "v1.104.18", "tag_sha": "1" * 40, "browser_sha": "2" * 40,
                       "run_id": "1", "attempt": "1", "batch_id": "new", "results": [row],
                       "native_plan": {"files": [file]}}

    def test_future_match_selects_only_unmodified_methods_and_records_the_actual_merge(self):
        suite, audit = self.future_audit()
        row = audit["results"][0]
        extra = {**row, "pr": 101}
        audit["results"].append(extra)
        candidate = audit["native_plan"]["files"][0]["candidates"][0]
        candidate["matches"].append({"pr": 101, "merge_sha": extra["merge"]})
        self.assertEqual(check.suite_rows(suite, audit), [row])
        # This is selection only. No XCTest result is inferred from a metadata match.
        with patch.object(check, "verified_files", return_value=[]) as verify, patch.object(check, "execute") as run:
            result, = check.report(audit, Path("."), True)["results"]
            self.assertEqual((result["pr"], result["merge"], result["status"]), (100, row["merge"], "selected"))
            verify.assert_called_once_with(suite, row, Path("."), audit["tag_sha"], True)
            run.assert_not_called()
        pinned = {"pr": suite["pr"], "merge": suite["merge"], "files": []}
        audit["results"].append(pinned)
        self.assertEqual(check.suite_rows(suite, audit), [pinned])

    def test_future_match_requires_path_blob_method_and_merge_link(self):
        suite, audit = self.future_audit()
        row = audit["results"][0]
        item = row["files"][0]
        file = audit["native_plan"]["files"][0]
        candidate = file["candidates"][0]
        match = candidate["matches"][0]
        for target, edits in [
            (audit, {"native_plan": None}), (file, {"framework": "gtest"}), (file, {"path": "other.swift"}),
            (file, {"release_blob": "4" * 40}), (candidate, {"name": "testUnknown"}),
            (match, {"pr": 101}), (match, {"merge_sha": "3" * 40}), (item, {"filename": "other.swift"}),
            (item, {"mergeBlob": "7" * 40}), (item, {"hasDiff": False}), (item, {"hasDiff": 1}),
        ]:
            with self.subTest(edits=edits), patch.dict(target, edits):
                self.assertEqual(check.suite_rows(suite, audit), [])
        for invalid in ["0" * 40, "A" * 40, "a" * 39, "", None]:
            with patch.dict(row, merge=invalid), patch.dict(match, merge_sha=invalid):
                self.assertEqual(check.suite_rows(suite, audit), [])
            with patch.dict(item, tagBlob=invalid, mergeBlob=invalid), patch.dict(file, release_blob=invalid):
                self.assertEqual(check.suite_rows(suite, audit), [])
        with patch.object(check, "execute") as run:
            with tempfile.TemporaryDirectory() as folder:
                unavailable, = check.report(audit, Path(folder), False)["results"]
                self.assertEqual(unavailable["status"], "unavailable")
                run.assert_not_called()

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
            with patch.object(check, "download", return_value=data) as fetch:
                check.verified_files(suite, row, root, "1" * 40, True)
                # Two suites can share one source. Recheck its pin on every use.
                check.verified_files(suite, row, root, "1" * 40, True)
                fetch.assert_called_once()
            self.assertEqual(check.verified_files(suite, row, root, "1" * 40, False), [data.decode()])
            with patch.dict(row["files"][0], mergeBlob="0" * 40), self.assertRaises(ValueError):
                check.verified_files(suite, row, root, "1" * 40, False)
            (root / path).write_bytes(data + b"// changed")
            with self.assertRaises(ValueError):
                check.verified_files(suite, row, root, "1" * 40, False)

    def test_tab_manager_and_url_suites_have_distinct_assertion_origins(self):
        manager, = [s for s in check.PINS if s["template"] == "TabManager"]
        getters, = [s for s in check.PINS if s["template"] == "TabState"]
        self.assertEqual(manager["files"][0], getters["files"][0])
        self.assertEqual(manager["basis"], "upstream-methods")
        self.assertEqual(getters["basis"], "adapted")
        self.assertEqual(len(set(manager["tests"])), 45)
        self.assertTrue(all(t.startswith("TabManagerTests.test") for t in manager["tests"]))
        self.assertFalse(any("QueryAddedSession" in t or "Persisted" in t or "DelegateMethodWithName" in t
                             for t in manager["tests"]))

    def test_no_execution_for_unreviewed_or_inconsistent_inputs(self):
        suite = check.PINS[0]
        source = {"schema": 2, "version": "v1.104.17", "tag_sha": "1" * 40,
                  "browser_sha": "2" * 40, "run_id": "1", "attempt": "1", "batch_id": "snapshot",
                  "results": [{"pr": suite["pr"], "merge": "3" * 40}]}
        with patch.object(check, "execute") as execute:
            self.assertFalse(check.report(source, Path("."), False)["results"])
            source["results"][0].update(merge=suite["merge"], files=[])
            items = check.report(source, Path("."), False)["results"]
            self.assertEqual(len(items), 2)
            for item in items:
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
