/// <reference lib="dom" />
import { useEffect, useRef, useState } from "react";
import { App } from "@modelcontextprotocol/ext-apps";

export type ToolResult = { content?: Array<{ type: string; text?: string }>; structuredContent?: unknown; isError?: boolean; _meta?: Record<string, unknown> };

export function useMcpApp(name: string) {
  const appRef = useRef<App | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toolResult, setToolResult] = useState<ToolResult | null>(null);
  const [toolInput, setToolInput] = useState<Record<string, unknown> | null>(null);
  const [hostContext, setHostContext] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    const app = new App({ name, version: "0.1.0" });
    appRef.current = app;
    app.ontoolresult = (result) => { setToolResult(result as ToolResult); };
    app.ontoolinput = ({ arguments: args }) => { setToolInput(args ?? null); };
    app.onhostcontextchanged = (ctx) => { setHostContext((prev) => ({ ...(prev ?? {}), ...(ctx as Record<string, unknown>) })); };
    app.onerror = () => { console.error("mcp_widget_host_error"); setError("The widget host reported an error."); };
    app.connect().then(() => {
      setConnected(true);
      try { setHostContext((app.getHostContext?.() as Record<string, unknown>) ?? null); } catch { /* ignore */ }
    }).catch(() => {
      console.error("mcp_widget_connection_error");
      setError("The widget could not connect to the host.");
    });
    return () => { try { app.close?.(); } catch { /* ignore */ } };
  }, [name]);

  async function callTool<T = unknown>(toolName: string, args: Record<string, unknown>): Promise<T> {
    const app = appRef.current;
    if (!app) throw new Error("The widget is not connected to the host.");
    const result = await app.callServerTool({ name: toolName, arguments: args }) as ToolResult & T;
    if (result && (result as ToolResult).isError) {
      throw new Error("The tool call failed. Review the server result for details.");
    }
    return result as T;
  }

  async function openExternal(url: string): Promise<void> {
    const app = appRef.current;
    if (!app || !url.startsWith("https://")) throw new Error("External link is unavailable.");
    await app.openLink({ url });
  }

  function applyHostTheme(ctx: Record<string, unknown> | null) {
    if (!ctx) return;
    const root = document.documentElement;
    const styles = (ctx.styles && typeof ctx.styles === "object") ? (ctx.styles as Record<string, unknown>) : undefined;
    const vars = (styles?.variables ?? ctx.variables) as Record<string, string> | undefined;
    if (vars && typeof vars === "object") {
      for (const [k, v] of Object.entries(vars)) {
        if (typeof v === "string" && k.startsWith("--")) root.style.setProperty(k, v);
      }
    }
    const safe = (ctx.safeAreaInsets ?? ctx.safeArea) as Record<string, number> | undefined;
    if (safe && typeof safe === "object") {
      for (const [k, v] of Object.entries(safe)) {
        if (typeof v === "number") root.style.setProperty(`--safe-area-inset-${k}`, `${v}px`);
      }
    }
    if (typeof ctx.theme === "string") root.dataset.theme = ctx.theme;
  }

  useEffect(() => { applyHostTheme(hostContext); }, [hostContext]);

  return { app: appRef.current, connected, error, toolResult, toolInput, hostContext, callTool, openExternal };
}

export function formatUtc(iso: string | undefined | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }) + " UTC";
}

export function formatUsd(value: string | number | undefined | null): string {
  if (value === undefined || value === null || value === "") return "";
  const n = typeof value === "number" ? value : Number(String(value));
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}
