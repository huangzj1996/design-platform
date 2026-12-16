import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { fileIdentity } from './design-path';
import path from 'node:path';
import { DatabaseSync, type SQLTagStore } from 'node:sqlite';
import type { DesignDocument } from '@design-ai/design-schema';
import type { ElementChanges } from '@design-ai/editor-core';
import { historyElements } from './mcp/agent-history';
import {
  ElementOrigins,
  originDigest,
  recoverVerifiedLegacyOrigins,
  type SavedOrigins,
} from './element-origins';
import { fingerprintSnapshot } from './fingerprint';
import type { AgentResult } from '../electron-preload/contract';
import {
  collaboratorLimits,
  conversationTitle,
  defaultCollaboratorLimit,
} from '../electron-preload/conversations';
import type {
  Change,
  Conversation,
  HistoryCommand,
  HistoryPage,
  HistoryTurn,
  ToolDetail,
  Turn,
  TurnEvent,
  TurnOutcome,
} from '../electron-preload/conversations';
import { sanitizeText } from '../electron-preload/redact';

type Session = {
  documentId: string;
  origins: ElementOrigins;
  previews: Map<string, Map<string, string>>;
  active?: {
    taskId: string;
    conversationId: string;
    removed: Set<string>;
    hasAttempts?: boolean;
  };
};

export type ReleaseStatus = 'stopped' | 'interrupted';

function location(filePath: string) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function pageSize(limit = 20) {
  if (!Number.isSafeInteger(limit) || limit <= 0)
    throw new Error('无效的分页大小');
  return limit;
}

export class ConversationStore {
  private readonly db: DatabaseSync;
  private readonly sql: SQLTagStore;
  private readonly sessions = new Map<string, Session>();

  private readonly imports = new Map<
    string,
    {
      origins: ElementOrigins;
      conversationId: string;
      running: boolean;
    }
  >();

  constructor(dbFile: string) {
    if (dbFile !== ':memory:')
      mkdirSync(path.dirname(dbFile), { recursive: true });
    this.db = new DatabaseSync(dbFile);
    this.sql = this.db.createTagStore();
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA secure_delete = ON;
      BEGIN;
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        path TEXT,
        identity TEXT NOT NULL,
        pending TEXT,
        selected TEXT,
        UNIQUE(path, identity)
      );
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        documentId TEXT NOT NULL REFERENCES documents ON DELETE CASCADE,
        title TEXT NOT NULL DEFAULT '新对话',
        draft TEXT NOT NULL DEFAULT '',
        activity INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS latest ON conversations(documentId, activity DESC);
      CREATE TABLE IF NOT EXISTS originSnapshots (
        documentId TEXT NOT NULL REFERENCES documents ON DELETE CASCADE,
        identity TEXT NOT NULL,
        digest TEXT NOT NULL,
        PRIMARY KEY(documentId, identity)
      );
      CREATE TABLE IF NOT EXISTS elementOrigins (
        documentId TEXT NOT NULL,
        identity TEXT NOT NULL,
        elementHash TEXT NOT NULL,
        conversationId TEXT NOT NULL REFERENCES conversations ON DELETE CASCADE,
        PRIMARY KEY(documentId, identity, elementHash),
        FOREIGN KEY(documentId, identity) REFERENCES originSnapshots ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS originOwner ON elementOrigins(conversationId);
      CREATE TABLE IF NOT EXISTS turns (
        seq INTEGER PRIMARY KEY,
        taskId TEXT NOT NULL UNIQUE,
        conversationId TEXT NOT NULL REFERENCES conversations ON DELETE CASCADE,
        prompt TEXT NOT NULL,
        outcome TEXT,
        changes TEXT NOT NULL DEFAULT '[]'
      );
      CREATE INDEX IF NOT EXISTS history ON turns(conversationId, seq DESC);
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY,
        taskId TEXT NOT NULL REFERENCES turns(taskId) ON DELETE CASCADE,
        event TEXT NOT NULL,
        toolId TEXT UNIQUE,
        detail TEXT
      );
      CREATE INDEX IF NOT EXISTS turnEvents ON events(taskId, seq);
      UPDATE turns SET outcome = '{"status":"interrupted"}' WHERE outcome IS NULL;
      COMMIT;
    `);
    if (
      !this.sql
        .get`SELECT 1 FROM pragma_table_info('conversations') WHERE name = 'collaboratorLimit'`
    )
      this.db
        .exec(`ALTER TABLE conversations ADD COLUMN collaboratorLimit INTEGER
        NOT NULL DEFAULT ${defaultCollaboratorLimit} CHECK (collaboratorLimit BETWEEN 1 AND 5)`);
  }

  private transaction<T>(write: () => T) {
    this.db.exec('BEGIN');
    try {
      const result = write();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  identify(filePath: string, identity = fileIdentity(filePath)) {
    if (!identity) return;
    const row = this.sql
      .get`SELECT id FROM documents WHERE path = ${location(filePath)}
      AND (identity = ${identity} OR pending = ${identity})`;
    return row?.id as string | undefined;
  }

  beginImport(sessionId: string, document: DesignDocument) {
    const entry = this.imports.get(sessionId) ?? {
      origins: new ElementOrigins(historyElements(document).keys(), new Map()),
      conversationId: randomUUID(),
      running: false,
    };
    entry.running = true;
    this.imports.set(sessionId, entry);
    return entry.conversationId;
  }

  finishImport(sessionId: string) {
    const entry = this.imports.get(sessionId);
    if (!entry) return;
    entry.running = false;
    if (this.sessions.has(sessionId)) this.imports.delete(sessionId);
  }

  private origins(sessionId: string) {
    return (this.sessions.get(sessionId) ?? this.imports.get(sessionId))
      ?.origins;
  }

  elementIdentity(sessionId: string, id: string) {
    const identity = this.origins(sessionId)?.identity(id);
    return identity && sessionId + '/' + identity;
  }

  originIds(sessionId: string, conversationId: string) {
    const origins = this.origins(sessionId);
    const ids: string[] = [];
    if (origins)
      for (const [id, owner] of origins.entries())
        if (owner === conversationId) ids.push(id);
    return ids;
  }

  elementsChanged(sessionId: string, changes: ElementChanges) {
    const session = this.sessions.get(sessionId);
    const imported = this.imports.get(sessionId);
    const creator =
      session?.active?.conversationId ??
      (imported?.running ? imported.conversationId : undefined);
    this.origins(sessionId)?.apply(changes, creator);
    if (session && changes.removed.length)
      this.retire(sessionId, changes.removed);
  }

  captureOrigins(sessionId: string): SavedOrigins | undefined {
    const session = this.sessions.get(sessionId);
    if (session)
      return {
        documentId: session.documentId,
        entries: Array.from(session.origins.entries()),
      };
  }

  private writeOrigins(
    identity: string,
    document: DesignDocument,
    { documentId, entries }: SavedOrigins,
  ) {
    void this.sql
      .run`INSERT OR REPLACE INTO originSnapshots (documentId, identity, digest)
      VALUES (${documentId}, ${identity}, ${originDigest(document)})`;
    const data = JSON.stringify(
      entries.map(([id, owner]) => [fingerprintSnapshot(id), owner]),
    );
    void this.sql.run`INSERT INTO elementOrigins
      SELECT ${documentId}, ${identity}, value ->> 0, c.id
      FROM json_each(${data}) JOIN conversations c ON c.id = value ->> 1
      WHERE c.documentId = ${documentId}`;
  }

  private loadOrigins(
    documentId: string,
    identity: string,
    document?: DesignDocument,
  ) {
    if (!document) return new ElementOrigins([], new Map());
    const current = historyElements(document);
    const snapshot = this.sql.get`SELECT digest FROM originSnapshots
      WHERE documentId = ${documentId} AND identity = ${identity}`;
    let owners = new Map<string, string>();
    if (snapshot && snapshot.digest === originDigest(document)) {
      const rows = this.sql
        .all`SELECT elementHash, conversationId FROM elementOrigins
        WHERE documentId = ${documentId} AND identity = ${identity}`;
      const hashed = new Map(
        rows.map((row) => [row.elementHash, String(row.conversationId)]),
      );
      for (const id of current.keys()) {
        const owner = hashed.get(fingerprintSnapshot(id));
        if (owner) owners.set(id, owner);
      }
    } else {
      if (!snapshot) {
        const turns = this.sql
          .iterate`SELECT t.conversationId, t.outcome, t.changes
          FROM turns t JOIN conversations c ON c.id = t.conversationId
          WHERE c.documentId = ${documentId} ORDER BY t.seq`;
        owners = recoverVerifiedLegacyOrigins(
          current,
          turns as Iterable<{
            conversationId: string;
            outcome: string;
            changes: string;
          }>,
        );
      }
      this.transaction(() =>
        this.writeOrigins(identity, document, {
          documentId,
          entries: Array.from(owners),
        }),
      );
    }
    return new ElementOrigins(current.keys(), owners);
  }

  saveOriginsForUnchangedFile(
    filePath: string,
    document: DesignDocument,
    origins: SavedOrigins,
  ) {
    const key = fileIdentity(filePath);
    if (key && this.identify(filePath, key) === origins.documentId)
      this.transaction(() => this.writeOrigins(key, document, origins));
  }

  // Persist both possible identities before the atomic rename. After a crash,
  // the target on disk determines which one actually reached the design file.
  prepareSave(
    filePath: string,
    tempPath: string,
    document?: DesignDocument,
    origins?: SavedOrigins,
  ) {
    const current = fileIdentity(filePath);
    if (!current) return;
    const id = this.identify(filePath, current);
    if (!id) return;
    const next = fileIdentity(tempPath);
    if (!next) return;
    this.transaction(() => {
      void this.sql
        .run`UPDATE documents SET identity = ${current}, pending = ${next}
        WHERE id = ${id}`;
      void this.sql.run`DELETE FROM originSnapshots
        WHERE documentId = ${id} AND identity <> ${current}`;
      if (document && origins?.documentId === id)
        this.writeOrigins(next, document, origins);
    });
    return () => {
      this.transaction(() => {
        const saved = this.sql
          .run`UPDATE documents SET identity = ${next}, pending = NULL
          WHERE id = ${id} AND pending = ${next}`;
        if (saved.changes)
          void this.sql.run`DELETE FROM originSnapshots
          WHERE documentId = ${id} AND identity <> ${next}`;
      });
    };
  }

  renamed(previousPath: string, filePath: string) {
    const identity = fileIdentity(filePath);
    if (!identity) return;
    const id = this.identify(previousPath, identity);
    if (!id) return;
    const target = location(filePath);
    this.transaction(() => {
      void this.sql.run`UPDATE documents SET path = NULL
        WHERE path = ${target} AND id <> ${id}
          AND (identity = ${identity} OR pending = ${identity})`;
      void this.sql
        .run`UPDATE documents SET path = ${target}, identity = ${identity}, pending = NULL
        WHERE id = ${id}`;
    });
  }

  deleted(id: string) {
    void this.sql.run`DELETE FROM documents WHERE id = ${id}`;
    for (const [key, session] of this.sessions)
      if (session.documentId === id) this.sessions.delete(key);
  }

  private open(sessionId: string, filePath: string, document?: DesignDocument) {
    if (!path.isAbsolute(filePath) || !/\.json$/i.test(filePath))
      throw new Error('请先打开原生设计稿');
    const key = fileIdentity(filePath);
    if (!key) throw new Error('无法确认设计稿身份');
    const id = this.identify(filePath, key);
    const existing = this.sessions.get(sessionId);
    if (existing) {
      if (existing.documentId !== id)
        throw new Error('设计稿已更换，请重新打开');
      return;
    }
    const documentId = id ?? randomUUID();
    const imported = !id && document ? this.imports.get(sessionId) : undefined;
    if (id) {
      void this.sql.run`UPDATE documents SET identity = ${key}, pending = NULL
        WHERE id = ${id} AND pending = ${key}`;
    } else {
      this.transaction(() => {
        void this.sql
          .run`INSERT INTO documents (id,path,identity) VALUES (${documentId},${location(filePath)},${key})`;
        this.select(
          documentId,
          this.blank(documentId, '', imported?.conversationId),
        );
        if (imported && document)
          this.writeOrigins(key, document, {
            documentId,
            entries: [...imported.origins.entries()],
          });
      });
    }
    const origins =
      imported?.origins ?? this.loadOrigins(documentId, key, document);
    if (!imported?.running) this.imports.delete(sessionId);
    this.sessions.set(sessionId, { documentId, origins, previews: new Map() });
  }

  private blank(documentId: string, occupied = '', importedId?: string) {
    const empty = this.sql.get`SELECT id FROM conversations c
      WHERE documentId = ${documentId} AND draft = ''
      AND collaboratorLimit = ${defaultCollaboratorLimit}
      AND id <> ${occupied}
      AND NOT EXISTS (SELECT 1 FROM turns WHERE conversationId = c.id)
      AND NOT EXISTS (SELECT 1 FROM elementOrigins WHERE conversationId = c.id)
      ORDER BY activity DESC LIMIT 1`;
    if (empty) return String(empty.id);
    const id = importedId ?? randomUUID();
    void this.sql
      .run`INSERT INTO conversations (id, documentId) VALUES (${id}, ${documentId})`;
    return id;
  }

  private touch(documentId: string, id: string) {
    void this.sql.run`UPDATE conversations SET activity =
      (SELECT MAX(activity) + 1 FROM conversations WHERE documentId = ${documentId})
      WHERE id = ${id} AND documentId = ${documentId}`;
  }

  private select(documentId: string, id: string) {
    void this.sql
      .run`UPDATE documents SET selected = ${id} WHERE id = ${documentId}`;
    this.touch(documentId, id);
  }

  history(command: HistoryCommand): HistoryPage {
    const { sessionId, type } = command;
    const turnLimit = pageSize(command.turnLimit);
    const conversationLimit = pageSize(command.conversationLimit);
    if (type === 'open')
      this.open(sessionId, command.filePath, command.document);
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('设计稿已关闭');
    const { documentId } = session;
    if (type !== 'open' && type !== 'read') {
      this.transaction(() => {
        if (type === 'new')
          return this.select(
            documentId,
            this.blank(documentId, command.occupied),
          );
        if (!('id' in command)) throw new Error('无效的对话操作');
        const { id } = command;
        if (
          !this.sql
            .get`SELECT 1 FROM conversations WHERE id = ${id} AND documentId = ${documentId}`
        )
          throw new Error('找不到此稿的对话');
        if (type === 'select') return this.select(documentId, id);
        if (type === 'rename') {
          const title = sanitizeText(command.title.trim());
          if (!title) throw new Error('请输入对话标题');
          void this.sql
            .run`UPDATE conversations SET title = ${title} WHERE id = ${id}`;
          return this.touch(documentId, id);
        }
        if (type !== 'delete') throw new Error('无效的对话操作');
        if (
          this.sql
            .get`SELECT 1 FROM turns WHERE conversationId = ${id} AND outcome IS NULL`
        )
          throw new Error('运行中的对话不能删除');
        void this.sql.run`DELETE FROM conversations WHERE id = ${id}`;
        for (const open of this.sessions.values())
          if (open.documentId === documentId) open.origins.forget(id);
        session.previews.delete(id);
        if (
          this.sql
            .get`SELECT 1 FROM documents WHERE id = ${documentId} AND selected = ${id}`
        ) {
          const next = this.sql
            .get`SELECT id FROM conversations WHERE documentId = ${documentId}
            ORDER BY activity DESC LIMIT 1`;
          this.select(
            documentId,
            next ? String(next.id) : this.blank(documentId),
          );
        }
      });
    }
    const current = this.sql
      .get`SELECT c.id, title, draft, collaboratorLimit FROM conversations c
      JOIN documents d ON d.selected = c.id WHERE d.id = ${documentId}` as Conversation;
    const conversations = this.sql
      .all`SELECT id, title, draft, collaboratorLimit FROM conversations
      WHERE documentId = ${documentId} ORDER BY activity DESC LIMIT ${conversationLimit + 1}` as Conversation[];
    const rows = this.sql.all`SELECT taskId, prompt, outcome,
        (SELECT json_group_array(json(event) ORDER BY seq) FROM events WHERE taskId = t.taskId) AS events
      FROM turns t WHERE conversationId = ${current.id}
      ORDER BY seq DESC LIMIT ${turnLimit + 1}`;
    const turns = rows
      .slice(0, turnLimit)
      .reverse()
      .map((row): Turn => {
        const events: TurnEvent[] = JSON.parse(String(row.events));
        if (row.outcome) {
          for (const event of events)
            if (event.type === 'tool' && event.status === 'running')
              event.status = 'interrupted';
        }
        return {
          taskId: String(row.taskId),
          prompt: String(row.prompt),
          events,
          ...(row.outcome
            ? JSON.parse(String(row.outcome))
            : { status: 'running' }),
        };
      });
    return {
      current,
      conversations: conversations.slice(0, conversationLimit),
      moreConversations: conversations.length > conversationLimit,
      turns,
      moreTurns: rows.length > turnLimit,
    };
  }

  draft(sessionId: string, id: string, text: string) {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const { documentId } = session;
    void this.sql.run`UPDATE conversations SET draft = ${sanitizeText(text)},
      activity = (SELECT MAX(activity) + 1 FROM conversations WHERE documentId = ${documentId})
      WHERE id = ${id} AND documentId = ${documentId}`;
  }

  setCollaboratorLimit(sessionId: string, id: string, limit: number) {
    const session = this.sessions.get(sessionId);
    if (!session || !collaboratorLimits.includes(limit)) return;
    const { documentId } = session;
    void this.sql.run`UPDATE conversations SET collaboratorLimit = ${limit},
      activity = (SELECT MAX(activity) + 1 FROM conversations WHERE documentId = ${documentId})
      WHERE id = ${id} AND documentId = ${documentId}`;
  }

  retire(sessionId: string, ids: readonly string[]) {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    for (const id of ids) session.active?.removed.add(id);
    const removed = JSON.stringify(ids.map((id) => sanitizeText(id)));
    void this.sql.run`WITH removed AS (SELECT value FROM json_each(${removed}))
      UPDATE turns AS t SET changes = (
        SELECT json_group_array(CASE WHEN value ->> 'id' IN removed
          THEN json_set(value, '$.retired', json('true')) ELSE json(value) END)
        FROM json_each(t.changes))
      WHERE conversationId IN (SELECT id FROM conversations WHERE documentId = ${session.documentId})
        AND EXISTS (SELECT 1 FROM json_each(t.changes)
          WHERE value ->> 'id' IN removed AND value ->> 'retired' IS NULL)`;
  }

  /** The returned set tracks removals across all committed batches until finish. */
  begin(
    sessionId: string,
    id: string,
    taskId: string,
    prompt: string,
  ): ReadonlySet<string> {
    const session = this.sessions.get(sessionId);
    if (!session || session.active || !prompt.trim())
      throw new Error('当前稿未就绪或已有写入任务');
    const { documentId } = session;
    this.transaction(() => {
      const updated = this.sql.run`UPDATE conversations SET
        title = CASE WHEN title = '新对话' AND NOT EXISTS(SELECT 1 FROM turns WHERE conversationId = ${id})
          THEN ${conversationTitle(prompt)} ELSE title END,
        draft = CASE WHEN draft = ${prompt} THEN '' ELSE draft END
        WHERE id = ${id} AND documentId = ${documentId}`;
      if (!updated.changes) throw new Error('找不到此稿的对话');
      void this.sql
        .run`INSERT INTO turns (taskId, conversationId, prompt) VALUES (${taskId}, ${id}, ${prompt})`;
      this.touch(documentId, id);
    });
    const removed = new Set<string>();
    session.active = { taskId, conversationId: id, removed };
    return removed;
  }

  private running(taskId: string) {
    return Array.from(this.sessions.values()).find(
      (session) => session.active?.taskId === taskId,
    );
  }

  event(taskId: string, event: TurnEvent, detail?: ToolDetail) {
    const session = this.running(taskId);
    if (!session?.active) return;
    if (event.type === 'attempt') session.active.hasAttempts = true;
    const toolId = event.type === 'tool' ? event.id : null;
    const dataUrl = detail?.screenshot?.dataUrl;
    const stored =
      detail &&
      JSON.stringify(
        dataUrl
          ? {
              ...detail,
              screenshot: { ...detail.screenshot, dataUrl: undefined },
            }
          : detail,
      );
    const written = this.sql.run`INSERT INTO events (taskId,event,toolId,detail)
      VALUES (${taskId},${JSON.stringify(event)},${toolId},${stored ?? null})
      ON CONFLICT(toolId) DO UPDATE SET event = excluded.event, detail = COALESCE(excluded.detail,events.detail)
      WHERE events.taskId = excluded.taskId AND json_extract(events.event,'$.status') = 'running'`;
    if (
      written.changes &&
      toolId &&
      dataUrl &&
      event.type === 'tool' &&
      event.status === 'completed'
    ) {
      const id = session.active.conversationId;
      const previews = session.previews.get(id) ?? new Map<string, string>();
      previews.set(toolId, dataUrl);
      session.previews.set(id, previews);
    }
  }

  detail(
    sessionId: string,
    id: string,
    toolId: string,
  ): ToolDetail | undefined {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const row = this.sql.get`SELECT e.detail FROM events e
      JOIN turns t ON e.taskId=t.taskId JOIN conversations c ON c.id=t.conversationId
      WHERE e.toolId = ${toolId} AND c.id = ${id} AND c.documentId = ${session.documentId}`;
    if (!row?.detail) return;
    const detail: ToolDetail = JSON.parse(String(row.detail));
    const dataUrl = session.previews.get(id)?.get(toolId);
    if (detail.screenshot && dataUrl) detail.screenshot.dataUrl = dataUrl;
    return detail;
  }

  finish(
    taskId: string,
    outcome: AgentResult,
    changes: Change[],
    changed: boolean,
  ) {
    this.endTurn(taskId, { ...outcome, changed }, changes);
  }

  private endTurn(taskId: string, outcome: TurnOutcome, changes: Change[]) {
    const session = this.running(taskId);
    if (!session?.active) return;
    const { conversationId, hasAttempts } = session.active;
    const result = hasAttempts ? { ...outcome, endedAt: Date.now() } : outcome;
    this.transaction(() => {
      void this.sql
        .run`UPDATE turns SET outcome = ${JSON.stringify(result)}, changes = ${JSON.stringify(changes)}
        WHERE taskId = ${taskId} AND outcome IS NULL`;
      this.touch(session.documentId, conversationId);
    });
    session.active = undefined;
  }

  recent(sessionId: string, id: string): HistoryTurn[] {
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    const rows = this.sql
      .all`SELECT t.prompt, json_extract(t.outcome,'$.reply') AS reply, t.changes
      FROM turns t JOIN conversations c ON c.id = t.conversationId
      WHERE c.documentId = ${session.documentId} AND c.id = ${id} AND t.outcome IS NOT NULL
      ORDER BY t.seq DESC LIMIT 10`;
    return rows.reverse().map((row) => ({
      prompt: String(row.prompt),
      reply: String(row.reply ?? ''),
      changes: JSON.parse(String(row.changes)),
    }));
  }

  release(sessionId: string, status: ReleaseStatus = 'stopped') {
    const active = this.sessions.get(sessionId)?.active;
    if (active)
      this.endTurn(
        active.taskId,
        status === 'interrupted' ? { status } : { status, changed: false },
        [],
      );
    this.imports.delete(sessionId);
    this.sessions.delete(sessionId);
  }

  close() {
    this.imports.clear();
    this.sessions.clear();
    this.db.close();
  }
}
