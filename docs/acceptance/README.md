# 桌面验收资料

按里程碑查看验收结果和原始文件。截图文件名开头的数字对应工单编号。同名截图可能来自不同轮次，请按里程碑分开取用。

| 里程碑 | 验收内容                      | 原始资料                                                                                                                         |
| ------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| M3     | 内置 Codex 编辑当前设计稿     | [24 张截图](https://github.com/huangzj1996/design-platform/tree/a120a200de57f80c3e4712bdfec43919d50a03c9)                        |
| M4     | 多轮对话、历史和工具详情      | [32 张截图](https://github.com/huangzj1996/design-platform/tree/921c204cdc1ddb298df3d19d4371562b0403a6b5)                        |
| M5     | [页面生成与续改](./m5.md)     | [原生稿、截图、请求摘要和失败样本](./m5-evidence.zip)                                                                            |
| M6     | [视觉检查与修复](./m6.md)     | [截图、原生稿、工具记录和复测结果](https://github.com/huangzj1996/design-platform/tree/a946613bf9118521d0c2ac20140ef03d588fb390) |
| M7     | [协作绘制与统一检查](./m7.md) | [34 张截图](https://github.com/huangzj1996/design-platform/tree/6dcdc6ba7c012bd381eb8c1cdf813151656be8ad)                        |

## 在本地提取资料

M3、M4、M6 和 M7 的原始资料保存在 `master` 的 Git 历史中。完整克隆仓库后，可在根目录用上表链接末尾的提交 ID 导出资料。以下命令将 M6 的全部文件打包到当前目录，并在本次导出时保留原始换行符。

```sh
git -c core.autocrlf=false archive --format=zip --output=m6-evidence.zip a946613bf9118521d0c2ac20140ef03d588fb390
```

需要重新运行用例时，请参阅[桌面测试流程](../desktop-testing.md)。
