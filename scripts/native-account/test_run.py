"""Offline pin, WebIDL subset, extraction and completeness checks."""

import io
import json
import tempfile
import unittest
from pathlib import Path

import run


class AccountTests(unittest.TestCase):
    def test_inventory(self):
        self.assertEqual((len(run.SUITES), sum(run.SUITES.values())), (7, 27))
        pins = json.loads((run.HERE / "pins.json").read_text())
        paths = {run.FLOW + "_unittest.cc", run.OBSERVER}
        paths.update(run.ENDPOINT + base + "_unittest.cc" for base in run.SUITES)
        self.assertEqual({path for path in pins if path.endswith("_unittest.cc")}, paths)
        self.assertEqual(len(pins), 43)
        for value in pins.values():
            self.assertRegex(value, r"^[0-9a-f]{64}$")

    def test_changed_dependency_blocks_assembly(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for path in json.loads((run.HERE / "pins.json").read_text()):
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text("changed")
            with self.assertRaisesRegex(ValueError, "Unreviewed source bytes"):
                run.load_sources(root)

    def test_definition_is_verbatim_and_unambiguous(self):
        block = "void Fn() {\n  if (x) {\n    call();\n  }\n}"
        self.assertEqual(run.extract("comment\n" + block + "\nafter", "void Fn("), block)
        for bad in ("", block + "\n" + block, block[:-1]):
            with self.assertRaises(ValueError):
                run.extract(bad, "void Fn(")

    def test_empty_handle_adapter_is_limited_to_one_member(self):
        field = "std::unique_ptr<network::SimpleURLLoader, Deleter> loader_;"
        suffix = "\nRequestHandle::RequestHandle() = default;"
        self.assertEqual(run.explicit_empty_loader(field + suffix),
                         field[:-1] + "{nullptr, Deleter(nullptr)};" + suffix)
        for bad in ("", field * 2):
            with self.assertRaises(ValueError):
                run.explicit_empty_loader(bad)

    def test_supported_webidl_and_rejections(self):
        schema = ("dictionary ExampleRequestBody { required boolean ignored; };\n"
                  "dictionary ExampleSuccessBody {\n"
                  "  required DOMString exampleID;\n  DOMString other;\n"
                  "  required any code; // null is permitted\n};")
        code = run.bindings(schema)
        self.assertNotIn("ignored", code)
        self.assertIn("std::string example_id;", code)
        self.assertIn("std::optional<std::string> other;", code)
        self.assertIn('v["exampleID"].is_string()', code)
        self.assertIn("base::Value code;", code)
        self.assertEqual(code.count("else return std::nullopt;"), 2)
        for bad in (schema.replace("DOMString", "sequence"), schema * 2, ""):
            with self.assertRaises(ValueError):
                run.bindings(bad)

    first = ('<testcase classname="Cases/Suite" name="Test/a" '
             'file="test.cc" status="run" result="completed"/>')
    second = first.replace("Test/a", "Test/b")

    def parse(self, cases, exit_code=0):
        expected = {"Cases/Suite.Test/" + key: ("test.cc", "Suite.Test") for key in "ab"}
        xml = ('<testsuites tests="2" errors="0" disabled="0" failures="0">'
               f'<testsuite>{cases}</testsuite></testsuites>')
        return run.parse_results(io.StringIO(xml), expected, exit_code)

    def test_all_variants_must_pass_to_credit_one_declaration(self):
        good = self.first + self.second
        self.assertEqual(self.parse(good)["results"], [
            {"name": "Suite.Test", "path": "test.cc", "status": "passed"}])
        self.assertEqual(self.parse(good, 1)["status"], "failed")
        for bad in (self.first.replace("completed", "skipped"), self.first.replace("run", "notrun"),
                    self.first.replace("/>", "><failure/></testcase>")):
            result = self.parse(bad + self.second)
            self.assertEqual(result["status"], "failed")
            self.assertEqual(result["results"][0]["status"], "failed")

    def test_missing_displaced_or_duplicate_variant_is_rejected(self):
        for bad in ("", self.second, self.first.replace("test.cc", "other.cc"),
                    self.first.replace("Test/a", "Test/c")):
            with self.assertRaises(ValueError):
                self.parse(bad + self.second)
