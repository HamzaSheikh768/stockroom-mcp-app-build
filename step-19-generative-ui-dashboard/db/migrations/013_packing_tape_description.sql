UPDATE sales.products
SET description = 'Adhesive packing tape seals seams on cardboard and corrugated shipping boxes.',
    description_embedding = NULL,
    description_embedding_model = NULL
WHERE org_id = current_setting('app.tenant_id', true)
  AND product_id = 'P1'
  AND name = 'Packing Tape'
  AND description = 'Adhesive packing tape seals cartons securely for shipping.';
