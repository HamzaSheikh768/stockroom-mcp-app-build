import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { getAuth } from "../../src/auth";
import { forTenant } from "../../src/postgres";
import { CONFIRM_KEY } from "../../src/tasks";
import { fetchWorker } from "../worker-fetch";
import { applySsoMigrations } from "../sso/apply-migrations";
import { addTestOAuthClient, testRedirectUri } from "./oauth-client-fixture";
import { useTestPlan } from "./billing-fixture";

const connectorUrl = inject("postgresConnectorUrl");
const ownerUrl = inject("postgresTestOwnerUrl");
const companyA = "test-company-a";
const companyB = "test-company-b";
const mcpResource = new URL("/mcp", env.BETTER_AUTH_URL).href;

type JsonObject = Record<string, unknown>;
type ClientCapabilities = { tasks?: boolean; elicitation?: boolean };

function readObject(value: unknown): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Expected an object response.");
  return value as JsonObject;
}

function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return (headers.getSetCookie?.() ?? [headers.get("set-cookie") ?? ""])
    .map((entry) => entry.split(";", 1)[0]).filter(Boolean).join("; ");
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/gu, "");
}

async function createUserInCompanies(
  auth: Awaited<ReturnType<typeof getAuth>>,
  origin: string,
  companyIds: string[],
  role: "member" | "admin" = "member",
): Promise<{ cookie: string; userId: string }> {
  const email = `task-boundary-${crypto.randomUUID()}@example.test`;
  const signup = await auth.handler(new Request(`${origin}/api/auth/sign-up/email`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Task boundary member", email, password: "Synthetic password 6789", callbackURL: origin }),
  }));
  expect(signup.status).toBe(200);
  const userId = String(readObject(readObject(await signup.json()).user).id);
  const now = new Date().toISOString();
  for (const organizationId of companyIds) {
    await env.AUTH_DB.prepare("INSERT OR IGNORE INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)")
      .bind(organizationId, organizationId, organizationId, now).run();
    await env.AUTH_DB.prepare("INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(crypto.randomUUID(), organizationId, userId, role, now).run();
  }
  return { cookie: cookieHeader(signup), userId };
}

async function issueCompanyToken(
  auth: Awaited<ReturnType<typeof getAuth>>,
  origin: string,
  cookie: string,
  organizationId: string,
  clientId: string,
): Promise<string> {
  const active = await auth.handler(new Request(`${origin}/api/auth/organization/set-active`, {
    method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ organizationId }),
  }));
  expect(active.status).toBe(200);

  const verifier = `task-boundary-${crypto.randomUUID()}-verifier-123456789012345678901`;
  const query = new URLSearchParams({
    response_type: "code", client_id: clientId, redirect_uri: testRedirectUri,
    scope: "openid profile email offline_access stockroom.read stockroom.write stockroom.admin", state: `task-boundary-${crypto.randomUUID()}`,
    code_challenge: await pkceChallenge(verifier), code_challenge_method: "S256", resource: mcpResource,
  });
  const authorize = await auth.handler(new Request(`${origin}/api/auth/oauth2/authorize?${query}`, { headers: { Cookie: cookie } }));
  expect(authorize.status).toBe(302);
  const selection = authorize.headers.get("location");
  if (!selection) throw new Error("OAuth authorization did not provide its continuation URL.");

  const continued = await auth.handler(new Request(`${origin}/api/auth/oauth2/continue`, {
    method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ postLogin: true, oauth_query: new URL(selection, origin).search.slice(1) }),
  }));
  expect(continued.status).toBe(200);
  const consent = await auth.handler(new Request(`${origin}/api/auth/oauth2/consent`, {
    method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ accept: true, oauth_query: new URL(String(readObject(await continued.json()).url), origin).search.slice(1) }),
  }));
  expect(consent.status).toBe(200);
  const code = new URL(String(readObject(await consent.json()).url), origin).searchParams.get("code");
  expect(code).toBeTruthy();

  const tokenResponse = await auth.handler(new Request(`${origin}/api/auth/oauth2/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", code: code ?? "", client_id: clientId,
      redirect_uri: testRedirectUri, code_verifier: verifier,
    }),
  }));
  expect(tokenResponse.status).toBe(200);
  const token = readObject(await tokenResponse.json()).access_token;
  expect(typeof token).toBe("string");
  return String(token);
}

function capabilities(options: ClientCapabilities): JsonObject {
  if (!options.tasks && !options.elicitation) return {};
  return {
    extensions: {
      ...(options.tasks ? { "io.modelcontextprotocol/tasks": {} } : {}),
      ...(options.elicitation ? { "io.modelcontextprotocol/elicitation": {} } : {}),
    },
  };
}

async function callMcp(
  token: string,
  method: string,
  params: JsonObject = {},
  options: { name?: string; capabilities?: ClientCapabilities } = {},
): Promise<JsonObject> {
  const headers = new Headers({
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": method,
    host: new URL(mcpResource).host,
  });
  if (options.name) headers.set("Mcp-Name", options.name);
  else if (typeof params.taskId === "string") headers.set("Mcp-Name", params.taskId);
  const response = await fetchWorker(new Request(mcpResource, {
    method: "POST", headers,
    body: JSON.stringify({
      jsonrpc: "2.0", id: crypto.randomUUID(), method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": capabilities(options.capabilities ?? { tasks: true }),
        },
      },
    }),
  }));
  expect(response.status, `MCP call ${method} returned HTTP ${response.status}: ${await response.clone().text()}`).toBe(200);
  return readObject(await response.json());
}

async function startReportTask(token: string, args: { year: number; idempotencyKey: string } = { year: new Date().getUTCFullYear(), idempotencyKey: crypto.randomUUID() }): Promise<string> {
  const first = await callMcp(token, "tools/call", {
    name: "generate_sales_report",
    arguments: args,
  }, { name: "generate_sales_report", capabilities: { tasks: true, elicitation: true } });
  const confirmation = readObject(readObject(first.result).structuredContent);
  expect(confirmation.status).toBe("confirmation_required");
  expect(typeof confirmation.confirmationToken).toBe("string");
  const reply = await callMcp(token, "tools/call", {
    name: "generate_sales_report",
    arguments: { ...args, __approvalToken: confirmation.confirmationToken, __approvalWord: "GENERATE" },
  }, { name: "generate_sales_report", capabilities: { tasks: true, elicitation: true } });
  expect(reply.error).toBeUndefined();
  const handle = readObject(reply.result);
  expect(handle.resultType).toBe("task");
  expect(typeof handle.taskId).toBe("string");
  return String(handle.taskId);
}

async function taskState(token: string, taskId: string): Promise<JsonObject> {
  const reply = await callMcp(token, "tasks/get", { taskId });
  expect(reply.error).toBeUndefined();
  return readObject(reply.result);
}

async function terminateQuietly(taskId: string): Promise<void> {
  try { await (await env.SALES_REPORT_WORKFLOW.get(taskId)).terminate(); } catch { /* Already finished or never started. */ }
}

async function deleteReportRows(orgId: string, runIds: string[]): Promise<void> {
  if (runIds.length === 0) return;
  // Why: The connector role deliberately has no report delete grant, so cleanup uses the disposable owner URL.
  // Does: Removes only the report rows this test created; task, total and input rows cascade.
  await forTenant({ orgId, connectionString: ownerUrl, onError: () => {} }, (client) =>
    client.query("DELETE FROM sales.reports WHERE org_id = $1 AND run_id = ANY($2::text[])", [orgId, runIds]));
}

async function reportStatus(orgId: string, runId: string): Promise<{ report: string | undefined; task: string | undefined }> {
  return forTenant({ orgId, connectionString: connectorUrl, onError: () => {} }, async (client) => {
    const report = await client.query<{ status: string }>(
      "SELECT status FROM sales.reports WHERE org_id = $1 AND run_id = $2", [orgId, runId]);
    const task = await client.query<{ status: string }>(
      "SELECT status FROM sales.report_tasks WHERE org_id = $1 AND run_id = $2", [orgId, runId]);
    return { report: report.rows[0]?.status, task: task.rows[0]?.status };
  });
}

async function deleteUser(userId: string): Promise<void> {
  await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?1").bind(userId).run();
  await env.AUTH_DB.prepare('DELETE FROM "user" WHERE id = ?1').bind(userId).run();
}

const restorePlans: Array<() => Promise<void>> = [];
beforeAll(async () => {
  await applySsoMigrations(env.AUTH_DB);
  for (const orgId of [companyA, companyB]) restorePlans.push(await useTestPlan(ownerUrl, orgId, "pro"));
}, 60_000);
afterAll(async () => {
  for (const restore of restorePlans.reverse()) await restore();
}, 60_000);

it("starts one pollable report after GENERATE when the client does not declare Tasks", async () => {
  const auth = await getAuth();
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const clientId = await addTestOAuthClient(env.AUTH_DB, "Taskless report fallback", mcpResource);
  const user = await createUserInCompanies(auth, origin, [companyA]);
  let runId: string | null = null;
  try {
    const token = await issueCompanyToken(auth, origin, user.cookie, companyA, clientId);
    const args = { year: new Date().getUTCFullYear(), idempotencyKey: `taskless-${crypto.randomUUID()}` };
    const options = { name: "generate_sales_report", capabilities: { tasks: false } };
    const first = await callMcp(token, "tools/call", { name: "generate_sales_report", arguments: args }, options);
    const proposal = readObject(readObject(first.result).structuredContent);
    expect(proposal.status).toBe("confirmation_required");
    expect(typeof proposal.confirmationToken).toBe("string");
    const confirmed = await callMcp(token, "tools/call", {
      name: "generate_sales_report",
      arguments: { ...args, __approvalToken: proposal.confirmationToken, __approvalWord: "GENERATE" },
    }, options);
    expect(confirmed.error).toBeUndefined();
    const result = readObject(confirmed.result);
    expect(result.isError).not.toBe(true);
    expect(result.resultType).not.toBe("task");
    const report = readObject(result.structuredContent);
    runId = String(report.runId);
    expect(runId).toMatch(/^[0-9a-f-]{36}$/i);
    const status = await callMcp(token, "tools/call", { name: "get_report_status", arguments: { runId } },
      { name: "get_report_status", capabilities: { tasks: false } });
    expect(readObject(readObject(status.result).structuredContent).runId).toBe(runId);
  } finally {
    if (runId) {
      await terminateQuietly(runId);
      await deleteReportRows(companyA, [runId]).catch(() => {});
    }
    await deleteUser(user.userId);
  }
}, 120_000);

it("refuses a task ID from another company for get, update and cancel without changing that company's task", async () => {
  const auth = await getAuth();
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const clientId = await addTestOAuthClient(env.AUTH_DB, "Task company isolation", mcpResource);
  const userA = await createUserInCompanies(auth, origin, [companyA]);
  const userB = await createUserInCompanies(auth, origin, [companyB]);
  let taskB: string | null = null;

  try {
    const tokenA = await issueCompanyToken(auth, origin, userA.cookie, companyA, clientId);
    const tokenB = await issueCompanyToken(auth, origin, userB.cookie, companyB, clientId);
    taskB = await startReportTask(tokenB);

    // Why: Company B must be able to read its own task, so refusal from A is not just a missing row.
    const ownTask = await taskState(tokenB, taskB);
    expect(ownTask.taskId).toBe(taskB);
    expect(ownTask.status).not.toBe("cancelled");

    const probes: Array<[string, JsonObject]> = [
      ["tasks/get", { taskId: taskB }],
      ["tasks/update", {
        taskId: taskB,
        inputResponses: { [CONFIRM_KEY]: { action: "accept", content: { confirmLargeReport: true } } },
      }],
      ["tasks/cancel", { taskId: taskB }],
    ];
    for (const [method, params] of probes) {
      const reply = await callMcp(tokenA, method, params);
      expect(reply.result, `${method} must not expose company B's task`).toBeUndefined();
      const error = readObject(reply.error);
      expect(error.code).toBe(-32602);
      expect(error.message).toBe("Task not found");
    }

    // Why: A refused cancel must not terminate the other company's Workflow or mark its task cancelled.
    const instanceStatus = (await (await env.SALES_REPORT_WORKFLOW.get(taskB)).status()).status;
    expect(instanceStatus).not.toBe("terminated");
    const state = await reportStatus(companyB, taskB);
    expect(state.report).not.toBe("cancelled");
    expect(state.task).not.toBe("cancelled");
    expect((await taskState(tokenB, taskB)).status).not.toBe("cancelled");
  } finally {
    if (taskB) {
      await terminateQuietly(taskB);
      await deleteReportRows(companyB, [taskB]).catch(() => {});
    }
    await deleteUser(userA.userId);
    await deleteUser(userB.userId);
  }
}, 120_000);

it("cancelling a task terminates its Workflow run and marks the report cancelled", async () => {
  const auth = await getAuth();
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const clientId = await addTestOAuthClient(env.AUTH_DB, "Task cancellation", mcpResource);
  const user = await createUserInCompanies(auth, origin, [companyA]);
  let taskId: string | null = null;

  try {
    const token = await issueCompanyToken(auth, origin, user.cookie, companyA, clientId);
    taskId = await startReportTask(token);

    const before = (await (await env.SALES_REPORT_WORKFLOW.get(taskId)).status()).status;
    expect(["terminated", "complete", "errored"]).not.toContain(before);

    const cancel = await callMcp(token, "tasks/cancel", { taskId });
    expect(cancel.error).toBeUndefined();
    expect(readObject(cancel.result).resultType).toBe("complete");

    // Why: Cancellation must stop the durable Workflow, not only hide the task from tasks/get.
    const after = (await (await env.SALES_REPORT_WORKFLOW.get(taskId)).status()).status;
    expect(after).toBe("terminated");
    expect((await taskState(token, taskId)).status).toBe("cancelled");
    expect(await reportStatus(companyA, taskId)).toEqual({ report: "cancelled", task: "cancelled" });
  } finally {
    if (taskId) {
      await terminateQuietly(taskId);
      await deleteReportRows(companyA, [taskId]).catch(() => {});
    }
    await deleteUser(user.userId);
  }
}, 120_000);

it("cancels a task waiting in input_required when its starter is removed before answering", async () => {
  const auth = await getAuth();
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const clientId = await addTestOAuthClient(env.AUTH_DB, "Task runtime authority", mcpResource);
  const starter = await createUserInCompanies(auth, origin, [companyA]);
  const observer = await createUserInCompanies(auth, origin, [companyA], "admin");
  const suffix = crypto.randomUUID().slice(0, 8);
  const customerId = `task-wait-customer-${suffix}`;
  const orderPrefix = `task-wait-${suffix}-`;
  const year = new Date().getUTCFullYear();
  let taskId: string | null = null;

  try {
    // Why: The large-report confirmation only appears when the report year has more than 250 orders.
    // Does: Adds temporary company orders for this test only, removed in finally.
    await forTenant({ orgId: companyA, connectionString: ownerUrl, onError: () => {} }, async (client) => {
      await client.query("INSERT INTO sales.customers (org_id, customer_id, name, email, city) VALUES ($1, $2, $3, $4, $5)",
        [companyA, customerId, "Task wait customer", `${customerId}@example.test`, "Karachi"]);
      await client.query(`
        INSERT INTO sales.orders (org_id, order_id, customer_id, sold_at)
        SELECT $1, $2 || lpad(g::text, 4, '0'), $3, make_timestamptz($4, 1 + (g % 12), 1 + (g % 25), 12, 0, 0, 'UTC')
        FROM generate_series(1, 260) AS g`, [companyA, orderPrefix, customerId, year]);
    });

    const token = await issueCompanyToken(auth, origin, starter.cookie, companyA, clientId);
    const observerToken = await issueCompanyToken(auth, origin, observer.cookie, companyA, clientId);
    taskId = await startReportTask(token, { year, idempotencyKey: `task-wait-${suffix}` });

    let waiting = await taskState(token, taskId);
    for (let attempt = 0; attempt < 20 && waiting.status !== "input_required"; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      waiting = await taskState(token, taskId);
    }
    expect(waiting.status).toBe("input_required");
    expect(waiting.inputRequests).toBeTruthy();

    // Why: The starter loses the right to answer while the task is paused.
    // Does: Removes only the membership row, then checks that the next /mcp request is refused.
    await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?1 AND organizationId = ?2")
      .bind(starter.userId, companyA).run();
    const refused = await fetchWorker(new Request(mcpResource, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`, "Content-Type": "application/json",
        Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tasks/update", "Mcp-Name": taskId, host: new URL(mcpResource).host,
      },
      body: JSON.stringify({
        jsonrpc: "2.0", id: crypto.randomUUID(), method: "tasks/update",
        params: { taskId, inputResponses: { [CONFIRM_KEY]: { action: "accept", content: { confirmLargeReport: true } } } },
      }),
    }));
    expect(refused.status).toBe(403);

    // Why: A removed starter must not leave the task open to wait forever; checking it cancels it.
    // Does: An active company admin polls the task and receives cancelled with a clear reason.
    const cancelled = await taskState(observerToken, taskId);
    expect(cancelled.status).toBe("cancelled");
    expect(String(cancelled.statusMessage)).toContain("no longer a member");
    expect((await (await env.SALES_REPORT_WORKFLOW.get(taskId)).status()).status).toBe("terminated");
    expect(await reportStatus(companyA, taskId)).toEqual({ report: "cancelled", task: "cancelled" });
  } finally {
    if (taskId) {
      await terminateQuietly(taskId);
      await deleteReportRows(companyA, [taskId]).catch(() => {});
    }
    await forTenant({ orgId: companyA, connectionString: ownerUrl, onError: () => {} }, async (client) => {
      await client.query("DELETE FROM sales.order_items WHERE org_id = $1 AND order_id LIKE $2", [companyA, `${orderPrefix}%`]);
      await client.query("DELETE FROM sales.orders WHERE org_id = $1 AND order_id LIKE $2", [companyA, `${orderPrefix}%`]);
      await client.query("DELETE FROM sales.customers WHERE org_id = $1 AND customer_id = $2", [companyA, customerId]);
    }).catch(() => {});
    await deleteUser(starter.userId);
    await deleteUser(observer.userId);
  }
}, 180_000);
