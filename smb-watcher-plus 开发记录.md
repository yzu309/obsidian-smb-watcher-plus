---
版本号: 0.1.17
cssclasses:
  - indent
  - none
  - small
  - table
aliases:
  - SMB Vault Watcher Plus 开发记录
  - SMB Vault Watcher 开发记录
链接:
备注:
---

## 【必须通读】一、开工必读

### 1. 通用工作纪律

1. 先讨论清楚再动代码：判定改动涉及换路线、改架构、新增能力、影响面超出点名范围，或自己拿不准轻重的，停下来与用户讨论，最终是否重大由用户决定；枝末细节与调试暴露的缺陷直接改完汇报。
2. 变更记录每条把问题、根因、改动、影响四要素记全，不许为省字丢线索，旧记录原文不删。
3. 行为改动随构建递增版本号。
4. 每个功能有可观测日志输出，每行带自己的来源标记便于区分；日志是辅助定位的，控制总量防爆炸，不许污染上下文。
5. 编辑前备份按有没有 git 库分两条路：在库内的交一次 git 提交，不在库内的才往 `快照\` 复制副本。

本项目特有纪律：

1. `main.js` 是可直接阅读与修改的单文件 CommonJS；改完必跑 `node --check main.js`，再重载或重启 Obsidian 验证，不找上游 TS 源码、不走 esbuild 构建。
2. 原版每次升级时先对比上游改动；本文件〈代码变更记录〉里记录的本地改造必须重放，不直接覆盖 `main.js`。

### 2. 原始思路阐述

本插件是原版 **SMB Vault Watcher**（作者 Jared Moore，原版 v0.1.0）的本地 fork，目录名与 manifest id 已改为 `smb-watcher-plus`，显示名 **SMB Vault Watcher Plus**，当前版本以 `manifest.json` 与 `main.js` 顶注为准；手动安装，不走自动更新。

库经 SMB 共享被多台机器同开时，Obsidian 自带 watcher 对网络盘不可靠：一台机器改了盘上文件，另一台的内存与编辑器可能长期停在旧基线。本插件补这个洞：盯住已打开文件在磁盘上的真实修改时间，盘上 `stat` 与 Obsidian 内存基线不一致就调用 `adapter.reconcileFile(path)` 让内存、文件树、元数据与打开的编辑器跟盘走。

整体由几层功能构成：打开文件监控（本地盘走文件事件、网络卷走 1 秒轮询）、全库扫描兜底、外部改动通知、reconcile 后的光标与视角恢复、调试日志。各层的工作流程与实现方法记在〈结构与代码工作逻辑总览〉对应小节。通知区分当前文件与其他文件，其他文件按所在目录分组显示并截断，完整列表进控制台调试日志。

### 3. 不可违反的底线

1. **单向对账，磁盘是唯一权威，插件不写文件内容**：插件只调用 reconcileFile 把磁盘状态灌进 Obsidian 内存，不写文件、不判断新旧、不做内容合并；磁盘被旧版本写回时它也会照盘同步成旧内容，把回退扩散到各端，防回退靠 git。
2. **reconcile 判据是 mtime 取整加 size 双项**：只比 mtime 会被网络盘时间粒度骗，只比 size 会漏同长度改动，两项任一不符才动。
3. **mass-deletion guard**：单轮全扫消失文件占比超 `massDeleteGuardPct`（默认 9%）即整轮跳过，防网络挂载断开被当成「文件全删了」；确认真删用命令「立即扫描整个库（忽略大批量删除保护）」。
4. **跳过集**：路径任一段以 `.` 开头的目录（`.obsidian`、`.git`、`.tandem-comments` 等）与 `excludedPaths` 永不进对账。Obsidian 的 `adapter.files` 与 `vault.getFiles()` 本来就不收录点开头路径（2026-12-30 本机读数：adapter 信念集 3312 键里隐藏路径 0 条），对隐藏路径调 `reconcileFile` 没有作用对象；插件代码与 `data.json` 更要排除，两台机器跑着不同版本的插件时，把新版本的代码或数据格式同步给还在用旧版本的另一端，只会让旧版本按旧格式写回、把新格式覆盖掉。
5. **`reconcileFile` 是 Obsidian 内部 API**：onload 时探测不到即自我禁用并 Notice，升级 Obsidian 后先确认该 API 还在。
6. **文件判断用 `isTFile(file)`**：Obsidian 的 TFile 没有 `.type` 属性，禁止用 `file.type === "file"` 判断；统一用 `typeof file.extension === "string"`。旧版本 0.1.1 的快检因这一条整段失效，见〈踩坑记录〉。
7. **调试日志默认只走控制台**：插件内 `console.info` / `console.warn` / `console.error`，不写 `logs\` 文件；需要写日志文件时另行提出。
8. **「事件触发」按作者口径指文件自身监控**：作者说的事件触发，指插件直接盯住已打开文件在磁盘上的真实 mtime（文件自身属性、最新编辑时间），发现盘上 mtime 比 Obsidian 内存记录更新就立刻 reconcile；不是 `active-leaf-change`、`file-open` 这类 workspace 界面事件。代码里前者称「文件自身监控触发」，后者称「工作区事件触发」，不混叫。独立 Node 进程在 SMB 上 `fs.watch` 可用，但 Obsidian 的 Electron 进程对网络卷 `fs.watch` 报 `-4094`，所以插件对网络卷走 1 秒 `adapter.stat` 轮询；事件层只在挂得上时启用，挂不上自动降级。
9. **事件接法与中间态**：`fs.watch` 必须同时接 `change` 和 `rename`；同路径多条事件用 `fileChecking` 与 `filePendingChecks` 合并；整份写回出现 `size=0` 或文件暂时消失时不得立即同步，200ms 后复查、最多 10 次；监听器随打开列表增删；同一路径连续失败两次即熔断切轮询，不再每秒重挂。
10. **跨机时间**：不要比较两台机器的系统时钟；插件只比较磁盘 mtime 与 Obsidian 本机内存 stat；跨机器测延迟时用文件 mtime 基准或先校时。
11. **运行环境依赖**：插件是单文件 CommonJS，只用 Obsidian 内置的 Electron/Node 与 Obsidian API，不要求用户另装 Python 或 Node，不调用外部命令行。`fs` / `fs.watch` 来自 Obsidian 内置 Node；不同机器的 Electron 对网络卷支持不同，不能把独立 Node 的测试结论当插件内成立。设置页显示当前同步方式与「无需另装 Python/Node」的说明，轮询兜底启用时弹一次 Notice。
12. **打开文件监控不得只有事件层**：网络卷或事件失败时必须保留 1 秒 `adapter.stat` 轮询兜底，全库扫描继续保留；事件层空转、`size=0` 保护从未触发时，整份写回这条路径等于没测过，不许写进核对结论。
13. **隐藏目录默认不同步，纳入要用户手动点名**：`.obsidian`、`.git`、`.tandem-comments` 这类点开头目录一律跳过；只有写进设置项「手动纳入目录」的才例外。理由是跨机版本不一致：一端已重载成新版本插件、另一端还没重启仍在跑旧版本，此时把 `.obsidian/plugins` 纳入同步，旧版本会按旧格式写回 `data.json` 与插件代码，把新版本的数据覆盖掉。插件自己的数据文件通常由插件用 `adapter.read` 直读磁盘，本来就跟盘走，不需要靠同步解决；把数据读进内存缓存的插件（如 `tandem-comments-better` 的 `sourceCache`）要修的是它自己的缓存失效，本插件补不了那一层。
14. **外部同步后的光标与视角恢复**：reconcile 前必须先 `captureEditorSnapshots` 记下旧文本与选区两端，reconcile 返回时编辑器还没换（更新异步到达）；内容换掉时靠 `editor-change` 事件加定时补查触发恢复。恢复走文字锚点（`locatePositionByText`），选区经 `cm.dispatch` 落位（不滚屏），目标已在视口就不动、不在才 `editor.scrollIntoView(..., true)` 居中。不保存旧 scrollTop、不逐帧钉回。选区两端都定位到才恢复，任一端找不回就维持编辑器现状。

## 【必须极简】二、功能与设置项简明登记表

- **打开文件监控**：无设置项，恒开；本地盘走 `fs.watch` 事件，网络卷走 1 秒 `adapter.stat` 轮询，事件失败自动降级轮询；
- **全库扫描**：`fullScanEnabled`（默认 true）＋ `fullScanIntervalSec`（5–600，默认 30）；
- **大批量删除保护**：`massDeleteGuardPct`（0–100，默认 9），超限整轮跳过；确认真删用命令「立即扫描整个库（忽略大批量删除保护）」；
- **外部改动通知**：`notifyOnChanges`（默认 true）＋ `notifyIntervalSec`（1–60，默认 3），区分当前文件与其他文件，按合并间隔弹出；
- **调试日志**：`debugLog`（默认 false）＋ `debugLogIntervalSec`（1–600，默认 10），只走控制台；
- **光标与视角恢复**：无开关，reconcile 后自动恢复；
- **排除目录**：`excludedPaths`（默认空），多行输入框；
- **手动纳入目录**：`includedPaths`（默认空），点开头目录默认全跳过，列在这里的才进对账；
- **界面语言**：`language`（`zh` 默认 / `en`），设置页中英双语，切换后重新渲染。

旧的 `activeFileIntervalSec` 与 `showStatusBar` 已移除，旧数据里的残留键会被忽略；事件层不可用时用固定的 1 秒轮询，不设配置项。设置页最前面是说明区（运行环境、当前监控方式、最近一次同步）；全库扫描与通知、调试日志都是输入框在左、开关在右；排除目录与手动纳入目录各占一行多行输入框。

## 三、结构与代码工作逻辑总览

### 1. 设计决策

- **视角恢复按文字锚点，不保存旧 scrollTop、不逐帧钉回**：reconcile 后行号已不是原行号，按行号找回必漂；靠 Obsidian change mapping 自动平移会把选区顶到改动块边界（见〈踩坑记录与 BUG 修复记录〉「reconcile 后光标被推到改动块起点」条）；文字锚点找回加 `cm.dispatch` 落位不滚屏，对视角干扰最小。遗留风险：改动块内文字被整体换掉时锚点找不回，放弃恢复、维持编辑器现状。
- **网络卷直接走 1 秒轮询，不试事件层**：Obsidian Electron 进程对 UNC 的 `fs.watch` 全部报 `-4094`（2026-12-30 集成测试），每秒重挂只会刷屏；v0.3.0 的「全路径事件监听＋每秒重试」方案被弃。本地盘才启用事件层，同路径连续失败两次熔断切轮询。

### 2. 文件夹结构

`main.js`（单文件插件本体）、`styles.css`（设置页左对齐与左右分区样式）、`manifest.json`、`data.json`（运行时设置，git 忽略）、本开发记录。没有单独的源码目录与构建目录，也没有 `快照\`；历史由 git 承担。

### 3. 运行主链路

onload → loadSettings → 探测 `adapter.reconcileFile` → 注册设置页与两条扫描命令 → 注册 workspace 事件和 window focus / visibilitychange → applySettings 起全扫与调试两个定时器并刷新打开列表挂 `fs.watch` → onLayoutReady 刷新打开列表并先全扫再补检一次。

### 4. 打开文件监控（事件层与 1 秒轮询兜底）

每个打开文件用 `getVaultFullPath` 取真实磁盘路径；本地盘用 `fs.watch` 挂 `change` 与 `rename` 两种事件，网络卷（UNC）在 Obsidian 的 Electron 进程里 `fs.watch` 报 `-4094`，直接走 1 秒 `adapter.stat` 轮询。事件监听同一路径连续失败两次即熔断，关闭监听器切轮询，不再每秒重挂。事件回调或轮询发现盘上 mtime 取整加 size 与 `TFile.stat` 不一致就 reconcile，双项判据任一不符才动。一次写入常吐多条事件，用 `fileChecking` 与 `filePendingChecks` 合并；整份写回中间出现 `size=0` 或文件暂时消失时 200ms 后复查、最多 10 次，不把中间态同步进内存。监听器随打开列表增删自动挂上和关闭。工作区事件后 `checkOpenFiles` 遍历全部打开标签页补查。

实现方法：

- `getVaultFullPath(path)`：用 `adapter.getFullPath`（或 basePath 拼接）把库内路径转成真实磁盘或 UNC 路径；
- `refreshOpenFiles(reason)`：刷新内存里的打开文件列表 Map（path → 文件与 leaves），并同步增删文件监听器；
- `getLeafFile(leaf)`：从 leaf 取 TFile，优先 `view.file`，未加载退回 `getViewState().state.file`；
- `syncFileWatchers()`：按当前打开列表增挂、关闭 `fs.watch` 监听器；网络卷或轮询模式直接走轮询；
- `watchOneFile(path)`：对单个打开文件挂 `fs.watch`，接收 `change` / `rename` 并触发单文件检查，出错时进入失败处理；
- `closeFileWatcher(path)`：关闭单文件监听器并清掉它的复查计时器；
- `handleWatcherFailure(path, error)`：记录 `fs.watch` 失败次数；第一次 1 秒后重试，第二次全库熔断切轮询；
- `setWatchMode(mode, reason, detail)`：切换文件事件与 1 秒轮询模式，切轮询时弹一次 Notice 并刷新设置页；
- `startOpenFilePolling()` / `stopOpenFilePolling()`：启动／停止 1 秒打开文件轮询定时器；
- `scheduleFileRetry(path, reason, attempt)`：对 `size=0` 或文件暂时消失的中间态 200ms 后重查，最多 10 次；
- `checkSingleOpenFile(path, reason, options)`：单文件检查：stat 比对 mtime 与 size，reconcile，发通知并写调试日志；带在途检查与挂起重查合并；
- `checkOpenFiles(reason)`：工作区事件后的补查：遍历全部打开标签页 stat 并 reconcile，通知区分当前文件与其他文件；
- `isTFile(file)`：TFile 判断，用 `extension` 字段，不用不存在的 `.type`。

生效链条：改 `main.js` 后 `plugin:reload` 不重读代码，要走 `disablePlugin` → `enablePlugin` 或重启 Obsidian；两端共用同一份盘上插件文件，重载一次两端同时生效。

### 5. 全库扫描

`crawlVault` 列目录并并发 stat 重建盘上清单，与内存信念集做差集，created、modified、deleted 逐个 reconcile。单轮全扫消失文件占比超 `massDeleteGuardPct` 即整轮跳过（mass-deletion guard，已知文件数不足 20 不触发）。全扫与单文件检查互斥，事件先记入 `filePendingChecks`，全扫结束立即补查。

实现方法：

- `crawlVault(adapter, isIgnored, concurrency)`：全扫盘：BFS 列目录与并发 stat，返回盘上文件清单 Map；
- `beliefSnapshot(adapterFiles, isIgnored)`：从 `adapter.files` 建内存信念 Map；
- `getBelief()`：信念来源：优先 `adapter.files`，退回 `getAllLoadedFiles()` 的 stat；
- `diffSnapshots(disk, belief)`：盘与内存做差，返回 created、modified、deleted；
- `exceedsDeletionGuard`：mass-deletion guard 判定；
- `fullScan(overrideGuard)`：全扫、guard、逐文件 reconcile、通知；失败时弹 Notice。

### 6. 光标与视角恢复

reconcile 前 `captureEditorSnapshots` 记下该文件各打开视图的旧文本与选区两端；`reconcileFile` 返回时编辑器还没换（更新异步到达），内容真换掉时 Obsidian 发 `editor-change`，拿它当更新落地的信号，另加 200／500／900／1500／2500ms 五道定时补查兜底；随后按文字锚点（`locatePositionByText`，算法照《文档格式标准化.js》的 `locateCursorByText`）把光标与选区在新文本里找回，`cm.dispatch` 落位不滚屏，目标不在视口才 `editor.scrollIntoView(..., true)` 居中。不保存旧 scrollTop。选区两端都定位到才恢复，任一端找不回就维持编辑器现状。

实现方法：

- `reconcileWithCursorRestore(path)`：`reconcile` 的统一入口：先抓快照、调 `reconcile`、成功后挂上恢复待办；
- `captureEditorSnapshots(path)`：记下该文件各打开视图的旧文本、head 与 anchor；
- `scheduleEditorRestoreChecks(path)`：挂 200／500／900／1500／2500ms 五道定时补查，防 `editor-change` 没来；
- `clearEditorRestore(path)`：清掉该路径的待恢复记录与定时器；
- `tryRestoreEditorState(path)`：`editor-change` 与定时补查的共同入口：某个视图文本已变就挨个恢复快照；
- `restoreEditorSnapshot(path, snapshot, editor, newText)`：按文字锚点恢复选区并 `cm.dispatch`，目标不在视口时居中；
- `locatePositionByText(oldText, oldPos, newText)`：模块级：按文字锚点在新文本里找回旧位置（空白区按行列还原），返回 `{line, ch}` 或 null；
- `isBlankChar(c)`：模块级：判断空白字符（空格、制表、换行、全角空格、零宽空格）；
- `offsetToPosition(text, offset)`：模块级：偏移量换 `{line, ch}`。

### 7. 改动通知

监控与全扫都把改动交 `notifyChanges`，按 `notifyOnChanges` 与 `notifyIntervalSec` 合并后 `flushNotice` 弹出，区分**当前文件已更新**与**其他文件已更新**；其他文件按所在目录分组、组内一行一个文件名，超 6 个目录或每目录超 6 个文件写「另有 N 个目录、M 个文件」，库根目录单列「（库根目录）」。通知文本用 `\n` 换行，notice 容器是 `white-space: pre-wrap`，换行照原样显示，不拼 HTML。完整列表进控制台调试日志。`recordSync` 记录最近一次同步的来源、条数与时刻，供设置页说明区显示。

实现方法：

- `notifyChanges`：按 `notifyOnChanges` 与 `notifyIntervalSec` 合并弹 Notice；
- `flushNotice`：弹出合并后的改动通知并记录上次通知时间；
- `buildChangeNotice(lang, activePath, changedPaths, extra)`：拼装通知文案：当前文件一行，其他文件按所在目录分组、组内一行一个文件名；
- `groupPathsByFolder(lang, paths)`：把库内路径拆成「目录 → 文件名」分组，库根目录单列；
- `formatGroupedPaths(lang, paths, maxFolders, maxFilesPerFolder)`：分组后的通知行渲染与截断；
- `recordSync(kind, count)`：记录最近一次同步的来源、条数与时刻。

### 8. 设置页

中英双语，默认中文，语言切换后重新渲染。最前面是说明区（运行环境、是否有后台标签页、当前监控方式、最近一次同步）；常规设置项右侧控件区固定 120px，排除目录与手动纳入目录单独放宽到 260px；语言下拉框占满控件区。设置项清单与默认值见〈功能与设置项简明登记表〉。

实现方法：

- `SmbWatcherPlusSettingTab.display`：渲染双语设置页，语言切换后重新绘制。

### 9. 调试日志

`debugLog` 开关启用时按 `debugLogIntervalSec` 间隔（默认 10 秒）向控制台输出打开文件列表（active、dirty、mtime、size），同步触发时输出变更清单；只走控制台，不写日志文件（见〈不可违反的底线〉）。

实现方法：

- `getDebugSnapshot()`：返回 active、openCount、watcherCount、watchMode 与打开文件状态快照，供日志和调试；
- `logOpenFiles(reason)`：调试开关打开时向控制台输出打开文件列表。

调试通道：先 `obsidian dev:debug on`，必要时 `obsidian dev:console limit=300 | Select-String "smb-watcher-plus"`；在 `obsidian eval` 里读 `app.plugins.plugins['smb-watcher-plus'].getDebugSnapshot()` 与 `plugin.openFiles`。

## 四、配套工具

当前没有。

## 五、踩坑记录与 BUG 修复记录

### 1. 快检从未生效：TFile 没有 `.type`

现象：即使把 `activeFileIntervalSec` 调到 1 秒，SMB 共享目录上的外部改动仍会与 Obsidian 内部写回互相覆盖。原因：旧 `checkOpenFiles` 里用 `if (!i || i.type !== "file") continue` 判断 TFile，而当前 Obsidian 的 TFile 对象没有 `.type` 字段，循环每次都直接跳过，1 秒快检实际上一个文件都没检查。修复：新增 `isTFile(file)` 用 `typeof file.extension === "string"`，`refreshOpenFiles` 与 `checkOpenFiles` 都走它；复测后打开文件列表与当前 / 其他文件通知正常。

### 2. 后台标签页盲区·旧版覆盖新版（原 0.1.1 记录）

现象：2026-12-17，本机把《LinklyAI 提供的 CLI 命令》连改到 0.0.8 并提交，旧电脑端盘上该文件被打回 0.0.7，本机插件又把回退同步进本机内存，git status 显示工作区被外部改写（reflog 干净，排除 git 操作）。

原因：旧电脑 Obsidian 把该文件开在后台标签页，原版快检只查当前活动文件、后台页不在范围，全扫又被后台窗口定时器节流，旧内存基线存活；用户切回该标签页时撞上 Obsidian 自身写回，盘被旧缓冲覆盖、mtime 变新，插件按「盘为权威」把回退扩散到两端。

解决：0.1.1 把快检从活动文件扩为全部打开标签页，但受「快检从未生效」条的 `.type` bug 影响实际仍没工作；0.2.0 修掉 TFile 判断，快检现在真实覆盖全部打开标签页，后台页旧基线最多保留一个快检周期。

### 3. 重写 crawlVault 时的目录遍历错误

现象：fork 后首次手动全扫报 3109/3112 个文件消失，触发大批量删除保护。原因：重写 `crawlVault` 时把子目录 `push` 进了文件队列 `queue`，子目录从未继续 `adapter.list`，盘上只读到根目录几份文件；全扫误判成大规模删除。修复：子目录改 `folders.push(childFolder)`；复测全扫恢复正常。


### 4. Obsidian 进程内 SMB 上 `fs.watch` 全失败（2026-12-30 集成测试）

豆包在新电脑 `\\EIF9\Obsidian\` 上对 0.3.0 做集成测试，结果与第一阶段独立 Node 验证相反：独立 Node v22.23.2 能收到 UNC 事件，但 Obsidian Electron 43.8.4 / Node 24.22.1 进程里，对 UNC 文件、父目录、共享根以及映射盘 `Z:` 调 `fs.watch` 全部报 `UNKNOWN:-4094`，零事件；同一进程对本地 `C:\...\Temp` 正常。`\\?\UNC\...` 连 stat 都不通。0.3.0 因此退化：不切标签页时外部改动要等 60 秒全扫才同步，事件监听每秒报错重挂刷屏，`size=0` 保护空转。处置见 v0.4.0：网络卷直接走 1 秒轮询，本地盘才尝试 `fs.watch`，连续失败两次熔断。

### 5. reconcile 后光标被推到改动块起点、画面跟着跳

现象：外部改动覆盖光标所在行时（对 300 行测试文档的 140–170 行逐行加前缀，光标在第 161 行、ch 3），同步后光标跑到改动块起点（第 96～101 行之间，随改动块起点而定），`scrollTop` 从 5155 落到 3309，画面乱滚。原因：Obsidian 重载编辑器时按 change mapping 平移选区，选区落在大块替换范围内就被顶到块边界。解决：v0.6.0 起 reconcile 前先 `captureEditorSnapshots` 记下旧文本与选区两端，reconcile 返回后（更新异步落地）靠 `editor-change` 事件加定时补查触发，用 `locatePositionByText` 按文字锚点把光标与选区找回，`cm.dispatch` 落位（不滚屏），目标不在视口才 `editor.scrollIntoView({from,to}, true)`；同步后光标回到原文字（161 行、ch 4）且 `scrollTop` 维持 5121 不动，跨行选区同样保持。

## 六、其他事项

### 1. 已知待优化与暂不修复项

1. **hover-editor 等悬浮编辑器不在 workspace 的 leaf 集合里**：`getLeavesOfType('markdown')` 覆盖主窗口与 `floatingSplit` 弹窗的标签页，但覆盖不到 hover-editor 这类独立浮层编辑器，仍靠周期全扫兜底。
2. **Obsidian 窗口完全后台时还是依赖计时器的部分可能被 Chromium 节流**：文件事件回调本身由 fs.watch 触发，但 `size=0` 的复查、监听器重挂和周期全扫仍走定时器；窗口重新可见时用 visibilitychange 补一次工作区快检。
3. **全扫期间文件检查暂停**：`fullScan` 与单文件检查互斥，事件先记入 `filePendingChecks`，全扫结束后立即补查，避免同一路径双重通知。
4. **网络卷事件层不可用**：Obsidian Electron 进程对 `\\<server>\Obsidian\` 的 `fs.watch` 报 `-4094`，映射盘符后也一样；插件对 UNC 路径直接走 1 秒轮询，并在设置页显示当前模式。`fs.watch` 的 `size=0` 中间态保护只在事件回调路径上有意义，轮询模式下由 `checkOpenFiles` 跳过零字节与缺失态。
5. **隐藏目录里的插件数据不在本插件职责内**：注释插件 `tandem-comments-better` 把 `.tandem-comments/annotations/` 下的注释读进 `sourceCache`，命中缓存就不再读盘（`loadSource` 首行返回缓存，`_indexDirectory` 跳过已缓存文件）。另一端改了注释数据，本机界面仍是旧内容；本插件对隐藏路径既扫不到、reconcile 也不产生事件，补不了这一层，要修得去注释插件侧按 mtime 失效缓存。

### 2. 外部依赖机制实录

- `adapter.reconcileFile(path)`：Obsidian 内部方法，按盘上内容更新 vault 缓存与打开的编辑器；两端同开共享库时它是「内存追盘」的通道。
- `workspace.getLeavesOfType('markdown')`：内部走 `iterateAllLeaves(rootSplit, leftSplit, rightSplit, floatingSplit)`，包含后台标签页与弹窗窗口；返回的 leaf 的 `view.file` 在未加载时可能为空，需退 `getViewState().state.file`。
- `TFile` 没有 `.type`，只有 `path`、`name`、`extension`、`stat` 等字段；判断用 `isTFile`。

### 3. 其他说明

- 仓库与备份：本目录在 `D:\Obsidian` git 库的 `.gitignore` 白名单内（`!.obsidian/plugins/smb-watcher-plus/`），历史由提交承担，无 `快照\`；旧的 `smb-watcher` 目录和配置项已撤掉。GitHub 仓库 `https://github.com/yzu309/obsidian-smb-watcher-plus`，发布时同步；上游 `https://github.com/moorej2400/obsidian-smb-watcher`，issue #1 是本地改造建议，issue #2 是上游后续说明。
- 跨机 SMB 调试：旧电脑的 Obsidian 走 `D:\Obsidian` 本地路径，测不出新电脑走 `\\EIF9\Obsidian` 的 SMB 客户端行为。需要验证新电脑侧时，写一份自足的交接文件让豆包在新电脑操作：按《bobo》〈交接文档〉的必备板块写，必读资料点名《代码编写额外注意事项》〈Obsidian 插件调试〉（含〈调试前必读〉）和本开发记录〈不可违反的底线〉；写清新旧电脑路径、步骤、结果文件、代价与止损。豆包在新电脑操作，波波在旧电脑配合写文件并读共享目录结果。2026-12-30 的 `fs.watch` 验证即用此法。新电脑启动 OpenChamber 很慢，重启一次 OpenChamber 或 Obsidian 可能需要等十几秒，交接步骤里要写明这段等待时间，别把「还没起来」误判成启动失败。
- SMB 单进程验证数据（2026-12-30，豆包）：新电脑在 `\\EIF9\Obsidian\` 上对照验证，`fs.watch` 两个方向都能收到事件，旧电脑写盘到新电脑事件到达约几十毫秒，新电脑远程写到旧电脑监听 3–6ms；`fs.watchFile` 500ms 轮询要 38–459ms。一次写入可能吐两三条事件，`rename` 替换也发事件且 watcher 不失效；`Set-Content` 整份写回中途 `fs.watchFile` 会读到 `size=0`，必须延后复查。新电脑系统时钟比旧电脑快 1.22–1.27 秒，跨机延迟比较要用文件 mtime 作基准或先校时。详细数据见 `杂物间\草稿\smb-watcher-test\给豆包的交接-SMB文件监控测试.md`。

## 【极简、往后追加】七、代码变更记录简明登记

### 1. 2026-12-17，v0.1.0→v0.1.1：快检从活动文件扩为全部打开标签页（原记录留底）

- **v0.1.1** 本地改造（原版无此行为，升级原版后必须重放）

	- 动机：见〈踩坑记录与 BUG 修复记录〉「后台标签页盲区」条，后台标签页是原版快检盲区，旧缓冲写回盘后插件忠实扩散回退；
	- 改动：`checkActiveFile` 改名 `checkOpenFiles`，函数体从 `getActiveFile()` 单文件核对改为遍历 `getLeavesOfType('markdown')`；每 leaf 取文件用两级方案，优先 `leaf.view.file`，未加载的后台 leaf 退 `leaf.getViewState().state.file` 再经 `getAbstractFileByPath` 换回文件对象（技法取自 copy-linked-file-pro 的 `getFileFromLeaf`，其开发记录〈后台标签页右键菜单〉条）；按 path 去重、`isIgnored` 与 `type!=='file'` 过滤，mtime 取整加 size 双项不符才 reconcile；4 处调用点同步改名；
	- 核对：`node --check` 通过；`manifest.json` 版本 0.1.0→0.1.1；
	- 生效：两端共用同一份盘上插件文件，重载 Obsidian（disable→enable 或重启）后两端同时生效；
	- 回滚：改动只动 `main.js` 与 `manifest.json` 两个文件，git 历史里 v0.1.0 原样可取；
	- 上游建议：已按本改动向原仓库提 issue [#1](https://github.com/moorej2400/obsidian-smb-watcher/issues/1)（REST API 通道发的，MCP 的交互表单在本宿主渲染不出来），附上问题链、TypeScript 修复代码与主窗口边界说明；上游若合入，升级原版前先看该 issue 状态，合入后可弃本地补丁改用官方版。

### 2. 2026-12-30，v0.1.1→v0.6.0：fork 改造、网络卷轮询、设置页完善与视角恢复

- **v0.2.0** fork 为 SMB Vault Watcher Plus

	- 改名：目录 `smb-watcher` 改为 `smb-watcher-plus`，manifest id 改为 `smb-watcher-plus`，显示名改为 **SMB Vault Watcher Plus**，版本 0.2.0；`.gitignore` 白名单与 `community-plugins.json`、`lazy-plugins/data.json` 同步改名并把启动档改为 `instant`；
	- 重写 `main.js` 为可读单文件 CommonJS，保留原全扫、mass-deletion guard、reconcileFile 探测、状态栏与兜底逻辑；
	- 修复快检：新增 `isTFile` 用 `extension` 判断 TFile，修掉旧版 `.type` bug；`openFiles` 内存列表由 `refreshOpenFiles` 统一维护，工作区事件触发刷新与快检；
	- 增强快检：对打开文件并行 stat，保留 `lastDiskSignature` 去重，`active-leaf-change`、`file-open`、`layout-change`、`window-open/close`、窗口 focus、`visibilitychange` 立即触发；
	- 通知：快检与全扫都发送带文件名的 Notice，区分「当前文件已更新」与「其他文件已更新」，多文件截断列出；
	- 设置页：全部翻译为中文并支持 `语言 / Language` 切换（默认中文），包含 `debugLog` 与 `debugLogIntervalSec` 新设置；
	- 调试：开启 `debugLog` 后按间隔在控制台输出打开文件快照（active、dirty、mtime、size），同步触发时输出 changed 数组；
	- 核对：`node --check main.js` 通过；制造 4 个标签页（含 3 个后台）验证打开列表、模拟内存滞后验证当前 / 其他文件通知、切换中英文设置页、`obsidian reload` 后恢复打开列表；
	- 回滚：原版 v0.1.1 在 git 历史里，`smb-watcher` 旧目录已撤回，如需回滚按旧目录名还原并把 config 改回旧 id。

- **v0.3.0** 改为文件系统事件触发

	- 动机：作者口径的「事件触发」是直接盯打开文件的真实磁盘 mtime；豆包在 SMB 上双向验证 `fs.watch` 可用，事件延迟几十毫秒级，可替代 1 秒定时轮询。
	- 改动：移除 `activeFileIntervalSec` 设置和打开文件定时器；新增 `getVaultFullPath`、`syncFileWatchers`、`watchOneFile`、`closeFileWatcher`、`scheduleFileRetry`、`checkSingleOpenFile`；对每个打开标签页用 Node `fs.watch` 监听真实路径，`change` 和 `rename` 都触发单文件 stat 对比并 reconcile；同路径在途检查合并后续事件；`size=0` 或文件暂时消失时 200ms 后复查、最多 10 次；监听器随打开列表增删；工作区事件保留为补查；60 秒全扫兜底。
	- 核对：`node --check` 通过；本地打开 4 个标签页挂到 4 个 watcher，追加文件时日志出现 `fs.watch event=change` 与文件监控同步；`adapter.getFullPath` 返回真实路径；SMB 双向验证数据见〈其他事项〉「其他说明」。
	- 回滚：旧 0.2.0 在 git 历史里，回滚时一并恢复 `activeFileIntervalSec` 设置与 1 秒打开文件定时器。

- **v0.4.0** 网络卷回落 1 秒轮询与事件层熔断
	- 动机：豆包集成测试发现 Obsidian Electron 进程在 SMB UNC 上 `fs.watch` 全部报 `-4094`，0.3.0 的打开文件同步退化到 60 秒全扫，且错误重挂每秒刷屏。
	- 改动：新增 `isNetworkPath`；`syncFileWatchers` 检测到 UNC 路径直接切 1 秒轮询；`handleWatcherFailure` 对同一路径连续两次失败即熔断并切轮询；新增 `setWatchMode`、`startOpenFilePolling`、`stopOpenFilePolling`；设置页顶部显示当前同步方式与「无需另装 Python/Node」说明，切轮询时弹一次 Notice；`getDebugSnapshot` 增加 `watchMode` 与 `watchModeReason`。
	- 核对：`node --check main.js` 通过；本机 Obsidian 重载读到 `version 0.4.0 / mode event / watcherCount 4 / pollTimer false`；用 `setWatchMode('polling','test')` 验证切到轮询后 `watcherCount 0 / pollTimer true`，重载恢复 `event`。
	- 回滚：0.3.0 在 git 历史里；回滚后仍会恢复 SMB 上事件空转与刷屏问题，不建议。

- **v0.5.0** 设置页精简与通知间隔
	- 设置页重排：语言、全库扫描（输入框在左、开关在右）、排除目录、外部改动通知（输入框在左、开关在右）、大批量删除保护、调试日志（输入框在左、开关在右）、运行环境与同步方式；原先顶部那段说明并入全库扫描描述，写明打开文件 1 秒轮询与全库扫描的职责。
	- 新增 `notifyIntervalSec`（1–60，默认 3）：通知按最小间隔合并，避免连续外部改动反复弹窗；关闭通知时清掉挂起项。
	- 移除状态栏指示设置与状态栏显示（旧 `showStatusBar` 键忽略）。
	- 全库扫描失败时弹 Notice；有变动仍弹外部改动通知。
	- 核对：`node --check` 通过；本机 `obsidian plugin:reload` 读到 `0.5.0`，`settingTab.display()` 无报错，`notifyIntervalSec=3`、`fullScanEnabled=true`、`statusBar=false`，本地盘 `mode=event / watcherCount=4`。

- **v0.5.1** 设置页说明区与描述校正
	- 设置页最前面改成说明区（h2＋多段 description），动态显示运行环境、是否有后台标签页、当前打开文件监控方式；原先「运行环境与同步方式」不再占一个 Setting 行。
	- 全库扫描描述写明输入框里的秒数就是全库扫描间隔（例如 60 就是每 60 秒扫一次整库），已打开文件由 1 秒轮询负责；通知描述写明全库扫描与打开文件轮询的改动共用合并间隔；精简排除目录、大批量删除保护、调试日志描述。
	- 大批量删除保护默认值由 25% 改为 9%，本机 `data.json` 同步改为 9。
	- 核对：`node --check` 通过；本机重载 `0.5.1`，设置页显示无报错，`massDeleteGuardPct=9`。

- **v0.5.2** 设置页左对齐与左右分区样式
	- 新增 `styles.css`；`display()` 给根容器加 `smb-watcher-plus-setting-tab`，说明区用 `smb-watcher-plus-desc`，标题与说明左对齐。
	- 所有设置项的右侧控件区固定 260px、`justify-content:flex-start`；文本输入框 180px、多行输入框 260px、开关自动宽度，输入框和数值左缘对齐。
	- 核对：`node --check` 通过；本机重载 `0.5.2`，`h2` 的 `margin-left`、`padding-left` 均为 0，控件区宽度约 260px，`justify-content=flex-start`。

- **v0.5.3** 左对齐改为对齐卡片文字，短输入框收窄
	- 标题与说明区左 padding 从 0 改为 16px，与设置项卡片内文字（容器 74px + 卡片内边距 16px）对齐，不再贴到容器最左。
	- 右侧控件区 `justify-content: space-between`；短数字输入框由 180px 收到 72px，多行输入框保持 260px，开关固定在最右缘。
	- 核对：本机重载 `0.5.3`，标题与说明左缘等于设置项文字左缘；控件区约 260px，输入框 72px。

- **v0.5.4** 右侧控件改为弹性拉伸
	- 右侧控件区仍固定 260px；`justify-content: flex-start`，输入框 `flex: 1 1 0; width: 100%; min-width: 0` 自动占满剩余宽度，开关 `flex: 0 0 auto`。
	- 有开关的行输入框较短、开关紧随其后；没有开关的行输入框拉满整个右侧区域，左侧边框对齐、右侧边框也对齐；不再用 `space-between` 制造中间大空档，也不写死 72px。
	- 核对：本机重载 `0.5.4`，全库扫描行输入框约 206px、外部改动通知行约 206px、大批量删除保护行约 260px，左缘一致。

- **v0.5.5** 右侧控制区收窄到 120，排除目录单独放宽
	- 常规设置项右侧控件区缩到 120px；短数字输入框 70px、开关 40px、间距 10px 刚好排满，输入框与开关紧挨；无开关行输入框 70px 左对齐。
	- 语言下拉框改为占满 120px 控件区。
	- 排除目录单独在 JS 里给设置行加 `smb-watcher-plus-wide-control`，右侧控件区放宽到 260px，文本域占满；不再强行与普通行左对齐。
	- 核对：本机重载 `0.5.5`，普通行控件区 120px，短输入框 70px；排除目录控件区 260px。

- **v0.5.6** 复审收尾与口径对齐
	- 全库扫描默认间隔由 15 秒改为 60 秒，与设置说明、交接文档一致。
	- 轮询模式文案统一为「文件系统事件不可用」；全库扫描说明改为指出已打开标签页由顶部当前监控方式负责（本地盘文件系统事件、网络卷 1 秒轮询），不再写死 1 秒轮询。
	- `syncFileWatchers` 的网络卷告警改用库挂载根路径，不再带第一个打开文件的完整路径；`watchModeReason` 仍为 `network`。
	- 核对：`node --check main.js` 通过；本机重载后设置页与 `getDebugSnapshot` 读数正常。

- **v0.5.7** 全库扫描默认间隔改 30 秒
	- 全库扫描默认间隔由 60 秒改为 30 秒；`data.json` 当前值同步改为 30；设置说明示例同步改为 30。
	- 全库扫描机制保持批量采集后差集更新：`crawlVault` 先列目录并并发 `adapter.stat` 汇总盘上清单，`diffSnapshots` 生成 created／modified／deleted 路径数组，`fullScan` 再按清单逐个 `reconcile`；扫描覆盖整库，不单独排除已打开文件。
	- 核对：`node --check main.js` 通过；重载后 `fullScanIntervalSec` 读到 30。

- **v0.5.8** 通知按目录分组排版与状态栏死代码清理
	- `buildChangeNotice` 重写：原先把全部路径用顿号串成一行、每条都带完整地址，改成标题一行、当前文件一行、其他文件按所在目录分组，目录一行、组内一行一个文件名；新增 `groupPathsByFolder` 与 `formatGroupedPaths`，删掉 `formatPathList` 与 `otherFilesUpdated` 文案，改用 `otherFilesCount`。截断上限为 6 个目录、每目录 6 个文件，超出写「另有 N 个目录、M 个文件」，库根目录单列「（库根目录）」。
	- 通知文本用 `\n` 换行；Obsidian 的 notice 容器是 `white-space: pre-wrap`，换行照原样显示，不需要拼 HTML。
	- 状态栏在 0.5.0 已移除，`statusBarEl` 只剩恒为 `null` 的赋值与五处 `setStatus` 空调用，一并删掉；改成 `recordSync(kind, count)` 记录最近一次同步的来源、条数与时刻，写进设置页说明区，调试日志打开时同步打一行。
	- 核对：`node --check main.js` 通过；本机重载 0.5.8 后（`plugin:reload` 不重读 `main.js`，要走 `disablePlugin` 再 `enablePlugin`），发 7 条路径的通知，渲染出 13 行分组文本。

- **v0.5.9** 隐藏目录改为可手动纳入
	- 新增设置项 `includedPaths`（默认空）与设置页「手动纳入目录」多行输入框，控件区同排除目录放宽到 260px；`isIgnoredPath(path, excludedPaths, includedPaths)` 先判纳入名单，命中即不跳过，否则照旧跳过点开头目录与排除目录。
	- 说明写清两件事：点开头目录默认全部跳过、只有列在这里的才进对账；两端跑不同版本插件时不要把 `.obsidian/plugins` 列进来，否则旧版本按旧格式写回会覆盖新数据。
	- 依据与场景写进〈不可违反的底线〉；注释插件 `sourceCache` 那类内存缓存的失效不归本插件，记进〈其他事项〉「已知待优化与暂不修复项」。
	- 核对：`node --check main.js` 通过；重载后读设置项与说明区渲染正常。

- **v0.6.0** 外部同步后的光标与视角恢复

	- 动机：reconcile 会重载编辑器，选区落在大块替换范围内时被 change mapping 顶到改动块起点（第 161 行 → 第 96／101 行），`scrollTop` 从 5155 落到 3309，画面乱滚。
	- 改动：新增 `captureEditorSnapshots`、`reconcileWithCursorRestore`、`scheduleEditorRestoreChecks`、`clearEditorRestore`、`tryRestoreEditorState`、`restoreEditorSnapshot` 与模块级 `locatePositionByText`（文字锚点定位、空白区还原，算法照《文档格式标准化.js》的 `locateCursorByText`）；三处 `await this.reconcile(path)` 统一改为 `await this.reconcileWithCursorRestore(path)`；onload 注册 `editor-change` 监听，内容真正换掉时触发恢复；reconcile 之后另挂 5 道定时补查兜底。
	- 口径：选区两端各自按文字锚点找回，`cm.dispatch` 落位不滚屏，目标已在视口不动、不在才 `editor.scrollIntoView({from,to}, true)`。不保存旧 scrollTop、不逐帧钉回。两端都定位到才恢复，任一端找不回就维持编辑器现状。
	- 核对：`node --check main.js` 通过；重载后在 140–170 行加前缀的场景（光标在 161 行 ch 3）：光标恢复到 161 行 ch 4（同一文字），`scrollTop` 5121 不变；跨行选区同样保持；调试日志出现「视角恢复」行。
