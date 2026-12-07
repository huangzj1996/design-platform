import type { SaveDialogOptions, SaveDialogReturnValue } from 'electron';
import {
  mkdtemp,
  rename,
  rmdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { types } from 'node:util';
import { createDiagnostic, isPlainObject } from '@design-ai/design-schema';
import {
  isLayerExportFormat,
  LAYER_EXPORT_FORMATS,
  LAYER_EXPORT_SCALES,
} from '@design-ai/editor-core';
import {
  DesktopDiagnosticCodes,
  type SaveLayerExportInput,
  type SaveLayerExportResult,
} from '../electron-preload/contract';
import { designDirectory } from './asset-path';
import { errorMessage } from './error-message';

function isAbsolutePath(value: unknown): value is string {
  return (
    typeof value === 'string' && path.isAbsolute(value) && !value.includes('\0')
  );
}

function parseRequest(input: unknown): SaveLayerExportInput {
  if (!isPlainObject(input)) throw new Error('无效的导出请求');
  const { format, scale: requestedScale, elementName, filePath, bytes } = input;

  if (!isLayerExportFormat(format)) {
    throw new Error('不支持的导出格式');
  }
  const scale = LAYER_EXPORT_SCALES.find((option) => option === requestedScale);
  if (scale === undefined) {
    throw new Error('无效的导出倍率');
  }
  if (typeof elementName !== 'string') {
    throw new Error('无效的元素名');
  }
  if (filePath !== null && !isAbsolutePath(filePath)) {
    throw new Error('无效的源设计稿路径');
  }
  if (!types.isUint8Array(bytes) || bytes.byteLength === 0) {
    throw new Error('无效的导出数据');
  }
  return {
    format,
    scale,
    elementName,
    filePath,
    bytes,
  };
}

function exportBaseName(elementName: string): string {
  const name = Array.from(elementName.trim(), (character) =>
    character.charCodeAt(0) < 32 || /[\\/<>:"|?*]/.test(character)
      ? '_'
      : character,
  )
    .join('')
    .replace(/[. ]+$/, '');
  if (name === '') return '图层';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    return `_${name}`;
  }
  return name;
}

async function isSourceFile(
  source: string | null,
  destination: string,
): Promise<boolean> {
  if (source === null) return false;
  if (path.relative(source, destination) === '') return true;

  try {
    const [original, target] = await Promise.all([
      stat(source, { bigint: true }),
      stat(destination, { bigint: true }),
    ]);
    return original.dev === target.dev && original.ino === target.ino;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

export async function saveLayerExport(
  request: unknown,
  projectDirectory: string,
  choosePath: (options: SaveDialogOptions) => Promise<SaveDialogReturnValue>,
): Promise<SaveLayerExportResult> {
  try {
    const input = parseRequest(request);
    const { name, extensions } = LAYER_EXPORT_FORMATS[input.format];
    const baseName = exportBaseName(input.elementName);
    const suffix = input.scale === 1 ? '' : `@${input.scale}x`;
    const defaultDirectory = designDirectory(input.filePath, projectDirectory);
    const selection = await choosePath({
      title: '导出图层',
      defaultPath: path.join(
        defaultDirectory,
        `${baseName}${suffix}.${extensions[0]}`,
      ),
      filters: [{ name, extensions: [...extensions] }],
      properties: ['showOverwriteConfirmation'],
    });
    if (selection.canceled || !selection.filePath) {
      return { status: 'cancelled' };
    }

    const filePath = selection.filePath;
    if (!isAbsolutePath(filePath)) {
      throw new Error('请选择有效的导出文件路径');
    }
    if (await isSourceFile(input.filePath, filePath)) {
      throw new Error('导出文件不能覆盖源设计稿，请选择其他文件名');
    }
    const extension = path.extname(filePath).slice(1).toLowerCase();
    if (!extensions.some((value) => value === extension)) {
      const allowed = extensions.map((value) => `.${value}`).join(' 或 ');
      throw new Error(`请为 ${name} 导出文件使用 ${allowed} 扩展名`);
    }
    const temporaryDirectory = await mkdtemp(
      path.join(path.dirname(filePath), '.layer-export-'),
    );
    const temporaryFile = path.join(temporaryDirectory, 'layer');
    try {
      await writeFile(temporaryFile, input.bytes);
      await rename(temporaryFile, filePath);
      return { status: 'exported', filePath };
    } finally {
      await unlink(temporaryFile).catch(() => {});
      await rmdir(temporaryDirectory).catch(() => {});
    }
  } catch (error) {
    return {
      status: 'failed',
      errors: [
        createDiagnostic(
          DesktopDiagnosticCodes.fileWriteError,
          '$',
          `无法导出图层：${errorMessage(error)}`,
        ),
      ],
    };
  }
}
