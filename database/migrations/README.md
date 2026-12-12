# D1 migrations

Number migration files in execution order, for example `0001_initial_schema.sql`.

- Use SQLite-compatible SQL supported by Cloudflare D1.
- Keep schema changes additive where practical and document rollback considerations.
- Add `organization_id` to organization-owned records.
- Use tenant-aware unique constraints and foreign keys where supported.
- Add indexes for tenant-scoped lookups and frequently filtered columns.
- Store monetary values as integer centavos; store timestamps consistently in UTC.
- Never include real personal data or production secrets in migrations or seed files.

No application schema is created in this initialization phase. The approved data model will be translated into migrations in a later phase.
