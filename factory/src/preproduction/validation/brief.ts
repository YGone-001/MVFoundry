import {validatePlannedMedia} from './plannedMedia';
import type {CreativeBrief, CreativeBriefAssetNeed, CreativeBriefPacing, CreativeBriefRendererDirective} from '../types';
import {assertRendererAllowedByStyle} from '../styleCompatibility';
import {ASSET_KINDS, NARRATIVE_MODES, approval, array, assertKeys, boolean, fail, integer, number, oneOf, optionalText, record, text, textArray, uniqueIds, userSource, parseAspectRatio, type PreproductionContext} from './primitives';


const validatePacing = (value: unknown): CreativeBriefPacing => {
  const pacing = record(value, 'creativeBrief.pacing');
  assertKeys(
    pacing,
    ['preferredShotFrames', 'minShotFrames', 'maxShotFrames', 'allowBeatCuts'],
    'creativeBrief.pacing',
  );
  const result: CreativeBriefPacing = {
    preferredShotFrames: integer(pacing.preferredShotFrames, 'creativeBrief.pacing.preferredShotFrames', 1),
    minShotFrames: integer(pacing.minShotFrames, 'creativeBrief.pacing.minShotFrames', 1),
    maxShotFrames: integer(pacing.maxShotFrames, 'creativeBrief.pacing.maxShotFrames', 1),
    allowBeatCuts: boolean(pacing.allowBeatCuts, 'creativeBrief.pacing.allowBeatCuts'),
  };
  if (result.minShotFrames > result.preferredShotFrames) {
    fail('creativeBrief.pacing.minShotFrames must not exceed preferredShotFrames');
  }
  if (result.preferredShotFrames > result.maxShotFrames) {
    fail('creativeBrief.pacing.maxShotFrames must be at least preferredShotFrames');
  }
  return result;
};

const validateAssetNeed = (value: unknown, index: number): CreativeBriefAssetNeed => {
  const field = `creativeBrief.requiredAssets[${index}]`;
  const item = record(value, field);
  assertKeys(item, ['kind', 'description', 'visualStyle', 'alphaRequired', 'durationFrames', 'continuityReferences'], field);
  const result: CreativeBriefAssetNeed = {
    kind: oneOf(item.kind, ASSET_KINDS, `${field}.kind`),
    description: text(item.description, `${field}.description`),
    alphaRequired: item.alphaRequired === undefined ? false : boolean(item.alphaRequired, `${field}.alphaRequired`),
    continuityReferences: textArray(item.continuityReferences, `${field}.continuityReferences`),
  };
  const visualStyle = optionalText(item.visualStyle, `${field}.visualStyle`);
  if (visualStyle !== undefined) result.visualStyle = visualStyle;
  if (item.durationFrames !== undefined) {
    result.durationFrames = integer(item.durationFrames, `${field}.durationFrames`, 1);
  }
  return result;
};

const validateRendererDirective = (
  value: unknown,
  index: number,
  context: PreproductionContext,
): CreativeBriefRendererDirective => {
  const field = `creativeBrief.rendererDirectives[${index}]`;
  const directive = record(value, field);
  assertKeys(directive, ['id', 'renderer', 'continuityIds', 'media', 'sections'], field);
  const renderer = text(directive.renderer, `${field}.renderer`);
  if (!context.rendererKinds.has(renderer)) {
    fail(`${field}.renderer references unregistered renderer ${renderer}`);
  }
  assertRendererAllowedByStyle(context, renderer, `${field}.renderer`);
  const isMediaRenderer = renderer === 'video' || renderer === 'hybrid' || renderer === 'parallax-2p5d';
  if (!isMediaRenderer && directive.media !== undefined && directive.media !== null) {
    fail(`${field}.media is only valid for the video, hybrid and parallax-2p5d renderer directives`);
  }
  const media = isMediaRenderer ? validatePlannedMedia(directive.media, renderer, field) : null;
  if (isMediaRenderer && media === null) {
    fail(`${field}.media is required for the ${renderer} renderer directive`);
  }
  let sections: string[] | undefined;
  if (directive.sections !== undefined) {
    sections = textArray(directive.sections, `${field}.sections`, 64);
    if (sections.length === 0) fail(`${field}.sections must not be empty when provided`);
    if (new Set(sections).size !== sections.length) fail(`${field}.sections must not contain duplicates`);
  }
  return {
    id: text(directive.id, `${field}.id`),
    renderer,
    continuityIds: textArray(directive.continuityIds, `${field}.continuityIds`, 32),
    media,
    ...(sections === undefined ? {} : {sections}),
  };
};

export const validateCreativeBrief = (
  raw: unknown,
  context: PreproductionContext,
): CreativeBrief => {
  const brief = record(raw, 'creativeBrief');
  assertKeys(
    brief,
    [
      'schemaVersion',
      'projectId',
      'source',
      'approval',
      'concept',
      'narrativeMode',
      'moodProgression',
      'visualStyle',
      'aspectRatio',
      'palette',
      'characters',
      'setting',
      'continuityRules',
      'pacing',
      'cameraLanguage',
      'transitions',
      'approvedReferences',
      'excludedElements',
      'productionConstraints',
      'preferredRenderers',
      'rendererDirectives',
      'requiredAssets',
      'assumptions',
    ],
    'creativeBrief',
  );
  if (brief.schemaVersion !== 1) fail('creativeBrief.schemaVersion must be 1');
  if (text(brief.projectId, 'creativeBrief.projectId') !== context.projectId) {
    fail(`creativeBrief.projectId must be ${context.projectId}`);
  }
  const aspectRatio = text(brief.aspectRatio, 'creativeBrief.aspectRatio');
  const ratio = parseAspectRatio(aspectRatio);
  const outputRatio = context.width / context.height;
  if (Math.abs(ratio - outputRatio) > 0.01) {
    fail(`creativeBrief.aspectRatio ${aspectRatio} does not match the project output ${context.width}x${context.height}`);
  }
  const approvedReferences = textArray(brief.approvedReferences, 'creativeBrief.approvedReferences', 64);
  const assetsById = new Map(context.assets.map((asset) => [asset.id, asset]));
  for (const assetId of approvedReferences) {
    const asset = assetsById.get(assetId);
    if (!asset) fail(`creativeBrief.approvedReferences references unknown asset ${assetId}`);
    if (asset.approval !== 'approved') {
      fail(`creativeBrief.approvedReferences references unapproved asset ${assetId}`);
    }
  }
  const preferredRenderers = textArray(brief.preferredRenderers, 'creativeBrief.preferredRenderers', 8);
  if (preferredRenderers.length === 0) fail('creativeBrief.preferredRenderers must not be empty');
  for (const renderer of preferredRenderers) {
    if (!context.rendererKinds.has(renderer)) {
      fail(`creativeBrief.preferredRenderers references unregistered renderer ${renderer}`);
    }
    assertRendererAllowedByStyle(context, renderer, 'creativeBrief.preferredRenderers');
  }
  const requiredAssets = (brief.requiredAssets === undefined
    ? []
    : array(brief.requiredAssets, 'creativeBrief.requiredAssets')
  ).map(validateAssetNeed);
  if (requiredAssets.length > 32) fail('creativeBrief.requiredAssets must contain at most 32 entries');
  const rawDirectives = brief.rendererDirectives === undefined
    ? []
    : array(brief.rendererDirectives, 'creativeBrief.rendererDirectives');
  if (rawDirectives.length > 32) fail('creativeBrief.rendererDirectives must contain at most 32 entries');
  const rendererDirectives = rawDirectives.map((directive, index) =>
    validateRendererDirective(directive, index, context),
  );
  uniqueIds(rendererDirectives, 'creativeBrief.rendererDirectives');
  const sectionOwners = new Map<string, string>();
  for (const directive of rendererDirectives) {
    for (const sectionId of directive.sections ?? []) {
      const owner = sectionOwners.get(sectionId);
      if (owner) {
        fail(`creativeBrief.rendererDirectives section ${sectionId} is declared by both ${owner} and ${directive.id}`);
      }
      sectionOwners.set(sectionId, directive.id);
    }
  }

  return {
    schemaVersion: 1,
    projectId: context.projectId,
    source: userSource(brief.source, 'creativeBrief.source'),
    approval: approval(brief.approval, 'creativeBrief.approval'),
    concept: text(brief.concept, 'creativeBrief.concept'),
    narrativeMode: oneOf(brief.narrativeMode, NARRATIVE_MODES, 'creativeBrief.narrativeMode'),
    moodProgression: textArray(brief.moodProgression, 'creativeBrief.moodProgression'),
    visualStyle: text(brief.visualStyle, 'creativeBrief.visualStyle'),
    aspectRatio,
    palette: textArray(brief.palette, 'creativeBrief.palette', 16),
    characters: textArray(brief.characters, 'creativeBrief.characters'),
    setting: text(brief.setting, 'creativeBrief.setting'),
    continuityRules: textArray(brief.continuityRules, 'creativeBrief.continuityRules'),
    pacing: validatePacing(brief.pacing),
    cameraLanguage: textArray(brief.cameraLanguage, 'creativeBrief.cameraLanguage'),
    transitions: textArray(brief.transitions, 'creativeBrief.transitions'),
    approvedReferences,
    excludedElements: textArray(brief.excludedElements, 'creativeBrief.excludedElements'),
    productionConstraints: textArray(brief.productionConstraints, 'creativeBrief.productionConstraints'),
    preferredRenderers,
    rendererDirectives,
    requiredAssets,
    assumptions: textArray(brief.assumptions, 'creativeBrief.assumptions'),
  };
};
