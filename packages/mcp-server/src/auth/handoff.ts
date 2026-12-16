import type { AssignmentScope } from '@design-ai/design-tools';
import type { ElementNode } from '../tools/elements';

/** A replacement must see the entire scope at one committed revision. */
export class Handoff {
  private revision?: number;
  private root = false;
  private readonly seen = new Set<string>();
  private readonly cursors = new Map<string, string>();

  constructor(private scope: AssignmentScope) {}

  record(
    revision: number,
    key: string,
    cursor: string | undefined,
    next: unknown,
    nodes?: ElementNode[],
  ) {
    if (next !== null && typeof next !== 'string') return;
    if (revision !== this.revision) {
      if (this.revision !== undefined && revision < this.revision) return;
      this.revision = revision;
      this.root = false;
      this.seen.clear();
      this.cursors.clear();
    }
    // Both page and fragment cursors must form a chain from the first row.
    if (cursor && cursor !== '0' && cursor !== this.cursors.get(key)) return;
    if (next !== null) {
      this.cursors.set(key, next);
      return;
    }
    this.cursors.delete(key);
    if (!nodes) {
      this.root = true;
      return;
    }
    // buildTree may have omitted hidden children or stopped at the depth limit.
    const returned = new Set(nodes.map(({ element }) => element.id));
    for (const { element } of nodes) {
      if (
        element.type === 'frame' &&
        element.children?.some(({ id }) => !returned.has(id))
      )
        return;
    }
    for (const id of returned) this.seen.add(id);
  }

  check() {
    if (this.scope.insertAtRoot && !this.root)
      throw new Error('接手前请先用 get_editor_state 查看最新已提交的顶层内容');
    const targets = [
      ...(this.scope.elementIds ?? []),
      ...(this.scope.frameIds ?? []),
    ];
    if (!targets.every((id) => this.seen.has(id)))
      throw new Error(
        '接手前请先用 batch_get 读取编辑范围内的元素和子树，包含隐藏元素并读完所有分页',
      );
    return this.revision;
  }
}
