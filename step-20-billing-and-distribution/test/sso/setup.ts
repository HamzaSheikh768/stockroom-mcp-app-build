import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const directory = await mkdtemp(join(tmpdir(), "step08-sso-worker-"));
  const outfile = join(directory, "mock-oidc.mjs");
  await build({
    entryPoints: [join(project.config.root, "test/sso/mock-oidc.ts")],
    outfile,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
  });
  project.provide("ssoMockBundlePath", outfile);
  console.log(`SSO_MOCK_BUNDLE_READY ${outfile}`);
  return async () => {
    console.log("SSO_MOCK_GLOBAL_TEARDOWN_START");
    await rm(directory, { recursive: true, force: true });
    console.log(`SSO_MOCK_BUNDLE_CLEANED ${outfile}`);
  };
}
