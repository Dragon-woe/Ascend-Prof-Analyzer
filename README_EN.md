# PROF·X · Ascend Profile Analyzer

[中文](README.md) · [Offline HTML](dist/prof-analyzer.html) · [Changelog](CHANGELOG.md)

Inspect Ascend NPU traces, operator counters, communication delays and Python call sites in a local browser. The interface is in Chinese. The HTML includes SQLite and runs offline.

## Quick start

1. Open [the standalone build](dist/prof-analyzer.html) on GitHub and choose **Download raw file**. Open it in a recent desktop version of Edge or Chrome.
2. Choose **载入示例** to explore synthetic data. Drop a profiler directory, ZIP, TAR, TGZ or TAR.GZ onto the import screen to replace it.
3. **总览** shows wall time, model phases and hotspots. **PMU / 源码** lets you sort by duration or P95, search for variants and follow calls to Python source. **通信** shows communication tails. **时间轴** supports zoom, pan and source tooltips.
4. **导出报告** saves a Markdown report. Individual tables provide CSV downloads.

![Synthetic counter and source data](docs/demo.png)

## Coverage

Use `kernel_details.csv` for the activity timeline. Include `ascend_pytorch_profiler_*.db` with the appropriate counters and call chains for PMU and source analysis. The importer uses connection IDs when tracing calls. A tracer hash alone supplies a frame inventory. Add `communication.json` for latency distributions and `step_trace_time.csv` to compare profiler totals.

The application blocks outbound connections. Exported reports can include sensitive paths and profile data. Review them before sharing. The importer skips regular entries over 300 MiB and profiler databases at or above 2 GiB. It retains up to 1.6 million rows per operator detail file.

An uncovered interval may include waiting or tracing overhead. Host correlations, inferred periods and savings estimates need controlled validation.

## Development

Run `node build.mjs` followed by `node --test tests/profile.test.mjs` using Node.js 22 or later. Commit the regenerated HTML alongside source edits. For private repositories, the version-tag workflow tests the build and attaches the HTML to a release. Pages is not configured.

This project is maintained privately. See [sql.js notices](vendor/sql.js.LICENSE) for third-party terms.
