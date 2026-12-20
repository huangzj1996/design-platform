import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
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

  it('uses the supplied system trash operation after confirmation', async () => {
    const confirm = vi.fn().mockResolvedValue(true);
    const trashItem = vi.fn().mockResolvedValue(undefined);
    expect(await trashDesignFile(originalPath, trashItem, confirm)).toEqual({
      status: 'deleted',
      filePath: originalPath,
    });
    expect(confirm).toHaveBeenCalledExactlyOnceWith(originalPath);
    expect(trashItem).toHaveBeenCalledExactlyOnceWith(originalPath);
  });

  it('reports a trash failure while the original remains accessible', async () => {
    const confirm = vi.fn().mockResolvedValue(true);
    const trashItem = vi.fn().mockRejectedValue(new Error('回收站不可用'));
    expect(
      await trashDesignFile(originalPath, trashItem, confirm),
    ).toMatchObject({
      status: 'failed',
    });
    expect(confirm).toHaveBeenCalledExactlyOnceWith(originalPath);
    await expect(readFile(originalPath, 'utf8')).resolves.toBe(contents);
  });

  it('asks before trashing and leaves the disk file untouched when cancelled', async () => {
    const confirm = vi.fn().mockResolvedValue(false);
    const trashItem = vi.fn().mockResolvedValue(undefined);

    expect(await trashDesignFile(originalPath, trashItem, confirm)).toEqual({
      status: 'cancelled',
    });
    expect(confirm).toHaveBeenCalledExactlyOnceWith(originalPath);
    expect(trashItem).not.toHaveBeenCalled();
    await expect(readFile(originalPath, 'utf8')).resolves.toBe(contents);
  });

  it('trashes the disk V1 only after confirmation, never the unsaved V2', async () => {
    const unsavedV2 = '{"version":2,"children":[{"id":"v2"}]}';
    const events: string[] = [];
    const confirm = vi.fn(async () => {
      events.push(`confirm:${await readFile(originalPath, 'utf8')}`);
      return true;
    });
    const trashItem = vi.fn(async (target: string) => {
      events.push(`trash:${await readFile(target, 'utf8')}`);
      await rename(target, `${target}.trashed`);
    });

    const result = await trashDesignFile(originalPath, trashItem, confirm);

    expect(result).toEqual({ status: 'deleted', filePath: originalPath });
    expect(events).toEqual([`confirm:${contents}`, `trash:${contents}`]);
    expect(events).not.toContain(`trash:${unsavedV2}`);
    await expect(readFile(originalPath, 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(readFile(`${originalPath}.trashed`, 'utf8')).resolves.toBe(
      contents,
    );
  });

  it('does not trash a file that changes while confirmation is open', async () => {
    const confirm = vi.fn(async () => {
      await writeFile(originalPath, '{"version":2,"children":[1]}', 'utf8');
      return true;
    });
    const trashItem = vi.fn().mockResolvedValue(undefined);

    expect(
      await trashDesignFile(originalPath, trashItem, confirm),
    ).toMatchObject({
      status: 'failed',
    });
    expect(trashItem).not.toHaveBeenCalled();
    await expect(readFile(originalPath, 'utf8')).resolves.toBe(
      '{"version":2,"children":[1]}',
    );
  });

  it('reports an already missing file without confirmation or trashing', async () => {
    await rm(originalPath);
    const confirm = vi.fn().mockResolvedValue(true);
    const trashItem = vi.fn().mockResolvedValue(undefined);

    for (const filePath of [
      originalPath,
      path.join(directory, '外部移动.pen'),
    ]) {
      expect(await trashDesignFile(filePath, trashItem, confirm)).toEqual({
        status: 'missing',
        filePath,
      });
    }
    expect(
      await renameDesignFile({ filePath: originalPath, newName: '新稿' }),
    ).toMatchObject({
      status: 'failed',
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(trashItem).not.toHaveBeenCalled();
  });

  it('rejects invalid paths even when the target does not exist', async () => {
    const confirm = vi.fn();
    const trashItem = vi.fn();
    for (const filePath of [
      'relative.json',
      path.join(directory, 'missing.txt'),
    ]) {
      expect(await trashDesignFile(filePath, trashItem, confirm)).toMatchObject(
        {
          status: 'failed',
        },
      );
    }
    expect(confirm).not.toHaveBeenCalled();
    expect(trashItem).not.toHaveBeenCalled();
  });

  it('still reports ENOENT from the trash operation as a failure', async () => {
    const trashItem = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('trash unavailable'), { code: 'ENOENT' }),
      );
    expect(
      await trashDesignFile(originalPath, trashItem, async () => true),
    ).toMatchObject({
      status: 'failed',
    });
    expect(trashItem).toHaveBeenCalledExactlyOnceWith(originalPath);
    await expect(readFile(originalPath, 'utf8')).resolves.toBe(contents);
  });

  it('never trashes or renames a directory even when its name ends in json', async () => {
    const source = path.join(directory, '文件夹.json');
    await mkdir(source);
    const confirm = vi.fn().mockResolvedValue(true);
    const trashItem = vi.fn();
    expect(await trashDesignFile(source, trashItem, confirm)).toMatchObject({
      status: 'failed',
    });
    expect(confirm).not.toHaveBeenCalled();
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
