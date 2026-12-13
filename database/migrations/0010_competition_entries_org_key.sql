-- Fix the composite parent key required by competition_scorecards.
-- SQLite requires the referenced (organization_id, id) pair to be UNIQUE.
-- Keep this as a new migration so environments that already applied 0008/0009
-- receive the correction without rewriting migration history.
CREATE UNIQUE INDEX competition_entries_org_id_unique
  ON competition_entries(organization_id, id);
