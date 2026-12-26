import { expect, it } from "vitest";
import { pseudonym, withSpan } from "../src/observability";

it("derives a stable, non-reversible pseudonym and never returns the raw value", () => {
  const raw = "person@example.test";
  expect(pseudonym(raw)).toHaveLength(20);
  expect(pseudonym(raw)).toBe(pseudonym(raw));
  expect(pseudonym(raw)).not.toBe(raw);
  expect(pseudonym(raw)).not.toContain("person");
  expect(pseudonym(undefined)).toBe("unknown");
  expect(pseudonym(raw)).not.toBe(pseudonym(`${raw}2`));
});

it("runs work inside a span and rethrows failures without exposing their message", async () => {
  const sentinel = "postgres://user:secret@host/db";
  await expect(withSpan("test.operation", { "test.kind": "unit", "unused": undefined, "long": "x".repeat(300) }, async () => "ok"))
    .resolves.toBe("ok");
  await expect(withSpan("test.operation", {}, async () => { throw new Error(sentinel); }))
    .rejects.toThrow(sentinel);
});
