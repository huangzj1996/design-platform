import {
  exportVisibleDesignDocument,
  validateDesignDocument,
} from '@design-ai/design-schema';
import { Matrix } from '@leafer-ui/draw';
import { expect, it } from 'vitest';
import { findElement } from '../src/document/edit';
import type { ElementTransform } from '../src/document/transform';
import { drawFrame } from '../src/leafer/draw-frame';
import { createLeaferScene, type LeaferSceneNode } from '../src/leafer/scene';
import { createEditorSession } from '../src/session/editor-session';

function documentFrom(input: unknown) {
  const result = validateDesignDocument(input);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }
  return result.document;
}

function scenePoint(path: LeaferSceneNode[], x: number, y: number) {
  let parent = new Matrix();
  for (const { node, box } of path) {
    const matrix = new Matrix().setLayout(
      {
        x: box.x,
        y: box.y,
        rotation: node.rotation,
        scaleX: node.scaleX,
        scaleY: node.scaleY,
        skewX: 0,
        skewY: 0,
      },
      { x: box.width / 2, y: box.height / 2 },
    );
    matrix.multiplyParent(parent);
    parent = matrix;
  }
  const point = { x, y };
  parent.toOuterPoint(point);
  return point;
}

const operations = [
  ['rotate-right', (x: number, y: number) => ({ x: -y, y: x })],
  ['flip-horizontal', (x: number, y: number) => ({ x: -x, y })],
  ['flip-vertical', (x: number, y: number) => ({ x, y: -y })],
] satisfies readonly [
  ElementTransform,
  (x: number, y: number) => { x: number; y: number },
][];

it.for(operations)(
  '%s follows the canvas axes inside transformed frames',
  ([operation, transform]) => {
    const design = documentFrom({
      version: 2,
      children: [
        {
          id: 'outer',
          type: 'frame',
          x: 10,
          y: 20,
          width: 280,
          height: 160,
          rotation: 20,
          flipHorizontal: true,
          children: [
            {
              id: 'inner',
              type: 'frame',
              width: 200,
              height: 100,
              rotation: 65,
              children: [
                {
                  id: 'child',
                  type: 'rectangle',
                  width: 80,
                  height: 40,
                  rotation: 25,
                },
              ],
            },
          ],
        },
      ],
    });
    const session = createEditorSession(design);
    const scenePath = () => {
      const [outer] = createLeaferScene(session.getSnapshot().document).roots;
      const [inner] = outer.children;
      return [outer, inner, inner.children[0]];
    };

    const before = scenePath();
    const center = scenePoint(before, 40, 20);
    const corner = scenePoint(before, 0, 0);
    session.dispatch({ type: 'select', elementIds: ['child'] });
    expect(
      session.dispatch({ type: 'transform-selection', operation }).ok,
    ).toBe(true);
    const after = scenePath();
    expect(after.map(({ box }) => box)).toEqual(before.map(({ box }) => box));
    const movedCenter = scenePoint(after, 40, 20);
    expect(movedCenter.x).toBeCloseTo(center.x);
    expect(movedCenter.y).toBeCloseTo(center.y);
    const movedCorner = scenePoint(after, 0, 0);
    const delta = transform(corner.x - center.x, corner.y - center.y);
    expect(movedCorner.x).toBeCloseTo(center.x + delta.x);
    expect(movedCorner.y).toBeCloseTo(center.y + delta.y);
  },
);

it('commits one edit for the selection, including a frame selected with its child', () => {
  const design = documentFrom({
    version: 2,
    variables: { tilt: { type: 'number', value: 30 } },
    children: [
      {
        id: 'frame',
        type: 'frame',
        width: 200,
        height: 100,
        children: [
          {
            id: 'child',
            type: 'rectangle',
            width: 80,
            height: 40,
            rotation: '$tilt',
          },
        ],
      },
      {
        id: 'rect',
        type: 'rectangle',
        x: 250,
        width: 60,
        height: 40,
        rotation: '$tilt',
      },
    ],
  });
  const session = createEditorSession(design);
  const elementIds = ['frame', 'child', 'rect'];
  session.dispatch({ type: 'select', elementIds });
  const flipped = session.dispatch({
    type: 'transform-selection',
    operation: 'flip-horizontal',
  });

  expect(flipped.ok).toBe(true);
  expect(flipped.snapshot.selectedElementIds).toEqual(elementIds);
  expect(flipped.snapshot.document.variables.tilt).toEqual({
    type: 'number',
    value: 30,
  });
  expect(findElement(flipped.snapshot.document, 'child')).toMatchObject({
    rotation: '$tilt',
  });
  expect(findElement(flipped.snapshot.document, 'child')).not.toHaveProperty(
    'flipHorizontal',
  );
  expect(findElement(flipped.snapshot.document, 'frame')).toMatchObject({
    flipHorizontal: true,
  });
  expect(findElement(flipped.snapshot.document, 'rect')).toMatchObject({
    rotation: -30,
    flipHorizontal: true,
    x: 250,
  });

  expect(session.dispatch({ type: 'undo' }).snapshot.document).toEqual(design);
  expect(session.canUndo()).toBe(false);
  expect(session.dispatch({ type: 'redo' }).snapshot.document).toEqual(
    flipped.snapshot.document,
  );

  const reopened = documentFrom(
    JSON.parse(JSON.stringify(flipped.snapshot.document)),
  );
  const exported = exportVisibleDesignDocument(reopened);
  expect(exported.children).toMatchObject([
    { flipHorizontal: true },
    { flipHorizontal: true, rotation: -30 },
  ]);
  expect(
    createLeaferScene(reopened).roots.map(({ node }) => node.scaleX),
  ).toEqual([-1, -1]);
});

it('captures children at their mirrored canvas position and preserves their appearance', () => {
  const design = documentFrom({
    version: 2,
    children: [
      {
        id: 'frame',
        type: 'frame',
        layout: 'none',
        x: 20,
        y: 10,
        width: 160,
        height: 100,
        flipHorizontal: true,
        children: [
          {
            id: 'child',
            type: 'rectangle',
            x: 10,
            y: 10,
            width: 20,
            height: 30,
            rotation: 15,
          },
        ],
      },
    ],
  });
  const [before] = createLeaferScene(design).roots;
  const framed = drawFrame(design, 'drawn', {
    x: 140,
    y: 15,
    width: 40,
    height: 50,
  });
  const [after] = createLeaferScene(framed).roots;
  const [drawn] = after.children;
  expect(drawn.id).toBe('drawn');
  expect(drawn.children.map(({ id }) => id)).toEqual(['child']);
  const original = scenePoint([before, before.children[0]], 0, 0);
  const captured = scenePoint([after, drawn, drawn.children[0]], 0, 0);
  expect(captured.x).toBeCloseTo(original.x);
  expect(captured.y).toBeCloseTo(original.y);
});
