import { realpath } from 'node:fs/promises';
import path from 'node:path';

/** Match MCP's real directory without following a link at the file itself. */
export async function resolveDesignPath(filePath: string): Promise<string> {
  if (!/\.json$/i.test(filePath)) return filePath;
  return path.join(
    await realpath(path.dirname(filePath)),
    path.basename(filePath),
  );
}
