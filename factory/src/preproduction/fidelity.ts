import type {
  AssetFidelityTier,
  AssetIntakeRecord,
  AssetRequirement,
} from './types';

/**
 * Artistic maturity summary.
 *
 * This is one optional field on the intake record, not a second state machine:
 * a requirement is either fulfilled by an approved record or it is not, and the
 * record additionally says how finished that art is. The summary exists so a
 * review package and the workflow status can say "this master still contains a
 * placeholder" instead of hiding it behind a green technical check.
 *
 * Pure: it reads records that were already validated and never touches disk.
 */
export type FidelityFinding = {
  code: 'PLACEHOLDER_ASSET' | 'FIDELITY_UNDECLARED';
  requirementId: string;
  assetId: string;
  message: string;
};

export type FidelitySummary = {
  counts: Record<AssetFidelityTier | 'undeclared', number>;
  /** Requirements without any approved record; reported, never counted as art. */
  unfulfilled: string[];
  /** True when no approved asset is a declared placeholder. */
  readyForMaster: boolean;
  blockers: FidelityFinding[];
  warnings: FidelityFinding[];
};

const TIERS: readonly AssetFidelityTier[] = ['placeholder', 'concept', 'production'];

export const summarizeFidelity = (input: {
  requirements: readonly AssetRequirement[];
  intake: readonly AssetIntakeRecord[];
}): FidelitySummary => {
  const counts: Record<AssetFidelityTier | 'undeclared', number> = {
    placeholder: 0,
    concept: 0,
    production: 0,
    undeclared: 0,
  };
  const blockers: FidelityFinding[] = [];
  const warnings: FidelityFinding[] = [];
  const unfulfilled: string[] = [];
  const byRequirement = new Map(input.intake.map((record) => [record.requirementId, record]));

  for (const requirement of input.requirements) {
    const record = byRequirement.get(requirement.id);
    if (!record || record.review !== 'approved') {
      unfulfilled.push(requirement.id);
      continue;
    }
    if (record.fidelityTier === null) {
      counts.undeclared += 1;
      warnings.push({
        code: 'FIDELITY_UNDECLARED',
        requirementId: requirement.id,
        assetId: record.assetId,
        message: `${record.assetId} has no declared fidelity tier; record one so the review states the artistic stage`,
      });
      continue;
    }
    counts[record.fidelityTier] += 1;
    if (record.fidelityTier === 'placeholder') {
      blockers.push({
        code: 'PLACEHOLDER_ASSET',
        requirementId: requirement.id,
        assetId: record.assetId,
        message: `${record.assetId} is a declared placeholder; replace it before a master render`,
      });
    }
  }

  // Records bound to requirements that no longer exist are stale by definition
  // and are reported elsewhere; they must not inflate the counts either.
  const known = new Set(input.requirements.map((requirement) => requirement.id));
  for (const record of input.intake) {
    if (known.has(record.requirementId)) continue;
    warnings.push({
      code: 'FIDELITY_UNDECLARED',
      requirementId: record.requirementId,
      assetId: record.assetId,
      message: `${record.assetId} is bound to requirement ${record.requirementId}, which the current plan no longer declares`,
    });
  }

  return {
    counts,
    unfulfilled,
    readyForMaster: blockers.length === 0,
    blockers,
    warnings,
  };
};

/** Human-readable one-liner used by the review package and status output. */
export const describeFidelity = (summary: FidelitySummary): string => {
  const parts = TIERS.filter((tier) => summary.counts[tier] > 0).map(
    (tier) => `${summary.counts[tier]} ${tier}`,
  );
  if (summary.counts.undeclared > 0) parts.push(`${summary.counts.undeclared} undeclared`);
  if (parts.length === 0) return 'No approved assets yet';
  return parts.join(', ');
};
