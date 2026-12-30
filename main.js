/* SMB Vault Watcher Plus
 * 基于 SMB Vault Watcher 的本地增强版：监控当前打开标签页并同步外部改动。
 * 本地盘优先尝试 fs.watch 事件；网络卷或事件不可用时回落为 1 秒 stat 轮询。
 * 开发记录见同目录《smb-watcher-plus 开发记录.md》。
 * 版本号: 0.6.0
 */
"use strict";

const fs = require("fs");
const { Notice, Plugin, PluginSettingTab, Setting } = require("obsidian");

const LOG_PREFIX = "[smb-watcher-plus]";

const DEFAULT_SETTINGS = {
  fullScanEnabled: true,
  fullScanIntervalSec: 30,
  excludedPaths: [],
  includedPaths: [],
  notifyOnChanges: true,
  notifyIntervalSec: 3,
  massDeleteGuardPct: 9,
  debugLog: false,
  debugLogIntervalSec: 10,
  language: "zh"
};

const LANGUAGE_SETTING_NAME = "界面语言 / Language";
const LANGUAGE_SETTING_DESC =
  "设置页文字使用中文或英文。 / Choose the language used by this settings page.";

const UI_TEXT = {
  zh: {
    introLine: "监听已打开标签页（含后台标签页）的外部改动。",
    watchStatusDesc:
      "插件使用 Obsidian 内置运行环境，不需要另外安装 Python 或 Node。",
    watchModeLabel: "当前打开文件监控：",
    watchModeEvent: "文件系统事件（fs.watch）",
    watchModePolling: "1 秒轮询（文件系统事件不可用）",
    watchModeDetecting: "尚未确定（打开文件后自动检测）",
    eventUnavailable:
      "SMB Vault Watcher Plus：当前网络卷在 Obsidian 内文件系统事件不可用，已改用 1 秒轮询同步打开文件。",
    fullScanInterval: "全库扫描",
    fullScanIntervalDesc:
      "输入框里的秒数就是全库扫描间隔，例如 30 表示每隔 30 秒扫描一次整库并同步外部改动；已打开标签页由顶部的当前监控方式负责（本地盘为文件系统事件，网络卷为 1 秒轮询）。范围 5–600 秒，右侧开关控制是否启用。",
    excludedPaths: "排除目录",
    excludedPathsDesc:
      "全库扫描时跳过的库内相对目录，一行一个；点开头目录（如 .obsidian、.git）始终跳过。",
    includedPaths: "手动纳入目录",
    includedPathsDesc:
      "点开头的目录默认全部跳过，只有写在这里的目录例外，会进全库扫描与对账，一行一个。风险要自己判断：两端跑着不同版本的插件时不要把 .obsidian/plugins 列进来，旧版本会按旧格式写回，把新版本的数据覆盖掉；插件自己的数据文件一般由插件直读磁盘，不需要写在这里。",
    notifyOnChanges: "外部改动通知",
    notifyOnChangesDesc:
      "全库扫描和打开文件轮询的改动共用这个合并间隔，避免连续提示；输入框是两次通知的最小间隔（秒），1–60 秒，右侧开关控制是否通知。",
    massDeleteGuard: "大批量删除保护（%）",
    massDeleteGuardDesc:
      "单轮全库扫描中消失的文件超过此比例时跳过该轮，防止网络挂载断开被误判为全部删除；0 为关闭。",
    debugLog: "调试日志（控制台）",
    debugLogDesc:
      "开启后在控制台输出打开文件列表与同步详情；输入框是日志间隔（秒），1–600 秒，右侧开关控制是否输出。",
    unsupported:
      "SMB Vault Watcher Plus：此 Obsidian 版本未提供 reconcileFile 接口，插件已停用。",
    guard:
      "SMB Vault Watcher Plus：大量文件同时消失，已跳过本轮同步，防止网络挂载断开。",
    scanFailed: "SMB Vault Watcher Plus：全库扫描失败，请查看控制台日志。",
    currentFileUpdated: "当前文件已更新：",
    otherFilesCount: (count) => `其他文件已更新（${count} 个）：`,
    lastSyncLabel: "最近一次同步：",
    lastSyncNone: "最近一次同步：尚未触发",
    syncKind: {
      open: "打开文件",
      scan: "全库扫描",
      guard: "删除保护跳过",
      fail: "扫描失败"
    },
    listMore: (remaining) => ` 等 ${remaining} 个`
  },
  en: {
    introLine: "Watches external changes to open tabs (including background tabs).",
    watchStatusDesc:
      "Uses Obsidian's built-in runtime; no separate Python or Node installation is required.",
    watchModeLabel: "Open-file watcher: ",
    watchModeEvent: "Filesystem events (fs.watch)",
    watchModePolling: "1-second polling (filesystem events unavailable)",
    watchModeDetecting: "Not detected yet (auto-detects after files are opened)",
    eventUnavailable:
      "SMB Vault Watcher Plus: filesystem events are unavailable for this network volume in Obsidian; falling back to 1-second polling for open files.",
    fullScanInterval: "Full vault scan",
    fullScanIntervalDesc:
      "The input is the full-scan interval in seconds: 30 means scan the whole vault every 30 seconds to reconcile external changes. Open tabs are handled by the current watcher shown above (filesystem events on local disks, 1-second polling on network volumes). Range 5–600 seconds; toggle on the right enables it.",
    excludedPaths: "Excluded folders",
    excludedPathsDesc:
      "Vault-relative folders to skip during full scans, one per line; dot-folders (.obsidian, .git) are always skipped.",
    includedPaths: "Manually included folders",
    includedPathsDesc:
      "Dot-folders are skipped by default; only the folders listed here become an exception and take part in full scans and reconciliation, one per line. Judge the risk yourself: do not add .obsidian/plugins while the two machines run different plugin versions, because the older version writes its own format back over the newer data. Plugins usually read their own data files straight from disk and do not need to be listed here.",
    notifyOnChanges: "Notify on external changes",
    notifyOnChangesDesc:
      "Full-scan changes and open-file polling changes share this merge interval to avoid repeated notices; the input is the minimum interval between notices in seconds (1–60), toggle on the right enables notifications.",
    massDeleteGuard: "Mass-deletion guard (%)",
    massDeleteGuardDesc:
      "Skip a full-scan cycle if more than this percentage of known files vanish at once (e.g. the network mount dropped); 0 disables the guard.",
    debugLog: "Debug log (console)",
    debugLogDesc:
      "When enabled, prints the open file list and sync details to the console; the input is the log interval in seconds (1–600), toggle on the right enables it.",
    unsupported:
      "SMB Vault Watcher Plus: this Obsidian version does not expose the reconcileFile API; plugin disabled.",
    guard:
      "SMB Vault Watcher Plus: most vault files vanished at once; skipping sync in case the network mount dropped.",
    scanFailed:
      "SMB Vault Watcher Plus: full vault scan failed; see the console log.",
    currentFileUpdated: "Current file updated: ",
    otherFilesCount: (count) => `Other files updated (${count}):`,
    lastSyncLabel: "Last sync: ",
    lastSyncNone: "Last sync: not yet",
    syncKind: {
      open: "open files",
      scan: "full scan",
      guard: "skipped by deletion guard",
      fail: "scan failed"
    },
    listMore: (remaining) => ` (+${remaining} more)`
  }
};

function uiText(lang) {
  return UI_TEXT[lang] || UI_TEXT.zh;
}

function clampNumber(value, min, max, fallback) {
  if (Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function getReconciler(adapter) {
  if (!adapter || typeof adapter.reconcileFile !== "function") return null;
  return (path) => Promise.resolve(adapter.reconcileFile.call(adapter, path, path));
}

function isIgnoredPath(path, excludedPaths, includedPaths = []) {
  const inList = (list) =>
    Array.isArray(list) && list.some((item) => path === item || path.startsWith(item + "/"));
  if (inList(includedPaths)) return false;
  if (path.split("/").some((part) => part.startsWith("."))) return true;
  return inList(excludedPaths);
}

function pathDepth(path) {
  return path.split("/").length;
}

function isNetworkPath(fullPath) {
  return (
    typeof fullPath === "string" &&
    (fullPath.startsWith("\\\\") || fullPath.startsWith("//"))
  );
}

function isTFile(file) {
  return !!file && typeof file.extension === "string";
}

const BLANK_CHAR_RE = /[ \t\n\r\u3000\u200B]/;
function isBlankChar(c) {
  return !!c && BLANK_CHAR_RE.test(c);
}

function offsetToPosition(text, offset) {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 0;
  let start = 0;
  for (let i = 0; i < clamped; i++) {
    if (text[i] === "\n") {
      line++;
      start = i + 1;
    }
  }
  return { line, ch: clamped - start };
}

/**
 * 外部同步后按文字找回原来的位置（算法照《文档格式标准化.js》的 locateCursorByText）：
 * 改前在光标左右取非空白字符做锚，改后在去空白归一化串里找回来，返回 {line, ch} 或 null。
 * 光标落在空白区（段间空行、行内空格）时，按它在旧空白区里的行段与列，在新空白区还原。
 */
function locatePositionByText(oldText, oldPos, newText) {
  const oldLines = oldText.split("\n");
  const lineIdx = Math.max(0, Math.min(oldPos.line, oldLines.length - 1));
  const oldLine = oldLines[lineIdx] || "";
  const oldCh = Math.max(0, Math.min(oldPos.ch, oldLine.length));
  let oldOffset = 0;
  for (let i = 0; i < lineIdx; i++) oldOffset += oldLines[i].length + 1;
  oldOffset += oldCh;

  let lineLeft = "";
  for (let i = oldCh - 1; i >= 0 && lineLeft.length < 16; i--) {
    if (!isBlankChar(oldLine[i])) lineLeft = oldLine[i] + lineLeft;
  }
  let lineRight = "";
  for (let i = oldCh; i < oldLine.length && lineRight.length < 16; i++) {
    if (!isBlankChar(oldLine[i])) lineRight += oldLine[i];
  }
  let left = "";
  for (let i = oldOffset - 1; i >= 0 && left.length < 16; i--) {
    if (!isBlankChar(oldText[i])) left = oldText[i] + left;
  }
  let right = "";
  for (let i = oldOffset; i < oldText.length && right.length < 16; i++) {
    if (!isBlankChar(oldText[i])) right += oldText[i];
  }
  if (!lineLeft && !lineRight && !left && !right) return null;

  const normPos = [];
  let normStr = "";
  for (let i = 0; i < newText.length; i++) {
    if (!isBlankChar(newText[i])) {
      normPos.push(i);
      normStr += newText[i];
    }
  }

  const guessOff = Math.min(oldOffset, newText.length);
  const findHits = (needle, leftLen) => {
    const out = [];
    if (!needle) return out;
    let p = normStr.indexOf(needle);
    while (p !== -1) {
      out.push({
        pos: leftLen > 0 ? normPos[p + leftLen - 1] + 1 : normPos[p]
      });
      p = normStr.indexOf(needle, p + 1);
    }
    return out;
  };

  const attempts = [
    [lineLeft, lineRight],
    [lineLeft, ""],
    ["", lineRight],
    [lineLeft.slice(-8), ""],
    ["", lineRight.slice(0, 8)],
    [left, right],
    [left, ""],
    ["", right],
    [left.slice(-8), ""],
    ["", right.slice(0, 8)],
    [left.slice(-4), ""],
    ["", right.slice(0, 4)]
  ];
  let bestCand = null;
  for (const [l, r] of attempts) {
    if (!l && !r) continue;
    const needle = l + r;
    const hits = findHits(needle, l.length);
    if (hits.length === 0) continue;
    let cand = hits[0];
    if (hits.length > 1) {
      let bestDist = Infinity;
      for (const h of hits) {
        const d = Math.abs(h.pos - guessOff);
        if (d < bestDist) {
          bestDist = d;
          cand = h;
        }
      }
    }
    const dist = Math.abs(cand.pos - guessOff);
    if (
      !bestCand ||
      needle.length > bestCand.len ||
      (needle.length === bestCand.len && dist < bestCand.dist)
    ) {
      bestCand = { len: needle.length, dist, pos: cand.pos };
    }
  }
  if (!bestCand) return null;

  let targetPos = bestCand.pos;
  let oldBlankStart = oldOffset;
  while (oldBlankStart > 0 && isBlankChar(oldText[oldBlankStart - 1])) oldBlankStart--;
  let oldBlankEnd = oldOffset;
  while (oldBlankEnd < oldText.length && isBlankChar(oldText[oldBlankEnd])) oldBlankEnd++;
  if (oldBlankStart < oldBlankEnd) {
    const oldBlank = oldText.slice(oldBlankStart, oldBlankEnd);
    const d = oldOffset - oldBlankStart;
    let seg = 0;
    let col = 0;
    for (let i = 0; i < d; i++) {
      if (oldBlank[i] === "\n") {
        seg++;
        col = 0;
      } else {
        col++;
      }
    }
    let blankStart = bestCand.pos;
    while (blankStart > 0 && isBlankChar(newText[blankStart - 1])) blankStart--;
    let blankEnd = bestCand.pos;
    while (blankEnd < newText.length && isBlankChar(newText[blankEnd])) blankEnd++;
    if (blankStart < blankEnd) {
      const segs = newText.slice(blankStart, blankEnd).split("\n");
      const segIndex = Math.min(seg, segs.length - 1);
      const colTarget = Math.min(col, segs[segIndex].length);
      let pos = blankStart;
      for (let i = 0; i < segIndex; i++) pos += segs[i].length + 1;
      targetPos = pos + colTarget;
    }
  }
  return offsetToPosition(newText, targetPos);
}

async function crawlVault(adapter, isIgnored, concurrency = 8) {
  const files = new Map();
  const queue = [];
  const folders = ["/"];
  while (folders.length > 0) {
    const folder = folders.shift();
    const listing = await adapter.list(folder);
    for (const childFolder of listing.folders) {
      if (isIgnored(childFolder)) continue;
      files.set(childFolder, { type: "folder", mtime: 0, size: 0 });
      folders.push(childFolder);
    }
    for (const file of listing.files) {
      if (isIgnored(file)) continue;
      queue.push(file);
    }
  }
  let cursor = 0;
  async function worker() {
    while (cursor < queue.length) {
      const path = queue[cursor++];
      const stat = await adapter.stat(path);
      if (stat && stat.type === "file") {
        files.set(path, { type: "file", mtime: stat.mtime, size: stat.size });
      }
    }
  }
  const workers = Array.from(
    { length: Math.max(1, Math.min(concurrency, queue.length)) },
    () => worker()
  );
  await Promise.all(workers);
  return files;
}

function diffSnapshots(disk, belief) {
  const created = [];
  const modified = [];
  const deleted = [];
  for (const [path, diskEntry] of disk) {
    const beliefEntry = belief.get(path);
    if (!beliefEntry) {
      created.push(path);
      continue;
    }
    if (
      diskEntry.type === "file" &&
      beliefEntry.type === "file" &&
      (Math.round(diskEntry.mtime) !== Math.round(beliefEntry.mtime) ||
        diskEntry.size !== beliefEntry.size)
    ) {
      modified.push(path);
    }
  }
  for (const path of belief.keys()) {
    if (!disk.has(path)) deleted.push(path);
  }
  created.sort((a, b) => pathDepth(a) - pathDepth(b) || a.localeCompare(b));
  modified.sort((a, b) => pathDepth(a) - pathDepth(b) || a.localeCompare(b));
  deleted.sort((a, b) => pathDepth(b) - pathDepth(a) || a.localeCompare(b));
  return { created, modified, deleted };
}

function beliefSnapshot(adapterFiles, isIgnored) {
  const belief = new Map();
  for (const [path, entry] of Object.entries(adapterFiles)) {
    if (path === "/" || path === "" || isIgnored(path)) continue;
    if (entry.type === "file") {
      belief.set(path, { type: "file", mtime: entry.mtime ?? 0, size: entry.size ?? 0 });
    } else if (entry.type === "folder") {
      belief.set(path, { type: "folder", mtime: 0, size: 0 });
    }
  }
  return belief;
}

function exceedsDeletionGuard(deletedCount, totalCount, thresholdPct) {
  if (thresholdPct <= 0 || totalCount < 20) return false;
  return (deletedCount / totalCount) * 100 > thresholdPct;
}

function timeStamp() {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function groupPathsByFolder(lang, paths) {
  const groups = new Map();
  for (const path of paths) {
    const cut = path.lastIndexOf("/");
    const folder =
      cut === -1 ? (lang === "en" ? "(vault root)" : "（库根目录）") : path.slice(0, cut);
    const name = cut === -1 ? path : path.slice(cut + 1);
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(name);
  }
  return groups;
}

function formatGroupedPaths(lang, paths, maxFolders = 6, maxFilesPerFolder = 6) {
  const groups = groupPathsByFolder(lang, paths);
  const folderNames = [...groups.keys()];
  const lines = [];
  let listedFiles = 0;
  for (const folder of folderNames.slice(0, maxFolders)) {
    lines.push(`${folder}/`);
    const names = groups.get(folder);
    for (const name of names.slice(0, maxFilesPerFolder)) lines.push(`  ${name}`);
    listedFiles += Math.min(names.length, maxFilesPerFolder);
    if (names.length > maxFilesPerFolder) {
      lines.push(`  ${uiText(lang).listMore(names.length - maxFilesPerFolder)}`);
    }
  }
  if (folderNames.length > maxFolders) {
    const restFolders = folderNames.length - maxFolders;
    const restFiles = paths.length - listedFiles;
    lines.push(
      lang === "en"
        ? `(+${restFolders} folders, ${restFiles} files)`
        : `另有 ${restFolders} 个目录、${restFiles} 个文件`
    );
  }
  return lines;
}

function buildChangeNotice(lang, activePath, changedPaths, extra) {
  const text = uiText(lang);
  const activeChanged = activePath && changedPaths.includes(activePath);
  const otherPaths = changedPaths.filter((path) => path !== activePath);
  const lines = ["SMB Vault Watcher Plus"];
  if (activeChanged) lines.push(`${text.currentFileUpdated}${activePath}`);
  if (otherPaths.length > 0) {
    lines.push(text.otherFilesCount(otherPaths.length));
    lines.push(...formatGroupedPaths(lang, otherPaths));
  }
  if (extra) lines.push(extra);
  return lines.join("\n");
}

class SmbWatcherPlusSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("smb-watcher-plus-setting-tab");
    const text = uiText(this.plugin.settings.language);
    const modeText =
      this.plugin.eventWatchMode === "polling"
        ? text.watchModePolling
        : this.plugin.eventWatchMode === "event"
          ? text.watchModeEvent
          : text.watchModeDetecting;

    containerEl.createEl("h2", { text: "SMB Vault Watcher Plus" });
    const descBlock = containerEl.createDiv({ cls: "smb-watcher-plus-desc" });
    descBlock.createEl("p", { text: text.introLine });
    descBlock.createEl("p", { text: text.watchStatusDesc });
    descBlock.createEl("p", { text: `${text.watchModeLabel}${modeText}` });
    const sync = this.plugin.lastSync;
    descBlock.createEl("p", {
      text: sync
        ? `${text.lastSyncLabel}${text.syncKind[sync.kind] || sync.kind} ${sync.count} · ${sync.at}`
        : text.lastSyncNone
    });

    new Setting(containerEl)
      .setName(LANGUAGE_SETTING_NAME)
      .setDesc(LANGUAGE_SETTING_DESC)
      .addDropdown((dropdown) =>
        dropdown
          .addOption("zh", "中文")
          .addOption("en", "English")
          .setValue(this.plugin.settings.language === "en" ? "en" : "zh")
          .onChange(async (value) => {
            this.plugin.settings.language = value === "en" ? "en" : "zh";
            await this.plugin.saveSettings();
            this.display();
          })
      );

    new Setting(containerEl)
      .setName(text.fullScanInterval)
      .setDesc(text.fullScanIntervalDesc)
      .addText((input) =>
        input
          .setPlaceholder(String(DEFAULT_SETTINGS.fullScanIntervalSec))
          .setValue(String(this.plugin.settings.fullScanIntervalSec))
          .onChange(async (value) => {
            this.plugin.settings.fullScanIntervalSec = clampNumber(
              Number(value),
              5,
              600,
              DEFAULT_SETTINGS.fullScanIntervalSec
            );
            await this.plugin.saveSettings();
          })
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.fullScanEnabled)
          .onChange(async (value) => {
            this.plugin.settings.fullScanEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    const excludedSetting = new Setting(containerEl)
      .setName(text.excludedPaths)
      .setDesc(text.excludedPathsDesc)
      .addTextArea((input) =>
        input
          .setPlaceholder("Attachments\nDaily Notes/Archive")
          .setValue(this.plugin.settings.excludedPaths.join("\n"))
          .onChange(async (value) => {
            this.plugin.settings.excludedPaths = value
              .split("\n")
              .map((line) => line.trim().replace(/^\/+|\/+$/g, ""))
              .filter((line) => line.length > 0);
            await this.plugin.saveSettings();
          })
      );
    excludedSetting.settingEl.addClass("smb-watcher-plus-wide-control");

    const includedSetting = new Setting(containerEl)
      .setName(text.includedPaths)
      .setDesc(text.includedPathsDesc)
      .addTextArea((input) =>
        input
          .setPlaceholder(".tandem-comments")
          .setValue(this.plugin.settings.includedPaths.join("\n"))
          .onChange(async (value) => {
            this.plugin.settings.includedPaths = value
              .split("\n")
              .map((line) => line.trim().replace(/^\/+|\/+$/g, ""))
              .filter((line) => line.length > 0);
            await this.plugin.saveSettings();
          })
      );
    includedSetting.settingEl.addClass("smb-watcher-plus-wide-control");

    new Setting(containerEl)
      .setName(text.notifyOnChanges)
      .setDesc(text.notifyOnChangesDesc)
      .addText((input) =>
        input
          .setPlaceholder(String(DEFAULT_SETTINGS.notifyIntervalSec))
          .setValue(String(this.plugin.settings.notifyIntervalSec))
          .onChange(async (value) => {
            this.plugin.settings.notifyIntervalSec = clampNumber(
              Number(value),
              1,
              60,
              DEFAULT_SETTINGS.notifyIntervalSec
            );
            await this.plugin.saveSettings();
          })
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.notifyOnChanges)
          .onChange(async (value) => {
            this.plugin.settings.notifyOnChanges = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName(text.massDeleteGuard)
      .setDesc(text.massDeleteGuardDesc)
      .addText((input) =>
        input
          .setPlaceholder(String(DEFAULT_SETTINGS.massDeleteGuardPct))
          .setValue(String(this.plugin.settings.massDeleteGuardPct))
          .onChange(async (value) => {
            this.plugin.settings.massDeleteGuardPct = clampNumber(
              Number(value),
              0,
              100,
              DEFAULT_SETTINGS.massDeleteGuardPct
            );
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName(text.debugLog)
      .setDesc(text.debugLogDesc)
      .addText((input) =>
        input
          .setPlaceholder(String(DEFAULT_SETTINGS.debugLogIntervalSec))
          .setValue(String(this.plugin.settings.debugLogIntervalSec))
          .onChange(async (value) => {
            this.plugin.settings.debugLogIntervalSec = clampNumber(
              Number(value),
              1,
              600,
              DEFAULT_SETTINGS.debugLogIntervalSec
            );
            await this.plugin.saveSettings();
          })
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.debugLog)
          .onChange(async (value) => {
            this.plugin.settings.debugLog = value;
            await this.plugin.saveSettings();
          })
      );
  }
}

class SmbWatcherPlusPlugin extends Plugin {
  constructor(app, manifest) {
    super(app, manifest);
    this.settings = { ...DEFAULT_SETTINGS };
    this.reconcile = null;
    this.lastSync = null;
    this.fullScanTimer = null;
    this.debugTimer = null;
    this.openFilePollTimer = null;
    this.eventWatchMode = "unknown";
    this.watchModeReason = "";
    this.modeNoticeShown = false;
    this.scanning = false;
    this.checkingOpenFiles = false;
    this.guardTripped = false;
    this.openFiles = new Map();
    this.lastDiskSignature = new Map();
    this.fileWatchers = new Map();
    this.fileChecking = new Set();
    this.filePendingChecks = new Set();
    this.fileRetryTimers = new Map();
    this.watcherRetryTimers = new Map();
    this.watcherFailures = new Map();
    this.lastNoticeAt = 0;
    this.pendingNoticePaths = new Set();
    this.pendingNoticeTimer = null;
    this.pendingEditorRestores = new Map();
    this.editorRestoreTimers = new Map();
    this.isIgnored = (path) =>
      isIgnoredPath(path, this.settings.excludedPaths, this.settings.includedPaths);
  }

  async onload() {
    await this.loadSettings();
    this.reconcile = getReconciler(this.app.vault.adapter);
    if (!this.reconcile) {
      const text = uiText(this.settings.language);
      new Notice(text.unsupported, 0);
      console.error(`${LOG_PREFIX} vault adapter has no reconcileFile method; disabling.`);
      return;
    }

    this.settingTab = new SmbWatcherPlusSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);

    this.addCommand({
      id: "scan-now",
      name: "立即扫描整个库 / Scan vault now",
      callback: () => void this.fullScan(false)
    });
    this.addCommand({
      id: "scan-now-force",
      name: "立即扫描整个库（忽略大批量删除保护） / Scan vault now (override mass-deletion guard)",
      callback: () => void this.fullScan(true)
    });

    const ws = this.app.workspace;
    const onWorkspaceEvent = (reason) => {
      this.refreshOpenFiles(reason);
      void this.checkOpenFiles(reason);
    };

    this.registerEvent(ws.on("active-leaf-change", () => onWorkspaceEvent("active-leaf-change")));
    this.registerEvent(ws.on("file-open", () => onWorkspaceEvent("file-open")));
    this.registerEvent(ws.on("layout-change", () => onWorkspaceEvent("layout-change")));
    this.registerEvent(ws.on("window-open", () => onWorkspaceEvent("window-open")));
    this.registerEvent(ws.on("window-close", () => onWorkspaceEvent("window-close")));
    this.registerDomEvent(window, "focus", () => onWorkspaceEvent("focus"));
    this.registerDomEvent(document, "visibilitychange", () => {
      if (!document.hidden) onWorkspaceEvent("visibilitychange");
    });

    // reconcile 之后编辑器的内容更新是异步到达的：内容真被换掉时会触发 editor-change，
    // 这里拿它当作「更新已落地」的信号，把同步前记下的光标与视角恢复回去。
    this.registerEvent(
      ws.on("editor-change", (editor, info) => {
        const path = info && info.file && info.file.path;
        if (path) this.tryRestoreEditorState(path);
      })
    );

    this.applySettings();
    this.app.workspace.onLayoutReady(() => {
      this.refreshOpenFiles("layout-ready");
      void this.fullScan(false).then(() => this.checkOpenFiles("layout-ready"));
    });
  }

  onunload() {
    this.clearTimers();
    for (const path of [...this.fileWatchers.keys()]) this.closeFileWatcher(path);
    this.openFiles.clear();
    this.lastDiskSignature.clear();
    this.watcherFailures.clear();
  }

  async loadSettings() {
    this.settings = { ...DEFAULT_SETTINGS, ...(await this.loadData() ?? {}) };
    if (this.settings.language !== "en") this.settings.language = "zh";
    if (!Array.isArray(this.settings.excludedPaths)) this.settings.excludedPaths = [];
    if (!Array.isArray(this.settings.includedPaths)) this.settings.includedPaths = [];
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.applySettings();
  }

  applySettings() {
    this.clearTimers();

    if (this.settings.fullScanEnabled) {
      this.fullScanTimer = window.setInterval(
        () => void this.fullScan(false),
        this.settings.fullScanIntervalSec * 1000
      );
      this.registerInterval(this.fullScanTimer);
    }

    if (this.settings.debugLog) {
      this.refreshOpenFiles("debug-start");
      this.logOpenFiles("调试启动");
      this.debugTimer = window.setInterval(() => {
        this.refreshOpenFiles("debug-timer");
        this.logOpenFiles("定时调试");
      }, this.settings.debugLogIntervalSec * 1000);
      this.registerInterval(this.debugTimer);
    }

    this.refreshOpenFiles("apply-settings");
  }

  clearTimers() {
    if (this.fullScanTimer !== null) {
      window.clearInterval(this.fullScanTimer);
      this.fullScanTimer = null;
    }
    if (this.debugTimer !== null) {
      window.clearInterval(this.debugTimer);
      this.debugTimer = null;
    }
    if (this.openFilePollTimer !== null) {
      window.clearInterval(this.openFilePollTimer);
      this.openFilePollTimer = null;
    }
    if (this.pendingNoticeTimer !== null) {
      window.clearTimeout(this.pendingNoticeTimer);
      this.pendingNoticeTimer = null;
    }
    this.pendingNoticePaths.clear();
    for (const timer of this.fileRetryTimers.values()) window.clearTimeout(timer);
    this.fileRetryTimers.clear();
    for (const timer of this.watcherRetryTimers.values()) window.clearTimeout(timer);
    this.watcherRetryTimers.clear();
    for (const timers of this.editorRestoreTimers.values()) {
      for (const timer of timers) window.clearTimeout(timer);
    }
    this.editorRestoreTimers.clear();
    this.pendingEditorRestores.clear();
  }

  getLeafFile(leaf) {
    const view = leaf && leaf.view;
    const direct = view && view.file;
    if (direct && direct.path) return direct;
    let state = null;
    try {
      state = leaf && leaf.getViewState ? leaf.getViewState() : null;
    } catch (error) {
      return null;
    }
    const path = state && state.state ? state.state.file : null;
    if (!path) return null;
    return this.app.vault.getAbstractFileByPath(path);
  }

  refreshOpenFiles(reason) {
    const next = new Map();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const file = this.getLeafFile(leaf);
      if (!file || !isTFile(file) || this.isIgnored(file.path)) continue;
      let entry = next.get(file.path);
      if (!entry) {
        const current = this.app.vault.getAbstractFileByPath(file.path);
        const resolved = current && isTFile(current) ? current : file;
        entry = { file: resolved, leaves: [] };
        next.set(file.path, entry);
      }
      entry.leaves.push(leaf);
    }
    this.openFiles = next;
    for (const path of [...this.lastDiskSignature.keys()]) {
      if (!next.has(path)) this.lastDiskSignature.delete(path);
    }
    this.syncFileWatchers();
    return next;
  }

  getVaultFullPath(path) {
    const adapter = this.app.vault.adapter;
    if (adapter && typeof adapter.getFullPath === "function") {
      try {
        return adapter.getFullPath(path);
      } catch (error) {
        return null;
      }
    }
    const base = adapter && adapter.basePath;
    if (!base) return null;
    return base.replace(/[\\/]+$/, "") + "\\" + path.replace(/\//g, "\\");
  }

  syncFileWatchers() {
    const paths = new Set(this.openFiles.keys());
    if (this.eventWatchMode === "polling") {
      for (const path of [...this.fileWatchers.keys()]) this.closeFileWatcher(path);
      this.startOpenFilePolling();
      return;
    }
    const adapter = this.app.vault.adapter;
    const vaultRoot = (adapter && adapter.basePath) || this.getVaultFullPath("");
    if (isNetworkPath(vaultRoot)) {
      this.setWatchMode("polling", "network", vaultRoot);
      return;
    }
    let networkPath = "";
    for (const path of paths) {
      const fullPath = this.getVaultFullPath(path);
      if (isNetworkPath(fullPath)) {
        networkPath = vaultRoot || fullPath;
        break;
      }
    }
    if (networkPath) {
      this.setWatchMode("polling", "network", networkPath);
      return;
    }
    for (const path of [...this.fileWatchers.keys()]) {
      if (!paths.has(path)) this.closeFileWatcher(path);
    }
    for (const path of paths) {
      if (!this.fileWatchers.has(path)) this.watchOneFile(path);
    }
  }

  setWatchMode(mode, reason, detail) {
    if (this.eventWatchMode === mode && this.watchModeReason === reason) return;
    this.eventWatchMode = mode;
    this.watchModeReason = reason;
    if (mode === "polling") {
      for (const path of [...this.fileWatchers.keys()]) this.closeFileWatcher(path);
      this.startOpenFilePolling();
      console.warn(
        `${LOG_PREFIX} fs.watch disabled (${reason}${detail ? ": " + detail : ""}); using 1s polling.`
      );
      if (!this.modeNoticeShown) {
        this.modeNoticeShown = true;
        new Notice(uiText(this.settings.language).eventUnavailable, 10000);
      }
    } else {
      this.stopOpenFilePolling();
    }
    if (this.settingTab && typeof this.settingTab.display === "function") {
      this.settingTab.display();
    }
  }

  startOpenFilePolling() {
    if (this.openFilePollTimer !== null) return;
    this.openFilePollTimer = window.setInterval(() => {
      void this.checkOpenFiles("open-file-poll");
    }, 1000);
    this.registerInterval(this.openFilePollTimer);
  }

  stopOpenFilePolling() {
    if (this.openFilePollTimer !== null) {
      window.clearInterval(this.openFilePollTimer);
      this.openFilePollTimer = null;
    }
  }

  handleWatcherFailure(path, error) {
    console.error(`${LOG_PREFIX} fs.watch error for ${path}:`, error);
    const failures = (this.watcherFailures.get(path) || 0) + 1;
    this.watcherFailures.set(path, failures);
    this.closeFileWatcher(path);
    if (failures >= 2) {
      this.setWatchMode(
        "polling",
        "error",
        `${path} (${error?.code || error?.message || "error"})`
      );
      return;
    }
    if (this.openFiles.has(path) && this.eventWatchMode !== "polling") {
      const timer = window.setTimeout(() => {
        this.watcherRetryTimers.delete(path);
        if (this.openFiles.has(path) && this.eventWatchMode !== "polling") {
          this.watchOneFile(path);
        }
      }, 1000);
      this.watcherRetryTimers.set(path, timer);
    }
  }

  watchOneFile(path) {
    if (this.fileWatchers.has(path) || this.eventWatchMode === "polling") return;
    const fullPath = this.getVaultFullPath(path);
    if (!fullPath) {
      console.error(`${LOG_PREFIX} cannot resolve full path for ${path}`);
      return;
    }
    try {
      const watcher = fs.watch(fullPath, { persistent: true }, (eventType, filename) => {
        if (this.settings.debugLog) {
          console.info(
            `${LOG_PREFIX} fs.watch event=${eventType} path=${path} filename=${filename || ""}`
          );
        }
        void this.checkSingleOpenFile(path, `fs-watch:${eventType}`);
      });
      watcher.on("error", (error) => this.handleWatcherFailure(path, error));
      this.fileWatchers.set(path, { watcher, fullPath });
      if (this.eventWatchMode !== "event") {
        this.eventWatchMode = "event";
        this.watchModeReason = "local";
        this.stopOpenFilePolling();
      }
      if (this.settings.debugLog) console.info(`${LOG_PREFIX} fs.watch armed: ${path}`);
    } catch (error) {
      this.handleWatcherFailure(path, error);
    }
  }

  closeFileWatcher(path) {
    const record = this.fileWatchers.get(path);
    if (record && record.watcher) {
      try {
        record.watcher.close();
      } catch (error) {
        // watcher already closed
      }
    }
    this.fileWatchers.delete(path);
    const retry = this.fileRetryTimers.get(path);
    if (retry !== undefined) {
      window.clearTimeout(retry);
      this.fileRetryTimers.delete(path);
    }
    const watcherRetry = this.watcherRetryTimers.get(path);
    if (watcherRetry !== undefined) {
      window.clearTimeout(watcherRetry);
      this.watcherRetryTimers.delete(path);
    }
    this.filePendingChecks.delete(path);
  }

  scheduleFileRetry(path, reason, attempt) {
    const existing = this.fileRetryTimers.get(path);
    if (existing !== undefined) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      this.fileRetryTimers.delete(path);
      if (!this.openFiles.has(path)) return;
      void this.checkSingleOpenFile(path, reason, { retry: attempt });
    }, 200);
    this.fileRetryTimers.set(path, timer);
  }

  captureEditorSnapshots(path) {
    const entry = this.openFiles.get(path);
    if (!entry || !Array.isArray(entry.leaves)) return [];
    const snapshots = [];
    for (const leaf of entry.leaves) {
      const view = leaf && leaf.view;
      const editor = view && view.editor;
      if (!editor) continue;
      let oldText = "";
      try {
        oldText = editor.getValue();
      } catch (error) {
        continue;
      }
      const selections =
        typeof editor.listSelections === "function" ? editor.listSelections() : [];
      const range = selections[0] || null;
      const head = range && range.head ? range.head : editor.getCursor();
      const anchor = range && range.anchor ? range.anchor : head;
      snapshots.push({
        leaf,
        oldText,
        head: { line: head.line, ch: head.ch },
        anchor: { line: anchor.line, ch: anchor.ch }
      });
    }
    return snapshots;
  }

  async reconcileWithCursorRestore(path) {
    const snapshots = this.captureEditorSnapshots(path);
    if (snapshots.length > 0) {
      this.pendingEditorRestores.set(path, { snapshots, at: Date.now() });
    }
    try {
      await this.reconcile(path);
    } catch (error) {
      this.clearEditorRestore(path);
      throw error;
    }
    if (snapshots.length > 0) this.scheduleEditorRestoreChecks(path);
  }

  scheduleEditorRestoreChecks(path) {
    const previous = this.editorRestoreTimers.get(path);
    if (previous) for (const timer of previous) window.clearTimeout(timer);
    const timers = [];
    for (const delay of [200, 500, 900, 1500, 2500]) {
      timers.push(window.setTimeout(() => this.tryRestoreEditorState(path), delay));
    }
    this.editorRestoreTimers.set(path, timers);
  }

  clearEditorRestore(path) {
    this.pendingEditorRestores.delete(path);
    const timers = this.editorRestoreTimers.get(path);
    if (timers) {
      for (const timer of timers) window.clearTimeout(timer);
      this.editorRestoreTimers.delete(path);
    }
  }

  tryRestoreEditorState(path) {
    const pending = this.pendingEditorRestores.get(path);
    if (!pending) return;
    let handled = false;
    for (const snapshot of pending.snapshots) {
      const view = snapshot.leaf && snapshot.leaf.view;
      const editor = view && view.editor;
      if (!editor) continue;
      const newText = editor.getValue();
      if (newText === snapshot.oldText) continue;
      handled = true;
      this.restoreEditorSnapshot(path, snapshot, editor, newText);
    }
    if (handled || Date.now() - pending.at > 8000) this.clearEditorRestore(path);
  }

  restoreEditorSnapshot(path, snapshot, editor, newText) {
    // 选区两端都靠文字锚点找回；哪一端没找到就整条不恢复，维持编辑器现状。
    const head = locatePositionByText(snapshot.oldText, snapshot.head, newText);
    const anchor = locatePositionByText(snapshot.oldText, snapshot.anchor, newText);
    if (!head || !anchor) return;
    const cm = editor.cm;
    if (cm) {
      const doc = cm.state.doc;
      const toOff = (pos) => {
        const line = doc.line(Math.max(1, Math.min(pos.line + 1, doc.lines)));
        return line.from + Math.min(pos.ch, line.length);
      };
      const headOff = toOff(head);
      const anchorOff = toOff(anchor);
      cm.dispatch({ selection: { anchor: anchorOff, head: headOff } });
      let visible = false;
      try {
        const coords = cm.coordsAtPos(headOff);
        const rect = cm.scrollDOM.getBoundingClientRect();
        visible = coords.top >= rect.top && coords.bottom <= rect.bottom;
      } catch (error) {
        visible = false;
      }
      if (!visible) {
        try {
          editor.scrollIntoView({ from: head, to: head }, true);
        } catch (error) {
          // 拿不到滚动视图时就不再滚动
        }
      }
    } else {
      editor.setSelection(anchor, head);
    }
    if (this.settings.debugLog) {
      console.info(
        `${LOG_PREFIX} 视角恢复: ` +
          JSON.stringify({
            path,
            line: head.line + 1,
            ch: head.ch,
            anchorLine: anchor.line + 1,
            anchorCh: anchor.ch
          })
      );
    }
  }

  async checkSingleOpenFile(path, reason, options = {}) {
    if (!this.reconcile) return;
    if (!this.openFiles.has(path)) return;
    if (this.scanning) {
      this.filePendingChecks.add(path);
      return;
    }
    if (this.fileChecking.has(path)) {
      this.filePendingChecks.add(path);
      return;
    }
    const existingRetry = this.fileRetryTimers.get(path);
    if (existingRetry !== undefined) {
      window.clearTimeout(existingRetry);
      this.fileRetryTimers.delete(path);
    }
    this.fileChecking.add(path);
    try {
      const entry = this.openFiles.get(path);
      if (!entry) return;
      let stat = null;
      try {
        stat = await this.app.vault.adapter.stat(path);
      } catch (error) {
        console.error(`${LOG_PREFIX} stat failed for ${path}:`, error);
        return;
      }
      const current = this.app.vault.getAbstractFileByPath(path);
      const file = current && isTFile(current) ? current : entry.file;
      const believed = file?.stat;
      const missing = !stat || stat.type !== "file";
      const prevSize = believed ? believed.size : 0;
      const retry = options.retry || 0;
      const force = options.force || retry >= 10;
      const zeroGap = !missing && stat.size === 0 && prevSize > 0;
      const missingGap = missing && prevSize > 0;
      if (!force && (zeroGap || missingGap)) {
        if (this.settings.debugLog) {
          console.info(
            `${LOG_PREFIX} 延后复查 ${path}: ${missing ? "文件暂时不存在" : "size=0"} retry=${retry + 1}`
          );
        }
        this.scheduleFileRetry(path, reason, retry + 1);
        return;
      }
      const differs =
        missing ||
        !believed ||
        Math.round(stat.mtime) !== Math.round(believed.mtime) ||
        stat.size !== believed.size;
      if (!differs) {
        this.lastDiskSignature.delete(path);
        return;
      }
      const signature = missing
        ? "missing"
        : `${Math.round(stat.mtime)}:${stat.size}`;
      if (this.lastDiskSignature.get(path) === signature) return;
      this.lastDiskSignature.set(path, signature);
      const dirty = entry.leaves.some((leaf) => !!(leaf.view && leaf.view.dirty));
      try {
        await this.reconcileWithCursorRestore(path);
      } catch (error) {
        this.lastDiskSignature.delete(path);
        console.error(`${LOG_PREFIX} reconcile failed for ${path}:`, error);
        return;
      }
      if (this.settings.debugLog) {
        console.info(
          `${LOG_PREFIX} 文件监控同步: ` +
            JSON.stringify({
              trigger: reason,
              active: this.app.workspace.getActiveFile()?.path ?? null,
              changed: [
                {
                  path,
                  dirty,
                  missing,
                  mtime: missing ? null : Math.round(stat.mtime),
                  size: missing ? null : stat.size,
                  trigger: reason
                }
              ]
            })
        );
      }
      this.notifyChanges([path]);
      this.recordSync("open", 1);
    } catch (error) {
      console.error(`${LOG_PREFIX} single file check failed for ${path}:`, error);
    } finally {
      this.fileChecking.delete(path);
      if (this.filePendingChecks.delete(path)) {
        void this.checkSingleOpenFile(path, reason);
      }
    }
  }

  getDebugSnapshot() {
    const activePath = this.app.workspace.getActiveFile()?.path ?? null;
    return {
      active: activePath,
      openCount: this.openFiles.size,
      watcherCount: this.fileWatchers.size,
      watchMode: this.eventWatchMode,
      watchModeReason: this.watchModeReason,
      openFiles: [...this.openFiles.entries()].map(([path, entry]) => ({
        path,
        active: path === activePath,
        dirty: entry.leaves.some((leaf) => !!(leaf.view && leaf.view.dirty)),
        mtime: entry.file?.stat?.mtime ?? null,
        size: entry.file?.stat?.size ?? null
      }))
    };
  }

  logOpenFiles(reason) {
    if (!this.settings.debugLog) return;
    console.info(`${LOG_PREFIX} ${reason}: ` + JSON.stringify(this.getDebugSnapshot()));
  }

  notifyChanges(changedPaths, extra) {
    if (!this.settings.notifyOnChanges || changedPaths.length === 0) return;
    for (const path of changedPaths) this.pendingNoticePaths.add(path);
    const intervalMs = Math.max(1, this.settings.notifyIntervalSec || 1) * 1000;
    const elapsed = Date.now() - this.lastNoticeAt;
    if (elapsed >= intervalMs) {
      this.flushNotice(extra);
    } else if (this.pendingNoticeTimer === null) {
      this.pendingNoticeTimer = window.setTimeout(() => {
        this.pendingNoticeTimer = null;
        this.flushNotice();
      }, intervalMs - elapsed);
    }
  }

  flushNotice(extra) {
    if (!this.settings.notifyOnChanges || this.pendingNoticePaths.size === 0) {
      this.pendingNoticePaths.clear();
      return;
    }
    const activePath = this.app.workspace.getActiveFile()?.path ?? null;
    new Notice(
      buildChangeNotice(
        this.settings.language,
        activePath,
        [...this.pendingNoticePaths],
        extra
      )
    );
    this.pendingNoticePaths.clear();
    this.lastNoticeAt = Date.now();
  }

  getBelief() {
    const adapter = this.app.vault.adapter;
    if (adapter.files && typeof adapter.files === "object") {
      return beliefSnapshot(adapter.files, this.isIgnored);
    }
    const snapshot = new Map();
    for (const af of this.app.vault.getAllLoadedFiles()) {
      if (af.path === "/" || this.isIgnored(af.path)) continue;
      const stat = af.stat;
      snapshot.set(
        af.path,
        stat
          ? { type: "file", mtime: stat.mtime, size: stat.size }
          : { type: "folder", mtime: 0, size: 0 }
      );
    }
    return snapshot;
  }

  async fullScan(overrideGuard) {
    if (this.scanning || this.checkingOpenFiles || !this.reconcile) return false;
    this.scanning = true;
    try {
      const adapter = this.app.vault.adapter;
      const disk = await crawlVault(adapter, this.isIgnored);
      const belief = this.getBelief();
      const diff = diffSnapshots(disk, belief);

      const beliefFileCount = [...belief.values()].filter((entry) => entry.type === "file").length;
      const deletedFileCount = diff.deleted.filter(
        (path) => belief.get(path)?.type === "file"
      ).length;
      if (
        !overrideGuard &&
        exceedsDeletionGuard(
          deletedFileCount,
          beliefFileCount,
          this.settings.massDeleteGuardPct
        )
      ) {
        this.recordSync("guard", 0);
        if (!this.guardTripped) {
          this.guardTripped = true;
          console.warn(
            `${LOG_PREFIX} ${deletedFileCount}/${beliefFileCount} files vanished at once; skipping scan.`
          );
          new Notice(uiText(this.settings.language).guard, 10000);
        }
        return false;
      }
      this.guardTripped = false;

      const changedPaths = [...diff.created, ...diff.modified, ...diff.deleted];
      for (const path of changedPaths) {
        await this.reconcileWithCursorRestore(path);
        if (diff.deleted.includes(path)) {
          this.lastDiskSignature.set(path, "missing");
        } else {
          const stat = disk.get(path);
          if (stat) {
            this.lastDiskSignature.set(
              path,
              `${Math.round(stat.mtime)}:${stat.size}`
            );
          }
        }
      }

      const total = changedPaths.length;
      if (total > 0) {
        if (this.settings.debugLog) {
          console.info(
            `${LOG_PREFIX} 全库扫描同步: ` +
              JSON.stringify({
                added: diff.created.length,
                updated: diff.modified.length,
                removed: diff.deleted.length,
                changed: changedPaths
              })
          );
        }
        this.notifyChanges(changedPaths);
        this.recordSync("scan", total);
      } else {
        this.recordSync("scan", 0);
      }
      return true;
    } catch (error) {
      console.error(`${LOG_PREFIX} full scan failed:`, error);
      new Notice(uiText(this.settings.language).scanFailed, 10000);
      this.recordSync("fail", 0);
      return false;
    } finally {
      this.scanning = false;
      for (const path of [...this.filePendingChecks]) {
        this.filePendingChecks.delete(path);
        if (this.openFiles.has(path)) {
          void this.checkSingleOpenFile(path, "pending-after-scan");
        }
      }
    }
  }

  async checkOpenFiles(reason = "workspace") {
    if (this.checkingOpenFiles || this.scanning || !this.reconcile) return;
    this.checkingOpenFiles = true;
    try {
      this.refreshOpenFiles(reason);
      const entries = [...this.openFiles.entries()];
      if (entries.length === 0) return;

      const adapter = this.app.vault.adapter;
      const probes = await Promise.all(
        entries.map(async ([path, entry]) => {
          try {
            const stat = await adapter.stat(path);
            return { path, entry, stat, error: null };
          } catch (error) {
            return { path, entry, stat: null, error };
          }
        })
      );

      const changed = [];
      for (const probe of probes) {
        if (probe.error) {
          console.error(`${LOG_PREFIX} stat failed for ${probe.path}:`, probe.error);
          continue;
        }
        const { path, entry, stat } = probe;
        const current = this.app.vault.getAbstractFileByPath(path);
        const file = current && isTFile(current) ? current : entry.file;
        const believed = file?.stat;
        const missing = !stat || stat.type !== "file";
        const differs =
          missing ||
          !believed ||
          Math.round(stat.mtime) !== Math.round(believed.mtime) ||
          stat.size !== believed.size;
        if (!differs) {
          this.lastDiskSignature.delete(path);
          continue;
        }
        const zeroGap = !missing && stat.size === 0 && believed && believed.size > 0;
        const missingGap = missing && believed && believed.size > 0;
        if (zeroGap || missingGap) continue;

        const signature = missing
          ? "missing"
          : `${Math.round(stat.mtime)}:${stat.size}`;
        if (this.lastDiskSignature.get(path) === signature) continue;
        this.lastDiskSignature.set(path, signature);

        const dirty = entry.leaves.some((leaf) => !!(leaf.view && leaf.view.dirty));
        try {
          await this.reconcileWithCursorRestore(path);
        } catch (error) {
          this.lastDiskSignature.delete(path);
          console.error(`${LOG_PREFIX} reconcile failed for ${path}:`, error);
          continue;
        }
        changed.push({
          path,
          dirty,
          missing,
          mtime: missing ? null : Math.round(stat.mtime),
          size: missing ? null : stat.size,
          trigger: reason
        });
      }

      if (changed.length > 0) {
        const paths = changed.map((item) => item.path);
        if (this.settings.debugLog) {
          console.info(
            `${LOG_PREFIX} 快检同步外部改动: ` +
              JSON.stringify({
                trigger: reason,
                active: this.app.workspace.getActiveFile()?.path ?? null,
                changed
              })
          );
        }
        this.notifyChanges(paths);
        this.recordSync("open", changed.length);
      }
    } catch (error) {
      console.error(`${LOG_PREFIX} open files check failed:`, error);
    } finally {
      this.checkingOpenFiles = false;
    }
  }

  recordSync(kind, count) {
    this.lastSync = { kind, count, at: timeStamp() };
    if (this.settings.debugLog) {
      const text = uiText(this.settings.language);
      console.info(
        `${LOG_PREFIX} 同步完成：${text.syncKind[kind] || kind} ${count} ${this.lastSync.at}`
      );
    }
    const setting = this.app.setting;
    if (this.settingTab && setting && setting.activeTab && setting.activeTab.id === "smb-watcher-plus") {
      this.settingTab.display();
    }
  }
}

module.exports = {
  __esModule: true,
  default: SmbWatcherPlusPlugin
};
