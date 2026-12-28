import pg from "pg";

const url = process.env.DATABASE_URL_DIRECT;
if (!url) throw new Error("DATABASE_URL_DIRECT is required");
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const orgs = await client.query<{ org_id: string; customers: string; orders: string }>(`
    SELECT c.org_id, count(DISTINCT c.customer_id)::text AS customers,
      (SELECT count(*)::text FROM sales.orders o WHERE o.org_id = c.org_id) AS orders
    FROM sales.customers c GROUP BY c.org_id ORDER BY c.org_id`);
  const companies = orgs.rows.filter((row) => row.org_id !== "stockroom-demo");
  console.log("Companies:", companies.length, "demo:", orgs.rows.length - companies.length);
  for (const [index, org] of companies.entries()) {
    const totals = await client.query<{ name: string; revenue: string; orders: string }>(`
      SELECT c.name, coalesce(sum(i.quantity * i.unit_price), 0)::text AS revenue,
        count(DISTINCT o.order_id)::text AS orders
      FROM sales.customers c
      LEFT JOIN sales.orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
        AND o.sold_at >= '2026-01-01' AND o.sold_at < '2027-01-01'
      LEFT JOIN sales.order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
      WHERE c.org_id = $1 GROUP BY c.customer_id, c.name ORDER BY sum(i.quantity * i.unit_price) DESC NULLS LAST`, [org.org_id]);
    const products = await client.query<{ name: string; price: string }>(`
      SELECT name, catalog_price::text AS price FROM sales.products WHERE org_id = $1 ORDER BY product_id`, [org.org_id]);
    console.log(JSON.stringify({ company: index + 1, customers: org.customers, orders: org.orders, totals: totals.rows, products: products.rows }));
  }
} finally {
  await client.end();
}
