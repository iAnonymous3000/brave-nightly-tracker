"""Offline integrity checks for format selection and GoogleTest receipts."""

import io
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

runner = runpy.run_path(str(Path(__file__).with_name("run.py")))
expected = runner["EXPECTED"]
parse = runner["parse_results"]


def receipt(expected=expected):
    clean = dict(failures="0", disabled="0", errors="0")
    root = ET.Element("testsuites", tests=str(len(expected)), **clean)
    groups = {}
    for name, path in expected.items():
        suite, case = name.split(".")
        if suite not in groups:
            groups[suite] = ET.SubElement(root, "testsuite", name=suite, skipped="0", **clean)
        group = groups[suite]
        ET.SubElement(group, "testcase", classname=suite, file=path, name=case, status="run", result="completed")
        group.set("tests", str(len(group)))
    return root


def xml(root):
    return io.BytesIO(ET.tostring(root))


class FormatCases(unittest.TestCase):
    def test_exact_inventory_and_identity(self):
        root = receipt()
        result = parse(xml(root), 0)
        self.assertEqual(result["status"], "passed")
        self.assertEqual(len(result["results"]), 6)
        self.assertTrue(all(case["status"] == "passed" for case in result["results"]))
        self.assertEqual({case["name"]: case["path"] for case in result["results"]}, expected)
        self.assertEqual(parse(xml(root), 1)["status"], "failed")

    def test_missing_duplicate_or_unexpected_case_rejected(self):
        for field, value in (("name", "Other"), ("file", "other.cc"), ("classname", "Other"),
                             ("name", receipt()[0][1].get("name"))):
            root = receipt()
            root[0][0].set(field, value)
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                parse(xml(root), 0)
        root = receipt()
        root.remove(root[0])
        with self.assertRaises(ValueError):
            parse(xml(root), 0)

    def test_skips_errors_or_failed_assertions_cannot_pass(self):
        for field, value in (("status", "notrun"), ("result", "skipped")):
            root = receipt()
            root[0][0].set(field, value)
            self.assertEqual(parse(xml(root), 0)["status"], "failed")
        for field in ("skipped", "failures", "disabled", "errors"):
            root = receipt()
            root[0].set(field, "1")
            self.assertEqual(parse(xml(root), 0)["status"], "failed")
        root = receipt()
        ET.SubElement(root[1][0], "failure")
        result = parse(xml(root), 0)
        self.assertEqual(result["status"], "failed")
        self.assertEqual(sum(case["status"] == "failed" for case in result["results"]), 1)

    def test_unreviewed_sources_never_compile(self):
        pins = json.loads(Path(__file__).with_name("pins.json").read_text())
        self.assertTrue(set(expected.values()).issubset(pins))
        self.assertIn("bitcoin/src/base58.cpp", pins)
        self.assertIn("DEPS", pins)
        with tempfile.TemporaryDirectory() as temp, patch("subprocess.run") as launch:
            source = Path(temp)
            target = source / next(iter(pins))
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(b"changed input")
            with self.assertRaisesRegex(ValueError, "Unreviewed release input"):
                runner["run"](source)
            launch.assert_not_called()

    def test_preserves_complete_body_with_raw_json(self):
        fragment = 'void body() {\n  auto data = R"({\n})";\n  check(data);\n}'
        self.assertEqual(runner["function"](fragment + "\nvoid other() {}\n", "void body("), fragment)


if __name__ == "__main__":
    unittest.main()
