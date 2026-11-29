import type { DesignDocument } from '@design-ai/design-schema';
import {
  shaderFillKey,
  type ShaderFillSourceRequest,
} from '@design-ai/editor-core';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  LoadShaderAssetsInput,
  LoadShaderAssetsResult,
} from '../electron-preload/contract';
import { collectCanvasShaderFills } from './canvas-scene';
import { errorMessage } from './error-message';
import type { ShaderFillRenderer } from './shader-render';

/** Shared empty maps, so an untouched design keeps stable identities. */
const NO_SHADER_SOURCES: ReadonlyMap<string, string> = new Map();
const NO_SHADER_ERRORS: ReadonlyMap<string, string> = new Map();

export interface ShaderFills {
  /** Rendered PNG sources keyed by `shaderFillKey`. */
  readonly sources: ReadonlyMap<string, string>;
  /** Load or render failures keyed by the stored shader reference. */
  readonly errors: ReadonlyMap<string, string>;
  /** Re-reads and re-renders every shader fill after a failure. */
  readonly retry: () => void;
}

/**
 * Loads and rasterizes the shader fills of one design. A failed reference
 * keeps its reason beside the layer while other fills keep rendering; the
 * retry entry re-reads every source and renders the current parameters.
 */
export function useShaderFills(
  document: DesignDocument | null,
  filePath: string | null,
  loadShaderAssets: (
    input: LoadShaderAssetsInput,
  ) => Promise<LoadShaderAssetsResult>,
  renderShaderFill: ShaderFillRenderer,
): ShaderFills {
  const [sources, setSources] =
    useState<ReadonlyMap<string, string>>(NO_SHADER_SOURCES);
  const [errors, setErrors] =
    useState<ReadonlyMap<string, string>>(NO_SHADER_ERRORS);
  const [loadVersion, setLoadVersion] = useState(0);
  const fills = useMemo(
    () => (document === null ? [] : collectCanvasShaderFills(document)),
    [document],
  );
  // Shader fills change far less often than other properties, so a signature
  // keeps unrelated edits from reloading and recompiling the same sources.
  const signature = JSON.stringify(fills.map(shaderFillKey));
  const fillsRef = useRef(fills);
  fillsRef.current = fills;

  useEffect(() => {
    const current = fillsRef.current;
    if (current.length === 0) {
      setSources(NO_SHADER_SOURCES);
      setErrors(NO_SHADER_ERRORS);
      return;
    }
    let cancelled = false;

    const render = async (): Promise<void> => {
      const urls = [...new Set(current.map((fill) => fill.url))];
      let result: LoadShaderAssetsResult;
      try {
        result = await loadShaderAssets({ filePath, urls });
      } catch (error) {
        if (cancelled) {
          return;
        }
        const nextErrors = new Map<string, string>();
        for (const url of urls) {
          nextErrors.set(url, `无法加载着色器：${errorMessage(error)}`);
        }
        setSources(NO_SHADER_SOURCES);
        setErrors(nextErrors);
        return;
      }
      if (cancelled) {
        return;
      }

      const sourceByUrl = new Map<string, string>();
      const nextErrors = new Map<string, string>();
      for (const asset of result.assets) {
        if (asset.error !== undefined) {
          nextErrors.set(asset.url, asset.error.message);
        } else if (asset.source !== undefined) {
          sourceByUrl.set(asset.url, asset.source);
        }
      }

      const rendered = await Promise.all(
        current.map(async (fill: ShaderFillSourceRequest) => {
          const source = sourceByUrl.get(fill.url);
          if (source === undefined) {
            return undefined;
          }
          try {
            const url = await renderShaderFill({
              source,
              uniforms: fill.uniforms,
              width: fill.width,
              height: fill.height,
            });
            return [shaderFillKey(fill), url] as const;
          } catch (error) {
            nextErrors.set(
              fill.url,
              `无法渲染着色器“${fill.url}”：${errorMessage(error)}`,
            );
            return undefined;
          }
        }),
      );
      if (cancelled) {
        return;
      }
      setSources(
        new Map(
          rendered.filter(
            (entry): entry is readonly [string, string] => entry !== undefined,
          ),
        ),
      );
      setErrors(nextErrors);
    };

    void render();
    return () => {
      cancelled = true;
    };
  }, [signature, filePath, loadVersion, loadShaderAssets, renderShaderFill]);

  return {
    sources,
    errors,
    retry: () => setLoadVersion((version) => version + 1),
  };
}
