import {
  DESIGN_DOCUMENT_VERSION,
  describeDesignElement,
  describeDesignDocument,
  type DesignElement,
  type ElementType,
} from '@design-ai/design-schema';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  describeDesignOperation,
  type DesignOperation,
} from '@design-ai/design-tools';
import { z } from 'zod';

const elementTypes = [
  'frame',
  'rectangle',
  'ellipse',
  'polygon',
  'icon',
  'text',
] as const;
const operations = [
  'insert',
  'update',
  'copy',
  'replace',
  'move',
  'delete',
] as const;
const version = DESIGN_DOCUMENT_VERSION;

const inputSchema = z.strictObject({
  elementTypes: z.array(z.enum(elementTypes)).min(1).optional(),
  operations: z.array(z.enum(operations)).min(1).optional(),
  full: z.boolean().optional(),
  includeExamples: z.boolean().optional(),
  cursor: z
    .string()
    .regex(/^[1-9][0-9]?$/)
    .optional()
    .describe('原查询参数保持不变，传入上页的 nextCursor'),
});

const examples = {
  frame: { type: 'frame', id: 'card', width: 320, height: 180 },
  rectangle: { type: 'rectangle', id: 'box', width: 80, height: 40 },
  ellipse: { type: 'ellipse', id: 'dot', width: 16, height: 16 },
  polygon: { type: 'polygon', id: 'triangle', width: 40, height: 40 },
  icon: {
    type: 'icon',
    id: 'star',
    width: 24,
    height: 24,
    library: 'lucide',
    icon: 'star',
  },
  text: { type: 'text', id: 'title', textStyle: { content: '登录' } },
} satisfies Record<ElementType, DesignElement>;

const defaults = {
  frame: { layout: 'horizontal', children: [] },
  rectangle: {},
  ellipse: { startAngle: 0, endAngle: 360, innerRadius: 0 },
  polygon: { sides: 3 },
  icon: {},
  text: {
    textStyle: {
      textGrowth: 'auto',
      letterSpacing: 0,
      textAlign: 'left',
      verticalAlign: 'top',
    },
  },
};

const commonRules = {
  variables:
    '接受变量的字段可写 $name，名称由小写字母或数字组成的非空段以单连字符连接。引用必须存在，类型和值须满足字段约束。用 \\$name 表示字面量。变量表只读。',
  layout:
    'fit_content 取内容尺寸，fill_container 取父内容区的可分配空间。参与布局的轴必须有尺寸依据，不能同轴循环依赖。隐藏子树退出布局。',
  appearance:
    '渐变色标按 offset 非递减排列，网格渐变各行等长。填充层从底到顶绘制，默认 opacity 为 1，图片模式为 cover。',
};

function describeElement(type: ElementType, includeExamples: boolean) {
  return {
    schema: describeDesignElement(type),
    rules: {
      ...commonRules,
      id: '设计稿中每个元素必须有全稿唯一、非空的 id。',
      defaults: {
        enabled: true,
        opacity: 1,
        x: 0,
        y: 0,
        rotation: 0,
        flipHorizontal: false,
        flipVertical: false,
        gap: 0,
        padding: 0,
        clip: false,
        justifyContent: 'start',
        alignItems: 'start',
        cornerRadius: 0,
        ...defaults[type],
      },
      ...(type === 'text' && {
        textGrowth:
          '尺寸在 textStyle 中声明。auto 按内容定宽高，fixed-width 要求 width，fixed-width-height 要求 width 和 height。',
      }),
      ...(type === 'frame' && {
        children:
          '仅画框可包含有序子元素。none 自由定位，自动布局按子元素顺序排列，stretch 拉伸省略交叉轴尺寸的子元素。',
      }),
    },
    ...(includeExamples && { examples: [examples[type]] }),
  };
}

const insert = {
  type: 'insert',
  ref: 'card',
  parentId: null,
  element: { type: 'frame', name: '登录卡片', width: 320, height: 180 },
} satisfies DesignOperation;
const operationExamples = {
  insert: [insert],
  update: [
    insert,
    { type: 'update', id: '@card', properties: { cornerRadius: 8 } },
  ],
  copy: [insert, { type: 'copy', id: '@card', parentId: null }],
  replace: [
    insert,
    {
      type: 'replace',
      id: '@card',
      element: { type: 'text', textStyle: { content: '登录' } },
    },
  ],
  move: [
    insert,
    {
      type: 'insert',
      parentId: null,
      ref: 'title',
      element: { type: 'text', textStyle: { content: '登录' } },
    },
    { type: 'move', id: '@title', parentId: '@card' },
  ],
  delete: [insert, { type: 'delete', id: '@card' }],
} satisfies Record<DesignOperation['type'], DesignOperation[]>;

const operationRules = {
  insert: '插入显式声明的子树，编辑器为所有节点分配新 ID。',
  update:
    'properties 或 unset 至少改一项。unset 仅可清除可选字段，不能同时写入和清除同一字段。',
  copy: '深复制并重新分配全部 ID，overrides 只修改新根。',
  replace: '保留目标根 ID、父级和顺序，移除旧后代，为新后代分配新 ID。',
  move: '保留 ID，不可移入自身或后代。index 按移除源后的目标列表计算。',
  delete: '删除目标与全部后代。',
};

function describeOperation(
  type: DesignOperation['type'],
  includeExamples: boolean,
) {
  return {
    schema: describeDesignOperation(type),
    rules: {
      ...commonRules,
      operation: operationRules[type],
      id: 'insert 与 replace 的 element 及后代均省略 id。ref 在批内唯一，后续 id 或 parentId 可用 @ref，真实 ID 以 @ 开头时加一个 @ 转义。跨批使用 references 中的真实 ID。',
      destination:
        'parentId 为画框 ID，null 表示顶层且要求整稿权限。index 从 0 开始，省略时追加。',
      patch:
        'properties 和 overrides 仅可写目标类型支持的属性。对象逐字段合并，数组整体替换，不得修改 id、type 或 children。',
    },
    ...(includeExamples && {
      examples: [{ operations: operationExamples[type] }],
    }),
  };
}

function describeDocument(includeExamples: boolean) {
  return {
    schema: describeDesignDocument(),
    rules: {
      ...commonRules,
      defaults: { variables: {} },
      document:
        'children 记录完整元素树，所有 id 全稿唯一。filePath 必须是绝对路径，layoutFallbacks 按画框 ID 保存暂时沿用的尺寸。编辑操作只修改元素。',
    },
    ...(includeExamples && { examples: [{ version, children: [] }] }),
  };
}

function response(data: Record<string, unknown>) {
  return {
    structuredContent: data,
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  };
}

function querySchema(args: z.infer<typeof inputSchema>) {
  const { includeExamples = true } = args;
  const entries = [
    ...(args.full ? [{ kind: 'document' } as const] : []),
    ...Array.from(
      new Set(args.full ? elementTypes : args.elementTypes),
      (type) => ({ kind: 'elements', type }) as const,
    ),
    ...Array.from(
      new Set(args.full ? operations : args.operations),
      (type) => ({ kind: 'operations', type }) as const,
    ),
  ];
  if (!entries.length && !args.cursor)
    return response({ version, elementTypes, operations });
  const start = Number(args.cursor ?? 0);
  if (start >= entries.length) throw new Error('无效的规范查询游标');
  const page: {
    document?: ReturnType<typeof describeDocument>;
    elements?: Record<string, ReturnType<typeof describeElement>>;
    operations?: Record<string, ReturnType<typeof describeOperation>>;
  } = {};
  // Keep each stand-alone schema intact. Count both copies sent by MCP.
  let result: ReturnType<typeof response> | undefined;
  for (let index = start; index < entries.length; index++) {
    const entry = entries[index];
    if (entry.kind === 'document')
      page.document = describeDocument(includeExamples);
    else if (entry.kind === 'elements')
      page.elements = {
        ...page.elements,
        [entry.type]: describeElement(entry.type, includeExamples),
      };
    else
      page.operations = {
        ...page.operations,
        [entry.type]: describeOperation(entry.type, includeExamples),
      };
    const truncated = index + 1 < entries.length;
    const candidate = response({
      version,
      ...page,
      truncated,
      nextCursor: truncated ? String(index + 1) : null,
    });
    if (Buffer.byteLength(JSON.stringify(candidate)) > 256 * 1024) {
      if (!result) throw new Error('单项规范超过 256 KB');
      return result;
    }
    result = candidate;
  }
  return result!;
}

export function registerSchemaTool(server: McpServer) {
  server.registerTool(
    'get_schema',
    {
      description:
        '无参返回 DSL 概览。按元素类型、操作或 full 查询 JSON Schema、规则与示例。若 truncated 为真，保留原参数并用 nextCursor 作为 cursor 继续读取。操作 schema 对应单项，示例为可从空白稿执行的批次。',
      inputSchema,
    },
    querySchema,
  );
}
