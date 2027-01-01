import { describe, expect, it } from "vitest";
import { resolveDeploymentEnvironment, type EnvironmentVariables } from "../src/deployment-environment";

const liveVariables: EnvironmentVariables = {
  STEP20_WORKER_URL: "https://learn-mcp-step-20.example.workers.dev/",
  STEP20_AUTH_D1_ID: "11111111-1111-4111-8111-111111111111",
  STEP20_SETTINGS_KV_ID: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  STEP20_HYPERDRIVE_ID: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
};

describe("deployment environment descriptor", () => {
  it("keeps local development and tests on simulated resources", () => {
    const development = resolveDeploymentEnvironment("development", {});
    expect(development.workerName).toBe("learn-mcp-step-20-dev");
    expect(development.origin).toBe("http://localhost:5173");
    expect(development.databaseMode).toBe("development");
    expect(resolveDeploymentEnvironment("test", {}).workerName).toBe("learn-mcp-step-20-test");
  });

  it("uses the one live Worker and step-20 resource names when mode is omitted", () => {
    const live = resolveDeploymentEnvironment("", liveVariables);
    expect(live).toEqual(resolveDeploymentEnvironment("production", liveVariables));
    expect(live.workerName).toBe("learn-mcp-step-20");
    expect(live.origin).toBe("https://learn-mcp-step-20.example.workers.dev/");
    expect(live.authDatabase.name).toBe("learn-mcp-step-20-auth");
    expect(live.settingsKv.name).toBe("learn-mcp-step-20-settings");
    expect(live.queues.orderImportsDlq).toBe("learn-mcp-step-20-order-imports-dlq");
    expect(live.queues.eventWebhookRetryDlq).toBe("learn-mcp-step-20-event-webhook-retry-dlq");
    expect(live.workflow.name).toBe("learn-mcp-step-20-sales-report");
  });

  it("gives the public listing a separate Worker origin with shared Step 20 resources", () => {
    const variables = { ...liveVariables,
      STEP20_LISTING_WORKER_URL: "https://learn-mcp-step-20-staging.example.workers.dev/" };
    const listing = resolveDeploymentEnvironment("chatgpt-listing", variables);
    const primary = resolveDeploymentEnvironment("production", variables);
    expect(listing.workerName).toBe("learn-mcp-step-20-staging");
    expect(listing.origin).toBe(variables.STEP20_LISTING_WORKER_URL);
    expect(listing.authDatabase).toEqual(primary.authDatabase);
    expect(listing.settingsKv).toEqual(primary.settingsKv);
    expect(listing.hyperdrive).toEqual(primary.hyperdrive);
    expect(() => resolveDeploymentEnvironment("chatgpt-listing", liveVariables)).toThrow("STEP20_LISTING_WORKER_URL");
  });

  it("fails closed on missing or malformed live resource IDs and URL", () => {
    expect(() => resolveDeploymentEnvironment("staging", liveVariables)).toThrow("Unknown Cloudflare mode");
    const { STEP20_WORKER_URL: _url, ...withoutUrl } = liveVariables;
    expect(() => resolveDeploymentEnvironment("", withoutUrl)).toThrow("STEP20_WORKER_URL");
    expect(() => resolveDeploymentEnvironment("", { ...liveVariables, STEP20_WORKER_URL: "https://mcp.stockroom.example/" })).toThrow("STEP20_WORKER_URL");
    expect(() => resolveDeploymentEnvironment("", { ...liveVariables, STEP20_WORKER_URL: "https://learn-mcp-step-20-production.example.workers.dev/" })).toThrow("STEP20_WORKER_URL");
    expect(() => resolveDeploymentEnvironment("", { ...liveVariables, STEP20_AUTH_D1_ID: "bad" })).toThrow("STEP20_AUTH_D1_ID");
    expect(() => resolveDeploymentEnvironment("", { ...liveVariables, STEP20_HYPERDRIVE_ID: "bad" })).toThrow("STEP20_HYPERDRIVE_ID");
    expect(() => resolveDeploymentEnvironment("", { ...liveVariables, STEP20_ENTERPRISE_HYPERDRIVE_ID: liveVariables.STEP20_HYPERDRIVE_ID })).toThrow("must differ");
  });
});
