/// <reference lib="dom" />
import type { ReactNode } from "react";
import "./theme.css";

type BaseProps<T> = { title: string; description?: string; data: T };

function Card({ title, description, children, className = "" }: { title: string; description?: string; children: ReactNode; className?: string }) {
  return <section className={`ui-card ${className}`}><header className="ui-card-head"><h2>{title}</h2>{description && <p>{description}</p>}</header>{children}</section>;
}

export function KpiCard({ title, description, data }: BaseProps<{ value: string; detail?: string }>) {
  return <Card title={title} description={description} className="ui-kpi"><strong>{data.value}</strong>{data.detail && <small>{data.detail}</small>}</Card>;
}

export type TableData = { columns: readonly string[]; rows: readonly (readonly ReactNode[])[]; totalMatching?: number; nextOffset?: number | null };
export function TableCard({ title, description, data, action }: BaseProps<TableData> & { action?: ReactNode }) {
  return <Card title={title} description={description}><div className="ui-table-wrap"><table><caption className="ui-sr-only">{title}</caption><thead><tr>{data.columns.map((column, index) => <th scope="col" key={`${column}-${index}`}>{column}</th>)}</tr></thead><tbody>{data.rows.length ? data.rows.map((row, index) => <tr key={index}>{data.columns.map((_, columnIndex) => <td key={columnIndex}>{row[columnIndex] ?? ""}</td>)}</tr>) : <tr><td colSpan={data.columns.length} className="ui-muted">No rows to display.</td></tr>}</tbody></table></div>{data.totalMatching !== undefined && <p className="ui-meta">{data.totalMatching} matching</p>}{action}</Card>;
}

export type ChartPoint = { label: string; value: string; series?: string };
export function ChartCard({ title, description, data }: BaseProps<{ unit: string; points: readonly ChartPoint[] }>) {
  const max = Math.max(1, ...data.points.map((point) => Math.max(0, Number(point.value) || 0)));
  return <Card title={title} description={description}><p className="ui-meta">{data.unit}</p><div className="ui-bars" role="img" aria-label={`${title}: ${data.points.map((point) => `${point.label} ${point.value} ${data.unit}${point.series ? ` ${point.series}` : ""}`).join(", ") || "No data"}`}>
    {data.points.length ? data.points.map((point, index) => <div className="ui-bar-row" key={`${point.label}-${point.series ?? ""}-${index}`}><span>{point.label}{point.series ? ` · ${point.series}` : ""}</span><div className="ui-track"><div className={`ui-fill${point.series === "Forecast" ? " is-projected" : ""}`} style={{ width: `${Math.max(0, Math.min(100, (Number(point.value) || 0) / max * 100))}%` }} /></div><b>{point.value}</b></div>) : <p className="ui-muted">No data in this range.</p>}
  </div></Card>;
}

type FormData = { customerId: string; items: readonly { productId: string; quantity: number }[] } | { content: ReactNode };
export function FormCard({ title, description, data }: BaseProps<FormData>) {
  if ("content" in data) return <Card title={title} description={description} className="ui-form">{data.content}</Card>;
  return <Card title={title} description={description} className="ui-form"><dl className="ui-details"><dt>Customer</dt><dd>{data.customerId}</dd><dt>Items</dt><dd>{data.items.length}</dd></dl><TableCard title="Draft items" data={{ columns: ["Product", "Quantity"], rows: data.items.map((item) => [item.productId, String(item.quantity)]) }} /><p className="ui-meta">Read only. Ask to edit before using the order form.</p></Card>;
}

export function ReportCard({ title, description, data }: BaseProps<{ year: number; status: string; stage: string; revenueUsd: string | null; runId?: string }>) {
  return <Card title={title} description={description}><span className="ui-status">{data.status}</span><dl className="ui-details"><dt>Year</dt><dd>{data.year}</dd><dt>Current stage</dt><dd>{data.stage}</dd><dt>Saved revenue</dt><dd>{data.revenueUsd ? `${data.revenueUsd} USD` : "Not yet available"}</dd></dl></Card>;
}

export function ProgressCard({ title, description, data }: BaseProps<{ total: number; done: number; failed: number; pending: number }>) {
  const processed = data.done + data.failed;
  return <Card title={title} description={description}><strong>{data.total ? Math.min(100, Math.round(processed / data.total * 100)) : 0}% processed</strong><progress value={processed} max={Math.max(1, data.total)} /><p className="ui-meta">{data.done} done · {data.failed} failed · {data.pending} pending</p></Card>;
}

export function NoteCard({ title, description, data }: BaseProps<{ text: string; source?: string }>) {
  return <Card title={title} description={description} className="ui-note"><p>{data.text}</p>{data.source && <small>Source: {data.source}</small>}</Card>;
}
