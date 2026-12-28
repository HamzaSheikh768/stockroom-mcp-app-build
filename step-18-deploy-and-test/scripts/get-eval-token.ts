import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveDeploymentEnvironment } from "../src/deployment-environment.ts";

// Why: The eval runner needs a staging OAuth access token, and that token only
// comes from the browser sign-in flow. This helper prepares a local test client
// in staging D1, runs the OAuth flow, and saves the token without printing it.
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const clientId = "step18-eval-local";
const redirectUri = "http://127.0.0.1:5000/callback";
const scopes = "openid profile email offline_access stockroom.read stockroom.write stockroom.admin";

function loadEnv(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  const values: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!match) continue;
    values[match[1]!] = match[2]!.trim().replace(/^["']|["']$/g, "");
  }
  return values;
}

function required(values: Record<string, string>, name: string): string {
  const value = process.env[name]?.trim() || values[name]?.trim();
  if (!value) throw new Error(`Missing ${name}. Check .env.cloudflare, .dev.vars and the step 18 setup.`);
  return value;
}

function sqlQuote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function registerEvalClient(options: {
  accountId: string;
  databaseId: string;
  resourceUrl: string;
  environment: string;
  environmentVariables: Record<string, string>;
}): void {
  const sql = [
    `INSERT OR IGNORE INTO oauthClient (
      id, clientId, name, redirectUris, tokenEndpointAuthMethod, applicationType,
      grantTypes, responseTypes, requirePKCE
    ) VALUES (
      lower(hex(randomblob(16))), ${sqlQuote(clientId)}, 'Step 18 eval local',
      ${sqlQuote(JSON.stringify([redirectUri]))}, 'none', 'native',
      ${sqlQuote(JSON.stringify(["authorization_code", "refresh_token"]))},
      ${sqlQuote(JSON.stringify(["code"]))}, 1
    )`,
    `INSERT INTO oauthResource (id, identifier, name)
     VALUES (lower(hex(randomblob(16))), ${sqlQuote(options.resourceUrl)}, 'Stockroom MCP')
     ON CONFLICT(identifier) DO NOTHING`,
    `INSERT OR IGNORE INTO oauthClientResource (id, clientId, resourceId)
     SELECT lower(hex(randomblob(16))), ${sqlQuote(clientId)}, identifier
     FROM oauthResource WHERE identifier = ${sqlQuote(options.resourceUrl)}`,
  ].join(";\n");
  const cf = resolve(root, "node_modules/cf/bin/cf");
  // Why: `cf d1 query --mode` loads the Worker config, which needs the STEP18_* deployment variables.
  const step18Environment = Object.fromEntries(
    Object.entries(options.environmentVariables).filter(([key]) => key.startsWith("STEP18_") || key.startsWith("CLOUDFLARE_")),
  );
  const result = spawnSync(process.execPath, [cf, "d1", "query", options.databaseId, "--mode", options.environment, "--sql", sql], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, ...step18Environment, CLOUDFLARE_ACCOUNT_ID: options.accountId },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = `${result.stderr ?? ""}\n${result.stdout ?? ""}`.trim().slice(0, 800);
    throw new Error(`Could not register the local eval OAuth client in ${options.environment} D1 (exit ${result.status}). ${detail}`);
  }
}

function openBrowser(url: string): void {
  if (process.platform === "win32") {
    spawn("rundll32", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore" }).unref();
  } else if (process.platform === "darwin") {
    spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
  } else {
    spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
  }
}

async function waitForCallback(): Promise<string> {
  const codePromise = new Promise<string>((resolveCode, rejectCode) => {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", redirectUri);
      if (url.pathname !== "/callback") {
        response.writeHead(404);
        response.end();
        return;
      }
      const error = url.searchParams.get("error");
      const code = url.searchParams.get("code");
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end("<html><body><h1>Sign-in received</h1><p>You can close this tab and return to the terminal.</p></body></html>");
      server.close();
      if (error) rejectCode(new Error(`Authorization failed: ${error}`));
      else if (code) resolveCode(code);
      else rejectCode(new Error("The callback did not include an authorization code."));
    });
    server.on("error", (error) => {
      rejectCode(new Error(`Could not listen on ${redirectUri}: ${error.message}. Close whatever is using port 5000 and retry.`));
    });
    server.listen(5000, "127.0.0.1");
  });
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error("Timed out waiting for browser sign-in. Rerun npm run eval:token when you are ready.")), 10 * 60_000).unref();
  });
  return Promise.race([codePromise, timeout]);
}

function tokenSetting(environment: "staging" | "production"): string {
  return environment === "production" ? "STEP18_PRODUCTION_EVAL_MCP_TOKEN" : "STEP18_EVAL_MCP_TOKEN";
}

function saveToken(token: string, environment: "staging" | "production"): void {
  const path = resolve(root, ".dev.vars");
  const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const lines = existing.split(/\r?\n/);
  const line = `${tokenSetting(environment)}=${token}`;
  const index = lines.findIndex((entry) => entry.startsWith(`${tokenSetting(environment)}=`));
  if (index >= 0) {
    lines[index] = line;
  } else if (lines.at(-1) === "") {
    lines.splice(-1, 0, line);
  } else {
    lines.push(line);
  }
  const next = lines.join(eol);
  writeFileSync(path, next.endsWith(eol) ? next : next + eol, { encoding: "utf8", mode: 0o600 });
}

async function verifyToken(resourceUrl: string, token: string): Promise<boolean> {
  const response = await fetch(resourceUrl, {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/list",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: randomUUID(),
      method: "tools/list",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  return response.ok;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: {
    environment: { type: "string", default: "staging" },
    "no-browser": { type: "boolean", default: false },
  } });
  if (values.environment !== "staging" && values.environment !== "production") {
    throw new Error("Pass --environment staging or --environment production.");
  }
  const environment = values.environment;
  const cloudflare = { ...loadEnv(resolve(root, ".env.cloudflare")), ...loadEnv(resolve(root, ".env.production")) };
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) cloudflare[key] = value;
  }
  const deployment = resolveDeploymentEnvironment(environment, cloudflare);
  const origin = new URL(deployment.origin).origin;
  const resourceUrl = new URL("/mcp", origin).href;
  const accountId = required(cloudflare, "STEP18_CLOUDFLARE_ACCOUNT_ID");
  const databaseId = deployment.authDatabase.id;

  console.info(`Registering the local eval OAuth client in ${environment} D1...`);
  registerEvalClient({ accountId, databaseId, resourceUrl, environment, environmentVariables: cloudflare });

  let health: Response;
  try {
    health = await fetch(new URL("/sign-in", origin), { redirect: "manual", signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new Error(`Could not reach ${origin}. Check your network and the ${environment} Worker URL.`);
  }
  if (health.status === 404) {
    throw new Error(`The Step 18 ${environment} Worker is not live at ${origin} (HTTP 404). Deploy it first with npm run deploy:${environment}, then rerun npm run eval:token -- --environment ${environment}.`);
  }
  if (health.status !== 200) {
    throw new Error(`The Step 18 ${environment} sign-in page returned HTTP ${health.status} at ${origin}. Check the deployment before continuing.`);
  }

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("base64url");
  const authorize = new URL("/api/auth/oauth2/authorize", origin);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: scopes,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: resourceUrl,
  }).toString();

  console.info("");
  console.info(`Opening the browser for your ${environment} test user.`);
  console.info("If it does not open, paste this URL into your browser:");
  console.info(authorize.href);
  console.info("");
  console.info("Sign in (or create a test account), choose the test company, and approve access.");
  if (!values["no-browser"]) openBrowser(authorize.href);

  const code = await waitForCallback();
  const tokenResponse = await fetch(new URL("/api/auth/oauth2/token", origin), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const tokenText = await tokenResponse.text();
  if (!tokenResponse.ok) {
    throw new Error(`Token exchange failed with HTTP ${tokenResponse.status}: ${tokenText.slice(0, 400)}`);
  }
  let tokenPayload: { access_token?: unknown };
  try {
    tokenPayload = JSON.parse(tokenText) as { access_token?: unknown };
  } catch {
    throw new Error("The token endpoint returned a response that was not JSON.");
  }
  if (typeof tokenPayload.access_token !== "string" || !tokenPayload.access_token) {
    throw new Error("The token endpoint did not return an access_token.");
  }

  saveToken(tokenPayload.access_token, environment);
  console.info(`Saved ${tokenSetting(environment)} to .dev.vars (the token was not printed).`);

  const verified = await verifyToken(resourceUrl, tokenPayload.access_token).catch(() => false);
  if (!verified) {
    console.warn("The token was saved, but the tools/list check did not return HTTP 200. Check the selected company and token scopes before running npm run evals.");
    return;
  }
  if (environment === "production") {
    console.info("tools/list accepted the production token. Production evals run only with explicit approval and read-only cases.");
    return;
  }
  console.info("tools/list accepted the token. You can now run npm run evals.");
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not get the eval token.");
  process.exitCode = 1;
}
