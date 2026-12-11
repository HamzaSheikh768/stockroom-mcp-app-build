import { Client } from "pg";

export function postgresClient(connectionString: string) {
  const url = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("Invalid database URL protocol.");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    // Override URL parameters that pg would otherwise use instead of verified TLS.
    for (const parameter of ["ssl", "sslrootcert", "sslcert", "sslkey", "sslmode", "uselibpqcompat"]) {
      url.searchParams.delete(parameter);
    }
    url.searchParams.set("sslmode", "verify-full");
  }
  return new Client({ connectionString: url.href, connectionTimeoutMillis: 10_000 });
}

export function databaseErrorCategory(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error)) return "unavailable";
  if (error.code === "57014") return "timeout";
  if (error.code === "28P01" || error.code === "28000") return "authentication";
  return "unavailable";
}

export async function withPostgres<T>(
  connectionString: string,
  onError: (error: unknown) => void,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  const client = postgresClient(connectionString);
  client.on("error", onError);
  try {
    await client.connect();
    return await work(client);
  } finally {
    await client.end().catch(onError);
  }
}
