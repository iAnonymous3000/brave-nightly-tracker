"""Offline resource parser regressions for the local single-file CLI."""
import codecs
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from xml.parsers import expat

CLI = Path(__file__).with_name("resource-check.py")
PARSER = runpy.run_path(str(CLI))
check = PARSER["check"]


def bundle(items):
    return '<translationbundle lang="es-419">' + items + '</translationbundle>'


class ResourceChecks(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)

    def sample(self, data, ext="strings"):
        path = self.directory / ("resource." + ext)
        path.write_bytes(data if isinstance(data, bytes) else data.encode())
        return path

    def reject(self, data, ext="strings"):
        with self.subTest(data=str(data[:100])):
            with self.assertRaises((ValueError, expat.ExpatError)):
                check(self.sample(data, ext))

    def test_strings_support_comments_literals_and_escapes(self):
        sample = r'''
        /* "not a key" = "not a value"; */
        "key" /* title */ = "She said \"yes\""; // ignored
        "日本語" = "© %@ // use /* literals */ and %1$d";
        "\UD83D\UDE00" = "line one\nline two";
        '''
        for encoding in ("utf-8", "utf-8-sig", "utf-16"):
            self.assertEqual(check(self.sample(sample.encode(encoding))), 3)
        self.assertEqual(check(self.sample(codecs.BOM_UTF16_BE + sample.encode("utf-16-be"))), 3)

    def test_strings_reject_duplicate_and_escaped_duplicate_keys(self):
        for key in ("key", r"\U006bey", r"k\u0065y"):
            self.reject('"key" = "a"; "' + key + '" = "b";')

    def test_strings_require_complete_pairs_and_real_entries(self):
        for case in [
            "", "/* Only comments */", '"a" = "b"; /*', '"a" = "b"; extra',
            '"a" = "b"', '"a" : "b";', '"a" = b;', '"a" = "b;', '"a" = "b";;',
            '"  " = "b";', '"a" = "";', r'"a" = "\q";', r'"a" = "\U0z00";',
            r'"\UD800" = "b";', r'"a" = "\U0000";', '"a" = "line\nbreak";',
        ]:
            self.reject(case)

    def test_unsupported_encoding_size_and_file_type(self):
        for invalid in (b"\xff", b"\x00", b"\xfe\xff\xff", codecs.BOM_UTF8 * 2, codecs.BOM_UTF32_LE):
            self.reject(invalid + b'"a" = "b";')
        self.reject(b'"a" = "b";' + b" " * PARSER["MAX_BYTES"])
        self.reject('"a" = "b";', "stringsdict")
        link = self.directory / "link.strings"
        link.symlink_to(self.sample('"a" = "b";'))
        with self.assertRaises(ValueError):
            check(link)

    def test_xtb_allows_inert_doctype_and_valid_placeholders(self):
        sample = '<?xml version="1.0"?><!DOCTYPE translationbundle>' + bundle(
            '<translation id="123">Uno &amp; dos <ph name="COUNT_1"/></translation>'
            '<translation id="234"><ph name="FORMATTED_DATE"/></translation>')
        for encoding in ("utf-8-sig", "utf-16"):
            self.assertEqual(check(self.sample(sample.encode(encoding), "xtb")), 2)

    def test_xtb_rejects_dtd_subsets_external_references_and_instructions(self):
        document = bundle('<translation id="1">x</translation>')
        for prefix in [
            '<!DOCTYPE translationbundle SYSTEM "unavailable.dtd">',
            '<!DOCTYPE translationbundle [<!ENTITY item "text">]>',
            '<!DOCTYPE translationbundle []>',
            '<!DOCTYPE wrong>', '<?directive test?>',
            '<?xml version="1.0" encoding="iso-8859-1"?>',
        ]:
            self.reject(prefix + document, "xtb")

    def test_xtb_requires_language_unique_ids_and_content(self):
        entry = '<translation id="1">Text</translation>'
        for invalid in [
            bundle(""), bundle(entry + entry), bundle("other" + entry),
            bundle(entry.replace('id="1"', 'id="01"')), bundle(entry.replace('id="1"', 'name="x"')),
            bundle(entry.replace("Text", " ")), bundle(entry.replace("Text", "&unknown;")),
            bundle(entry.replace("Text", "<script/>")), bundle(entry.replace("Text", "<ph/>")),
            bundle(entry.replace("Text", '<ph name="X">text</ph>')),
            bundle(entry.replace("Text", '<ph name="X"><ph name="Y"/></ph>')),
            bundle(entry).replace('lang="es-419"', ""), bundle(entry)[:-1],
        ]:
            self.reject(invalid, "xtb")

    def test_isolated_cli_only_outputs_a_count_after_complete_validation(self):
        def run(data):
            return subprocess.run([sys.executable, "-I", str(CLI), str(self.sample(data))],
                                  capture_output=True, text=True, timeout=5)

        result = run('"name" = "value";')
        self.assertEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout), {"entries": 1})
        invalid = run('"name" = "value"; UNTRUSTED')
        self.assertNotEqual(invalid.returncode, 0)
        self.assertEqual(invalid.stdout, "")
        self.assertNotIn("UNTRUSTED", invalid.stderr)


if __name__ == "__main__":
    unittest.main()
