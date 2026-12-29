import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
// Why: The SSO test resolves a Durable Object binding while listing MCP tools.
// Kyun: SSO test MCP tools list karte waqt Durable Object binding resolve karta hai.
// Does: Gives Miniflare a named test class without using real user state.
// Kya karta hai: Miniflare ko named test class deta hai, real user state use nahi karta.
// If removed: The local SSO Worker cannot supply the USER_STATE binding.
// Agar hata dein: Local SSO Worker USER_STATE binding nahi de sakega.
export class UserState {
  async fetch(): Promise<Response> { return new Response("Synthetic UserState is not called in this test."); }
}

const issuer = "https://accounts.google.com";
const clientId = "synthetic-client-id";
const allowedHosts = new Set([
  "accounts.google.com",
  "oauth2.googleapis.com",
  "www.googleapis.com",
  "userinfo.googleapis.com",
]);

interface SyntheticIdentity {
  readonly email: string;
  readonly emailVerified: boolean;
  readonly subject: string;
  readonly codeChallenge: string;
}

const authCodes = new Map<string, SyntheticIdentity>();
const requests: string[] = [];
let signingKeys: Promise<Awaited<ReturnType<typeof generateKeyPair>> & { publicJwk: JWK }> | undefined;

function keys() {
  signingKeys ??= generateKeyPair("RS256", { modulusLength: 2048 }).then(async (pair) => ({
    ...pair,
    publicJwk: { ...await exportJWK(pair.publicKey), kid: "synthetic-sso-k1", use: "sig", alg: "RS256" },
  }));
  return signingKeys;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

async function s256(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  let binary = "";
  for (const byte of digest) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!allowedHosts.has(url.hostname)) return json({ error: "unexpected_host", host: url.hostname, path: url.pathname }, 404);
    if (url.pathname === "/__reset") {
      authCodes.clear();
      requests.length = 0;
      return json({ reset: true });
    }
    if (url.pathname === "/__calls") return json({ requests: [...requests] });
    requests.push(`${request.method} ${url.hostname}${url.pathname}`);

    if (url.pathname === "/.well-known/openid-configuration") {
      return json({
        issuer,
        authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: "https://oauth2.googleapis.com/token",
        userinfo_endpoint: "https://userinfo.googleapis.com/userinfo",
        jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        token_endpoint_auth_methods_supported: ["client_secret_basic"],
      });
    }
    if (url.hostname === "accounts.google.com" && url.pathname === "/o/oauth2/v2/auth") {
      const redirectUri = url.searchParams.get("redirect_uri");
      const state = url.searchParams.get("state");
      const email = url.searchParams.get("login_hint");
      const codeChallenge = url.searchParams.get("code_challenge");
      if (!redirectUri || !state || !email || !codeChallenge ||
          url.searchParams.get("code_challenge_method") !== "S256" ||
          !/^[A-Za-z0-9_-]{43}$/u.test(codeChallenge) || url.searchParams.has("code_verifier")) {
        return json({ error: "invalid_authorize_request" }, 400);
      }
      const code = crypto.randomUUID();
      authCodes.set(code, {
        email,
        emailVerified: url.searchParams.get("test_email_verified") !== "false",
        subject: `synthetic-sub:${email.toLowerCase()}`,
        codeChallenge,
      });
      const callback = new URL(redirectUri);
      callback.searchParams.set("code", code);
      callback.searchParams.set("state", state);
      return new Response(null, { status: 302, headers: { location: callback.href } });
    }
    if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/token" && request.method === "POST") {
      const form = new URLSearchParams(await request.text());
      const identity = authCodes.get(form.get("code") ?? "");
      if (!identity) return json({ error: "invalid_grant" }, 400);
      const codeVerifier = form.get("code_verifier");
      if (!codeVerifier || !/^[A-Za-z0-9._~-]{43,128}$/u.test(codeVerifier) ||
          await s256(codeVerifier) !== identity.codeChallenge) {
        return json({ error: "invalid_grant" }, 400);
      }
      const keyset = await keys();
      const idToken = await new SignJWT({ email: identity.email, email_verified: identity.emailVerified, name: "Synthetic SSO User" })
        .setProtectedHeader({ alg: "RS256", kid: "synthetic-sso-k1" })
        .setIssuer(issuer)
        .setAudience(clientId)
        .setSubject(identity.subject)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(keyset.privateKey);
      return json({ access_token: `synthetic-access-${identity.subject}`, token_type: "Bearer", expires_in: 300, id_token: idToken });
    }
    if (url.hostname === "www.googleapis.com" && url.pathname === "/oauth2/v3/certs") {
      const keyset = await keys();
      return json({ keys: [keyset.publicJwk] });
    }
    if (url.hostname === "userinfo.googleapis.com" && url.pathname === "/userinfo") {
      const token = request.headers.get("authorization")?.replace(/^Bearer\s+/iu, "") ?? "";
      const identity = [...authCodes.values()].find((candidate) => `synthetic-access-${candidate.subject}` === token);
      if (!identity) return json({ error: "invalid_token" }, 401);
      return json({ sub: identity.subject, email: identity.email, email_verified: identity.emailVerified, name: "Synthetic SSO User" });
    }
    if (url.pathname === "/authorize" || url.pathname === "/token" || url.pathname === "/jwks" || url.pathname === "/userinfo") {
      return json({ error: "wrong_provider_host" }, 404);
    }
    return json({ error: "not_found" }, 404);
  },
};
