# SMB Vault Watcher Plus

SMB Vault Watcher Plus 是 [SMB Vault Watcher](https://github.com/moorej2400/obsidian-smb-watcher) 的本地 fork，专给放在网络盘（SMB、NFS 等）上的 Obsidian 库用。另一台机器或外部程序改了磁盘上的文件时，Obsidian 自带的文件监控在网络盘上不可靠，这个插件能及时发现改动并让 Obsidian 重新读取。它只把磁盘上的文件状态交给 Obsidian，不改写笔记内容，也不合并内容。和原版相比，这个版本增加了网络盘定时检查兜底、全部打开标签页监控、同步后的光标与视角恢复、中英双语设置页和通知合并。具体机制与逐条差异见同目录 `smb-watcher-plus 开发记录.md`。

## 安装

把 `main.js`、`manifest.json`、`styles.css` 放进库的 `.obsidian/plugins/smb-watcher-plus/`，在设置 → 第三方插件里启用 **SMB Vault Watcher Plus**。也可以从 Releases 下载对应版本的文件，同上放置。仅支持桌面端，无外部依赖，不需要构建。

## 设置项

| 设置 | 默认值 | <center>说明</center> |
| :---: | :---: | :--- |
| 界面语言 | 中文 | 设置页文字语言，可选中文或英文 |
| 全库扫描 | 开启 | 定时扫描整个库，和磁盘上的文件状态比对 |
| 全库扫描间隔 | 30 秒 | 每隔多少秒扫描一次整个库，范围 5 到 600 秒 |
| 排除目录 | 空 | 扫描整个库时跳过的目录，写库内相对路径，一行一个 |
| 手动纳入目录 | 空 | 默认跳过以点开头的目录；写在这里的目录也会一起同步。两端插件版本不同时不要把 `.obsidian/plugins` 放进来 |
| 外部改动通知 | 开启 | 外部文件改动时是否弹出提示 |
| 通知合并间隔 | 3 秒 | 两次通知的最小间隔，范围 1 到 60 秒 |
| 大批量删除保护 | 9% | 一轮全库扫描里消失的文件超过这个比例时，跳过这一轮扫描，0 为关闭 |
| 调试日志（控制台） | 关闭 | 在 Obsidian 控制台输出监控与同步过程的日志 |
| 调试日志间隔 | 10 秒 | 每隔多少秒向控制台输出一次打开文件状态，范围 1 到 600 秒 |

## 命令

- **立即扫描整个库 / Scan vault now**
- **立即扫描整个库（忽略大批量删除保护） / Scan vault now (override mass-deletion guard)**

## 注意与限制

- 依赖 Obsidian 内部接口 `adapter.reconcileFile`，启动时检测不到会自动停用并提示；升级 Obsidian 后请确认接口仍然存在。
- 隐藏目录（`.obsidian`、`.git` 这类以点开头的目录）默认不参与同步；确实要同步的话，需要在「手动纳入目录」里列出。
- 有些第三方插件会把读过的文件内容存在内存里，之后只看这份内存副本，不再读磁盘；磁盘文件被外部改动后，它们的内存副本还是旧的。本插件只负责让 Obsidian 重新读取磁盘文件，不会刷新这些插件自己内存里的副本，这类插件得自己重新读取磁盘更新内存。
- 文件冲突时，重新载入和合并交给 Obsidian 自己处理，本插件不做内容合并。

## 许可

上游项目 [moorej2400/obsidian-smb-watcher](https://github.com/moorej2400/obsidian-smb-watcher)，作者 Jared Moore，MIT 许可；本 fork 沿用同一许可。
