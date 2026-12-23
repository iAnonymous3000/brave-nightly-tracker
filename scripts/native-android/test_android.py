"""Offline selection, compile-input and receipt controls."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import collect
import stage


class AndroidComponentTests(unittest.TestCase):
    def setUp(self):
        self.classes = [stage.TOOLBAR, stage.PANEL]
        self.lines = [f"JUNIT {c}#{collect.CASES[c]} passed" for c in self.classes] + ["FINISHED 2"]
        self.plan = dict(classes=self.classes, tag_sha="f" * 40)

    def test_local_probes_never_become_named_upstream_results(self):
        receipt = collect.collect(self.plan, self.lines, 0)
        self.assertEqual(receipt["status"], "passed")
        self.assertEqual(receipt["results"], [])
        self.assertEqual(receipt["probes"], ["AndroidProbe.ToolbarPolicy", "AndroidProbe.SidePanelSizing"])
        self.assertEqual(receipt["tag_sha"], self.plan["tag_sha"])

    def test_missing_duplicate_unexpected_failed_and_skipped_events_fail_closed(self):
        for lines in [self.lines[:-1], self.lines[1:], self.lines + self.lines, self.lines[::-1],
                      [self.lines[0], *self.lines], ["JUNIT extra passed", *self.lines],
                      [self.lines[0].replace("passed", "failed"), *self.lines[1:]],
                      [self.lines[0].replace("passed", "skipped"), *self.lines[1:]]]:
            receipt = collect.collect(self.plan, lines, 0)
            self.assertEqual(receipt["status"], "failed")
            self.assertEqual(receipt["probes"], [])
        self.assertFalse(collect.collect(self.plan, self.lines, 1)["probes"])
        self.assertFalse(collect.collect({"classes": []}, ["FINISHED 0"], 0)["probes"])

    def test_changed_toolbar_withholds_its_code_and_fails_the_component_receipt(self):
        identity = dict(version="v1.104.17", tag_sha="f" * 40, browser_sha="e" * 40,
                        batch_id="sample", run_id="123", attempt="1")
        report = dict(identity, native_plan=dict(identity, repository="brave/brave-core", files=[]))

        def fixture(url, target, expected):
            if target.name == "AppearancePreferences.java":
                raise ValueError("changed")
            target.write_bytes(b"fixture")

        with tempfile.TemporaryDirectory() as tmp, patch.object(stage.jvm, "download", side_effect=fixture), \
                patch.object(stage, "library"):
            root = Path(tmp) / "native-android"
            stage.stage(report, root)
            plan = json.loads((root / "plan.json").read_text())
            self.assertEqual(plan["classes"], [stage.PANEL])
            self.assertFalse((root / "src/ToolbarProbe.java").exists())
            self.assertEqual({Path(path).name for path in plan["sources"]}, set(stage.PATHS[stage.PANEL]))
            result = collect.collect(plan, [self.lines[1], "FINISHED 1"], 0)
            self.assertEqual(result["status"], "failed")
            self.assertEqual(result["probes"], [])

    def test_changed_extracted_code_does_not_compile(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in stage.PATHS[stage.TOOLBAR]:
                (root / name).write_text("unknown\n" * 600)
            with self.assertRaisesRegex(ValueError, "compile input"):
                stage.assemble_toolbar(root)

    def test_recheck_dependencies_before_compilation(self):
        with tempfile.TemporaryDirectory() as tmp:
            shared = Path(tmp)
            out = shared / "out"
            out.mkdir()
            (shared / "lib.jar").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "Changed shared"):
                stage.library(("lib.jar", hashlib.sha256(b"reviewed").hexdigest()), shared, out)
            self.assertFalse((out / "lib.jar").exists())
