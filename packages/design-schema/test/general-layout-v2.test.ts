import { describe, expect, it } from 'vitest';
import { layoutDesignDocument, validateDesignDocument } from '../src';

function documentWith(element: Record<string, unknown>): unknown {
  return { version: 2, children: [element] };
}

function errorsOf(input: unknown) {
  const result = validateDesignDocument(input);
  return result.ok ? [] : result.errors;
}

describe('general layout properties in v2 documents', () => {
  it.each([
    ['rectangle', { width: 10, height: 10 }],
    ['ellipse', { width: 10, height: 10 }],
    ['icon', { width: 10, height: 10, library: 'lucide', icon: 'star' }],
    ['text', { textStyle: { content: '标题' } }],
  ])('accepts layout fields on %s elements', (type, fields) => {
    const input = documentWith({
      id: `leaf-${type}`,
      type,
      gap: 4,
      padding: [1, 2, 3, 4],
      clip: true,
      justifyContent: 'space_between',
      alignItems: 'stretch',
      ...fields,
    });

    expect(validateDesignDocument(input)).toMatchObject({ ok: true });
  });

  it('keeps layout mode and children limited to frames', () => {
    const layoutErrors = errorsOf(
      documentWith({
        id: 'leaf',
        type: 'rectangle',
        width: 10,
        height: 10,
        layout: 'vertical',
      }),
    );
    const childrenErrors = errorsOf(
      documentWith({
        id: 'leaf',
        type: 'rectangle',
        width: 10,
        height: 10,
        children: [],
      }),
    );

    expect(layoutErrors).toContainEqual(
      expect.objectContaining({
        code: 'unknown_field',
        path: '$.children[0].layout',
      }),
    );
    expect(childrenErrors.length).toBeGreaterThan(0);
  });

  it('validates and preserves bindings for leaf layout fields', () => {
    const accepted = validateDesignDocument({
      version: 2,
      variables: {
        inset: { type: 'number', value: 6 },
        clipped: { type: 'boolean', value: true },
      },
      children: [
        {
          id: 'leaf',
          type: 'rectangle',
          width: 10,
          height: 10,
          gap: '$inset',
          padding: ['$inset', 2],
          clip: '$clipped',
          justifyContent: 'center',
          alignItems: 'end',
        },
      ],
    });

    expect(accepted.ok).toBe(true);
    if (!accepted.ok) {
      return;
    }
    expect(accepted.document.children[0]).toMatchObject({
      gap: '$inset',
      padding: ['$inset', 2],
      clip: '$clipped',
      justifyContent: 'center',
      alignItems: 'end',
    });

    expect(
      errorsOf(
        documentWith({
          id: 'leaf',
          type: 'rectangle',
          width: 10,
          height: 10,
          justifyContent: '$align',
        }),
      ),
    ).toContainEqual(
      expect.objectContaining({
        code: 'variable_type_mismatch',
        path: '$.children[0].justifyContent',
      }),
    );
  });

  it('lays out frames while ignoring inert declarations on leaves', () => {
    const result = validateDesignDocument({
      version: 2,
      children: [
        {
          id: 'board',
          type: 'frame',
          layout: 'vertical',
          width: 300,
          height: 200,
          padding: 10,
          gap: 6,
          children: [
            {
              id: 'leaf',
              type: 'rectangle',
              width: 20,
              height: 20,
              gap: 99,
              padding: 99,
              clip: true,
              justifyContent: 'space_around',
              alignItems: 'stretch',
            },
          ],
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const layout = layoutDesignDocument(result.document);
    expect(layout.issues).toEqual([]);
    expect(layout.roots[0]?.children[0]?.box).toEqual({
      x: 10,
      y: 10,
      width: 20,
      height: 20,
    });
  });
});
