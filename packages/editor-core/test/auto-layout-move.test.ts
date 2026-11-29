import { validateDesignDocument } from '@design-ai/design-schema';
import { describe, expect, it } from 'vitest';
import { placeElement, resolveCanvasPlacement } from '../src/document/move';
import { createEditorSession } from '../src/session/editor-session';

function documentFrom(input: unknown) {
  const result = validateDesignDocument(input);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }
  return result.document;
}

const document = documentFrom({
  version: 2,
  variables: {
    'free-x': { type: 'number', value: 10 },
    'free-y': { type: 'number', value: 20 },
    'two-x': { type: 'number', value: 12 },
    'two-y': { type: 'number', value: 18 },
  },
  children: [
    {
      id: 'free',
      type: 'rectangle',
      x: '$free-x',
      y: '$free-y',
      width: 40,
      height: 30,
    },
    {
      id: 'board',
      type: 'frame',
      layout: 'none',
      x: 0,
      y: 200,
      width: 400,
      height: 200,
      padding: [8, 8, 8, 8],
      children: [
        {
          id: 'board-child',
          type: 'rectangle',
          x: 5,
          y: 6,
          width: 20,
          height: 20,
        },
      ],
    },
    {
      id: 'row',
      type: 'frame',
      layout: 'horizontal',
      x: 0,
      y: 400,
      width: 300,
      height: 100,
      padding: [10, 10, 10, 10],
      gap: 10,
      children: [
        { id: 'one', type: 'rectangle', width: 40, height: 20 },
        {
          id: 'two',
          type: 'rectangle',
          x: '$two-x',
          y: '$two-y',
          width: 40,
          height: 20,
        },
        { id: 'three', type: 'rectangle', width: 40, height: 20 },
      ],
    },
    {
      id: 'column',
      type: 'frame',
      layout: 'vertical',
      x: 500,
      y: 0,
      width: 100,
      height: 300,
      padding: [10, 10, 10, 10],
      gap: 10,
      children: [
        { id: 'a', type: 'rectangle', width: 20, height: 20 },
        { id: 'b', type: 'rectangle', width: 20, height: 20 },
      ],
    },
  ],
});

function childrenOf(input: typeof document, parentId: string): string[] {
  const visit = (
    elements: typeof document.children,
  ): typeof document.children | undefined => {
    for (const element of elements) {
      if (element.id === parentId && element.type === 'frame') {
        return element.children ?? [];
      }
      if (element.type === 'frame') {
        const nested = visit(element.children ?? []);
        if (nested !== undefined) {
          return nested;
        }
      }
    }
    return undefined;
  };
  return (visit(input.children) ?? []).map((child) => child.id);
}

function elementOf(input: typeof document, id: string) {
  const visit = (
    elements: typeof document.children,
  ): (typeof document.children)[number] | undefined => {
    for (const element of elements) {
      if (element.id === id) {
        return element;
      }
      if (element.type === 'frame') {
        const nested = visit(element.children ?? []);
        if (nested !== undefined) {
          return nested;
        }
      }
    }
    return undefined;
  };
  return visit(input.children);
}

describe('resolveCanvasPlacement', () => {
  it('inserts by pointer for a horizontal auto layout', () => {
    // Row content starts at (10, 410): one spans 10-50, two 60-100, three
    // 110-150.
    expect(
      resolveCanvasPlacement(
        document,
        'free',
        'row',
        { x: 0, y: 0 },
        {
          x: 5,
          y: 430,
        },
      ),
    ).toEqual({ kind: 'auto', parentId: 'row', beforeId: 'one' });
    expect(
      resolveCanvasPlacement(
        document,
        'free',
        'row',
        { x: 0, y: 0 },
        {
          x: 70,
          y: 430,
        },
      ),
    ).toEqual({ kind: 'auto', parentId: 'row', beforeId: 'two' });
    expect(
      resolveCanvasPlacement(
        document,
        'free',
        'row',
        { x: 0, y: 0 },
        {
          x: 200,
          y: 430,
        },
      ),
    ).toEqual({ kind: 'auto', parentId: 'row' });
  });

  it('inserts by pointer for a vertical auto layout', () => {
    // Column content starts at (510, 10): a spans 10-30, b 40-60.
    expect(
      resolveCanvasPlacement(
        document,
        'free',
        'column',
        { x: 0, y: 0 },
        {
          x: 520,
          y: 5,
        },
      ),
    ).toEqual({ kind: 'auto', parentId: 'column', beforeId: 'a' });
    expect(
      resolveCanvasPlacement(
        document,
        'free',
        'column',
        { x: 0, y: 0 },
        {
          x: 520,
          y: 35,
        },
      ),
    ).toEqual({ kind: 'auto', parentId: 'column', beforeId: 'b' });
    expect(
      resolveCanvasPlacement(
        document,
        'free',
        'column',
        { x: 0, y: 0 },
        {
          x: 520,
          y: 200,
        },
      ),
    ).toEqual({ kind: 'auto', parentId: 'column' });
  });

  it('resolves a free-layout or root landing from the canvas point', () => {
    expect(
      resolveCanvasPlacement(
        document,
        'free',
        null,
        { x: 30, y: 40 },
        {
          x: 30,
          y: 40,
        },
      ),
    ).toEqual({
      kind: 'free',
      parentId: null,
      position: { x: 30, y: 40 },
    });
    // The board content origin is (8, 208).
    expect(
      resolveCanvasPlacement(
        document,
        'free',
        'board',
        { x: 30, y: 240 },
        {
          x: 30,
          y: 240,
        },
      ),
    ).toEqual({
      kind: 'free',
      parentId: 'board',
      position: { x: 22, y: 32 },
    });
  });

  it('skips the dragged element when mapping a same-parent insertion', () => {
    // Dragging one to between two and three inserts before three.
    expect(
      resolveCanvasPlacement(
        document,
        'one',
        'row',
        { x: 0, y: 0 },
        {
          x: 90,
          y: 430,
        },
      ),
    ).toEqual({ kind: 'auto', parentId: 'row', beforeId: 'three' });
    // Staying around its own slot maps back to the unchanged order.
    expect(
      resolveCanvasPlacement(
        document,
        'one',
        'row',
        { x: 0, y: 0 },
        {
          x: 70,
          y: 430,
        },
      ),
    ).toEqual({ kind: 'auto', parentId: 'row', beforeId: 'two' });
  });

  it('appends when the auto-layout container is empty', () => {
    const empty = documentFrom({
      version: 2,
      children: [
        {
          id: 'empty-row',
          type: 'frame',
          layout: 'horizontal',
          width: 100,
          height: 50,
        },
        { id: 'child', type: 'rectangle', width: 20, height: 20 },
      ],
    });

    expect(
      resolveCanvasPlacement(
        empty,
        'child',
        'empty-row',
        { x: 0, y: 0 },
        {
          x: 10,
          y: 10,
        },
      ),
    ).toEqual({ kind: 'auto', parentId: 'empty-row' });
    const placed = placeElement(empty, 'child', {
      parentId: 'empty-row',
      preserveCanvasPosition: true,
    });
    expect(childrenOf(placed, 'empty-row')).toEqual(['child']);
  });

  it('rejects leaves, missing parents and the dragged subtree', () => {
    expect(
      resolveCanvasPlacement(
        document,
        'free',
        'one',
        { x: 0, y: 0 },
        {
          x: 30,
          y: 430,
        },
      ),
    ).toBeNull();
    expect(
      resolveCanvasPlacement(
        document,
        'row',
        'one',
        { x: 0, y: 0 },
        {
          x: 30,
          y: 430,
        },
      ),
    ).toBeNull();
    expect(
      resolveCanvasPlacement(
        document,
        'row',
        'row',
        { x: 0, y: 0 },
        {
          x: 30,
          y: 430,
        },
      ),
    ).toBeNull();
    expect(
      resolveCanvasPlacement(
        document,
        'two',
        'missing',
        { x: 0, y: 0 },
        {
          x: 30,
          y: 430,
        },
      ),
    ).toBeNull();
  });
});

describe('placeElement in auto layout', () => {
  it('inserts before and after an auto-layout sibling without rewriting coordinates', () => {
    const before = placeElement(document, 'free', {
      parentId: 'row',
      beforeId: 'two',
      preserveCanvasPosition: true,
    });
    expect(childrenOf(before, 'row')).toEqual(['one', 'free', 'two', 'three']);
    expect(elementOf(before, 'free')).toMatchObject({
      id: 'free',
      x: '$free-x',
      y: '$free-y',
    });

    const after = placeElement(document, 'one', {
      parentId: 'row',
      afterId: 'three',
      preserveCanvasPosition: true,
    });
    expect(childrenOf(after, 'row')).toEqual(['two', 'three', 'one']);
    expect(elementOf(after, 'one')).not.toHaveProperty('x');
  });

  it('appends an inside drop to an auto-layout container', () => {
    const moved = placeElement(document, 'board-child', {
      parentId: 'row',
      preserveCanvasPosition: true,
    });

    expect(childrenOf(moved, 'row')).toEqual([
      'one',
      'two',
      'three',
      'board-child',
    ]);
    // Auto layout arranges children itself, so declarations stay untouched.
    expect(elementOf(moved, 'board-child')).toMatchObject({ x: 5, y: 6 });
  });

  it('does not count the removal when reordering the same auto-layout parent', () => {
    const moved = placeElement(document, 'one', {
      parentId: 'row',
      afterId: 'two',
      preserveCanvasPosition: true,
    });
    expect(childrenOf(moved, 'row')).toEqual(['two', 'one', 'three']);

    const back = placeElement(moved, 'three', {
      parentId: 'row',
      beforeId: 'one',
      preserveCanvasPosition: true,
    });
    expect(childrenOf(back, 'row')).toEqual(['two', 'three', 'one']);
  });

  it('keeps the canvas position when an auto-layout child moves into free layout', () => {
    // Two sits at absolute (60, 410); the board content origin is (8, 208).
    const moved = placeElement(document, 'two', {
      parentId: 'board',
      preserveCanvasPosition: true,
    });

    expect(childrenOf(moved, 'board')).toEqual(['board-child', 'two']);
    expect(elementOf(moved, 'two')).toMatchObject({
      id: 'two',
      x: 52,
      y: 202,
    });

    const root = placeElement(document, 'two', {
      parentId: null,
      preserveCanvasPosition: true,
    });
    expect(elementOf(root, 'two')).toMatchObject({
      id: 'two',
      x: 60,
      y: 410,
    });
  });

  it('rejects leaf targets, self and descendants', () => {
    expect(
      placeElement(document, 'free', {
        parentId: 'one',
        preserveCanvasPosition: true,
      }),
    ).toBe(document);
    expect(
      placeElement(document, 'row', {
        parentId: 'two',
        preserveCanvasPosition: true,
      }),
    ).toBe(document);
    expect(
      placeElement(document, 'row', {
        parentId: 'row',
        preserveCanvasPosition: true,
      }),
    ).toBe(document);
  });

  it('returns the same document for an unchanged auto-layout placement', () => {
    expect(
      placeElement(document, 'one', {
        parentId: 'row',
        beforeId: 'two',
        preserveCanvasPosition: true,
      }),
    ).toBe(document);
  });
});

describe('auto-layout place-element command', () => {
  it('records one undo step for a reorder and one for moving back to the root', () => {
    const session = createEditorSession(document);
    session.dispatch({ type: 'select', elementIds: ['two'] });

    const reordered = session.dispatch({
      type: 'place-element',
      elementId: 'two',
      parentId: 'row',
      beforeId: 'one',
      preserveCanvasPosition: true,
    });
    expect(reordered.ok).toBe(true);
    expect(reordered.changed).toBe(true);
    expect(childrenOf(reordered.snapshot.document, 'row')).toEqual([
      'two',
      'one',
      'three',
    ]);

    const moved = session.dispatch({
      type: 'place-element',
      elementId: 'two',
      parentId: null,
      preserveCanvasPosition: true,
    });
    expect(moved.changed).toBe(true);
    // The reorder put two first, so its pre-move canvas origin is (10, 410).
    expect(elementOf(moved.snapshot.document, 'two')).toMatchObject({
      id: 'two',
      x: 10,
      y: 410,
    });
    expect(moved.snapshot.selectedElementIds).toEqual(['two']);

    const undoMove = session.dispatch({ type: 'undo' });
    expect(childrenOf(undoMove.snapshot.document, 'row')).toEqual([
      'two',
      'one',
      'three',
    ]);
    // The original variable-bound declarations come back with the history.
    expect(elementOf(undoMove.snapshot.document, 'two')).toMatchObject({
      id: 'two',
      x: '$two-x',
      y: '$two-y',
    });

    const undoReorder = session.dispatch({ type: 'undo' });
    expect(childrenOf(undoReorder.snapshot.document, 'row')).toEqual([
      'one',
      'two',
      'three',
    ]);
    expect(session.canUndo()).toBe(false);

    const redo = session.dispatch({ type: 'redo' });
    expect(childrenOf(redo.snapshot.document, 'row')).toEqual([
      'two',
      'one',
      'three',
    ]);
  });
});
