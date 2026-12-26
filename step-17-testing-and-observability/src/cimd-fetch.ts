type CimdTransport = (input: RequestInfo | URL, init?: RequestInit) => Response | Promise<Response>;

const redirectStatuses = new Set([301, 302, 303, 307, 308]);

/**
 * Keep CIMD redirects explicit and visible to Better Auth. Its CIMD plugin
 * handles conditional 304 responses against the validated cache entry.
 */
export function createCimdFetcher(transport: CimdTransport): CimdTransport {
  return async (input, init) => {
    const response = await transport(input, { ...init, redirect: "manual" });
    if (response.redirected || redirectStatuses.has(response.status)) {
      await response.body?.cancel().catch(() => undefined);
      throw new TypeError(`CIMD metadata fetch refused redirect response ${response.status}.`);
    }
    return response;
  };
}

