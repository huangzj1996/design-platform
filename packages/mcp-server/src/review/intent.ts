import { subtree, type Scene } from './scene';

const inspection = /检查|排查|核对|审查|看看|复查|重查|\b(?:review|check)\b/i;
const reportOnly =
  /(?:只|仅)(?:要|需|做|允许)?(?:一次)?(?:视觉|布局)?(?:检查|查看|核对|报告|分析|评估|复查|重查)|(?:不要|不许|别|无需|禁止|不得|不)(?:做|进行|作)?(?:任何|一切)?(?:改动?|修改|修复)(?:任何内容|稿件?|设计稿)?(?:[，。,！!\s]|$)|\b(?:review only|check only|do not (?:edit|change|fix))\b/i;
const edit =
  /(?:修[改复]|调整|优化|解决|增加|新增|添加|生成|创建|设计一个|改成|改为|改下|加(?:一|个|上|列|宽|高|大)|变[宽窄大小高矮]|移动|删除|扩宽|缩小|放大)(?![过了]?的)|\b(?:fix|repair|edit|create|add|move|resize)\b/i;

export function reviewIntent(prompt: string) {
  const affirmative = prompt.replace(
    /(?:不要|不许|禁止|不得|无需|别|不用|不能|不(?:修改|改动|修复)|\bdo not\b)[^，。；！,;!\n]*/gi,
    '',
  );
  const readOnly =
    reportOnly.test(prompt) ||
    (inspection.test(prompt) && !edit.test(affirmative));
  const clause = affirmative.match(
    /(?:(?:只|仅)(?:允许|能|许|要|限)?(?:改|调整|修改|给|动|修复)|\bonly (?:edit|change|modify|fix)\b)([^，。；！、,\n;!]*)/i,
  );
  const subject = clause?.[1].split(/不要|不许|别动|禁止|do not/i)[0].trim();
  return {
    readOnly,
    needsCheck:
      readOnly || inspection.test(prompt) || /修复|\brepair\b/i.test(prompt),
    originsOnly:
      /(?:只|仅)(?:检查|复查|重查)(?:本|当前|这条)对话(?:中)?(?:创建|生成)/.test(
        prompt,
      ),
    limitedTo:
      subject ??
      (/其他(?:地方|部分|内容|元素|对象|区域).*?(?:不要|不|别)动/.test(prompt)
        ? ''
        : undefined),
  };
}

export function repairLimit(
  scene: Scene,
  subject: string | undefined,
  roots?: string[],
) {
  const requested = roots && subtree(scene, roots);
  if (subject === undefined) return requested;
  const parts = subject.split('的');
  const target = parts.pop()!;
  const named = [...scene.nodes.values()].filter(({ element, id }) => {
    if (!element.name || !target.includes(element.name)) return false;
    const ancestors = scene.ancestors.get(id) ?? [];
    return parts.every((part) =>
      ancestors.some((parent) => {
        const name = scene.nodes.get(parent)?.element.name;
        return name && part.includes(name);
      }),
    );
  });
  if (!named.length) return requested ?? new Set<string>();
  const longest = Math.max(...named.map((n) => n.element.name!.length));
  const matches = named.filter(
    (n) =>
      n.element.name!.length === longest && (!requested || requested.has(n.id)),
  );
  if (matches.length !== 1) return new Set<string>();
  return subtree(scene, [matches[0].id]);
}
