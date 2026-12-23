"""Offline checks for the test inventory and receipt validation."""

import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import run


class AdsHarnessTest(unittest.TestCase):
    def test_inventory_is_explicit(self):
        self.assertEqual({p for p in run.PINS if p.endswith("_unittest.cc")}, set(run.TESTS))
        self.assertEqual(sum(run.TESTS.values()), 240)
        self.assertEqual(sum(run.TESTS[p] for p in run.SELECTED_TESTS), 7)
        self.assertIn(run.RECAP_HOST, run.PINS)
        self.assertIn(run.PREFIX + "core/mojom/brave_ads.mojom", run.PINS)
        self.assertIn(run.CORE + "tabs/test/tab_manager_observer_mock.cc", run.PINS)
        self.assertIn(run.SEARCH + "test/creative_search_result_ad_mojom_web_page_entities_test_util.cc", run.PINS)
        self.assertIn(run.URL + "url_util_internal.cc", run.PINS)
        self.assertTrue(set(run.SLICES).issubset(run.PINS))
        for pin in run.PINS.values():
            self.assertRegex(pin, r"^[a-f0-9]{64}$")

    def test_case_selection_preserves_only_the_reviewed_bodies(self):
        name = "one_unittest.cc"
        cases = "TEST(One, Included) {\n  EXPECT_TRUE(check());\n}\n"
        text = "TEST(One, Before) {}\n" + cases + "TEST(One, After) {}\n"
        with patch.dict(run.SELECTED_TESTS, {name: (2, 4, "brave_ads::internal")}):
            self.assertEqual(run.select_tests(name, text),
                             'namespace brave_ads::internal {\n#line 2 "one_unittest.cc"\n' + cases + "}\n")
            self.assertEqual(run.select_tests("other_unittest.cc", text), text)
            for broken in [text.replace("TEST(One, Included)", "// removed"), text.replace("}\n", "\n"), ""]:
                with self.assertRaisesRegex(ValueError, "Unexpected case boundary"):
                    run.select_tests(name, broken)

    def test_escaping_adapter_cannot_receive_case_credit(self):
        name = run.EXTRACTOR + "_unittest.cc"
        before = "TEST(One, Before) {}\n" + "\n" * 242
        excluded = "TEST(One,\n ExtractWhenDataPlacementIdIncludeUnreservedCharacters) {\n" + "\n" * 14 + "}\n"
        after = "TEST(One, After) {}\n"
        self.assertEqual(run.select_tests(name, before + excluded + after), before + "\n" * 17 + after)
        for broken in ("", "\n" + before + excluded + after, before + excluded.replace("Placement", "") + after):
            with self.assertRaisesRegex(ValueError, "Unexpected escaping case boundary"):
                run.select_tests(name, broken)

    def test_changed_file_rejected_before_compiler(self):
        name = next(iter(run.PINS))
        with tempfile.TemporaryDirectory() as tmp, patch("run.subprocess.run") as compiler:
            source = Path(tmp).resolve()
            target = source / name
            target.parent.mkdir(parents=True)
            target.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "Changed release file"):
                run.execute(source, source / "build")
            self.assertFalse((source / "build").exists())
            compiler.assert_not_called()

    def test_only_exact_complete_test_receipts_qualify(self):
        expected = {"Example.First": "first.cc", "Example.Second": "second.cc"}
        fixture = {
            "tests": 2, "failures": 0, "testsuites": [{
                "name": "Example", "testsuite": [
                    {"name": "First", "status": "RUN", "result": "COMPLETED"},
                    {"name": "Second", "status": "RUN", "result": "COMPLETED"},
                ],
            }],
        }
        self.assertEqual(run.read_results(fixture, expected), [
            {"name": "Example.First", "path": "first.cc", "status": "passed"},
            {"name": "Example.Second", "path": "second.cc", "status": "passed"},
        ])
        for bad in ({"name": "First"}, {"name": "Other"}, {"status": "NOTRUN"}, {"result": "UNKNOWN"}):
            candidate = copy.deepcopy(fixture)
            candidate["testsuites"][0]["testsuite"][1].update(bad)
            with self.assertRaises(ValueError):
                run.read_results(candidate, expected)
        fixture["testsuites"][0]["testsuite"][0]["failures"] = [{"failure": "diagnostic"}]
        with self.assertRaisesRegex(ValueError, "Failure count mismatch"):
            run.read_results(fixture, expected)
        fixture["failures"] = 1
        fixture["testsuites"][0]["testsuite"][1]["result"] = "SKIPPED"
        self.assertEqual([r["status"] for r in run.read_results(fixture, expected)], ["failed", "skipped"])
        fixture["testsuites"][0]["testsuite"].pop()
        with self.assertRaisesRegex(ValueError, "Missing test results"):
            run.read_results(fixture, expected)


if __name__ == "__main__":
    unittest.main()
