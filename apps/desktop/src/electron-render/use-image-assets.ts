import type { DesignDocument } from '@design-ai/design-schema';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  LoadImageAssetsInput,
  LoadImageAssetsResult,
} from '../electron-preload/contract';
import { collectCanvasImageUrls } from './canvas-scene';
import { errorMessage } from './error-message';

/** Shared empty asset maps, so an untouched design keeps stable identities. */
const NO_IMAGE_ASSETS: ReadonlyMap<string, string> = new Map();

export interface ImageAssets {
  /** Loadable sources for the design's image references, keyed by declaration. */
  readonly sources: ReadonlyMap<string, string>;
  /** Reasons of image references that could not be loaded. */
  readonly errors: ReadonlyMap<string, string>;
  /** Re-reads every image reference after a failed load. */
  readonly retry: () => void;
}

/**
 * Resolves the image references of one design through the main process. Each
 * failure keeps its reason beside the reference so the inspector can show it
 * and retry, while the other layers keep rendering.
 */
export function useImageAssets(
  document: DesignDocument | null,
  filePath: string | null,
  loadImageAssets: (
    input: LoadImageAssetsInput,
  ) => Promise<LoadImageAssetsResult>,
): ImageAssets {
  const [sources, setSources] = useState(NO_IMAGE_ASSETS);
  const [errors, setErrors] = useState(NO_IMAGE_ASSETS);
  const [loadVersion, setLoadVersion] = useState(0);
  const urls = useMemo(
    () => (document === null ? [] : collectCanvasImageUrls(document)),
    [document],
  );
  // Image references change far less often than property previews, so a
  // signature keeps every committed edit from re-reading the same assets.
  const urlSignature = JSON.stringify(urls);
  const urlsRef = useRef(urls);
  urlsRef.current = urls;

  useEffect(() => {
    const currentUrls = urlsRef.current;
    if (currentUrls.length === 0) {
      setSources(NO_IMAGE_ASSETS);
      setErrors(NO_IMAGE_ASSETS);
      return;
    }
    let cancelled = false;
    void loadImageAssets({ filePath, urls: currentUrls })
      .then((result) => {
        if (cancelled) {
          return;
        }
        const nextSources = new Map<string, string>();
        const nextErrors = new Map<string, string>();
        for (const asset of result.assets) {
          if (asset.error !== undefined) {
            nextErrors.set(asset.url, asset.error.message);
          } else if (asset.source !== undefined) {
            nextSources.set(asset.url, asset.source);
          }
        }
        setSources(nextSources);
        setErrors(nextErrors);
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        const nextErrors = new Map<string, string>();
        for (const url of currentUrls) {
          nextErrors.set(url, errorMessage(error));
        }
        setSources(NO_IMAGE_ASSETS);
        setErrors(nextErrors);
      });
    return () => {
      cancelled = true;
    };
  }, [urlSignature, filePath, loadVersion, loadImageAssets]);

  return {
    sources,
    errors,
    retry: () => setLoadVersion((version) => version + 1),
  };
}
