import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { widgetHtml } from "./widgets/generated";

export const ORDERS_WIDGET_URI = "ui://stockroom/orders-table.html";
export const SALES_WIDGET_URI = "ui://stockroom/sales-chart.html";
export const ORDER_FORM_WIDGET_URI = "ui://stockroom/order-form-v2.html";

const csp = {
  connectDomains: [] as string[],
  resourceDomains: [] as string[],
  frameDomains: [] as string[],
  baseUriDomains: [] as string[],
};

export function registerOrderWidgets(server: McpServer) {
  // These resources are self-contained HTML. No external domains.
  const commonMeta = {
    ui: {
      csp,
      prefersBorder: true,
    },
  };

  registerAppResource(server, "orders-table-widget", ORDERS_WIDGET_URI, {
    description: "Table card for exact individual orders with filters and pagination. Use list_orders for a standalone drilldown; use show_sales_dashboard view orders when the user asks for a composed dashboard.",
  }, async () => ({
    contents: [{
      uri: ORDERS_WIDGET_URI,
      mimeType: RESOURCE_MIME_TYPE,
      text: widgetHtml["orders-table"],
      _meta: commonMeta,
    }],
  }));

  registerAppResource(server, "sales-chart-widget", SALES_WIDGET_URI, {
    description: "Chart and exact table for one sales grouping by month, product, or customer. Use get_sales_summary for a focused breakdown; use show_sales_dashboard for multiple sections or other views.",
  }, async () => ({
    contents: [{
      uri: SALES_WIDGET_URI,
      mimeType: RESOURCE_MIME_TYPE,
      text: widgetHtml["sales-chart"],
      _meta: commonMeta,
    }],
  }));

  registerAppResource(server, "order-form-widget", ORDER_FORM_WIDGET_URI, {
    description: "Interactive form for an explicitly requested order edit or creation. For viewing a draft, choose show_sales_dashboard view draft instead. Opening this form does not create an order; creation requires the existing review and confirmation flow.",
  }, async () => ({
    contents: [{
      uri: ORDER_FORM_WIDGET_URI,
      mimeType: RESOURCE_MIME_TYPE,
      text: widgetHtml["order-form"],
      _meta: commonMeta,
    }],
  }));
}

export function widgetToolMeta(resourceUri: string) {
  return {
    ui: {
      resourceUri,
      visibility: ["model", "app"] as ("model" | "app")[],
    },
  };
}
