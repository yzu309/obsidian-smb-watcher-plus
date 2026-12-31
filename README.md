# SMB Vault Watcher Plus

SMB Vault Watcher Plus 是 [SMB Vault Watcher](https://github.com/moorej2400/obsidian-smb-watcher) 的本地 fork，给放在网络盘（SMB、NFS 等）上的 Obsidian 库用：另一台机器或外部程序改了磁盘文件，插件及时发现并让 Obsidian 重新读取，补上自带文件监听在网络盘上不可靠的缺口。插件只把磁盘状态交给 Obsidian，不写笔记内容，也不做内容合并。与原版相比增加了网络卷轮询兜底、全部标签页监控、同步后的光标与视角恢复、中英双语设置页与通知合并；机制与逐条差异见同目录 `smb-watcher-plus 开发记录.md`。

## 安装

把 `main.js`、`manifest.json`、`styles.css` 放进库的 `.obsidian/plugins/smb-watcher-plus/`，在设置 → 第三方插件里启用 **SMB Vault Watcher Plus**。也可以从 Releases 下载对应版本的文件，同上放置。仅支持桌面端，无外部依赖，不需要构建。

## 设置项

| 设置 | 默认值 | <center>说明</center> |
| :---: | :---: | :--- |
| 界面语言 | 中文 | 设置页文字语言，支持中文与英文 |
| 全库扫描 | 开启 | 定时扫描整库比对磁盘状态 |
| 全库扫描间隔 | 30 秒 | 决定每隔多少秒扫描一次整库，范围 5 到 600 秒 |
| 排除目录 | 空 | 全库扫描跳过的库内相对目录，一行写一个 |
| 手动纳入目录 | 空 | 以点开头的目录默认跳过，列在这里的才参与同步；两端插件版本不同时不要把 `.obsidian/plugins` 放进来 |
| 外部改动通知 | 开启 | 是否弹出外部改动通知 |
| 通知合并间隔 | 3 秒 | 两次通知的最小间隔，范围 1 到 60 秒 |
| 大批量删除保护 | 9% | 单轮全库扫描消失文件占比超过该比例时跳过整轮，0 为关闭 |
| 调试日志（控制台） | 关闭 | 在 Obsidian 控制台输出监控与同步详情 |
| 调试日志间隔 | 10 秒 | 每隔多少秒向控制台输出一次打开文件状态，范围 1 到 600 秒 |

## 命令

- **立即扫描整个库 / Scan vault now**
- **立即扫描整个库（忽略大批量删除保护） / Scan vault now (override mass-deletion guard)**

## 注意与限制

- 依赖 Obsidian 内部接口 `adapter.reconcileFile`，启动时检测不到会自我禁用并弹提示；升级 Obsidian 后请确认接口仍然存在。
- 隐藏目录（`.obsidian`、`.git` 这类点开头目录）默认不参与同步；确实要同步的在「手动纳入目录」里列出。
- 把数据读进内存缓存的第三方插件不会重读外部改动，本插件无法代它失效缓存。
- 不做内容合并，冲突文件的重新载入与合并由 Obsidian 自己处理。

## 许可

上游项目 [moorej2400/obsidian-smb-watcher](https://github.com/moorej2400/obsidian-smb-watcher)，作者 Jared Moore，MIT 许可；本 fork 沿用同一许可。
