import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  copyImageAsset,
  loadImageAssets,
  type ImageFetchResponse,
} from '../src/electron-main/image-assets';

/** Smallest valid PNG signature plus a byte, enough for mime detection. */
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_DATA_URL = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;

let directory: string;
let sourceDirectory: string;
let designFilePath: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-assets-'));
  sourceDirectory = await mkdtemp(path.join(tmpdir(), 'design-ai-source-'));
  designFilePath = path.join(directory, 'photo-board.json');
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
  await rm(sourceDirectory, { recursive: true, force: true });
});

async function writeSource(
  name: string,
  contents = PNG_BYTES,
): Promise<string> {
  const filePath = path.join(sourceDirectory, name);
  await writeFile(filePath, contents);
  return filePath;
}

function imageResponse(
  bytes: Buffer = PNG_BYTES,
  options: { ok?: boolean; status?: number; contentType?: string | null } = {},
): ImageFetchResponse {
  return {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    headers: {
      get: (name) =>
        name.toLowerCase() === 'content-type'
          ? (options.contentType ?? 'image/png')
          : null,
    },
    arrayBuffer: async () =>
      bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer,
  };
}

describe('copyImageAsset', () => {
  it('copies a local image into assets next to the design with a relative reference', async () => {
    const source = await writeSource('photo.png');

    const result = await copyImageAsset(source, designFilePath, directory);

    expect(result).toMatchObject({
      status: 'chosen',
      url: 'assets/photo.png',
      filePath: path.join(directory, 'assets', 'photo.png'),
    });
    if (result.status !== 'chosen') {
      return;
    }
    await expect(readFile(result.filePath)).resolves.toEqual(PNG_BYTES);
  });

  it('never overwrites an occupied asset name', async () => {
    const source = await writeSource('photo.png', Buffer.from('first'));
    const first = await copyImageAsset(source, designFilePath, directory);
    await writeSource('photo.png', Buffer.from('second'));
    const second = await copyImageAsset(source, designFilePath, directory);

    expect(first.status).toBe('chosen');
    expect(second).toMatchObject({
      status: 'chosen',
      url: 'assets/photo-2.png',
    });
    if (first.status !== 'chosen' || second.status !== 'chosen') {
      return;
    }
    await expect(readFile(first.filePath)).resolves.toEqual(
      Buffer.from('first'),
    );
    await expect(readFile(second.filePath)).resolves.toEqual(
      Buffer.from('second'),
    );
  });

  it('places assets in the project directory for an unsaved draft', async () => {
    const source = await writeSource('draft.png');

    const result = await copyImageAsset(source, null, directory);

    expect(result).toMatchObject({
      status: 'chosen',
      url: 'assets/draft.png',
      filePath: path.join(directory, 'assets', 'draft.png'),
    });
  });

  it('reports a copy failure with the image copy diagnostic', async () => {
    const source = await writeSource('broken.png');

    const result = await copyImageAsset(source, designFilePath, directory, {
      copyFile: async () => {
        throw new Error('磁盘只读');
      },
    });

    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.errors[0]).toMatchObject({
        code: 'image_copy_error',
        path: '$',
      });
      expect(result.errors[0]?.message).toContain('磁盘只读');
    }
  });
});

describe('loadImageAssets', () => {
  it('reads local assets relative to the design as image data URLs', async () => {
    await copyImageAsset(
      await writeSource('photo.png'),
      designFilePath,
      directory,
    );

    const result = await loadImageAssets(
      { filePath: designFilePath, urls: ['assets/photo.png'] },
      directory,
    );

    expect(result.assets).toEqual([
      { url: 'assets/photo.png', source: PNG_DATA_URL },
    ]);
  });

  it('reports missing and out-of-directory references', async () => {
    const result = await loadImageAssets(
      {
        filePath: designFilePath,
        urls: ['assets/missing.png', '../outside.png'],
      },
      directory,
    );

    expect(result.assets).toHaveLength(2);
    expect(result.assets[0]).toMatchObject({
      url: 'assets/missing.png',
      error: { code: 'image_load_error', path: '$' },
    });
    expect(result.assets[1]).toMatchObject({
      url: '../outside.png',
      error: { code: 'image_load_error', path: '$' },
    });
    expect(result.assets[1]?.source).toBeUndefined();
    expect(result.assets[1]?.error?.message).toContain('设计稿');
  });

  it('allows a child directory whose name starts with two dots', async () => {
    const nested = path.join(directory, '..photos');
    await mkdir(nested, { recursive: true });
    await writeFile(path.join(nested, 'photo.png'), PNG_BYTES);

    const result = await loadImageAssets(
      { filePath: designFilePath, urls: ['..photos/photo.png'] },
      directory,
    );

    expect(result.assets).toEqual([
      { url: '..photos/photo.png', source: PNG_DATA_URL },
    ]);
  });

  it('fetches remote images and reports failed responses', async () => {
    const requested: string[] = [];
    const result = await loadImageAssets(
      {
        filePath: designFilePath,
        urls: [
          'https://example.com/remote.png',
          'https://example.com/missing.png',
        ],
      },
      directory,
      {
        fetch: async (url) => {
          requested.push(url);
          return url.endsWith('remote.png')
            ? imageResponse()
            : imageResponse(Buffer.from(''), {
                ok: false,
                status: 404,
                contentType: null,
              });
        },
      },
    );

    expect(requested).toEqual([
      'https://example.com/remote.png',
      'https://example.com/missing.png',
    ]);
    expect(result.assets[0]).toEqual({
      url: 'https://example.com/remote.png',
      source: PNG_DATA_URL,
    });
    expect(result.assets[1]).toMatchObject({
      url: 'https://example.com/missing.png',
      error: { code: 'image_load_error' },
    });
    expect(result.assets[1]?.error?.message).toContain('404');
  });

  it('passes data URLs through and rejects unsupported schemes', async () => {
    const result = await loadImageAssets(
      {
        filePath: designFilePath,
        urls: [PNG_DATA_URL, 'ftp://example.com/photo.png', '   '],
      },
      directory,
    );

    expect(result.assets[0]).toEqual({
      url: PNG_DATA_URL,
      source: PNG_DATA_URL,
    });
    expect(result.assets[1]?.error?.code).toBe('image_load_error');
    expect(result.assets[2]?.error?.message).toContain('为空');
  });
});
