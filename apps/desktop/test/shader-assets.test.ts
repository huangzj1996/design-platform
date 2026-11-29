import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  loadShaderAssets,
  type ShaderFetchResponse,
} from '../src/electron-main/shader-assets';

const SOURCE = `precision mediump float;
uniform float strength;
void main() { gl_FragColor = vec4(strength); }`;

let directory: string;
let designFilePath: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-shaders-'));
  designFilePath = path.join(directory, 'effects.json');
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function shaderResponse(
  text: string,
  options: { ok?: boolean; status?: number } = {},
): ShaderFetchResponse {
  return {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    text: async () => text,
  };
}

describe('loadShaderAssets', () => {
  it('reads local GLSL sources relative to the design file', async () => {
    await mkdir(path.join(directory, 'shaders'), { recursive: true });
    await writeFile(path.join(directory, 'shaders', 'glow.frag'), SOURCE);

    const result = await loadShaderAssets(
      { filePath: designFilePath, urls: ['shaders/glow.frag'] },
      directory,
    );

    expect(result.assets).toEqual([
      { url: 'shaders/glow.frag', source: SOURCE },
    ]);
  });

  it('reports every failed reference beside the others', async () => {
    await mkdir(path.join(directory, '..shaders'), { recursive: true });
    await writeFile(path.join(directory, '..shaders', 'ok.frag'), SOURCE);

    const result = await loadShaderAssets(
      {
        filePath: designFilePath,
        urls: [
          '..shaders/ok.frag',
          '../outside.frag',
          'shaders/missing.frag',
          '   ',
          'ftp://example.com/glow.frag',
        ],
      },
      directory,
    );

    expect(result.assets[0]).toEqual({
      url: '..shaders/ok.frag',
      source: SOURCE,
    });
    for (const asset of result.assets.slice(1)) {
      expect(asset.source).toBeUndefined();
      expect(asset.error?.code).toBe('shader_load_error');
      expect(asset.error?.path).toBe('$');
    }
    expect(result.assets[1]?.error?.message).toContain('设计稿');
    expect(result.assets[3]?.error?.message).toContain('为空');
    expect(result.assets[4]?.error?.message).toContain('协议');
  });

  it('fetches remote shader text and reports failed responses', async () => {
    const requested: string[] = [];
    const result = await loadShaderAssets(
      {
        filePath: designFilePath,
        urls: [
          'https://example.com/glow.frag',
          'https://example.com/missing.frag',
        ],
      },
      directory,
      {
        fetch: async (url) => {
          requested.push(url);
          return url.endsWith('glow.frag')
            ? shaderResponse(SOURCE)
            : shaderResponse('', { ok: false, status: 404 });
        },
      },
    );

    expect(requested).toEqual([
      'https://example.com/glow.frag',
      'https://example.com/missing.frag',
    ]);
    expect(result.assets[0]).toEqual({
      url: 'https://example.com/glow.frag',
      source: SOURCE,
    });
    expect(result.assets[1]).toMatchObject({
      url: 'https://example.com/missing.frag',
      error: { code: 'shader_load_error' },
    });
    expect(result.assets[1]?.error?.message).toContain('404');
  });

  it('decodes text data URLs and caches repeated references', async () => {
    let reads = 0;
    const encoded = `data:text/plain;base64,${Buffer.from(SOURCE).toString('base64')}`;
    const result = await loadShaderAssets(
      { filePath: designFilePath, urls: [encoded, encoded] },
      directory,
      {
        readFile: async () => {
          reads += 1;
          throw new Error('unused');
        },
      },
    );

    expect(reads).toBe(0);
    expect(result.assets).toEqual([
      { url: encoded, source: SOURCE },
      { url: encoded, source: SOURCE },
    ]);
  });
});
