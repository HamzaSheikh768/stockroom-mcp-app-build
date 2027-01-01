import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// English: Why: Windows cannot reliably resolve `npx cf` in this npm script.
// What: Run each installed CLI through Node and stop at the first failure.
// If removed: Type generation may fail before TypeScript can check the project.
// Roman Urdu: Kyun: Windows par is npm script mein `npx cf` sahi resolve nahi hota.
// Kya karta hai: Har installed CLI ko Node se chalata hai aur error par rukta hai.
// Agar hata dein: Types generate nahi honge aur TypeScript check ruk sakta hai.
function run(label, args) {
  const result = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? "unknown"}`);
  }
}

// English: Why: Widget types must exist before Cloudflare and TypeScript checks.
// What: Build widgets, generate Worker types, then check all TypeScript files.
// If removed: Generated UI or Worker bindings could be missing during typecheck.
// Roman Urdu: Kyun: Cloudflare aur TypeScript checks se pehle widget types chahiye.
// Kya karta hai: Widgets build, Worker types generate, phir TypeScript check karta hai.
// Agar hata dein: Typecheck mein UI ya Worker binding types missing ho sakte hain.
run("Widget build", ["--experimental-strip-types", fileURLToPath(new URL("./build-widgets.ts", import.meta.url))]);
// Why: Type generation evaluates cloudflare.config.ts with an explicit local
// mode so it never needs deployed resource IDs or production secrets.
// Kyun: Type generation cloudflare.config.ts ko explicit local mode se evaluate
// karta hai taake deployed resource IDs ya production secrets ki zaroorat na ho.
// Does: Generates Worker types in development mode.
// Kya karta hai: Worker types development mode mein generate karta hai.
// If removed: Type generation would fail with an unknown mode or need live IDs.
// Agar hata dein: Type generation unknown mode se fail ya live IDs maang sakti hai.
run("Cloudflare Worker types", [fileURLToPath(new URL("../node_modules/cf/bin/cf", import.meta.url)), "workers", "types", "--mode", "development"]);
run("TypeScript check", [fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url))]);
