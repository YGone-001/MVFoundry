// Shared generation runtime: the factory/dist imports and every helper closure that
// the generation subcommands need. generation.mjs builds exactly one runtime and
// passes it (as the `env` context) to each command-group module, so the CLI keeps a
// single source of truth for project loading, the write boundary and job plumbing.
import path from 'node:path';
import {existsSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);

const {loadProject} = require('../../dist/src/project/loadProject.js');
const {DEFAULT_SCENE_REGISTRY} = require('../../dist/src/scenes/registry.js');
const {createProjectWriteBoundary} = require('../../dist/src/workspace/writeBoundary.js');
const {assertSafePath, ensureSafeDirectory} = require('../../dist/src/workspace/writeBoundary.js');
const {resolveProjectRelativePath} = require('../../dist/src/workspace/guard.js');
const {
  PREPRODUCTION_PATHS,
  readOptionalProjectJson,
  readProjectJson,
  writeProjectJson,
} = require('../../dist/src/preproduction/store.js');
const {
  validateAnnotations,
  validateAssetIntake,
  validateContinuity,
  validateCreativeBrief,
  validateJsonLyrics,
  parseLrcLyrics,
} = require('../../dist/src/preproduction/validate.js');
const {validateStoryboard} = require('../../dist/src/preproduction/storyboard.js');
const {styleCompatibilityForProject} = require('../../dist/src/preproduction/styleCompatibility.js');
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
} = require('../../dist/src/generation/pipeline.js');
const {
  OFFLINE_CAPABILITIES,
  RUNWAY_CAPABILITIES,
  createOfflineProvider,
  createRunwayProvider,
  createDenyingTransport,
} = require('../../dist/src/generation/providers.js');
const {
  bindProviderOutput,
  expectedOutputKindForOperation,
  parseTaskDocument,
} = require('../../dist/src/generation/outputContract.js');
const {
  OUTPUT_HOST_POLICIES,
  retrieveRemoteOutput,
  validateOutputUrl,
  clearRetrievalScratch,
} = require('../../dist/src/generation/retrieval.js');
const {
  createScriptedDownloadTransport,
  createScriptedResolver,
} = require('../../dist/src/generation/simulation.js');
const {
  prepareReferenceInput,
  buildReferenceDataUri,
  createDeniedUploadAdapter,
  inspectReferenceImage,
} = require('../../dist/src/generation/references.js');
const {
  attemptHistoryOf,
  assertTaskIdConsistency,
  recordAttempt,
  retrievalBlocker,
  submissionBlocker,
} = require('../../dist/src/generation/recovery.js');
const {
  inspectVideoDeep,
  normalizeVideo,
  frameTimingPolicy,
  NORMALIZATION_PROFILE,
} = require('../../dist/src/media/videoNormalize.js');
const {sha256File} = require('../../dist/src/media/hash.js');
const {
  RUNWAY_PRICING_SNAPSHOT,
  estimateGenerationCost,
  validatePricingSnapshot,
  outputLongEdgeForJob,
  billableSecondsForJob,
} = require('../../dist/src/generation/pricing.js');
const {
  readLedger,
  summarizeLedger,
  reserveBudget,
  reconcileLedgerEntry,
  setProjectCeiling,
  unlockLedger,
} = require('../../dist/src/generation/ledger.js');
const {buildPreflight} = require('../../dist/src/generation/preflight.js');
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
} = require('../../dist/src/generation/pilotAdmission.js');
const {
  LIVE_EXECUTION_STATEMENT,
  LIVE_PROVIDER_EXECUTION_GRANTED,
  createAdapterDriver,
  createRefusingDriver,
  describePilotSubmission,
  pilotSubmissionRequestView,
  resumePilotSubmission,
  runPilotSubmission,
} = require('../../dist/src/generation/submission.js');
const {readRetrievalState, classifyRecovery} = require('../../dist/src/generation/finalization.js');
const {RUNWAY_ENDPOINT_POLICY, TRANSPORT_POLICY_VERSION} = require('../../dist/src/generation/transport.js');
const {RETRY_POLICY} = require('../../dist/src/generation/retry.js');
const {resolveProviderDuration} = require('../../dist/src/generation/providers.js');
const {GENERATION_SCHEMA_VERSION, RUNWAY_API_VERSION, NORMALIZATION_VERSION} = require('../../dist/src/generation/types.js');

// Builds the shared generation runtime. `args` is the raw argv tail; projectId and
// workspaceRoot are resolved by the caller for its own bootstrapping/guards but are
// also re-derived here so the helpers are self-contained.
export function createRuntime({args, projectId, workspaceRoot, repoRoot}) {
  const arg = (name, fallback) => {
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : fallback;
  };
  const hasFlag = (name) => args.includes(`--${name}`);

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

  const jobs = () => jobsOrEmpty(loadContext().project);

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

  return {
    // bootstrap
    arg, hasFlag, projectId, workspaceRoot, repoRoot,
    // helpers
    fail, redactUrl, requireRunwayBaseUrl, loadContext, requirementOf, shotOf, jobs,
    jobsOrEmpty, persistJobs, outputSpecFor, statusSummary, loadSnapshot, estimateFor,
    requireJob, intakeReviewFor, transportStatus, providerFor, referenceFactsFor,
    pilotContextFor, pilotDiffRows, requirePilot,
    // dist imports the command-group modules read from `env`
    loadProject, DEFAULT_SCENE_REGISTRY, createProjectWriteBoundary, assertSafePath, ensureSafeDirectory,
    resolveProjectRelativePath, PREPRODUCTION_PATHS, readOptionalProjectJson, readProjectJson, writeProjectJson,
    validateAnnotations, validateAssetIntake, validateContinuity, validateCreativeBrief, validateJsonLyrics, parseLrcLyrics,
    validateStoryboard, styleCompatibilityForProject, GENERATION_PATHS, buildProviderRequest, checkGenerationPermission,
    compileGenerationPrompt, generationJobId, outputKindForRequirement, readContinuity, readJobDocument,
    readPermissionDocument, stageGenerationOutput, writeJobDocument, writePermissionRecords, OFFLINE_CAPABILITIES,
    RUNWAY_CAPABILITIES, createOfflineProvider, createRunwayProvider, createDenyingTransport, bindProviderOutput,
    expectedOutputKindForOperation, parseTaskDocument, OUTPUT_HOST_POLICIES, retrieveRemoteOutput, validateOutputUrl,
    clearRetrievalScratch, createScriptedDownloadTransport, createScriptedResolver, prepareReferenceInput, buildReferenceDataUri,
    createDeniedUploadAdapter, inspectReferenceImage, attemptHistoryOf, assertTaskIdConsistency, recordAttempt,
    retrievalBlocker, submissionBlocker, inspectVideoDeep, normalizeVideo, frameTimingPolicy, NORMALIZATION_PROFILE,
    sha256File, RUNWAY_PRICING_SNAPSHOT, estimateGenerationCost, validatePricingSnapshot, outputLongEdgeForJob,
    billableSecondsForJob, readLedger, summarizeLedger, reserveBudget, reconcileLedgerEntry, setProjectCeiling, unlockLedger,
    buildPreflight, PILOT_ADMISSION_PATHS, PILOT_ID_PATTERN, admissionOutputProfile, evaluatePilotAdmission, findAdmission,
    findAdmissionForJob, proposePilotAdmission, readPilotAdmissions, reviewPilotAdmission, revokePilotAdmission,
    LIVE_EXECUTION_STATEMENT, LIVE_PROVIDER_EXECUTION_GRANTED, createAdapterDriver, createRefusingDriver,
    describePilotSubmission, pilotSubmissionRequestView, resumePilotSubmission, runPilotSubmission, readRetrievalState,
    classifyRecovery, RUNWAY_ENDPOINT_POLICY, TRANSPORT_POLICY_VERSION, RETRY_POLICY, resolveProviderDuration,
    GENERATION_SCHEMA_VERSION, RUNWAY_API_VERSION, NORMALIZATION_VERSION,
  };
}
