# Step 12 work-checker issues and fixes

Checked on 17 December 2026. The machine-readable result is the sealed [step-check.md](step-check.md); this file explains what it means. Do not edit the sealed report by hand—rerun the checker to replace it.

## Why the work-checker script was edited

| Issue observed | Cause | Change made | Verification |
| --- | --- | --- | --- |
| `--run` reported `WinError 2` for both npm scripts, even though `npm run typecheck` worked in PowerShell. | Python `subprocess` launched bare `npm`; Windows provides `npm.cmd` for that process. | `scripts/check.py` now resolves `npm.cmd` on Windows and `npm` elsewhere, then launches the resolved path. | The self-test's passing-typecheck case now passes; the Step 12 report records both npm commands as passing. |
| `--live` crashed with `IncompleteRead` while reading an HTTP error response. | The response reader assumed every body was well formed; its `HTTPError` branch raised while reading the body. | The reader now keeps any partial body and returns the HTTP status and headers, so a malformed body becomes a finding rather than a checker crash. | The Step 12 report was saved even though the live endpoint returned 403. |
| Four local live self-tests failed in this execution environment. | The stand-in server was seen with a `Transfer-Encoding: chunked` header but wrote a plain body. | Its fixture now writes correctly framed HTTP chunks. | `python skills/work-checker/scripts/check.py selftest` passed **38/38**. |

The checker behavior changes are limited to `skills/work-checker/scripts/check.py`. `NOTES.md` was updated to record the final test result, and this file records the findings. The deployed Worker was not changed.

## Latest Step 12 check

Command run from the repo root:

```powershell
python skills/work-checker/scripts/check.py stepcheck step-12-queues --run --live --save step-12-queues/step-check.md
```

The command completed and saved the report. It found all required Step 12 files, the live URL, one route, hours and the three reflection lines. The stack and tenancy rule scan had no exceptions. `npm run typecheck` and `npm test` both passed. The report lists **16 exceptions**: one practice-answer item, one Git item, 12 secret-pattern leads, and two live HTTP findings.

| Remaining item | What the report found | What to do |
| --- | --- | --- |
| Practice answers | `NOTES.md` has no `Practice:` line. The Step 12 questions are not graded, but Step 22's scorer reads this line. | Answer the questions yourself, then add your actual answers. Do not invent a line just to satisfy the checker. |
| Lockfile and Git | `package-lock.json` exists but is not committed; other Step 12 files are also new or changed. | Review the diff in GitHub Desktop. Commit, tag and push by hand when satisfied. Keep ignored secrets out. |
| Local secret-pattern leads (7) | `.dev.vars` line 1; `.env.hyperdrive` lines 3–4; `.env.migrate` lines 4 and 6; `.env.test` lines 3–4. | These files are Git-ignored. Keep them local. If any real value was ever committed or pushed, rotate it. |
| Test-configuration secret-pattern leads (5) | `vitest.config.ts` line 16; `vitest.sales-worker.config.ts` line 17; `vitest.sso.config.ts` lines 21, 28 and 29. | Review these values as test fixtures before committing. The scanner flags patterns; it cannot decide whether a value is a real credential. |
| Live sign-in response (2 findings) | This machine received Cloudflare HTTP 403 instead of the expected 401, without `WWW-Authenticate` resource metadata. The checker also confirmed that this response did not list tools. | Run the same `--live` command from your own PowerShell. If it also returns 403, inspect Cloudflare Security Events for the request and check the Worker route or access rules. A successful signed-in ChatGPT/Claude tool call does not prove the unauthenticated OAuth discovery response is correct. |

The 403 is a **live endpoint finding**, separate from the fixed `IncompleteRead` checker crash. The checker can now report it without stopping. It has not been established whether the 403 comes from Cloudflare's edge rules for this machine or from the Worker's request handling.

## Files and commands to keep straight

- [NOTES.md](NOTES.md) records the build, test and client evidence. Its reference to a missing demo CSV was removed.
- [step-check.md](step-check.md) is generated and sealed. Regenerate it after changing the work; do not edit its findings directly.
- `.dev.vars`, `.env.*`, `hyperdrive.json`, `hyperdrive.enterprise.json` and `src/widgets/generated.ts` are ignored local or generated files. The screenshots at the top of this step folder are the copies required by the submission checklist.
