// Why: Staging and production must never silently share a Worker, database, queue or Workflow.
// Kyun: Staging aur production kabhi chupke se aik hi Worker, database, queue ya Workflow share na karein.
// Does: Resolves one fail-closed descriptor for each Cloudflare mode from environment variables.
// Kya karta hai: Har Cloudflare mode ke liye environment variables se aik fail-closed descriptor banata hai.
// If removed: A missing ID or hostname could fall back to a placeholder or another environment's resource.
// Agar hata dein: Missing ID ya hostname placeholder ya doosre environment ke resource par gir sakta hai.

export const deploymentModes = ["development", "staging", "production"] as const;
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
const DNS_HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u;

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

function dnsHostname(raw: string, name: string): string {
	const value = raw.trim();
	if (!DNS_HOSTNAME.test(value)) {
		throw new Error(`${name} must be a lowercase DNS hostname without a scheme, path, port or trailing dot.`);
	}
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
	const origin = publicHttpsOrigin(raw, "STEP18_PRODUCTION_WORKER_URL", "production");
	const url = new URL(origin);
	const labels = url.hostname.split(".");
	const subdomain = labels[1];
	if (labels.length !== 4 || labels[0] !== workerName || labels[2] !== "workers" || labels[3] !== "dev" ||
		!subdomain || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(subdomain)) {
		throw new Error(`STEP18_PRODUCTION_WORKER_URL must be the production Worker's HTTPS workers.dev origin (https://${workerName}.<subdomain>.workers.dev/).`);
	}
	return origin;
}

function localEnvironment(mode: "development" | "test"): DeploymentEnvironment {
	const workerName = `learn-mcp-step-18-${mode === "test" ? "test" : "dev"}`;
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

function stagingEnvironment(variables: EnvironmentVariables): DeploymentEnvironment {
	const workerName = "learn-mcp-step-18";
	const names = environmentNames(workerName);
	const stagingHostname = variables.STEP18_STAGING_HOSTNAME?.trim();
	const workerUrl = variables.STEP18_WORKER_URL?.trim();
	let origin: string;
	let customDomains: string[] = [];
	if (stagingHostname) {
		const hostname = dnsHostname(stagingHostname, "STEP18_STAGING_HOSTNAME");
		origin = `https://${hostname}/`;
		if (workerUrl && publicHttpsOrigin(workerUrl, "STEP18_WORKER_URL", "staging") !== origin) {
			throw new Error("STEP18_WORKER_URL must match https://STEP18_STAGING_HOSTNAME/ when a staging hostname is set.");
		}
		customDomains = [hostname];
	} else {
		origin = publicHttpsOrigin(required(variables, "STEP18_WORKER_URL", "staging"), "STEP18_WORKER_URL", "staging");
	}
	const hyperdriveId = requiredHex32(variables, "STEP18_HYPERDRIVE_ID", "staging");
	const enterpriseHyperdriveId = optionalHex32(variables, "STEP18_ENTERPRISE_HYPERDRIVE_ID", "staging");
	if (enterpriseHyperdriveId && enterpriseHyperdriveId.toLowerCase() === hyperdriveId.toLowerCase()) {
		throw new Error("STEP18_ENTERPRISE_HYPERDRIVE_ID must differ from STEP18_HYPERDRIVE_ID.");
	}
	return {
		mode: "staging",
		workerName,
		origin,
		customDomains,
		authDatabase: { name: names.authDatabase.name, id: requiredUuid(variables, "STEP18_AUTH_D1_ID", "staging") },
		settingsKv: { name: names.settingsKv.name, id: requiredHex32(variables, "STEP18_SETTINGS_KV_ID", "staging") },
		hyperdrive: { name: names.hyperdrive.name, id: hyperdriveId },
		...(enterpriseHyperdriveId ? { enterpriseHyperdriveId } : {}),
		queues: names.queues,
		workflow: names.workflow,
		databaseMode: "production",
	};
}

function assertProductionDoesNotReuseStaging(variables: EnvironmentVariables, production: DeploymentEnvironment): void {
	const stagingAuth = variables.STEP18_AUTH_D1_ID?.trim();
	if (stagingAuth && stagingAuth.toLowerCase() === production.authDatabase.id.toLowerCase()) {
		throw new Error("Production AUTH_DB must not reuse STEP18_AUTH_D1_ID; create a separate production D1 database.");
	}
	const stagingKv = variables.STEP18_SETTINGS_KV_ID?.trim();
	if (stagingKv && stagingKv.toLowerCase() === production.settingsKv.id.toLowerCase()) {
		throw new Error("Production SETTINGS_KV must not reuse STEP18_SETTINGS_KV_ID; create a separate production KV namespace.");
	}
	const stagingHyperdrives = [variables.STEP18_HYPERDRIVE_ID, variables.STEP18_ENTERPRISE_HYPERDRIVE_ID]
		.map((value) => value?.trim().toLowerCase())
		.filter((value): value is string => Boolean(value));
	const productionHyperdrives = [production.hyperdrive.id, production.enterpriseHyperdriveId]
		.map((value) => value?.toLowerCase())
		.filter((value): value is string => Boolean(value));
	if (productionHyperdrives.some((value) => stagingHyperdrives.includes(value))) {
		throw new Error("Production Hyperdrive must not reuse a staging Hyperdrive ID; create a separate Hyperdrive configuration.");
	}
	const stagingWorker = "learn-mcp-step-18";
	if (production.workerName === stagingWorker) throw new Error("Production and staging must use different Worker names.");
}

function productionEnvironment(variables: EnvironmentVariables): DeploymentEnvironment {
	const workerName = "learn-mcp-step-18-production";
	const names = environmentNames(workerName);
	// Why: Production was approved to use its workers.dev origin because the
	// Cloudflare account has no custom-domain zone (plan revision 2026-12-27).
	// Does: Requires the exact production Worker's workers.dev HTTPS origin.
	const origin = productionWorkersDevOrigin(required(variables, "STEP18_PRODUCTION_WORKER_URL", "production"), workerName);
	const hyperdriveId = requiredHex32(variables, "STEP18_PRODUCTION_HYPERDRIVE_ID", "production");
	const enterpriseHyperdriveId = optionalHex32(variables, "STEP18_PRODUCTION_ENTERPRISE_HYPERDRIVE_ID", "production");
	if (enterpriseHyperdriveId && enterpriseHyperdriveId.toLowerCase() === hyperdriveId.toLowerCase()) {
		throw new Error("STEP18_PRODUCTION_ENTERPRISE_HYPERDRIVE_ID must differ from STEP18_PRODUCTION_HYPERDRIVE_ID.");
	}
	const production: DeploymentEnvironment = {
		mode: "production",
		workerName,
		origin,
		customDomains: [],
		authDatabase: { name: names.authDatabase.name, id: requiredUuid(variables, "STEP18_PRODUCTION_AUTH_D1_ID", "production") },
		settingsKv: { name: names.settingsKv.name, id: requiredHex32(variables, "STEP18_PRODUCTION_SETTINGS_KV_ID", "production") },
		hyperdrive: { name: names.hyperdrive.name, id: hyperdriveId },
		...(enterpriseHyperdriveId ? { enterpriseHyperdriveId } : {}),
		queues: names.queues,
		workflow: names.workflow,
		databaseMode: "production",
	};
	assertProductionDoesNotReuseStaging(variables, production);
	return production;
}

export function resolveDeploymentEnvironment(mode: string, variables: EnvironmentVariables = process.env): DeploymentEnvironment {
	if (mode === "development" || mode === "test") return localEnvironment(mode);
	if (mode === "staging") return stagingEnvironment(variables);
	if (mode === "production") return productionEnvironment(variables);
	throw new Error(`Unknown Cloudflare mode "${mode}". Use development, staging or production.`);
}

export function assertDistinctDeployEnvironments(staging: DeploymentEnvironment, production: DeploymentEnvironment): void {
	if (staging.workerName === production.workerName) throw new Error("Staging and production Worker names must differ.");
	if (staging.authDatabase.id.toLowerCase() === production.authDatabase.id.toLowerCase()) {
		throw new Error("Staging and production D1 database IDs must differ.");
	}
	if (staging.settingsKv.id.toLowerCase() === production.settingsKv.id.toLowerCase()) {
		throw new Error("Staging and production KV namespace IDs must differ.");
	}
	const stagingHyperdrives = [staging.hyperdrive.id, staging.enterpriseHyperdriveId].map((value) => value?.toLowerCase());
	const productionHyperdrives = [production.hyperdrive.id, production.enterpriseHyperdriveId].map((value) => value?.toLowerCase());
	if (productionHyperdrives.some((value) => value && stagingHyperdrives.includes(value))) {
		throw new Error("Staging and production Hyperdrive IDs must differ.");
	}
	const stagingQueues = Object.values(staging.queues);
	const productionQueues = Object.values(production.queues);
	if (productionQueues.some((name) => stagingQueues.includes(name))) {
		throw new Error("Staging and production queue names must differ.");
	}
	if (staging.workflow.name === production.workflow.name) {
		throw new Error("Staging and production Workflow names must differ.");
	}
}
