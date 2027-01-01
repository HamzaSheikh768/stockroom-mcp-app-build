CREATE SCHEMA staging;

CREATE TABLE staging.flat_sales (
  org_id text NOT NULL,
  source_row_id text NOT NULL,
  order_id text NOT NULL,
  sold_at timestamptz NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_ids text NOT NULL,
  product_names text NOT NULL,
  category_names text NOT NULL,
  quantities text NOT NULL,
  unit_prices text NOT NULL,
  PRIMARY KEY (org_id, source_row_id)
);

-- One year of synthetic USD sales. The first customer moves mid-year.
INSERT INTO staging.flat_sales
SELECT 'stockroom-demo', 'row-' || m || '-' || n, 'order-' || m || '-' || n,
       make_timestamptz(2026, m, n * 4, 12, 0, 0, 'UTC'),
       'customer-' || LEAST(n, 3),
       (ARRAY['North Market', 'Maple Supply', 'Union Retail', 'Union Retail'])[n],
       'buyer-' || LEAST(n, 3) || '@example.test',
       CASE n WHEN 1 THEN CASE WHEN m <= 6 THEN 'Lahore' ELSE 'Karachi' END
              WHEN 2 THEN 'Islamabad' ELSE 'Karachi' END,
       (ARRAY['P1,P2', 'P2', 'P3', 'P1'])[n],
       (ARRAY['Packing Tape,Mailer', 'Mailer', 'Shelf Label', 'Packing Tape'])[n],
       (ARRAY['Shipping,Shipping', 'Shipping', 'Retail', 'Shipping'])[n],
       (ARRAY[(2 + m % 4) || ',2', '5', '8', '3'])[n],
       (ARRAY['4.50,2.25', '2.25', '1.00', '4.75'])[n]
FROM generate_series(1, 12) AS month_number(m)
CROSS JOIN generate_series(1, 4) AS order_number(n);
