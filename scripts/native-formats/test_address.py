"""Offline release selection tests without network, toolchain or wallet fixtures."""

import json
from pathlib import Path
import runpy
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
runner = runpy.run_path(str(HERE / "address.py"))
shared = runner["shared"]
service = runpy.run_path(str(HERE / "service.py"))
recipient = runpy.run_path(str(HERE / "recipient.py"))
common = shared["COMMON"]
metadata = "third_party/rust/orchard/v0_15/README.chromium"

SOURCE = """mod bridge {
    fn validate_orchard_receiver(bytes: &[u8]) -> bool;
    fn decode_bech32(input: &str) -> Box<Bech32DecodeResult>;
}
fn validate_orchard_receiver(bytes: &[u8]) -> bool {
    first()
}
pub struct Bech32Decoded {
    field: String,
}
fn unrelated() {
    omitted()
}
fn decode_bech32(input: &str) -> Box<Bech32DecodeResult> {
    second()
}
"""


class AddressChecks(unittest.TestCase):
    def test_combined_receipt_requires_each_source_and_suite(self):
        builders = runpy.run_path(str(HERE / "test_run.py"))
        expected = runner["EXPECTED"] | recipient["EXPECTED"] | service["EXPECTED"]
        root = builders["receipt"](expected)
        parse = shared["parse_results"]
        result = parse(builders["xml"](root), 0, expected, runner["LIMITATIONS"])
        self.assertEqual(result["status"], "passed")
        self.assertEqual(len(result["results"]), len(expected))
        root[-1][0].set("file", shared["ZCASH"])
        with self.assertRaises(ValueError):
            parse(builders["xml"](root), 0, expected, runner["LIMITATIONS"])

    def test_nonoverlapping_method_inventory(self):
        first = shared["EXPECTED"]
        second = runner["EXPECTED"]
        self.assertEqual(len(second), 14)
        self.assertTrue(set(first).isdisjoint(second))
        self.assertEqual(len([p for p in (first | second).values() if p == shared["ZCASH"]]), 16)
        self.assertTrue(set(second).isdisjoint(recipient["EXPECTED"]))
        self.assertTrue(all(name.startswith("ZCashUtilsUnitTest.") for name in second))

    def test_rust_definition_selection_excludes_bridge_declarations(self):
        selected = runner["rust_source"]({common + "lib.rs": SOURCE})
        for line in ("first()", "second()", "field: String"):
            self.assertIn(line, selected)
        for line in ("bridge", "omitted()", "unrelated", "bool;"):
            self.assertNotIn(line, selected)
        with self.assertRaises(ValueError):
            runner["rust_source"]({common + "lib.rs": SOURCE.replace("bool {", "bool /* changed */ {")})

    def test_pinned_source_and_versioned_vendor_only(self):
        files = {common + "lib.rs": SOURCE, metadata: "Version: 0.15.0\nRevision: abc\n"}
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            vendor = work / "vendor"
            crate = vendor / "orchard-0.15.0"
            crate.mkdir(parents=True)
            vcs = crate / ".cargo_vcs_info.json"
            vcs.write_text(json.dumps({"git": {"sha1": "abd"}}))
            with self.assertRaisesRegex(ValueError, "Unexpected Orchard"):
                runner["prepare_rust"](work, vendor, files)
            vcs.write_text(json.dumps({"git": {"sha1": "abc"}}))
            runner["prepare_rust"](work, vendor, files)
            self.assertEqual((work / "Cargo.lock").read_bytes(), (HERE / "Cargo.lock").read_bytes())
            self.assertEqual((work / "src/brave.rs").read_text(), runner["rust_source"](files))
            self.assertIn(str(vendor.resolve()), (work / ".cargo/config.toml").read_text())

    def test_changed_rust_byte_is_rejected_before_build(self):
        pins = json.loads((HERE / "address-pins.json").read_text())
        self.assertIn(common + "lib.rs", pins)
        self.assertIn(metadata, pins)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            first = root / next(iter(pins))
            first.parent.mkdir(parents=True, exist_ok=True)
            first.write_text("changed")
            with self.assertRaisesRegex(ValueError, "Unreviewed release input"):
                shared["load_sources"](root, "address-pins.json")


if __name__ == "__main__":
    unittest.main()
