import assert from 'node:assert/strict';
import { ElementSuggestionService } from '../src/electron-main/element-suggestions';

// Run explicitly with tsx; ordinary tests never call the real local model.
const document = {
  version: 2,
  variables: {},
  children: [
    {
      id: 'acceptance-button',
      type: 'frame',
      name: '提交按钮',
      width: 120,
      height: 40,
      fill: [{ type: 'color', color: '#FF0000' }],
      children: [
        {
          id: 'button-label',
          type: 'text',
          textStyle: { content: '确定', fontSize: 14 },
        },
      ],
    },
  ],
};
const before = JSON.stringify(document);
const events: string[] = [];
const result = await new ElementSuggestionService().run({
  ownerId: 0,
  input: {
    projectId: 'smoke-project',
    runId: 'smoke-run',
    elementId: 'acceptance-button',
    requirement: '把按钮改成蓝色，文字改成提交',
    document,
  },
  signal: AbortSignal.timeout(90_000),
  onProgress: ({ message }) => {
    events.push(message);
    console.log(message);
  },
});
console.log(JSON.stringify(result, null, 2));
if (result.status !== 'succeeded')
  throw new Error(result.status === 'failed' ? result.message : '执行已取消');
assert(events.includes('Codex 已启动'));
assert(events.includes('正在校验修改建议'));
assert(
  result.suggestions.every(
    (suggestion) =>
      ['acceptance-button', 'button-label'].includes(
        suggestion.targetElementId,
      ) && suggestion.reason.trim() !== '',
  ),
);
const textStyle = result.suggestions.find(
  (suggestion) =>
    suggestion.targetElementId === 'button-label' &&
    suggestion.property === 'textStyle',
)?.value;
assert.deepEqual(textStyle, { content: '提交', fontSize: 14 });
const fill = result.suggestions.find(
  (suggestion) =>
    suggestion.targetElementId === 'acceptance-button' &&
    suggestion.property === 'fill',
)?.value;
assert(
  Array.isArray(fill) &&
    fill.some(
      (layer: unknown) =>
        typeof layer === 'object' &&
        layer !== null &&
        'type' in layer &&
        layer.type === 'color' &&
        'color' in layer &&
        typeof layer.color === 'string' &&
        /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(layer.color) &&
        Number.parseInt(layer.color.slice(5, 7), 16) >
          Number.parseInt(layer.color.slice(1, 3), 16) &&
        Number.parseInt(layer.color.slice(5, 7), 16) >
          Number.parseInt(layer.color.slice(3, 5), 16),
    ),
);
assert.equal(JSON.stringify(document), before);
console.log(
  'PASS: real Codex returned validated button and nested text suggestions; the source design stayed unchanged.',
);
