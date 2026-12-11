# Pi Agent Visual Playground

在项目根目录运行：

```sh
python -m http.server 8000 --bind 127.0.0.1
```

打开 [预览页](http://127.0.0.1:8000/visual_playground/)，默认尝试读取根目录的 `test.jsonl`。没有该文件时，通过「执行骨架」标题旁的「打开 JSONL」选择本地 Pi Session；也可以直接双击 `index.html` 后导入。没有构建步骤；文件留在浏览器内，不上传，也不执行记录中的脚本或命令。

## 怎样读图

- **区段**：默认把文件中最后一个叶节点的父链按连续类别折成色块。System 对应 `role: system`、`model_change`、`thinking_level_change`、`branch_summary`、`context_edit`、`custom_message`；`compaction` 属于系统行为，在图中单列为橙色 Compaction 色块；User 只对应 `role: user`；Assistant 对应 `role: assistant` 和 `role: toolResult`。`custom` 扩展状态（不是 `custom_message`）、`usage`、标签和未知记录等另列为 Other，保留原位置。色块宽度按条目数分配，有最小点击宽度，不表示耗时。
- **主线**：点击色块才绘制该段的条目与 `parentId` 连线，再点一次收起。System、Compaction 和 Other 先显示行为卡片，即使只有一条；User 或 Assistant 单条且无工具调用时仍直读。Assistant 段的模型响应是实心圆点；工具返回用空心环，错误返回在环内加点。点模型响应后，`text`、`thinking`、`toolCall` 按原顺序全部显示，无需逐个展开；`stopReason` 单独显示。
- **分支**：执行骨架一次显示一条父链。会话有多个叶节点时，才在标题旁显示「分支」选择；切换后回到色块总览。不另画一棵树，也不把所选路径当成 Pi 当前活跃分支。
- **调用与返回**：下层的工具节点对应 Assistant 消息内的 `toolCall` 块，不占主线位置。匹配的 `toolResult` 在同一段时才画返线，跨段的返回仍可通过详情跳转。若同一个 ID 重复出现，只使用结果父链上最近的唯一匹配。工具纵向错开只为避免线与节点重叠，不代表执行线程。
- **Codemode**：工具节点的角标表示本段返回中已记录的内部调用条数。点开后，在调用详情中展开 Pi 原生 `nestedCalls.calls`。这些是工具内部活动，不是独立会话条目，不推断串并行或未记录的输出。
- **配置与上下文**：System 卡片显示原始类型和关键字段，点击才展开详情。系统消息展示提示词段与工具声明变动；上下文编辑区分替换与移除。`compaction` 卡片用橙底，显示记录中的压缩前 token 数（若有），可进一步查看摘要和系统快照。Compaction 的「本次原文保留」显示压缩前的保留起点，点击行号会定位并高亮对应记录。通过详情顶部的返回按钮可回到原 Compaction，并恢复已展开的内容。分支摘要、上下文编辑和标签也可跳转到显式引用的条目；页面不重放模型上下文。选中条目可展开原始 JSON；再次点击所选节点或按 Esc 收起详情。

## 更换数据

- 同版本 Pi Session：直接打开新 JSONL，或替换默认文件；如需换默认路径，修改 `index.html` 上的 `data-source`。不用改视图。
- `session-jsonl.js` 解析 Pi v2/v3 数据并建立树与工具配对；`branch-diagram.js` 只布局选中的父链和工具关系，`playground.js` 负责分支选择和详情浏览。未知条目类型仍可看原始 JSON。旧版 v1 或只有扩展私有调用详情的文件需要另行迁移或适配；不把事件流模式的 JSONL 当成 Session。
- 官方 HTML 用于校验，不是运行时的第二数据源。JSONL 本身没有导出的当前叶位置，也不保证记录了所有运行期活动。

## 验证

`node visual_playground/test_session.cjs`（需要 `playwright-core` 及 Chromium，可用 `CHROMIUM_PATH` 指定浏览器）。测试解码官方 HTML 内嵌数据，与 JSONL 的会话头和全部条目逐条对照，不执行 HTML 中的脚本。样例 JSONL 不在仓库根目录时，可用 `PLAYGROUND_SESSION_PATH` 指定同一份样例；没有 HTML 时加 `--jsonl-only` 跳过导出对照。另用构造数据覆盖单条 System 行为、上下文压缩和编辑、Assistant 块顺序、分叉和跨段工具配对，以及长会话按需渲染。
