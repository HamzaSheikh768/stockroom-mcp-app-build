import { expect, inject, it } from "vitest";
import { withPostgres } from "../src/postgres";

it("opens a real pg TCP connection from the Workers test pool", async () => {
  let result;
  try {
    result = await withPostgres(inject("postgresConnectorUrl"), () => {}, (client) => client.query("SELECT 1 AS ready"));
  } catch {
    throw new Error("Workers test pool could not complete the pg TCP probe.");
  }
  expect(result.rows).toEqual([{ ready: 1 }]);
});
