import { isDeepStrictEqual } from 'node:util';
import type { DesignDocument } from '@design-ai/design-schema';
import type { ElementChanges } from '@design-ai/editor-core';
import type { Change } from '../electron-preload/conversations';
import { fingerprintSnapshot } from './fingerprint';
import { historyElements } from './mcp/agent-history';

export type SavedOrigins = {
  documentId: string;
  entries: [elementId: string, conversationId: string][];
};

export function originDigest(document: DesignDocument) {
  return fingerprintSnapshot({ ...document, filePath: undefined });
}

export class ElementOrigins {
  private readonly live = new Map<
    string,
    { creationRevision: number; addedRevision: number }
  >();
  private readonly creators = new Map<number, string>();

  constructor(
    ids: Iterable<string>,
    private readonly initial: Map<string, string>,
  ) {
    for (const id of ids)
      this.live.set(id, { creationRevision: 0, addedRevision: 0 });
  }

  apply({ removed, added, revision }: ElementChanges, conversationId?: string) {
    for (const id of removed) this.live.delete(id);
    for (const [id, creationRevision] of added) {
      this.live.set(id, { creationRevision, addedRevision: revision });
      if (conversationId && creationRevision === revision)
        this.creators.set(creationRevision, conversationId);
    }
  }

  identity(id: string) {
    const active = this.live.get(id);
    if (active)
      return JSON.stringify([
        id,
        active.creationRevision,
        active.addedRevision,
      ]);
  }

  *entries(): IterableIterator<[string, string]> {
    for (const [id, { creationRevision }] of this.live) {
      const owner = creationRevision
        ? this.creators.get(creationRevision)
        : this.initial.get(id);
      if (owner) yield [id, owner];
    }
  }

  forget(conversationId: string) {
    for (const [id, owner] of this.initial)
      if (owner === conversationId) this.initial.delete(id);
    for (const [revision, owner] of this.creators)
      if (owner === conversationId) this.creators.delete(revision);
  }
}

export function recoverVerifiedLegacyOrigins(
  current: ReturnType<typeof historyElements>,
  turns: Iterable<{ conversationId: string; outcome: string; changes: string }>,
) {
  const candidates = new Map<
    string,
    { owner: string; properties: Record<string, unknown> }
  >();
  for (const turn of turns) {
    try {
      const outcome = JSON.parse(turn.outcome);
      const changes: Change[] = JSON.parse(turn.changes);
      if (
        outcome?.status === 'interrupted' ||
        !Array.isArray(changes) ||
        typeof outcome?.changed !== 'boolean' ||
        (outcome.changed && !changes.length)
      ) {
        candidates.clear();
        continue;
      }
      if (!outcome.changed) continue;
      for (const {
        id,
        retired,
        property,
        before,
        after,
        name,
        type,
        parentId,
      } of changes) {
        const candidate = candidates.get(id);
        if (retired || !current.has(id)) {
          candidates.delete(id);
        } else if (property === 'element') {
          if (
            before === undefined &&
            after &&
            typeof after === 'object' &&
            'type' in after &&
            type === after.type &&
            'parentId' in after &&
            parentId === after.parentId &&
            name === (('name' in after && after.name) || '')
          ) {
            candidates.set(id, {
              owner: turn.conversationId,
              properties: { ...after },
            });
          } else candidates.delete(id);
        } else if (candidate) {
          if (!isDeepStrictEqual(candidate.properties[property], before))
            candidates.delete(id);
          else if (after === undefined) delete candidate.properties[property];
          else candidate.properties[property] = after;
        }
      }
    } catch {
      candidates.clear();
    }
  }
  const verified = new Map<string, string>();
  for (const [id, { owner, properties }] of candidates)
    if (isDeepStrictEqual(current.get(id)?.properties, properties))
      verified.set(id, owner);
  return verified;
}
