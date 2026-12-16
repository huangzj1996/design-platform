import path from 'node:path';
import { z } from 'zod';
import type { McpIdentity } from '../auth/access';
import type { AgentGrant } from '../auth/agents';
import type { McpDocuments } from '../documents';

export function externalQuery(documents: McpDocuments, identity: McpIdentity) {
  return {
    fields: { documentId: z.string().min(1) },
    handoff: undefined,
    async read(input: object) {
      if (!('documentId' in input) || typeof input.documentId !== 'string')
        throw new Error('设计稿不存在或无权读取');
      const { documentId } = input;
      const snapshot = await documents.read(identity, documentId);
      return {
        ...snapshot,
        assertReadable() {
          if (!documents.resolve(identity, documentId))
            throw new Error('设计稿不存在或无权读取');
        },
      };
    },
  };
}

export function agentQuery(agent: AgentGrant) {
  function assertReadable() {
    if (!agent.isActive()) throw new Error('TASK_INACTIVE');
  }
  return {
    fields: {},
    handoff: agent.role === 'worker' ? agent.handoff : undefined,
    async read() {
      const { document, revision, isActive, task, filePath } =
        await agent.task.read();
      assertReadable();
      return {
        revision,
        isActive,
        task,
        selection: undefined,
        document: { ...document, filePath },
        documentId: undefined,
        name: path.parse(filePath).name,
        permission: agent.role === 'coordinator' ? 'read' : 'read-write',
        isOpen: true,
        assertReadable,
      };
    },
  };
}

export type DocumentQuery = ReturnType<
  typeof externalQuery | typeof agentQuery
>;
