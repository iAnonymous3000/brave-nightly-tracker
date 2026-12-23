import io
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from run import METHOD, PROBES, TEST, load_sources, parse_results, extract


class PanelReceipt(unittest.TestCase):
    def setUp(self):
        self.expected = {METHOD: TEST, **{"PanelProbe." + name: "checks.h" for name in PROBES}}
        self.xml = '<testsuites tests="5" errors="0" failures="0" disabled="0"><testsuite>'
        for name, path in self.expected.items():
            suite, case = name.split(".")
            self.xml += (f'<testcase classname="{suite}" name="{case}" file="{path}" '
                         'status="run" result="completed"/>')
        self.xml += "</testsuite></testsuites>"

    def parse(self, xml, code=0):
        return parse_results(io.StringIO(xml), self.expected, code)

    def test_component_probes_never_count_as_upstream_tests(self):
        receipt = self.parse(self.xml)
        self.assertEqual(receipt["results"], [{"name": METHOD, "path": TEST, "status": "passed"}])
        self.assertEqual(len(receipt["probes"]), 4)

    def test_incomplete_duplicate_wrong_path(self):
        for old, new in [('tests="5"', 'tests="4"'), ("AssetField", "Occlusion"),
                         ("checks.h", "other.h"), (TEST, "other.cc")]:
            with self.assertRaises(ValueError):
                self.parse(self.xml.replace(old, new))

    def test_skipped_cases_and_nonzero_exits(self):
        self.assertEqual(self.parse(self.xml, 1)["status"], "failed")
        self.assertEqual(self.parse(self.xml.replace("completed", "skipped"))["status"], "failed")

    def test_extraction_boundaries(self):
        for body in ["", "function() {}\nfunction() {}"]:
            with self.assertRaises(ValueError):
                extract(body, "function()")

    def test_pin_changed(self):
        with TemporaryDirectory() as tmp:
            p = Path(tmp) / TEST
            p.parent.mkdir(parents=True)
            p.write_text("unreviewed")
            with self.assertRaises(ValueError):
                load_sources(Path(tmp))
