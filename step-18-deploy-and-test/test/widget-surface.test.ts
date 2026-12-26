import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { expect, it } from "vitest";
import { ORDER_FORM_WIDGET_URI, ORDERS_WIDGET_URI, registerOrderWidgets, SALES_WIDGET_URI } from "../src/order-widgets";
import { registerTaskWidgets, TASK_STATUS_WIDGET_URI } from "../src/task-widgets";
import { registerToolWidgets } from "../src/tool-widgets";
import { toolUiConfigs, toolUiUri, type ToolUiName } from "../src/tool-ui-config";
import { createOrderInputSchema, createProductInputSchema } from "../src/sales";
import toolSelection from "../evals/tool-selection.json";

it("lists and serves all four app widgets and the 17 tool-panel widgets as self-contained HTML", async () => {
  const server = new McpServer({ name: "widget-surface-test", version: "1.0.0" });
  registerOrderWidgets(server);
  registerTaskWidgets(server);
  registerToolWidgets(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "widget-surface-client", version: "1.0.0" });
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const listed = await client.listResources();
    const panelUris = (Object.keys(toolUiConfigs) as ToolUiName[]).map(toolUiUri);
    expect(panelUris).toHaveLength(17);
    expect(panelUris).toContain(toolUiUri("bulk_import_orders"));
    expect(panelUris).toContain(toolUiUri("approve_report"));
    expect(panelUris).toContain(toolUiUri("add_policy_document"));
    expect(listed.resources.map(({ uri }) => uri).sort()).toEqual([
      ORDER_FORM_WIDGET_URI, ORDERS_WIDGET_URI, SALES_WIDGET_URI, TASK_STATUS_WIDGET_URI, ...panelUris,
    ].sort());
    for (const uri of [ORDER_FORM_WIDGET_URI, ORDERS_WIDGET_URI, SALES_WIDGET_URI, TASK_STATUS_WIDGET_URI]) {
      const read = await client.readResource({ uri });
      const text = (read.contents[0] as { text?: string }).text ?? "";
      expect(text, uri).toContain("<!doctype html");
      expect(text.length, uri).toBeGreaterThan(1000);
    }
    for (const name of Object.keys(toolUiConfigs) as ToolUiName[]) {
      const uri = toolUiUri(name);
      const read = await client.readResource({ uri });
      const text = (read.contents[0] as { text?: string }).text ?? "";
      expect(text, uri).toContain("<!doctype html");
      expect(text, uri).toContain(`<meta name="stockroom-tool" content="${name}"/>`);
    }
  } finally {
    await client.close().catch(() => {});
    await server.close().catch(() => {});
  }
});

it("matches tool-panel forms to their tool input schemas and sends string prices as strings", () => {
  expect(toolUiConfigs.create_product.fields.map(({ key }) => key).sort()).toEqual(Object.keys(createProductInputSchema.shape).sort());
  const orderKeys = toolUiConfigs.create_order.fields.map(({ key }) => key);
  expect(orderKeys).toEqual(expect.arrayContaining(Object.keys(createOrderInputSchema.shape)));
  expect(orderKeys).toEqual(expect.arrayContaining(["reviewedTotal", "integrityToken", "idempotencyKey"]));
  // Why: The form parses fields marked kind "number" with Number(value), but both
  // money fields are validated as decimal strings by their tool schemas.
  // Kyun: kind "number" wale fields Number(value) banate hain, magar dono money
  // fields tool schema mein decimal strings hain.
  const catalogPrice = toolUiConfigs.create_product.fields.find(({ key }) => key === "catalogPrice");
  const reviewedTotal = toolUiConfigs.create_order.fields.find(({ key }) => key === "reviewedTotal");
  expect(catalogPrice && "kind" in catalogPrice ? catalogPrice.kind : undefined).not.toBe("number");
  expect(reviewedTotal && "kind" in reviewedTotal ? reviewedTotal.kind : undefined).not.toBe("number");
});

it("keeps every expected eval widget aligned with the served resources and tool configs", async () => {
  const server = new McpServer({ name: "widget-eval-surface-test", version: "1.0.0" });
  registerOrderWidgets(server);
  registerTaskWidgets(server);
  registerToolWidgets(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "widget-eval-surface-client", version: "1.0.0" });
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const servedUris = new Set((await client.listResources()).resources.map(({ uri }) => uri));
    const cases = toolSelection as Array<{
      id: string;
      expectedTool: string;
      expectedWidget: string | null;
    }>;
    expect(cases).toHaveLength(30);
    for (const item of cases) {
      if (item.expectedTool in toolUiConfigs) {
        expect(item.expectedWidget, item.id).toBe(toolUiUri(item.expectedTool as ToolUiName));
      }
      if (item.expectedWidget !== null) {
        expect(servedUris.has(item.expectedWidget), `${item.id} expects ${item.expectedWidget}`).toBe(true);
      }
    }
  } finally {
    await client.close().catch(() => {});
    await server.close().catch(() => {});
  }
});
