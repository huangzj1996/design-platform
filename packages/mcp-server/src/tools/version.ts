import { createHash } from 'node:crypto';
import type { DesignDocument } from '@design-ai/design-schema';

export function documentVersion(document: DesignDocument, revision: number) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        revision,
        document.children,
        document.variables,
        document.layoutFallbacks,
      ]),
    )
    .digest('hex');
}
