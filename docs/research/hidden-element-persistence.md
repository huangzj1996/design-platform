# 图形编辑器如何保存和恢复隐藏元素

## Pencil（pen.dev）的 `.pen` 文件

Pencil 的 `.pen` 是用于继续编辑的 JSON 设计稿。官方 2.26 格式把图层放在页面及其容器的 `children` 中，并给普通节点定义了可选的 `enabled` 属性，可接受布尔值或变量引用。`opacity` 是独立字段。官方图层面板文档说明可以用眼睛图标切换显隐，格式文档也明确隐藏子元素不计入父级 `fit_content` 尺寸。将普通图层保留在原来的 `children`、用 `enabled: false` 保存隐藏状态，就能解释重新打开后图层仍在、画布上仍隐藏的行为。[`.pen` 格式](https://docs.pen.dev/for-developers/the-pen-format#typescript-schema) · [图层面板](https://docs.pen.dev/core-concepts/pencil-interface#layers-panel)

检查了本机安装的 Pencil 1.2.27 随附的 `out/data/pencil-halo.pen`（文件格式 2.6）。同一份官方样例验证了两种表示。[Pencil 1.2.27 发行版](https://github.com/highagency/pen-desktop-releases/releases/tag/v1.2.27)

- 文字图层 `56DCt` 仍在 `children` 里。它同时保存了 `enabled: false`、`content` 和字体样式。
- 组件实例 `uz5ww` 没有 `children`，它用 `ref: "pye1M"` 引用组件源，并保存 `descendants["3BA28"] = { enabled: false }`。完整画框 `3BA28` 在组件源里。打开设计稿时，实例继承这个画框，再应用显隐覆盖。[组件实例的文件表示](https://docs.pen.dev/for-developers/the-pen-format#nesting)

以上检查使用了 Pencil 随附的真实 `.pen` 数据和官方格式文档。用户观察所用的 `.pen` 尚未取得，也未在对应版本和保存入口重放该操作。

本仓库的 `.pen` 2.25 测试样例中，文字节点 `caption` 同时含有完整的文字、样式和 `enabled: false`。导入时先将该字段转换成中间模型的 `visible: false`，再根据本仓库的 v2 格式转为 `opacity: 0`。样例用于验证我们的导入逻辑，实际 Pencil 版本在点击眼睛并保存时写出的差异需要对照 Pencil 生成的文件。[测试样例](../../packages/editor-core/test/fixtures/pencil-2.25-five-elements.pen#L87) · [Pencil 导入转换](../../packages/editor-core/src/pencil/convert.ts#L655) · [导入升级](../../apps/desktop/src/electron-main/upgrade-imported-document.ts#L62)

### 从 `.pen` 中查找图层

| 查找结果或操作                                       | 图层数据在哪里                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 普通图层在 `children` 中，带有 `enabled: false`      | 节点的内容和显隐状态都在同一个文件中。如果节点上没有这个字段，也要向上检查画框是否隐藏，以及 `enabled` 是否绑定了变量。名称字段 `name` 可省略，查找时优先用图层 `id`。[`.pen` 格式](https://docs.pen.dev/for-developers/the-pen-format#typescript-schema)                                                                                                                                                          |
| 图层在组件实例中                                     | `type: "ref"` 通过 `ref` 引用组件源，子图层可以由组件源提供。实例自己的显隐覆盖可以表示为 `descendants[子图层 ID 或路径].enabled`。组件源可能在同一个文件中，也可能在 `imports` 指向的 `.lib.pen` 中，实例下面无需重复保存整棵子树。[组件实例的文件表示](https://docs.pen.dev/for-developers/the-pen-format#nesting) · [设计库](https://docs.pen.dev/design-systems/design-libraries#import-a-library-into-a-file) |
| 使用属性面板的 Export，或者从分享链接下载            | Export 图层生成 PNG、JPEG、WEBP、PDF 或 SVG。`Save` 与 `Save As` 写入原生 `.pen`。分享链接的 Download file 下载的是快照 ZIP，其中可包含 `.pen` 及其依赖。[导入导出](https://docs.pen.dev/core-concepts/import-and-export#export) · [`.pen` 文件保存](https://docs.pen.dev/core-concepts/pen-files#working-with-pen-files) · [下载共享设计](https://docs.pen.dev/core-concepts/sharing#download-a-shared-design)    |
| 文件没有节点或引用，只在原来的 Pencil 环境里仍能看到 | 桌面端打开已经打开的文档会回到原标签页，未保存的改动也可能从恢复备份读入。VS Code 和 Cursor 各自管理编辑器备份。这个现象需要用新路径独立重开，才能判断图层是否来自磁盘上的 `.pen`。[文档标签页与恢复备份](https://docs.pen.dev/core-concepts/pen-files#home-and-document-tabs)                                                                                                                                     |

解包检查了官方设计库教程的样例。`consumer.pen`（2.17）的 `imports.v` 指向 `starter.lib.pen`，Light 卡片 `HGA71` 通过 `ref: "v:C9A2z"` 引用库里的组件，卡片的 `descendants["v:jnbOp"]` 只写了 `content`，完整节点在库文件中。这个样例直接确认了组件实例的数据可以跨文件恢复，显隐字段的保存可以用下方的普通图层实验验证。[官方教程](https://docs.pen.dev/design-systems/build-a-design-system) · [样例 ZIP](https://docs.pen.dev/examples/design-system.zip)

官方嵌入示例把 `.pen` JSON 原样交给编辑器，保存时将编辑器发来的 JSON 写回文件，PNG 缩略图单独写入。这个例子公开了嵌入式编辑器的存储边界。High Agency 的公开仓库中能查到这个示例、脚本样例和发行包记录，尚未找到桌面编辑器本身的保存或图层面板源码。[官方嵌入示例](https://github.com/highagency/pen-embed-demo#in-this-demo) · [公开仓库](https://github.com/highagency)

### 核对具体文件

1. 新建一份无组件、设计库和脚本的文档。在普通画框中放一段有独特名称和内容的文字，记下它的图层 `id`。确认文字可见后，用 `Save As` 保存为 `before.pen`。
2. 点击文字图层的眼睛，再用 `Save As` 保存为 `after.pen`。若界面提供的入口是 `Save`，可以先用 `Save As` 确定新路径，再点击眼睛并保存。比较两份文件，按图层 `id` 和文字内容搜索全部层级。`enabled: false` 需要出现在节点层级，填充和效果也各有同名属性。
3. 彻底关闭文档，把 `after.pen` 单独复制到新目录并换一个文件名，用新的文件路径打开。确认图层是否仍在、是否仍隐藏，以及点亮眼睛后能否恢复原文字。若图层消失，对照组件引用、原标签页、恢复备份和实际导出入口；若仍在，对照磁盘上完整的节点、祖先或引用数据。

## 通用保存方式

隐藏元素可以随设计稿保存，也可以存放在配套文件或后端。重新打开时，编辑器读取完整的元素树和保存时的显隐状态，所以画布仍只显示可见元素，图层树里仍有隐藏图层。点击图层的眼睛图标，编辑器重新渲染已经保存的元素。如果手头只有过滤后的页面 JSON 或合成图片，且没有其他地方保存完整数据，就无法从这份产物恢复隐藏元素的内容、层级和顺序。两个仅在隐藏元素上有差异的设计稿，可以导出完全相同的可见结果。[Figma 图层显隐](https://help.figma.com/hc/en-us/articles/360041112614-Toggle-visibility-to-hide-layers) · [W3C PNG 规范](https://www.w3.org/TR/png/)

## 编辑器与文件格式的做法

| 实例         | 如何保留编辑数据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Figma Design | Figma 保留隐藏图层的信息，图层面板仍能找到并编辑它。公开的文件 API 用节点树表示设计稿，节点有 `id` 和默认值为 `true` 的 `visible`。Figma 提供可重新导入的 `.fig` 本地副本，也提供 PNG、JPG、SVG、PDF 等静态导出。`.fig` 的文件编码属于 Figma 的专有格式。[隐藏图层的数据](https://help.figma.com/hc/en-us/articles/360040528173-Reduce-memory-usage-in-files) · [图层显隐操作](https://help.figma.com/hc/en-us/articles/360041112614-Toggle-visibility-to-hide-layers) · [文件节点](https://developers.figma.com/docs/rest-api/files/#global-properties) · [本地副本](https://help.figma.com/hc/en-us/articles/8403626871063-Save-a-local-copy-of-files) · [静态导出](https://help.figma.com/hc/en-us/articles/360040028114-Export-static-designs-from-Figma) |
| SVG          | `<g display="none">` 及其子元素仍留在 SVG 文档树，普通图形因此不进入渲染树。载入文件后去掉这个属性，原有图形就可以再次参与渲染，前提是其他样式或祖先没有继续隐藏它。[W3C SVG 2 渲染模型](https://www.w3.org/TR/SVG2/render.html)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| OpenRaster   | 一个 `.ora` 文件同时放入图层清单 `stack.xml`、各图层文件和供查看器使用的 `mergedimage.png`。图层清单把素材路径 `src`、显隐 `visibility` 和透明度 `opacity` 分开保存。查看器能直接读取合成图，支持完整编辑的程序能读取图层清单和对应文件。[文件布局规范](https://www.openraster.org/baseline/file-layout-spec.html) · [图层堆栈规范](https://www.openraster.org/baseline/layer-stack-spec.html)                                                                                                                                                                                                                                                                                                                                                                |

## 保存和打开的流程

1. 隐藏时只修改元素自身的显隐状态，保留元素 `id`、内容、样式、父级和同级顺序。隐藏一个画框时，保留子元素各自的显隐状态。比如隐藏前画框里有一个可见标题和一条隐藏备注，重新显示画框后只显示标题。[Figma 节点显隐](https://developers.figma.com/docs/plugins/api/properties/nodes-visible/)
2. 图层树读取完整元素树。画布、命中检测和页面描述文件读取按有效显隐状态筛出的元素树。元素自身和所有祖先都可见时才纳入这棵树。按本仓库的约定，隐藏元素会让出自动布局空间，因此应在计算布局前筛选。Figma 的自动布局也是隐藏后重新排布，透明度为 0% 时保留原位置。[仓库领域术语](../../GLOSSARY.md#领域术语) · [v2 布局入口](../../packages/design-schema/src/layout-v2.ts#L195) · [Figma 自动布局](https://help.figma.com/hc/en-us/articles/31289464393751-Use-the-horizontal-and-vertical-flows-in-auto-layout)
3. 保存完整元素树及其显隐状态。再次打开时先还原完整的树和开关，再计算布局并绘制可见部分。隐藏图层仍从图层树操作，点击眼睛会更新显隐并重新布局。如果同时保存预览或页面描述文件，用同一次编辑提交生成两份数据。仅改动隐藏内容时，可见输出可能完全一样，完整设计稿仍需保存。[Figma 图层显隐操作](https://help.figma.com/hc/en-us/articles/360041112614-Toggle-visibility-to-hide-layers) · [OpenRaster 文件布局规范](https://www.openraster.org/baseline/file-layout-spec.html)

## 本仓库的保存边界

术语表约定保存的设计稿 JSON 省略隐藏元素，交给下游时称为页面描述文件。现有 v2 校验采用严格白名单，元素接受 `opacity`，根对象接受 `version`、`children`、`filePath` 和 `variables`。加入元素级的 `visible`，或加入根级的 `hiddenIds`、编辑数据等字段，都需要调整格式。Pencil 导入升级到 v2 时，会把中间模型里的 `visible: false` 转成 `opacity: 0`，覆盖原有透明度值。[仓库领域术语](../../GLOSSARY.md#领域术语) · [DSL v2 文档](../design-dsl-v2.md#文档与校验) · [元素校验](../../packages/design-schema/src/validation.ts#L286) · [文档校验](../../packages/design-schema/src/validation.ts#L384) · [导入流程](../../apps/desktop/src/electron-main/read-design-file.ts#L46) · [导入升级](../../apps/desktop/src/electron-main/upgrade-imported-document.ts#L62)

本地用 v2 布局函数验证了透明度和过滤对布局的影响。一个无内边距的纵向画框有三个高 10 像素的子元素，间距 4 像素。将第二项设为 `opacity: 0` 时，第三项的 `y` 是 28。过滤掉第二项之后，第三项的 `y` 是 14。[v2 布局入口](../../packages/design-schema/src/layout-v2.ts#L195)

当前自动保存将内存里的设计稿交给主进程，主进程对同一份快照计算指纹、序列化并通过临时文件替换目标。重新打开原生设计稿时直接解析该 JSON。会话恢复记录路径等信息，隐藏元素的数据仍需由打开流程读取。因此，如果直接在现有保存前滤掉隐藏元素，打开时就没有数据可恢复。[自动保存](../../apps/desktop/src/electron-render/use-autosave.ts#L73) · [主进程写入](../../apps/desktop/src/electron-main/save-design-file.ts#L204) · [原生文件读取](../../apps/desktop/src/electron-main/read-design-file.ts#L67) · [会话契约](../../apps/desktop/src/electron-preload/contract.ts#L131)

| 对文件的要求                                                   | 可采用的保存方式                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 页面描述文件保持现有 v2 格式，保存和导出可以用不同文件         | 编辑器保存可编辑设计稿，里面有完整元素树和显隐状态。需要交给下游时，从同一个设计稿导出仅含可见元素的 v2 页面 JSON。现有图层树可以继续遍历完整层级，画布和导出共用布局前的筛选结果。[图层树](../../apps/desktop/src/electron-render/LayerTree.tsx#L94) · [v2 布局入口](../../packages/design-schema/src/layout-v2.ts#L195)                                            |
| 现有页面 JSON 必须省略隐藏数据，同时还要从这个文件入口恢复编辑 | 编辑器打开页面 JSON 时，从配套文件或后端按文档标识和修订读取完整设计稿。若配套数据仅保存被省掉的子树，还要记录父级、同级位置、显隐状态和所需资源。保存和打开时校验修订匹配。配套数据缺失时，只能打开页面 JSON 所包含的元素。                                                                                                                                         |
| 拷贝一个文件即可恢复编辑，文件内还要有可见结果                 | 定义编辑文件容器，在里面同时存放完整设计稿与可见的页面 JSON 或缩略图，或者定义明确的 JSON 包装层。编辑器从完整数据恢复，下游取可见数据。这个文件仍包含隐藏内容，且带包装层的 JSON 需要相应的解析入口。[OpenRaster 文件布局规范](https://www.openraster.org/baseline/file-layout-spec.html) · [当前 v2 文档校验](../../packages/design-schema/src/validation.ts#L384) |

如果允许把保存和导出设为两个入口，第一种方式最直接，完整元素树只有一份需要编辑，现有页面描述格式也可以继续供下游读取。如果保留现有同一路径和严格 v2 格式是硬约束，则需要第二种方式。单独复制一份符合现有约束、且已省略隐藏数据的页面 JSON，只能带走可见元素。
