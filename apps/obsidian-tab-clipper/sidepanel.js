import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  getSettingsStatus,
  loadSettings,
  saveSettings,
} from './storage.js';
import { executeTabJump, executeTabMove, getTabWindowSummary } from './tab-mover.js';
import {
  buildTodayDfbNotePath,
  getDefaultNewNoteFileName,
  getDefaultSearchQuery,
  getTodayDfbDirPath,
  getTodayJstIsoDate,
  normalizeCustomNoteFileName,
} from './date-path.js';
import {
  buildHtmlCard,
  buildNewNoteMarkdown,
  insertCardIntoMarkdown,
  resolveThumbnailUrl,
} from './card-formatter.js';
import { extractActiveTabPageInfo } from './page-extractor.js';
import { summarizePageWithGemini } from './gemini-api.js';
import {
  fetchVaultMarkdownTree,
  listDirectoryMarkdownFiles,
  saveCardToGitHubFile,
} from './github-api.js';
import {
  addPathToVaultTreeCache,
  extractFileName,
  loadVaultTreeCache,
  saveVaultTreeCache,
  searchHybridVaultFiles,
} from './vault-search.js';

const PENDING_FOCUS_KEY = 'pendingFocusRequest';
const PENDING_FOCUS_TTL_MS = 5000;

let currentWindowId = null;
let backgroundPort = null;
let reconnectTimerId = null;
let refreshTimerId = null;
let lastHandledRequestId = null;
let isUnloading = false;
let justFocusedTabInput = false;
let justFocusedSearchInput = false;

// 機能② 状態管理
let currentSettings = { ...DEFAULT_SETTINGS };
let todayDfbPaths = [];
let cachedVaultPaths = [];
let vaultCacheUpdatedAt = null;
let currentSearchResults = [];
let selectedResultIndex = 0;
let isClipping = false;
let isLoadingToday = false;
let isRefreshingTree = false;
let todaySyncRequestSeq = 0;

// DOM 要素（機能①）
const tabPositionSummaryEl = document.getElementById('tab-position-summary');
const tabPinnedSummaryEl = document.getElementById('tab-pinned-summary');
const tabPositionInputEl = document.getElementById('tab-position-input');
const insertTabBtnEl = document.getElementById('insert-tab-btn');
const swapTabBtnEl = document.getElementById('swap-tab-btn');
const jumpTabBtnEl = document.getElementById('jump-tab-btn');
const tabMoverStatusEl = document.getElementById('tab-mover-status');
const tabListEl = document.getElementById('tab-list');
const copyShortcutsUrlBtnEl = document.getElementById('copy-shortcuts-url-btn');

// DOM 要素（機能②）
const obsidianSearchInputEl = document.getElementById('obsidian-search-input');
const refreshVaultCacheBtnEl = document.getElementById('refresh-vault-cache-btn');
const vaultCacheMetaEl = document.getElementById('vault-cache-meta');
const vaultTodayMetaEl = document.getElementById('vault-today-meta');
const vaultResultsListEl = document.getElementById('vault-results-list');
const createDefaultNoteBtnEl = document.getElementById('create-default-note-btn');
const defaultNewNoteLabelEl = document.getElementById('default-new-note-label');
const customNewNoteInputEl = document.getElementById('custom-new-note-input');
const createCustomNoteBtnEl = document.getElementById('create-custom-note-btn');
const clipStatusBannerEl = document.getElementById('clip-status-banner');
const clipStatusTextEl = document.getElementById('clip-status-text');
const clipResultLinkEl = document.getElementById('clip-result-link');

// DOM 要素（設定モーダル）
const headerSettingsBadgeEl = document.getElementById('header-settings-badge');
const modalSettingsBadgeEl = document.getElementById('modal-settings-badge');
const openSettingsBtnEl = document.getElementById('open-settings-btn');
const closeSettingsBtnEl = document.getElementById('close-settings-btn');
const settingsModalEl = document.getElementById('settings-modal');
const settingsFormEl = document.getElementById('settings-form');
const settingsSaveStatusEl = document.getElementById('settings-save-status');

const settingInputs = {
  githubPat: document.getElementById('setting-github-pat'),
  githubRepo: document.getElementById('setting-github-repo'),
  githubBranch: document.getElementById('setting-github-branch'),
  geminiApiKey: document.getElementById('setting-gemini-key'),
  geminiModel: document.getElementById('setting-gemini-model'),
};

const settingFieldBadges = {
  githubPat: document.getElementById('status-github-pat'),
  githubRepo: document.getElementById('status-github-repo'),
  githubBranch: document.getElementById('status-github-branch'),
  geminiApiKey: document.getElementById('status-gemini-key'),
  geminiModel: document.getElementById('status-gemini-model'),
};

function setStatusBanner(element, message, tone = 'info') {
  element.textContent = message;
  element.dataset.tone = tone;
}

function setClipStatus(message, tone = 'info', linkUrl = null) {
  clipStatusTextEl.textContent = message;
  clipStatusBannerEl.dataset.tone = tone;
  if (linkUrl) {
    clipResultLinkEl.href = linkUrl;
    clipResultLinkEl.hidden = false;
  } else {
    clipResultLinkEl.removeAttribute('href');
    clipResultLinkEl.hidden = true;
  }
}

function updateBadge(element, text, variant = 'default') {
  element.textContent = text;
  element.className = 'badge';
  if (variant === 'success') {
    element.classList.add('badge-success');
  } else if (variant === 'warning') {
    element.classList.add('badge-warning');
  }
}

function setClippingBusy(busy) {
  isClipping = busy;
  createDefaultNoteBtnEl.disabled = busy;
  createCustomNoteBtnEl.disabled = busy;
  refreshVaultCacheBtnEl.disabled = busy || isRefreshingTree;
}

function updateTodayLabels() {
  defaultNewNoteLabelEl.textContent = getDefaultNewNoteFileName();
}

function focusTargetElement(target, requestId = null) {
  if (requestId && requestId === lastHandledRequestId) {
    return;
  }
  if (requestId) {
    lastHandledRequestId = requestId;
  }

  // 設定モーダルが開いている場合は閉じて即入力できるようにする
  if (!settingsModalEl.hidden) {
    closeSettingsModal();
  }

  window.focus();

  if (target === 'tab-mover') {
    tabPositionInputEl.focus();
    requestAnimationFrame(() => {
      tabPositionInputEl.focus();
      tabPositionInputEl.select();
    });
    return;
  }

  if (target === 'obsidian-search') {
    updateTodayLabels();
    if (!obsidianSearchInputEl.value.trim()) {
      obsidianSearchInputEl.value = getDefaultSearchQuery();
    }
    renderSearchResults();
    syncTodayDfbRealtime();
    obsidianSearchInputEl.focus();
    requestAnimationFrame(() => {
      obsidianSearchInputEl.focus();
      obsidianSearchInputEl.select();
    });
  }
}

async function consumePendingFocus() {
  if (!chrome.storage?.session) {
    return;
  }

  try {
    const data = await chrome.storage.session.get(PENDING_FOCUS_KEY);
    const pending = data?.[PENDING_FOCUS_KEY];
    if (!pending) {
      return;
    }

    const isFresh =
      typeof pending.timestamp === 'number' &&
      Date.now() - pending.timestamp <= PENDING_FOCUS_TTL_MS;
    const isSameWindow =
      currentWindowId == null ||
      pending.windowId == null ||
      pending.windowId === currentWindowId;

    if (isFresh && isSameWindow) {
      await chrome.storage.session.remove(PENDING_FOCUS_KEY);
      focusTargetElement(pending.target, pending.requestId);
    } else if (!isFresh) {
      await chrome.storage.session.remove(PENDING_FOCUS_KEY);
    }
  } catch {
    // フォーカス補助の失敗はメイン機能を阻害しない
  }
}

function connectToBackground() {
  if (!chrome.runtime?.id || currentWindowId == null) {
    return;
  }

  if (reconnectTimerId != null) {
    clearTimeout(reconnectTimerId);
    reconnectTimerId = null;
  }

  try {
    const port = chrome.runtime.connect({ name: 'sidepanel' });
    backgroundPort = port;

    port.postMessage({
      type: 'SIDEPANEL_HELLO',
      windowId: currentWindowId,
    });

    port.onMessage.addListener((message) => {
      if (message?.type === 'CLOSE_SIDEPANEL') {
        isUnloading = true;
        window.close();
        return;
      }

      if (message?.type === 'FOCUS_TARGET') {
        if (chrome.storage?.session) {
          chrome.storage.session.remove(PENDING_FOCUS_KEY).catch(() => {});
        }
        focusTargetElement(message.target, message.requestId);
      }
    });

    port.onDisconnect.addListener(() => {
      if (backgroundPort === port) {
        backgroundPort = null;
      }
      // Service Worker のアイドル終了後に再接続して開閉状態を正確に維持する
      if (!isUnloading && !document.hidden && chrome.runtime?.id) {
        reconnectTimerId = setTimeout(connectToBackground, 200);
      }
    });
  } catch {
    backgroundPort = null;
  }
}

/* ============================================================================
 * 機能①：タブの番号指定移動
 * ========================================================================== */

async function refreshTabState({ syncInputIfEmpty = false } = {}) {
  try {
    const queryFilter =
      currentWindowId != null ? { windowId: currentWindowId } : { currentWindow: true };
    const tabs = await chrome.tabs.query(queryFilter);
    const summary = getTabWindowSummary(tabs);

    if (summary.currentPosition != null) {
      tabPositionSummaryEl.textContent = `現在 ${summary.currentPosition} 番目 / 全 ${summary.totalCount} タブ`;
    } else {
      tabPositionSummaryEl.textContent = `全 ${summary.totalCount} タブ`;
    }

    if (summary.pinnedCount > 0) {
      if (summary.minMovablePosition != null) {
        tabPinnedSummaryEl.textContent = `ピン留め ${summary.pinnedCount} 件（移動可: ${summary.minMovablePosition}〜${summary.maxMovablePosition}）`;
      } else {
        tabPinnedSummaryEl.textContent = `全タブがピン留め保護中`;
      }
    } else {
      tabPinnedSummaryEl.textContent = summary.totalCount > 0 ? `移動可: 1〜${summary.totalCount}` : '';
    }

    if (syncInputIfEmpty && !tabPositionInputEl.value && summary.currentPosition != null) {
      tabPositionInputEl.value = String(summary.currentPosition);
    }

    renderTabList(summary.sortedTabs, summary.activeTab?.id ?? null);
  } catch {
    tabPositionSummaryEl.textContent = 'タブ情報を取得できませんでした';
    tabPinnedSummaryEl.textContent = '';
  }
}

function renderTabList(sortedTabs, activeTabId) {
  const fragment = document.createDocumentFragment();
  let activeRowEl = null;

  for (const tab of sortedTabs) {
    const li = document.createElement('li');
    li.className = 'tab-item';
    if (tab.id === activeTabId) {
      li.classList.add('is-active');
      activeRowEl = li;
    }
    if (tab.pinned) {
      li.classList.add('is-pinned');
    }

    const position = tab.index + 1;
    li.dataset.position = String(position);
    li.title = `${position}番目: ${tab.title || '(無題)'}`;

    const numSpan = document.createElement('span');
    numSpan.className = 'tab-num';
    numSpan.textContent = String(position);
    li.appendChild(numSpan);

    if (tab.pinned) {
      const pinSpan = document.createElement('span');
      pinSpan.className = 'tab-pin-tag';
      pinSpan.textContent = 'PIN';
      li.appendChild(pinSpan);
    }

    const titleSpan = document.createElement('span');
    titleSpan.className = 'tab-title';
    titleSpan.textContent = tab.title || '(無題)';
    li.appendChild(titleSpan);

    li.addEventListener('click', () => {
      tabPositionInputEl.value = String(position);
      tabPositionInputEl.focus();
      tabPositionInputEl.select();
    });

    fragment.appendChild(li);
  }

  tabListEl.replaceChildren(fragment);

  if (activeRowEl) {
    activeRowEl.scrollIntoView({ block: 'nearest' });
  }
}

function scheduleTabRefresh() {
  if (refreshTimerId != null) {
    clearTimeout(refreshTimerId);
  }
  refreshTimerId = setTimeout(() => {
    refreshTimerId = null;
    refreshTabState();
  }, 40);
}

async function handleTabMove(mode) {
  const result = await executeTabMove({
    rawInput: tabPositionInputEl.value,
    mode,
    windowId: currentWindowId,
  });

  if (!result.ok) {
    const tone = result.code === 'PINNED_ACTIVE_TAB' ? 'warning' : 'error';
    setStatusBanner(tabMoverStatusEl, result.message, tone);
    tabPositionInputEl.focus();
    tabPositionInputEl.select();
    return;
  }

  const tone = result.clampedReason || result.noop ? 'warning' : 'success';
  setStatusBanner(tabMoverStatusEl, result.message, tone);
  await refreshTabState();

  if (typeof result.toPosition === 'number') {
    tabPositionInputEl.value = String(result.toPosition);
  }
  tabPositionInputEl.focus();
  tabPositionInputEl.select();
}

async function handleTabJump() {
  const result = await executeTabJump({
    rawInput: tabPositionInputEl.value,
    windowId: currentWindowId,
  });

  if (!result.ok) {
    setStatusBanner(tabMoverStatusEl, result.message, 'error');
    tabPositionInputEl.focus();
    tabPositionInputEl.select();
    return;
  }

  const tone = result.clampedReason || result.noop ? 'warning' : 'success';
  setStatusBanner(tabMoverStatusEl, result.message, tone);
  await refreshTabState();

  if (typeof result.toPosition === 'number') {
    tabPositionInputEl.value = String(result.toPosition);
  }
  tabPositionInputEl.focus();
  tabPositionInputEl.select();
}

/* ============================================================================
 * 機能②：2段階ハイブリッド検索・AI要約カード化・GitHub直接追記
 * ========================================================================== */

function hasGitHubConfig() {
  return Boolean(currentSettings.githubPat && currentSettings.githubRepo);
}

function hasFullClipConfig() {
  return Boolean(
    currentSettings.githubPat &&
      currentSettings.githubRepo &&
      currentSettings.geminiApiKey &&
      currentSettings.geminiModel
  );
}

function formatShortTime(timestamp) {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function updateVaultMetaLabels() {
  if (!hasGitHubConfig()) {
    vaultCacheMetaEl.textContent = '設定画面で GitHub PAT・リポジトリを保存してください';
    vaultTodayMetaEl.textContent = '';
    return;
  }

  if (isRefreshingTree) {
    vaultCacheMetaEl.textContent = '全体キャッシュ取得中...';
  } else if (vaultCacheUpdatedAt) {
    vaultCacheMetaEl.textContent = `全体キャッシュ: ${cachedVaultPaths.length}件 (${formatShortTime(vaultCacheUpdatedAt)})`;
  } else {
    vaultCacheMetaEl.textContent = '全体キャッシュ未取得（更新ボタンで取得）';
  }

  if (isLoadingToday) {
    vaultTodayMetaEl.textContent = '当日DFB同期中...';
  } else {
    vaultTodayMetaEl.textContent = `当日DFB: ${todayDfbPaths.length}件`;
  }
}

async function syncTodayDfbRealtime() {
  if (!hasGitHubConfig()) {
    todayDfbPaths = [];
    updateVaultMetaLabels();
    renderSearchResults();
    return;
  }

  const seq = ++todaySyncRequestSeq;
  isLoadingToday = true;
  updateVaultMetaLabels();

  try {
    const dirPath = getTodayDfbDirPath();
    const paths = await listDirectoryMarkdownFiles({
      pat: currentSettings.githubPat,
      repo: currentSettings.githubRepo,
      branch: currentSettings.githubBranch || 'main',
      dirPath,
    });
    if (seq !== todaySyncRequestSeq) {
      return;
    }
    todayDfbPaths = paths;
  } catch (err) {
    if (seq !== todaySyncRequestSeq) {
      return;
    }
    setClipStatus(err?.message || '当日DFBフォルダの取得に失敗しました。', 'warning');
  } finally {
    if (seq === todaySyncRequestSeq) {
      isLoadingToday = false;
      updateVaultMetaLabels();
      renderSearchResults();
    }
  }
}

async function refreshVaultTreeCacheFromGitHub({ silent = false } = {}) {
  if (!hasGitHubConfig()) {
    if (!silent) {
      setClipStatus('先に設定画面で GitHub PAT と対象リポジトリを保存してください。', 'warning');
    }
    return;
  }

  if (isRefreshingTree) {
    return;
  }

  isRefreshingTree = true;
  refreshVaultCacheBtnEl.disabled = true;
  updateVaultMetaLabels();

  try {
    const tree = await fetchVaultMarkdownTree({
      pat: currentSettings.githubPat,
      repo: currentSettings.githubRepo,
      branch: currentSettings.githubBranch || 'main',
    });

    const saved = await saveVaultTreeCache({
      repo: currentSettings.githubRepo,
      branch: currentSettings.githubBranch || 'main',
      paths: tree.paths,
      truncated: tree.truncated,
    });

    cachedVaultPaths = saved.paths;
    vaultCacheUpdatedAt = saved.updatedAt;

    if (!silent) {
      const note = tree.truncated ? '（一部省略あり）' : '';
      setClipStatus(`全体キャッシュを更新しました（${saved.paths.length}件${note}）。`, 'success');
    }
  } catch (err) {
    if (!silent) {
      setClipStatus(err?.message || '全体キャッシュの更新に失敗しました。', 'error');
    }
  } finally {
    isRefreshingTree = false;
    refreshVaultCacheBtnEl.disabled = isClipping;
    updateVaultMetaLabels();
    renderSearchResults();
  }
}

async function initializeVaultSearchData() {
  updateTodayLabels();

  if (!hasGitHubConfig()) {
    cachedVaultPaths = [];
    todayDfbPaths = [];
    vaultCacheUpdatedAt = null;
    updateVaultMetaLabels();
    renderSearchResults();
    return;
  }

  const cache = await loadVaultTreeCache({
    repo: currentSettings.githubRepo,
    branch: currentSettings.githubBranch || 'main',
  });

  if (cache) {
    cachedVaultPaths = cache.paths;
    vaultCacheUpdatedAt = cache.updatedAt;
    updateVaultMetaLabels();
    renderSearchResults();
  }

  // 当日DFBフォルダは毎回リアルタイム取得
  const tasks = [syncTodayDfbRealtime()];
  // キャッシュ未取得の場合のみ初回自動取得
  if (!cache) {
    tasks.push(refreshVaultTreeCacheFromGitHub({ silent: true }));
  }
  await Promise.all(tasks);
}

function renderSearchResults() {
  const results = searchHybridVaultFiles({
    query: obsidianSearchInputEl.value,
    todayPaths: todayDfbPaths,
    cachedPaths: cachedVaultPaths,
    todayDirPath: getTodayDfbDirPath(),
    limit: 30,
  });

  currentSearchResults = results;
  if (selectedResultIndex >= results.length) {
    selectedResultIndex = Math.max(0, results.length - 1);
  }

  const fragment = document.createDocumentFragment();

  if (results.length === 0) {
    const emptyLi = document.createElement('li');
    emptyLi.className = 'vault-result-empty';
    emptyLi.textContent = hasGitHubConfig()
      ? '一致するノートがありません。Enter または下のボタンで当日フォルダに新規作成できます。'
      : '設定画面から GitHub / Gemini を設定するとノート候補が表示されます。';
    fragment.appendChild(emptyLi);
    vaultResultsListEl.replaceChildren(fragment);
    return;
  }

  let selectedEl = null;

  results.forEach((item, index) => {
    const li = document.createElement('li');
    li.className = 'vault-result-item';
    if (index === selectedResultIndex) {
      li.classList.add('is-selected');
      selectedEl = li;
    }
    li.title = item.path;

    const mainRow = document.createElement('div');
    mainRow.className = 'vault-result-main';

    if (item.isToday) {
      const tag = document.createElement('span');
      tag.className = 'badge badge-success';
      tag.textContent = '当日';
      mainRow.appendChild(tag);
    }

    const nameSpan = document.createElement('span');
    nameSpan.className = 'vault-result-name';
    nameSpan.textContent = item.fileName;
    mainRow.appendChild(nameSpan);

    const folderSpan = document.createElement('span');
    folderSpan.className = 'vault-result-folder';
    folderSpan.textContent = item.folderLabel;

    li.appendChild(mainRow);
    li.appendChild(folderSpan);

    li.addEventListener('click', () => {
      selectedResultIndex = index;
      updateResultSelectionVisual();
      runNoTimeClipPipeline({ targetFilePath: item.path, createMode: 'existing' });
    });

    fragment.appendChild(li);
  });

  vaultResultsListEl.replaceChildren(fragment);

  if (selectedEl) {
    selectedEl.scrollIntoView({ block: 'nearest' });
  }
}

function updateResultSelectionVisual() {
  const items = vaultResultsListEl.querySelectorAll('.vault-result-item');
  items.forEach((el, idx) => {
    const active = idx === selectedResultIndex;
    el.classList.toggle('is-selected', active);
    if (active) {
      el.scrollIntoView({ block: 'nearest' });
    }
  });
}

/**
 * ノータイム保存（3秒ルール）の一気通貫パイプライン:
 * 本文/OGP取得 → Gemini API要約 → 3段階サムネ決定 → 1行HTMLカード生成 → GitHub Push
 * @param {{ targetFilePath: string, createMode: 'existing' | 'new-default' | 'new-custom' }} params
 */
async function runNoTimeClipPipeline({ targetFilePath, createMode }) {
  if (isClipping) {
    return;
  }

  if (!hasFullClipConfig()) {
    setClipStatus(
      'GitHub PAT・対象リポジトリ・Gemini APIキー・モデル名の設定が必要です。「⚙ 設定」から保存してください。',
      'warning'
    );
    return;
  }

  setClippingBusy(true);

  try {
    // 1) アクティブタブの URL・タイトル・本文・OGP 抽出
    setClipStatus('1/3 ページ情報を取得中...', 'info');
    const pageInfo = await extractActiveTabPageInfo({ windowId: currentWindowId });

    // 2) Gemini API で要約＆新規ノート用「意味」生成
    setClipStatus('2/3 Gemini API で要約を生成中...', 'info');
    const aiSummary = await summarizePageWithGemini({
      apiKey: currentSettings.geminiApiKey,
      model: currentSettings.geminiModel || DEFAULT_SETTINGS.geminiModel,
      pageInfo,
    });

    // 3) 3段階サムネイル決定＆完全1行 HTML カード生成
    const thumbnail = resolveThumbnailUrl({
      pageUrl: pageInfo.url,
      ogImage: pageInfo.ogImage,
      twitterImage: pageInfo.twitterImage,
    });

    const cardHtml = buildHtmlCard({
      url: pageInfo.url,
      title: aiSummary.title,
      summary: aiSummary.summary,
      thumbnailUrl: thumbnail.url,
    });

    // 4) GitHub Contents API で追記または新規作成（409競合1回リトライ付き）
    const targetFileName = extractFileName(targetFilePath);
    setClipStatus(`3/3 GitHub へ保存中（${targetFileName}）...`, 'info');

    const saved = await saveCardToGitHubFile({
      pat: currentSettings.githubPat,
      repo: currentSettings.githubRepo,
      branch: currentSettings.githubBranch || 'main',
      filePath: targetFilePath,
      commitMessage: `chore(clipper): ${targetFileName} にリンクカードを保存`,
      buildUpdatedContent: ({ exists, currentContent }) => {
        const todayIso = getTodayJstIsoDate();
        if (!exists) {
          return buildNewNoteMarkdown({
            meaning: aiSummary.meaning,
            cardHtml,
            date: todayIso,
          });
        }
        return insertCardIntoMarkdown(currentContent, cardHtml, {
          updatedDate: todayIso,
        });
      },
    });

    // 新規作成時はキャッシュ・当日一覧へ即時反映
    if (saved.created) {
      if (!todayDfbPaths.includes(targetFilePath) && targetFilePath.startsWith(`${getTodayDfbDirPath()}/`)) {
        todayDfbPaths = [targetFilePath, ...todayDfbPaths];
      }
      const updatedCache = await addPathToVaultTreeCache({
        repo: currentSettings.githubRepo,
        branch: currentSettings.githubBranch || 'main',
        filePath: targetFilePath,
      });
      if (updatedCache) {
        cachedVaultPaths = updatedCache.paths;
        vaultCacheUpdatedAt = updatedCache.updatedAt;
      }
      updateVaultMetaLabels();
      renderSearchResults();
      if (createMode === 'new-custom') {
        customNewNoteInputEl.value = '';
      }
    }

    const actionWord = saved.created ? '新規作成して保存' : '追記完了';
    const fallbackNote = pageInfo.contentExtracted ? '' : '（URL/タイトル補完）';
    setClipStatus(`${actionWord}${fallbackNote}: ${targetFileName}`, 'success', saved.htmlUrl);
  } catch (err) {
    setClipStatus(err?.message || '保存処理中にエラーが発生しました。ファイルは変更されていません。', 'error');
  } finally {
    setClippingBusy(false);
  }
}

function handleCreateDefaultNote() {
  updateTodayLabels();
  const fileName = getDefaultNewNoteFileName();
  const fullPath = buildTodayDfbNotePath(fileName);
  runNoTimeClipPipeline({ targetFilePath: fullPath, createMode: 'new-default' });
}

function handleCreateCustomNote() {
  const normalized = normalizeCustomNoteFileName(customNewNoteInputEl.value);
  if (!normalized.ok) {
    setClipStatus(normalized.message, 'error');
    customNewNoteInputEl.focus();
    return;
  }
  const fullPath = buildTodayDfbNotePath(normalized.fileName);
  runNoTimeClipPipeline({ targetFilePath: fullPath, createMode: 'new-custom' });
}

/* ============================================================================
 * 設定モーダル管理
 * ========================================================================== */

function applySettingsToUi(settings) {
  currentSettings = { ...settings };

  settingInputs.githubPat.value = settings.githubPat;
  settingInputs.githubRepo.value = settings.githubRepo;
  settingInputs.githubBranch.value = settings.githubBranch || DEFAULT_SETTINGS.githubBranch;
  settingInputs.geminiApiKey.value = settings.geminiApiKey;
  settingInputs.geminiModel.value = settings.geminiModel || DEFAULT_SETTINGS.geminiModel;

  const status = getSettingsStatus(settings);
  const overallVariant =
    status.overall === 'configured'
      ? 'success'
      : status.overall === 'partial'
        ? 'warning'
        : 'default';

  updateBadge(headerSettingsBadgeEl, status.overallLabel, overallVariant);
  updateBadge(modalSettingsBadgeEl, status.overallLabel, overallVariant);

  for (const [key, badgeEl] of Object.entries(settingFieldBadges)) {
    const isSet = Boolean(status.fields[key]);
    updateBadge(badgeEl, isSet ? '保存済み' : '未設定', isSet ? 'success' : 'default');
  }
}

async function refreshSettingsUi({ triggerVaultSync = true } = {}) {
  const prevRepo = currentSettings.githubRepo;
  const prevBranch = currentSettings.githubBranch;
  const prevHasGh = hasGitHubConfig();

  const settings = await loadSettings();
  applySettingsToUi(settings);

  const repoChanged =
    prevRepo !== settings.githubRepo ||
    prevBranch !== settings.githubBranch ||
    prevHasGh !== hasGitHubConfig();

  if (triggerVaultSync && repoChanged) {
    initializeVaultSearchData();
  }
}

function openSettingsModal() {
  settingsModalEl.hidden = false;
  setStatusBanner(
    settingsSaveStatusEl,
    '秘密情報はこの端末のブラウザ内（chrome.storage.local）にのみ保存されます。',
    'info'
  );
  refreshSettingsUi().then(() => {
    settingInputs.githubPat.focus();
  });
}

function closeSettingsModal() {
  settingsModalEl.hidden = true;
}

/* ============================================================================
 * イベント結線・初期化
 * ========================================================================== */

function bindEvents() {
  // 機能①：フォーカス時に自動全選択（初回クリック時も選択状態を維持）
  tabPositionInputEl.addEventListener('focus', () => {
    justFocusedTabInput = true;
    requestAnimationFrame(() => {
      tabPositionInputEl.select();
    });
  });

  tabPositionInputEl.addEventListener('mouseup', (event) => {
    if (justFocusedTabInput) {
      event.preventDefault();
      justFocusedTabInput = false;
    }
  });

  window.addEventListener('beforeunload', () => {
    isUnloading = true;
    if (reconnectTimerId != null) {
      clearTimeout(reconnectTimerId);
      reconnectTimerId = null;
    }
  });

  // Enter = 割り込み / Shift+Enter = 入れ替え / Ctrl+Enter = 切替・ジャンプ
  tabPositionInputEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) {
      return;
    }
    event.preventDefault();
    if (event.ctrlKey && !event.shiftKey && !event.altKey) {
      handleTabJump();
      return;
    }
    const mode = event.shiftKey ? 'swap' : 'insert';
    handleTabMove(mode);
  });

  insertTabBtnEl.addEventListener('click', () => handleTabMove('insert'));
  swapTabBtnEl.addEventListener('click', () => handleTabMove('swap'));
  jumpTabBtnEl.addEventListener('click', () => handleTabJump());

  // 機能②：検索窓フォーカス時に自動全選択＆当日DFBリアルタイム同期
  obsidianSearchInputEl.addEventListener('focus', () => {
    justFocusedSearchInput = true;
    updateTodayLabels();
    syncTodayDfbRealtime();
    requestAnimationFrame(() => {
      obsidianSearchInputEl.select();
    });
  });

  obsidianSearchInputEl.addEventListener('mouseup', (event) => {
    if (justFocusedSearchInput) {
      event.preventDefault();
      justFocusedSearchInput = false;
    }
  });

  obsidianSearchInputEl.addEventListener('input', () => {
    selectedResultIndex = 0;
    renderSearchResults();
  });

  obsidianSearchInputEl.addEventListener('keydown', (event) => {
    if (event.isComposing) {
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (currentSearchResults.length > 0) {
        selectedResultIndex = (selectedResultIndex + 1) % currentSearchResults.length;
        updateResultSelectionVisual();
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (currentSearchResults.length > 0) {
        selectedResultIndex =
          (selectedResultIndex - 1 + currentSearchResults.length) % currentSearchResults.length;
        updateResultSelectionVisual();
      }
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      const target = currentSearchResults[selectedResultIndex];
      if (target) {
        runNoTimeClipPipeline({ targetFilePath: target.path, createMode: 'existing' });
      } else {
        handleCreateDefaultNote();
      }
    }
  });

  refreshVaultCacheBtnEl.addEventListener('click', () => {
    syncTodayDfbRealtime();
    refreshVaultTreeCacheFromGitHub({ silent: false });
  });

  createDefaultNoteBtnEl.addEventListener('click', handleCreateDefaultNote);
  createCustomNoteBtnEl.addEventListener('click', handleCreateCustomNote);

  customNewNoteInputEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      handleCreateCustomNote();
    }
  });

  copyShortcutsUrlBtnEl.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText('chrome://extensions/shortcuts');
      setStatusBanner(
        tabMoverStatusEl,
        'chrome://extensions/shortcuts をコピーしました。アドレスバーに貼り付けて開けます。',
        'success'
      );
    } catch {
      setStatusBanner(
        tabMoverStatusEl,
        'コピーに失敗しました。アドレスバーに chrome://extensions/shortcuts と入力してください。',
        'warning'
      );
    }
  });

  // 設定モーダル開閉
  openSettingsBtnEl.addEventListener('click', openSettingsModal);
  closeSettingsBtnEl.addEventListener('click', closeSettingsModal);

  settingsModalEl.addEventListener('click', (event) => {
    if (event.target === settingsModalEl) {
      closeSettingsModal();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !settingsModalEl.hidden) {
      event.preventDefault();
      closeSettingsModal();
      tabPositionInputEl.focus();
    }
  });

  // 設定保存
  settingsFormEl.addEventListener('submit', async (event) => {
    event.preventDefault();

    const payload = {
      githubPat: settingInputs.githubPat.value,
      githubRepo: settingInputs.githubRepo.value,
      githubBranch: settingInputs.githubBranch.value,
      geminiApiKey: settingInputs.geminiApiKey.value,
      geminiModel: settingInputs.geminiModel.value,
    };

    const result = await saveSettings(payload);
    if (!result.ok) {
      setStatusBanner(settingsSaveStatusEl, result.errors.join(' '), 'error');
      return;
    }

    const prevRepo = currentSettings.githubRepo;
    const prevBranch = currentSettings.githubBranch;
    applySettingsToUi(result.settings);
    setStatusBanner(settingsSaveStatusEl, '設定を保存しました。', 'success');

    if (prevRepo !== result.settings.githubRepo || prevBranch !== result.settings.githubBranch || !vaultCacheUpdatedAt) {
      initializeVaultSearchData();
    }
  });

  // タブ変更イベントのリアルタイム追従
  const isCurrentWindow = (windowId) => currentWindowId == null || windowId === currentWindowId;

  chrome.tabs.onActivated.addListener((activeInfo) => {
    if (isCurrentWindow(activeInfo.windowId)) {
      scheduleTabRefresh();
    }
  });

  chrome.tabs.onMoved.addListener((_tabId, moveInfo) => {
    if (isCurrentWindow(moveInfo.windowId)) {
      scheduleTabRefresh();
    }
  });

  chrome.tabs.onCreated.addListener((tab) => {
    if (isCurrentWindow(tab.windowId)) {
      scheduleTabRefresh();
    }
  });

  chrome.tabs.onRemoved.addListener((_tabId, removeInfo) => {
    if (isCurrentWindow(removeInfo.windowId)) {
      scheduleTabRefresh();
    }
  });

  chrome.tabs.onAttached.addListener((_tabId, attachInfo) => {
    if (isCurrentWindow(attachInfo.newWindowId)) {
      scheduleTabRefresh();
    }
  });

  chrome.tabs.onDetached.addListener((_tabId, detachInfo) => {
    if (isCurrentWindow(detachInfo.oldWindowId)) {
      scheduleTabRefresh();
    }
  });

  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (!isCurrentWindow(tab.windowId)) {
      return;
    }
    if (
      changeInfo.pinned !== undefined ||
      changeInfo.title !== undefined ||
      changeInfo.status === 'complete'
    ) {
      scheduleTabRefresh();
    }
  });

  // オプションページやバックグラウンドからのストレージ更新を検知
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[SETTINGS_STORAGE_KEY]) {
      refreshSettingsUi();
    }
    if (areaName === 'session' && changes[PENDING_FOCUS_KEY]?.newValue) {
      consumePendingFocus();
    }
  });
}

async function init() {
  try {
    const win = await chrome.windows.getCurrent();
    currentWindowId = win?.id ?? null;
  } catch {
    currentWindowId = null;
  }

  updateTodayLabels();
  obsidianSearchInputEl.value = getDefaultSearchQuery();

  bindEvents();
  connectToBackground();

  await Promise.all([
    refreshSettingsUi({ triggerVaultSync: false }),
    refreshTabState({ syncInputIfEmpty: true }),
  ]);

  initializeVaultSearchData();
  await consumePendingFocus();
}

init();
