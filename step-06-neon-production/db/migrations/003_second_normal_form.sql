-- Order and product facts leave the line. Customer and category details still repeat.
CREATE TABLE step05_migrations.orders_2nf AS
SELECT DISTINCT ON (org_id, order_id)
       org_id, order_id, sold_at, customer_id, customer_name, customer_email, customer_city, source_row_id
FROM step05_migrations.line_1nf
ORDER BY org_id, order_id, sold_at DESC, source_row_id DESC;
ALTER TABLE step05_migrations.orders_2nf ADD PRIMARY KEY (org_id, order_id);

CREATE TABLE step05_migrations.products_2nf AS
SELECT DISTINCT ON (org_id, product_id)
       org_id, product_id, product_name, category_name, unit_price AS catalog_price
FROM step05_migrations.line_1nf
ORDER BY org_id, product_id, sold_at DESC, source_row_id DESC, item_no DESC;
ALTER TABLE step05_migrations.products_2nf ADD PRIMARY KEY (org_id, product_id);

CREATE TABLE step05_migrations.items_2nf AS
SELECT org_id, source_row_id, item_no, order_id, product_id, quantity, unit_price
FROM step05_migrations.line_1nf;
ALTER TABLE step05_migrations.items_2nf ADD PRIMARY KEY (org_id, source_row_id, item_no);
