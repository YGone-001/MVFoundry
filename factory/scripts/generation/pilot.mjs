// Pilot admission and one-shot submission subcommands, extracted from generation.mjs.
// These are the highest-stakes commands (admission, reveal, one-shot execution and
// offline simulation). All helpers and dist functions arrive through `env`; this
// module imports only the Node builtins it uses so the CLI surface stays identical.
import path from 'node:path';
import {readFileSync} from 'node:fs';

// Sentinel returned when the given command is not part of this group.
export const UNHANDLED = {};

export function handle(command, env) {
  if (command === 'pilot-propose') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const pilotId = env.arg('pilot');
    if (!pilotId) env.fail('--pilot is required: a pilot admission is always named explicitly');
    if (!env.PILOT_ID_PATTERN.test(pilotId)) {
      env.fail('--pilot must be lowercase letters, digits and hyphens (3-64 chars)');
    }
    const notes = env.arg('notes');
    if (!notes) env.fail('--notes is required: record the review that led to this proposal');
    const ctx = env.loadContext();
    const job = env.requireJob(ctx, jobId);
    if (job.provider !== 'runway') {
      env.fail(`Job ${jobId} uses provider ${job.provider}; a pilot admission targets the external provider only`);
    }
    const requirement = ctx.storyboard.assetRequirements.find((entry) => entry.id === job.requirementId);
    if (!requirement) env.fail(`Job ${jobId} references unknown requirement ${job.requirementId}`);
    if (requirement.fingerprint !== job.requirementFingerprint) {
      env.fail('Requirement changed since the job was prepared; prepare a new job instead of admitting a stale one');
    }
    if (ctx.storyboard.status !== 'approved') {
      env.fail(`Storyboard revision ${ctx.storyboard.revision} is ${ctx.storyboard.status}; approve it before proposing a pilot`);
    }
    const record = env.readPermissionDocument(ctx.project).find((entry) => entry.jobId === jobId) ?? null;
    if (!record) env.fail(`No permission record exists for job ${jobId}; run approve-request first`);
    if (record.authorization === 'denied') env.fail(`The permission record for ${jobId} is denied`);
    const pricing = env.loadSnapshot(ctx);
    const estimate = env.estimateFor(job, pricing);
    if (!estimate.ok) env.fail(`Cannot admit a job without a supported cost estimate: ${estimate.code} ${estimate.message}`);
    const currentEstimate = estimate.estimate.estimatedUsd;
    const maxEstimatedRaw = env.arg('max-estimated-cost');
    const maxEstimatedCostUsd = maxEstimatedRaw === undefined ? currentEstimate : Number(maxEstimatedRaw);
    if (!Number.isFinite(maxEstimatedCostUsd) || maxEstimatedCostUsd < 0) {
      env.fail('--max-estimated-cost must be a non-negative number');
    }
    if (maxEstimatedCostUsd + 1e-9 < currentEstimate) {
      env.fail(`--max-estimated-cost ${maxEstimatedCostUsd} is below the current estimate ${currentEstimate}`);
    }
    const ceilingRaw = env.arg('spend-ceiling');
    const spendCeiling = ceilingRaw === undefined ? record.maxSpendUsd : Number(ceilingRaw);
    if (!Number.isFinite(spendCeiling) || spendCeiling < 0) env.fail('--spend-ceiling must be a non-negative number');
    if (spendCeiling > record.maxSpendUsd + 1e-9) {
      env.fail(`--spend-ceiling ${spendCeiling} cannot exceed the per-job authorization of ${record.maxSpendUsd}`);
    }
    if (spendCeiling + 1e-9 < currentEstimate) {
      env.fail(`--spend-ceiling ${spendCeiling} is below the current estimate ${currentEstimate}`);
    }
    const now = new Date();
    const expiresInHours = Number(env.arg('expires-in-hours', '24'));
    if (!Number.isFinite(expiresInHours) || expiresInHours <= 0) env.fail('--expires-in-hours must be a positive number');
    const expiresAt = env.arg('expires-at') ?? new Date(now.getTime() + expiresInHours * 3_600_000).toISOString();
    if (Number.isNaN(Date.parse(expiresAt))) env.fail('--expires-at must be an ISO 8601 timestamp');
    if (Date.parse(expiresAt) <= now.getTime()) env.fail('--expires-at must be in the future');
    const uploadList = String(env.arg('upload', '') ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    for (const assetId of uploadList) {
      if (!job.inputAssets.some((asset) => asset.assetId === assetId)) {
        env.fail(`--upload names ${assetId}, which is not a reference of job ${jobId}`);
      }
    }
    const document = env.readPilotAdmissions(ctx.project);
    const admission = {
      schemaVersion: 1,
      admissionRevision: 1,
      pilotId,
      projectId: env.projectId,
      jobId,
      requirementId: job.requirementId,
      requirementFingerprint: job.requirementFingerprint,
      storyboardRevision: ctx.storyboard.revision,
      provider: job.provider,
      model: job.model,
      operation: job.operation,
      output: env.admissionOutputProfile(job),
      pricing: {pricingVersion: pricing.pricingVersion, snapshotSha256: pricing.snapshotSha256},
      maxEstimatedCostUsd,
      authorizedSpendCeilingUsd: spendCeiling,
      maxSubmissions: 1,
      references: job.inputAssets.map((asset) => ({
        assetId: asset.assetId,
        sha256: asset.sha256,
        uploadAuthorized: uploadList.includes(asset.assetId),
      })),
      approvalState: 'proposed',
      approval: {reviewedAt: null, notes: ''},
      createdAt: now.toISOString(),
      expiresAt,
      consumption: {state: 'unconsumed', submissionKey: null, consumedAt: null, providerTaskId: null, note: null},
      operatorNotes: notes,
    };
    env.proposePilotAdmission({boundary: ctx.boundary, document, admission});
    console.log(JSON.stringify({
      projectId: env.projectId,
      jobId,
      pilotId,
      path: env.PILOT_ADMISSION_PATHS.document,
      admission,
      note: 'Proposed only. It authorizes nothing until it is reviewed, and live execution remains NOT_GRANTED.',
    }, null, 2));
    return 0;
  }

  if (command === 'pilot-diff' || command === 'pilot-validate' || command === 'pilot-review' ||
      command === 'pilot-revoke' || command === 'pilot-inspect' || command === 'pilot-request') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required: every pilot command names exactly one job');
    const ctx = env.loadContext();
    const job = env.requireJob(ctx, jobId);
    const admission = env.requirePilot(ctx, jobId);
    const rows = env.pilotDiffRows(ctx, job, admission);
    const mismatches = rows.filter((row) => !row.match);

    if (command === 'pilot-diff') {
      const pilot = env.pilotContextFor(ctx, job, {admission, authorizeDisclosure: env.hasFlag('authorize-disclosure')});
      console.log(JSON.stringify({
        projectId: env.projectId,
        jobId,
        pilotId: admission.pilotId,
        identical: mismatches.length === 0,
        rows: [...rows, {
          field: 'pricing',
          admitted: admission.pricing,
          current: {pricingVersion: pilot.pricing.pricingVersion, snapshotSha256: pilot.pricing.snapshotSha256},
          match: pilot.evaluation.pricingCurrent,
        }, {
          field: 'estimatedCost',
          admitted: admission.maxEstimatedCostUsd,
          current: pilot.evaluation.estimatedUsd,
          match: pilot.evaluation.estimatedUsd !== null && pilot.evaluation.estimatedUsd <= admission.maxEstimatedCostUsd + 1e-9,
        }, {
          field: 'referenceUploadAuthorized',
          admitted: admission.references.filter((entry) => entry.uploadAuthorized).map((entry) => entry.assetId),
          current: pilot.references.filter((entry) => entry.blockers.length === 0).map((entry) => entry.assetId),
          match: pilot.evaluation.referencesAuthorized,
        }],
        mismatches: mismatches.map((row) => row.field),
        note: 'A diff is read-only. Nothing is authorized, consumed or sent.',
      }, null, 2));
      return mismatches.length === 0 ? 0 : 2;
    }

    if (command === 'pilot-validate') {
      const pilot = env.pilotContextFor(ctx, job, {admission, authorizeDisclosure: env.hasFlag('authorize-disclosure')});
      console.log(JSON.stringify({
        projectId: env.projectId,
        jobId,
        pilotId: admission.pilotId,
        status: pilot.evaluation.status,
        refusalCode: pilot.evaluation.refusalCode,
        expired: pilot.evaluation.expired,
        expiresAt: pilot.evaluation.expiresAt,
        consumptionState: pilot.evaluation.consumptionState,
        bindingMismatches: mismatches.map((row) => row.field),
        checks: pilot.evaluation.checks,
        blockers: pilot.evaluation.blockers,
        liveExecutionAuthorization: 'NOT_GRANTED',
        submissionAuthorized: false,
        note: 'ADMITTED_FOR_PILOT is a policy scope, not a live authorization. Live execution remains NOT_GRANTED.',
      }, null, 2));
      return pilot.evaluation.status === 'ADMITTED_FOR_PILOT' ? 0 : 2;
    }

    if (command === 'pilot-review') {
      const decision = env.arg('decision');
      if (!['approve', 'deny'].includes(decision)) env.fail('--decision must be approve or deny');
      const notes = env.arg('notes');
      if (!notes) env.fail('--notes is required: record the review behind this decision');
      if (mismatches.length > 0) {
        env.fail(`Refusing to review a mismatched admission: ${mismatches.map((row) => row.field).join(', ')}`);
      }
      if (decision === 'approve') {
        const pilot = env.pilotContextFor(ctx, job, {admission, authorizeDisclosure: env.hasFlag('authorize-disclosure')});
        const blockingChecks = pilot.evaluation.checks.filter(
          (check) => !check.ok && !['approval-state', 'consumption-state', 'credentials', 'transport'].includes(check.id),
        );
        if (blockingChecks.length > 0) {
          env.fail(`Refusing to approve: ${blockingChecks.map((check) => `${check.id} (${check.detail})`).join('; ')}`);
        }
      }
      env.reviewPilotAdmission({boundary: ctx.boundary, document: env.readPilotAdmissions(ctx.project), pilotId: admission.pilotId, decision, notes, now: new Date()});
      const updated = env.findAdmission(env.readPilotAdmissions(ctx.project), admission.pilotId);
      console.log(JSON.stringify({
        projectId: env.projectId,
        jobId,
        pilotId: admission.pilotId,
        approvalState: updated.approvalState,
        approval: updated.approval,
        note: 'A local review is operational evidence, not authenticated approval. Live execution remains NOT_GRANTED.',
      }, null, 2));
      return decision === 'approve' ? 0 : 2;
    }

    if (command === 'pilot-revoke') {
      const notes = env.arg('notes');
      if (!notes) env.fail('--notes is required: record why the admission is being revoked');
      env.revokePilotAdmission({boundary: ctx.boundary, document: env.readPilotAdmissions(ctx.project), pilotId: admission.pilotId, notes, now: new Date()});
      const updated = env.findAdmission(env.readPilotAdmissions(ctx.project), admission.pilotId);
      console.log(JSON.stringify({
        projectId: env.projectId,
        jobId,
        pilotId: admission.pilotId,
        approvalState: updated.approvalState,
        consumptionState: updated.consumption.state,
        note: 'Revocation is forward-only and requires a new pilot id for any future attempt.',
      }, null, 2));
      return 0;
    }

    if (command === 'pilot-inspect') {
      const pilot = env.pilotContextFor(ctx, job, {admission, authorizeDisclosure: env.hasFlag('authorize-disclosure')});
      console.log(JSON.stringify({
        projectId: env.projectId,
        jobId,
        pilotId: admission.pilotId,
        admission,
        evaluation: pilot.evaluation,
        submission: env.describePilotSubmission(job),
        liveExecutionAuthorization: 'NOT_GRANTED',
        submissionAuthorized: false,
        remainingBlockers: pilot.evaluation.blockers,
        note: 'Everything shown here is local. No provider was contacted.',
      }, null, 2));
      return 0;
    }

    const pilot = env.pilotContextFor(ctx, job, {admission, authorizeDisclosure: env.hasFlag('authorize-disclosure')});
    console.log(JSON.stringify({
      projectId: env.projectId,
      jobId,
      pilotId: admission.pilotId,
      admissionStatus: pilot.evaluation.status,
      request: env.pilotSubmissionRequestView(pilot.request, env.RUNWAY_ENDPOINT_POLICY),
      blockers: pilot.evaluation.blockers,
      liveExecutionAuthorization: 'NOT_GRANTED',
      note: 'This is the exact request a separately authorized pilot would submit. Nothing is sent here.',
    }, null, 2));
    return pilot.evaluation.status === 'ADMITTED_FOR_PILOT' ? 0 : 2;
  }

  if (command === 'pilot-submit') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required: an implicit submission is never allowed');
    const ctx = env.loadContext();
    const job = env.requireJob(ctx, jobId);
    const admission = env.requirePilot(ctx, jobId);
    const pilot = env.pilotContextFor(ctx, job, {admission, authorizeDisclosure: env.hasFlag('authorize-disclosure')});
    return env.runPilotSubmission({
      project: ctx.project,
      boundary: ctx.boundary,
      job,
      requirement: pilot.requirement,
      storyboard: {revision: ctx.storyboard.revision, status: ctx.storyboard.status, renderReady: ctx.storyboard.renderReady},
      permissionRecord: pilot.permissionRecord,
      capabilities: pilot.provider.capabilities,
      capabilityViolations: pilot.provider.validate(pilot.request),
      request: pilot.request,
      estimate: pilot.estimate,
      pricing: pilot.pricing,
      references: pilot.references,
      credentialsPresent: Boolean(process.env.RUNWAY_API_KEY),
      transport: {ready: pilot.transport.implemented, reason: pilot.transport.reason},
      endpoint: {
        provider: env.RUNWAY_ENDPOINT_POLICY.provider,
        apiHost: env.RUNWAY_ENDPOINT_POLICY.apiHost,
        deliveryHosts: env.RUNWAY_ENDPOINT_POLICY.deliveryHosts,
      },
      grant: {kind: 'live', approvalRef: admission.pilotId},
      pilotId: admission.pilotId,
      driver: env.createRefusingDriver(),
    }).then((outcome) => {
      console.log(JSON.stringify({
        ...outcome,
        liveProviderExecutionGranted: env.LIVE_PROVIDER_EXECUTION_GRANTED,
        note: 'pilot-submit never submits in this phase. The admission is not consumed and nothing leaves the machine.',
      }, null, 2));
      return 1;
    });
  }

  if (command === 'pilot-simulate') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const fixturesArg = env.arg('fixtures');
    if (!fixturesArg) env.fail('--fixtures is required: a simulation replays recorded responses, never a live endpoint');
    const ctx = env.loadContext();
    const job = env.requireJob(ctx, jobId);
    const admission = env.requirePilot(ctx, jobId);
    const pilot = env.pilotContextFor(ctx, job, {admission, authorizeDisclosure: env.hasFlag('authorize-disclosure')});
    const fixture = JSON.parse(readFileSync(env.resolveProjectRelativePath(ctx.project.projectDir, fixturesArg, {engineRoot: env.repoRoot}), 'utf8'));
    const responses = Array.isArray(fixture.responses) ? fixture.responses : [];
    if (responses.length === 0) env.fail('The simulation fixture declares no recorded responses');
    let cursor = 0;
    const callTransport = async () => {
      const scripted = responses[Math.min(cursor, responses.length - 1)];
      cursor += 1;
      if (scripted.timeout === true) {
        const error = new Error('simulated network timeout after submission');
        error.transmitted = true;
        throw error;
      }
      return {status: scripted.status, headers: scripted.headers ?? {}, body: JSON.stringify(scripted.body ?? {})};
    };
    const simulatedProvider = env.createRunwayProvider({
      transport: callTransport,
      apiKey: 'simulation-key-never-live',
      baseUrl: env.requireRunwayBaseUrl(),
    });
    return env.runPilotSubmission({
      project: ctx.project,
      boundary: ctx.boundary,
      job,
      requirement: pilot.requirement,
      storyboard: {revision: ctx.storyboard.revision, status: ctx.storyboard.status, renderReady: ctx.storyboard.renderReady},
      permissionRecord: pilot.permissionRecord,
      capabilities: simulatedProvider.capabilities,
      capabilityViolations: simulatedProvider.validate(pilot.request),
      request: pilot.request,
      estimate: pilot.estimate,
      pricing: pilot.pricing,
      references: pilot.references,
      credentialsPresent: true,
      transport: {ready: true, reason: 'simulated transport'},
      endpoint: {
        provider: env.RUNWAY_ENDPOINT_POLICY.provider,
        apiHost: env.RUNWAY_ENDPOINT_POLICY.apiHost,
        deliveryHosts: env.RUNWAY_ENDPOINT_POLICY.deliveryHosts,
      },
      grant: {kind: 'simulated', reason: 'operator-requested offline simulation through recorded responses'},
      pilotId: admission.pilotId,
      driver: env.createAdapterDriver(simulatedProvider, 'simulated'),
    }).then((outcome) => {
      if (outcome.status === 'submitted') {
        const downloadScript = fixture.download;
        const taskResponses = Array.isArray(fixture.tasks) ? fixture.tasks : fixture.task ? [fixture.task] : [];
        const hasDownload = Boolean(downloadScript && Array.isArray(downloadScript.steps) && downloadScript.steps.length > 0);
        const policy = env.OUTPUT_HOST_POLICIES[job.provider];
        const scripted = hasDownload
          ? env.createScriptedDownloadTransport(downloadScript, (relative) =>
              readFileSync(env.resolveProjectRelativePath(ctx.project.projectDir, relative, {engineRoot: env.repoRoot})))
          : null;
        const resolver = hasDownload ? env.createScriptedResolver(downloadScript) : null;
        let taskCursor = 0;
        const taskTransport = taskResponses.length === 0
          ? callTransport
          : async () => {
              const entry = taskResponses[Math.min(taskCursor, taskResponses.length - 1)];
              taskCursor += 1;
              return {status: entry.status ?? 200, headers: entry.headers ?? {}, body: JSON.stringify(entry.body ?? {})};
            };
        const retrievalProvider = env.createRunwayProvider({
          transport: taskTransport,
          apiKey: 'simulation-key-never-live',
          baseUrl: env.requireRunwayBaseUrl(),
        });
        const extension = job.output.kind === 'video' ? 'mp4' : 'png';
        const destination = `${env.GENERATION_PATHS.outputs}/${jobId}/${jobId}-provider.${extension}`;
        const current = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId) ?? job;
        // Polling always runs, so a failed or canceled provider task is reported
        // as a failure rather than as a successful submission. Retrieval only
        // happens for a succeeded task, which is why the download is checked here.
        return env.resumePilotSubmission({
          project: ctx.project,
          boundary: ctx.boundary,
          job: current,
          driver: env.createAdapterDriver(retrievalProvider, 'simulated'),
          transport: {ready: true, reason: 'simulated transport'},
          retrieve: async ({taskId, expectation}) => {
            if (!hasDownload || !scripted || !resolver) {
              env.fail('The fixture declares no download script, so the retrieved output cannot be replayed');
            }
            const output = await retrievalProvider.retrieve(taskId, expectation);
            const bound = env.bindProviderOutput({job: current, output});
            if (bound.file.source !== 'https') env.fail('Simulated retrieval requires an HTTPS provider location');
            env.validateOutputUrl(bound.file.location, policy);
            env.ensureSafeDirectory(ctx.boundary, path.dirname(path.join(ctx.project.projectDir, destination)), 'project');
            env.assertSafePath(ctx.boundary, path.join(ctx.project.projectDir, destination), {expect: 'file', subtree: 'project'});
            const result = await env.retrieveRemoteOutput({
              boundary: ctx.boundary,
              jobId,
              providerTaskId: bound.providerTaskId,
              kind: bound.kind,
              url: bound.file.location,
              policy,
              transport: scripted.transport,
              resolver,
              targetRelativePath: destination,
            });
            return {
              storedPath: result.record.storedPath,
              sha256: result.record.sha256,
              bytes: result.record.bytes,
              contentType: result.record.contentType,
              source: result.record.source,
              redirects: result.record.redirects,
            };
          },
        }).then((resumed) => {
          console.log(JSON.stringify({
            ...outcome,
            resumed,
            liveProviderExecutionGranted: env.LIVE_PROVIDER_EXECUTION_GRANTED,
            note: 'Simulated one-shot only: recorded responses, injected transport, no provider contacted. The result stays pending intake until a reviewer approves it.',
          }, null, 2));
          return resumed.state === 'retrieved' ? 0 : 1;
        });
      }
      console.log(JSON.stringify({
        ...outcome,
        liveProviderExecutionGranted: env.LIVE_PROVIDER_EXECUTION_GRANTED,
        note: 'The simulated submission did not reach the provider boundary.',
      }, null, 2));
      return 1;
    });
  }

  return UNHANDLED;
}
