#!/usr/bin/env python3
"""Apply EventPilot D1 migrations to in-memory SQLite and verify core invariants."""
from pathlib import Path
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "database" / "migrations"

def fail(message: str) -> None:
    print(f"Migration validation failed: {message}", file=sys.stderr)
    raise SystemExit(1)

db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys = ON")

files = sorted(MIGRATIONS.glob("[0-9][0-9][0-9][0-9]_*.sql"))
if len(files) != 5:
    fail(f"expected 5 numbered migrations, found {len(files)}")

for migration in files:
    try:
        db.executescript(migration.read_text(encoding="utf-8"))
    except sqlite3.Error as exc:
        fail(f"{migration.name}: {exc}")
    print(f"Applied locally: {migration.name}")

expected = {
    "user": {"id": "TEXT", "name": "TEXT", "email": "TEXT",
             "emailVerified": "INTEGER", "createdAt": "INTEGER", "updatedAt": "INTEGER"},
    "session": {"id": "TEXT", "expiresAt": "INTEGER", "token": "TEXT",
                "createdAt": "INTEGER", "updatedAt": "INTEGER", "userId": "TEXT"},
    "account": {"id": "TEXT", "accountId": "TEXT", "providerId": "TEXT",
                "userId": "TEXT", "createdAt": "INTEGER", "updatedAt": "INTEGER"},
    "verification": {"id": "TEXT", "identifier": "TEXT", "value": "TEXT",
                     "expiresAt": "INTEGER"},
}
for table, columns in expected.items():
    actual = {row[1]: row[2].upper() for row in db.execute(f'PRAGMA table_info("{table}")')}
    for column, expected_type in columns.items():
        if actual.get(column) != expected_type:
            fail(f"{table}.{column}: expected {expected_type}, found {actual.get(column)!r}")

required_tables = {
    "organizations", "organization_members", "organization_invitations",
    "events", "event_registrations", "subscription_plans",
    "organization_subscriptions", "subscription_invoices", "usage_counters",
    "request_rate_limits",
}
actual_tables = {row[0] for row in db.execute(
    "SELECT name FROM sqlite_master WHERE type='table'"
)}
missing = sorted(required_tables - actual_tables)
if missing:
    fail(f"missing tables: {', '.join(missing)}")

plans = db.execute("SELECT code FROM subscription_plans ORDER BY code").fetchall()
if [row[0] for row in plans] != ["free", "premium", "standard"]:
    fail(f"unexpected plan seed rows: {plans!r}")

foreign_key_errors = db.execute("PRAGMA foreign_key_check").fetchall()
if foreign_key_errors:
    fail(f"foreign key violations: {foreign_key_errors!r}")

print(f"Validated {len(files)} migrations, Better Auth core columns, {len(required_tables)} application tables, 3 plans, and foreign keys.")
