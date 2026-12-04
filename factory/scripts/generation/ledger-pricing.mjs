// Ledger and pricing subcommands, extracted from generation.mjs.
//
// Every helper and required function arrives through the `env` context object, so
// this module keeps the exact CLI behaviour without adding a direct dependency on
// factory/dist. The dispatcher in generation.mjs owns argv parsing, project loading
// and the write boundary; this module owns only the ledger/pricing command bodies.

// Sentinel returned when the given command is not part of this group.
export const UNHANDLED = {};

export function handle(command, env) {
  if (command === 'pricing') {
    const ctx = env.loadContext();
    const snapshot = env.loadSnapshot(ctx);
    const validation = env.validatePricingSnapshot({snapshot, now: new Date()});
    console.log(JSON.stringify({
      projectId: env.projectId,
      provider: snapshot.provider,
      pricingVersion: snapshot.pricingVersion,
      snapshotSha256: snapshot.snapshotSha256,
      sourceUrl: snapshot.sourceUrl,
      retrievedAt: snapshot.retrievedAt,
      creditToUsd: snapshot.creditToUsd,
      rounding: snapshot.rounding,
      taxNote: snapshot.taxNote,
      integrity: {ok: validation.ok, code: validation.code, message: validation.message},
      models: snapshot.models,
      unsupported: snapshot.unsupported,
      caveats: snapshot.caveats,
      note: 'Transcribed from the published pricing page; no live pricing API was queried.',
    }, null, 2));
    return validation.ok ? 0 : 2;
  }

  if (command === 'estimate') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.requireJob(ctx, jobId);
    const decision = env.estimateFor(job, env.loadSnapshot(ctx));
    console.log(JSON.stringify({
      projectId: env.projectId,
      jobId,
      provider: job.provider,
      model: job.model,
      operation: job.operation,
      ok: decision.ok,
      code: decision.code,
      message: decision.message,
      estimate: decision.estimate,
      note: 'A local estimate is an upper bound for the documented tariff, not a guarantee of the invoice.',
    }, null, 2));
    return decision.ok ? 0 : 2;
  }

  if (command === 'ledger') {
    const ctx = env.loadContext();
    const document = env.readLedger(ctx.project);
    const summary = env.summarizeLedger(document);
    console.log(JSON.stringify({
      projectId: env.projectId,
      summary,
      entries: document.entries,
      interventions: document.interventions ?? [],
      note: 'Budget controls in this project do not limit spend incurred by other clients on the same provider account.',
    }, null, 2));
    return 0;
  }

  if (command === 'ledger-ceiling') {
    const notes = env.arg('notes');
    if (!notes) env.fail('--notes is required: record why the project ceiling is being set');
    const raw = env.arg('max-spend');
    if (raw === undefined) env.fail('--max-spend is required (a number, or "none" to clear the ceiling)');
    const ceiling = raw === 'none' ? null : Number(raw);
    if (ceiling !== null && (!Number.isFinite(ceiling) || ceiling < 0)) {
      env.fail('--max-spend must be a non-negative number or "none"');
    }
    const ctx = env.loadContext();
    return env.setProjectCeiling({project: ctx.project, ceilingUsd: ceiling, note: notes}).then((document) => {
      console.log(JSON.stringify({
        projectId: env.projectId,
        projectCeilingUsd: document.projectCeilingUsd,
        summary: env.summarizeLedger(document),
      }, null, 2));
      return 0;
    });
  }

  if (command === 'reserve') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.requireJob(ctx, jobId);
    const record = env.readPermissionDocument(ctx.project).find((entry) => entry.jobId === jobId) ?? null;
    if (!record) env.fail(`No permission record exists for job ${jobId}; authorize the request first`);
    const decision = env.estimateFor(job, env.loadSnapshot(ctx));
    if (!decision.ok) env.fail(`Cannot reserve without a supported cost estimate: ${decision.code} ${decision.message}`);
    return env.reserveBudget({
      project: ctx.project,
      job,
      estimate: {
        estimatedUsd: decision.estimate.estimatedUsd,
        estimatedCredits: decision.estimate.estimatedCredits,
        pricingVersion: decision.estimate.pricingVersion,
        snapshotSha256: decision.estimate.snapshotSha256,
      },
      authorization: {
        authorizedMaxUsd: record.maxSpendUsd,
        authorizedMaxCredits: record.maxCredits,
        authorizationRevision: record.authorizationRevision,
      },
    }).then((result) => {
      console.log(JSON.stringify({
        projectId: env.projectId,
        jobId,
        reserved: true,
        entry: result.entry,
        summary: result.summary,
        note: 'A reservation is not a submission. Live execution remains NOT_GRANTED.',
      }, null, 2));
      return 0;
    });
  }

  if (command === 'ledger-reconcile') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const status = env.arg('status');
    const allowed = ['reserved', 'submitted', 'reconciled-known', 'reconciled-unknown', 'released', 'canceled'];
    if (!allowed.includes(status)) env.fail(`--status must be one of ${allowed.join(', ')}`);
    const notes = env.arg('notes');
    if (!notes) env.fail('--notes is required: record the evidence behind this reconciliation');
    const actualRaw = env.arg('actual-usd');
    const actualUsd = actualRaw === undefined ? null : Number(actualRaw);
    if (actualRaw !== undefined && (!Number.isFinite(actualUsd) || actualUsd < 0)) {
      env.fail('--actual-usd must be a non-negative number');
    }
    const classification = env.arg('classification', 'user-entered');
    const allowedClassification = ['unknown', 'estimated', 'user-entered', 'provider-reported'];
    if (!allowedClassification.includes(classification)) {
      env.fail(`--classification must be one of ${allowedClassification.join(', ')}`);
    }
    const ctx = env.loadContext();
    return env.reconcileLedgerEntry({
      project: ctx.project,
      jobId,
      status,
      actualUsd,
      actualClassification: classification,
      providerTaskId: env.arg('task-id'),
      note: notes,
    }).then((entry) => {
      console.log(JSON.stringify({
        projectId: env.projectId,
        jobId,
        entry,
        summary: env.summarizeLedger(env.readLedger(ctx.project)),
        note: classification === 'provider-reported'
          ? 'Recorded as provider-reported evidence supplied by the operator.'
          : 'Recorded as operator-supplied evidence; MVFoundry did not verify it against the provider.',
      }, null, 2));
      return 0;
    });
  }

  if (command === 'ledger-unlock') {
    if (!env.hasFlag('confirm')) env.fail('--confirm is required: a stale lock needs explicit operator intervention');
    const notes = env.arg('notes');
    if (!notes) env.fail('--notes is required: record why the lock is being removed');
    const ctx = env.loadContext();
    const result = env.unlockLedger(ctx.project, notes);
    console.log(JSON.stringify({projectId: env.projectId, ...result, note: 'The intervention is recorded in the ledger document.'}, null, 2));
    return 0;
  }

  return UNHANDLED;
}
