#!/usr/bin/env python3
"""Apply EventPilot D1 migrations to in-memory SQLite and verify runtime schema invariants."""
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
if len(files) != 6:
    fail(f"expected 6 numbered migrations, found {len(files)}")

for migration in files:
    try:
        db.executescript(migration.read_text(encoding="utf-8"))
    except sqlite3.Error as exc:
        fail(f"{migration.name}: {exc}")
    print(f"Applied locally: {migration.name}")

# The Worker passes Cloudflare D1 directly to Better Auth, so it uses
# Better Auth's native Kysely/D1 schema names (camelCase). The generated
# Drizzle file is a separate ORM representation and maps these names to
# snake_case SQL identifiers; do not compare its physical names to D1.
expected_columns = {
    "user": {
        "id": ("TEXT", True), "name": ("TEXT", True), "email": ("TEXT", True),
        "emailVerified": ("INTEGER", True), "image": ("TEXT", False),
        "createdAt": ("INTEGER", True), "updatedAt": ("INTEGER", True),
    },
    "session": {
        "id": ("TEXT", True), "expiresAt": ("INTEGER", True), "token": ("TEXT", True),
        "createdAt": ("INTEGER", True), "updatedAt": ("INTEGER", True),
        "ipAddress": ("TEXT", False), "userAgent": ("TEXT", False), "userId": ("TEXT", True),
    },
    "account": {
        "id": ("TEXT", True), "accountId": ("TEXT", True), "providerId": ("TEXT", True),
        "userId": ("TEXT", True), "accessToken": ("TEXT", False),
        "refreshToken": ("TEXT", False), "idToken": ("TEXT", False),
        "accessTokenExpiresAt": ("INTEGER", False), "refreshTokenExpiresAt": ("INTEGER", False),
        "scope": ("TEXT", False), "password": ("TEXT", False),
        "createdAt": ("INTEGER", True), "updatedAt": ("INTEGER", True),
    },
    "verification": {
        "id": ("TEXT", True), "identifier": ("TEXT", True), "value": ("TEXT", True),
        "expiresAt": ("INTEGER", True), "createdAt": ("INTEGER", True),
        "updatedAt": ("INTEGER", True),
    },
}

for table, expected in expected_columns.items():
    rows = db.execute(f'PRAGMA table_info("{table}")').fetchall()
    actual = {row[1]: (row[2].upper(), bool(row[3])) for row in rows}
    if set(actual) != set(expected):
        fail(f"{table}: column set mismatch; missing={sorted(set(expected)-set(actual))}, extra={sorted(set(actual)-set(expected))}")
    for column, definition in expected.items():
        if actual[column] != definition:
            fail(f"{table}.{column}: expected type/not-null {definition}, found {actual[column]}")

def unique_index_columns(table: str) -> set[tuple[str, ...]]:
    found = set()
    for row in db.execute(f'PRAGMA index_list("{table}")'):
        if row[2]:
            found.add(tuple(item[2] for item in db.execute(f'PRAGMA index_info("{row[1]}")')))
    return found

for table, columns in {
    "user": {("email",)},
    "session": {("token",)},
}.items():
    indexes = unique_index_columns(table)
    if not columns.issubset(indexes):
        fail(f"{table}: missing unique index for {columns - indexes}")

for table, index_name, columns in [
    ("session", "session_userId_idx", ("userId",)),
    ("account", "account_userId_idx", ("userId",)),
    ("verification", "verification_identifier_idx", ("identifier",)),
]:
    index_rows = db.execute(f'PRAGMA index_list("{table}")').fetchall()
    if not any(row[1] == index_name for row in index_rows):
        fail(f"{table}: missing index {index_name}")
    actual_columns = tuple(row[2] for row in db.execute(f'PRAGMA index_info("{index_name}")'))
    if actual_columns != columns:
        fail(f"{index_name}: expected columns {columns}, found {actual_columns}")

for table in ("session", "account"):
    fks = db.execute(f'PRAGMA foreign_key_list("{table}")').fetchall()
    if not any(row[2] == "user" and row[3] == "userId" and row[4] == "id"
               and row[6].upper() == "CASCADE" for row in fks):
        fail(f"{table}: missing cascading userId -> user.id foreign key")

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

registration_columns = {row[1]: row for row in db.execute('PRAGMA table_info("event_registrations")')}
if "status" not in registration_columns or registration_columns["status"][4] != "'pending'":
    fail("event_registrations.status must default to pending")
registration_sql = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='event_registrations'").fetchone()[0]
for required_status in ("pending", "confirmed", "rejected", "waitlisted"):
    if required_status not in registration_sql:
        fail(f"event_registrations status constraint missing {required_status!r}")

plans = db.execute("SELECT code FROM subscription_plans ORDER BY code").fetchall()
if [row[0] for row in plans] != ["free", "premium", "standard"]:
    fail(f"unexpected plan seed rows: {plans!r}")

foreign_key_errors = db.execute("PRAGMA foreign_key_check").fetchall()
if foreign_key_errors:
    fail(f"foreign key violations: {foreign_key_errors!r}")

print(
    f"Validated {len(files)} migrations, all {sum(map(len, expected_columns.values()))} "
    f"Better Auth D1 columns, required indexes and cascading foreign keys, "
    f"{len(required_tables)} application tables, and 3 plans."
)
