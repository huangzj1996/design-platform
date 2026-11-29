import { validateDesignDocument } from '@design-ai/design-schema';
import { describe, expect, it, vi } from 'vitest';
import { findElement } from '../src/document/edit';
import { createEditorSession } from '../src/session/editor-session';

function documentFrom(input: unknown) {
  const result = validateDesignDocument(input);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }
  return result.document;
}

const baseDocument = documentFrom({
  version: 2,
  children: [
    {
      id: 'item',
      type: 'rectangle',
      x: 10,
      y: 20,
      width: 80,
      height: 40,
    },
  ],
});

const multiDocument = documentFrom({
  version: 2,
  children: [
    {
      id: 'one',
      type: 'rectangle',
      x: 10,
      y: 20,
      rotation: 15,
      width: 80,
      height: 40,
      opacity: 0.8,
    },
    {
      id: 'two',
      type: 'ellipse',
      x: 40,
      y: 60,
      width: 30,
      height: 30,
    },
    {
      id: 'label',
      type: 'text',
      textStyle: {
        content: '文案',
        fontSize: 14,
        fontWeight: 400,
      },
    },
  ],
});

function selectedSession() {
  const session = createEditorSession(baseDocument);
  session.dispatch({ type: 'select', elementIds: ['item'] });
  return session;
}

function item(session: ReturnType<typeof createEditorSession>) {
  return session.selectors.elementById(session.getSnapshot(), 'item');
}

describe('property edit previews', () => {
  it('starts without a preview document', () => {
    const session = createEditorSession(baseDocument);

    expect(session.getSnapshot().previewDocument).toBeNull();
  });

  it('publishes a preview without touching the committed document or history', () => {
    const session = selectedSession();
    const listener = vi.fn();
    session.subscribe(listener);

    const result = session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { x: 120 },
    });

    expect(result.ok).toBe(true);
    expect(result.changed).toBe(true);
    expect(result.snapshot.document).toBe(baseDocument);
    expect(result.snapshot.previewDocument).not.toBeNull();
    expect(findElement(result.snapshot.previewDocument!, 'item')).toMatchObject(
      { x: 120, y: 20 },
    );
    expect(
      session.selectors.elementById(result.snapshot, 'item'),
    ).toMatchObject({ x: 10, y: 20 });
    expect(session.canUndo()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('merges previews for the same element so separate fields both apply', () => {
    const session = selectedSession();
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { x: 120 },
    });
    const result = session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { y: 90 },
    });

    expect(findElement(result.snapshot.previewDocument!, 'item')).toMatchObject(
      { x: 120, y: 90 },
    );
    expect(result.snapshot.document).toBe(baseDocument);
  });

  it('merges nested text style previews so both dimensions apply', () => {
    const textStyle = {
      content: '标题',
      textGrowth: 'fixed-width-height' as const,
      width: 100,
      height: 40,
    };
    const document = documentFrom({
      version: 2,
      children: [{ id: 'title', type: 'text', textStyle }],
    });
    const session = createEditorSession(document);
    session.dispatch({ type: 'select', elementIds: ['title'] });

    session.dispatch({
      type: 'preview-element',
      elementId: 'title',
      patch: { textStyle: { width: 180 } },
    });
    const result = session.dispatch({
      type: 'preview-element',
      elementId: 'title',
      patch: { textStyle: { height: 60 } },
    });

    expect(
      findElement(result.snapshot.previewDocument!, 'title'),
    ).toMatchObject({
      textStyle: { content: '标题', width: 180, height: 60 },
    });
  });

  it('previews and commits a text style dimension as one history step', () => {
    const textStyle = {
      content: '标题',
      textGrowth: 'fixed-width-height' as const,
      width: 100,
      height: 40,
    };
    const document = documentFrom({
      version: 2,
      children: [{ id: 'title', type: 'text', textStyle }],
    });
    const session = createEditorSession(document);
    session.dispatch({ type: 'select', elementIds: ['title'] });

    session.dispatch({
      type: 'preview-element',
      elementId: 'title',
      patch: { textStyle: { ...textStyle, width: 180 } },
    });
    const committed = session.dispatch({ type: 'commit-preview' });

    expect(
      session.selectors.elementById(committed.snapshot, 'title'),
    ).toMatchObject({
      textStyle: { content: '标题', width: 180, height: 40 },
    });
    expect(session.canUndo()).toBe(true);
    session.dispatch({ type: 'undo' });
    expect(
      session.selectors.elementById(session.getSnapshot(), 'title'),
    ).toMatchObject({
      textStyle: { width: 100, height: 40 },
    });
  });

  it('merges nested preview fields without dropping sibling subfields', () => {
    const session = createEditorSession(multiDocument);
    session.dispatch({
      type: 'preview-element',
      elementId: 'label',
      patch: { textStyle: { fontSize: 20 } },
    });

    const result = session.dispatch({
      type: 'preview-element',
      elementId: 'label',
      patch: { textStyle: { fontWeight: 700 } },
    });

    expect(
      findElement(result.snapshot.previewDocument!, 'label'),
    ).toMatchObject({
      textStyle: {
        content: '文案',
        fontSize: 20,
        fontWeight: 700,
      },
    });
  });

  it('rejects an invalid preview and keeps the current snapshot', () => {
    const session = selectedSession();
    const before = session.getSnapshot();

    const result = session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { opacity: 2 },
    });

    expect(result.ok).toBe(false);
    expect(result.snapshot).toBe(before);
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });
});

function multiSession() {
  const session = createEditorSession(multiDocument);
  session.dispatch({ type: 'select', elementIds: ['one', 'two'] });
  return session;
}

function elementById(
  session: ReturnType<typeof createEditorSession>,
  id: string,
) {
  return session.selectors.elementById(session.getSnapshot(), id);
}

describe('batch property previews', () => {
  it('previews several elements and commits them as one undo step', () => {
    const session = multiSession();
    const listener = vi.fn();
    session.subscribe(listener);

    const previewed = session.dispatch({
      type: 'preview-elements',
      patches: [
        { elementId: 'one', patch: { x: 100 } },
        { elementId: 'two', patch: { x: 200 } },
      ],
    });

    expect(previewed.ok).toBe(true);
    expect(previewed.snapshot.document).toBe(multiDocument);
    expect(
      findElement(previewed.snapshot.previewDocument!, 'one'),
    ).toMatchObject({ x: 100, y: 20 });
    expect(
      findElement(previewed.snapshot.previewDocument!, 'two'),
    ).toMatchObject({ x: 200, y: 60 });
    expect(session.canUndo()).toBe(false);

    const committed = session.dispatch({ type: 'commit-preview' });
    expect(committed.snapshot.previewDocument).toBeNull();
    expect(elementById(session, 'one')).toMatchObject({ x: 100, y: 20 });
    expect(elementById(session, 'two')).toMatchObject({ x: 200, y: 60 });
    expect(session.canUndo()).toBe(true);

    const undone = session.dispatch({ type: 'undo' });
    expect(undone.snapshot.document).toBe(multiDocument);
    expect(undone.snapshot.selectedElementIds).toEqual(['one', 'two']);
    expect(session.canUndo()).toBe(false);

    const redone = session.dispatch({ type: 'redo' });
    expect(session.selectors.elementById(redone.snapshot, 'one')).toMatchObject(
      { x: 100 },
    );
    expect(session.selectors.elementById(redone.snapshot, 'two')).toMatchObject(
      { x: 200 },
    );
  });

  it('applies different element field paths and preserves composite subfields', () => {
    const session = multiSession();

    const previewed = session.dispatch({
      type: 'preview-elements',
      patches: [
        { elementId: 'one', patch: { x: 100 } },
        { elementId: 'label', patch: { textStyle: { fontSize: 20 } } },
      ],
    });

    expect(previewed.ok).toBe(true);
    expect(
      findElement(previewed.snapshot.previewDocument!, 'one'),
    ).toMatchObject({ x: 100, y: 20, rotation: 15, opacity: 0.8 });
    expect(
      findElement(previewed.snapshot.previewDocument!, 'label'),
    ).toMatchObject({
      textStyle: { content: '文案', fontSize: 20, fontWeight: 400 },
    });

    session.dispatch({ type: 'commit-preview' });
    expect(elementById(session, 'one')).toMatchObject({
      x: 100,
      y: 20,
      rotation: 15,
      opacity: 0.8,
    });
    expect(elementById(session, 'label')).toMatchObject({
      textStyle: { content: '文案', fontSize: 20, fontWeight: 400 },
    });
  });

  it('merges repeated batch previews for the same elements', () => {
    const session = multiSession();
    session.dispatch({
      type: 'preview-elements',
      patches: [
        { elementId: 'one', patch: { x: 100 } },
        { elementId: 'two', patch: { x: 200 } },
      ],
    });

    const merged = session.dispatch({
      type: 'preview-elements',
      patches: [
        { elementId: 'one', patch: { y: 90 } },
        { elementId: 'label', patch: { textStyle: { fontSize: 22 } } },
      ],
    });

    expect(findElement(merged.snapshot.previewDocument!, 'one')).toMatchObject({
      x: 100,
      y: 90,
    });
    expect(findElement(merged.snapshot.previewDocument!, 'two')).toMatchObject({
      x: 200,
      y: 60,
    });
    expect(
      findElement(merged.snapshot.previewDocument!, 'label'),
    ).toMatchObject({ textStyle: { content: '文案', fontSize: 22 } });
  });

  it('rejects the whole batch when one preview is invalid', () => {
    const session = multiSession();
    const before = session.getSnapshot();

    const result = session.dispatch({
      type: 'preview-elements',
      patches: [
        { elementId: 'one', patch: { x: 100 } },
        { elementId: 'two', patch: { opacity: 2 } },
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.snapshot).toBe(before);
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(session.canUndo()).toBe(false);
  });

  it('rejects a batch that names a missing element', () => {
    const session = multiSession();
    const before = session.getSnapshot();

    const result = session.dispatch({
      type: 'preview-elements',
      patches: [
        { elementId: 'one', patch: { x: 100 } },
        { elementId: 'missing', patch: { x: 100 } },
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.snapshot).toBe(before);
  });

  it('clears an optional property on every element and restores each value', () => {
    const session = multiSession();
    session.dispatch({
      type: 'preview-elements',
      patches: [
        { elementId: 'one', patch: { x: undefined } },
        { elementId: 'two', patch: { x: undefined } },
      ],
    });

    const committed = session.dispatch({ type: 'commit-preview' });
    expect(committed.ok).toBe(true);
    expect(elementById(session, 'one')).not.toHaveProperty('x');
    expect(elementById(session, 'two')).not.toHaveProperty('x');
    expect(elementById(session, 'one')).toMatchObject({ y: 20 });
    expect(elementById(session, 'two')).toMatchObject({ y: 60 });

    const undone = session.dispatch({ type: 'undo' });
    expect(session.selectors.elementById(undone.snapshot, 'one')).toMatchObject(
      { x: 10 },
    );
    expect(session.selectors.elementById(undone.snapshot, 'two')).toMatchObject(
      { x: 40 },
    );
  });
});

describe('property edit commits', () => {
  it('commits the preview as one undo step and clears it', () => {
    const session = selectedSession();
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { x: 120, rotation: 45 },
    });

    const committed = session.dispatch({ type: 'commit-preview' });

    expect(committed.ok).toBe(true);
    expect(committed.changed).toBe(true);
    expect(committed.snapshot.previewDocument).toBeNull();
    expect(item(session)).toMatchObject({ x: 120, y: 20, rotation: 45 });
    expect(session.canUndo()).toBe(true);

    const undone = session.dispatch({ type: 'undo' });
    expect(undone.snapshot.document).toBe(baseDocument);
    expect(item(session)).toMatchObject({ x: 10, y: 20 });
    expect(session.canUndo()).toBe(false);
  });

  it('adds no history when the preview restores the committed values', () => {
    const session = selectedSession();
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { x: 120 },
    });
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { x: 10 },
    });

    const committed = session.dispatch({ type: 'commit-preview' });

    expect(committed.ok).toBe(true);
    expect(committed.changed).toBe(true);
    expect(committed.snapshot.document).toBe(baseDocument);
    expect(committed.snapshot.previewDocument).toBeNull();
    expect(session.canUndo()).toBe(false);
  });

  it('clears an optional property so the declared value disappears', () => {
    const session = selectedSession();
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { x: undefined },
    });

    const committed = session.dispatch({ type: 'commit-preview' });

    expect(committed.ok).toBe(true);
    expect(item(session)).not.toHaveProperty('x');
    expect(item(session)).toMatchObject({ y: 20 });

    const undone = session.dispatch({ type: 'undo' });
    expect(
      session.selectors.elementById(undone.snapshot, 'item'),
    ).toMatchObject({ x: 10 });
  });

  it('restores a variable binding when clearing is undone', () => {
    const bound = documentFrom({
      version: 2,
      variables: { 'chip-x': { type: 'number', value: 12 } },
      children: [
        {
          id: 'item',
          type: 'rectangle',
          x: '$chip-x',
          y: 20,
          width: 20,
          height: 20,
        },
      ],
    });
    const session = createEditorSession(bound);
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { x: undefined },
    });
    session.dispatch({ type: 'commit-preview' });

    expect(
      session.selectors.elementById(session.getSnapshot(), 'item'),
    ).not.toHaveProperty('x');

    const undone = session.dispatch({ type: 'undo' });
    expect(
      session.selectors.elementById(undone.snapshot, 'item'),
    ).toMatchObject({ x: '$chip-x' });
    expect(undone.snapshot.document.variables).toEqual(bound.variables);
  });

  it('cancels a preview without changing the document or history', () => {
    const session = selectedSession();
    const listener = vi.fn();
    session.subscribe(listener);
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { x: 120 },
    });

    const cancelled = session.dispatch({ type: 'cancel-preview' });

    expect(cancelled.ok).toBe(true);
    expect(cancelled.changed).toBe(true);
    expect(cancelled.snapshot.previewDocument).toBeNull();
    expect(cancelled.snapshot.document).toBe(baseDocument);
    expect(session.canUndo()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('is a no-op when there is no preview to commit or cancel', () => {
    const session = selectedSession();
    const before = session.getSnapshot();

    expect(session.dispatch({ type: 'commit-preview' }).snapshot).toBe(before);
    expect(session.dispatch({ type: 'cancel-preview' }).snapshot).toBe(before);
    expect(session.canUndo()).toBe(false);
  });

  it('merges nested stroke previews and commits them as one undo step', () => {
    const session = selectedSession();
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { stroke: { fill: [{ type: 'color', color: '#ff0000' }] } },
    });
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { stroke: { width: 3 } },
    });

    expect(
      findElement(session.getSnapshot().previewDocument!, 'item'),
    ).toMatchObject({
      stroke: { fill: [{ type: 'color', color: '#ff0000' }], width: 3 },
    });

    session.dispatch({ type: 'commit-preview' });

    expect(item(session)).toMatchObject({
      stroke: { fill: [{ type: 'color', color: '#ff0000' }], width: 3 },
    });
    expect(session.dispatch({ type: 'undo' }).snapshot.document).toBe(
      baseDocument,
    );
    expect(item(session)).not.toHaveProperty('stroke');
  });

  it('adds the default stroke fill when an edit first sets a stroke field', () => {
    const session = selectedSession();
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { stroke: { alignment: 'outer' } },
    });

    expect(
      findElement(session.getSnapshot().previewDocument!, 'item'),
    ).toMatchObject({
      stroke: {
        fill: [{ type: 'color', color: '#000000' }],
        alignment: 'outer',
      },
    });
  });

  it('clears an optional stroke field while keeping the stroke itself', () => {
    const stroked = documentFrom({
      version: 2,
      children: [
        {
          id: 'item',
          type: 'rectangle',
          width: 80,
          height: 40,
          stroke: {
            fill: [{ type: 'color', color: '#123456' }],
            width: 5,
            alignment: 'outer',
            style: 'dashed',
          },
        },
      ],
    });
    const session = createEditorSession(stroked);
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { stroke: { width: undefined } },
    });
    session.dispatch({ type: 'commit-preview' });

    expect(
      session.selectors.elementById(session.getSnapshot(), 'item'),
    ).toMatchObject({
      stroke: {
        fill: [{ type: 'color', color: '#123456' }],
        alignment: 'outer',
        style: 'dashed',
      },
    });
    expect(
      session.selectors.elementById(session.getSnapshot(), 'item')?.stroke,
    ).not.toHaveProperty('width');

    const undone = session.dispatch({ type: 'undo' });
    expect(
      session.selectors.elementById(undone.snapshot, 'item'),
    ).toMatchObject({ stroke: { width: 5 } });
  });

  it('clears the preview when another document edit commits', () => {
    const session = selectedSession();
    session.dispatch({
      type: 'preview-element',
      elementId: 'item',
      patch: { x: 120 },
    });

    const moved = session.dispatch({
      type: 'move-element',
      elementId: 'item',
      position: { y: 60 },
    });

    expect(moved.ok).toBe(true);
    expect(moved.snapshot.previewDocument).toBeNull();
    expect(item(session)).toMatchObject({ x: 10, y: 60 });
  });
});
