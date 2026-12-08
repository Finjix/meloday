#!/usr/bin/env python3
"""Convert a standalone Meloday SQLite backup and its media for Cloudflare Durable Objects.

Usage: python3 deploy/export-cloudflare-data.py BACKUP.sqlite MEDIA_DIR NEW_PRIVATE_DIR

Stop source writes before backing up SQLite and media. Keep the export outside the
repository: it contains private user data and session hashes. Initialize the target
with a /health request, keep user traffic off this new object, then use its Cloudflare
Durable Objects Data Studio Query tab to run the numbered files in order. Check each
batch for an error before continuing. Interrupted batches can be replayed. Finish
with verify.sql: every count/size predicate must be 1 and foreign_key_check must
return no rows. Keep the source backup until the restored application is checked.
"""
import argparse
import os
import sqlite3
import tempfile
from pathlib import Path

# Parent records must exist when each individual Data Studio statement commits.
TABLES = (
    "users", "media_assets", "auth_sessions", "active_sessions", "session_messages",
    "generation_jobs", "diary_entries", "diary_revisions", "community_posts",
    "capacity_grants", "diary_checkins", "diary_regeneration_jobs",
)
MEDIA_CHUNK = 32 * 1024  # Hex literals remain below the 100 KB SQL statement limit.


def literal(value):
    if value is None:
        return "NULL"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, bytes):
        return "X'" + value.hex() + "'"
    if "\0" in value:
        return "CAST(X'" + value.encode().hex() + "' AS TEXT)"
    return "'" + value.replace("'", "''") + "'"


def insert(table, columns, values, keys):
    # Replaying an identical row is harmless. A different row with the same
    # primary key raises a constraint error instead of overwriting live data.
    names = ", ".join('"' + name + '"' for name in columns)
    fields = ", ".join(literal(value) for value in values)
    matches = " AND ".join(f'{table}."{key}" = (SELECT "{key}" FROM incoming)' for key in keys)
    query = (f"WITH incoming ({names}) AS (VALUES ({fields})) "
             f"INSERT INTO {table} ({names}) SELECT * FROM incoming "
             f"EXCEPT SELECT {names} FROM {table} WHERE {matches};\n")
    if len(query.encode()) > 96_000:
        raise ValueError(f"{table} has a row too large for a Data Studio statement")
    return query


def export(database, media, destination):
    if destination.exists():
        raise ValueError("Choose a new output directory")
    media = media.resolve(strict=True)
    database = database.resolve(strict=True)
    wal = Path(str(database) + "-wal")
    if wal.exists() and wal.stat().st_size:
        raise ValueError("Use a standalone SQLite backup created with .backup")
    source = sqlite3.connect(database.as_uri() + "?mode=ro&immutable=1", uri=True)
    try:
        source.execute("BEGIN")
        if source.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("SQLite integrity_check failed")
        if source.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("SQLite foreign_key_check failed")
        versions = [r[0] for r in source.execute("SELECT version FROM schema_migrations ORDER BY version")]
        # Newer columns have defaults or are nullable on the migrated target.
        if not versions or versions[-1] not in (7, 8, 9, 10) or versions != list(range(1, versions[-1] + 1)):
            raise ValueError("Expected a complete Meloday schema from version 7 through 10")
        extra = {r[0] for r in source.execute("SELECT name FROM sqlite_schema WHERE type='table'")} - set(TABLES) - {"schema_migrations", "sqlite_sequence"}
        if extra:
            raise ValueError(f"Review tables outside the supported source schema: {sorted(extra)}")
        with tempfile.TemporaryDirectory(dir=destination.parent) as stage:
            output = Path(stage) / "export"
            output.mkdir(mode=0o700)
            batch_number = batch_size = 0
            file = None
            checks = []
            media_bytes = chunk_count = 0
            try:
                def write(statement):
                    nonlocal batch_number, batch_size, file
                    size = len(statement.encode())
                    if file is None or batch_size + size > 256 * 1024:
                        if file:
                            file.close()
                        batch_number += 1
                        file = (output / f"{batch_number:06}.sql").open("x", encoding="utf-8")
                        batch_size = 0
                    file.write(statement)
                    batch_size += size

                for table in TABLES:
                    columns = [r[1] for r in source.execute(f"PRAGMA table_info({table})")]
                    count = 0
                    for row in source.execute(f"SELECT rowid, * FROM {table} ORDER BY rowid"):
                        write(insert(table, ["rowid"] + columns, row, ["rowid"]))
                        count += 1
                    checks.append(f"SELECT count(*) = {count} AS {table}_matches FROM {table};")
                for asset_id, relative, size in source.execute("SELECT id, storage_path, byte_size FROM media_assets ORDER BY rowid"):
                    asset = (media / relative).resolve(strict=True)
                    asset.relative_to(media)
                    if asset.stat().st_size != size:
                        raise ValueError(f"Media file size differs from the database for asset {asset_id}")
                    with asset.open("rb") as handle:
                        for ordinal, data in enumerate(iter(lambda: handle.read(MEDIA_CHUNK), b"")):
                            write(insert("media_chunks", ["asset_id", "ordinal", "bytes"], [asset_id, ordinal, data], ["asset_id", "ordinal"]))
                            chunk_count += 1
                            media_bytes += len(data)
            finally:
                if file:
                    file.close()
            checks.extend([
                f"SELECT (count(*) = {chunk_count} AND coalesce(sum(length(bytes)), 0) = {media_bytes}) AS media_totals_match FROM media_chunks;",
                "SELECT count(*) = 0 AS asset_sizes_match FROM media_assets a WHERE a.byte_size != (SELECT coalesce(sum(length(bytes)), 0) FROM media_chunks c WHERE c.asset_id = a.id);",
                "PRAGMA foreign_key_check;",
            ])
            (output / "verify.sql").write_text("\n".join(checks) + "\n", encoding="utf-8")
            output.rename(destination)
        print(f"Exported {batch_number} SQL batches, {chunk_count} media chunks and {media_bytes} bytes.")
    finally:
        source.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("media", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    export(args.database, args.media, args.destination)
