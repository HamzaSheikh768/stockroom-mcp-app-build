Live MCP URL: [Stockroom Step 05](https://learn-mcp-step-05.learn-mcp-step-01sheikhhamzaworkersdev.workers.dev/mcp)

# Step 05 — Stockroom sales

## Normalization walkthrough

- **Staging.** The original sheet repeats customer details, product labels, and categories. Some rows contain parallel lists of products, names, categories, quantities, and prices. The same customer appears in Lahore and Karachi. Run the anomaly demo to see how a partial update leaves inconsistent cities, how inserting a standalone product requires unrelated order fields, and how deleting sales can erase the only saved customer details.
- **1NF.** Split each list into a row per product occurrence. Check that parallel lists have the same length before expanding them. Within a company, `source_row_id` and `item_no` together identify the occurrence.
- **2NF.** Move facts that depend only on the order ID or product ID out of the line. Order time and customer details move into orders, and catalog facts move into products. Quantity and the price actually paid belong to the sale line.
- **3NF.** Move customer details out of orders and category details out of products, where those details depended on another non-key field. Use the latest dated source row for conflicting customer facts, breaking ties by source row ID. Keep sale-time `unit_price` as its own historical fact so a catalog change cannot change old revenue.

```mermaid
erDiagram
    CUSTOMERS ||--o{ ORDERS : places
    ORDERS ||--o{ ORDER_ITEMS : contains
    PRODUCTS ||--o{ ORDER_ITEMS : purchased_as
    CATEGORIES ||--o{ PRODUCTS : groups
```

Every relationship includes `org_id`; Postgres stores the D1 company ID as text. The app independently filters all sales queries by the signed-in company. Revenue is in USD and report dates use UTC. Revenue by city uses the current normalized customer city.

## Run it on your Neon dev branch

1. Open the Neon SQL Editor on the target branch as the owner. Create the SQL login `stockroom_reader` with a temporary random password. Replace the placeholder privately:

   ```sql
   CREATE ROLE stockroom_reader LOGIN PASSWORD '<temporary-random-password>';
   ALTER ROLE stockroom_reader SET statement_timeout = '5s';
   ALTER ROLE stockroom_reader SET default_transaction_read_only = on;
   ```

   Immediately use **Roles → stockroom_reader → Reset password** on the same branch to get the generated password for the Worker connection. SQL Editor history can keep the temporary password. On a copied branch where the role already exists, reset its password there and run the two role-default statements as the owner. See [Neon role password setup](https://neon.com/docs/manage/roles#set-a-first-password-on-a-role-created-with-sql).

2. In ignored `.env.migrate`, set `DATABASE_URL_DIRECT` to the dev branch's **non-pooled owner URL**. Set `DEV_DATABASE_TARGET` to the matching credential-free URL, such as `postgresql://dev-endpoint.neon.tech/neondb`. In ignored `.dev.vars`, set `DATABASE_URL` to the reader URL for the dev branch.
3. Run `npm run db:migrate`, then `npm run db:demo-anomalies`. The demo checks the endpoint and rolls back all changes. With the company ID you verified in your D1 auth data, run `npm run db:seed -- --company-id YOUR_COMPANY_ID`.
4. Run `npm run typecheck`. For `npm test`, provision a fresh database named `stockroom_test_<run_id>` on an isolated local Postgres instance or throwaway Neon branch, and provision its reader and role defaults as above. Supply `TEST_DATABASE_URL_DIRECT` and `TEST_DATABASE_URL` in ignored `.env.test` or your shell. `npm run test:auth` runs the D1/auth suite by itself.
5. Try the authenticated local `/mcp` flow. When ready to deploy, provision the reader on the grading branch `step-05`, deliberately point `DATABASE_URL_DIRECT` there, and run migrations and seed. In your own terminal, enter the grading branch reader URL at the prompt from `npx cf workers secrets update DATABASE_URL`. Also set `BETTER_AUTH_SECRET` for this Worker. Test the deployed server in Claude and ChatGPT and collect the submission evidence.
