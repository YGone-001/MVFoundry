// transport-check, retrieval-state and preflight subcommands, extracted from
// generation.mjs. All helpers and dist functions arrive through `env`; this module
// imports only the Node builtins it uses so the CLI surface stays identical.
import path from 'node:path';
import {existsSync, statSync} from 'node:fs';

// Sentinel returned when the given command is not part of this group.
export const UNHANDLED = {};

export function handle(command, env) {
  if (command === 'transport-check') {
    console.log(JSON.stringify({projectId: env.projectId, ...env.transportStatus(), note: 'No network request is made by this command.'}, null, 2));
    return 0;
  }

  if (command === 'retrieval-state') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.requireJob(ctx, jobId);
    const state = env.readRetrievalState(ctx.project, jobId);
    const resolveInside = (relative) => (relative ? path.resolve(ctx.project.projectDir, relative) : null);
    const tempAbsolute = resolveInside(state?.tempPath ?? null);
    const targetAbsolute = resolveInside(state?.targetPath ?? null);
    const tempExists = Boolean(tempAbsolute && existsSync(tempAbsolute));
    const targetExists = Boolean(targetAbsolute && existsSync(targetAbsolute));
    const manifestExists = existsSync(path.join(ctx.project.projectDir, env.GENERATION_PATHS.manifests, `${jobId}.json`));
    const classification = env.classifyRecovery({
      state,
      tempExists,
      tempBytes: tempExists ? statSync(tempAbsolute).size : 0,
      targetExists,
      targetSha256: targetExists ? env.sha256File(targetAbsolute) : null,
      manifestExists,
      intakeReview: env.intakeReviewFor(ctx, job.requirementId),
    });
    console.log(JSON.stringify({
      projectId: env.projectId,
      jobId,
      state,
      facts: {tempExists, targetExists, manifestExists},
      classification,
      note: 'An ambiguous classification fails closed and needs operator review; nothing is auto-approved.',
    }, null, 2));
    return classification === 'ambiguous' ? 2 : 0;
  }

  if (command === 'preflight') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.requireJob(ctx, jobId);
    const pilot = env.pilotContextFor(ctx, job, {authorizeDisclosure: env.hasFlag('authorize-disclosure')});
    const report = env.buildPreflight({
      project: ctx.project,
      job,
      requirement: pilot.requirement,
      permissionRecord: pilot.permissionRecord,
      ledger: env.readLedger(ctx.project),
      pricing: pilot.pricing,
      estimate: pilot.estimate,
      capabilityViolations: pilot.provider.validate(pilot.request),
      references: pilot.references,
      intakeReview: env.intakeReviewFor(ctx, job.requirementId),
      storyboard: {revision: ctx.storyboard.revision, status: ctx.storyboard.status, renderReady: ctx.storyboard.renderReady},
      credentialsPresent: Boolean(process.env.RUNWAY_API_KEY),
      liveExecutionEnabled: false,
      transport: {
        ready: pilot.transport.implemented,
        reason: pilot.transport.gateOpen ? 'live transport gate is open' : pilot.transport.reason,
        gateOpen: pilot.transport.gateOpen,
      },
      pilot: pilot.admission ? pilot.evaluation : null,
      now: new Date(),
    });
    console.log(JSON.stringify({
      ...report,
      transportPolicy: pilot.transport,
      note: 'technicalReadiness is not authorization. policyAdmission, budgetReservation, referenceDisclosure and liveExecutionAuthorization are separate gates; live execution remains NOT_GRANTED.',
    }, null, 2));
    return report.readiness === 'READY FOR SEPARATELY AUTHORIZED PILOT' ? 0 : 2;
  }

  return UNHANDLED;
}
