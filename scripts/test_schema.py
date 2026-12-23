"""Offline controls for the reviewed release fixture checks."""

import hashlib
import importlib.util
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("schema", Path(__file__).with_name("check-schema.py"))
schema = importlib.util.module_from_spec(spec)
spec.loader.exec_module(schema)


class ReleaseSchemas(unittest.TestCase):
    def setUp(self):
        self.before = sqlite3.connect(":memory:")
        self.after = sqlite3.connect(":memory:")
        self.addCleanup(self.before.close)
        self.addCleanup(self.after.close)

    def test_campaign_urls_follow_the_same_campaign_and_extraction_starts_off(self):
        self.before.executescript("""
            CREATE TABLE campaign_conversions (
              campaign_id TEXT PRIMARY KEY, url_pattern TEXT NOT NULL,
              observation_window INTEGER, expire_at TIMESTAMP
            );
            INSERT INTO campaign_conversions VALUES ('a', 'first', 2, 3), ('b', 'second', 2, 3);
        """)
        self.after.executescript("""
            CREATE TABLE campaign_conversions (
              campaign_id TEXT PRIMARY KEY, checkout_url_pattern TEXT NOT NULL DEFAULT '',
              thank_you_url_pattern TEXT NOT NULL, should_extract_id INTEGER NOT NULL DEFAULT 0,
              should_extract_value INTEGER NOT NULL DEFAULT 0, observation_window INTEGER, expire_at TIMESTAMP
            );
            INSERT INTO campaign_conversions VALUES
              ('b', '', 'second', 0, 0, 2, 3), ('a', '', 'first', 0, 0, 2, 3);
        """)
        schema.campaigns(self.before, self.after)
        for mutation in ("UPDATE campaign_conversions SET thank_you_url_pattern = 'second'",
                         "UPDATE campaign_conversions SET should_extract_id = 1",
                         "UPDATE campaign_conversions SET checkout_url_pattern = 'checkout'",
                         "DELETE FROM campaign_conversions WHERE campaign_id = 'a'"):
            self.after.execute(mutation)
            with self.assertRaises(ValueError):
                schema.campaigns(self.before, self.after)
            self.after.rollback()

    def test_confirmation_fixture_requires_both_positive_and_negative_controls(self):
        for db in (self.before, self.after):
            db.execute("CREATE TABLE confirmation_queue (type TEXT NOT NULL, token TEXT)")
        self.before.execute("INSERT INTO confirmation_queue VALUES ('conversion','sample')")
        self.after.executescript("""
            INSERT INTO confirmation_queue VALUES ('conversion',''), ('click','sample');
        """)
        schema.confirmations(self.before, self.after)
        for mutation in ("UPDATE confirmation_queue SET token = 'sample'",
                         "DELETE FROM confirmation_queue WHERE type = 'conversion'",
                         "DELETE FROM confirmation_queue WHERE type = 'click'"):
            self.after.execute(mutation)
            with self.assertRaises(ValueError):
                schema.confirmations(self.before, self.after)
            self.after.rollback()
        self.before.execute("DELETE FROM confirmation_queue")
        with self.assertRaises(ValueError):
            schema.confirmations(self.before, self.after)

    def test_order_flags_have_defaults_and_match_existing_rows(self):
        for db in (self.before, self.after):
            db.executescript("""
                CREATE TABLE ad_events (id INTEGER PRIMARY KEY, campaign_id TEXT);
                INSERT INTO ad_events VALUES (1, 'a');
            """)
        with self.assertRaises(ValueError):
            schema.events(self.before, self.after)
        self.after.executescript("""
            ALTER TABLE ad_events ADD COLUMN has_order_id INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE ad_events ADD COLUMN has_order_value INTEGER NOT NULL DEFAULT 0;
        """)
        schema.events(self.before, self.after)
        for mutation in ("UPDATE ad_events SET has_order_value = 1",
                         "UPDATE ad_events SET campaign_id = 'unknown'"):
            self.after.execute(mutation)
            with self.assertRaises(ValueError):
                schema.events(self.before, self.after)
            self.after.rollback()

    def test_unreviewed_bytes_and_symlinks_never_reach_sqlite(self):
        with TemporaryDirectory() as directory, patch.object(schema.sqlite3, "connect") as connect:
            root = Path(directory).resolve()
            folder = root / schema.FOLDER
            folder.mkdir(parents=True)
            (folder / "database_schema_63.sqlite").write_bytes(b"changed")
            (folder / "database_schema_64.sqlite").symlink_to("database_schema_63.sqlite")
            for version in (63, 64, 65):
                with self.assertRaises(ValueError), schema.fixture(root, version):
                    self.fail("Unexpected fixture")
            connect.assert_not_called()

    def test_metadata_is_checked_and_sqlite_cannot_modify_fixture(self):
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            path = root / schema.FOLDER / "database_schema_63.sqlite"
            path.parent.mkdir(parents=True)
            self.before.executescript("""
                CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
                INSERT INTO meta VALUES ('version', '63'), ('last_compatible_version', '63');
            """)
            path.write_bytes(self.before.serialize())
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            with patch.dict(schema.DIGESTS, {63: digest, 64: digest}):
                with schema.fixture(root, 63) as db:
                    with self.assertRaises(sqlite3.OperationalError):
                        db.execute("DELETE FROM meta")
                path.rename(path.with_name("database_schema_64.sqlite"))
                with self.assertRaisesRegex(ValueError, "metadata"), schema.fixture(root, 64):
                    self.fail("Expected version mismatch")


if __name__ == "__main__":
    unittest.main()
