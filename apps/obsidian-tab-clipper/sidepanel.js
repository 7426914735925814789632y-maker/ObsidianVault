import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  getSettingsStatus,
  loadSettings,
  saveSettings,
} from './storage.js';
import { executeTabMove, getTabWindowSummary } from './tab-mover.js';

const PENDING_FOCUS_KEY = 'pendingFocusRequest';
const PENDING_FOCUS_TTL_MS = 5000;

let currentWindowId = null;
let backgroundPort = null;
let reconnectTimerId = null;
let refreshTimerId = null;
let lastHandledRequestId = null;
let isUnloading = false;
let justFocusedTabInput = false;

// DOM 要素
const tabPositionSummaryEl = document.getElementById('tab-position-summary');
const tabPinnedSummaryEl = document.getElementById('tab-pinned-summary');
const tabPositionInputEl = document.getElementById('tab-position-input');
const insertTabBtnEl = document.getElementById('insert-tab-btn');
const swapTabBtnEl = document.getElementById('swap-tab-btn');
const tabMoverStatusEl = document.getElementById('tab-mover-status');
const tabListEl = document.getElementById('tab-list');
const obsidianSearchInputEl = document.getElementById('obsidian-search-input');
const copyShortcutsUrlBtnEl = document.getElementById('copy-shortcuts-url-btn');

// 設定モーダル要素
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

function updateBadge(element, text, variant = 'default') {
  element.textContent = text;
  element.className = 'badge';
  if (variant === 'success') {
    element.classList.add('badge-success');
  } else if (variant === 'warning') {
    element.classList.add('badge-warning');
  }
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

function applySettingsToUi(settings) {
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

async function refreshSettingsUi() {
  const settings = await loadSettings();
  applySettingsToUi(settings);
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

function bindEvents() {
  // フォーカス時に自動全選択（初回クリック時も選択状態を維持）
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

  // Enter = 割り込み / Shift+Enter = 入れ替え
  tabPositionInputEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) {
      return;
    }
    event.preventDefault();
    const mode = event.shiftKey ? 'swap' : 'insert';
    handleTabMove(mode);
  });

  insertTabBtnEl.addEventListener('click', () => handleTabMove('insert'));
  swapTabBtnEl.addEventListener('click', () => handleTabMove('swap'));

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

    applySettingsToUi(result.settings);
    setStatusBanner(settingsSaveStatusEl, '設定を保存しました。', 'success');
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

  bindEvents();
  connectToBackground();

  await Promise.all([
    refreshSettingsUi(),
    refreshTabState({ syncInputIfEmpty: true }),
  ]);

  await consumePendingFocus();
}

init();
