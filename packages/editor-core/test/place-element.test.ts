import { validateDesignDocument } from '@design-ai/design-schema';
import { describe, expect, it } from 'vitest';
import { moveElementTo, placeElement } from '../src/document/move';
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
    'chip-x': { type: 'number', value: 12 },
    'chip-y': { type: 'number', value: 18 },
    'board-inset': { type: 'number', value: 8 },
  },
  children: [
    { id: 'alpha', type: 'rectangle', x: 10, y: 20, width: 40, height: 30 },
    { id: 'beta', type: 'rectangle', x: 60, y: 20, width: 40, height: 30 },
    {
      id: 'board',
      type: 'frame',
      layout: 'none',
      x: 100,
      y: 50,
      width: 400,
      height: 300,
      padding: [16, 16, 16, '$board-inset'],
      children: [
        {
          id: 'chip',
          type: 'rectangle',
          x: '$chip-x',
          y: '$chip-y',
          width: 80,
          height: 40,
        },
        {
          id: 'stack',
          type: 'frame',
          layout: 'none',
          x: 40,
          y: 60,
          width: 100,
          height: 100,
          padding: [8, 8, 8, 8],
          children: [
            {
              id: 'nested',
              type: 'rectangle',
              x: 4,
              y: 6,
              width: 10,
              height: 10,
            },
          ],
        },
      ],
    },
    {
      id: 'column',
      type: 'frame',
      layout: 'vertical',
      width: 100,
      height: 100,
      children: [
        { id: 'column-child', type: 'rectangle', width: 20, height: 20 },
      ],
    },
  ],
});

function boardChildren(input: typeof document) {
  const board = input.children.find((element) => element.id === 'board');
  return board?.type === 'frame'
    ? (board.children ?? []).map((child) => child.id)
    : [];
}

describe('placeElement', () => {
  it('reorders a hidden element in the layer tree', () => {
    const design = documentFrom({
      version: 2,
      children: [
        {
          id: 'hidden',
          type: 'rectangle',
          enabled: false,
          width: 40,
          height: 30,
        },
        { id: 'visible', type: 'rectangle', width: 40, height: 30 },
      ],
    });

    const reordered = placeElement(design, 'hidden', {
      parentId: null,
      afterId: 'visible',
      preserveCanvasPosition: true,
    });

    expect(reordered.children).toMatchObject([
      { id: 'visible' },
      { id: 'hidden', enabled: false },
    ]);
  });

  it('preserves the visible position when moving into a hidden frame', () => {
    const design = documentFrom({
      version: 2,
      children: [
        {
          id: 'row',
          type: 'frame',
          layout: 'horizontal',
          width: 200,
          height: 40,
          children: [
            {
              id: 'hidden',
              type: 'rectangle',
              enabled: false,
              width: 100,
              height: 40,
            },
            { id: 'child', type: 'rectangle', width: 40, height: 40 },
          ],
        },
        {
          id: 'target',
          type: 'frame',
          enabled: false,
          layout: 'none',
          x: 300,
          width: 100,
          height: 40,
        },
      ],
    });

    const placed = placeElement(design, 'child', {
      parentId: 'target',
      preserveCanvasPosition: true,
    });

    expect(placed.children[1]).toMatchObject({
      id: 'target',
      children: [{ id: 'child', x: -300 }],
    });
  });

  it('reorders siblings before and after a target without touching declarations', () => {
    const afterBeta = placeElement(document, 'alpha', {
      parentId: null,
      afterId: 'beta',
      preserveCanvasPosition: true,
    });
    expect(afterBeta.children.map((element) => element.id)).toEqual([
      'beta',
      'alpha',
      'board',
      'column',
    ]);
    expect(afterBeta.children[1]).toMatchObject({ id: 'alpha', x: 10, y: 20 });

    const beforeBeta = placeElement(afterBeta, 'alpha', {
      parentId: null,
      beforeId: 'beta',
      preserveCanvasPosition: true,
    });
    expect(beforeBeta.children.map((element) => element.id)).toEqual([
      'alpha',
      'beta',
      'board',
      'column',
    ]);
    expect(beforeBeta.children[0]).toMatchObject({ id: 'alpha', x: 10, y: 20 });
  });

  it('moves a root element into a padded container at its canvas position', () => {
    const moved = placeElement(document, 'alpha', {
      parentId: 'board',
      preserveCanvasPosition: true,
    });

    expect(moved.children.map((element) => element.id)).toEqual([
      'beta',
      'board',
      'column',
    ]);
    // Board content starts at (100 + left 8, 50 + top 16).
    expect(boardChildren(moved)).toEqual(['chip', 'stack', 'alpha']);
    const board = moved.children[1];
    const alpha = board?.type === 'frame' ? board.children?.[2] : undefined;
    expect(alpha).toMatchObject({ id: 'alpha', x: -98, y: -46 });
  });

  it('moves nested elements across padded containers keeping the canvas position', () => {
    // Chip sits at absolute (108 + 12, 66 + 18) = (120, 84).
    const toRoot = placeElement(document, 'chip', {
      parentId: null,
      preserveCanvasPosition: true,
    });
    expect(toRoot.children.map((element) => element.id)).toEqual([
      'alpha',
      'beta',
      'board',
      'column',
      'chip',
    ]);
    expect(toRoot.children[4]).toMatchObject({ id: 'chip', x: 120, y: 84 });
    expect(boardChildren(toRoot)).toEqual(['stack']);

    // Nested sits at absolute (156 + 4, 134 + 6) = (160, 140); board content
    // starts at (108, 66), so its declaration becomes (52, 74).
    const intoBoard = placeElement(document, 'nested', {
      parentId: 'board',
      preserveCanvasPosition: true,
    });
    expect(boardChildren(intoBoard)).toEqual(['chip', 'stack', 'nested']);
    const board = intoBoard.children[2];
    const nested = board?.type === 'frame' ? board.children?.[2] : undefined;
    expect(nested).toMatchObject({ id: 'nested', x: 52, y: 74 });
  });

  it('turns a fill_container size into a fixed size at the root', () => {
    // The panel's content width is 200 - 10 - 10 = 180.
    const fillDocument = documentFrom({
      version: 2,
      children: [
        {
          id: 'panel',
          type: 'frame',
          layout: 'none',
          x: 20,
          y: 30,
          width: 200,
          height: 120,
          padding: [10, 10, 10, 10],
          children: [
            {
              id: 'wide',
              type: 'rectangle',
              x: 0,
              y: 0,
              width: 'fill_container',
              height: 20,
            },
          ],
        },
      ],
    });

    const placed = placeElement(fillDocument, 'wide', {
      parentId: null,
      preserveCanvasPosition: true,
    });
    const placedWide = placed.children.find((element) => element.id === 'wide');
    // The root has no content width to fill, so the mode becomes the size the
    // element already had instead of an invalid document.
    expect(
      placedWide?.type === 'rectangle' ? placedWide.width : undefined,
    ).toBe(180);
    // Panel content starts at (30, 40), so the canvas position is kept.
    expect(placedWide).toMatchObject({ x: 30, y: 40 });
    expect(validateDesignDocument(placed).ok).toBe(true);

    // The canvas drop path resolves the same way.
    const moved = moveElementTo(fillDocument, 'wide', null, { x: 40, y: 50 });
    const movedWide = moved.children.find((element) => element.id === 'wide');
    expect(movedWide?.type === 'rectangle' ? movedWide.width : undefined).toBe(
      180,
    );
    expect(validateDesignDocument(moved).ok).toBe(true);
  });

  it('reorders inside a container without rewriting bound coordinates', () => {
    const moved = placeElement(document, 'chip', {
      parentId: 'board',
      afterId: 'stack',
      preserveCanvasPosition: true,
    });

    expect(boardChildren(moved)).toEqual(['stack', 'chip']);
    const board = moved.children[2];
    const chip = board?.type === 'frame' ? board.children?.[1] : undefined;
    expect(chip).toMatchObject({ id: 'chip', x: '$chip-x', y: '$chip-y' });
  });

  it('keeps a dragged container subtree, order and ids intact', () => {
    const moved = placeElement(document, 'board', {
      parentId: null,
      beforeId: 'alpha',
      preserveCanvasPosition: true,
    });

    expect(moved.children.map((element) => element.id)).toEqual([
      'board',
      'alpha',
      'beta',
      'column',
    ]);
    expect(boardChildren(moved)).toEqual(['chip', 'stack']);
    expect(moved.children[0]).toMatchObject({ id: 'board', x: 100, y: 50 });
  });

  it('rejects self, descendants and leaves but accepts auto-layout parents', () => {
    expect(
      placeElement(document, 'board', {
        parentId: 'board',
        preserveCanvasPosition: true,
      }),
    ).toBe(document);
    expect(
      placeElement(document, 'board', {
        parentId: 'stack',
        preserveCanvasPosition: true,
      }),
    ).toBe(document);
    expect(
      placeElement(document, 'alpha', {
        parentId: 'beta',
        preserveCanvasPosition: true,
      }),
    ).toBe(document);

    // Auto layout arranges the element itself, so its declarations stay.
    const intoColumn = placeElement(document, 'alpha', {
      parentId: 'column',
      preserveCanvasPosition: true,
    });
    const column = intoColumn.children.find(
      (element) => element.id === 'column',
    );
    expect(
      column?.type === 'frame'
        ? column.children?.map((child) => child.id)
        : undefined,
    ).toEqual(['column-child', 'alpha']);
    expect(
      column?.type === 'frame' ? column.children?.[1] : undefined,
    ).toMatchObject({ id: 'alpha', x: 10, y: 20 });

    expect(
      placeElement(document, 'alpha', {
        parentId: null,
        beforeId: 'missing',
        preserveCanvasPosition: true,
      }),
    ).toBe(document);
    expect(
      placeElement(document, 'alpha', {
        parentId: null,
        afterId: 'alpha',
        preserveCanvasPosition: true,
      }),
    ).toBe(document);
  });

  it('returns the same document for an unchanged placement', () => {
    expect(
      placeElement(document, 'alpha', {
        parentId: null,
        beforeId: 'beta',
        preserveCanvasPosition: true,
      }),
    ).toBe(document);
    expect(
      placeElement(document, 'chip', {
        parentId: 'board',
        afterId: 'stack',
        preserveCanvasPosition: true,
      }).children,
    ).not.toBe(document.children);
    expect(
      placeElement(document, 'chip', {
        parentId: 'board',
        beforeId: 'stack',
        preserveCanvasPosition: true,
      }),
    ).toBe(document);
  });
});

describe('place-element command', () => {
  it('commits one undo step that restores parent, order and variable references', () => {
    const session = createEditorSession(document);
    session.dispatch({ type: 'select', elementIds: ['chip'] });

    const result = session.dispatch({
      type: 'place-element',
      elementId: 'chip',
      parentId: null,
      preserveCanvasPosition: true,
    });
    expect(result.ok).toBe(true);
    expect(result.changed).toBe(true);

    const moved = result.snapshot.document;
    expect(moved.children.map((element) => element.id)).toEqual([
      'alpha',
      'beta',
      'board',
      'column',
      'chip',
    ]);
    expect(moved.children[4]).toMatchObject({ id: 'chip', x: 120, y: 84 });
    // The selection still points at the same element id.
    expect(result.snapshot.selectedElementIds).toEqual(['chip']);

    expect(session.canUndo()).toBe(true);
    const undone = session.dispatch({ type: 'undo' });
    expect(undone.snapshot.document).toEqual(document);
    const board = undone.snapshot.document.children[2];
    const chip = board?.type === 'frame' ? board.children?.[0] : undefined;
    expect(chip).toMatchObject({ id: 'chip', x: '$chip-x', y: '$chip-y' });
    expect(session.canUndo()).toBe(false);

    const redone = session.dispatch({ type: 'redo' });
    expect(redone.snapshot.document).toEqual(moved);
  });

  it('records no history for an unchanged or invalid placement', () => {
    const session = createEditorSession(document);
    const unchanged = session.dispatch({
      type: 'place-element',
      elementId: 'alpha',
      parentId: null,
      beforeId: 'beta',
      preserveCanvasPosition: true,
    });
    expect(unchanged.changed).toBe(false);
    expect(session.canUndo()).toBe(false);

    const invalid = session.dispatch({
      type: 'place-element',
      elementId: 'board',
      parentId: 'stack',
      preserveCanvasPosition: true,
    });
    expect(invalid.changed).toBe(false);
    expect(session.canUndo()).toBe(false);
  });
});
