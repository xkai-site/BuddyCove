# Harness Explorer

BuddyCove 的只读 Harness 研究浏览器。**先沿机制读，再到执行节点查数据。**

- **Abstract Pipeline** 从上到下读：Context Assembly → Model Invocation & Response Processing → 可选的 Tool Execution → Loop Control。Session Lifecycle 是贯穿循环的第五个入口，不是每轮的最后一步。
- **Concrete Pipeline** 在右侧纵向展开 Pi 1.7.0 的实现。Core 节点与窄幅 Hook / Event 行可分别进入详情；Session 入口可查启动、替换、fork、tree、压缩、名称修改与清理。Extension Events 和 AgentSession SDK Events 是独立目录，有同名但不同契约的入口。
- **统计和证据** 展开精确值、分母、采样范围、来源、计算方式与限制；缺失显示 `Unobserved`。旧图表和研究问题的案例反查保留。完整校验见 [Anton 验收与观测矩阵](../benchmark/observations/pi-observability.md)。

可分享的入口（在 Explorer 服务地址之后加 Hash）：

| 想研究什么 | 直接入口 |
|---|---|
| 归档历史与本次真实 Context 的区别 | `/#pipeline/context/projection` → `/#pipeline/context/transform` |
| Coding Agent、Agent Core、AI 如何交接 | `/#pipeline/model/invocation`，展开 **Package Relationship** |
| Code Mode 的两份 Nested Calls 列表、错误、计时、体积与用量 | `/#pipeline/tools/codemode`，或 `/#issue/codemode` |
| end 事件与 ToolResult 写入如何对照 | `/#pipeline/tools/results/tools-event-order`，或 `/#issue/batch` |
| Turn、Core Run、宿主活动、Session 各在哪结束 | `/#pipeline/control/turn` → `/#pipeline/control/run` → `/#pipeline/control/settle`；持久化见 `/#pipeline/control/session` |
| 工具预检 Hook、权限与扩展事件 | `/#pipeline/tools/execute/hook/before-tool` → `/#events/extension/tool_call` |
| 对比两个 `turn_end` 的契约 | `/#events/extension/turn_end`、`/#events/sdk/turn_end` |
| 压缩前后统计与历史缺口 | `/#pipeline/control/session/operation/compact` |
| 研究问题索引与观测口径 | `/#issues`、`/#sources` |

节点地址格式为 `/#pipeline/<part>/<node>`，可再加 `/<chart>` 选定图表。第五轮的 `api`、`response` 和原图表地址仍可打开：例如 `/#pipeline/api/api-coverage` 定位到传输节点，`/#pipeline/context/context-compaction` 定位到恢复节点的压缩图。

## 访问 anton

如果服务已在 anton 运行，只需在**本地机器**保持下面的 SSH 隧道开启：

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8765:127.0.0.1:8765 anton
```

本地浏览器打开 **http://127.0.0.1:8765/**。`anton` 是 SSH 主机名或配置别名，可按实际情况替换为 `用户名@主机`。本地端口若已占用，只改第一个 `8765`，浏览器使用改后的端口。关闭隧道按 Ctrl+C。

## 启动 / 停止

在 **anton 的 BuddyCove 仓库根目录**执行。只需 Python 3 标准库和现代浏览器，无 npm 安装、前端构建、数据库或外部 CDN。

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory web/public
```

前台服务用 Ctrl+C 停止。如果已通过同一命令运行临时用户服务 `buddycove-explorer.service`，无需重复启动：

```sh
systemctl --user status buddycove-explorer
systemctl --user stop buddycove-explorer
```

如需再次后台启动（仍在仓库根）：

```sh
systemd-run --user --unit=buddycove-explorer --working-directory="$PWD" \
  "$(command -v python3)" -m http.server 8765 --bind 127.0.0.1 --directory web/public
```

**只服务 `web/public/`**，不要从仓库根、`benchmark/` 或 `data/` 起文件服务器，不要改绑公网地址。服务不含身份认证，回环监听不是本机多用户隔离。页面不自动请求外网（源码链接需主动打开），不读取原始归档，也不应在公开目录放入任何原始数据或指向它的符号链接。

## 数据如何刷新

- [`../benchmark/analysis/README.md`](../benchmark/analysis/README.md) 说明统计程序、输入和复跑方式。Explorer 读取其中的 `harness-stats.json`、`census.json`、`event-join.json` 和 `tool-stats.json`，不重新解析历史 Session。
- `export_data.py` 生成 `public/research.json`。`charts[chartId]` 保留旧图表；`observability.py` 生成 `observability.metrics`（单位、分母、范围、证据、计算方式、限制等）与 `observability.entities`（阶段、Core、Hook、Event、操作 ID → 相关度量）。语料版本使用 UTC 条目范围和 SHA-256。`pi_events.py` 提供固定到 Pi 1.7.0 的分层目录和采集缺口。网页只显示聚合及已审核的案例，不公开原始参数、正文、请求信息或历史路径。
- `public/pipeline.js` 将图表 ID 与实现节点关联，机制来自 [Harness Pipeline](../benchmark/analysis/harness-pipeline.md) 和 [Hooks & Events Mapping](../benchmark/analysis/pi-harness-hooks-events.md)；`public/content.js` 保存审核过的[研究问题](../benchmark/issues/README.md)及案例坐标。更换语料或机制版本时，需复核这些坐标和机制描述。
- Code Mode 不再有独立的未使用数据块。五个统计视角分别取自 `harness-stats.json → tool_execution.codemode`、`by_recorded_tool_name.codemode` 与 `event-join.json → tool_event_fields`。按月的顶层调用占比和 Session 占比用不同分母；父结果和子描述符的错误、计时也不混算。详见[统计审核与反例](../benchmark/observations/codemode-audit.md)。

统计产物更新后，在仓库根运行，随后刷新页面，不必重启服务：

```sh
python3 web/export_data.py
python3 -B web/test_export.py
# 可选：同时与官方 v1.7.0 的本地源码定义逐名比对
PI_SOURCE=/path/to/pi-v1.7.0 python3 -B web/test_export.py
```

### 浏览器验收

`web/test_browser.cjs` 是可选的 Playwright 验收脚本。使用 Node.js 22+、可被 Node 找到的 `playwright-core` 和已安装的 Chromium；不属于 Explorer 的运行依赖。启动本地静态服务后运行：

```sh
node web/test_browser.cjs
```

可用 `EXPLORER_URL` 改服务地址（含末尾斜杠），用 `EXPLORER_SCREENSHOTS` 指定截图目录。脚本验证流程、图表精确值、问题反查、旧链接，以及两层事件目录、插入行、生命周期、缺失统计、键盘交互和移动端；不请求 GitHub 或打开原始归档。

## 阅读边界

- **Session 记录**的响应数不等于实际发送的请求数，自报 token 不是账单。
- **Program 重建**依赖父链、编辑和压缩规则。字节采用十进制单位（kB、MB、GB）。正文体积代理不等于模型输入 token；按锚累加不等于新增存储量。
- **Events** 来自少量第三方 sidecar。直接记录的是事件；span 重叠、批次异序是程序对这些事件的统计或跨记录面配对，不是全库并发率。
- **不可观测**的真实请求、各次传输、完整 Run / Turn 边界、Code Mode 完整执行轨迹与用户等待不估算；无分母或未记录与已观测为零分开。机制说明以 Pi 1.7.0 为参照，不倒填历史版本或配置。
