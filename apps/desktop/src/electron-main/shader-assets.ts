import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDiagnostic, type Diagnostic } from '@design-ai/design-schema';
import { designDirectory, resolveLocalAssetPath } from './asset-path';
import { errorMessage } from './error-message';
import {
  DesktopDiagnosticCodes,
  type LoadedShaderAsset,
  type LoadShaderAssetsInput,
  type LoadShaderAssetsResult,
} from '../electron-preload/contract';

/** A remote shader that does not answer in this window reports a failure. */
const REMOTE_SHADER_TIMEOUT_MS = 15_000;

/** One remote shader response; the subset of `fetch` the loader reads. */
export interface ShaderFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}

export interface ShaderAssetDependencies {
  readFile?: (target: string, encoding: 'utf8') => Promise<string>;
  fetch?: (url: string) => Promise<ShaderFetchResponse>;
}

function loadError(url: string, message: string): Diagnostic {
  return createDiagnostic(
    DesktopDiagnosticCodes.shaderLoadError,
    '$',
    `无法加载着色器“${url}”：${message}`,
  );
}

/** Decodes the text payload of a `data:` URL. */
function dataUrlText(
  trimmed: string,
): { readonly text: string } | { readonly error: string } {
  const match = /^data:([^,]*),(.*)$/s.exec(trimmed);
  if (match === null) {
    return { error: 'data URL 格式无效' };
  }
  const metadata = match[1] ?? '';
  const payload = match[2] ?? '';
  try {
    return {
      text: /;base64(?:;|$)/i.test(metadata)
        ? Buffer.from(payload, 'base64').toString('utf8')
        : decodeURIComponent(payload),
    };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

/** Reads one stored shader reference as GLSL source text. */
async function loadShader(
  url: string,
  baseDirectory: string,
  dependencies: ShaderAssetDependencies,
): Promise<LoadedShaderAsset> {
  const trimmed = url.trim();
  if (trimmed === '') {
    return { url, error: loadError(url, '着色器地址为空') };
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed)?.[1]?.toLowerCase();
  if (scheme === 'data') {
    const decoded = dataUrlText(trimmed);
    return 'text' in decoded
      ? { url, source: decoded.text }
      : { url, error: loadError(url, decoded.error) };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    const fetchShader =
      dependencies.fetch ??
      ((target: string) =>
        fetch(target, {
          signal: AbortSignal.timeout(REMOTE_SHADER_TIMEOUT_MS),
        }));
    try {
      const response = await fetchShader(trimmed);
      if (!response.ok) {
        return {
          url,
          error: loadError(url, `着色器请求失败（HTTP ${response.status}）`),
        };
      }
      return { url, source: await response.text() };
    } catch (error) {
      return { url, error: loadError(url, errorMessage(error)) };
    }
  }
  if (scheme !== undefined && scheme !== 'file') {
    return { url, error: loadError(url, '不支持的着色器地址协议') };
  }

  let candidate: string;
  try {
    const local = await resolveLocalAssetPath(
      scheme === 'file' ? fileURLToPath(trimmed) : trimmed,
      baseDirectory,
    );
    if ('error' in local) {
      return { url, error: loadError(url, local.error) };
    }
    candidate = local.path;
  } catch (error) {
    return { url, error: loadError(url, errorMessage(error)) };
  }

  const read = dependencies.readFile ?? readFile;
  try {
    return { url, source: await read(candidate, 'utf8') };
  } catch (error) {
    return { url, error: loadError(url, errorMessage(error)) };
  }
}

/**
 * Resolves every shader reference of one design. Local files are read from
 * the design directory, remote files are fetched, and each failure stays
 * beside its reference so the other fill layers keep rendering.
 */
export async function loadShaderAssets(
  input: LoadShaderAssetsInput,
  projectDirectory: string,
  dependencies: ShaderAssetDependencies = {},
): Promise<LoadShaderAssetsResult> {
  const baseDirectory = designDirectory(input.filePath, projectDirectory);
  const cache = new Map<string, Promise<LoadedShaderAsset>>();
  const load = (url: string): Promise<LoadedShaderAsset> => {
    let pending = cache.get(url);
    if (pending === undefined) {
      pending = loadShader(url, baseDirectory, dependencies);
      cache.set(url, pending);
    }
    return pending;
  };

  const assets = await Promise.all(
    input.urls.map(async (url) => {
      try {
        return await load(url);
      } catch (error) {
        // A single malformed reference must not fail the other layers.
        return { url, error: loadError(url, errorMessage(error)) };
      }
    }),
  );
  return { assets };
}
