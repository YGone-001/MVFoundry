// Handoff, review and blocker subcommands, extracted from generation.mjs.
//
// The dispatcher passes helpers and dist functions through the `env` context; this
// module keeps the exact CLI behaviour and only imports the Node builtins it uses.
import path from 'node:path';
import {existsSync} from 'node:fs';

// Sentinel returned when the given command is not part of this group.
export const UNHANDLED = {};

export function handle(command, env) {
  if (command === 'handoff' || command === 'stage') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    const fileArg = env.arg('file', job.result.derived?.path ?? job.result.files[0]?.path);
    if (!fileArg) env.fail('--file is required: this job has no recorded provider output');
    const requirement = ctx.storyboard.assetRequirements.find((entry) => entry.id === job.requirementId);
    if (!requirement) env.fail(`Job ${jobId} references unknown requirement ${job.requirementId}`);
    if (requirement.fingerprint !== job.requirementFingerprint) {
      env.fail('Requirement changed since the job was prepared; the output would bind to the wrong shot');
    }
    const source = env.resolveProjectRelativePath(ctx.project.projectDir, fileArg, {engineRoot: env.repoRoot});
    if (!existsSync(source)) env.fail(`Provider output ${fileArg} does not exist`);
    const rights = env.arg('rights');
    if (!rights) env.fail('--rights is required: record the rights assertion for this output');
    const derived = job.result.derived ?? null;
    const normalizedPath = derived?.path ? derived.path.split(path.sep).join('/') : null;
    const usingDerived = normalizedPath !== null && normalizedPath === fileArg.split(path.sep).join('/');
    if (usingDerived && (!derived.originalPath || !derived.originalSha256 || !derived.normalizationVersion)) {
      env.fail('The derived result is missing its original provenance; re-run normalize');
    }
    const provider = env.createOfflineProvider({outputRoot: path.join(ctx.project.projectDir, env.GENERATION_PATHS.outputs), jobId});
    const staged = env.stageGenerationOutput({
      project: ctx.project,
      boundary: ctx.boundary,
      job: {
        ...job,
        result: {
          files: [{kind: job.output.kind, path: source, sha256: '', bytes: 0, marker: 'provider-output'}],
          derived: null,
          manifestPath: null,
          inspectedAt: null,
        },
      },
      provider,
      sourceFile: source,
      requirement,
      requirements: ctx.storyboard.assetRequirements,
      rights,
      derived: usingDerived
        ? {
            originalPath: derived.originalPath,
            originalSha256: derived.originalSha256,
            normalizationVersion: derived.normalizationVersion,
            arguments: [],
          }
        : null,
      replaceApproved: env.hasFlag('replace-approved')
        ? {authorized: true, reason: env.arg('reason', '')}
        : null,
    });
    const stagedFile = {
      kind: job.output.kind,
      path: staged.record.path,
      sha256: staged.record.sha256,
      bytes: staged.record.fileSizeBytes,
      marker: 'provider-output',
    };
    const updated = {
      ...job,
      execution: {...job.execution, state: 'output-retrieved', lastTransition: new Date().toISOString()},
      result: {
        files: job.result.files.length > 0 ? job.result.files : [stagedFile],
        derived: usingDerived ? stagedFile : job.result.derived ?? null,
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
      staged: staged.record,
      technical: staged.technical,
      derivedFrom: usingDerived ? derived.originalPath : null,
      note: 'Pending review; nothing is approved automatically.',
    }, null, 2));
    return 0;
  }

  if (command === 'review') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const decision = env.arg('decision');
    if (!['approve', 'reject'].includes(decision)) env.fail('--decision must be approve or reject');
    const notes = env.arg('notes');
    if (!notes) env.fail('--notes is required: record the reviewer decision');
    const ctx = env.loadContext();
    const job = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    if (job.result.files.length === 0) env.fail('No staged output exists; run-offline or handoff first');
    const intakeRaw = env.readOptionalProjectJson(ctx.project.projectDir, env.PREPRODUCTION_PATHS.assetIntake);
    if (!intakeRaw) env.fail('No asset intake document exists');
    const requirement = ctx.storyboard.assetRequirements.find((entry) => entry.id === job.requirementId);
    if (!requirement) env.fail(`Job ${jobId} references unknown requirement ${job.requirementId}`);
    const intake = env.validateAssetIntake(intakeRaw, {projectId: env.projectId, requirements: ctx.storyboard.assetRequirements});
    const record = intake.records.find((entry) => entry.requirementId === job.requirementId);
    if (!record) env.fail(`No intake record for requirement ${job.requirementId}`);
    if (record.assetId !== `GEN-${jobId}`) env.fail('Intake record does not belong to this job');
    const review = decision === 'approve' ? 'approved' : 'rejected';
    const records = intake.records.map((entry) =>
      entry.requirementId === job.requirementId ? {...entry, review, reviewNotes: notes} : entry,
    );
    const document = env.validateAssetIntake(
      {schemaVersion: 1, projectId: env.projectId, records},
      {projectId: env.projectId, requirements: ctx.storyboard.assetRequirements},
    );
    env.writeProjectJson(ctx.boundary, env.PREPRODUCTION_PATHS.assetIntake, document);
    const updated = {...job, review: {state: review, notes, assetId: `GEN-${jobId}`}};
    const all = env.jobsOrEmpty(ctx.project).filter((entry) => entry.jobId !== jobId);
    all.push(updated);
    env.persistJobs(ctx.boundary, all);
    console.log(JSON.stringify({
      projectId: env.projectId,
      jobId,
      requirementId: job.requirementId,
      review,
      notes,
      assetId: `GEN-${jobId}`,
      note: review === 'approved'
        ? 'Requirement is fulfilled; regenerate the storyboard and recompile.'
        : 'Output is rejected; the requirement stays unfulfilled.',
    }, null, 2));
    return 0;
  }

  if (command === 'blockers') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    const requirement = ctx.storyboard.assetRequirements.find((entry) => entry.id === job.requirementId);
    const intakeRaw = env.readOptionalProjectJson(ctx.project.projectDir, env.PREPRODUCTION_PATHS.assetIntake);
    const intake = intakeRaw
      ? env.validateAssetIntake(intakeRaw, {projectId: env.projectId, requirements: ctx.storyboard.assetRequirements})
      : null;
    const record = intake?.records.find((entry) => entry.requirementId === job.requirementId) ?? null;
    const blockers = [];
    if (!requirement) blockers.push(`requirement ${job.requirementId} no longer exists in the storyboard`);
    if (requirement && requirement.fingerprint !== job.requirementFingerprint) {
      blockers.push('the requirement changed after the job was prepared; re-prepare instead of binding stale bytes');
    }
    if (!job.execution.providerTaskId) blockers.push('no provider task id is recorded');
    if (job.result.files.length === 0) blockers.push('no provider output bytes are stored');
    if (!record) blockers.push('no asset intake record exists for this requirement');
    if (record && record.review === 'pending') blockers.push('the intake record is pending a reviewer decision');
    if (record && record.review === 'in-review') blockers.push('the intake record is still in review');
    if (record && record.review === 'rejected') blockers.push('the intake record was rejected');
    if (!ctx.storyboard.renderReady) {
      blockers.push(`storyboard revision ${ctx.storyboard.revision} is not render-ready: ${ctx.storyboard.missingAssetRequirements.join(', ') || 'no details'}`);
    }
    if (ctx.storyboard.status !== 'approved') blockers.push(`storyboard revision ${ctx.storyboard.revision} is ${ctx.storyboard.status}`);
    console.log(JSON.stringify({
      projectId: env.projectId,
      jobId,
      requirementId: job.requirementId,
      execution: job.execution.state,
      review: job.review.state,
      intakeReview: record ? record.review : null,
      storyboardRevision: ctx.storyboard.revision,
      renderReady: ctx.storyboard.renderReady,
      blockers,
      ready: blockers.length === 0,
      note: 'A technical PASS is never an approval; the reviewer decision is the only path to a bound asset.',
    }, null, 2));
    return blockers.length === 0 ? 0 : 2;
  }

  return UNHANDLED;
}
