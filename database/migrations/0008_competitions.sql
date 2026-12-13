-- Prompt 13: organization-scoped competition setup, categories, entries, criteria, and judge assignments.
CREATE TABLE competitions (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 160),
  description TEXT NOT NULL DEFAULT '',
  competition_type TEXT NOT NULL DEFAULT 'individual' CHECK(competition_type IN ('individual','team','both')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','open','closed','completed')),
  created_by TEXT NOT NULL REFERENCES user(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(organization_id, id),
  UNIQUE(event_id, name)
);
CREATE INDEX competitions_org_event_idx ON competitions(organization_id, event_id);

CREATE TABLE competition_categories (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL,
  competition_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 120),
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(competition_id, name),
  UNIQUE(organization_id, id),
  FOREIGN KEY (organization_id, competition_id) REFERENCES competitions(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX competition_categories_competition_idx ON competition_categories(competition_id, sort_order);

CREATE TABLE competition_criteria (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL,
  competition_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 120),
  description TEXT NOT NULL DEFAULT '',
  max_score REAL NOT NULL DEFAULT 100 CHECK(max_score > 0 AND max_score <= 1000),
  weight_percent REAL NOT NULL CHECK(weight_percent > 0 AND weight_percent <= 100),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(competition_id, name),
  UNIQUE(organization_id, id),
  FOREIGN KEY (organization_id, competition_id) REFERENCES competitions(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX competition_criteria_competition_idx ON competition_criteria(competition_id, sort_order);

CREATE TABLE competition_judges (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL,
  competition_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  assigned_by TEXT NOT NULL REFERENCES user(id),
  assigned_at TEXT NOT NULL,
  UNIQUE(competition_id, user_id),
  FOREIGN KEY (organization_id, competition_id) REFERENCES competitions(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES organization_members(organization_id, user_id) ON DELETE CASCADE
);
CREATE INDEX competition_judges_user_idx ON competition_judges(organization_id, user_id);

CREATE TABLE competition_entries (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL,
  competition_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  registration_id TEXT NOT NULL REFERENCES event_registrations(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE(competition_id, registration_id),
  FOREIGN KEY (organization_id, competition_id) REFERENCES competitions(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, category_id) REFERENCES competition_categories(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX competition_entries_competition_idx ON competition_entries(competition_id, category_id);
