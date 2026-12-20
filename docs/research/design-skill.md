# M5 设计指南如何兼顾创作自由与可编辑性

## 两份开源指南如何选风格

**Anthropic frontend-design** 从受众、主要任务和产品特有的内容推导视觉重点。连编号都要有依据，流程步骤可以编号，并列卖点就未必适合。[设计原则](https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design/SKILL.md#L11-L34)

它先拟定配色、字体分工和布局，再对照需求检查哪些选择换个产品也会照搬。比如所有内容都装进相同的圆角卡片，就值得重想分组方式。设计者明确指定的风格优先，创意可集中在一处。[方案复核与取舍](https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design/SKILL.md#L36-L59)

**UI UX Pro Max** 对新页面用 Python 检索整套设计建议，对局部问题只查对应主题。[检索流程](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/527fd5e888f929b0b58473136ae25a95c82d700e/.claude/skills/ui-ux-pro-max/SKILL.md#L37-L57) [产品规则表](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/527fd5e888f929b0b58473136ae25a95c82d700e/src/ui-ux-pro-max/data/ui-reasoning.csv)给出推荐结构、风格优先级和例外条件。[风格表](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/527fd5e888f929b0b58473136ae25a95c82d700e/src/ui-ux-pro-max/data/styles.csv)列出配色、适用与不适用场景及检查项。即使产品规则推荐玻璃质感，生成器识别出高密度需求后，也会从优先列表中滤掉依赖大面积模糊的风格。[筛选逻辑](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/527fd5e888f929b0b58473136ae25a95c82d700e/src/ui-ux-pro-max/scripts/design_system.py#L755-L806)

## M5 已定边界

编辑器每轮引用同一个 [`$design`](../ai-design-prd.md#设计指南)。[内置 Agent 只获本轮设计稿的访问权限](../adr/0004-scope-internal-agent-access-to-one-task.md)，[Shell 禁用，核心指南写入单份 `SKILL.md` 正文](../adr/0008-native-design-skills-without-shell.md)，因此不能依赖 Python 脚本检索外部表格。静态页面通过 [MCP 设计工具](../local-codex.md#设计工具与权限)提交 [DSL v2 原生元素](../design-dsl-v2.md)，网页的 CSS 选择器、悬停和动效不能直接写入元素树。

## 建议与验证示例

建议在正文中给出多种可自由组合的风格。每种写清适用任务、构图、字号层次、色彩用途、间距和不适合使用的场景。空白稿可按内容另创风格，已有稿按[最新元素属性](../adr/0006-editor-managed-conversation-history.md)和[设计者要求](../ai-design-prd.md#生成与续改)决定沿用哪些细节。以下是可试验的方案。

- **CRM 客户管理页**用紧凑表格方便逐行比较。浅底、细分隔线，强调色突出「新增客户」。表头与各行用水平画框，按列统一宽度。手改标题再追加「负责人」列，检查各行对齐且标题不变。
- **移动端商品详情页**让商品名称、价格和已选规格形成连续的阅读顺序。用字重突出价格，在规格组和购买操作之间留出比组内更大的间距。把规格名改长，检查文字换行后操作区能否自然下移。
- **排班 SaaS 官网**用非对称版式。左侧大标题「让跨时区团队找到共同空档」，右侧三行时间带用同一强调色标出重合时段。检查三行高亮起止位置对齐，城市名和时段能分别编辑。

### 客户列表加列的布局实验

用手写的设计稿分别模拟加列前后，调用仓库的[布局引擎](../../packages/design-schema/src/layout-v2.ts#L394)计算几何位置。表头和数据行采用相同的水平自动布局，左右各留 16 px，列间距 16 px。「跟进阶段」宽 100 px，「下次跟进」宽 112 px。两列之间新增 90 px 的「负责人」列，客户名使用 [`fixed-width` 换行](../design-dsl-v2.md#text)，宽度取 `fill_container`，行高随内容变化。

| 表格宽度 | 长客户名所在行的高度变化          | 「下次跟进」列左边缘        |
| -------- | --------------------------------- | --------------------------- |
| 640 px   | 从 45 px 增至 66 px，文字换成两行 | 表头和数据行均保持在 512 px |
| 900 px   | 保持 45 px，文字仍为一行          | 表头和数据行均保持在 772 px |

这个实验验证了布局规则可行。仍需让真实 Codex 在相同需求下分别加载和跳过指南，比较生成的页面和续改结果。
