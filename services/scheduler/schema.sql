-- Dedicated schema: never exposed through Supabase's public Data API.
CREATE SCHEMA IF NOT EXISTS sncs_scheduler;
REVOKE ALL ON SCHEMA sncs_scheduler FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS sncs_scheduler.workspaces (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, revision TEXT NOT NULL, updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sncs_scheduler.runs (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES sncs_scheduler.workspaces(id),
    input_hash TEXT NOT NULL, snapshot TEXT NOT NULL, result TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('draft','failed','published','superseded')),
    created TEXT NOT NULL, reviewer TEXT, published TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_published ON sncs_scheduler.runs(workspace) WHERE status='published';
CREATE INDEX IF NOT EXISTS runs_by_workspace ON sncs_scheduler.runs(workspace, created DESC);
ALTER TABLE sncs_scheduler.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE sncs_scheduler.runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA sncs_scheduler FROM PUBLIC, anon, authenticated;

ALTER TABLE sncs_scheduler.runs ADD COLUMN IF NOT EXISTS generated_by TEXT;
ALTER TABLE sncs_scheduler.runs ADD COLUMN IF NOT EXISTS published_by TEXT;
ALTER TABLE sncs_scheduler.runs ADD COLUMN IF NOT EXISTS school_term_id SMALLINT REFERENCES public.terms(id);

CREATE UNIQUE INDEX IF NOT EXISTS scheduler_one_published_school_term ON sncs_scheduler.runs(school_term_id) WHERE status='published' AND school_term_id IS NOT NULL;
