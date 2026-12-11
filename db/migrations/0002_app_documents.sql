CREATE TABLE IF NOT EXISTS app_documents (
  collection_path TEXT NOT NULL,
  document_id TEXT NOT NULL,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_path, document_id)
);

CREATE INDEX IF NOT EXISTS app_documents_collection_updated_idx
  ON app_documents (collection_path, updated_at DESC);

INSERT INTO app_documents (collection_path, document_id, data, updated_at)
SELECT collection_path, document_id, data, imported_at
FROM firestore_import_documents
ON CONFLICT (collection_path, document_id) DO NOTHING;
