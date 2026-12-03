// Preproduction validators, split by document family.
//
// `preproduction/validate.ts` re-exports this barrel so every existing import
// keeps working. Each family owns its own file; the shared vocabulary lives in
// `primitives.ts` and must not be duplicated.
export {validateAnnotations} from './annotations';
export {validatePlannedMedia} from './plannedMedia';
export {validateCreativeBrief} from './brief';
export {parseLrcLyrics, validateJsonLyrics} from './lyrics';
export {validateBeatGridReport} from './beatGrid';
export {validateApprovedBeatGrid} from './approvedBeatGrid';
export {validateAssetIntake, requirementIds, FIDELITY_TIERS} from './intake';
export {validateContinuity, checkContinuityUsage, FATAL_CONTINUITY_CODES} from './continuity';
export type {PreproductionContext} from './primitives';
