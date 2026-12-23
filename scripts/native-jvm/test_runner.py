"""Offline validation of release selection and the JUnit evidence boundary."""
import hashlib
import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import collect
import prepare


class ReplayTests(unittest.TestCase):
    def setUp(self):
        self.suite = prepare.PINS["suites"][0]
        self.path = self.suite["paths"][0]
        self.method = self.suite["methods"][0]
        self.file = {"path": self.path, "framework": "junit",
                     "release_blob": prepare.PINS["sources"][self.path]["blob"],
                     "candidates": [{"name": self.method, "matches": [{"pr": 123}]}]}
        identity = dict(version="v1.104.17", browser_sha="c" * 40, tag_sha="a" * 40,
                        run_id="123", attempt="1", batch_id="sample")
        self.report = dict(identity, native_plan=dict(identity, repository="brave/brave-core", files=[self.file]))
        self.plan = prepare.plan(self.report)
        self.plan["sources"] = prepare.PINS["sources"]
        self.lines = ["JUNIT " + self.suite["class"] + "#" + name + " passed" for name in self.suite["methods"]]
        self.lines.append("FINISHED " + str(len(self.lines)))

    def test_future_candidates_must_match_exact_reviewed_path_blob_and_method(self):
        self.assertEqual(self.plan["suites"][0]["matches"], {self.method: [{"pr": 123}]})
        for changed in (dict(path="../Other.java"), dict(release_blob="f" * 40),
                        dict(candidates=[dict(name="other", matches=[])])):
            self.report["native_plan"]["files"] = [dict(self.file, **changed)]
            self.assertEqual(prepare.plan(self.report)["suites"], [])
        self.report["native_plan"]["tag_sha"] = "e" * 40
        with self.assertRaises(ValueError):
            prepare.plan(self.report)

    def test_changed_bytes_are_deleted_and_never_compiled(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "sample.java"
            def download(*args, **kwargs):
                destination.write_bytes(b"changed")
            with patch.object(prepare.subprocess, "run", side_effect=download), self.assertRaises(ValueError):
                prepare.download("https://example.invalid", destination, "9" * 64)
            self.assertFalse(destination.exists())

    def test_one_exact_candidate_is_attributed_even_when_full_class_runs(self):
        report = collect.collect(self.plan, self.lines, 0)
        self.assertEqual(report["status"], "passed")
        self.assertEqual([item["name"] for item in report["results"]], [self.method])
        self.assertEqual(report["executed"], len(self.suite["methods"]))

    def test_incomplete_extra_duplicate_or_unknown_results_fail_closed(self):
        for lines in (self.lines[:-1], self.lines[1:], self.lines + [self.lines[0]],
                      ["JUNIT Unknown#fixture passed", *self.lines], self.lines * 2):
            report = collect.collect(self.plan, lines, 0)
            self.assertEqual(report["status"], "failed")
            self.assertEqual(report["results"][0]["status"], "skipped")
        self.assertEqual(collect.collect(self.plan, self.lines, 1)["status"], "failed")

    def test_assertion_failure_and_assumption_skip_are_not_passes(self):
        for status in ("failed", "skipped"):
            lines = [self.lines[0].replace(" passed", " " + status), *self.lines[1:]]
            report = collect.collect(self.plan, lines, 1)
            self.assertEqual(report["status"], "failed")
            self.assertEqual(report["results"][0]["status"], status)

    def test_explicit_exclusion_never_becomes_a_pass(self):
        for excluded in collect.MISSING_LAYOUTS:
            cls, name = excluded.split("#")
            suite = next(s for s in prepare.PINS["suites"] if s["class"] == cls)
            self.plan["suites"] = [dict(suite, matches={name: []})]
            lines = ["JUNIT " + cls + "#" + item + " passed" for item in suite["methods"]
                     if cls + "#" + item not in collect.MISSING_LAYOUTS]
            lines.append("FINISHED " + str(len(lines)))
            result = collect.collect(self.plan, lines, 0)
            self.assertEqual(result["status"], "passed")
            self.assertEqual(result["results"][0]["status"], "skipped")
            claimed = ["JUNIT " + excluded + " passed", *lines]
            self.assertEqual(collect.collect(self.plan, claimed, 0)["status"], "failed")

    def test_disclosure_reduction_rejects_unreviewed_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in prepare.PINS["ntp_reduced"]:
                (root / name).write_text("changed\n" * 1000)
            with self.assertRaisesRegex(ValueError, "Disclosure adapter reduction differs"):
                prepare.reduce_ntp(root)

    def test_resource_compiler_requires_reviewed_executable_and_extracts_only_that_file(self):
        binary = b"test fixture"
        def archive(url, destination, sha256):
            with zipfile.ZipFile(destination, "w") as files:
                files.writestr("aapt2", binary)
                files.writestr("unrelated", b"ignored")
        with patch.object(prepare, "download", side_effect=archive), tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pin = prepare.PINS["aapt2"]
            with self.assertRaisesRegex(ValueError, "Unexpected Android resource compiler"):
                prepare.prepare_aapt2(root, pin)
            self.assertEqual(list(root.iterdir()), [])
            prepare.prepare_aapt2(root, dict(pin, binary_sha256=hashlib.sha256(binary).hexdigest()))
            compiler = root / "aapt2"
            self.assertEqual(list(root.iterdir()), [compiler])
            self.assertEqual(compiler.read_bytes(), binary)
            self.assertEqual(compiler.stat().st_mode & 0o777, 0o500)

    def test_maven_fallback_still_requires_exact_reviewed_bytes(self):
        url = "https://repo.maven.apache.org/maven2/example.jar"
        pin = "1" * 64
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(prepare, "download", side_effect=ValueError) as fetch:
                with self.assertRaises(ValueError):
                    prepare.fetch_library((url, pin), Path(tmp))
                self.assertEqual(len(fetch.call_args_list), 2)
                self.assertEqual(fetch.call_args_list[0].args,
                                 ("https://maven-central.storage-download.googleapis.com/maven2/example.jar",
                                  Path(tmp) / "example.jar", pin))
                self.assertEqual(fetch.call_args_list[1].args, (url, Path(tmp) / "example.jar", pin))

    def test_only_verified_android_resources_reach_the_harness(self):
        data = b"attribute fixture"
        table = hashlib.sha256(data).hexdigest()
        def archive(url, dest, sha):
            jar = io.BytesIO()
            with zipfile.ZipFile(jar, "w") as package:
                package.writestr("resources.arsc", data)
                package.writestr("example.class", b"not a resource")
            with zipfile.ZipFile(dest, "x") as sdk:
                sdk.writestr("android-12/android.jar", jar.getvalue())
        with tempfile.TemporaryDirectory() as tmp, patch.object(prepare, "download", side_effect=archive):
            root = Path(tmp)
            (root / "deps").mkdir()
            with self.assertRaises(ValueError):
                prepare.prepare_xml_resources(root, prepare.PINS["xml_resources"])
            self.assertFalse((root / "deps" / "attributes.apk").exists())
            prepare.prepare_xml_resources(root, dict(prepare.PINS["xml_resources"], resource_sha256=table))
            with zipfile.ZipFile(root / "deps" / "attributes.apk") as apk:
                self.assertEqual(apk.namelist(), ["resources.arsc"])
                self.assertEqual(apk.read("resources.arsc"), data)
            self.assertFalse((root / "platform.zip").exists())

    def test_chromium_version_comes_from_matching_release(self):
        metadata = {"name": "brave-core", "version": "1.104.18",
                    "config": {"projects": {"chrome": {"tag": "160.0.8195.61"}}}}
        self.assertEqual(prepare.chromium_version(metadata, "v1.104.18"), "160.0.8195.61")
        with self.assertRaises(ValueError):
            prepare.chromium_version(metadata, "v1.104.17")
        metadata["config"]["projects"]["chrome"]["tag"] = "../main"
        with self.assertRaises(ValueError):
            prepare.chromium_version(metadata, "v1.104.18")

    def test_patched_source_must_match_expected_result(self):
        pin = dict(path="path/Class.java", base_sha256="9" * 64, patched_sha256="8" * 64)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "change.patch"
            path.write_text("fixture")
            output = Path(tmp) / "Class.java"
            def apply(*args, **kwargs):
                output.write_bytes(b"unexpected")
            with patch.object(prepare, "download") as fetch, patch.object(prepare.subprocess, "run", side_effect=apply):
                with self.assertRaises(ValueError):
                    prepare.apply_chromium_patch(path, pin, "160.0.8195.61")
                self.assertTrue(fetch.call_args.args[0].endswith("/160.0.8195.61/path/Class.java"))
                self.assertEqual(fetch.call_args.args[2], pin["base_sha256"])
                self.assertFalse(output.exists())

    def test_changed_legacy_controller_withholds_only_child_connections(self):
        suite = next(s for s in prepare.PINS["suites"] if s["class"].endswith(".BraveChildProcessConnectionTest"))
        test_path = suite["paths"][0]
        self.report["native_plan"]["files"].append(dict(self.file, path=test_path,
            release_blob=prepare.PINS["sources"][test_path]["blob"],
            candidates=[dict(name=suite["methods"][0], matches=[dict(pr=42692)])]))
        def fixture(url, dest, expected):
            if dest.name == "package.json":
                dest.write_text('{"name":"brave-core","version":"1.104.17","config":{"projects":{"chrome":{"tag":"160.0.8195.60"}}}}')
            elif dest.name == "ChildServiceConnectionFactory.java":
                raise ValueError("Changed controller dependency")
            else:
                dest.write_bytes(b"reviewed fixture")
        with tempfile.TemporaryDirectory() as tmp, patch.object(prepare, "download", side_effect=fixture), \
                patch.object(prepare, "fetch_library"), patch.object(prepare.subprocess, "run") as apply:
            root = Path(tmp) / "jvm"
            prepare.prepare(self.report, root)
            apply.assert_not_called()
            self.assertEqual((root / "classes.list").read_text().splitlines(), [self.suite["class"]])
            self.assertEqual({p.name for p in (root / "src").glob("*.java")},
                             {Path(path).name for path in self.suite["paths"]})
