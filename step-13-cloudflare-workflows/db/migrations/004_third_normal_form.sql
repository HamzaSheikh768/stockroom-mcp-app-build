CREATE SCHEMA sales;

CREATE TABLE sales.customers (
  org_id text NOT NULL,
  customer_id text NOT NULL,
  name text NOT NULL,
  email text NOT NULL,
  city text NOT NULL,
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);

CREATE TABLE sales.categories (
  org_id text NOT NULL,
  category_id text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE sales.products (
  org_id text NOT NULL,
  product_id text NOT NULL,
  category_id text NOT NULL,
  name text NOT NULL,
  catalog_price numeric(12,2) NOT NULL CHECK (catalog_price >= 0),
  PRIMARY KEY (org_id, product_id),
  FOREIGN KEY (org_id, category_id) REFERENCES sales.categories
);

CREATE TABLE sales.orders (
  org_id text NOT NULL,
  order_id text NOT NULL,
  customer_id text NOT NULL,
  sold_at timestamptz NOT NULL,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES sales.customers
);

CREATE INDEX orders_company_date ON sales.orders (org_id, sold_at, order_id);

CREATE TABLE sales.order_items (
  org_id text NOT NULL,
  source_row_id text NOT NULL,
  item_no integer NOT NULL CHECK (item_no > 0),
  order_id text NOT NULL,
  product_id text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, source_row_id, item_no),
  FOREIGN KEY (org_id, order_id) REFERENCES sales.orders,
  FOREIGN KEY (org_id, product_id) REFERENCES sales.products
);

CREATE INDEX items_company_order ON sales.order_items (org_id, order_id);

INSERT INTO sales.customers
SELECT DISTINCT ON (org_id, customer_id)
       org_id, customer_id, customer_name, customer_email, customer_city
FROM step05_migrations.orders_2nf
ORDER BY org_id, customer_id, sold_at DESC, source_row_id DESC;

INSERT INTO sales.categories
SELECT DISTINCT org_id, category_name, category_name
FROM step05_migrations.products_2nf;

INSERT INTO sales.products
SELECT org_id, product_id, category_name, product_name, catalog_price
FROM step05_migrations.products_2nf;

INSERT INTO sales.orders
SELECT org_id, order_id, customer_id, sold_at FROM step05_migrations.orders_2nf;

INSERT INTO sales.order_items
SELECT org_id, source_row_id, item_no, order_id, product_id, quantity, unit_price
FROM step05_migrations.items_2nf;
