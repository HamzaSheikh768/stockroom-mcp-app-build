import { describe, expect, it } from "vitest";
import {
  assertDistinctDeployEnvironments,
  resolveDeploymentEnvironment,
  type EnvironmentVariables,
} from "../src/deployment-environment";

const stagingVariables: EnvironmentVariables = {
  STEP18_CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  STEP18_WORKER_URL: "https://learn-mcp-step-18.example.workers.dev/",
  STEP18_AUTH_D1_ID: "11111111-1111-4111-8111-111111111111",
  STEP18_SETTINGS_KV_ID: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  STEP18_HYPERDRIVE_ID: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
};

const productionVariables: EnvironmentVariables = {
  ...stagingVariables,
  STEP18_PRODUCTION_WORKER_URL: "https://learn-mcp-step-18-production.example.workers.dev/",
  STEP18_PRODUCTION_AUTH_D1_ID: "22222222-2222-4222-8222-222222222222",
  STEP18_PRODUCTION_SETTINGS_KV_ID: "cccccccccccccccccccccccccccccccc",
  STEP18_PRODUCTION_HYPERDRIVE_ID: "dddddddddddddddddddddddddddddddd",
};

describe("deployment environment descriptor", () => {
  it("keeps local development on simulated local resources", () => {
    const development = resolveDeploymentEnvironment("development", {});
    expect(development.workerName).toBe("learn-mcp-step-18-dev");
    expect(development.origin).toBe("http://localhost:5173");
    expect(development.customDomains).toEqual([]);
    expect(development.databaseMode).toBe("development");
    expect(resolveDeploymentEnvironment("test", {}).workerName).toBe("learn-mcp-step-18-test");
  });

  it("resolves staging and production with distinct Worker, data and queue names", () => {
    const staging = resolveDeploymentEnvironment("staging", stagingVariables);
    const production = resolveDeploymentEnvironment("production", productionVariables);
    expect(staging.workerName).toBe("learn-mcp-step-18");
    expect(staging.origin).toBe("https://learn-mcp-step-18.example.workers.dev/");
    expect(staging.customDomains).toEqual([]);
    expect(production.workerName).toBe("learn-mcp-step-18-production");
    expect(production.origin).toBe("https://learn-mcp-step-18-production.example.workers.dev/");
    expect(production.customDomains).toEqual([]);
    expect(production.authDatabase.name).toBe("learn-mcp-step-18-production-auth");
    expect(production.hyperdrive.name).toBe("learn-mcp-step-18-production");
    expect(production.queues.orderImports).toBe("learn-mcp-step-18-production-order-imports");
    expect(production.queues.eventWebhookRetryDlq).toBe("learn-mcp-step-18-production-event-webhook-retry-dlq");
    expect(production.workflow.name).toBe("learn-mcp-step-18-production-sales-report");
    expect(() => assertDistinctDeployEnvironments(staging, production)).not.toThrow();
  });

  it("fails closed when an environment setting is missing or malformed", () => {
    expect(() => resolveDeploymentEnvironment("unknown", {})).toThrow("Unknown Cloudflare mode");
    const { STEP18_PRODUCTION_WORKER_URL: _workerUrl, ...withoutWorkerUrl } = productionVariables;
    expect(() => resolveDeploymentEnvironment("production", withoutWorkerUrl)).toThrow("STEP18_PRODUCTION_WORKER_URL");
    expect(() => resolveDeploymentEnvironment("production", { ...productionVariables, STEP18_PRODUCTION_WORKER_URL: "https://mcp.stockroom.example/" }))
      .toThrow("STEP18_PRODUCTION_WORKER_URL");
    expect(() => resolveDeploymentEnvironment("production", { ...productionVariables, STEP18_PRODUCTION_WORKER_URL: "https://learn-mcp-step-18.other.workers.dev/" }))
      .toThrow("STEP18_PRODUCTION_WORKER_URL");
    expect(() => resolveDeploymentEnvironment("production", { ...productionVariables, STEP18_PRODUCTION_AUTH_D1_ID: "not-a-uuid" }))
      .toThrow("STEP18_PRODUCTION_AUTH_D1_ID");
    expect(() => resolveDeploymentEnvironment("production", { ...productionVariables, STEP18_PRODUCTION_HYPERDRIVE_ID: "short" }))
      .toThrow("STEP18_PRODUCTION_HYPERDRIVE_ID");
    expect(() => resolveDeploymentEnvironment("staging", { ...stagingVariables, STEP18_WORKER_URL: "http://learn-mcp-step-18.example.workers.dev/" }))
      .toThrow("HTTPS origin");
    expect(() => resolveDeploymentEnvironment("staging", { ...stagingVariables, STEP18_STAGING_HOSTNAME: "staging.stockroom.example" }))
      .toThrow("must match");
  });

  it("rejects production reusing staging resources", () => {
    expect(() => resolveDeploymentEnvironment("production", {
      ...productionVariables,
      STEP18_PRODUCTION_AUTH_D1_ID: stagingVariables.STEP18_AUTH_D1_ID,
    })).toThrow("must not reuse STEP18_AUTH_D1_ID");
    expect(() => resolveDeploymentEnvironment("production", {
      ...productionVariables,
      STEP18_PRODUCTION_SETTINGS_KV_ID: stagingVariables.STEP18_SETTINGS_KV_ID,
    })).toThrow("must not reuse STEP18_SETTINGS_KV_ID");
    expect(() => resolveDeploymentEnvironment("production", {
      ...productionVariables,
      STEP18_PRODUCTION_HYPERDRIVE_ID: stagingVariables.STEP18_HYPERDRIVE_ID,
    })).toThrow("must not reuse a staging Hyperdrive ID");
  });

  it("rejects shared descriptors even when modes differ", () => {
    const staging = resolveDeploymentEnvironment("staging", stagingVariables);
    const production = resolveDeploymentEnvironment("production", productionVariables);
    expect(() => assertDistinctDeployEnvironments(staging, {
      ...production,
      authDatabase: staging.authDatabase,
    })).toThrow("D1 database IDs must differ");
    expect(() => assertDistinctDeployEnvironments(staging, {
      ...production,
      queues: staging.queues,
    })).toThrow("queue names must differ");
    expect(() => assertDistinctDeployEnvironments(staging, {
      ...production,
      workflow: staging.workflow,
    })).toThrow("Workflow names must differ");
  });
});
