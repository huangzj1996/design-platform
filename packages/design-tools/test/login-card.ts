export const card = {
  type: 'insert',
  ref: 'card',
  parentId: null,
  element: {
    type: 'frame',
    name: '登录卡片',
    width: 360,
    height: 180,
    layout: 'vertical',
    padding: 24,
  },
};
export const title = {
  type: 'insert',
  ref: 'title',
  parentId: '@card',
  element: {
    type: 'text',
    name: '标题',
    textStyle: { content: '欢迎回来', fontSize: 24 },
  },
};
