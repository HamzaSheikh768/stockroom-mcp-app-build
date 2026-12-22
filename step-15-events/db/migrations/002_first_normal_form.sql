-- Reject an incomplete list before converting the parallel fields into individual lines.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM staging.flat_sales
    WHERE cardinality(string_to_array(product_ids, ',')) = 0
       OR cardinality(string_to_array(product_ids, ',')) <> cardinality(string_to_array(product_names, ','))
       OR cardinality(string_to_array(product_ids, ',')) <> cardinality(string_to_array(category_names, ','))
       OR cardinality(string_to_array(product_ids, ',')) <> cardinality(string_to_array(quantities, ','))
       OR cardinality(string_to_array(product_ids, ',')) <> cardinality(string_to_array(unit_prices, ','))
  ) THEN
    RAISE EXCEPTION 'A staging row has uneven product fields.';
  END IF;
END $$;

CREATE TABLE step05_migrations.line_1nf (
  org_id text NOT NULL,
  source_row_id text NOT NULL,
  item_no integer NOT NULL,
  order_id text NOT NULL,
  sold_at timestamptz NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_id text NOT NULL CHECK (product_id <> ''),
  product_name text NOT NULL CHECK (product_name <> ''),
  category_name text NOT NULL CHECK (category_name <> ''),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, source_row_id, item_no)
);

INSERT INTO step05_migrations.line_1nf
SELECT f.org_id, f.source_row_id, item.item_no, f.order_id, f.sold_at, f.customer_id,
       f.customer_name, f.customer_email, f.customer_city, btrim(item.product_id),
       btrim(item.product_name), btrim(item.category_name), item.quantity::integer, item.unit_price::numeric
FROM staging.flat_sales AS f
CROSS JOIN LATERAL unnest(
  string_to_array(f.product_ids, ','), string_to_array(f.product_names, ','),
  string_to_array(f.category_names, ','), string_to_array(f.quantities, ','),
  string_to_array(f.unit_prices, ',')
) WITH ORDINALITY AS item(product_id, product_name, category_name, quantity, unit_price, item_no);
