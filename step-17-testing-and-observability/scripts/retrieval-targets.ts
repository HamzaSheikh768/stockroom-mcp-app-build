import { z } from "zod";
import { DbCommandError, ensureDevTarget, requireDirectUrl, databaseTarget } from "./database.ts";
import { EmbeddingError, workersAiEmbedder, modelId } from "../src/embeddings.ts";
import { evidenceModel, workersAiPolicyEvidence } from "../src/policy-evidence.ts";

const workersAiEnvelope = z.object({ success: z.literal(true), result: z.unknown() });

const orgSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).refine((value) => value !== "stockroom-demo");
const targets = {
  shared: ["STEP17_SHARED_ORG_ID", "DATABASE_URL_DIRECT", "DEV_DATABASE_TARGET", "LOCAL_HYPERDRIVE_URL"],
  enterprise: ["STEP17_ENTERPRISE_ORG_ID", "ENTERPRISE_DATABASE_URL_DIRECT", "DEV_ENTERPRISE_DATABASE_TARGET", "LOCAL_ENTERPRISE_HYPERDRIVE_URL"],
} as const;

export function requiredSetting(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new DbCommandError(`Set ${name} in the ignored Step 12 environment file.`);
  return value;
}

export function retrievalTargets(credentials: "owner" | "connector") {
  type Company = keyof typeof targets;
  const configuredDedicated = targets.enterprise.slice(1).some((name) => process.env[name]?.trim());
  const shared = connectionFor("shared");
  const dedicated = configuredDedicated ? connectionFor("enterprise") : shared;
  if (configuredDedicated && identity(shared) === identity(dedicated)) {
    throw new DbCommandError("The configured dedicated route must point to a different Step 12 database.");
  }
  const sharedOrg = orgSchema.parse(requiredSetting(targets.shared[0]));
  const secondOrg = orgSchema.parse(requiredSetting(targets.enterprise[0]));
  if (sharedOrg === secondOrg) throw new DbCommandError("The two policy fixtures require distinct Step 12 company IDs.");
  return [
    { company: "shared" as const, tier: "shared" as const, orgId: sharedOrg, connectionString: shared, onError: () => {} },
    { company: "enterprise" as const, tier: configuredDedicated ? "enterprise" as const : "shared" as const,
      orgId: secondOrg, connectionString: dedicated, onError: () => {} },
  ];

  function connectionFor(tier: Company) {
    const [, ownerName, guardName, connectorName] = targets[tier];
    const connectionString = requireDirectUrl(requiredSetting(credentials === "owner" ? ownerName : connectorName));
    ensureDevTarget(connectionString, requiredSetting(guardName), false);
    return connectionString;
  }

  function identity(connectionString: string) {
    const { hostname, port, database } = databaseTarget(connectionString);
    return `${hostname}:${port}/${database}`;
  }
}

export function terminalEmbedder() {
  const run = terminalAi();
  return workersAiEmbedder((text) => run(modelId, { text }));
}

export function terminalPolicyEvidence() {
  const run = terminalAi();
  return workersAiPolicyEvidence((request) => run(evidenceModel, request));
}

function terminalAi() {
  const account = z.string().regex(/^[a-f0-9]{32}$/i).parse(requiredSetting("STEP17_CLOUDFLARE_ACCOUNT_ID"));
  const token = requiredSetting("WORKERS_AI_API_TOKEN");
  return async (model: string, input: unknown) => {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new EmbeddingError(`Workers AI returned HTTP ${response.status}.`);
    const envelope = workersAiEnvelope.safeParse(await response.json());
    if (!envelope.success) throw new EmbeddingError("Workers AI did not return a successful response.");
    return envelope.data.result;
  };
}

