import {
  AbsoluteFill,
  Audio,
  Img,
  cancelRender,
  continueRender,
  delayRender,
  staticFile,
  useCurrentFrame,
} from 'remotion';
import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {RenderProjectSnapshot, RenderProjectShot} from '../config/types';
import {createDefaultSceneRegistry, DEFAULT_SCENE_REGISTRY} from '../scenes/registry';
import type {SceneRenderer} from '../scenes/types';
import {buildSceneFrameInfo} from '../timeline/frameClock';
import {resolveShotAtFrame, resolveShots} from '../timeline/resolver';
import {drawTypography, typographyFontFamily} from '../render/typography';

export type FactoryFilmProps = {
  project: RenderProjectSnapshot;
  extraRenderers?: SceneRenderer[];
};

const flattenShots = (project: RenderProjectSnapshot): RenderProjectShot[] =>
  project.chapters.flatMap((chapter) => chapter.shots);

const collectFontAssetIds = (project: RenderProjectSnapshot): string[] => {
  const ids = new Set<string>();
  for (const shot of flattenShots(project)) {
    if (shot.typography) ids.add(shot.typography.fontAssetId);
  }
  return [...ids].sort();
};

export const FactoryFilm: React.FC<FactoryFilmProps> = ({project, extraRenderers}) => {
  const frame = useCurrentFrame();
  const ref = useRef<HTMLCanvasElement>(null);
  const fontAssetIds = useMemo(() => collectFontAssetIds(project), [project]);
  const [fontHandle] = useState<number | null>(() =>
    fontAssetIds.length > 0 ? delayRender('typography-fonts') : null,
  );
  const [fontsReady, setFontsReady] = useState(fontAssetIds.length === 0);
  const pendingHandle = useRef<number | null>(fontHandle);

  const registry = useMemo(() => {
    if (!extraRenderers || extraRenderers.length === 0) return DEFAULT_SCENE_REGISTRY;
    const created = createDefaultSceneRegistry();
    for (const renderer of extraRenderers) created.register(renderer);
    return created;
  }, [extraRenderers]);

  const resolvedShots = useMemo(
    () =>
      resolveShots(
        project.chapters.map((chapter) => ({
          id: chapter.id,
          title: chapter.title,
          startFrame: chapter.startFrame,
          endFrame: chapter.endFrame,
          shots: chapter.shots,
        })),
      ),
    [project],
  );

  // Load approved typography fonts through the browser FontFace API from the
  // locally staged public dir, then release the render gate. No network, and the
  // text is never drawn with a silent fallback face.
  useEffect(() => {
    if (fontAssetIds.length === 0) {
      setFontsReady(true);
      return undefined;
    }
    let cancelled = false;
    const loads: Promise<unknown>[] = [];
    let missing: string | null = null;
    for (const id of fontAssetIds) {
      const relative = project.publicAssets[id];
      if (!relative) {
        missing = id;
        break;
      }
      const family = typographyFontFamily(id);
      const face = new FontFace(family, `url("${staticFile(relative)}")`);
      loads.push(face.load().then((loaded) => {
        (document.fonts as unknown as {add: (font: FontFace) => void}).add(loaded);
      }));
    }
    if (missing) {
      cancelRender(new Error(`Typography font asset ${missing} is not staged`));
      return undefined;
    }
    Promise.all(loads)
      .then(() => {
        if (cancelled) return;
        // Re-render with the loaded font; the layout effect releases the render
        // gate only after it has actually redrawn the frame with the font.
        setFontsReady(true);
      })
      .catch((error) => {
        cancelRender(error instanceof Error ? error : new Error(String(error)));
      });
    return () => {
      cancelled = true;
    };
  }, [fontAssetIds, project.publicAssets]);

  const shot = resolveShotAtFrame(resolvedShots, frame, project.output.durationInFrames);
  const renderer = registry.get(shot.shot.renderer);
  const MediaComponent = renderer.mode === 'media' ? renderer.Component : null;
  const canvasRenderer = renderer.mode === 'media' ? null : renderer;
  const size = canvasRenderer
    ? canvasRenderer.canvasSize(project, shot.shot as RenderProjectShot)
    : null;
  const samplingFps = canvasRenderer
    ? canvasRenderer.samplingFps(project, shot.shot as RenderProjectShot)
    : null;
  const isPixel = canvasRenderer
    ? canvasRenderer.pixelated ?? canvasRenderer.kind === 'pixel-canvas'
    : false;
  const backgroundPublicPath =
    canvasRenderer && shot.shot.params.assetId
      ? project.publicAssets[shot.shot.params.assetId]
      : undefined;

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas || !canvasRenderer || !size || samplingFps === null) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = !isPixel;
    ctx.clearRect(0, 0, size.width, size.height);

    const frameInfo = buildSceneFrameInfo(
      frame,
      shot.shot.startFrame,
      project.output.fps,
      samplingFps,
      project.output.durationInFrames,
    );
    canvasRenderer.render(ctx, {
      project,
      shot: shot.shot as RenderProjectShot,
      frame: frameInfo,
      publicAssets: project.publicAssets,
    });

    const typography = shot.shot.typography;
    if (typography && fontsReady) {
      drawTypography(
        ctx,
        typography,
        frameInfo.localFrame,
        shot.shot.endFrame - shot.shot.startFrame,
        size.width,
        size.height,
        project.visual.style?.id,
      );
    }
    if (pendingHandle.current !== null && fontsReady) {
      continueRender(pendingHandle.current);
      pendingHandle.current = null;
    }
  }, [canvasRenderer, fontsReady, frame, isPixel, project, samplingFps, shot, size?.height, size?.width]);

  return (
    <AbsoluteFill
      data-project={project.projectId}
      data-shot={shot.shot.id}
      data-renderer={renderer.kind}
      style={{backgroundColor: '#000'}}
    >
      {MediaComponent ? (
        <MediaComponent
          project={project}
          shot={shot.shot as RenderProjectShot}
          publicAssets={project.publicAssets}
        />
      ) : (
        <>
          {backgroundPublicPath ? (
            <Img
              src={staticFile(backgroundPublicPath)}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
              }}
            />
          ) : null}
          {canvasRenderer && size ? (
            <canvas
              ref={ref}
              width={size.width}
              height={size.height}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                imageRendering: isPixel ? 'pixelated' : 'auto',
              }}
            />
          ) : null}
        </>
      )}
      {project.audioPublicPath ? <Audio src={staticFile(project.audioPublicPath)} /> : null}
    </AbsoluteFill>
  );
};

export {flattenShots};
