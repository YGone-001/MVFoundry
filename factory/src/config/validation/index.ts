// Configuration validators, split by contract area.
//
// `config/validate.ts` re-exports this barrel so every existing import keeps
// working. Shared vocabulary lives in `primitives.ts`; media kinds live in
// `mediaCore.ts` so `media.ts` and `parallax.ts` never import each other.
export {validateProjectConfig, type ValidateOptions} from './project';
export {mediaRendererNeedsCapability} from './media';
export {validateTypography, assertTypographyForProject} from './typography';
