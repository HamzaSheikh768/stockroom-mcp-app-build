-- Application authorization is checked against D1 on each call. Keep the
-- connector's database permissions narrow and preserve the existing forced RLS.
GRANT INSERT (org_id, document_id, title, audience, content, digest),
  UPDATE (title, audience, content, digest, revision)
  ON sales.policy_documents TO stockroom_connector;
GRANT INSERT (org_id, document_id, line, line_end, content, embedding_model, embedding),
  DELETE ON sales.policy_passages TO stockroom_connector;
