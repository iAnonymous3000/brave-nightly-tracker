"""Check paired Brave Ads migration *fixtures*. No migration or ad client runs."""

import argparse
from contextlib import closing, contextmanager
import hashlib
import json
from pathlib import Path
import sqlite3
import sys


FOLDER = Path("components/brave_ads/core/test/data/database/migration")
# Reviewed public snapshots from brave-core 9f78581a79b7fe11130d9d24c0d89dbd23208de7.
# A new binary needs review before SQLite parses it.
DIGESTS = {
    63: "2659240f226894d205ac44867336be526325085f19cb1a1d111728ec51d4d9fd",
    64: "68c27b440fda9a5ea82c1312e374fcc9a1001d14460be094e530c51766996504",
    65: "a107988818143955a019fd860d5e70e710836328a5e5244f6d399435fd69d0ec",
    66: "bb8b55d3ba53462b1f931261da7ef00ef0caa7d6b5c47ffde77b17e41fca0b36",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


@contextmanager
def fixture(root, version):
    path = root / FOLDER / f"database_schema_{version}.sqlite"
    require(path.resolve() == path and path.is_file(), "Missing or indirect fixture")
    with path.open("rb") as f:
        raw = f.read(1024 * 1024 + 1)
    require(hashlib.sha256(raw).hexdigest() == DIGESTS[version], "Unreviewed fixture")
    # Deserialize exactly the bytes checked above. No on-disk database,
    # transaction journal, extension, or PR-provided SQL is opened or run.
    with closing(sqlite3.connect(":memory:")) as db:
        require(hasattr(db, "deserialize"), "Python 3.11+ with SQLite deserialize required")
        db.deserialize(raw)
        db.execute("PRAGMA trusted_schema = OFF")
        db.execute("PRAGMA query_only = ON")
        versions = db.execute(
            "SELECT value FROM meta WHERE key IN ('version','last_compatible_version')"
        ).fetchall()
        require(versions == [(str(version),)] * 2, "Mismatched migration metadata")
        yield db


def columns(db, table):
    return db.execute(
        "SELECT name, type, [notnull], dflt_value, pk FROM pragma_table_info(?) ORDER BY cid",
        (table,),
    ).fetchall()


def campaigns(before, after):
    old = columns(before, "campaign_conversions")
    require([col[0] for col in old] == ["campaign_id", "url_pattern", "observation_window", "expire_at"],
            "Unexpected prior campaign fields")
    require(columns(after, "campaign_conversions") == [
        old[0], ("checkout_url_pattern", "TEXT", 1, "''", 0),
        ("thank_you_url_pattern", "TEXT", 1, None, 0),
        ("should_extract_id", "INTEGER", 1, "0", 0),
        ("should_extract_value", "INTEGER", 1, "0", 0), *old[2:],
    ], "Unexpected campaign fields or defaults")
    prior = before.execute("""
        SELECT campaign_id, url_pattern, observation_window, expire_at
        FROM campaign_conversions ORDER BY campaign_id
    """).fetchall()
    current = after.execute("""
        SELECT campaign_id, thank_you_url_pattern, observation_window, expire_at
        FROM campaign_conversions
        WHERE checkout_url_pattern = '' AND should_extract_id = 0 AND should_extract_value = 0
        ORDER BY campaign_id
    """).fetchall()
    require(prior and current == prior, "Campaign records or URL mappings differ")


def confirmations(before, after):
    # This pair uses regenerated sample data. Only compare aggregate
    # properties, never infer what happened to individual queue entries.
    require(columns(before, "confirmation_queue") == columns(after, "confirmation_queue"),
            "Unexpected confirmation queue schema")
    counts = """
        SELECT COUNT(*) FILTER (WHERE type = 'conversion'),
               COUNT(*) FILTER (WHERE type = 'conversion' AND token != ''),
               COUNT(*) FILTER (WHERE type != 'conversion' AND token != '')
        FROM confirmation_queue
    """
    require(before.execute(counts).fetchone()[1] > 0, "Missing older conversion positive control")
    conversions, with_token, others = after.execute(counts).fetchone()
    require(conversions > 0 and with_token == 0 and others > 0,
            "Unexpected conversion token presence or missing positive control")


def events(before, after):
    old = columns(before, "ad_events")
    require(columns(after, "ad_events") == old + [
        ("has_order_id", "INTEGER", 1, "0", 0),
        ("has_order_value", "INTEGER", 1, "0", 0),
    ], "Unexpected ad event flags or defaults")
    prior = before.execute("SELECT * FROM ad_events ORDER BY id").fetchall()
    current = after.execute("SELECT * FROM ad_events ORDER BY id").fetchall()
    require(prior and current == [row + (0, 0) for row in prior],
            "Ad event records differ or initial flags are set")


CHECKS = {64: campaigns, 65: confirmations, 66: events}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("version", type=int, choices=CHECKS)
    args = parser.parse_args()
    version = args.version
    try:
        root = args.directory.resolve(strict=True)
        with fixture(root, version - 1) as before, fixture(root, version) as after:
            CHECKS[version](before, after)
    except (OSError, ValueError, sqlite3.Error) as exc:
        print(f"Ads fixture {version} unavailable or inconsistent. {exc}", file=sys.stderr)
        return 1
    print(json.dumps({"schema": 1, "version": version, "status": "passed"}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
