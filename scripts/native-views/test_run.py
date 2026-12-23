"""Check source and evidence boundaries without acquiring any files."""
import json
from pathlib import Path
import tempfile
import unittest

import run


class ViewTests(unittest.TestCase):
    def test_inventory(self):
        pins = json.loads((run.HERE / "pins.json").read_text())
        self.assertEqual(set(pins), {run.FRAME, run.WORKSPACE, run.PEEK, run.LEO, run.CONSTANTS,
                                     run.NOTIFIER + ".cc", run.NOTIFIER + ".h", run.URL})
        self.assertEqual(len(set(run.PROBES)), 4)
        for digest in pins.values():
            self.assertRegex(digest, r"^[0-9a-f]{64}$")

    def test_source_changes_prevent_compilation(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for path in json.loads((run.HERE / "pins.json").read_text()):
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text("not reviewed")
            with self.assertRaisesRegex(ValueError, "Changed dependency"):
                run.sources(root)

    def test_preserve_original_block_and_reject_ambiguous_definitions(self):
        source = "void F() {\n  if (ready) {\n    run();\n  }\n}"
        self.assertEqual(run.section("header\n" + source + "\nfooter", "void F("), source)
        for bad in ("", source[:-1], source + "\n" + source):
            with self.assertRaises(ValueError):
                run.section(bad, "void F(")
