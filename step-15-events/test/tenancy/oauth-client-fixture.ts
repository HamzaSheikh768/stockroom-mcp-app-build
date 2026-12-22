export const testRedirectUri = "http://127.0.0.1:5000/callback";

export async function addTestOAuthClient(database: D1Database, name: string, resourceUrl: string): Promise<string> {
  const clientId = `tenant-test-${crypto.randomUUID()}`;
  await database.batch([
    database.prepare(`INSERT INTO oauthClient (
      id, clientId, name, redirectUris, tokenEndpointAuthMethod, applicationType, grantTypes, responseTypes, requirePKCE
    ) VALUES (?1, ?2, ?3, ?4, 'none', 'native', ?5, ?6, 1)`)
      .bind(crypto.randomUUID(), clientId, name, JSON.stringify([testRedirectUri]),
        JSON.stringify(["authorization_code", "refresh_token"]), JSON.stringify(["code"])),
    database.prepare(`INSERT INTO oauthResource (id, identifier, name) VALUES (?1, ?2, 'Stockroom MCP')
      ON CONFLICT (identifier) DO NOTHING`).bind(crypto.randomUUID(), resourceUrl),
    database.prepare(`INSERT INTO oauthClientResource (id, clientId, resourceId)
      SELECT ?1, ?2, identifier FROM oauthResource WHERE identifier = ?3`)
      .bind(crypto.randomUUID(), clientId, resourceUrl),
  ]);
  return clientId;
}
