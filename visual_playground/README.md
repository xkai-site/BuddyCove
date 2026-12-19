# Pi Agent Visual Playground

在仓库根目录运行（Node.js 18+，无须安装运行依赖）：

```sh
node visual_playground/serve.cjs
```

打开 [Visual Playground](http://127.0.0.1:8000/visual_playground/)，也可使用 [localhost](http://localhost:8000/visual_playground/)。页面只检查本机服务是否可用，不自动读取会话。连接后点击 **data/sessions** 即可打开内置工作区，再次点击会重新扫描。归档不随仓库分发，请先准备 `data/sessions/<项目>/<会话>.jsonl`。

也可以直接双击 `visual_playground/index.html`，仅使用「打开工作区」和「打开 JSONL」。这两种手动导入都只在浏览器中读取，不会把文件发送给服务。不要用通用静态服务器公开仓库根目录；专用服务只监听 `127.0.0.1:8000`，只提供页面资源和工作区接口，不提供本机多用户隔离。

## Windows 通过 SSH 访问 Linux 上的数据

1. 在 Linux 上进入包含 `data/sessions` 的仓库根目录，运行 `node visual_playground/serve.cjs`。
2. 在 Windows PowerShell 中运行以下命令，把 `user@server` 替换为 SSH 登录目标，并保持窗口打开：

   ```powershell
   ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18000:127.0.0.1:8000 user@server
   ```

3. 在 Windows 浏览器打开 [http://127.0.0.1:18000/](http://127.0.0.1:18000/)，点击「data/sessions」。会话和笔记都在 Linux 上；「打开工作区」选择的则是 Windows 本地文件。

Windows 端的 `18000` 可替换为任意空闲端口，浏览器地址同步修改。使用 VS Code Remote SSH 时，也可以在「端口」面板转发远端 `8000`，用面板给出的本地地址打开。无需将 Linux 服务绑定到公网。

## 快速切换项目和 Session

1. 点击「data/sessions」，或通过「打开工作区」手动选择所有项目的共同父目录。只将含有直属 `.jsonl` 的一级子目录列为项目，不包含根目录里的文件，也不递归更深的子目录。
2. 用顶部「项目 → Session」切换。点击输入框或按 Tab 聚焦后可直接输入筛选，↑ / ↓ 移动、Enter 确认、Esc 关闭。项目按名称排序；打开工作区先进入列表第一项。
3. Session 按最后修改时间从新到旧排序。第一次进入项目打开最新的一份，切回来则恢复上次成功打开的 Session。只加载所选会话的正文。内置工作区流式传输并分段解析 JSONL；切换时隐藏旧图和笔记，显示正在打开的文件名。连续切换会取消上一次请求，失败时恢复上一次成功打开的会话。

「打开工作区」使用文件夹输入框（`webkitdirectory`）一次性导入。此前 `showDirectoryPicker` 可能将敏感路径拦截为「包含系统文件」，即使目录内没有系统文件。现在浏览器的确认框可能写着「上传」，实际上只授权本页读取。如果浏览器仍限制所选位置，请选择普通的会话子目录或通过内置入口打开。

「打开 JSONL」可临时查看单个会话，不清空已打开的工作区。刷新页面后需要重新选择工作区。图内的「分支」只切换当前 Session 的分支。

## Session 笔记

从内置工作区打开会话后，可在概览上方直接编辑纯文本。输入内容后点「保存」；不写笔记时点「已阅」。清空已有笔记再点「已阅」，只保留已阅标记。未提交的草稿在当前页内按会话保留，不会自动写入磁盘。手动导入只读，不会按同名文件猜测归属。

项目下拉框显示笔记数量；Session 下拉框区分「有笔记」「已阅」和未标记。为匹配改过文件名的会话，服务仅在选中有标记的项目时后台读取该项目各 JSONL 的会话头，不等待这一步完成才展示所选会话。

- 每个项目首次保存时创建 `data/sessions/<项目>/session-notes.json`，内容为 `{"Session 头的 id": "笔记正文"}`。空字符串表示已阅，没有对应键表示未标记。原始 JSONL 不变。项目目录需可写；同一项目内重命名会话文件不影响笔记，同 ID 的副本共用笔记，缺少 ID 时不能编辑。
- 保存时重读项目文件，只更新当前 ID，用同目录临时文件替换原文件。笔记文件格式异常或同一条笔记已被其他页面修改时，不覆盖文件。发生冲突可先复制草稿，点「重新读取」再合并。
- 适合个人、本机单服务使用。每次保存都要重写该项目的笔记文件；不要用多个服务同时写同一归档。大规模多人协作时应改用支持事务的存储。

## 怎样读图

- **Session Overview**：默认铺满容器展示最后一个叶节点的完整父链。Assistant、System、Other、Compaction 分别把连续的同类记录合成一块，遇到不同类别就断开；User 每条消息各占一块。块按原始顺序排列，除最小点击宽度外按条目数分配空间，不表示耗时。所有块都放得下类别名时统一显示，否则整条轨道只用颜色；密集时每列容纳相邻的块，按图例分行标记出现的类别。悬停可查看区段范围、记录数和首条预览，或单条事件的序号和预览；点击或在轨道上使用方向键、Home / End 选择。
- **类别**：System 对应 `role: system`、`model_change`、`thinking_level_change`、`branch_summary`、`context_edit`、`custom_message`；`compaction` 单列为橙色 Compaction；User 对应 `role: user`；Assistant 对应 `role: assistant` 和 `role: toolResult`。`custom` 扩展状态（不是 `custom_message`）、`usage`、标签和未知记录等另列为 Other，保留原位置。
- **区段关系**：点击多条记录组成的块，先展开整段的条目和 `parentId` 连线，再点击节点查看原始条目的详情。System、Other、Compaction 保留各自的卡片样式，单条记录的块仍直接打开详情。Assistant 仍展示工具关系：模型响应是实心圆点，工具返回是空心环，错误返回在环内加点。模型响应的 `text`、`thinking`、`toolCall` 按原顺序显示，`stopReason` 单独显示。
- **分支**：执行骨架一次显示一条父链。会话有多个叶节点时，才在标题旁显示「分支」选择；切换后重置概览定位。不另画一棵树，也不把所选路径当成 Pi 当前活跃分支。
- **调用与返回**：下层的工具节点对应 Assistant 消息内的 `toolCall` 块，不占主线位置。匹配的 `toolResult` 在同一段时才画返线，跨段的返回仍可通过详情跳转。若同一个 ID 重复出现，只使用结果父链上最近的唯一匹配。工具纵向错开只为避免线与节点重叠，不代表执行线程。
- **Codemode**：工具节点的角标表示本段返回中已记录的内部调用条数。点开后，在调用详情中展开 Pi 原生 `nestedCalls.calls`。这些是工具内部活动，不是独立会话条目，不推断串并行或未记录的输出。
- **配置与上下文**：System 卡片显示原始类型和关键字段，点击才展开详情。系统消息展示提示词段与工具声明变动；上下文编辑区分替换与移除。`compaction` 卡片用橙底，显示记录中的压缩前 token 数（若有），可进一步查看摘要和系统快照。Compaction 的「本次原文保留」显示压缩前的保留起点，点击行号会定位并高亮对应记录。通过详情顶部的返回按钮可回到原 Compaction，并恢复已展开的内容。分支摘要、上下文编辑和标签也可跳转到显式引用的条目；页面不重放模型上下文。选中条目可展开原始 JSON；再次点击所选节点或按 Esc 收起详情。

## 更换数据

- 同版本 Pi Session：打开新的工作区，或直接打开单个 JSONL，不用改视图。
- `session-jsonl.js` 解析 Pi v2/v3 数据并建立树与工具配对；`session-overview.js` 绘制概览轨道，`branch-diagram.js` 按需布局区段和工具关系，`playground.js` 负责分支选择和详情浏览。未知条目类型仍可看原始 JSON。旧版 v1 或只有扩展私有调用详情的文件需要另行迁移或适配；不把事件流模式的 JSONL 当成 Session。
- 官方 HTML 用于校验，不是运行时的第二数据源。JSONL 本身没有导出的当前叶位置，也不保证记录了所有运行期活动。

## 验证

`node visual_playground/test_session.cjs`（需要 `playwright-core` 及 Chromium，可用 `CHROMIUM_PATH` 指定浏览器）。测试解码官方 HTML 内嵌数据，与 JSONL 的会话头和全部条目逐条对照，不执行 HTML 中的脚本。样例 JSONL 不在仓库根目录时，可用 `PLAYGROUND_SESSION_PATH` 指定同一份样例；没有 HTML 时加 `--jsonl-only` 跳过导出对照；没有样例时加 `--synthetic-only` 仅运行构造数据验收。构造数据通过临时目录启动本机服务，覆盖手动导入、内置工作区切换、笔记保存、已阅标记、草稿恢复和冲突保护、概览密度、点击与精确定位、窄屏和触屏、长会话按需渲染，以及上下文压缩与编辑、Assistant 块顺序、分叉和跨段工具配对。
