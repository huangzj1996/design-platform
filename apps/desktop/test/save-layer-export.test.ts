import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveLayerExport } from '../src/electron-main/save-layer-export';

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-layer-export-'));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

it('offers the scaled JPEG name and writes the bytes to the confirmed destination', async () => {
  const filePath = path.join(directory, 'selected.JPG');
  const bytes = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9);
  await writeFile(filePath, 'previous export');
  const choosePath = vi.fn(async () => ({ canceled: false, filePath }));

  const result = await saveLayerExport(
    {
      format: 'jpeg',
      scale: 2,
      elementName: '封面',
      filePath: path.join(directory, 'design.json'),
      bytes,
    },
    path.join(directory, 'default-project'),
    choosePath,
  );

  expect(choosePath).toHaveBeenCalledWith(
    expect.objectContaining({
      defaultPath: path.join(directory, '封面@2x.jpeg'),
      filters: [{ name: 'JPEG', extensions: ['jpeg', 'jpg'] }],
    }),
  );
  expect(result).toEqual({ status: 'exported', filePath });
  expect(await readFile(filePath)).toEqual(Buffer.from(bytes));
  expect(await readdir(directory)).toEqual(['selected.JPG']);
});

it('rejects a selected filename with an extension that disagrees with the selected format', async () => {
  const filePath = path.join(directory, 'selected.png');

  const result = await saveLayerExport(
    {
      format: 'svg',
      scale: 1,
      elementName: '标识',
      filePath: null,
      bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    },
    directory,
    async () => ({ canceled: false, filePath }),
  );

  expect(result).toMatchObject({
    status: 'failed',
    errors: [{ message: expect.stringContaining('.svg') }],
  });
  expect(await readdir(directory)).toEqual([]);
});

it('protects the source design when the selected path aliases it', async () => {
  const sourcePath = path.join(directory, 'design.json');
  const selectedPath = path.join(directory, 'existing.svg');
  await writeFile(sourcePath, 'original design');
  await link(sourcePath, selectedPath);

  const result = await saveLayerExport(
    {
      format: 'svg',
      scale: 1,
      elementName: '标识',
      filePath: sourcePath,
      bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    },
    directory,
    async () => ({ canceled: false, filePath: selectedPath }),
  );

  expect(result).toMatchObject({
    status: 'failed',
    errors: [{ message: expect.stringContaining('覆盖源设计稿') }],
  });
  expect(await readFile(selectedPath, 'utf8')).toBe('original design');
});

it.each([
  { override: { format: 'pdf' }, reason: '不支持的导出格式' },
  { override: { format: '__proto__' }, reason: '不支持的导出格式' },
  { override: { scale: 4 }, reason: '无效的导出倍率' },
  { override: { elementName: 7 }, reason: '无效的元素名' },
  { override: { filePath: 'relative.json' }, reason: '无效的源设计稿路径' },
  { override: { bytes: [1, 2, 3] }, reason: '无效的导出数据' },
  { override: { bytes: new Uint8Array() }, reason: '无效的导出数据' },
])(
  'validates $override before opening the save dialog',
  async ({ override, reason }) => {
    const choosePath = vi.fn(async () => ({ canceled: true, filePath: '' }));

    const result = await saveLayerExport(
      {
        format: 'png',
        scale: 1,
        elementName: '封面',
        filePath: null,
        bytes: Uint8Array.of(1),
        ...override,
      },
      directory,
      choosePath,
    );

    expect(result).toMatchObject({
      status: 'failed',
      errors: [{ message: expect.stringContaining(reason) }],
    });
    expect(choosePath).not.toHaveBeenCalled();
  },
);

it('offers a safe 1× filename and leaves the destination untouched on cancellation', async () => {
  const choosePath = vi.fn(async () => ({
    canceled: true,
    filePath: path.join(directory, 'ignored.png'),
  }));

  const result = await saveLayerExport(
    {
      format: 'png',
      scale: 1,
      elementName: '封面/方案\\图:层?.',
      filePath: null,
      bytes: Uint8Array.of(1),
    },
    directory,
    choosePath,
  );

  expect(choosePath).toHaveBeenCalledWith(
    expect.objectContaining({
      defaultPath: path.join(directory, '封面_方案_图_层_.png'),
      filters: [{ name: 'PNG', extensions: ['png'] }],
    }),
  );
  expect(result).toEqual({ status: 'cancelled' });
  expect(await readdir(directory)).toEqual([]);
});

it('reports a failed replacement and cleans up the incomplete export', async () => {
  const filePath = path.join(directory, 'selected.png');
  await mkdir(filePath);
  await writeFile(path.join(filePath, 'existing.txt'), 'existing content');

  const result = await saveLayerExport(
    {
      format: 'png',
      scale: 1,
      elementName: '封面',
      filePath: null,
      bytes: Uint8Array.of(1),
    },
    directory,
    async () => ({ canceled: false, filePath }),
  );

  expect(result).toMatchObject({
    status: 'failed',
    errors: [
      {
        code: 'file_write_error',
        message: expect.stringContaining('selected.png'),
      },
    ],
  });
  expect(await readFile(path.join(filePath, 'existing.txt'), 'utf8')).toBe(
    'existing content',
  );
  expect(await readdir(directory)).toEqual(['selected.png']);
});
