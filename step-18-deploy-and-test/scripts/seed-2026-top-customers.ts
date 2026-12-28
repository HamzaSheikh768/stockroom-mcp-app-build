import pg from "pg";
import { databaseTarget, requireDirectUrl } from "./database.ts";

// Staging-only synthetic sales data. Re-running the script checks the same rows
// and totals instead of creating another set of orders.
const customers = [
  { rank: 1, name: "Apex Wholesale", target: 15_000_000, counts: [100, 20, 30, 30, 20] },
  { rank: 2, name: "Summit Retail Group", target: 12_000_000, counts: [80, 16, 24, 24, 16] },
  { rank: 3, name: "Harbor Distribution", target: 10_000_000, counts: [60, 20, 20, 10, 30] },
  { rank: 4, name: "Cedar Stores", target: 8_000_000, counts: [40, 20, 20, 10, 30] },
] as const;
const prices = [100_000, 85_000, 50_000, 40_000, 30_000] as const;
const prefix = "annual-top-2026";
const apply = process.argv.includes("--apply");
const directUrl = process.env.DATABASE_URL_DIRECT;
if (!directUrl) throw new Error("DATABASE_URL_DIRECT is required from the staging .env.migrate file.");
const target = databaseTarget(requireDirectUrl(directUrl));
if (target.database !== "neondb" || !target.hostname.endsWith(".neon.tech")) {
  throw new Error("Expected the step 18 staging Neon database.");
}

for (const customer of customers) {
  const calculated = customer.counts.reduce((sum, count, index) => sum + count * prices[index], 0);
  if (calculated !== customer.target) throw new Error(`Incorrect planned total for rank ${customer.rank}.`);
}

const client = new pg.Client({ connectionString: directUrl });
await client.connect();
try {
  const orgs = await client.query<{ org_id: string }>(`
    SELECT DISTINCT org_id FROM sales.customers WHERE org_id <> 'stockroom-demo' ORDER BY org_id`);
  if (orgs.rows.length !== 2) throw new Error("Expected exactly two non-demo staging companies.");
  const companyRows = orgs.rows;

  if (!apply) {
    console.log("Preview: two staging companies; four synthetic top customers per company.");
    for (const customer of customers) {
      console.log(`${customer.name}: $${customer.target.toLocaleString()} from ${customer.counts.reduce((sum, count) => sum + count, 0)} orders`);
    }
    console.log("Run with --apply to insert and verify the data.");
  } else {
    await client.query("BEGIN");
    try {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [prefix]);
      for (const [companyIndex, { org_id: orgId }] of companyRows.entries()) {
        // The owner connection is used only for this local staging seed. Explicit
        // org_id on every row keeps the two companies separate.
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
        const categoryId = `${prefix}-category`;
        await client.query(`INSERT INTO sales.categories (org_id, category_id, name)
          VALUES ($1, $2, $3) ON CONFLICT (org_id, category_id) DO NOTHING`,
          [orgId, categoryId, "Enterprise supplies 2026"]);

        for (const price of prices) {
          await client.query(`INSERT INTO sales.products
            (org_id, product_id, category_id, name, catalog_price)
            VALUES ($1, $2, $3, $4, $5) ON CONFLICT (org_id, product_id) DO NOTHING`,
            [orgId, `${prefix}-product-${price}`, categoryId, `Enterprise supply package ${price}`, price]);
        }

        const orders: Array<{ order_id: string; customer_id: string; sold_at: string }> = [];
        const items: Array<{ source_row_id: string; item_no: number; order_id: string; product_id: string; quantity: number; unit_price: number }> = [];
        for (const customer of customers) {
          const customerId = `${prefix}-customer-${customer.rank}`;
          await client.query(`INSERT INTO sales.customers
            (org_id, customer_id, name, email, city)
            VALUES ($1, $2, $3, $4, $5) ON CONFLICT (org_id, customer_id) DO NOTHING`,
            [orgId, customerId, customer.name, `annual-top-2026-${customer.rank}@example.test`, "Test City"]);

          let orderIndex = 0;
          for (const [priceIndex, count] of customer.counts.entries()) {
            const price = prices[priceIndex];
            for (let i = 0; i < count; i++) {
              const orderId = `${prefix}-rank-${customer.rank}-order-${String(++orderIndex).padStart(3, "0")}`;
              const month = String((orderIndex % 12) + 1).padStart(2, "0");
              const day = String((Math.floor(orderIndex / 12) % 27) + 1).padStart(2, "0");
              orders.push({ order_id: orderId, customer_id: customerId, sold_at: `2026-${month}-${day}T12:00:00.000Z` });
              items.push({ source_row_id: `${orderId}-item`, item_no: 1, order_id: orderId,
                product_id: `${prefix}-product-${price}`, quantity: 1, unit_price: price });
            }
          }
        }

        await client.query(`INSERT INTO sales.orders (org_id, order_id, customer_id, sold_at)
          SELECT $1, row.order_id, row.customer_id, row.sold_at
          FROM jsonb_to_recordset($2::jsonb) AS row(order_id text, customer_id text, sold_at timestamptz)
          ON CONFLICT (org_id, order_id) DO NOTHING`, [orgId, JSON.stringify(orders)]);
        await client.query(`INSERT INTO sales.order_items
          (org_id, source_row_id, item_no, order_id, product_id, quantity, unit_price)
          SELECT $1, row.source_row_id, row.item_no, row.order_id, row.product_id, row.quantity, row.unit_price
          FROM jsonb_to_recordset($2::jsonb) AS row(source_row_id text, item_no integer,
            order_id text, product_id text, quantity integer, unit_price numeric)
          ON CONFLICT (org_id, source_row_id, item_no) DO NOTHING`, [orgId, JSON.stringify(items)]);

        const result = await client.query<{ customer_id: string; name: string; revenue: string; order_count: string; item_count: string }>(`
          SELECT c.customer_id, c.name, COALESCE(sum(i.quantity * i.unit_price), 0)::text AS revenue,
            count(DISTINCT o.order_id)::text AS order_count, count(i.source_row_id)::text AS item_count
          FROM sales.customers c
          LEFT JOIN sales.orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
            AND o.sold_at >= '2026-01-01' AND o.sold_at < '2027-01-01'
          LEFT JOIN sales.order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
          WHERE c.org_id = $1 GROUP BY c.customer_id, c.name
          ORDER BY sum(i.quantity * i.unit_price) DESC NULLS LAST`, [orgId]);

        for (const customer of customers) {
          const row = result.rows.find((entry) => entry.customer_id === `${prefix}-customer-${customer.rank}`);
          const expectedOrders = customer.counts.reduce((sum, count) => sum + count, 0);
          if (!row || Number(row.revenue) !== customer.target || Number(row.order_count) !== expectedOrders
            || Number(row.item_count) !== expectedOrders || row.name !== customer.name
            || result.rows[customer.rank - 1]?.customer_id !== row.customer_id) {
            throw new Error(`Company ${companyIndex + 1} rank ${customer.rank} did not match the planned revenue, order count and ranking.`);
          }
        }
        console.log(`Company ${companyIndex + 1}: ${customers.map((customer) =>
          `${customer.name} $${customer.target.toLocaleString()}`).join("; ")} verified.`);
      }
      await client.query("COMMIT");
      console.log("Committed and verified both staging companies.");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  await client.end();
}
