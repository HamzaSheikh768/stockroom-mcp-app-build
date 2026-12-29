import type { ToolResult } from "./use-mcp-app";

export type ReportRequest = {
  tool: "generate_sales_report" | "start_sales_report";
  year: number;
  idempotencyKey: string;
};

export type ReportProposal = {
  status?: string;
  confirmationToken?: string;
  reviewedReport?: ReportRequest;
};

// A Tasks handle cannot be returned to a host that did not advertise Tasks.
// In that case the widget offers the ordinary, pollable report tool for review.
export function needsPollingFallback(result: ToolResult, tool: ReportRequest["tool"]): boolean {
  if (tool !== "generate_sales_report" || !result.isError) return false;
  const structured = result.structuredContent as { code?: unknown } | undefined;
  if (structured?.code === "tasks_extension_unsupported") return true;
  return result.content?.some((item) => item.type === "text" &&
    item.text?.startsWith("This client does not declare the MCP Tasks extension.")) ?? false;
}

export function pollingProposal(result: ToolResult, original: ReportRequest): ReportProposal | null {
  if (result.isError) return null;
  const proposal = result.structuredContent as ReportProposal | undefined;
  if (proposal?.status !== "confirmation_required" || !proposal.confirmationToken ||
    proposal.reviewedReport?.tool !== "start_sales_report" ||
    proposal.reviewedReport.year !== original.year ||
    proposal.reviewedReport.idempotencyKey !== original.idempotencyKey) return null;
  return proposal;
}
