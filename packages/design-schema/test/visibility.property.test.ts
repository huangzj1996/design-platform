import fc from 'fast-check';
import { expect, it } from 'vitest';
import {
  exportVisibleDesignDocument,
  layoutDesignDocument,
  parseDesignDocument,
} from '../src';

it('保存保留隐藏元素，布局和导出只包含可见元素', () => {
  const visibility = fc.option(fc.boolean(), { nil: undefined });
  const rowItems = fc.array(
    fc.record({
      enabled: visibility,
      width: fc.integer({ min: 1, max: 80 }),
    }),
    { maxLength: 12 },
  );

  fc.assert(
    fc.property(visibility, rowItems, fc.nat(10), (enabled, items, gap) => {
      const children = items.map((item, index) => ({
        ...item,
        id: `item-${index}`,
        type: 'rectangle',
        height: 20,
      }));
      const saved = JSON.stringify({
        version: 2,
        variables: {},
        children: [
          {
            id: 'row',
            type: 'frame',
            layout: 'horizontal',
            width: 1200,
            height: 30,
            gap,
            enabled,
            children,
          },
        ],
      });
      const reopened = parseDesignDocument(saved);
      if (!reopened.ok) throw new Error(JSON.stringify(reopened.errors));
      expect(reopened.document).toEqual(JSON.parse(saved));

      const { roots } = layoutDesignDocument(reopened.document);
      const exported = exportVisibleDesignDocument(reopened.document);
      if (enabled === false) {
        expect(roots).toEqual([]);
        expect(exported.children).toEqual([]);
        return;
      }
      const visible = children.filter((child) => child.enabled !== false);
      expect(exported.children).toMatchObject([
        {
          id: 'row',
          children: visible.map(({ id }) => ({ id })),
        },
      ]);
      expect(roots[0].children).toHaveLength(visible.length);
      let x = 0;
      for (const [index, child] of visible.entries()) {
        const node = roots[0].children[index];
        expect(node.element.id).toBe(child.id);
        expect(node.box.x).toBe(x);
        x += child.width + gap;
      }
    }),
    { examples: [[undefined, [], 0]] },
  );
});
