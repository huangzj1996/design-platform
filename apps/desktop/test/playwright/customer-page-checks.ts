import { inspectLayout } from '@design-ai/editor-core';
import {
  layoutDesignDocument,
  type DesignDocument,
  type LayoutNode,
} from '@design-ai/design-schema';
import { expect } from './desktop';
export function addedPage(before: DesignDocument, after: DesignDocument) {
  const ids = new Set(before.children.map((element) => element.id));
  const existing = after.children.filter((element) => ids.has(element.id));
  expect({ ...after, children: existing }).toEqual(before);
  expect(after.children).toHaveLength(before.children.length + 1);
  const { roots } = layoutDesignDocument(after);
  const added = roots.find((node) => !ids.has(node.element.id))!;
  expect(added?.element.type).toBe('frame');
  const page = added.box;
  for (const { element, box } of roots) {
    if (!ids.has(element.id)) continue;
    expect(
      page.x >= box.x + box.width ||
        page.y >= box.y + box.height ||
        box.x >= page.x + page.width ||
        box.y >= page.y + page.height,
      '新增页覆盖了' + element.name,
    ).toBe(true);
  }
  return added;
}

function visible(node: LayoutNode): LayoutNode[] {
  return [node, ...node.children.flatMap(visible)];
}

export function checkStyle(orders: LayoutNode) {
  const nodes = visible(orders);
  const navigation = nodes.find(
    ({ box, element }) =>
      element.type === 'frame' &&
      box.height === 72 &&
      element.gap === 28 &&
      element.fill?.some((f) => f.type === 'color' && f.color === '$brand'),
  );
  expect(navigation, '沿用公共导航的高度、间距和品牌色绑定').toBeDefined();
  const labels = visible(navigation!).flatMap(({ element }) =>
    element.type === 'text' ? [element.textStyle] : [],
  );
  expect(labels).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ content: '青禾商贸', fontSize: 22 }),
      expect.objectContaining({ content: '客户管理', fontSize: 16 }),
      expect.objectContaining({ content: '订单管理', fontSize: 16 }),
    ]),
  );
  expect(nodes.some(({ element }) => element.cornerRadius === '$radius')).toBe(
    true,
  );
  expect(
    nodes.some(
      ({ element }) =>
        element.type === 'text' &&
        /订单号|订单编号|金额|实付|发货|收款/.test(element.textStyle.content),
    ),
  ).toBe(true);
}

export function checkOrderSections(after: DesignDocument, orders: LayoutNode) {
  const { elements } = inspectLayout(after);
  const row = (pattern: RegExp) => {
    const match = elements.find(
      ({ bounds, element }) =>
        bounds.x >= orders.box.x &&
        element.type === 'text' &&
        pattern.test(element.textStyle.content),
    );
    expect(match, String(pattern)).toBeDefined();
    return match!.bounds;
  };
  const navigation = row(/青禾商贸/);
  const filters = row(/搜索|筛选|查询|全部订单/);
  const header = row(/^订单(号|编号|金额)/);
  const pagination = row(/共\s*\d+\s*条|第\s*\d+\s*页|上一页|下一页|每页/);
  expect(filters.y).toBeGreaterThan(navigation.y);
  expect(header.y).toBeGreaterThan(filters.y);
  expect(pagination.y).toBeGreaterThan(header.y);
  expect(pagination.y + pagination.height).toBeLessThanOrEqual(
    orders.box.y + orders.box.height,
  );
}
