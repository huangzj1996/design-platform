import { constants } from 'node:fs';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDiagnostic, type Diagnostic } from '@design-ai/design-schema';
import { errorMessage, isFileExists } from './error-message';
import {
  DesktopDiagnosticCodes,
  type ChooseImageAssetResult,
  type LoadedImageAsset,
  type LoadImageAssetsInput,
  type LoadImageAssetsResult,
} from '../electron-preload/contract';

/** Directory created beside the design document for copied local images. */
const ASSETS_DIRECTORY = 'assets';

const MAX_COPY_ATTEMPTS = 10_000;
/** A remote image that does not answer in this window reports a load failure. */
const REMOTE_IMAGE_TIMEOUT_MS = 15_000;

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
};

/** Extensions of the images the picker offers and the loader can resolve. */
export const IMAGE_FILE_EXTENSIONS: readonly string[] = Object.keys(
  MIME_BY_EXTENSION,
).map((extension) => extension.slice(1));

/** One remote image response; the subset of `fetch` the loader reads. */
export interface ImageFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface ImageAssetDependencies {
  mkdir?: (target: string, options: { recursive: true }) => Promise<unknown>;
  copyFile?: (source: string, target: string, mode?: number) => Promise<void>;
  readFile?: (target: string) => Promise<Buffer>;
  fetch?: (url: string) => Promise<ImageFetchResponse>;
}

function copyFailure(message: string): ChooseImageAssetResult {
  return {
    status: 'failed',
    errors: [
      createDiagnostic(
        DesktopDiagnosticCodes.imageCopyError,
        '$',
        `无法复制图片资源：${message}`,
      ),
    ],
  };
}

function loadError(url: string, message: string): Diagnostic {
  return createDiagnostic(
    DesktopDiagnosticCodes.imageLoadError,
    '$',
    `无法加载图片“${url}”：${message}`,
  );
}

/** Directory that owns a design's `assets` folder. */
function designDirectory(
  filePath: string | null,
  projectDirectory: string,
): string {
  return filePath === null
    ? path.resolve(projectDirectory)
    : path.dirname(filePath);
}

/**
 * Copies one local image into the design's sibling `assets` directory. The
 * first free `name.png`, `name-2.png` … name is used and an existing asset is
 * never overwritten. The returned reference is relative to the design file
 * and keeps forward slashes on every platform.
 */
export async function copyImageAsset(
  sourcePath: string,
  designFilePath: string | null,
  projectDirectory: string,
  dependencies: ImageAssetDependencies = {},
): Promise<ChooseImageAssetResult> {
  const copy = dependencies.copyFile ?? copyFile;
  const makeDirectory = dependencies.mkdir ?? mkdir;
  const assetsDirectory = path.join(
    designDirectory(designFilePath, projectDirectory),
    ASSETS_DIRECTORY,
  );

  try {
    await makeDirectory(assetsDirectory, { recursive: true });
  } catch (error) {
    return copyFailure(errorMessage(error));
  }

  const extension = path.extname(sourcePath);
  const baseName = path.basename(sourcePath, extension) || 'image';

  for (let attempt = 1; attempt <= MAX_COPY_ATTEMPTS; attempt += 1) {
    const name =
      attempt === 1
        ? `${baseName}${extension}`
        : `${baseName}-${attempt}${extension}`;
    const target = path.join(assetsDirectory, name);
    try {
      await copy(sourcePath, target, constants.COPYFILE_EXCL);
      return {
        status: 'chosen',
        url: `${ASSETS_DIRECTORY}/${name}`,
        filePath: target,
      };
    } catch (error) {
      if (isFileExists(error)) {
        continue;
      }
      return copyFailure(errorMessage(error));
    }
  }

  return copyFailure('资源目录中的文件名已全部被占用');
}

/** Image MIME type detected from the file's magic bytes. */
function detectedMimeType(bytes: Buffer): string | undefined {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes.toString('ascii', 1, 4) === 'PNG'
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return 'image/jpeg';
  }
  if (bytes.length >= 4 && bytes.toString('ascii', 0, 4) === 'GIF8') {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 2 && bytes.toString('ascii', 0, 2) === 'BM') {
    return 'image/bmp';
  }
  const head = bytes.toString('utf8', 0, 512).trimStart();
  if (
    head.startsWith('<?xml') ||
    head.startsWith('<!--') ||
    head.startsWith('<svg')
  ) {
    return 'image/svg+xml';
  }
  return undefined;
}

/** Image MIME type from the bytes, falling back to the reference's extension. */
function imageMimeType(bytes: Buffer, source: string): string {
  return (
    detectedMimeType(bytes) ??
    MIME_BY_EXTENSION[path.extname(source).toLowerCase()] ??
    'application/octet-stream'
  );
}

function dataUrl(bytes: Buffer, mimeType: string): string {
  return `data:${mimeType};base64,${bytes.toString('base64')}`;
}

/** Resolves a relative reference inside the design directory. */
function localPath(url: string, baseDirectory: string): string | Diagnostic {
  const resolved = path.isAbsolute(url)
    ? path.normalize(url)
    : path.resolve(baseDirectory, url);
  const relative = path.relative(baseDirectory, resolved);
  // A name such as `..photos` is a normal child; only the parent itself and
  // paths leaving the directory are rejected.
  if (
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return loadError(url, '本地图片必须位于设计稿所在目录内');
  }
  return resolved;
}

/** Converts one stored image reference into a loadable source. */
async function loadImage(
  url: string,
  baseDirectory: string,
  dependencies: ImageAssetDependencies,
): Promise<LoadedImageAsset> {
  const trimmed = url.trim();
  if (trimmed === '') {
    return { url, error: loadError(url, '图片地址为空') };
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed)?.[1]?.toLowerCase();
  if (scheme === 'data') {
    return /^data:image\//i.test(trimmed)
      ? { url, source: trimmed }
      : { url, error: loadError(url, '仅支持图片类的 data URL') };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    const fetchImage =
      dependencies.fetch ??
      ((target: string) =>
        fetch(target, {
          signal: AbortSignal.timeout(REMOTE_IMAGE_TIMEOUT_MS),
        }));
    try {
      const response = await fetchImage(trimmed);
      if (!response.ok) {
        return {
          url,
          error: loadError(url, `图片请求失败（HTTP ${response.status}）`),
        };
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const contentType = response.headers
        .get('content-type')
        ?.split(';', 1)[0]
        ?.trim();
      return {
        url,
        source: dataUrl(
          bytes,
          contentType !== undefined && contentType !== ''
            ? contentType
            : imageMimeType(bytes, trimmed),
        ),
      };
    } catch (error) {
      return { url, error: loadError(url, errorMessage(error)) };
    }
  }
  if (scheme !== undefined && scheme !== 'file') {
    return { url, error: loadError(url, '不支持的图片地址协议') };
  }

  let candidate: string | Diagnostic;
  try {
    candidate =
      scheme === 'file'
        ? localPath(fileURLToPath(trimmed), baseDirectory)
        : localPath(trimmed, baseDirectory);
  } catch (error) {
    return { url, error: loadError(url, errorMessage(error)) };
  }
  if (typeof candidate !== 'string') {
    return { url, error: candidate };
  }

  const read = dependencies.readFile ?? readFile;
  try {
    const bytes = await read(candidate);
    return {
      url,
      source: dataUrl(bytes, imageMimeType(bytes, candidate)),
    };
  } catch (error) {
    return { url, error: loadError(url, errorMessage(error)) };
  }
}

/**
 * Resolves every stored image reference of one design. Local assets are read
 * from the design's sibling directory, remote images are fetched, and each
 * failure is returned beside its reference so other layers keep rendering.
 */
export async function loadImageAssets(
  input: LoadImageAssetsInput,
  projectDirectory: string,
  dependencies: ImageAssetDependencies = {},
): Promise<LoadImageAssetsResult> {
  const baseDirectory = designDirectory(input.filePath, projectDirectory);
  const cache = new Map<string, Promise<LoadedImageAsset>>();
  const load = (url: string): Promise<LoadedImageAsset> => {
    let pending = cache.get(url);
    if (pending === undefined) {
      pending = loadImage(url, baseDirectory, dependencies);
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
