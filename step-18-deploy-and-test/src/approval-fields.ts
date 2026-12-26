import { z } from "zod";

/** Advertise the two-call fallback fields; the HTTP gate removes them before tool validation. */
export const approvalFields = {
  __approvalToken: z.string().min(1).max(4096).describe("Sealed token from this tool's confirmation_required response. Send only on the second call.").optional(),
  __approvalWord: z.string().min(1).max(32).describe("The exact confirmation word requested by this tool. Send only on the second call.").optional(),
};
