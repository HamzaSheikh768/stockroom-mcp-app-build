CREATE INDEX policy_passages_embedding_hnsw
  ON sales.policy_passages USING hnsw (embedding vector_cosine_ops);

CREATE INDEX products_description_embedding_hnsw
  ON sales.products USING hnsw (description_embedding vector_cosine_ops)
  WHERE description_embedding IS NOT NULL;
