// Generation job CLI: prepare, authorize, execute offline, simulate a remote
// lifecycle, hand off, review and report.
//
// Usage: npm run generation -- <command> --project <id> [--workspace <root>]
// Requires npm run build and MV_WORKSPACE_ROOT or --workspace.

import {createHash} from 'node:crypto';
import {existsSync, readFileSync, statSync} from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import * as handoffReview from './generation/handoff-review.mjs';
import * as prepareSubmit from './generation/prepare-submit.mjs';
import * as executeLifecycle from './generation/execute-lifecycle.mjs';
import * as retrieve from './generation/retrieve.mjs';
import * as media from './generation/media.mjs';
import * as report from './generation/report.mjs';
import * as ledgerPricing from './generation/ledger-pricing.mjs';
import * as transportPreflight from './generation/transport-preflight.mjs';
import * as pilot from './generation/pilot.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const args = process.argv.slice(2);
const command = args[0];
const arg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const hasFlag = (name) => args.includes(`--${name}`);
const projectId = arg('project');
const workspaceRoot = arg('workspace', process.env.MV_WORKSPACE_ROOT);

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

const {loadProject} = require('../dist/src/project/loadProject.js');
const {DEFAULT_SCENE_REGISTRY} = require('../dist/src/scenes/registry.js');
const {createProjectWriteBoundary} = require('../dist/src/workspace/writeBoundary.js');
const {assertSafePath, ensureSafeDirectory} = require('../dist/src/workspace/writeBoundary.js');
const {resolveProjectRelativePath} = require('../dist/src/workspace/guard.js');
const {
  PREPRODUCTION_PATHS,
  readOptionalProjectJson,
  readProjectJson,
  writeProjectJson,
} = require('../dist/src/preproduction/store.js');
const {
  validateAnnotations,
  validateAssetIntake,
  validateContinuity,
  validateCreativeBrief,
  validateJsonLyrics,
  parseLrcLyrics,
} = require('../dist/src/preproduction/validate.js');
const {validateStoryboard} = require('../dist/src/preproduction/storyboard.js');
const {styleCompatibilityForProject} = require('../dist/src/preproduction/styleCompatibility.js');
const {
  GENERATION_PATHS,
  buildProviderRequest,
  checkGenerationPermission,
  compileGenerationPrompt,
  generationJobId,
  outputKindForRequirement,
  readContinuity,
  readJobDocument,
  readPermissionDocument,
  stageGenerationOutput,
  writeJobDocument,
  writePermissionRecords,
} = require('../dist/src/generation/pipeline.js');
const {
  OFFLINE_CAPABILITIES,
  RUNWAY_CAPABILITIES,
  createOfflineProvider,
  createRunwayProvider,
  createDenyingTransport,
} = require('../dist/src/generation/providers.js');
const {
  bindProviderOutput,
  expectedOutputKindForOperation,
  parseTaskDocument,
} = require('../dist/src/generation/outputContract.js');
const {
  OUTPUT_HOST_POLICIES,
  retrieveRemoteOutput,
  validateOutputUrl,
  clearRetrievalScratch,
} = require('../dist/src/generation/retrieval.js');
const {
  createScriptedDownloadTransport,
  createScriptedResolver,
} = require('../dist/src/generation/simulation.js');
const {
  prepareReferenceInput,
  buildReferenceDataUri,
  createDeniedUploadAdapter,
  inspectReferenceImage,
} = require('../dist/src/generation/references.js');
const {
  attemptHistoryOf,
  assertTaskIdConsistency,
  recordAttempt,
  retrievalBlocker,
  submissionBlocker,
} = require('../dist/src/generation/recovery.js');
const {
  inspectVideoDeep,
  normalizeVideo,
  frameTimingPolicy,
  NORMALIZATION_PROFILE,
} = require('../dist/src/media/videoNormalize.js');
const {sha256File} = require('../dist/src/media/hash.js');
const {
  RUNWAY_PRICING_SNAPSHOT,
  estimateGenerationCost,
  validatePricingSnapshot,
  outputLongEdgeForJob,
  billableSecondsForJob,
} = require('../dist/src/generation/pricing.js');
const {
  readLedger,
  summarizeLedger,
  reserveBudget,
  reconcileLedgerEntry,
  setProjectCeiling,
  unlockLedger,
} = require('../dist/src/generation/ledger.js');
const {buildPreflight} = require('../dist/src/generation/preflight.js');
const {
  PILOT_ADMISSION_PATHS,
  PILOT_ID_PATTERN,
  admissionOutputProfile,
  evaluatePilotAdmission,
  findAdmission,
  findAdmissionForJob,
  proposePilotAdmission,
  readPilotAdmissions,
  reviewPilotAdmission,
  revokePilotAdmission,
} = require('../dist/src/generation/pilotAdmission.js');
const {
  LIVE_EXECUTION_STATEMENT,
  LIVE_PROVIDER_EXECUTION_GRANTED,
  createAdapterDriver,
  createRefusingDriver,
  describePilotSubmission,
  pilotSubmissionRequestView,
  resumePilotSubmission,
  runPilotSubmission,
} = require('../dist/src/generation/submission.js');
const {readRetrievalState, classifyRecovery} = require('../dist/src/generation/finalization.js');
const {RUNWAY_ENDPOINT_POLICY, TRANSPORT_POLICY_VERSION} = require('../dist/src/generation/transport.js');
const {RETRY_POLICY} = require('../dist/src/generation/retry.js');
const {resolveProviderDuration} = require('../dist/src/generation/providers.js');
const {GENERATION_SCHEMA_VERSION, RUNWAY_API_VERSION, NORMALIZATION_VERSION} = require('../dist/src/generation/types.js');

const requireRunwayBaseUrl = () => {
  const value = process.env.RUNWAY_BASE_URL;
  if (!value) {
    throw new Error('RUNWAY_BASE_URL must be provided; the adapter carries no hardcoded provider host');
  }
  return value;
};

const redactUrl = (value) => {
  try {
    const parsed = new URL(value);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '<invalid-url>';
  }
};

const fail = (message) => {
  const error = new Error(message);
  error.generation = true;
  throw error;
};

const loadContext = () => {
  const project = loadProject(projectId, {workspaceRoot, engineRoot: repoRoot, stage: 'preproduction'});
  const boundary = createProjectWriteBoundary(project, {engineRoot: repoRoot});
  const context = {
    projectId,
    fps: project.config.output.fps,
    durationInFrames: project.durationInFrames,
    width: project.config.output.width,
    height: project.config.output.height,
    assets: project.config.assets,
    rendererKinds: new Set([
      ...DEFAULT_SCENE_REGISTRY.kinds(),
      ...project.sceneModules.map((module) => `project:${module.id}`),
    ]),
    ...styleCompatibilityForProject(project),
  };
  const annotations = validateAnnotations(
    readProjectJson(project.projectDir, PREPRODUCTION_PATHS.annotations),
    {...context, sections: []},
    {},
  );
  context.sections = annotations.sections;
  const brief = validateCreativeBrief(
    readProjectJson(project.projectDir, PREPRODUCTION_PATHS.brief),
    context,
  );
  const continuityRaw = readOptionalProjectJson(project.projectDir, PREPRODUCTION_PATHS.continuity);
  const continuity = continuityRaw === null ? null : validateContinuity(continuityRaw, context);
  const lyricsJson = readOptionalProjectJson(project.projectDir, PREPRODUCTION_PATHS.lyricsJson);
  const lyricsLrcPath = resolveProjectRelativePath(project.projectDir, PREPRODUCTION_PATHS.lyricsLrc, {mustExist: false});
  const lyrics = lyricsJson
    ? validateJsonLyrics({
        raw: lyricsJson,
        language: 'und',
        sourcePath: PREPRODUCTION_PATHS.lyricsJson,
        sourceSha256: '0'.repeat(64),
        context: {...context, sections: annotations.sections},
      })
    : existsSync(lyricsLrcPath)
      ? parseLrcLyrics({
          text: readFileSync(lyricsLrcPath, 'utf8'),
          language: 'und',
          sourcePath: PREPRODUCTION_PATHS.lyricsLrc,
          sourceSha256: '0'.repeat(64),
          approval: 'approved',
          context: {...context, sections: annotations.sections},
        })
      : null;
  const storyboardRaw = readOptionalProjectJson(project.projectDir, PREPRODUCTION_PATHS.storyboard);
  if (!storyboardRaw) fail('No storyboard found; run preproduction storyboard first');
  const intakeRaw = readOptionalProjectJson(project.projectDir, PREPRODUCTION_PATHS.assetIntake);
  const intake = intakeRaw
    ? validateAssetIntake(intakeRaw, {projectId, requirements: storyboardRaw.assetRequirements ?? []})
    : null;
  const storyboard = validateStoryboard(
    storyboardRaw,
    project,
    annotations,
    lyrics,
    intake,
    continuity,
  );
  return {project, boundary, brief, continuity, storyboard, lyrics};
};

const requirementOf = (storyboard, requirementId) => {
  const requirement = storyboard.assetRequirements.find((entry) => entry.id === requirementId);
  if (!requirement) fail(`Unknown requirement ${requirementId}`);
  return requirement;
};

const shotOf = (storyboard, requirement) =>
  storyboard.chapters.flatMap((chapter) => chapter.shots).find((shot) => shot.id === requirement.shotIds[0]);

const jobsOrEmpty = (project) => readJobDocument(project)?.jobs ?? [];

const persistJobs = (boundary, jobs) => writeJobDocument(boundary, projectId, jobs);

const outputSpecFor = (project, requirement) => {
  const spec = {
    kind: outputKindForRequirement(requirement),
    width: project.config.output.width,
    height: project.config.output.height,
    aspectRatio: requirement.aspectRatio,
    durationFrames: requirement.durationFrames,
    fps: project.config.output.fps,
    frameCount: requirement.durationFrames,
    seed: null,
  };
  return spec;
};

const statusSummary = (job) => ({
  jobId: job.jobId,
  requirementId: job.requirementId,
  provider: job.provider,
  model: job.model,
  operation: job.operation,
  output: `${job.output.kind}${job.output.durationFrames ? ` ${job.output.durationFrames}f` : ''} ${job.output.aspectRatio}`,
  permission: job.permission.state,
  execution: job.execution.state,
  review: job.review.state,
  continuityIds: job.continuityIds,
  providerTaskId: job.execution.providerTaskId,
  attempts: job.execution.attempts,
  failure: job.execution.failure,
  resultFiles: job.result.files.map((file) => `${file.kind}:${file.path}:${file.marker}`),
});

const run = () => {
  const jobs = () => jobsOrEmpty(loadContext().project);

  // Prepare/status/inspect/approve-request/submit-live live in factory/scripts/generation/prepare-submit.mjs.
  const prepareSubmitContext = {
    arg, hasFlag, fail, loadContext, jobs, requirementOf, shotOf, outputSpecFor, statusSummary,
    jobsOrEmpty, persistJobs, requireRunwayBaseUrl, createOfflineProvider, createRunwayProvider,
    createDenyingTransport, GENERATION_PATHS, GENERATION_SCHEMA_VERSION, compileGenerationPrompt,
    generationJobId, buildProviderRequest, readPermissionDocument, writePermissionRecords, projectId,
  };
  const prepareSubmitResult = prepareSubmit.handle(command, prepareSubmitContext);
  if (prepareSubmitResult !== prepareSubmit.UNHANDLED) return prepareSubmitResult;

  // run-offline and resume (execution lifecycle) live in factory/scripts/generation/execute-lifecycle.mjs.
  const executeLifecycleContext = {
    arg, fail, loadContext, jobsOrEmpty, persistJobs, projectId, readPermissionDocument,
    createOfflineProvider, createRunwayProvider, GENERATION_PATHS, checkGenerationPermission,
    buildProviderRequest, stageGenerationOutput, hasFlag, resolveProjectRelativePath, repoRoot,
    requireRunwayBaseUrl, redactUrl, recordAttempt, submissionBlocker, assertTaskIdConsistency,
    RUNWAY_API_VERSION, writeProjectJson,
  };
  const executeLifecycleResult = executeLifecycle.handle(command, executeLifecycleContext);
  if (executeLifecycleResult !== executeLifecycle.UNHANDLED) return executeLifecycleResult;

  // inspect-output/prepare-references/validate-response/retrieve live in factory/scripts/generation/retrieve.mjs.
  const retrieveContext = {
    arg, fail, loadContext, jobsOrEmpty, persistJobs, projectId, hasFlag,
    expectedOutputKindForOperation, attemptHistoryOf, retrievalBlocker, submissionBlocker,
    createRunwayProvider, createDenyingTransport, createOfflineProvider,
    prepareReferenceInput, buildReferenceDataUri, createDeniedUploadAdapter,
    bindProviderOutput, OUTPUT_HOST_POLICIES, validateOutputUrl, clearRetrievalScratch,
    createScriptedDownloadTransport, createScriptedResolver, retrieveRemoteOutput,
    ensureSafeDirectory, assertSafePath, writeProjectJson, GENERATION_PATHS,
    requireRunwayBaseUrl, repoRoot, resolveProjectRelativePath,
  };
  const retrieveResult = retrieve.handle(command, retrieveContext);
  if (retrieveResult !== retrieve.UNHANDLED) return retrieveResult;

  // inspect-media/normalize/compare-media live in factory/scripts/generation/media.mjs.
  const mediaContext = {
    arg, fail, loadContext, jobsOrEmpty, persistJobs, projectId, resolveProjectRelativePath, repoRoot,
    GENERATION_PATHS, ensureSafeDirectory, assertSafePath, writeProjectJson,
    sha256File, inspectReferenceImage, inspectVideoDeep, normalizeVideo, frameTimingPolicy,
    NORMALIZATION_VERSION, NORMALIZATION_PROFILE,
  };
  const mediaResult = media.handle(command, mediaContext);
  if (mediaResult !== media.UNHANDLED) return mediaResult;

  // Handoff, review and blocker commands live in a dedicated module (factory/scripts/generation/handoff-review.mjs).
  const handoffReviewContext = {
    arg, hasFlag, fail, loadContext, jobsOrEmpty, persistJobs, projectId, repoRoot,
    resolveProjectRelativePath, GENERATION_PATHS, createOfflineProvider, stageGenerationOutput,
    readOptionalProjectJson, PREPRODUCTION_PATHS, validateAssetIntake, writeProjectJson,
  };
  const handoffReviewResult = handoffReview.handle(command, handoffReviewContext);
  if (handoffReviewResult !== handoffReview.UNHANDLED) return handoffReviewResult;

  const pricingSnapshot = () => RUNWAY_PRICING_SNAPSHOT;
  const loadSnapshot = (ctx) => {
    const snapshotArg = arg('snapshot');
    if (!snapshotArg) return RUNWAY_PRICING_SNAPSHOT;
    const file = resolveProjectRelativePath(ctx.project.projectDir, snapshotArg, {engineRoot: repoRoot});
    return JSON.parse(readFileSync(file, 'utf8'));
  };
  const estimateFor = (job, snapshot) => {
    const model = RUNWAY_CAPABILITIES.models.find((entry) => entry.id === job.model) ?? null;
    const neededSeconds = (job.output.durationFrames ?? 0) / Math.max(1, job.output.fps);
    const providerDuration = model ? resolveProviderDuration(model, neededSeconds) : null;
    return estimateGenerationCost({
      snapshot,
      model: job.model,
      operation: job.operation,
      outputLongEdge: outputLongEdgeForJob(job),
      billableSeconds: billableSecondsForJob(job, providerDuration),
      referenceCount: job.inputAssets.length,
      now: new Date(),
    });
  };
  const requireJob = (ctx, jobId) => {
    const job = jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) fail(`Unknown job ${jobId}`);
    return job;
  };
  const intakeReviewFor = (ctx, requirementId) => {
    const raw = readOptionalProjectJson(ctx.project.projectDir, PREPRODUCTION_PATHS.assetIntake);
    if (!raw) return null;
    const record = (raw.records ?? []).find((entry) => entry.requirementId === requirementId);
    return record ? record.review : null;
  };
  const transportStatus = () => ({
    policyVersion: TRANSPORT_POLICY_VERSION,
    provider: RUNWAY_ENDPOINT_POLICY.provider,
    apiHost: RUNWAY_ENDPOINT_POLICY.apiHost,
    deliveryHosts: RUNWAY_ENDPOINT_POLICY.deliveryHosts,
    implemented: true,
    gateOpen: false,
    proxyPolicy: 'refuse-if-configured',
    dnsBinding: 'the validated address is supplied to the socket lookup; the DNS name is kept for SNI and certificate verification',
    redirects: 'not followed by the transport',
    authorizationHeader: 'api host only; never sent to a delivery host',
    tls: 'system trust store, hostname verification, TLS >= 1.2, rejectUnauthorized never disabled',
    retryPolicy: RETRY_POLICY,
    reason: LIVE_EXECUTION_STATEMENT,
  });

  // -------------------------------------------------------------------------
  // Pilot admission and one-shot submission helpers
  // -------------------------------------------------------------------------

  const providerFor = (ctx, job) =>
    job.provider === 'runway'
      ? createRunwayProvider({
          transport: createDenyingTransport(),
          apiKey: process.env.RUNWAY_API_KEY ?? null,
          baseUrl: requireRunwayBaseUrl(),
        })
      : createOfflineProvider({outputRoot: path.join(ctx.project.projectDir, GENERATION_PATHS.outputs), jobId: job.jobId});

  const referenceFactsFor = (ctx, job, authorizeDisclosure) => {
    const provider = providerFor(ctx, job);
    const model = provider.capabilities.models.find((entry) => entry.id === job.model) ?? null;
    const disclosure = authorizeDisclosure ? 'authorized-for-simulation' : 'not-authorized';
    return job.inputAssets.map((asset) => {
      try {
        const prepared = prepareReferenceInput({
          project: ctx.project,
          assetId: asset.assetId,
          expectedSha256: asset.sha256,
          provider: job.provider,
          model: job.model,
          maxReferences: model ? model.maxReferences : 0,
          disclosure,
          engineRoot: repoRoot,
        });
        return {
          assetId: prepared.assetId,
          sha256: prepared.sha256,
          disclosure: prepared.disclosure,
          bytes: prepared.bytes,
          blockers: prepared.blockers,
        };
      } catch (error) {
        return {
          assetId: asset.assetId,
          sha256: asset.sha256,
          disclosure,
          bytes: null,
          blockers: [error instanceof Error ? error.message : String(error)],
        };
      }
    });
  };

  const pilotContextFor = (ctx, job, options = {}) => {
    const requirement =
      ctx.storyboard.assetRequirements.find((entry) => entry.id === job.requirementId) ?? null;
    const permissionRecord = readPermissionDocument(ctx.project).find((entry) => entry.jobId === job.jobId) ?? null;
    const provider = providerFor(ctx, job);
    const pricing = options.pricing ?? loadSnapshot(ctx);
    const estimate = estimateFor(job, pricing);
    const document = readPilotAdmissions(ctx.project);
    const admission =
      options.admission !== undefined
        ? options.admission
        : options.pilotId
          ? findAdmission(document, options.pilotId)
          : findAdmissionForJob(document, job.jobId);
    // The admission carries the per-reference disclosure decision. A reviewed
    // admission whose references are all uploadAuthorized is the explicit
    // authorization; --authorize-disclosure stays the generic, non-pilot switch.
    const admissionAuthorizesDisclosure =
      admission !== null &&
      admission.references.length === job.inputAssets.length &&
      admission.references.every((entry) => entry.uploadAuthorized);
    const authorizeDisclosure = Boolean(options.authorizeDisclosure) || admissionAuthorizesDisclosure;
    const references = referenceFactsFor(ctx, job, authorizeDisclosure);
    const transport = transportStatus();
    const request = buildProviderRequest({
      job,
      references: job.inputAssets.map((asset) => ({assetId: asset.assetId, path: asset.assetId, sha256: asset.sha256})),
    });
    const evaluation = evaluatePilotAdmission({
      projectId,
      job,
      requirement,
      storyboard: {
        revision: ctx.storyboard.revision,
        status: ctx.storyboard.status,
        renderReady: ctx.storyboard.renderReady,
      },
      admission,
      estimate,
      pricing,
      ledger: readLedger(ctx.project),
      permissionRecord,
      references,
      credentialsPresent: Boolean(process.env.RUNWAY_API_KEY),
      transport: {
        ready: transport.implemented,
        reason: transport.gateOpen ? 'live transport gate is open' : transport.reason,
      },
      now: new Date(),
    });
    return {requirement, permissionRecord, provider, pricing, estimate, references, document, admission, transport, request, evaluation};
  };

  const pilotDiffRows = (ctx, job, admission) => {
    const actual = {
      projectId,
      jobId: job.jobId,
      requirementId: job.requirementId,
      requirementFingerprint: job.requirementFingerprint,
      storyboardRevision: ctx.storyboard.revision,
      storyboardStatus: ctx.storyboard.status,
      provider: job.provider,
      model: job.model,
      operation: job.operation,
      output: admissionOutputProfile(job),
      references: job.inputAssets.map((asset) => `${asset.assetId}:${asset.sha256}`).sort(),
    };
    const admitted = {
      projectId: admission.projectId,
      jobId: admission.jobId,
      requirementId: admission.requirementId,
      requirementFingerprint: admission.requirementFingerprint,
      storyboardRevision: admission.storyboardRevision,
      storyboardStatus: 'approved',
      provider: admission.provider,
      model: admission.model,
      operation: admission.operation,
      output: admission.output,
      references: admission.references.map((entry) => `${entry.assetId}:${entry.sha256}`).sort(),
    };
    return Object.keys(actual).map((field) => ({
      field,
      admitted: admitted[field],
      current: actual[field],
      match: JSON.stringify(admitted[field]) === JSON.stringify(actual[field]),
    }));
  };

  const requirePilot = (ctx, jobId) => {
    const pilotId = arg('pilot');
    const document = readPilotAdmissions(ctx.project);
    const admission = pilotId
      ? findAdmission(document, pilotId)
      : findAdmissionForJob(document, jobId);
    if (!admission) {
      fail(
        pilotId
          ? `Unknown pilot ${pilotId} for project ${projectId}`
          : `No pilot admission names job ${jobId}; every pilot command needs an explicit --pilot`,
      );
    }
    if (admission.jobId !== jobId) {
      fail(`Pilot ${admission.pilotId} is bound to job ${admission.jobId}, not ${jobId}`);
    }
    return admission;
  };


  // Ledger and pricing commands live in factory/scripts/generation/ledger-pricing.mjs.
  const ledgerPricingContext = {
    arg, hasFlag, fail, loadContext, requireJob, estimateFor, loadSnapshot,
    validatePricingSnapshot, readLedger, summarizeLedger, setProjectCeiling,
    readPermissionDocument, reserveBudget, reconcileLedgerEntry, unlockLedger, projectId,
  };
  const ledgerPricingResult = ledgerPricing.handle(command, ledgerPricingContext);
  if (ledgerPricingResult !== ledgerPricing.UNHANDLED) return ledgerPricingResult;

  // transport-check/retrieval-state/preflight live in factory/scripts/generation/transport-preflight.mjs.
  const transportPreflightContext = {
    arg, hasFlag, fail, loadContext, requireJob, projectId, transportStatus, readRetrievalState,
    classifyRecovery, intakeReviewFor, pilotContextFor, buildPreflight, readLedger,
    GENERATION_PATHS, sha256File,
  };
  const transportPreflightResult = transportPreflight.handle(command, transportPreflightContext);
  if (transportPreflightResult !== transportPreflight.UNHANDLED) return transportPreflightResult;

  // Pilot admission and one-shot submission live in factory/scripts/generation/pilot.mjs.
  const pilotContext = {
    arg, hasFlag, fail, loadContext, requireJob, requirePilot, pilotDiffRows, pilotContextFor,
    loadSnapshot, estimateFor, readPermissionDocument, readPilotAdmissions, findAdmission,
    proposePilotAdmission, reviewPilotAdmission, revokePilotAdmission, admissionOutputProfile,
    PILOT_ID_PATTERN, PILOT_ADMISSION_PATHS, describePilotSubmission, pilotSubmissionRequestView,
    runPilotSubmission, resumePilotSubmission, createRefusingDriver, createAdapterDriver,
    LIVE_PROVIDER_EXECUTION_GRANTED, RUNWAY_ENDPOINT_POLICY, createRunwayProvider, requireRunwayBaseUrl,
    resolveProjectRelativePath, repoRoot, OUTPUT_HOST_POLICIES, createScriptedDownloadTransport,
    createScriptedResolver, bindProviderOutput, validateOutputUrl, ensureSafeDirectory, assertSafePath,
    retrieveRemoteOutput, GENERATION_PATHS, jobsOrEmpty, projectId,
  };
  const pilotResult = pilot.handle(command, pilotContext);
  if (pilotResult !== pilot.UNHANDLED) return pilotResult;

  // report lives in factory/scripts/generation/report.mjs.
  const reportContext = {
    loadContext, jobsOrEmpty, projectId, statusSummary, OFFLINE_CAPABILITIES, RUNWAY_CAPABILITIES,
    writeProjectJson, GENERATION_PATHS,
  };
  const reportResult = report.handle(command, reportContext);
  if (reportResult !== report.UNHANDLED) return reportResult;

  fail(`Unknown command: ${command}`);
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
