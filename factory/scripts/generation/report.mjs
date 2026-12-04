// report subcommand, extracted from generation.mjs. Helpers and dist constants
// arrive through `env`; this module has no direct dependency of its own.
export const UNHANDLED = {};

export function handle(command, env) {
  if (command !== 'report') return UNHANDLED;
  const ctx = env.loadContext();
  const all = env.jobsOrEmpty(ctx.project);
  const report = {
    schemaVersion: 1,
    projectId: env.projectId,
    generatedAt: new Date().toISOString(),
    liveExecution: 'NOT_GRANTED',
    jobs: all.map(env.statusSummary),
    capabilities: {offline: env.OFFLINE_CAPABILITIES, runway: env.RUNWAY_CAPABILITIES},
    requirements: ctx.storyboard.assetRequirements.map((requirement) => ({
      id: requirement.id,
      kind: requirement.kind,
      mediaSlot: requirement.mediaSlot,
      fingerprint: requirement.fingerprint,
    })),
  };
  env.writeProjectJson(ctx.boundary, `${env.GENERATION_PATHS.reports}/generation-report.json`, report);
  console.log(JSON.stringify(report, null, 2));
  return 0;
}
