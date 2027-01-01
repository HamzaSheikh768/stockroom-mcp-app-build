import pg from "pg";
import { companyId, databaseTarget, requireDirectUrl } from "./database.ts";

// Keep the inherited fixture IDs stable on the Step 20 Neon branch so reseeding is idempotent.
const prefix = "step19-dashboard-2026-v1";
const products = [
  { name: "Shipping cartons", category: "Packing", price: "38.00" },
  { name: "Packing tape cases", category: "Packing", price: "52.00" },
  { name: "Pallet wrap rolls", category: "Packing", price: "89.00" },
  { name: "Barcode labels", category: "Labels", price: "24.00" },
  { name: "Thermal labels", category: "Labels", price: "46.00" },
  { name: "Shelf tags", category: "Labels", price: "32.00" },
  { name: "Storage bins", category: "Storage", price: "74.00" },
  { name: "Rack dividers", category: "Storage", price: "115.00" },
  { name: "Tote crates", category: "Storage", price: "142.00" },
] as const;
const cities = ["Austin", "Seattle", "Denver", "Phoenix", "Dallas", "Atlanta", "Chicago", "Portland"] as const;
const customerNames = [
  "Northstar Supply", "Apex Market", "Harbor Wholesale", "Summit Stores", "Cedar Distribution", "Blue Ridge Retail",
  "Metro Goods", "Riverton Traders", "Oakline Merchants", "Beacon Supply", "Clearwater Shops", "Evergreen Depot",
  "Pioneer Retail", "Silverline Wholesale", "Atlas Goods", "Westward Supply", "Orchard Stores", "Compass Traders",
  "Central Depot", "Bridgeway Retail", "Sunrise Merchants", "Brookfield Supply", "Valley Market", "Lighthouse Goods",
] as const;
const ordersPerMonth = 110;

function rowsForYear() {
  const orders: Array<{ order_id: string; customer_id: string; sold_at: string }> = [];
  const items: Array<{ source_row_id: string; item_no: number; order_id: string; product_id: string; quantity: number; unit_price: string }> = [];
  for (let month = 1; month <= 12; month++) {
    for (let index = 0; index < ordersPerMonth; index++) {
      const orderId = `${prefix}-order-${String(month).padStart(2, "0")}-${String(index + 1).padStart(3, "0")}`;
      const customerNumber = (index * 7 + month * 3) % customerNames.length + 1;
      const day = Math.floor(index / 4) + 1;
      orders.push({ order_id: orderId, customer_id: `${prefix}-customer-${String(customerNumber).padStart(2, "0")}`,
        sold_at: `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(8 + index % 10).padStart(2, "0")}:00:00.000Z` });
      const lineCount = index % 3 === 0 ? 2 : 1;
      for (let line = 1; line <= lineCount; line++) {
        const productNumber = (index * 5 + month + line * 3) % products.length;
        items.push({ source_row_id: orderId, item_no: line, order_id: orderId,
          product_id: `${prefix}-product-${productNumber + 1}`, quantity: 1 + (index + month + line) % 6,
          unit_price: products[productNumber]!.price });
      }
    }
  }
  return { orders, items };
}

async function main() {
  const args = process.argv.slice(2);
  const idAt = args.indexOf("--company-id");
  if (idAt < 0 || !args[idAt + 1] || args.some((arg, index) => arg.startsWith("--") && arg !== "--company-id" && arg !== "--apply")) {
    throw new Error("Use --company-id <current Step 20 company ID> [--apply].");
  }
  const orgId = companyId(args[idAt + 1]);
  const url = requireDirectUrl(process.env.DATABASE_URL_DIRECT ?? "");
  const target = databaseTarget(url);
  if (target.database !== "neondb" || !target.hostname.endsWith(".neon.tech")) throw new Error("Expected a direct Step 20 Neon neondb connection.");
  const { orders, items } = rowsForYear();
  if (!args.includes("--apply")) {
    console.log({ target: target.hostname, company: orgId, plannedOrders: orders.length, plannedCustomers: customerNames.length,
      plannedProducts: products.length, plannedItems: items.length, note: "Preview only. Add --apply to insert." });
    return;
  }

  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    await client.query("BEGIN");
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${prefix}:${orgId}`]);
      const before = await client.query<{ total: number }>("SELECT count(*)::int AS total FROM sales.orders WHERE org_id=$1", [orgId]);
      for (const category of ["Packing", "Labels", "Storage"]) {
        await client.query(`INSERT INTO sales.categories (org_id,category_id,name) VALUES ($1,$2,$3)
          ON CONFLICT (org_id,category_id) DO NOTHING`, [orgId, `${prefix}-category-${category.toLowerCase()}`, category]);
      }
      for (const [index, product] of products.entries()) {
        await client.query(`INSERT INTO sales.products (org_id,product_id,category_id,name,catalog_price) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (org_id,product_id) DO NOTHING`, [orgId, `${prefix}-product-${index + 1}`, `${prefix}-category-${product.category.toLowerCase()}`, product.name, product.price]);
      }
      for (const [index, name] of customerNames.entries()) {
        const number = String(index + 1).padStart(2, "0");
        await client.query(`INSERT INTO sales.customers (org_id,customer_id,name,email,city) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (org_id,customer_id) DO NOTHING`, [orgId, `${prefix}-customer-${number}`, name,
          `${prefix}-customer-${number}@example.test`, cities[index % cities.length]]);
      }
      const insertedOrders = await client.query(`INSERT INTO sales.orders (org_id,order_id,customer_id,sold_at)
        SELECT $1,row.order_id,row.customer_id,row.sold_at FROM jsonb_to_recordset($2::jsonb)
          AS row(order_id text,customer_id text,sold_at timestamptz)
        ON CONFLICT (org_id,order_id) DO NOTHING`, [orgId, JSON.stringify(orders)]);
      const insertedItems = await client.query(`INSERT INTO sales.order_items (org_id,source_row_id,item_no,order_id,product_id,quantity,unit_price)
        SELECT $1,row.source_row_id,row.item_no,row.order_id,row.product_id,row.quantity,row.unit_price
        FROM jsonb_to_recordset($2::jsonb) AS row(source_row_id text,item_no integer,order_id text,product_id text,quantity integer,unit_price numeric)
        ON CONFLICT (org_id,source_row_id,item_no) DO NOTHING`, [orgId, JSON.stringify(items)]);
      const verified = await client.query<{ orders: number; customers: number; items: number; total: number }>(`
        SELECT (SELECT count(*)::int FROM sales.orders WHERE org_id=$1 AND order_id LIKE $2) AS orders,
          (SELECT count(*)::int FROM sales.customers WHERE org_id=$1 AND customer_id LIKE $2) AS customers,
          (SELECT count(*)::int FROM sales.order_items WHERE org_id=$1 AND source_row_id LIKE $2) AS items,
          (SELECT count(*)::int FROM sales.orders WHERE org_id=$1) AS total`, [orgId, `${prefix}-%`]);
      const result = verified.rows[0]!;
      if (result.orders !== orders.length || result.customers !== customerNames.length || result.items !== items.length || result.total < (before.rows[0]?.total ?? 0)) {
        throw new Error("Seed verification failed; transaction rolled back.");
      }
      await client.query("COMMIT");
      console.log({ company: orgId, beforeOrders: before.rows[0]?.total ?? 0, insertedOrders: insertedOrders.rowCount ?? 0,
        insertedItems: insertedItems.rowCount ?? 0, afterOrders: result.total, customers: result.customers, verified: true });
    } catch (error) { await client.query("ROLLBACK"); throw error; }
  } finally { await client.end(); }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Dashboard seed failed."); process.exitCode = 1; });
