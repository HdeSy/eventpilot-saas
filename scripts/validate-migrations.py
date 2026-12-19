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
if len(files) != 13:
    fail(f"expected 13 numbered migrations, found {len(files)}")

for migration in files:
    if migration.name == "0007_trial_and_plan_entitlements.sql":
        # Seed legacy records immediately before the rebuild migration so we can
        # prove that IDs, paid plans, and historical invoice amounts survive it.
        db.executescript("""
            INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
            VALUES ('migration-user', 'Migration Test', 'migration@example.com', 1, 0, 0);
            INSERT INTO organizations (id, name, slug, created_by, created_at, updated_at)
            VALUES
              ('org-paid', 'Paid Organization', 'paid-org', 'migration-user', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
              ('org-trial', 'Trial Organization', 'trial-org', 'migration-user', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
            INSERT INTO organization_subscriptions
              (id, organization_id, plan_id, status, billing_cycle, trial_started_at, trial_ends_at,
               current_period_start, current_period_end, created_at, updated_at)
            VALUES
              ('sub-paid', 'org-paid', 'plan_standard', 'active', 'monthly', NULL, NULL,
               '2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
              ('sub-trial', 'org-trial', 'plan_standard', 'trialing', 'monthly', '2026-12-01T00:00:00.000Z', '2026-12-15T00:00:00.000Z',
               '2026-12-01T00:00:00.000Z', '2026-12-15T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
            INSERT INTO subscription_invoices
              (id, organization_id, subscription_id, plan_code, billing_cycle, amount_php, status,
               reference_code, description, issued_at, paid_at)
            VALUES ('invoice-history', 'org-paid', 'sub-paid', 'standard', 'monthly', 499,
               'simulated_paid', 'SIM-HIST-001', 'Historical Standard invoice',
               '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
        """)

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

entry_unique_indexes = unique_index_columns("competition_entries")
if ("organization_id", "id") not in entry_unique_indexes:
    fail("competition_entries: missing unique composite key (organization_id, id) required by scorecard foreign key")

required_tables = {
    "organizations", "organization_members", "organization_invitations",
    "events", "event_registrations", "subscription_plans",
    "organization_subscriptions", "subscription_invoices", "usage_counters",
    "request_rate_limits", "competitions", "competition_categories",
    "competition_criteria", "competition_judges", "competition_entries",
    "competition_scorecards", "competition_score_items", "competition_scoring_audit",
    "event_attendance", "platform_admins",
}
actual_tables = {row[0] for row in db.execute(
    "SELECT name FROM sqlite_master WHERE type='table'"
)}
missing = sorted(required_tables - actual_tables)
if missing:
    fail(f"missing tables: {', '.join(missing)}")

platform_admin_columns = {row[1]: row for row in db.execute('PRAGMA table_info("platform_admins")')}
if not {"user_id", "granted_at", "granted_by", "note"}.issubset(platform_admin_columns):
    fail("platform_admins: missing expected grant/audit columns")
platform_admin_fks = db.execute('PRAGMA foreign_key_list("platform_admins")').fetchall()
if not any(row[2] == "user" and row[3] == "user_id" and row[4] == "id" and row[6].upper() == "CASCADE" for row in platform_admin_fks):
    fail("platform_admins: user_id must reference user.id with cascading delete")

attendance_columns = {row[1]: row for row in db.execute('PRAGMA table_info("event_attendance")')}
for required_column in ("organization_id", "event_id", "registration_id", "checked_in_by", "checked_in_at"):
    if required_column not in attendance_columns:
        fail(f"event_attendance: missing required column {required_column}")
if ("registration_id",) not in unique_index_columns("event_attendance"):
    fail("event_attendance: registration_id must be unique to prevent duplicate check-ins")
attendance_fks = db.execute('PRAGMA foreign_key_list("event_attendance")').fetchall()
for target_table, source_column in (("organizations", "organization_id"), ("events", "event_id"),
                                    ("event_registrations", "registration_id"), ("user", "checked_in_by")):
    if not any(row[2] == target_table and row[3] == source_column for row in attendance_fks):
        fail(f"event_attendance: missing foreign key {source_column} -> {target_table}")

registration_columns = {row[1]: row for row in db.execute('PRAGMA table_info("event_registrations")')}
if "status" not in registration_columns or registration_columns["status"][4] != "'pending'":
    fail("event_registrations.status must default to pending")
registration_sql = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='event_registrations'").fetchone()[0]
for required_status in ("pending", "confirmed", "rejected", "waitlisted"):
    if required_status not in registration_sql:
        fail(f"event_registrations status constraint missing {required_status!r}")

plans = db.execute("SELECT code FROM subscription_plans ORDER BY code").fetchall()
if [row[0] for row in plans] != ["free", "premium", "standard", "trial"]:
    fail(f"unexpected plan seed rows: {plans!r}")

expected_prices = {
    "trial": (0, 0),
    "standard": (100, 999),
    "premium": (300, 2999),
}
for code, expected in expected_prices.items():
    actual = db.execute(
        "SELECT monthly_price_php, annual_price_php FROM subscription_plans WHERE code=?",
        (code,),
    ).fetchone()
    if actual != expected:
        fail(f"{code}: expected monthly/annual prices {expected}, found {actual}")

expected_entitlements = {
    "trial": (2, 1, 30, 1, 2, 10, 1, 0, 0, "basic"),
    "standard": (10, 5, 500, 5, 10, -1, 5, 1, 1, "standard"),
    "premium": (-1, -1, -1, -1, -1, -1, -1, 1, 1, "advanced"),
}
for code, expected in expected_entitlements.items():
    actual = db.execute(
        """SELECT max_members, max_active_events, max_participants_per_event,
                  max_competition_categories, max_judges_per_event, max_certificates,
                  max_saved_templates, live_results_enabled, csv_export_enabled, reports_level
           FROM subscription_plans WHERE code=?""",
        (code,),
    ).fetchone()
    if actual != expected:
        fail(f"{code}: expected entitlements {expected}, found {actual}")

preserved_paid = db.execute(
    "SELECT id, plan_id, status FROM organization_subscriptions WHERE organization_id='org-paid'"
).fetchone()
if preserved_paid != ("sub-paid", "plan_standard", "active"):
    fail(f"paid subscription changed during migration: {preserved_paid!r}")

migrated_trial = db.execute(
    "SELECT id, plan_id, status, trial_started_at, trial_ends_at FROM organization_subscriptions WHERE organization_id='org-trial'"
).fetchone()
if migrated_trial != ("sub-trial", "plan_trial", "trialing", "2026-12-01T00:00:00.000Z", "2026-12-15T00:00:00.000Z"):
    fail(f"legacy trial was not safely reassigned: {migrated_trial!r}")

preserved_invoice = db.execute(
    "SELECT id, subscription_id, amount_php, reference_code FROM subscription_invoices WHERE id='invoice-history'"
).fetchone()
if preserved_invoice != ("invoice-history", "sub-paid", 499, "SIM-HIST-001"):
    fail(f"historical invoice changed during migration: {preserved_invoice!r}")

foreign_key_errors = db.execute("PRAGMA foreign_key_check").fetchall()
if foreign_key_errors:
    fail(f"foreign key violations: {foreign_key_errors!r}")

print(
    f"Validated {len(files)} migrations, all {sum(map(len, expected_columns.values()))} "
    f"Better Auth D1 columns, required indexes and cascading foreign keys, "
    f"{len(required_tables)} application tables, explicit platform admin grants, 4 plans, configured prices and entitlements, "
    f"and preserved legacy subscription/invoice records."
)
