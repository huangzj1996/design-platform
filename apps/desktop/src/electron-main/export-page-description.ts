import {
  link,
  mkdir,
  mkdtemp,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import {
  createDiagnostic,
  exportVisibleDesignDocument,
  validateDesignDocument,
} from '@design-ai/design-schema';
import { designDirectory } from './asset-path';
import { errorMessage, isFileExists } from './error-message';
import {
  DesktopDiagnosticCodes,
  type ExportPageDescriptionResult,
} from '../electron-preload/contract';

/** Writes a new page JSON beside the design, so relative resources still resolve. */
export async function exportPageDescription(
  input: unknown,
  projectDirectory: string,
): Promise<ExportPageDescriptionResult> {
  const request = input as { document?: unknown; filePath?: unknown } | null;
  const filePath = request?.filePath;
  try {
    if (
      filePath !== null &&
      (typeof filePath !== 'string' || !path.isAbsolute(filePath))
    ) {
      throw new Error('无效的设计稿路径');
    }
    const source = validateDesignDocument(request?.document);
    if (!source.ok) {
      return { status: 'failed', errors: source.errors };
    }
    const result = validateDesignDocument(
      exportVisibleDesignDocument(source.document),
    );
    if (!result.ok) {
      return { status: 'failed', errors: result.errors };
    }

    const targetDirectory = designDirectory(filePath, projectDirectory);
    if (filePath === null) {
      await mkdir(targetDirectory, { recursive: true });
    }
    const baseName = filePath === null ? '未命名' : path.parse(filePath).name;
    const temporaryDirectory = await mkdtemp(
      path.join(targetDirectory, '.page-export-'),
    );
    const temporaryFile = path.join(temporaryDirectory, 'page.json');
    try {
      await writeFile(
        temporaryFile,
        `${JSON.stringify(result.document, null, 2)}\n`,
        'utf8',
      );
      for (let attempt = 1; attempt <= 10_000; attempt += 1) {
        const suffix = attempt === 1 ? '' : `-${attempt}`;
        const outputPath = path.join(
          targetDirectory,
          `${baseName}${suffix}.page.json`,
        );
        try {
          await link(temporaryFile, outputPath);
          return { status: 'exported', filePath: outputPath };
        } catch (error) {
          if (!isFileExists(error)) {
            throw error;
          }
        }
      }
      throw new Error('导出文件名已全部被占用');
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
          `无法导出页面：${errorMessage(error)}`,
        ),
      ],
    };
  }
}
