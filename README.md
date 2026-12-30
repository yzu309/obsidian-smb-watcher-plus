# SMB Vault Watcher Plus

SMB Vault Watcher Plus 是 [SMB Vault Watcher](https://github.com/moorej2400/obsidian-smb-watcher) 的本地 fork，用来让 Obsidian 在网络盘（SMB、NFS 等）共享库上及时发现并同步其他机器或外部程序写入的改动。插件只把磁盘状态交给 Obsidian 自己处理，不写笔记内容，也不做内容合并。

## 它解决什么问题

当库放在网络共享盘上，多台机器同时打开同一个库时，Obsidian 自带的文件监听对网络盘并不可靠：另一台机器改了磁盘上的文件，当前机器的文件树、缓存和打开的编辑器可能一直停在旧内容上。这个插件比较磁盘上的 `mtime` 和 `size` 与 Obsidian 内存里的记录，不一致时调用 `adapter.reconcileFile` 让 Obsidian 重新读取文件。

## 工作方式

### 打开文件监控

- 维护当前打开标签页的列表，包含后台标签页。
- 本地盘优先使用 `fs.watch`，监听打开文件的 `change` 与 `rename`。
- 网络卷在 Obsidian 的 Electron 进程里可能不支持 `fs.watch`，检测到网络路径或监听连续失败两次时，切换到每个打开文件 1 秒一次的 `adapter.stat` 轮询。
- 同一文件的检查会合并，整份写回中间出现 `size=0` 或文件暂时查不到时，200ms 后复查，最多 10 次。
- 工作区事件（切换标签、打开文件、窗口重新获得焦点等）会额外补查一次。

### 全库扫描

- 按设定间隔扫描整个库，默认 30 秒。
- 先批量列出目录并并发 `stat` 生成磁盘快照，再与 Obsidian 内存快照做差集，得到新增、修改、删除的路径列表，最后逐条调用 `reconcileFile`。
- 单轮中大量文件同时消失时触发大批量删除保护，默认 9%，防止网络挂载断开被误判成全部删除；可以用命令忽略保护手动扫描。

### 通知与设置

- 外部改动会弹出通知，区分「当前文件已更新」与「其他文件已更新」，连续改动按最小间隔合并。
- 设置页支持中文和英文，默认中文。
- 调试日志开关可以每若干秒在 Obsidian 控制台输出当前打开文件列表和同步详情，不写日志文件。

## 与原版的差异

- 修复打开文件快检对 `TFile` 的判断：issue #1 的示例补丁里写了 `file.type === "file"`，但 Obsidian 的 `TFile` 没有 `.type` 属性，照着写会跳过全部文件；本 fork 改用 `typeof file.extension === "string"`。
- 打开文件快检覆盖全部打开标签页，包括后台标签页；关闭或切换标签后会同步刷新监听器。
- 增加网络卷事件不可用时的 1 秒轮询兜底、事件连续失败两次熔断、`size=0` 与暂时缺失的延后复查。
- 增加中英双语设置页、通知合并间隔、当前文件与其他文件区分通知、扫描失败通知、控制台调试日志开关。
- 设置页精简并统一布局，移除状态栏指示设置。

以上部分能力原版已有（全库扫描、大批量删除保护、`reconcileFile` 探测），本 fork 保留并在其上调整。

## 安装

手动安装（桌面端）：

1. 把 `main.js`、`manifest.json`、`styles.css` 放进库目录下的 `.obsidian/plugins/smb-watcher-plus/`。
2. 在 Obsidian 设置中打开「第三方插件」，启用 **SMB Vault Watcher Plus**。

插件使用 Obsidian 内置的 Electron/Node 运行环境，不需要另外安装 Python 或 Node，不需要构建步骤。

## 设置项

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| 界面语言 / Language | 中文 | 设置页文字语言 |
| 全库扫描 | 开启 | 是否启用整库定时扫描 |
| 全库扫描间隔 | 30 秒 | 范围 5 到 600 秒 |
| 排除目录 | 空 | 全库扫描跳过的库内相对目录，一行一个；点开头目录始终跳过 |
| 外部改动通知 | 开启 | 是否弹外部改动通知 |
| 通知合并间隔 | 3 秒 | 两次通知的最小间隔，范围 1 到 60 秒 |
| 大批量删除保护 | 9% | 单轮消失文件超过比例时跳过整轮，0 为关闭 |
| 调试日志（控制台） | 关闭 | 输出打开文件列表与同步详情 |
| 调试日志间隔 | 10 秒 | 范围 1 到 600 秒 |

## 命令

- **立即扫描整个库**
- **立即扫描整个库（忽略大批量删除保护）**

## 注意与限制

- `adapter.reconcileFile` 是 Obsidian 的内部接口，插件启动时检测不到会禁用自身并弹出提示；升级 Obsidian 后请确认接口仍然存在。
- 网络卷是否支持 `fs.watch` 取决于运行 Obsidian 的 Electron/Node 环境；当前在 Windows Obsidian Electron 环境里对 SMB UNC 路径会报 `UNKNOWN:-4094`，因此网络卷走 1 秒轮询。独立 Node 进程的结果不能直接代表插件进程。
- 悬浮编辑器（如 hover-editor）不属于普通标签页，不保证被打开文件监控覆盖，仍依赖全库扫描兜底。
- 插件不做内容合并，冲突文件的重新载入和合并由 Obsidian 自己处理。
- 仅支持桌面端。

## 开发

`main.js` 是可读的单文件 CommonJS，直接修改后运行 `node --check main.js` 检查语法；没有 TypeScript 源码与构建步骤。维护细节和历史改动记录见同目录的 `smb-watcher-plus 开发记录.md`。

上游项目：[moorej2400/obsidian-smb-watcher](https://github.com/moorej2400/obsidian-smb-watcher)
