const mendel = { id: 'mendel', name: 'Mendel', status: 'running' } as const;
const newton = { id: 'newton', name: 'Newton', status: 'idle' } as const;

export const sampleAgents = [mendel, newton];
export const initialSampleAgent = newton;

export type SampleAgent = (typeof sampleAgents)[number];

type AgentActivity = { id: string; agent: SampleAgent } & (
  | { kind: 'prompt'; text: string }
  | { kind: 'summary'; text: string }
  | {
      kind: 'tool';
      label: string;
      input: string;
      output: string;
    }
);

export const sampleAgentActivity: readonly AgentActivity[] = [
  {
    id: 'crm-prompt',
    kind: 'prompt',
    agent: mendel,
    text: '妙码学院 crm 系统',
  },
  {
    id: 'locate-design',
    kind: 'tool',
    agent: mendel,
    label: 'Bash',
    input: 'ls /Users/heyi/Downloads/miaoma-crm.pen',
    output: '/Users/heyi/Downloads/miaoma-crm.pen',
  },
  {
    id: 'list-design-files',
    kind: 'tool',
    agent: mendel,
    label: 'Bash',
    input: 'ls -1 ~/Downloads/*.pen',
    output: '/Users/heyi/Downloads/miaoma-crm.pen',
  },
  {
    id: 'mendel-summary',
    kind: 'summary',
    agent: mendel,
    text: [
      '正在检查 /Users/heyi/Downloads/miaoma-crm.pen，并整理当前执行摘要：',
      '• 已定位 Agent Smart Screen 的中间说明区域',
      '• 正在核对节点层级、尺寸和文本密度',
      '• 仅补充这段运行状态说明，不新增图形元素',
      '• 保持偏左对齐、舒展行距和黑灰色正文',
    ].join('\n'),
  },
  {
    id: 'check-guidelines',
    kind: 'tool',
    agent: mendel,
    label: 'Checked guidelines',
    input: '读取 Agent Smart Screen 的设计指南',
    output: '说明区采用左对齐正文和 1.48 倍行距。',
  },
  {
    id: 'read-variables',
    kind: 'tool',
    agent: mendel,
    label: 'Read variables',
    input: '读取工具状态和正文的颜色变量',
    output: '状态色 #12B76A，正文色 #202328。',
  },
  {
    id: 'read-objects',
    kind: 'tool',
    agent: mendel,
    label: 'Read objects',
    input: '读取 Agent Smart Screen 的说明区节点',
    output: '找到 Agent 名称行和摘要文本。',
  },
  {
    id: 'set-variables',
    kind: 'tool',
    agent: mendel,
    label: 'Set variables',
    input: '设置摘要文本的字号和行距',
    output: '字号 12.5 px，行距 1.48。',
  },
  {
    id: 'design-summary',
    kind: 'tool',
    agent: mendel,
    label: 'Designed',
    input: '将运行摘要写入说明区',
    output: '运行摘要已更新。',
  },
  {
    id: 'revision-prompt',
    kind: 'prompt',
    agent: newton,
    text: '项激活后，请优化修改',
  },
  {
    id: 'newton-summary',
    kind: 'summary',
    agent: newton,
    text: '已把右侧 Design Goodies 属性栏按图重做，包含顶部动作区、选中对象块、Context、Alignment、Position、Layout、Appearance、Fill、Stroke、Effects、Export 各分组的结构和细节。',
  },
  {
    id: 'design-inspector',
    kind: 'tool',
    agent: newton,
    label: 'Designed',
    input: '按参考图整理 Design Goodies 属性栏',
    output: '顶部动作区、选中对象块和属性分组已更新。',
  },
];

export type AgentToolCall = Extract<AgentActivity, { kind: 'tool' }>;
