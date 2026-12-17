# PROF·X · 昇腾性能分析器

[English](README_EN.md) · [离线 HTML](dist/prof-analyzer.html) · [统计口径](docs/metrics.md) · [更新记录](CHANGELOG.md)

在浏览器里分析 Ascend NPU 的性能采集。先看计算、通信与空档怎样分布，再从热点算子定位到调用代码。SQLite 引擎已内嵌，无需配置服务或安装 Python。

## 开始使用

1. 在仓库中打开 [prof-analyzer.html](dist/prof-analyzer.html)，选择 **Download raw file**。用近期的桌面版 Edge 或 Chrome 打开下载的文件。
2. 点「载入示例」查看模拟数据，或拖入自己的采集目录、文件、ZIP、TAR、TAR.GZ、TGZ。重新导入会替换当前分析，A/B 快照单独保存于本次页面会话。
3. 在「总览」找耗时集中的阶段，点「最慢一次」查看时间轴。进入「PMU / 源码」，按总耗时或 P95 排序，选择指标并搜索算子。用「源码」查看该变体在不同调用点的分布。
4. 「通信」页可查等待时间与长尾。「导出报告」生成 Markdown，表格支持导出 CSV。

![合成示例的指标和源码映射](docs/demo.png)

## 输入与能力

| 输入 | 能看到什么 |
| --- | --- |
| `kernel_details.csv`、`op_summary*.csv` | 计算、通信、算子形状、类型统计和时间轴 |
| `ascend_pytorch_profiler_*.db` | PMU 计数器、连接 ID 关联的直接调用帧和业务帧。可用功能取决于库表和采集选项 |
| `communication.json`、`step_trace_time.csv` | 通信分位数、原生计时对照 |
| `torch.python_tracer_hash` | Python 函数清单，单独导入无法建立逐任务映射 |

![合成示例时间轴](docs/timeline.png)

## 数据与边界

- 文件在本机解析。页面禁止对外发起网络连接。源码路径、模型形状和性能数据可能出现在导出文件中，分享前请检查。
- 普通单文件或归档条目超过 300 MiB 时跳过。目标数据库的单文件上限为 2 GiB 减 1 字节。设备内存也会限制可处理规模。每份明细最多保留 160 万行。
- 记录空档可能包含等待和采集开销。重复段、源码标签和优化收益属于推断，建议用相同输入进行对照复测。

## 构建与测试

使用 Node.js 22 或更新版本，在仓库根目录运行以下命令。构建无需下载依赖。

```sh
node build.mjs
node --test tests/profile.test.mjs
```

源码位于 `src/`，合成数据在 `src/demo.js`。修改后请重新生成并提交 `dist/prof-analyzer.html`。CI 会核对构建一致性。私有仓库推送版本标签后，工作流会在测试通过后发布单文件附件。

此版本按私有项目维护。第三方组件 sql.js 1.13.0 的许可声明见 [vendor/sql.js.LICENSE](vendor/sql.js.LICENSE)。
