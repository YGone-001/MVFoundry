// run-offline and resume subcommands (execution lifecycle), extracted from
// generation.mjs. All helpers and dist functions arrive through `env`; this module
// imports only the Node builtins it uses so the offline CLI behaviour is unchanged.
import path from 'node:path';
import {readFileSync} from 'node:fs';

// Sentinel returned when the given command is not part of this group.
export const UNHANDLED = {};

export function handle(command, env) {
  if (command === 'run-offline') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    if (job.provider !== 'offline-fixture') {
      env.fail(`Job ${jobId} uses provider ${job.provider}; run-offline only executes the offline fixture provider`);
    }
    const requirement = ctx.storyboard.assetRequirements.find((entry) => entry.id === job.requirementId);
    if (!requirement) env.fail(`Job ${jobId} references unknown requirement ${job.requirementId}`);
    const stale = requirement.fingerprint !== job.requirementFingerprint;
    const record = env.readPermissionDocument(ctx.project).find((entry) => entry.jobId === jobId) ?? null;
    const provider = env.createOfflineProvider({
      outputRoot: path.join(ctx.project.projectDir, env.GENERATION_PATHS.outputs),
      jobId,
    });
    const decision = env.checkGenerationPermission({
      job,
      record,
      provider,
      networkEnabled: true,
      credentialsPresent: true,
      requirementStale: stale,
      uploadsPrivateAssets: job.inputAssets.length > 0,
      attemptsUsed: job.execution.attempts,
      live: false,
    });
    if (!decision.allowed) env.fail(`Generation blocked: ${decision.blockers.join('; ')}`);
    const rights = env.arg('rights', 'Synthetic offline test output generated locally; no third-party rights');
    const request = env.buildProviderRequest({
      job,
      references: job.inputAssets.map((asset) => ({
        assetId: asset.assetId,
        path: asset.assetId,
        sha256: asset.sha256,
      })),
    });
    const violations = provider.validate(request);
    if (violations.length > 0) env.fail(`Provider rejected the request: ${violations.map((entry) => entry.message).join('; ')}`);
    const submitted = provider.submit(request);
    return submitted.then(async (result) => {
      const output = await provider.retrieve(result.taskId, {
        jobId,
        operation: job.operation,
        outputKind: job.output.kind,
      });
      const local = output.files.filter((file) => file.source === 'local');
      if (local.length !== 1) env.fail('Offline provider must return exactly one local output file');
      const staged = env.stageGenerationOutput({
        project: ctx.project,
        boundary: ctx.boundary,
        job: {...job, execution: {...job.execution, providerTaskId: result.taskId}, result: {files: [{kind: local[0].kind, path: local[0].location, sha256: '', bytes: local[0].bytes ?? 0, marker: 'synthetic-offline-test-output'}], manifestPath: null, inspectedAt: null}},
        provider,
        sourceFile: local[0].location,
        requirement,
        requirements: ctx.storyboard.assetRequirements,
        rights,
        replaceApproved: env.hasFlag('replace-approved')
          ? {authorized: true, reason: env.arg('reason', '')}
          : null,
      });
      const updated = {
        ...job,
        execution: {
          ...job.execution,
          state: 'awaiting-review',
          providerTaskId: result.taskId,
          attempts: job.execution.attempts + 1,
          failure: null,
          lastTransition: new Date().toISOString(),
        },
        result: {
          files: [{kind: local[0].kind, path: staged.record.path, sha256: staged.record.sha256, bytes: staged.record.fileSizeBytes, marker: 'synthetic-offline-test-output'}],
          manifestPath: path.relative(ctx.project.projectDir, staged.manifestPath).split(path.sep).join('/'),
          inspectedAt: new Date().toISOString(),
        },
        review: {state: 'awaiting-review', notes: null, assetId: staged.record.assetId},
      };
      const all = env.jobsOrEmpty(ctx.project).filter((entry) => entry.jobId !== jobId);
      all.push(updated);
      env.persistJobs(ctx.boundary, all);
      console.log(JSON.stringify({
        projectId: env.projectId,
        jobId,
        provider: job.provider,
        outputKind: local[0].kind,
        staged: {path: staged.record.path, sha256: staged.record.sha256, bytes: staged.record.fileSizeBytes},
        technical: staged.technical,
        intake: {requirementId: requirement.id, assetId: staged.record.assetId, review: staged.record.review},
        note: 'Output is synthetic-offline-test-output, not AI-generated. It stays pending until review.',
      }, null, 2));
      return 0;
    });
  }

  if (command === 'resume') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    if (job.provider !== 'runway') env.fail(`Job ${jobId} uses provider ${job.provider}; resume drives the simulated Runway lifecycle only`);
    const fixturesPath = env.arg('fixtures');
    if (!fixturesPath) env.fail('--fixtures is required: simulations replay recorded responses, never a live endpoint');
    const fixtures = JSON.parse(readFileSync(env.resolveProjectRelativePath(ctx.project.projectDir, fixturesPath, {engineRoot: env.repoRoot}), 'utf8'));
    const responses = Array.isArray(fixtures.responses) ? fixtures.responses : [];
    if (responses.length === 0) env.fail('Fixture transport has no recorded responses');
    let cursor = 0;
    let lastRequest = null;
    let submitPath = null;
    const transport = async (request) => {
      lastRequest = request;
      const scripted = responses[cursor];
      if (!scripted) throw new Error('simulated transport exhausted its recorded responses');
      cursor += 1;
      if (scripted.timeout === true) {
        const error = new Error('simulated network timeout after submission');
        error.unknownSubmission = true;
        throw error;
      }
      return {status: scripted.status, headers: scripted.headers ?? {}, body: JSON.stringify(scripted.body ?? {})};
    };
    const provider = env.createRunwayProvider({
      transport,
      apiKey: 'simulation-key-never-live',
      baseUrl: env.requireRunwayBaseUrl(),
    });
    const requirement = ctx.storyboard.assetRequirements.find((entry) => entry.id === job.requirementId);
    if (!requirement) env.fail(`Job ${jobId} references unknown requirement ${job.requirementId}`);
    if (requirement.fingerprint !== job.requirementFingerprint) {
      env.fail('Requirement changed since the job was prepared; the recorded job is stale');
    }
    const record = env.readPermissionDocument(ctx.project).find((entry) => entry.jobId === jobId) ?? null;
    const alreadyBound = job.execution.providerTaskId !== null;
    const decision = env.checkGenerationPermission({
      job,
      record,
      provider,
      networkEnabled: true,
      credentialsPresent: true,
      requirementStale: false,
      uploadsPrivateAssets: job.inputAssets.length > 0,
      // Resuming a task that already exists consumes no new submission budget.
      attemptsUsed: alreadyBound ? 0 : job.execution.attempts,
      live: false,
    });
    if (!decision.allowed) env.fail(`Simulated lifecycle blocked: ${decision.blockers.join('; ')}`);
    if (job.permission.state !== 'authorized') env.fail('Job must be authorized for simulation first');
    if (job.execution.state === 'unknown-submission-state' && !job.execution.providerTaskId) {
      env.fail('Previous submission has an unknown provider task id; reconcile it before resuming');
    }
    const request = env.buildProviderRequest({
      job,
      references: job.inputAssets.map((asset) => ({assetId: asset.assetId, path: asset.assetId, sha256: asset.sha256})),
    });
    const violations = provider.validate(request);
    if (violations.length > 0) env.fail(`Runway capability validation failed: ${violations.map((entry) => entry.message).join('; ')}`);
    const markUnknown = (message) => {
      const unknown = env.recordAttempt({
        ...job,
        execution: {
          ...job.execution,
          state: 'unknown-submission-state',
          providerTaskId: null,
          attempts: job.execution.attempts + 1,
          failure: message,
          failureKind: 'submission',
          lastTransition: new Date().toISOString(),
        },
      }, {phase: 'submit', outcome: 'unknown', providerTaskId: null, message});
      const all = env.jobsOrEmpty(ctx.project).filter((entry) => entry.jobId !== jobId);
      all.push(unknown);
      env.persistJobs(ctx.boundary, all);
    };
    const persistExecution = (next) => {
      const all = env.jobsOrEmpty(ctx.project).filter((entry) => entry.jobId !== jobId);
      all.push(next);
      env.persistJobs(ctx.boundary, all);
    };
    submitPath = job.operation === 'text-to-image' ? '/v1/text_to_image' : '/v1/image_to_video';
    const submitBlocker = alreadyBound ? null : env.submissionBlocker(job);
    if (submitBlocker) env.fail(`Submission blocked: ${submitBlocker}`);
    const submitted = alreadyBound
      ? Promise.resolve({taskId: job.execution.providerTaskId, state: 'submitted'})
      : provider.submit(request).catch((error) => {
          if (error && error.unknownSubmission) {
            markUnknown(error.message);
            env.fail(`Submission state is unknown (${error.message}); the job is parked as unknown-submission-state and must be reconciled before any retry`);
          }
          env.fail(error instanceof Error ? error.message : String(error));
        });
    return submitted.then(async (submission) => {
      env.assertTaskIdConsistency(job, submission.taskId);
      if (!alreadyBound) {
        // The task id is durable before anything else happens: a crash after this
        // point resumes status and retrieval instead of resubmitting.
        persistExecution(env.recordAttempt({
          ...job,
          execution: {
            ...job.execution,
            state: 'submitted',
            providerTaskId: submission.taskId,
            attempts: job.execution.attempts + 1,
            failure: null,
            failureKind: null,
            lastTransition: new Date().toISOString(),
          },
        }, {phase: 'submit', outcome: 'submitted', providerTaskId: submission.taskId, message: null}));
      }
      let status = await provider.status(submission.taskId);
      let guard = 0;
      while (status.state === 'queued' || status.state === 'running') {
        if (guard >= 20) env.fail('Simulated polling exceeded its bounded retry budget');
        status = await provider.status(submission.taskId);
        guard += 1;
      }
      const transcript = {
        provider: 'runway',
        apiVersion: env.RUNWAY_API_VERSION,
        authorizationHeaderRedacted: true,
        submitPath,
        lastRequestPath: lastRequest ? new URL(lastRequest.url).pathname : null,
        taskId: submission.taskId,
        resumedExistingTask: alreadyBound,
        states: ['submitted', 'running', status.state],
        outputUrl: status.outputUrl ? env.redactUrl(status.outputUrl) : null,
        outputUrlCount: status.outputUrls.length,
        notes: [
          'Replayed through an injected fake transport; no live endpoint was contacted.',
          `Contract pinned at X-Runway-Version ${env.RUNWAY_API_VERSION}.`,
          'Signed query parameters are never recorded.',
        ],
      };
      const current = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId) ?? job;
      const updated = {
        ...current,
        execution: {
          ...current.execution,
          state: status.state === 'succeeded' ? 'succeeded' : status.state === 'failed' ? 'failed' : current.execution.state,
          providerTaskId: submission.taskId,
          failure: status.failure,
          failureKind: status.state === 'failed' ? 'generation' : null,
          lastTransition: new Date().toISOString(),
        },
        result: {
          ...current.result,
          files: [],
          derived: null,
          inspectedAt: new Date().toISOString(),
        },
      };
      persistExecution(env.recordAttempt(updated, {
        phase: 'status',
        outcome: status.state === 'succeeded' ? 'succeeded' : status.state === 'failed' ? 'failed' : status.state === 'canceled' ? 'canceled' : 'succeeded',
        providerTaskId: submission.taskId,
        message: status.failure,
      }));
      env.writeProjectJson(
        ctx.boundary,
        `${env.GENERATION_PATHS.reports}/${jobId}-simulation.json`,
        transcript,
      );
      console.log(JSON.stringify({projectId: env.projectId, jobId, simulated: transcript, note: 'Simulated lifecycle only; no media was produced by this provider.'}, null, 2));
      return status.state === 'succeeded' ? 0 : 1;
    });
  }

  return UNHANDLED;
}
