import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  renameDesignFile,
  trashDesignFile,
} from '../src/electron-main/manage-design-file';

let directory: string;
let originalPath: string;
const contents = '{"version":2,"children":[]}';

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-file-actions-'));
  originalPath = path.join(directory, '原稿.json');
  await writeFile(originalPath, contents, 'utf8');
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('design file actions', () => {
  it('renames a file in its directory and retains the extension and contents', async () => {
    const result = await renameDesignFile({
      filePath: originalPath,
      newName: '新版',
    });
    const target = path.join(directory, '新版.json');
    expect(result).toEqual({
      status: 'renamed',
      previousPath: originalPath,
      filePath: target,
    });
    await expect(readFile(target, 'utf8')).resolves.toBe(contents);
    await expect(readFile(originalPath, 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('also renames Pencil source files without converting their contents', async () => {
    const source = path.join(directory, '导入.pen');
    await writeFile(source, '{"version":"2.25"}', 'utf8');
    expect(
      await renameDesignFile({ filePath: source, newName: '布局.pen' }),
    ).toMatchObject({
      status: 'renamed',
    });
    await expect(
      readFile(path.join(directory, '布局.pen'), 'utf8'),
    ).resolves.toBe('{"version":"2.25"}');
  });

  it('does not overwrite an existing file', async () => {
    const target = path.join(directory, '已有.json');
    await writeFile(target, 'keep me', 'utf8');
    expect(
      await renameDesignFile({ filePath: originalPath, newName: '已有.json' }),
    ).toMatchObject({
      status: 'failed',
    });
    await expect(readFile(originalPath, 'utf8')).resolves.toBe(contents);
    await expect(readFile(target, 'utf8')).resolves.toBe('keep me');
  });

  it.each([
    '',
    '../外部.json',
    '..\\外部.json',
    'CON.json',
    '非法?.json',
    '更改类型.pen',
    '..',
  ])('rejects invalid name %j without moving the source', async (newName) => {
    expect(
      await renameDesignFile({ filePath: originalPath, newName }),
    ).toMatchObject({
      status: 'failed',
    });
    await expect(readFile(originalPath, 'utf8')).resolves.toBe(contents);
  });

  it('rolls back the new name if the original cannot be removed', async () => {
    const target = path.join(directory, '新版.json');
    const result = await renameDesignFile(
      { filePath: originalPath, newName: '新版.json' },
      { unlink: vi.fn().mockRejectedValue(new Error('文件正被占用')) },
    );
    expect(result.status).toBe('failed');
    await expect(readFile(originalPath, 'utf8')).resolves.toBe(contents);
    await expect(readFile(target, 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('uses the supplied system trash operation', async () => {
    const trashItem = vi.fn().mockResolvedValue(undefined);
    expect(await trashDesignFile(originalPath, trashItem)).toEqual({
      status: 'deleted',
      filePath: originalPath,
    });
    expect(trashItem).toHaveBeenCalledExactlyOnceWith(originalPath);
  });

  it('reports a trash failure while the original remains accessible', async () => {
    const trashItem = vi.fn().mockRejectedValue(new Error('回收站不可用'));
    expect(await trashDesignFile(originalPath, trashItem)).toMatchObject({
      status: 'failed',
    });
    await expect(readFile(originalPath, 'utf8')).resolves.toBe(contents);
  });

  it('never trashes or renames a directory even when its name ends in json', async () => {
    const source = path.join(directory, '文件夹.json');
    await mkdir(source);
    const trashItem = vi.fn();
    expect(await trashDesignFile(source, trashItem)).toMatchObject({
      status: 'failed',
    });
    expect(trashItem).not.toHaveBeenCalled();
    expect(
      await renameDesignFile({ filePath: source, newName: '新版.json' }),
    ).toMatchObject({
      status: 'failed',
    });
  });

  it('allows changing only the case of a file name', async () => {
    const source = path.join(directory, 'board.json');
    await writeFile(source, contents, 'utf8');
    expect(
      await renameDesignFile({ filePath: source, newName: 'Board.json' }),
    ).toMatchObject({
      status: 'renamed',
    });
    await expect(
      readFile(path.join(directory, 'Board.json'), 'utf8'),
    ).resolves.toBe(contents);
  });
});
