import type { DesignDocument, DesignElement } from '@design-ai/design-schema';

const fill = (color: string) => [{ type: 'color' as const, color }];

function label(
  id: string,
  content: string,
  fontSize = 15,
  color = '#183531',
): DesignElement {
  return {
    id,
    type: 'text',
    name: content,
    textStyle: { content, fontSize },
    fill: fill(color),
  };
}

function row(id: string, customer: string, status: string): DesignElement {
  return {
    id,
    name: customer,
    type: 'frame',
    width: 'fill_container',
    height: 56,
    padding: [0, 24],
    alignItems: 'center',
    justifyContent: 'space_between',
    children: [label(id + '-name', customer), label(id + '-status', status)],
  };
}

export const customers: DesignDocument = {
  version: 2,
  variables: {
    brand: { type: 'color', value: '#096458' },
    radius: { type: 'number', value: 12 },
  },
  children: [
    {
      type: 'frame',
      id: 'customers',
      name: '客户管理',
      width: 1040,
      height: 768,
      layout: 'vertical',
      fill: fill('#F1F6F5'),
      children: [
        {
          type: 'frame',
          id: 'navigation',
          name: '公共导航',
          width: 'fill_container',
          height: 72,
          gap: 28,
          alignItems: 'center',
          padding: [0, 32],
          fill: fill('$brand'),
          children: [
            label('brand-label', '青禾商贸', 22, '#FFFFFF'),
            label('customers-tab', '客户管理', 16, '#FFFFFF'),
            label('orders-tab', '订单管理', 16, '#C3DDD9'),
          ],
        },
        {
          type: 'frame',
          id: 'content',
          name: '客户目录',
          layout: 'vertical',
          width: 'fill_container',
          height: 'fit_content',
          gap: 24,
          padding: 32,
          children: [
            label('heading', '客户管理', 30),
            {
              type: 'frame',
              id: 'list',
              name: '客户列表',
              layout: 'vertical',
              width: 'fill_container',
              height: 'fit_content',
              cornerRadius: '$radius',
              fill: fill('#FFFFFF'),
              children: [
                row('header', '客户名称', '跟进状态'),
                row('east', '东亭食品供应链有限公司', '洽谈中'),
                row('sun', '晴川包装', '已签约'),
                row('sea', '海棠仓储服务', '待回访'),
              ],
            },
          ],
        },
      ],
    },
    {
      type: 'rectangle',
      id: 'swatch',
      name: '独立品牌色样',
      x: 1200,
      y: 24,
      width: 96,
      height: 96,
      fill: fill('$brand'),
    },
  ],
};
