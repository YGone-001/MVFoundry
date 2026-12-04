// Generation job CLI: prepare, authorize, execute offline, simulate a remote
// lifecycle, hand off, review and report.
//
// Usage: npm run generation -- <command> --project <id> [--workspace <root>]
// Requires npm run build and MV_WORKSPACE_ROOT or --workspace.
//
// This entry point only bootstraps argv, prints help, builds the shared runtime and
// dispatches to the command-group modules under factory/scripts/generation/.

import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRuntime} from './generation/shared.mjs';
import * as prepareSubmit from './generation/prepare-submit.mjs';
import * as executeLifecycle from './generation/execute-lifecycle.mjs';
import * as retrieve from './generation/retrieve.mjs';
import * as media from './generation/media.mjs';
import * as handoffReview from './generation/handoff-review.mjs';
import * as ledgerPricing from './generation/ledger-pricing.mjs';
import * as transportPreflight from './generation/transport-preflight.mjs';
import * as pilot from './generation/pilot.mjs';
import * as report from './generation/report.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const args = process.argv.slice(2);
const command = args[0];
const opt = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const projectId = opt('project');
const workspaceRoot = opt('workspace', process.env.MV_WORKSPACE_ROOT);

if (!command || command === '--help' || command === 'help') {
  console.log(`Commands:
  prepare --project <id> --requirement <REQ> [--provider offline-fixture|runway] [--model M] [--revision N]
  status --project <id> [--job <JOB>]
  inspect --project <id> --job <JOB>
  approve-request --project <id> --job <JOB> --authorization <authorized-for-simulation|denied> \
    --max-spend <usd> [--max-submissions N] [--uploads-private] --notes "<review>"
  run-offline --project <id> --job <JOB> [--rights "<rights assertion>"] [--replace-approved --reason "<why>"]
  submit-live --project <id> --job <JOB>
  resume --project <id> --job <JOB> [--fixtures <fixture.json>]
  inspect-output --project <id> --job <JOB>
  prepare-references --project <id> --job <JOB> [--authorize-disclosure]
  validate-response --project <id> --job <JOB> --response <project-relative.json>
  retrieve --project <id> --job <JOB> --fixture <fixture.json> [--out <project-relative>] [--max-bytes N] [--rights "<rights>"]
  resume-retrieval --project <id> --job <JOB> --fixture <fixture.json> [--out <project-relative>] [--rights "<rights>"]
  inspect-media --project <id> --file <project-relative>
  normalize --project <id> --job <JOB> [--file <project-relative>] [--fps N] [--width W] [--height H] [--rights "<rights>"]
  compare-media --project <id> --original <project-relative> --derived <project-relative>
  stage --project <id> --job <JOB> [--file <project-relative>] --rights "<rights>" [--replace-approved --reason "<why>"]
  handoff --project <id> --job <JOB> [--file <project-relative-output>] --rights "<rights>"
  review --project <id> --job <JOB> --decision <approve|reject> --notes "<review>"
  blockers --project <id> --job <JOB>
  pricing --project <id> [--snapshot <project-relative.json>]
  estimate --project <id> --job <JOB> [--snapshot <project-relative.json>]
  ledger --project <id>
  ledger-ceiling --project <id> --max-spend <usd> --notes "<review>"
  reserve --project <id> --job <JOB> [--snapshot <project-relative.json>]
  ledger-reconcile --project <id> --job <JOB> --status <reserved|submitted|reconciled-known|reconciled-unknown|released|canceled> \
    [--actual-usd N] [--classification <unknown|estimated|user-entered|provider-reported>] [--task-id <ID>] --notes "<review>"
  ledger-unlock --project <id> --confirm --notes "<why>"
  preflight --project <id> --job <JOB> [--authorize-disclosure] [--snapshot <project-relative.json>]
  pilot-propose --project <id> --job <JOB> --pilot <ID> [--max-estimated-cost <usd>] \
    [--spend-ceiling <usd>] [--expires-at <iso>] [--expires-in-hours <h>] [--upload <ASSET,ASSET>] --notes "<review>"
  pilot-diff --project <id> --job <JOB> --pilot <ID> [--snapshot <project-relative.json>]
  pilot-validate --project <id> --job <JOB> --pilot <ID> [--authorize-disclosure]
  pilot-review --project <id> --job <JOB> --pilot <ID> --decision <approve|deny> --notes "<review>"
  pilot-revoke --project <id> --job <JOB> --pilot <ID> --notes "<why>"
  pilot-inspect --project <id> --job <JOB> [--pilot <ID>]
  pilot-request --project <id> --job <JOB> [--pilot <ID>]
  pilot-submit --project <id> --job <JOB> [--pilot <ID>]     # always refused in this phase
  pilot-simulate --project <id> --job <JOB> --pilot <ID> --fixtures <project-relative.json>
  transport-check --project <id>
  retrieval-state --project <id> --job <JOB>
  report --project <id>

All commands accept --workspace <external-root> or MV_WORKSPACE_ROOT.
LIVE_PROVIDER_EXECUTION = NOT_GRANTED in this phase: submit-live and pilot-submit always fail closed.
A pilot admission is a project-local, reviewed, single-use record that names one project, one job,
one requirement fingerprint, one provider, one model and one operation. It is operational evidence,
not authenticated approval, and it never changes project.json permissions or relaxes P0 elsewhere.
PRIVATE_REFERENCE_UPLOAD = NOT_GRANTED: reference preparation never transfers bytes.
Only offline-fixture output produces real media locally; it is marked
synthetic-offline-test-output and is never described as AI generation.
Retrieval and normalization commands replay recorded fixtures through injected
transports and never contact a provider.
Budget controls in a project do not limit spend incurred by other clients on the
same provider account, and a local estimate is never a guarantee of the invoice.`);
  process.exit(command ? 0 : 2);
}
if (!projectId) {
  console.error('--project is required');
  process.exit(2);
}
if (!workspaceRoot) {
  console.error('MV_WORKSPACE_ROOT or --workspace is required');
  process.exit(2);
}

const runtime = createRuntime({args, projectId, workspaceRoot, repoRoot});

const modules = [
  prepareSubmit,
  executeLifecycle,
  retrieve,
  media,
  handoffReview,
  ledgerPricing,
  transportPreflight,
  pilot,
  report,
];

const run = () => {
  for (const module of modules) {
    const result = module.handle(command, runtime);
    if (result !== module.UNHANDLED) return result;
  }
  runtime.fail(`Unknown command: ${command}`);
};

try {
  const result = run();
  if (result && typeof result.then === 'function') {
    result.then((code) => {
      process.exitCode = code;
    }).catch((error) => {
      console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    });
  } else {
    process.exitCode = result;
  }
} catch (error) {
  console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
