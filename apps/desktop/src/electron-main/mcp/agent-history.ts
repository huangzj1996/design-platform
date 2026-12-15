import { isDeepStrictEqual } from 'node:util';
import type { DesignDocument, DesignElement } from '@design-ai/design-schema';
import type { AgentTask } from '@design-ai/mcp-server';
import type {
  Change,
  HistoryTurn,
  ToolDetail,
  ToolEvent,
} from '../../electron-preload/conversations';
import { sanitizeText } from '../../electron-preload/redact';

export { sanitizeText };

const privateKey =
  /(?:authorization|auth|token|api[_-]?key|password|secret|cookie|credential|signature|reasoning|(?:task|session|window|document)[_-]?id|selection|dataUrl)$/i;

function publicValue(value: unknown, token?: string, depth = 0): unknown {
  if (typeof value === 'string') return sanitizeText(value, token);
  if (!value || typeof value !== 'object') return value;
  if (depth > 128) return '[内容过深]';
  if (Array.isArray(value))
    return value.map((item) => publicValue(item, token, depth + 1));
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !privateKey.test(key))
      .map(([key, item]) => [
        sanitizeText(key, token),
        publicValue(item, token, depth + 1),
      ]),
  );
}

export function observeTools(
  emit: (event: ToolEvent, detail: ToolDetail) => void,
  token: () => string | undefined,
): NonNullable<AgentTask['onTool']> {
  return (call) => {
    const secret = token();
    const detail: ToolDetail = { args: publicValue(call.args, secret) };
    if (call.status !== 'running') {
      detail.durationMs = call.durationMs;
      const result = publicValue(call.result, secret);
      detail.result = result;
      if (call.status === 'failed') {
        const error =
          result && typeof result === 'object' && 'error' in result
            ? result.error
            : null;
        detail.error =
          error &&
          typeof error === 'object' &&
          'message' in error &&
          typeof error.message === 'string'
            ? error.message
            : sanitizeText(call.error ?? '工具执行失败', secret);
      } else if (
        call.png &&
        call.name === 'get_screenshot' &&
        result &&
        typeof result === 'object' &&
        'width' in result &&
        typeof result.width === 'number' &&
        'height' in result &&
        typeof result.height === 'number' &&
        'scale' in result &&
        typeof result.scale === 'number' &&
        'warnings' in result &&
        Array.isArray(result.warnings)
      ) {
        const { width, height, scale, warnings } = result;
        detail.screenshot = {
          width,
          height,
          scale,
          warnings,
          dataUrl: 'data:image/png;base64,' + call.png,
        };
      }
    }
    emit(
      {
        type: 'tool',
        id: call.id,
        text: sanitizeText(call.name, secret),
        status: call.status,
      },
      detail,
    );
  };
}

type Entry = {
  type: DesignElement['type'];
  name: string;
  parentId: string | null;
  properties: Record<string, unknown>;
};

export function historyElements(document: DesignDocument) {
  const entries = new Map<string, Entry>();
  const pending: { children: DesignElement[]; parentId: string | null }[] = [
    { children: document.children, parentId: null },
  ];
  for (let frame = pending.pop(); frame; frame = pending.pop()) {
    const { parentId, children } = frame;
    children.forEach((node, index) => {
      const { id, ...properties } = node;
      if (properties.type === 'frame') {
        if (properties.children)
          pending.push({ children: properties.children, parentId: id });
        delete properties.children;
      }
      entries.set(id, {
        type: node.type,
        name: node.name ?? '',
        parentId,
        properties: { ...properties, parentId, index },
      });
    });
  }
  return entries;
}

export function changesBetween(
  before: DesignDocument,
  after: DesignDocument,
  token?: string,
  removed?: ReadonlySet<string>,
): Change[] {
  const changes: Change[] = [];
  const start = historyElements(before);
  const end = historyElements(after);
  for (const id of new Set([...start.keys(), ...end.keys()])) {
    const b = end.get(id);
    const a = b && removed?.has(id) ? undefined : start.get(id);
    const { name, type, parentId } = (b ?? a)!;
    const record = (property: string, oldValue: unknown, newValue: unknown) => {
      if (oldValue === newValue || isDeepStrictEqual(oldValue, newValue))
        return;
      changes.push({
        id: sanitizeText(id, token),
        name: sanitizeText(name, token),
        type,
        parentId: parentId === null ? null : sanitizeText(parentId, token),
        property,
        before: publicValue(oldValue, token),
        after: publicValue(newValue, token),
      });
    };
    if (!a || !b || a.type !== b.type) {
      record('element', a?.properties, b?.properties);
      continue;
    }
    const keys = new Set([
      ...Object.keys(a.properties),
      ...Object.keys(b.properties),
    ]);
    for (const key of keys) record(key, a.properties[key], b.properties[key]);
  }
  return changes;
}

function clip(text: string, length: number) {
  return text.length <= length
    ? text
    : text.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
}

function turnText(
  turn: HistoryTurn | undefined,
  summary: string,
  budget: number,
) {
  const parts = [
    turn
      ? '需求 ' + turn.prompt
      : '这条历史记录涉及已删除或身份不明的元素。仅当本次需求依赖该旧目标且无法从最新稿件确定指代时，请先澄清。',
  ];
  if (turn?.reply) parts.push('回复 ' + turn.reply);
  if (summary) parts.push('修改 ' + summary);
  let available = budget - parts.length + 1;
  const order = [...parts.keys()].sort(
    (a, b) => parts[a].length - parts[b].length,
  );
  for (const [i, index] of order.entries()) {
    parts[index] = clip(
      parts[index],
      Math.floor(available / (parts.length - i)),
    );
    available -= parts[index].length;
  }
  return parts.join('\n');
}

export function historyContext(
  turns: HistoryTurn[],
  current: DesignDocument,
): string {
  const entries = historyElements(current);
  const retired = new Set<string>();
  let history = '';
  for (const turn of turns.slice(-10).reverse()) {
    const budget = 2000 - history.length - (history ? 1 : 0);
    if (budget < 24) break;
    const rows: string[] = [];
    let uncertain = false;
    for (const change of turn.changes) {
      const { id, name, type, parentId, property, before, after } = change;
      const node = entries.get(id);
      if (
        change.retired ||
        retired.has(id) ||
        !node ||
        node.name !== name ||
        (type && type !== node.type) ||
        (parentId !== undefined && parentId !== node.parentId)
      ) {
        uncertain = true;
        retired.add(id);
        continue;
      }
      const label = (name || node.type) + ' (' + id + ')';
      if (property === 'element') {
        retired.add(id);
        if (after !== undefined) rows.push(label + ' 新建');
        else uncertain = true;
        continue;
      }
      if (!isDeepStrictEqual(after, node.properties[property])) continue;
      node.properties[property] = before;
      const show = (value: unknown) =>
        value === undefined ? '未设置' : JSON.stringify(value);
      rows.push(
        label + ' ' + property + ' ' + show(before) + ' → ' + show(after),
      );
    }
    const text = turnText(
      uncertain ? undefined : turn,
      rows.join('\n'),
      budget,
    );
    history = history ? text + '\n' + history : text;
  }
  return history;
}
