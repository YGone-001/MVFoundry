// inspect-media, normalize and compare-media subcommands, extracted from
// generation.mjs. Format probing, normalization and comparison only; helpers and
// dist functions arrive through `env`, this module imports the Node builtins it uses.
import path from 'node:path';
import {readFileSync, statSync} from 'node:fs';

// Sentinel returned when the given command is not part of this group.
export const UNHANDLED = {};

export function handle(command, env) {
  if (command === 'inspect-media') {
    const fileArg = env.arg('file');
    if (!fileArg) env.fail('--file is required');
    const ctx = env.loadContext();
    const absolute = env.resolveProjectRelativePath(ctx.project.projectDir, fileArg, {engineRoot: env.repoRoot});
    const head = readFileSync(absolute).subarray(0, 16);
    const isPng = head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const isJpeg = head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    const base = {
      projectId: env.projectId,
      file: fileArg.split(path.sep).join('/'),
      sha256: env.sha256File(absolute),
      bytes: statSync(absolute).size,
    };
    if (isPng || isJpeg) {
      const facts = env.inspectReferenceImage(readFileSync(absolute), path.basename(fileArg));
      console.log(JSON.stringify({
        ...base,
        mediaKind: 'image',
        image: {
          mimeType: facts.mimeType,
          width: facts.width,
          height: facts.height,
          aspectRatio: Number((facts.width / facts.height).toFixed(4)),
        },
        note: 'Content is validated by structure, never by filename extension.',
      }, null, 2));
      return 0;
    }
    const inspection = env.inspectVideoDeep(absolute, path.basename(fileArg));
    console.log(JSON.stringify({
      ...base,
      mediaKind: 'video',
      inspection,
      note: 'Metadata comes from FFprobe plus a real decode pass; the filename extension is not trusted.',
    }, null, 2));
    return inspection.decodesCleanly ? 0 : 1;
  }

  if (command === 'normalize') {
    const jobId = env.arg('job');
    if (!jobId) env.fail('--job is required');
    const ctx = env.loadContext();
    const job = env.jobsOrEmpty(ctx.project).find((entry) => entry.jobId === jobId);
    if (!job) env.fail(`Unknown job ${jobId}`);
    const sourceRelative = env.arg('file', job.result.files[0]?.path);
    if (!sourceRelative) env.fail('No provider output is recorded; retrieve one first or pass --file');
    const targetFps = Number(env.arg('fps', job.output.fps));
    const targetWidth = Number(env.arg('width', job.output.width ?? 0));
    const targetHeight = Number(env.arg('height', job.output.height ?? 0));
    if (!Number.isInteger(targetWidth) || !Number.isInteger(targetHeight)) {
      env.fail('--width and --height are required when the job does not declare output dimensions');
    }
    const requiredDurationSeconds = (job.output.durationFrames ?? 0) / Math.max(1, targetFps);
    if (!(requiredDurationSeconds > 0)) env.fail('The job declares no shot duration to normalize against');
    const sourceAbsolute = env.resolveProjectRelativePath(ctx.project.projectDir, sourceRelative, {engineRoot: env.repoRoot});
    const destinationRelative = `${env.GENERATION_PATHS.outputs}/${jobId}/normalized/${jobId}-normalized.mp4`;
    env.ensureSafeDirectory(ctx.boundary, path.dirname(path.join(ctx.project.projectDir, destinationRelative)), 'project');
    const destinationAbsolute = env.assertSafePath(
      ctx.boundary,
      path.join(ctx.project.projectDir, destinationRelative),
      {expect: 'file', subtree: 'project'},
    );
    const rights = env.arg('rights', 'Derived locally from the recorded provider output; no third-party rights');
    const outcome = env.normalizeVideo({
      sourcePath: sourceAbsolute,
      destinationPath: destinationAbsolute,
      label: `${jobId} provider output`,
      targetFps,
      targetWidth,
      targetHeight,
      requiredDurationSeconds,
    });
    const timing = env.frameTimingPolicy(outcome);
    const record = {
      schemaVersion: 1,
      normalizationVersion: env.NORMALIZATION_VERSION,
      jobId,
      providerTaskId: job.execution.providerTaskId,
      original: {
        path: sourceRelative.split(path.sep).join('/'),
        sha256: env.sha256File(sourceAbsolute),
        bytes: statSync(sourceAbsolute).size,
        inspection: outcome.source,
      },
      derived: {
        path: destinationRelative,
        sha256: env.sha256File(destinationAbsolute),
        bytes: statSync(destinationAbsolute).size,
        inspection: outcome.derived,
      },
      profile: outcome.profile,
      arguments: outcome.arguments,
      timing: {
        sourceFrameRate: outcome.source.averageFrameRate,
        targetFrameRate: outcome.profile.targetFps,
        sourceDurationSeconds: outcome.source.durationSeconds,
        derivedDurationSeconds: outcome.derived.durationSeconds,
        frameDuplicationPolicy: timing.frameDuplicationPolicy,
        frameDropPolicy: timing.frameDropPolicy,
      },
      rotationCorrection: outcome.rotationCorrection,
      rights,
      review: 'pending',
      createdAt: new Date().toISOString(),
    };
    env.writeProjectJson(ctx.boundary, `${env.GENERATION_PATHS.reports}/${jobId}-normalization.json`, record);
    const updated = {
      ...job,
      result: {
        ...job.result,
        derived: {
          kind: 'video',
          path: destinationRelative,
          sha256: record.derived.sha256,
          bytes: record.derived.bytes,
          marker: 'provider-output',
          originalPath: record.original.path,
          originalSha256: record.original.sha256,
          normalizationVersion: env.NORMALIZATION_VERSION,
        },
        inspectedAt: new Date().toISOString(),
      },
    };
    const all = env.jobsOrEmpty(ctx.project).filter((entry) => entry.jobId !== jobId);
    all.push(updated);
    env.persistJobs(ctx.boundary, all);
    console.log(JSON.stringify({
      projectId: env.projectId,
      jobId,
      normalized: true,
      original: {path: record.original.path, sha256: record.original.sha256},
      derived: {path: record.derived.path, sha256: record.derived.sha256},
      profile: record.profile,
      rotationCorrection: record.rotationCorrection,
      timing: record.timing,
      note: 'The provider original is untouched; the derived copy stays pending review.',
    }, null, 2));
    return 0;
  }

  if (command === 'compare-media') {
    const originalArg = env.arg('original');
    const derivedArg = env.arg('derived');
    if (!originalArg || !derivedArg) env.fail('--original and --derived are required');
    const ctx = env.loadContext();
    const originalAbsolute = env.resolveProjectRelativePath(ctx.project.projectDir, originalArg, {engineRoot: env.repoRoot});
    const derivedAbsolute = env.resolveProjectRelativePath(ctx.project.projectDir, derivedArg, {engineRoot: env.repoRoot});
    const original = env.inspectVideoDeep(originalAbsolute, 'original');
    const derived = env.inspectVideoDeep(derivedAbsolute, 'derived');
    const compatible =
      derived.container.split(',').includes('mp4')
      && derived.codec === 'h264'
      && derived.pixelFormat === env.NORMALIZATION_PROFILE.pixelFormat
      && Math.abs(derived.rotation) < 0.01
      && derived.decodesCleanly
      && derived.audioStreamCount === 0;
    console.log(JSON.stringify({
      projectId: env.projectId,
      original: {path: originalArg, sha256: env.sha256File(originalAbsolute), inspection: original},
      derived: {path: derivedArg, sha256: env.sha256File(derivedAbsolute), inspection: derived},
      rendererCompatible: compatible,
      differences: {
        codec: original.codec === derived.codec ? 'unchanged' : `${original.codec} -> ${derived.codec}`,
        pixelFormat: original.pixelFormat === derived.pixelFormat ? 'unchanged' : `${original.pixelFormat} -> ${derived.pixelFormat}`,
        frameRate: original.averageFrameRate === derived.averageFrameRate ? 'unchanged' : `${original.averageFrameRate} -> ${derived.averageFrameRate}`,
        rotation: original.rotation === derived.rotation ? 'unchanged' : `${original.rotation} -> ${derived.rotation}`,
        audioStreams: `${original.audioStreamCount} -> ${derived.audioStreamCount}`,
      },
      note: 'Both files are retained; the original hash is the provenance anchor.',
    }, null, 2));
    return compatible ? 0 : 1;
  }

  return UNHANDLED;
}
