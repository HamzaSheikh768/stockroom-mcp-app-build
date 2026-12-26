import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { expect, it } from "vitest";
import { ORDER_FORM_WIDGET_URI, ORDERS_WIDGET_URI, registerOrderWidgets, SALES_WIDGET_URI } from "../src/order-widgets";
import { registerTaskWidgets, TASK_STATUS_WIDGET_URI } from "../src/task-widgets";
import { registerToolWidgets } from "../src/tool-widgets";
import { toolUiConfigs, toolUiUri, type ToolUiName } from "../src/tool-ui-config";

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
