# M6 桌面验收材料

[工单 #160](https://github.com/huangzj1996/design-platform/issues/160) 及其子工单使用的合成测试稿。测试附件和产品对话分开保存。原生 JSON 已移除本机路径，下载后可用编辑器打开。不要把工具参数或检查结果当原生稿打开。

- [实际窗口用例](desktop.txt) 汇总通过的路径与复测记录。[CLI 请求](cli-requests.json) 收录开发、禁用指南对照、Forge 成品三组各三轮的正文和工具核对结果。[图片传输对照](cli-transport.txt) 记录模型端收到的内容类型。
- inspect 文件记录 M5 样稿和品牌标志。162 文件同时给出区域 PNG、取景、资源状态和采样像素。
- 164 至 172 的编号对应工单。171 的 scene 文件出自本机 MCP，review 文件列出待查对象、布局、截图和采样。manual、wrapped、fixed、undo、redo、reopen 分别为手改、加列、修复、撤销、重做和重开。
- [状态模型与撤权测试](invariants.txt) 保留负例，含修复前后的异步许可回放。表中的违例来自故意破坏规则的独立变体。
- live1 是首次真实模型试验，CLI 仅转交元数据。这批样本用于追溯故障，不能据此声称模型目视通过。每组 request 为需求与模型设置，tools 为面板工具记录，txt 为对话文本。before、after、reopen 均有窗口和原生稿。

- live2 的 CRM 和订单对照稿通过，手机在复查期间中断，未能取全工具记录。live3 隐藏窗口时无法从 Playwright 取首张截图，未请求模型。live4 是手机独立重跑。查看 [逐对象差异](measurements.json)，包括前后边界、保留的几何提示和重开一致性。详情见 [验收结论](acceptance.md)。
