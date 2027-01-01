import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { widgetToolMeta } from "./order-widgets";
import { toolUiConfigs, toolUiUri, type ToolUiName } from "./tool-ui-config";
import { widgetHtml } from "./widgets/generated";

const csp = { connectDomains: [] as string[], resourceDomains: [] as string[], frameDomains: [] as string[], baseUriDomains: [] as string[] };
const resourceMeta = { ui: { csp, prefersBorder: true } };

// Why: Standard tool registration alone does not normalize both MCP Apps UI metadata keys.
// Kyun: Sirf standard tool registration dono MCP Apps UI metadata keys ko normalize nahi karti.
// Does: Preserves each tool's schemas and callback while linking its matching widget resource.
// Kya karta hai: Har tool ka schema aur callback wahi rakhta hai aur us ka sahi widget resource jorta hai.
// If removed: The UI-linked tools continue returning data but their app views no longer open reliably.
// Agar hata dein: 18 tool-panel tools data dete rahenge magar unki app views bharosay se nahi khulengi.
export function attachToolUi(server: McpServer): void {
  const original = server.registerTool.bind(server) as unknown as (name: string, config: Record<string, unknown>, callback: never) => unknown;
  server.registerTool = ((name: string, config: Record<string, unknown>, callback: never) => {
    if (!(name in toolUiConfigs)) return original(name, config, callback);
    const uri = toolUiUri(name as ToolUiName);
    // Why: Tool metadata is typed as unknown, so it must be checked before spreading.
    // Does: Keeps existing object metadata while adding the widget link.
    // If removed: TypeScript rejects the spread and typecheck fails.
    // Kyun: Tool metadata ki type unknown hai, is liye spread se pehle check zaroori hai.
    // Kya karta hai: Purana object metadata rakhta hai aur widget link jorta hai.
    // Agar hata dein: TypeScript spread ko reject karega aur typecheck fail hoga.
    return original(name, { ...config, _meta: { ...(config._meta && typeof config._meta === "object" ? config._meta : {}), ...widgetToolMeta(uri) } }, callback);
  }) as typeof server.registerTool;
}

// Why: Every UI-linked tool needs a readable resource with its own stable URI.
// Kyun: Har UI-linked tool ko apne stable URI par parhne wala resource chahiye.
// Does: Serves one shared, self-contained React bundle with a fixed tool-name meta tag for each of the 18 tool-panel tools.
// Kya karta hai: 18 tool-panel tools ke liye aik shared, self-contained React bundle tool-name meta tag ke sath serve karta hai.
// If removed: Clients can see UI metadata but cannot load the HTML that displays results.
// Agar hata dein: Clients UI metadata dekh lenge magar results dikhane wala HTML load nahi kar sakenge.
export function registerToolWidgets(server: McpServer, listing = false): void {
  for (const name of Object.keys(toolUiConfigs) as ToolUiName[]) {
    if (listing ? name === "get_my_plan" : name === "get_my_usage") continue;
    const uri = toolUiUri(name);
    registerAppResource(server, `${name}-widget`, uri, {
      description: `${toolUiConfigs[name].title} view for the selected company's ${name} result.`,
      _meta: resourceMeta,
    }, async () => ({
      // Why: Keeping 18 copies of the large HTML bundle in memory can strain parallel test Workers.
      // Does: Builds the selected tool's HTML only when a client reads its resource.
      // If removed: Every Worker stores all 18 full HTML copies at startup again.
      // Kyun: Bari HTML bundle ki 18 copies memory mein rakhna parallel test Workers par bojh dalta hai.
      // Kya karta hai: Sirf resource read hone par us tool ka HTML banata hai.
      // Agar hata dein: Har Worker startup par phir 18 HTML copies memory mein rakhega.
      contents: [{ uri, mimeType: RESOURCE_MIME_TYPE,
        text: name === "get_my_usage" ? widgetHtml["usage-panel"]
          : widgetHtml[listing ? "tool-panel-listing" : "tool-panel"].replace("</head>", `<meta name="stockroom-tool" content="${name}"/></head>`),
        _meta: resourceMeta }],
    }));
  }
}
