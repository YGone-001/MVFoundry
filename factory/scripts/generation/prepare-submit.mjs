// Prepare, status, inspect, approve-request and submit-live subcommands, extracted
// from generation.mjs. All helpers and dist functions arrive through `env`; this
// module imports only the Node builtins it uses so the CLI surface stays identical.
import path from 'node:path';

// Sentinel returned when the given command is not part of this group.
export const UNHANDLED = {};

export function handle(command, env) {
  if (command === 'prepare') {
    const ctx = env.loadContext();
    const requirementId = env.arg('requirement');
    if (!requirementId) env.fail('--requirement is required');
    const requirement = env.requirementOf(ctx.storyboard, requirementId);
    if (requirement.status === 'approved' && requirement.fulfilledAssetId) {
      env.fail(`Requirement ${requirementId} is already fulfilled; prepare a generation job only for unresolved requirements`);
    }
    const providerId = env.arg('provider', 'offline-fixture');
    const provider =
      providerId === 'offline-fixture'
        ? env.createOfflineProvider({outputRoot: path.join(ctx.project.projectDir, env.GENERATION_PATHS.outputs), jobId: 'prepare'})
        : env.createRunwayProvider({
            transport: env.createDenyingTransport(),
            apiKey: process.env.RUNWAY_API_KEY ?? null,
            baseUrl: env.requireRunwayBaseUrl(),
          });
    const model = env.arg('model', provider.capabilities.models[0].id);
    const revision = Number(env.arg('revision', '1'));
    if (!Number.isInteger(revision) || revision < 1) env.fail('--revision must be a positive integer');
    const shot = env.shotOf(ctx.storyboard, requirement);
    if (!shot) env.fail(`Requirement ${requirementId} is not attached to a shot`);
    const output = env.outputSpecFor(ctx.project, requirement);
    const operation = output.kind === 'video' ? 'image-to-video' : 'text-to-image';
    const references = (shot.continuityIds ?? [])
      .map((id) => ctx.continuity?.entries.find((entry) => entry.id === id))
      .filter((entry) => entry && entry.referenceAssetId)
      .map((entry) => {
        const asset = ctx.project.config.assets.find((candidate) => candidate.id === entry.referenceAssetId);
        return asset ? {assetId: asset.id, role: 'reference', sha256: asset.sha256} : null;
      })
      .filter(Boolean);
    const seedValue = env.arg('seed');
    if (seedValue !== undefined) {
      const parsed = Number(seedValue);
      if (!Number.isInteger(parsed) || parsed < 0) env.fail('--seed must be a non-negative integer');
      output.seed = parsed;
    }
    const seed = {
      projectId: env.projectId,
      requirementId,
      storyboardRevision: ctx.storyboard.revision,
      requirementFingerprint: requirement.fingerprint,
      shotIds: [...requirement.shotIds],
      provider: provider.capabilities.provider,
      model,
      operation,
      output,
      continuityIds: [...requirement.continuityReferences],
      inputAssets: references,
    };
    const prompt = env.compileGenerationPrompt({
      project: ctx.project,
      brief: ctx.brief,
      shot,
      requirement,
      continuity: ctx.continuity,
      provider,
      model,
      output,
    });
    const jobId = env.generationJobId(seed, revision);
    const existing = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (existing) {
      console.log(JSON.stringify({projectId: env.projectId, jobId, duplicate: true, status: env.statusSummary(existing)}, null, 2));
      return 0;
    }
    const job = {
      schemaVersion: env.GENERATION_SCHEMA_VERSION,
      jobId,
      projectId: env.projectId,
      requirementId,
      storyboardRevision: ctx.storyboard.revision,
      requirementFingerprint: requirement.fingerprint,
      shotIds: [...requirement.shotIds],
      provider: seed.provider,
      operation,
      model,
      requestRevision: revision,
      prompt,
      output,
      continuityIds: seed.continuityIds,
      inputAssets: references,
      permission: {state: 'not-requested', recordPath: null},
      execution: {state: 'prepared', providerTaskId: null, attempts: 0, failure: null, lastTransition: new Date().toISOString()},
      result: {files: [], manifestPath: null, inspectedAt: null},
      review: {state: 'awaiting-review', notes: null, assetId: null},
    };
    const violations = provider.validate(env.buildProviderRequest({job, references: []}));
    const preparedJobs = env.jobsOrEmpty(ctx.project);
    preparedJobs.push(job);
    env.persistJobs(ctx.boundary, preparedJobs);
    console.log(JSON.stringify({
      projectId: env.projectId,
      job: env.statusSummary(job),
      capabilityViolations: violations,
      promptDraft: prompt.draft,
      output,
      note: 'Prepared only. Nothing was submitted and no credits were authorized.',
    }, null, 2));
    return violations.length === 0 ? 0 : 2;
  }

  if (command === 'status') {
    const ctx = env.loadContext();
    const jobId = env.arg('job');
    const all = env.jobsOrEmpty(ctx.project);
    const selected = jobId ? all.filter((job) => job.jobId === jobId) : all;
    if (jobId && selected.length === 0) env.fail(`Unknown job ${jobId}`);
    const stale = selected.filter((job) => {
      const requirement = ctx.storyboard.assetRequirements.find((entry) => entry.id === job.requirementId);
      return !requirement || requirement.fingerprint !== job.requirementFingerprint;
    });
    console.log(JSON.stringify({
      projectId: env.projectId,
      storyboardRevision: ctx.storyboard.revision,
      renderReady: ctx.storyboard.renderReady,
      jobs: selected.map(env.statusSummary),
      staleJobs: stale.map((job) => job.jobId),
      blockers: [
        ...(ctx.storyboard.missingAssetRequirements.length > 0
          ? [`missing requirements: ${ctx.storyboard.missingAssetRequirements.join(', ')}`]
          : []),
        ...(stale.length > 0 ? [`stale jobs: ${stale.map((job) => job.jobId).join(', ')}`] : []),
      ],
      liveExecution: 'NOT_GRANTED',
    }, null, 2));
    return stale.length > 0 || !ctx.storyboard.renderReady ? 2 : 0;
  }

  if (command === 'inspect') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const job = env.jobs().find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    console.log(JSON.stringify({projectId: env.projectId, job: env.statusSummary(job), prompt: job.prompt, output: job.output, result: job.result}, null, 2));
    return 0;
  }

  if (command === 'approve-request') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    const authorization = env.arg('authorization');
    if (!['authorized-for-simulation', 'denied'].includes(authorization)) {
      env.fail('--authorization must be authorized-for-simulation or denied in this phase; authorized-live is not available');
    }
    const maxSpend = Number(env.arg('max-spend'));
    if (!Number.isFinite(maxSpend) || maxSpend < 0) env.fail('--max-spend must be a non-negative number');
    const maxSubmissions = Number(env.arg('max-submissions', '1'));
    if (!Number.isInteger(maxSubmissions) || maxSubmissions < 1) env.fail('--max-submissions must be a positive integer');
    const notes = env.arg('notes');
    if (!notes) env.fail('--notes is required: record the authorization review');
    const requirement = ctx.storyboard.assetRequirements.find((entry) => entry.id === job.requirementId);
    if (!requirement) env.fail(`Job ${jobId} references unknown requirement ${job.requirementId}`);
    if (requirement.fingerprint !== job.requirementFingerprint) {
      env.fail('Requirement changed since the job was prepared; prepare a new job instead of authorizing a stale one');
    }
    const record = {
      schemaVersion: 1,
      projectId: env.projectId,
      jobId,
      provider: job.provider,
      model: job.model,
      operation: job.operation,
      inputAssetIds: job.inputAssets.map((asset) => asset.assetId),
      uploadsPrivateAssets: env.hasFlag('uploads-private'),
      maxSpendUsd: maxSpend,
      maxCredits: null,
      maxSubmissions,
      authorization,
      reviewNotes: notes,
      authorizationRevision: job.requestRevision,
    };
    const records = env.readPermissionDocument(ctx.project).filter((entry) => entry.jobId !== jobId);
    records.push(record);
    env.writePermissionRecords(ctx.boundary, env.projectId, records);
    const updated = {
      ...job,
      permission: {state: authorization === 'denied' ? 'denied' : 'authorized', recordPath: `${env.GENERATION_PATHS.permissions}#${jobId}`},
      execution: {...job.execution, state: 'awaiting-authorization', lastTransition: new Date().toISOString()},
    };
    const all = env.jobsOrEmpty(ctx.project).filter((entry) => entry.jobId !== jobId);
    all.push(updated);
    env.persistJobs(ctx.boundary, all);
    console.log(JSON.stringify({projectId: env.projectId, jobId, authorization, maxSpendUsd: maxSpend, maxSubmissions, uploadsPrivateAssets: record.uploadsPrivateAssets, note: 'Authorization applies to this job only; live execution remains NOT_GRANTED.'}, null, 2));
    return 0;
  }

  if (command === 'submit-live') {
    env.fail('LIVE_PROVIDER_EXECUTION = NOT_GRANTED: no live provider request may be made in this phase');
  }

  return UNHANDLED;
}
