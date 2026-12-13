import type { DesignElement } from '@design-ai/design-schema';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { createEditorSession } from '../src/session/editor-session';

const frame = {
  type: 'frame',
  layout: 'none',
  width: 200,
  height: 160,
} as const;
const coordinate = fc.integer({ min: -500, max: 500 });

it('跨画框移动保留元素身份，每一步都可撤销和重做', () => {
  const moves = fc.array(fc.record({ x: coordinate, y: coordinate }), {
    minLength: 1,
    maxLength: 12,
  });
  fc.assert(
    fc.property(moves, (positions) => {
      const session = createEditorSession({
        version: 2,
        variables: {},
        children: [
          { ...frame, id: 'left' },
          { ...frame, id: 'right' },
          { id: 'item', type: 'rectangle', width: 40, height: 20 },
        ],
      });
      const identity = session.elementIdentity('item');
      expect(identity).toBeDefined();
      const history = [structuredClone(session.getSnapshot().document)];
      for (const [i, position] of positions.entries()) {
        const parentId = i % 2 === 0 ? 'left' : 'right';
        const { snapshot, changed } = session.dispatch({
          type: 'move-element-to',
          elementId: 'item',
          parentId,
          position,
        });
        expect(changed).toBe(true);
        expect(session.elementIdentity('item')).toBe(identity);
        expect(session.selectors.parentOf(snapshot, 'item')?.id).toBe(parentId);
        const item = session.selectors.elementById(snapshot, 'item');
        expect(item).toMatchObject({
          type: 'rectangle',
          width: 40,
          height: 20,
        });
        expect({ x: item?.x ?? 0, y: item?.y ?? 0 }).toEqual(position);
        history.push(structuredClone(snapshot.document));
      }
      for (const expected of history.slice(0, -1).reverse()) {
        expect(
          session.dispatch({ type: 'undo' }).snapshot.document,
        ).toStrictEqual(expected);
      }
      expect(session.canUndo()).toBe(false);
      for (const expected of history.slice(1)) {
        expect(
          session.dispatch({ type: 'redo' }).snapshot.document,
        ).toStrictEqual(expected);
      }
      expect(session.canRedo()).toBe(false);
    }),
    { examples: [[[{ x: 0, y: 0 }]]] },
  );
});

it('不能将画框移入自身或任意层级的后代', () => {
  fc.assert(
    fc.property(fc.nat(10), (depth) => {
      let nested: DesignElement = { ...frame, id: 'target' };
      for (let i = 0; i < depth; i++) {
        nested = { ...frame, id: `level-${i}`, children: [nested] };
      }
      const session = createEditorSession({
        version: 2,
        variables: {},
        children: [nested],
      });
      const before = session.getSnapshot();
      session.dispatch({
        type: 'move-element-to',
        elementId: nested.id,
        parentId: 'target',
        position: { x: 0, y: 0 },
      });
      expect(session.getSnapshot()).toBe(before);
      expect(session.canUndo()).toBe(false);
    }),
  );
});
