/**
 * タブの番号指定移動（割り込み・入れ替え）・切替/ジャンプ ロジック。
 * 純粋関数として分離し、Node.js 上での単体テストとブラウザ実行の双方で共通利用する。
 */

/**
 * 全角数字・符号を半角へ正規化する。
 * @param {string | number} rawValue
 */
export function normalizeNumericText(rawValue) {
  return String(rawValue ?? '')
    .trim()
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[＋]/g, '+')
    .replace(/[－−ー]/g, '-');
}

/**
 * 入力欄の文字列を整数（1始まりの希望タブ番号）として解析する。
 * @param {string | number} rawValue
 */
export function parseTabPositionInput(rawValue) {
  const normalized = normalizeNumericText(rawValue);
  if (!normalized) {
    return {
      ok: false,
      code: 'EMPTY',
      message: 'タブ番号を入力してください。',
    };
  }

  if (!/^[+-]?\d+$/.test(normalized)) {
    return {
      ok: false,
      code: 'INVALID',
      message: 'タブ番号は整数で入力してください。',
    };
  }

  const parsed = Number.parseInt(normalized, 10);
  if (!Number.isSafeInteger(parsed)) {
    return {
      ok: false,
      code: 'INVALID',
      message: '有効な整数を入力してください。',
    };
  }

  return {
    ok: true,
    value: parsed,
  };
}

/**
 * 現在ウィンドウのタブ一覧を index 昇順で整理し、表示用サマリーを返す。
 * @param {Array<{id: number, index: number, pinned?: boolean, active?: boolean, title?: string}>} tabs
 * @param {number | null} [activeTabId]
 */
export function getTabWindowSummary(tabs, activeTabId = null) {
  const sortedTabs = [...(tabs ?? [])].sort((a, b) => a.index - b.index);
  const totalCount = sortedTabs.length;
  const pinnedCount = sortedTabs.filter((tab) => Boolean(tab.pinned)).length;
  const activeTab =
    (activeTabId != null ? sortedTabs.find((tab) => tab.id === activeTabId) : null) ??
    sortedTabs.find((tab) => Boolean(tab.active)) ??
    null;

  const hasMovableTabs = pinnedCount < totalCount;
  const minMovablePosition = hasMovableTabs ? pinnedCount + 1 : null;
  const maxMovablePosition = hasMovableTabs ? totalCount : null;

  return {
    sortedTabs,
    totalCount,
    pinnedCount,
    activeTab,
    currentPosition: activeTab ? activeTab.index + 1 : null,
    minMovablePosition,
    maxMovablePosition,
    isActivePinned: Boolean(activeTab?.pinned),
  };
}

/**
 * 移動／入れ替えの実行計画を作成する（副作用なし）。
 * @param {{
 *   tabs: Array<{id: number, index: number, pinned?: boolean, active?: boolean, title?: string}>,
 *   activeTabId?: number | null,
 *   requestedPosition: number,
 *   mode?: 'insert' | 'swap'
 * }} params
 */
export function planTabMove({ tabs, activeTabId = null, requestedPosition, mode = 'insert' }) {
  if (mode !== 'insert' && mode !== 'swap') {
    return {
      ok: false,
      code: 'INVALID_MODE',
      message: '不明な移動モードです。',
      operations: [],
    };
  }

  const summary = getTabWindowSummary(tabs, activeTabId);
  const { sortedTabs, totalCount, pinnedCount, activeTab } = summary;

  if (!activeTab) {
    return {
      ok: false,
      code: 'NO_ACTIVE_TAB',
      message: 'アクティブなタブが見つかりません。',
      operations: [],
    };
  }

  // ピン留めタブ自身がアクティブな場合は誤移動防止のためブロックする
  if (activeTab.pinned) {
    return {
      ok: false,
      code: 'PINNED_ACTIVE_TAB',
      message: 'ピン留めタブは保護されているため移動できません。',
      operations: [],
    };
  }

  if (pinnedCount >= totalCount) {
    return {
      ok: false,
      code: 'NO_MOVABLE_TABS',
      message: '移動可能な通常タブがありません。',
      operations: [],
    };
  }

  const minIndex = pinnedCount;
  const maxIndex = totalCount - 1;
  const requestedIndex = requestedPosition - 1;

  let targetIndex = requestedIndex;
  let clampedReason = null;

  if (requestedIndex < minIndex) {
    targetIndex = minIndex;
    clampedReason = requestedPosition < 1 ? 'BELOW_MIN' : 'PINNED_PROTECTED';
  } else if (requestedIndex > maxIndex) {
    targetIndex = maxIndex;
    clampedReason = 'ABOVE_MAX';
  }

  const fromPosition = activeTab.index + 1;
  const toPosition = targetIndex + 1;

  // すでに目的位置にいる場合
  if (targetIndex === activeTab.index) {
    let message = `現在すでに ${toPosition} 番目です。`;
    if (clampedReason === 'PINNED_PROTECTED') {
      message = `ピン留め領域を保護し、現在位置（${toPosition} 番目）を維持しました。`;
    } else if (clampedReason === 'BELOW_MIN') {
      message = `左端（${toPosition} 番目）にすでに配置されています。`;
    } else if (clampedReason === 'ABOVE_MAX') {
      message = `右端（${toPosition} 番目）にすでに配置されています。`;
    }

    return {
      ok: true,
      noop: true,
      mode,
      fromPosition,
      toPosition,
      clampedReason,
      operations: [],
      message,
    };
  }

  let operations = [];
  if (mode === 'insert') {
    operations = [{ tabId: activeTab.id, index: targetIndex }];
  } else {
    const targetTab = sortedTabs[targetIndex];
    if (!targetTab || targetTab.pinned) {
      return {
        ok: false,
        code: 'PINNED_TARGET_TAB',
        message: 'ピン留めタブとは入れ替えできません。',
        operations: [],
      };
    }

    // 1) アクティブタブを目標位置へ移動
    // 2) 相手タブをアクティブタブの元位置へ移動
    // （左→右・右→左・隣接のすべてのケースで他タブの並び順を崩さず厳密スワップされる）
    operations = [
      { tabId: activeTab.id, index: targetIndex },
      { tabId: targetTab.id, index: activeTab.index },
    ];
  }

  const message = buildResultMessage({
    mode,
    fromPosition,
    toPosition,
    clampedReason,
    pinnedCount,
  });

  return {
    ok: true,
    noop: false,
    mode,
    fromPosition,
    toPosition,
    clampedReason,
    operations,
    message,
  };
}

function buildResultMessage({ mode, fromPosition, toPosition, clampedReason, pinnedCount }) {
  const actionLabel =
    mode === 'swap'
      ? `${fromPosition} 番目と ${toPosition} 番目を入れ替えました。`
      : `タブを ${toPosition} 番目へ移動しました。`;

  if (clampedReason === 'PINNED_PROTECTED') {
    return `ピン留め領域（1〜${pinnedCount}）を保護し、${actionLabel}`;
  }
  if (clampedReason === 'BELOW_MIN') {
    if (pinnedCount > 0) {
      return `左端（ピン留め直後の ${toPosition} 番目）へ丸めて${actionLabel}`;
    }
    return `左端（1 番目）へ丸めて${actionLabel}`;
  }
  if (clampedReason === 'ABOVE_MAX') {
    return `右端（${toPosition} 番目）へ丸めて${actionLabel}`;
  }
  return actionLabel;
}

/**
 * 番号指定タブ切替（ジャンプ）の実行計画を作成する（副作用なし）。
 * - 1未満は 1番目（index 0）へ、タブ総数超過は右端（totalCount番目）へクランプする。
 * - ピン留めタブがアクティブな状態からのジャンプ、およびピン留めタブへのジャンプも許可する。
 * @param {{
 *   tabs: Array<{id: number, index: number, pinned?: boolean, active?: boolean, title?: string}>,
 *   activeTabId?: number | null,
 *   requestedPosition: number
 * }} params
 */
export function planTabJump({ tabs, activeTabId = null, requestedPosition }) {
  const summary = getTabWindowSummary(tabs, activeTabId);
  const { sortedTabs, totalCount, activeTab } = summary;

  if (totalCount === 0) {
    return {
      ok: false,
      code: 'NO_TABS',
      message: '切り替え可能なタブが見つかりません。',
      targetTabId: null,
    };
  }

  const minIndex = 0;
  const maxIndex = totalCount - 1;
  const requestedIndex = requestedPosition - 1;

  let targetIndex = requestedIndex;
  let clampedReason = null;

  if (requestedIndex < minIndex) {
    targetIndex = minIndex;
    clampedReason = 'BELOW_MIN';
  } else if (requestedIndex > maxIndex) {
    targetIndex = maxIndex;
    clampedReason = 'ABOVE_MAX';
  }

  const targetTab = sortedTabs[targetIndex];
  const fromPosition = activeTab ? activeTab.index + 1 : null;
  const toPosition = targetIndex + 1;

  if (activeTab && targetTab.id === activeTab.id) {
    let message = `現在すでに ${toPosition} 番目のタブがアクティブです。`;
    if (clampedReason === 'BELOW_MIN') {
      message = '左端（1 番目）のタブがすでにアクティブです。';
    } else if (clampedReason === 'ABOVE_MAX') {
      message = `右端（${toPosition} 番目）のタブがすでにアクティブです。`;
    }

    return {
      ok: true,
      noop: true,
      mode: 'jump',
      fromPosition,
      toPosition,
      clampedReason,
      targetTabId: targetTab.id,
      targetTabPinned: Boolean(targetTab.pinned),
      message,
    };
  }

  let message = `${toPosition} 番目のタブへ切り替えました。`;
  if (clampedReason === 'BELOW_MIN') {
    message = '左端（1 番目）へ丸めて 1 番目のタブへ切り替えました。';
  } else if (clampedReason === 'ABOVE_MAX') {
    message = `右端（${toPosition} 番目）へ丸めて ${toPosition} 番目のタブへ切り替えました。`;
  }

  return {
    ok: true,
    noop: false,
    mode: 'jump',
    fromPosition,
    toPosition,
    clampedReason,
    targetTabId: targetTab.id,
    targetTabPinned: Boolean(targetTab.pinned),
    message,
  };
}

/**
 * Chrome の chrome.tabs.move(tabId, { index }) と同等の配列操作をシミュレートする（テスト用）。
 * @param {Array<{id: number, index: number, pinned?: boolean, active?: boolean, title?: string}>} tabs
 * @param {Array<{tabId: number, index: number}>} operations
 */
export function simulateOperations(tabs, operations) {
  const list = [...tabs]
    .sort((a, b) => a.index - b.index)
    .map((tab) => ({ ...tab }));

  for (const op of operations) {
    const currentIdx = list.findIndex((tab) => tab.id === op.tabId);
    if (currentIdx === -1) {
      throw new Error(`Tab not found in simulation: ${op.tabId}`);
    }
    const [moved] = list.splice(currentIdx, 1);
    const clampedIdx = Math.max(0, Math.min(op.index, list.length));
    list.splice(clampedIdx, 0, moved);
    list.forEach((tab, idx) => {
      tab.index = idx;
    });
  }

  return list;
}

/**
 * 実際の Chrome Tabs API を使ってタブ移動／入れ替えを実行する。
 * @param {{
 *   rawInput: string | number,
 *   mode?: 'insert' | 'swap',
 *   windowId?: number | null,
 *   tabsApi?: typeof chrome.tabs
 * }} params
 */
export async function executeTabMove({
  rawInput,
  mode = 'insert',
  windowId = null,
  tabsApi = globalThis.chrome?.tabs,
}) {
  const parsed = parseTabPositionInput(rawInput);
  if (!parsed.ok) {
    return parsed;
  }

  if (!tabsApi) {
    return {
      ok: false,
      code: 'NO_TABS_API',
      message: 'Chrome Tabs API が利用できません。',
    };
  }

  const queryFilter = windowId != null ? { windowId } : { currentWindow: true };
  const tabs = await tabsApi.query(queryFilter);
  const plan = planTabMove({
    tabs,
    requestedPosition: parsed.value,
    mode,
  });

  if (!plan.ok || plan.noop) {
    return plan;
  }

  for (const op of plan.operations) {
    await tabsApi.move(op.tabId, { index: op.index });
  }

  return plan;
}

/**
 * 実際の Chrome Tabs API を使って指定番号のタブをアクティブ化する（切替/ジャンプ）。
 * @param {{
 *   rawInput: string | number,
 *   windowId?: number | null,
 *   tabsApi?: typeof chrome.tabs
 * }} params
 */
export async function executeTabJump({
  rawInput,
  windowId = null,
  tabsApi = globalThis.chrome?.tabs,
}) {
  const parsed = parseTabPositionInput(rawInput);
  if (!parsed.ok) {
    return parsed;
  }

  if (!tabsApi) {
    return {
      ok: false,
      code: 'NO_TABS_API',
      message: 'Chrome Tabs API が利用できません。',
    };
  }

  const queryFilter = windowId != null ? { windowId } : { currentWindow: true };
  const tabs = await tabsApi.query(queryFilter);
  const plan = planTabJump({
    tabs,
    requestedPosition: parsed.value,
  });

  if (!plan.ok || plan.noop) {
    return plan;
  }

  await tabsApi.update(plan.targetTabId, { active: true });
  return plan;
}
