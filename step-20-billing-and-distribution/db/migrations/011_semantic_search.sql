CREATE EXTENSION IF NOT EXISTS vector;

-- Earlier migrations remove PUBLIC execute from future routines. Grant only
-- the distance function the connector invokes through the cosine operator.
GRANT EXECUTE ON FUNCTION cosine_distance(vector, vector) TO stockroom_connector;

CREATE TABLE sales.policy_documents (
  org_id text NOT NULL,
  document_id text NOT NULL,
  title text NOT NULL,
  audience text NOT NULL CHECK (audience = 'all_members'),
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 20000),
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  PRIMARY KEY (org_id, document_id)
);

CREATE TABLE sales.policy_passages (
  org_id text NOT NULL,
  document_id text NOT NULL,
  line integer NOT NULL CHECK (line > 0),
  line_end integer NOT NULL CHECK (line_end >= line),
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 2000),
  embedding_model text NOT NULL,
  embedding vector(1024) NOT NULL,
  PRIMARY KEY (org_id, document_id, line),
  FOREIGN KEY (org_id, document_id) REFERENCES sales.policy_documents (org_id, document_id)
);

ALTER TABLE sales.policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.policy_documents FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.policy_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.policy_passages FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON sales.policy_documents
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
CREATE POLICY tenant_isolation ON sales.policy_passages
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

REVOKE ALL ON sales.policy_documents, sales.policy_passages FROM PUBLIC, stockroom_connector;
GRANT SELECT (org_id, document_id, title, audience, revision) ON sales.policy_documents TO stockroom_connector;
GRANT SELECT ON sales.policy_passages TO stockroom_connector;

ALTER TABLE sales.products
  ADD COLUMN description text CHECK (length(description) BETWEEN 1 AND 2000),
  ADD COLUMN description_embedding vector(1024),
  ADD COLUMN description_embedding_model text,
  ADD CONSTRAINT product_embedding_pair CHECK (
    (description_embedding IS NULL AND description_embedding_model IS NULL)
    OR (description IS NOT NULL AND description_embedding IS NOT NULL AND description_embedding_model IS NOT NULL)
  );

UPDATE sales.products
SET description = CASE product_id
  WHEN 'P1' THEN 'Adhesive packing tape seals cartons securely for shipping.'
  WHEN 'P2' THEN 'A lightweight padded mailer protects small parcels in the post.'
  WHEN 'P3' THEN 'A shelf label displays an item name or price on a retail shelf.'
END
WHERE org_id = current_setting('app.tenant_id', true)
  AND product_id IN ('P1', 'P2', 'P3') AND description IS NULL;
