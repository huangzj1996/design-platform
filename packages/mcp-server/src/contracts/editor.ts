import type { DesignDocument } from '@design-ai/design-schema';

export interface CommittedSnapshot {
  document: DesignDocument;
  revision: number;
  selection: readonly string[];
  isActive: boolean;
  task: { status: 'idle' | 'running' };
}

/** Only an unloaded tab or absent file may fall back to a disk read. */
export type ReadSession = (
  filePath: string,
) => Promise<CommittedSnapshot | undefined>;

/** The editor holds its autosave queue until the new path has been applied. */
export type WithRename = (
  previousPath: string,
  filePath: string,
  commit: () => Promise<void>,
) => Promise<void>;
