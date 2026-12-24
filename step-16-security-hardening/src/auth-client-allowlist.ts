const ALLOWED_HOSTS = new Set(["claude.ai", "chatgpt.com"]);
const ALLOWED_PATH_PREFIX = "/oauth/";

export function allowedClientMetadataUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }

  return url.protocol === "https:" && url.port === "" && !url.username && !url.password &&
    ALLOWED_HOSTS.has(url.hostname) && url.pathname.startsWith(ALLOWED_PATH_PREFIX) &&
    !url.pathname.split("/").some((part) => part === ".." || part === ".");
}

export async function fetchAllowedClientMetadata(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const rawUrl = input instanceof Request ? input.url : String(input);
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new TypeError("client metadata URL is invalid");
  }
  if (!allowedClientMetadataUrl(rawUrl)) {
    throw new TypeError(`client metadata host not allowed: ${url.hostname}`);
  }

  const headers = new Headers(init?.headers);
  // Client metadata is public; never forward an inbound user credential.
  headers.delete("Authorization");
  headers.delete("Cookie");
  if (!headers.has("User-Agent")) headers.set("User-Agent", "learn-mcp-step-16 (MCP client metadata fetch)");
  const response = await fetch(url, {
    ...init,
    headers,
    redirect: "manual",
    signal: init?.signal ?? AbortSignal.timeout(5000),
  });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    throw new TypeError("client metadata redirects are not followed");
  }
  return response;
}
