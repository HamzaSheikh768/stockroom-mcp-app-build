import { Fragment } from "react";

/** Render company-provided values as React text nodes, never parsed HTML. */
export function SafeText({ value }: { value: unknown }) {
  return <Fragment>{value === null || value === undefined ? "" : String(value)}</Fragment>;
}
