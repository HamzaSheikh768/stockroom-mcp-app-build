import { build, context, type BuildOptions } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const outDir = path.join(root, "src/widgets");
const widgets = [
  { name: "orders-table", entry: "src/widgets/orders-table.tsx", title: "Orders table" },
  { name: "sales-chart", entry: "src/widgets/sales-chart.tsx", title: "Sales chart" },
  { name: "order-form", entry: "src/widgets/order-form.tsx", title: "Order form" },
  // Why: Step 20's task tools need one dedicated view that follows a Workflow-backed task to completion.
  // Kyun: Step 20 ke task tools ko aik dedicated view chahiye jo Workflow-backed task ko completion tak follow kare.
  // Does: Bundles the TaskStatus widget that shows progress, then the saved report.
  // Kya karta hai: TaskStatus widget bundle karta hai jo progress aur phir saved report dikhata hai.
  // If removed: generate_sales_report's resource URI points to HTML that is never generated.
  // Agar hata dein: generate_sales_report ka resource URI aisay HTML ko point karega jo kabhi generate nahi hota.
  { name: "task-status", entry: "src/widgets/task-status.tsx", title: "Sales report task" },
  // Why: The remaining 17 tool-panel tools should share the existing widgets' visual system without changing them.
  // Kyun: Baqi 17 tool-panel tools ko purane widgets badlay baghair unhi ka visual system use karna chahiye.
  // Does: Builds one reusable MCP App bundle for their individually named resources.
  // Kya karta hai: Un ke alag named resources ke liye aik reusable MCP App bundle banata hai.
  // If removed: Their resource URIs point to HTML that is never generated.
  // Agar hata dein: Un ke resource URIs aisay HTML ko point karenge jo kabhi generate nahi hota.
  { name: "tool-panel", entry: "src/widgets/tool-panel.tsx", title: "Stockroom tool result" },
  { name: "tool-panel-listing", entry: "src/widgets/tool-panel.tsx", title: "Stockroom tool result" },
  { name: "usage-panel", entry: "src/widgets/usage-panel.tsx", title: "Company usage" },
  { name: "sales-dashboard", entry: "src/widgets/sales-dashboard.tsx", title: "Stockroom sales dashboard" },
] as const;

const watch = process.argv.includes("--watch");
const MAX_BYTES = 1024 * 1024;

function htmlTemplate(title: string, css: string, js: string): string {
  // Self-contained: no external assets, no network calls. Inline CSS+JS only.
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<meta name="color-scheme" content="light dark"/>
<title>${title}</title>
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script type="module">${js}</script>
</body>
</html>`;
}

function assertSafeHtml(name: string, html: string) {
  const bytes = Buffer.byteLength(html, "utf8");
  console.log(`[widgets] ${name}: ${bytes} bytes`);
  if (bytes > MAX_BYTES) {
    throw new Error(`${name} widget HTML is ${bytes} bytes, over the ${MAX_BYTES} byte limit.`);
  }
  // Reject external assets/network calls. Allow inert strings like SVG xmlns.
  const forbidden = [
    /<script[^>]+src\s*=/i,
    /<link[^>]+href\s*=\s*["']https?:/i,
    /<img[^>]+src\s*=\s*["']https?:/i,
    /<iframe\b/i,
    /\bfetch\s*\(/,
    /\bnew\s+XMLHttpRequest\b/,
    /\bnew\s+WebSocket\b/,
    /\bnew\s+EventSource\b/,
    /\bnavigator\.sendBeacon\b/,
    /\bimport\s*\(\s*["']https?:/i,
    /from\s+["']https?:/i,
  ];
  for (const pattern of forbidden) {
    if (pattern.test(html)) {
      throw new Error(`${name} widget HTML contains forbidden external/network pattern: ${pattern}`);
    }
  }
  // Ensure only inline script/style (no src/href to remote). data: for images would be ok but we don't need it.
  const externalAttr = /(?:src|href)\s*=\s*["'](?!data:|#|mailto:)[a-z]+:/i;
  if (externalAttr.test(html)) {
    throw new Error(`${name} widget HTML appears to reference an external asset.`);
  }
}

async function buildOne(widget: typeof widgets[number]) {
  const common: BuildOptions = {
    entryPoints: [path.join(root, widget.entry)],
    bundle: true,
    write: false,
    outdir: path.join(root, 'node_modules/.cache/widgets-build'),
    entryNames: widget.name,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    jsx: "automatic",
    minify: true,
    sourcemap: false,
    legalComments: "none",
    logLevel: "warning",
    define: { "process.env.NODE_ENV": '"production"', "__STOCKROOM_LISTING__": widget.name === "tool-panel-listing" ? "true" : "false" },
    loader: { ".css": "css" },
  };
  const result = await build(common);
  const out = result.outputFiles ?? [];
  const js = out.find((f) => f.path.endsWith(".js"))?.text ?? "";
  const css = out.find((f) => f.path.endsWith(".css"))?.text ?? "";
  const html = htmlTemplate(widget.title, css, js);
  assertSafeHtml(widget.name, html);
  return html;
}

async function generate() {
  await mkdir(outDir, { recursive: true });
  const entries: string[] = [];
  for (const widget of widgets) {
    const html = await buildOne(widget);
    entries.push(`  ${JSON.stringify(widget.name)}: ${JSON.stringify(html)}`);
  }
  const mod = `// Generated from src/widgets/* by scripts/build-widgets.ts. Do not hand-edit.

export const widgetHtml = {
${entries.join(",\n")}
} as const;

export type WidgetName = keyof typeof widgetHtml;
`;
  await writeFile(path.join(outDir, "generated.ts"), mod, "utf8");
  console.log(`[widgets] wrote ${path.join("src/widgets/generated.ts")}`);
}

async function watchMode() {
  // Simple watch: rebuild on change by polling context rebuild isn't ideal; use esbuild context per widget.
  await mkdir(outDir, { recursive: true });
  const contexts = await Promise.all(widgets.map(async (widget) => {
    const common: BuildOptions = {
      entryPoints: [path.join(root, widget.entry)],
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
      target: ["es2022"],
      jsx: "automatic",
      minify: false,
      sourcemap: "inline",
      legalComments: "none",
      logLevel: "warning",
      define: { "process.env.NODE_ENV": '"development"', "__STOCKROOM_LISTING__": widget.name === "tool-panel-listing" ? "true" : "false" },
      loader: { ".css": "css" },
      plugins: [{
        name: "emit-generated",
        setup(buildApi) {
          buildApi.onEnd(async (result) => {
            if (result.errors.length) return;
            try {
              await generate();
            } catch (err) {
              console.error("[widgets] generation failed:", err);
            }
          });
        },
      }],
    };
    return context(common);
  }));
  // Initial generate (produces minified prod html too? no - watch uses dev options; but generate() does full build)
  await generate();
  // For watch we just watch source dirs and regenerate on changes.
  const { watch: fsWatch } = await import("node:fs");
  let timer: NodeJS.Timeout | null = null;
  const trigger = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { generate().catch((e) => console.error(e)); }, 100);
  };
  for (const dir of ["src/widgets"]) {
    try {
      fsWatch(path.join(root, dir), { recursive: false }, (_ev, file) => {
        if (!file || file.endsWith("generated.ts")) return;
        trigger();
      });
    } catch { /* ignore */ }
  }
  console.log("[widgets] watching src/widgets for changes...");
  // keep alive
  await new Promise(() => {});
}

if (watch) {
  await watchMode();
} else {
  await generate();
}
