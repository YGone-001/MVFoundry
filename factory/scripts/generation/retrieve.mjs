// inspect-output, prepare-references, validate-response and retrieve/resume-retrieval
// subcommands, extracted from generation.mjs. Helpers and dist functions arrive
// through `env`; this module imports only the Node builtins it uses.
import path from 'node:path';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

// Sentinel returned when the given command is not part of this group.
export const UNHANDLED = {};

export function handle(command, env) {
  if (command === 'inspect-output') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    const expected = env.expectedOutputKindForOperation(job.operation);
    console.log(JSON.stringify({
      projectId: env.projectId,
      jobId,
      provider: job.provider,
      model: job.model,
      operation: job.operation,
      declaredOutputKind: job.output.kind,
      operationOutputKind: expected,
      contractConsistent: job.output.kind === expected,
      execution: job.execution.state,
      providerTaskId: job.execution.providerTaskId,
      attempts: job.execution.attempts,
      attemptHistory: env.attemptHistoryOf(job),
      failureKind: job.execution.failureKind ?? null,
      failure: job.execution.failure,
      retrievalBlocker: env.retrievalBlocker(job),
      submissionBlocker: env.submissionBlocker(job),
      resultFiles: job.result.files,
      derived: job.result.derived ?? null,
      review: job.review.state,
      note: 'Output kind is bound to the job operation; a mismatch is a contract violation, not a variant.',
    }, null, 2));
    return job.output.kind === expected ? 0 : 2;
  }

  if (command === 'prepare-references') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    if (job.inputAssets.length === 0) {
      console.log(JSON.stringify({projectId: env.projectId, jobId, references: [], note: 'This job declares no reference inputs.'}, null, 2));
      return 0;
    }
    const disclosure = env.hasFlag('authorize-disclosure') ? 'authorized-for-simulation' : 'not-authorized';
    const provider = job.provider === 'runway'
      ? env.createRunwayProvider({
          transport: env.createDenyingTransport(),
          apiKey: process.env.RUNWAY_API_KEY ?? null,
          baseUrl: env.requireRunwayBaseUrl(),
        })
      : env.createOfflineProvider({outputRoot: path.join(ctx.project.projectDir, env.GENERATION_PATHS.outputs), jobId});
    const model = provider.capabilities.models.find((entry) => entry.id === job.model);
    const prepared = job.inputAssets.map((asset) => env.prepareReferenceInput({
      project: ctx.project,
      assetId: asset.assetId,
      expectedSha256: asset.sha256,
      provider: job.provider,
      model: job.model,
      maxReferences: model ? model.maxReferences : 0,
      disclosure,
      engineRoot: env.repoRoot,
    }));
    const payloads = prepared.map((entry) => {
      if (entry.blockers.length > 0) return null;
      const dataUri = env.buildReferenceDataUri({project: ctx.project, prepared: entry, purpose: 'simulation'});
      return {
        assetId: entry.assetId,
        characters: dataUri.length,
        sha256: createHash('sha256').update(dataUri).digest('hex'),
      };
    });
    env.writeProjectJson(ctx.boundary, `${env.GENERATION_PATHS.reports}/${jobId}-references.json`, {
      schemaVersion: 1,
      projectId: env.projectId,
      jobId,
      disclosure,
      prepared,
      note: 'Reference payloads are never written to disk or printed. Only lengths and hashes are recorded.',
    });
    console.log(JSON.stringify({
      projectId: env.projectId,
      jobId,
      provider: job.provider,
      model: job.model,
      disclosure,
      uploadAdapter: env.createDeniedUploadAdapter().transport,
      references: prepared,
      payloads,
      note: disclosure === 'not-authorized'
        ? 'Local approval is not disclosure consent. Re-run with --authorize-disclosure to prepare a bounded payload for simulation.'
        : 'Simulation payload prepared in memory only; PRIVATE_REFERENCE_UPLOAD = NOT_GRANTED.',
    }, null, 2));
    return prepared.every((entry) => entry.blockers.length === 0) ? 0 : 2;
  }

  if (command === 'validate-response') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const responseArg = env.arg('response');
    if (!responseArg) env.fail('--response is required: a recorded provider response document');
    const ctx = env.loadContext();
    const job = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    const recorded = JSON.parse(readFileSync(env.resolveProjectRelativePath(ctx.project.projectDir, responseArg, {engineRoot: env.repoRoot}), 'utf8'));
    const taskId = typeof recorded.taskId === 'string' ? recorded.taskId : job.execution.providerTaskId;
    if (!taskId) env.fail('No task id is available: record one in the response document or bind the job first');
    const body = recorded.body ?? (Array.isArray(recorded.tasks) ? recorded.tasks[0]?.body : null) ?? recorded;
    const transport = async () => ({status: 200, headers: {}, body: JSON.stringify(body)});
    const provider = env.createRunwayProvider({transport, apiKey: 'simulation-key-never-live', baseUrl: env.requireRunwayBaseUrl()});
    return provider.retrieve(taskId, {jobId, operation: job.operation, outputKind: job.output.kind})
      .then((output) => {
        const bound = env.bindProviderOutput({job: {...job, execution: {...job.execution, providerTaskId: taskId}}, output});
        const policy = env.OUTPUT_HOST_POLICIES[job.provider];
        const url = bound.file.source === 'https' ? env.validateOutputUrl(bound.file.location, policy) : null;
        console.log(JSON.stringify({
          projectId: env.projectId,
          jobId,
          accepted: true,
          kind: bound.kind,
          providerTaskId: bound.providerTaskId,
          selectionPolicy: bound.selectionPolicy,
          source: url ? {host: url.hostname, path: url.pathname, queryParameters: url.queryParameters} : {local: true},
          note: 'Recorded response validated through the real adapter mapping. No request was made.',
        }, null, 2));
        return 0;
      })
      .catch((error) => {
        console.log(JSON.stringify({projectId: env.projectId, jobId, accepted: false, reason: error instanceof Error ? error.message : String(error)}, null, 2));
        return 1;
      });
  }

  if (command === 'retrieve' || command === 'resume-retrieval') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const fixtureArg = env.arg('fixture', env.arg('fixtures'));
    if (!fixtureArg) env.fail('--fixture is required: retrieval replays a recorded fixture, never a live endpoint');
    const ctx = env.loadContext();
    const job = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    const blocked = env.retrievalBlocker(job);
    if (blocked) env.fail(`Retrieval blocked: ${blocked}`);
    const taskId = job.execution.providerTaskId;
    const fixture = JSON.parse(readFileSync(env.resolveProjectRelativePath(ctx.project.projectDir, fixtureArg, {engineRoot: env.repoRoot}), 'utf8'));
    const taskResponses = Array.isArray(fixture.tasks) ? fixture.tasks : [fixture.task];
    if (taskResponses.length === 0 || !taskResponses[0]) env.fail('Fixture declares no task response');
    let taskCursor = 0;
    const taskTransport = async () => {
      const entry = taskResponses[Math.min(taskCursor, taskResponses.length - 1)];
      taskCursor += 1;
      return {status: entry.status ?? 200, headers: entry.headers ?? {}, body: JSON.stringify(entry.body ?? {})};
    };
    const downloadScript = fixture.download;
    if (!downloadScript || !Array.isArray(downloadScript.steps) || downloadScript.steps.length === 0) {
      env.fail('Fixture declares no download script');
    }
    const policy = env.OUTPUT_HOST_POLICIES[job.provider];
    if (!policy) env.fail(`Provider ${job.provider} has no output host policy`);
    if (command === 'resume-retrieval') {
      const cleared = env.clearRetrievalScratch(ctx.boundary, jobId);
      console.error(`Resumed retrieval for ${jobId}; cleared task-owned scratch: ${cleared}`);
    }
    const maxBytesArg = env.arg('max-bytes');
    let effectivePolicy = policy;
    if (maxBytesArg !== undefined) {
      const requested = Number(maxBytesArg);
      if (!Number.isInteger(requested) || requested <= 0) env.fail('--max-bytes must be a positive integer');
      if (requested > policy.maxBytes) {
        env.fail(`--max-bytes may only tighten the ${policy.maxBytes} byte provider limit, never raise it`);
      }
      effectivePolicy = {...policy, maxBytes: requested};
    }
    const scripted = env.createScriptedDownloadTransport(downloadScript, (relative) =>
      readFileSync(env.resolveProjectRelativePath(ctx.project.projectDir, relative, {engineRoot: env.repoRoot})));
    const resolver = env.createScriptedResolver(downloadScript);
    const provider = env.createRunwayProvider({transport: taskTransport, apiKey: 'simulation-key-never-live', baseUrl: env.requireRunwayBaseUrl()});
    const rights = env.arg('rights', 'Simulated provider output; synthetic fixture bytes, no third-party rights');
    const extension = job.output.kind === 'video' ? 'mp4' : 'png';
    const destination = env.arg('out', `${env.GENERATION_PATHS.outputs}/${jobId}/${jobId}-provider.${extension}`);

    const attempt = async (retriesLeft) => {
      const output = await provider.retrieve(taskId, {
        jobId,
        operation: job.operation,
        outputKind: job.output.kind,
      });
      const bound = env.bindProviderOutput({job, output});
      if (bound.file.source !== 'https') env.fail('Simulated retrieval requires an HTTPS provider location');
      const validated = env.validateOutputUrl(bound.file.location, effectivePolicy);
      env.ensureSafeDirectory(ctx.boundary, path.dirname(path.join(ctx.project.projectDir, destination)), 'project');
      env.assertSafePath(ctx.boundary, path.join(ctx.project.projectDir, destination), {expect: 'file', subtree: 'project'});
      try {
        return await env.retrieveRemoteOutput({
          boundary: ctx.boundary,
          jobId,
          providerTaskId: bound.providerTaskId,
          kind: bound.kind,
          url: bound.file.location,
          policy: effectivePolicy,
          transport: scripted.transport,
          resolver,
          targetRelativePath: destination,
        });
      } catch (error) {
        const recoverable = error && error.recoverable === true;
        if (recoverable && retriesLeft > 0 && taskResponses.length > 1) {
          console.error(`Recoverable retrieval failure (${error.code}); re-querying task ${taskId} for a fresh URL`);
          return attempt(retriesLeft - 1);
        }
        throw error;
      }
    };

    return attempt(1).then((result) => {
      const updated = {
        ...job,
        execution: {
          ...job.execution,
          state: 'output-retrieved',
          failure: null,
          failureKind: null,
          lastTransition: new Date().toISOString(),
        },
        result: {
          files: [{
            kind: job.output.kind,
            path: result.record.storedPath,
            sha256: result.record.sha256,
            bytes: result.record.bytes,
            marker: 'provider-output',
          }],
          derived: null,
          manifestPath: job.result.manifestPath,
          inspectedAt: new Date().toISOString(),
        },
      };
      const all = env.jobsOrEmpty(ctx.project).filter((entry) => entry.jobId !== jobId);
      all.push(updated);
      env.persistJobs(ctx.boundary, all);
      env.writeProjectJson(ctx.boundary, `${env.GENERATION_PATHS.reports}/${jobId}-retrieval.json`, {
        schemaVersion: 1,
        projectId: env.projectId,
        jobId,
        rights,
        record: result.record,
        requestedUrls: scripted.requestedUrls.map((value) => {
          try {
            const parsed = new URL(value);
            return `${parsed.origin}${parsed.pathname}`;
          } catch {
            return '<invalid-url>';
          }
        }),
        note: 'Signed query parameters are never recorded. Bytes came from a recorded fixture through an injected transport.',
      });
      console.log(JSON.stringify({
        projectId: env.projectId,
        jobId,
        retrieved: true,
        kind: job.output.kind,
        stored: result.record.storedPath,
        sha256: result.record.sha256,
        bytes: result.record.bytes,
        contentType: result.record.contentType,
        source: result.record.source,
        redirects: result.record.redirects,
        note: 'Bytes were replayed from a fixture; no provider was contacted.',
      }, null, 2));
      return 0;
    });
  }

  return UNHANDLED;
}
