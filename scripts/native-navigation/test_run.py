"""Offline inventory, extraction and receipt checks."""

import io
import json
import tempfile
import unittest
from pathlib import Path

import run


class NavigationTests(unittest.TestCase):
    name = "Fixture.Case"
    case = '<testcase classname="Fixture" name="Case" file="test.cc" status="run" result="completed"/>'

    def parse(self, case, code=0):
        xml = ('<testsuites tests="1" errors="0" disabled="0" failures="0">'
               f'<testsuite>{case}</testsuite></testsuites>')
        return run.parse_results(io.StringIO(xml), {self.name: "test.cc"}, code)

    def test_inventory(self):
        self.assertEqual([len(names) for _, names in run.SUITES.values()], [2, 1])
        pins = json.loads((run.HERE / "pins.json").read_text())
        self.assertEqual(set(pins), {
            "components/psst/core/browser/psst_rule.cc",
            "components/psst/core/browser/psst_rule.h",
            "components/psst/core/browser/matched_rule.h",
            *(base + suffix for base in run.SUITES for suffix in (".cc", "_unittest.cc")),
        })
        for digest in pins.values():
            self.assertRegex(digest, r"^[a-f0-9]{64}$")

    def test_expected_endpoint_only(self):
        original = 'proxy_uri_("socks5://127.0.0.1:5566")'
        self.assertEqual(json.loads(run.fixture_endpoint(original)), "socks5://127.0.0.1:5566")
        for bad in (original * 2, "", original.replace("5566", "0")):
            with self.assertRaises(ValueError):
                run.fixture_endpoint(bad)

    def test_rule_patterns_are_read_from_original_fixture(self):
        include = [f"https://*.example{i}.com/*" for i in range(3)]
        def source(patterns, exclude):
            raw = json.dumps([{"include": patterns, "exclude": exclude}])
            return 'PsstRule CreateTestPsstRule() {\n  const char kRulesJson[] = R"(' + raw + ')";\n}'
        block = source(include, [])
        actual = run.fixture_patterns(block)
        for pattern in include:
            self.assertIn(json.dumps(pattern), actual)
        for bad in (block * 2, source(include[:2], []), source(include, include[:1]),
                    source(include[:1] * 3, []), source(["invalid", *include[1:]], [])):
            with self.assertRaises(ValueError):
                run.fixture_patterns(bad)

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
