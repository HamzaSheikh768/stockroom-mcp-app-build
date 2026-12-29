import { describe, expect, it } from "vitest";
import { resolveDeploymentEnvironment, type EnvironmentVariables } from "../src/deployment-environment";

const liveVariables: EnvironmentVariables = {
  STEP19_WORKER_URL: "https://learn-mcp-step-19.example.workers.dev/",
  STEP19_AUTH_D1_ID: "11111111-1111-4111-8111-111111111111",
  STEP19_SETTINGS_KV_ID: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  STEP19_HYPERDRIVE_ID: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
};

describe("deployment environment descriptor", () => {
  it("keeps local development and tests on simulated resources", () => {
    const development = resolveDeploymentEnvironment("development", {});
    expect(development.workerName).toBe("learn-mcp-step-19-dev");
    expect(development.origin).toBe("http://localhost:5173");
    expect(development.databaseMode).toBe("development");
    expect(resolveDeploymentEnvironment("test", {}).workerName).toBe("learn-mcp-step-19-test");
  });

  it("uses the one live Worker and step-19 resource names when mode is omitted", () => {
    const live = resolveDeploymentEnvironment("", liveVariables);
    expect(live).toEqual(resolveDeploymentEnvironment("production", liveVariables));
    expect(live.workerName).toBe("learn-mcp-step-19");
    expect(live.origin).toBe("https://learn-mcp-step-19.example.workers.dev/");
    expect(live.authDatabase.name).toBe("learn-mcp-step-19-auth");
    expect(live.settingsKv.name).toBe("learn-mcp-step-19-settings");
    expect(live.queues.orderImportsDlq).toBe("learn-mcp-step-19-order-imports-dlq");
    expect(live.queues.eventWebhookRetryDlq).toBe("learn-mcp-step-19-event-webhook-retry-dlq");
    expect(live.workflow.name).toBe("learn-mcp-step-19-sales-report");
  });

  it("fails closed on missing or malformed live resource IDs and URL", () => {
    expect(() => resolveDeploymentEnvironment("staging", liveVariables)).toThrow("Unknown Cloudflare mode");
    const { STEP19_WORKER_URL: _url, ...withoutUrl } = liveVariables;
    expect(() => resolveDeploymentEnvironment("", withoutUrl)).toThrow("STEP19_WORKER_URL");
    expect(() => resolveDeploymentEnvironment("", { ...liveVariables, STEP19_WORKER_URL: "https://mcp.stockroom.example/" })).toThrow("STEP19_WORKER_URL");
    expect(() => resolveDeploymentEnvironment("", { ...liveVariables, STEP19_WORKER_URL: "https://learn-mcp-step-19-production.example.workers.dev/" })).toThrow("STEP19_WORKER_URL");
    expect(() => resolveDeploymentEnvironment("", { ...liveVariables, STEP19_AUTH_D1_ID: "bad" })).toThrow("STEP19_AUTH_D1_ID");
    expect(() => resolveDeploymentEnvironment("", { ...liveVariables, STEP19_HYPERDRIVE_ID: "bad" })).toThrow("STEP19_HYPERDRIVE_ID");
    expect(() => resolveDeploymentEnvironment("", { ...liveVariables, STEP19_ENTERPRISE_HYPERDRIVE_ID: liveVariables.STEP19_HYPERDRIVE_ID })).toThrow("must differ");
  });
});