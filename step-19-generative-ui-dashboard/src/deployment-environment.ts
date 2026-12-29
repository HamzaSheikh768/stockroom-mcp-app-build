// Resolves local simulations or the one live step-19 Worker. Missing live IDs fail closed.

export const deploymentModes = ["development", "production"] as const;
export type DeploymentMode = (typeof deploymentModes)[number];
export type CloudflareMode = DeploymentMode | "test";

export type EnvironmentVariables = Readonly<Record<string, string | undefined>>;

export interface DeploymentEnvironment {
	readonly mode: CloudflareMode;
	readonly workerName: string;
	readonly origin: string;
	readonly customDomains: readonly string[];
	readonly authDatabase: { readonly name: string; readonly id: string };
	readonly settingsKv: { readonly name: string; readonly id: string };
	readonly hyperdrive: { readonly name: string; readonly id: string };
	readonly enterpriseHyperdriveId?: string;
	readonly queues: {
		readonly orderImports: string;
		readonly orderImportsDlq: string;
		readonly eventPublish: string;
		readonly eventPublishDlq: string;
		readonly eventWebhookRetry: string;
		readonly eventWebhookRetryDlq: string;
	};
	readonly workflow: { readonly name: string; readonly exportName: "SalesReportWorkflow" };
	readonly databaseMode: "development" | "production";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const HEX32 = /^[0-9a-f]{32}$/iu;

function environmentNames(workerName: string) {
	return {
		authDatabase: { name: `${workerName}-auth` },
		settingsKv: { name: `${workerName}-settings` },
		hyperdrive: { name: workerName },
		queues: {
			orderImports: `${workerName}-order-imports`,
			orderImportsDlq: `${workerName}-order-imports-dlq`,
			eventPublish: `${workerName}-event-publish`,
			eventPublishDlq: `${workerName}-event-publish-dlq`,
			eventWebhookRetry: `${workerName}-event-webhook-retry`,
			eventWebhookRetryDlq: `${workerName}-event-webhook-retry-dlq`,
		},
		workflow: { name: `${workerName}-sales-report`, exportName: "SalesReportWorkflow" as const },
	};
}

function required(variables: EnvironmentVariables, name: string, mode: DeploymentMode): string {
	const value = variables[name]?.trim();
	if (!value) {
		throw new Error(`Set ${name} for the ${mode} environment (in the local environment file or CI).`);
	}
	return value;
}

function requiredUuid(variables: EnvironmentVariables, name: string, mode: DeploymentMode): string {
	const value = required(variables, name, mode);
	if (!UUID.test(value)) throw new Error(`${name} must be a Cloudflare D1 database ID (UUID).`);
	return value;
}

function requiredHex32(variables: EnvironmentVariables, name: string, mode: DeploymentMode): string {
	const value = required(variables, name, mode);
	if (!HEX32.test(value)) throw new Error(`${name} must be a 32-character Cloudflare resource ID.`);
	return value;
}

function optionalHex32(variables: EnvironmentVariables, name: string, mode: DeploymentMode): string | undefined {
	const value = variables[name]?.trim();
	if (!value) return undefined;
	if (!HEX32.test(value)) throw new Error(`${name} must be a 32-character Cloudflare resource ID.`);
	return value;
}

function publicHttpsOrigin(raw: string, name: string, mode: DeploymentMode): string {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new Error(`${name} must be the HTTPS origin of the ${mode} Worker.`);
	}
	if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password || url.port) {
		throw new Error(`${name} must be the HTTPS origin of the ${mode} Worker, without a path, query, fragment or port.`);
	}
	return url.href;
}

function productionWorkersDevOrigin(raw: string, workerName: string): string {
	const origin = publicHttpsOrigin(raw, "STEP19_WORKER_URL", "production");
	const url = new URL(origin);
	const labels = url.hostname.split(".");
	const subdomain = labels[1];
	if (labels.length !== 4 || labels[0] !== workerName || labels[2] !== "workers" || labels[3] !== "dev" ||
		!subdomain || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(subdomain)) {
		throw new Error(`STEP19_WORKER_URL must be this Worker's HTTPS workers.dev origin (https://${workerName}.<subdomain>.workers.dev/).`);
	}
	return origin;
}

function localEnvironment(mode: "development" | "test"): DeploymentEnvironment {
	const workerName = `learn-mcp-step-19-${mode === "test" ? "test" : "dev"}`;
	const names = environmentNames(workerName);
	return {
		mode,
		workerName,
		// Local development serves on the Vite port and never needs a public hostname.
		origin: "http://localhost:5173",
		customDomains: [],
		// Placeholder IDs are safe here: cf dev and tests only use local simulated resources.
		authDatabase: { name: names.authDatabase.name, id: "11111111-1111-4111-8111-111111111111" },
		settingsKv: { name: names.settingsKv.name, id: "00000000000000000000000000000000" },
		hyperdrive: { name: names.hyperdrive.name, id: "00000000000000000000000000000000" },
		queues: names.queues,
		workflow: names.workflow,
		databaseMode: "development",
	};
}

function productionEnvironment(variables: EnvironmentVariables): DeploymentEnvironment {
  const workerName = "learn-mcp-step-19";
  const names = environmentNames(workerName);
  const origin = productionWorkersDevOrigin(required(variables, "STEP19_WORKER_URL", "production"), workerName);
  const hyperdriveId = requiredHex32(variables, "STEP19_HYPERDRIVE_ID", "production");
  const enterpriseHyperdriveId = optionalHex32(variables, "STEP19_ENTERPRISE_HYPERDRIVE_ID", "production");
  if (enterpriseHyperdriveId && enterpriseHyperdriveId.toLowerCase() === hyperdriveId.toLowerCase()) {
    throw new Error("STEP19_ENTERPRISE_HYPERDRIVE_ID must differ from STEP19_HYPERDRIVE_ID.");
  }
  return {
    mode: "production",
    workerName,
    origin,
    customDomains: [],
    authDatabase: { name: names.authDatabase.name, id: requiredUuid(variables, "STEP19_AUTH_D1_ID", "production") },
    settingsKv: { name: names.settingsKv.name, id: requiredHex32(variables, "STEP19_SETTINGS_KV_ID", "production") },
    hyperdrive: { name: names.hyperdrive.name, id: hyperdriveId },
    ...(enterpriseHyperdriveId ? { enterpriseHyperdriveId } : {}),
    queues: names.queues,
    workflow: names.workflow,
    databaseMode: "production",
  };
}

export function resolveDeploymentEnvironment(mode: string, variables: EnvironmentVariables = process.env): DeploymentEnvironment {
  if (mode === "development" || mode === "test") return localEnvironment(mode);
  if (mode === "" || mode === "production") return productionEnvironment(variables);
  throw new Error(`Unknown Cloudflare mode "${mode}". Use development or production.`);
}
