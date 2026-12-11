CREATE TABLE IF NOT EXISTS firestore_import_runs (
  id UUID PRIMARY KEY,
  collection_path TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  documents_seen BIGINT NOT NULL DEFAULT 0,
  failure_message TEXT
);

CREATE INDEX IF NOT EXISTS firestore_import_runs_collection_started_idx
  ON firestore_import_runs (collection_path, started_at DESC);

CREATE TABLE IF NOT EXISTS firestore_import_documents (
  collection_path TEXT NOT NULL,
  document_id TEXT NOT NULL,
  data JSONB NOT NULL,
  source_update_time TIMESTAMPTZ,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_run_id UUID NOT NULL REFERENCES firestore_import_runs (id),
  PRIMARY KEY (collection_path, document_id)
);

CREATE INDEX IF NOT EXISTS firestore_import_documents_last_seen_idx
  ON firestore_import_documents (last_seen_run_id);
