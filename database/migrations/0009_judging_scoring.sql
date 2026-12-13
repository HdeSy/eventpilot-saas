-- Prompt 14: judge score submissions, immutable submitted scorecards, publication, and audit history.
ALTER TABLE competitions ADD COLUMN results_published_at TEXT;

CREATE TABLE competition_scorecards (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL,
  competition_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  judge_user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','locked')),
  total_weighted_score REAL,
  submitted_at TEXT,
  locked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(competition_id, entry_id, judge_user_id),
  UNIQUE(organization_id, id),
  FOREIGN KEY (organization_id, competition_id) REFERENCES competitions(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, entry_id) REFERENCES competition_entries(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, judge_user_id) REFERENCES organization_members(organization_id, user_id) ON DELETE CASCADE
);
CREATE INDEX competition_scorecards_competition_idx
  ON competition_scorecards(organization_id, competition_id, status);
CREATE INDEX competition_scorecards_judge_idx
  ON competition_scorecards(organization_id, judge_user_id, status);

CREATE TABLE competition_score_items (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL,
  scorecard_id TEXT NOT NULL,
  criterion_id TEXT NOT NULL,
  score REAL NOT NULL CHECK(score >= 0),
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(scorecard_id, criterion_id),
  FOREIGN KEY (organization_id, scorecard_id) REFERENCES competition_scorecards(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, criterion_id) REFERENCES competition_criteria(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX competition_score_items_scorecard_idx ON competition_score_items(scorecard_id);

CREATE TABLE competition_scoring_audit (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL,
  competition_id TEXT NOT NULL,
  entry_id TEXT,
  scorecard_id TEXT,
  actor_user_id TEXT NOT NULL REFERENCES user(id),
  action TEXT NOT NULL CHECK(action IN ('draft_saved','submitted','locked','results_published','results_unpublished')),
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (organization_id, competition_id) REFERENCES competitions(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX competition_scoring_audit_competition_idx
  ON competition_scoring_audit(organization_id, competition_id, created_at);
