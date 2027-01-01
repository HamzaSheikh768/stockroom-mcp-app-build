import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { widgetHtml } from "./widgets/generated";

// Why: A task outlives the call that started it, so the widget needs its own stable resource URI.
// Kyun: Task us call se zyada chalda hai jis ne shuru kiya, is liye widget ko apna stable URI chahiye.
// Does: Names the TaskStatus widget that generate_sales_report links in its UI metadata.
// Kya karta hai: TaskStatus widget ka naam deta hai jo generate_sales_report apni UI metadata mein link karta hai.
// If removed: The task tool advertises a widget the client cannot load.
// Agar hata dein: Task tool aisay widget ka ishara dega jo client load nahi kar sakega.
export const TASK_STATUS_WIDGET_URI = "ui://stockroom/task-status-v2.html";

const csp = {
  connectDomains: [] as string[],
  resourceDomains: [] as string[],
  frameDomains: [] as string[],
  baseUriDomains: [] as string[],
};

const resourceMeta = { ui: { csp, prefersBorder: true } };

export function registerTaskWidgets(server: McpServer): void {
  registerAppResource(server, "task-status-widget", TASK_STATUS_WIDGET_URI, {
    description: "Report card for watching a Workflow-backed report through its durable steps and browsing published results. For a quick saved-report status in a composed card, choose show_sales_dashboard view reports.",
    _meta: resourceMeta,
  }, async () => ({
    contents: [{
      uri: TASK_STATUS_WIDGET_URI,
      mimeType: RESOURCE_MIME_TYPE,
      text: widgetHtml["task-status"],
      _meta: resourceMeta,
    }],
  }));
}
