import type { DesignDocument, ElementType } from '@design-ai/design-schema';
import type { TaskBinding } from './tasks';
import type { AgentResult } from './contract';

export const HISTORY = 'design-ai:conversation';
export const HISTORY_WRITE = 'design-ai:conversation-write';
export const TOOL_DETAIL = 'design-ai:tool-detail';

export type HistoryWrite =
  | { type: 'draft'; sessionId: string; id: string; text: string }
  | { type: 'release'; sessionId: string }
  | {
      type: 'finish';
      binding: TaskBinding;
      outcome: AgentResult;
      document?: DesignDocument;
    };

export type ToolEvent = {
  type: 'tool';
  id: string;
  text: string;
  status: 'running' | 'completed' | 'failed' | 'interrupted';
};
export type ToolDetail = {
  args: unknown;
  durationMs?: number;
  result?: unknown;
  error?: string;
  screenshot?: {
    width: number;
    height: number;
    scale: number;
    warnings: unknown[];
    dataUrl?: string;
  };
};
export type TurnEvent = { type: 'message' | 'error'; text: string } | ToolEvent;
export type Turn = {
  taskId: string;
  prompt: string;
  events: TurnEvent[];
} & (
  | { status: 'running'; phase?: string }
  | { status: 'interrupted' }
  | (AgentResult & { changed: boolean })
);
export type Conversation = { id: string; title: string; draft: string };
export type HistoryPage = {
  current: Conversation;
  conversations: Conversation[];
  moreConversations: boolean;
  turns: Turn[];
  moreTurns: boolean;
};
export type HistoryCommand = {
  sessionId: string;
  turnLimit?: number;
  conversationLimit?: number;
} & (
  | { type: 'open'; filePath: string }
  | { type: 'new' | 'read' }
  | { type: 'select' | 'delete'; id: string }
  | { type: 'rename'; id: string; title: string }
);
export type Change = {
  id: string;
  name: string;
  type?: ElementType;
  parentId?: string | null;
  property: string;
  before?: unknown;
  after?: unknown;
};
export type HistoryTurn = { prompt: string; reply: string; changes: Change[] };
