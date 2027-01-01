import "vitest";

declare module "vitest" {
  export interface ProvidedContext {
    ssoMockBundlePath: string;
    ssoAdapterMockBundlePath: string;
    prototypeWorkerPath: string;
  }
}

declare global {
  namespace Cloudflare {
    interface Env {
      SSO_ENCRYPTION_KEY: string;
      SSO_ENCRYPTION_KEYRING: string;
      SSO_MOCK: Fetcher;
      MIGRATION_TEST_DB: D1Database;
      PROTOTYPE: Fetcher;
    }
  }
}

export {};
