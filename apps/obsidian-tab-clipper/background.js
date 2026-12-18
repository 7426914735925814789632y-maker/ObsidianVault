/**
 * Obsidian Tab Clipper - Background Service Worker (Manifest V3)
 *
 * 役割:
 * - 拡張アイコンクリックでのサイドパネル開閉設定
 * - commands API ショートカットの受信
 * - サイドパネル開閉トグル（開いている場合は sidepanel.js へ window.close() を指示）
 * - 閉じた状態／開いた状態の双方に対応するフォーカス連携
 */

const PENDING_FOCUS_KEY = 'pendingFocusRequest';

/** @type {Map<number, chrome.runtime.Port>} */
const sidepanelPorts = new Map();

function configureSidePanelBehavior() {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
}

configureSidePanelBehavior();

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanelBehavior();
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'sidepanel') {
    return;
  }

  let boundWindowId = null;

  port.onMessage.addListener((message) => {
    if (message?.type === 'SIDEPANEL_HELLO' && typeof message.windowId === 'number') {
      boundWindowId = message.windowId;
      sidepanelPorts.set(boundWindowId, port);
    }
  });

  port.onDisconnect.addListener(() => {
    if (boundWindowId != null && sidepanelPorts.get(boundWindowId) === port) {
      sidepanelPorts.delete(boundWindowId);
    }
  });
});

/**
 * フォーカス要求をサイドパネルへ確実に届ける。
 * 注意: sidePanel.open() はユーザージェスチャ同期実行が必要なため、この関数の前後に await を挟まない。
 * @param {number} windowId
 * @param {'tab-mover' | 'obsidian-search'} target
 */
function openAndFocusSidePanel(windowId, target) {
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const payload = {
    target,
    windowId,
    requestId,
    timestamp: Date.now(),
  };

  // 1) ユーザージェスチャ内で同期的にサイドパネルを開く（既に開いている場合も安全に解決される）
  chrome.sidePanel.open({ windowId }).catch(() => {});

  // 2) 閉じた状態からの起動でも取りこぼさないよう session storage へ保存
  if (chrome.storage?.session) {
    chrome.storage.session.set({ [PENDING_FOCUS_KEY]: payload }).catch(() => {});
  }

  // 3) 既に開いているパネルへは即座にポート経由で通知
  const existingPort = sidepanelPorts.get(windowId);
  if (existingPort) {
    try {
      existingPort.postMessage({
        type: 'FOCUS_TARGET',
        ...payload,
      });
    } catch {
      sidepanelPorts.delete(windowId);
    }
  }
}

/**
 * サイドパネルの開閉をトグルする。
 * Chrome拡張には chrome.sidePanel.close() がないため、開いている場合は
 * sidepanel.js へ CLOSE_SIDEPANEL を送信し、パネル側で window.close() を実行する。
 * @param {number} windowId
 */
function toggleSidePanel(windowId) {
  const existingPort = sidepanelPorts.get(windowId);
  if (existingPort) {
    try {
      existingPort.postMessage({ type: 'CLOSE_SIDEPANEL' });
      return;
    } catch {
      sidepanelPorts.delete(windowId);
    }
  }

  chrome.sidePanel.open({ windowId }).catch(() => {});
}

chrome.commands.onCommand.addListener((command, tab) => {
  const windowId = tab?.windowId;
  if (typeof windowId !== 'number') {
    return;
  }

  if (command === 'toggle-sidepanel') {
    toggleSidePanel(windowId);
    return;
  }

  if (command === 'focus-tab-mover') {
    openAndFocusSidePanel(windowId, 'tab-mover');
    return;
  }

  if (command === 'focus-obsidian-search') {
    openAndFocusSidePanel(windowId, 'obsidian-search');
  }
});
