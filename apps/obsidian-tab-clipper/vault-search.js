/**
 * 2段階ハイブリッド検索（当日DFBリアルタイム取得 + Mainストレージ全体キャッシュ）モジュール。
 * 純粋検索ロジックと chrome.storage.local キャッシュ操作を提供する。
 */

export const VAULT_TREE_CACHE_KEY = 'obsidianTabClipperVaultTreeCache';

/**
 * フルパスからファイル名を取り出す。
 * @param {string} filePath
 */
export function extractFileName(filePath) {
  const parts = String(filePath ?? '').split('/');
  return parts[parts.length - 1] || '';
}

/**
 * フルパスから表示用の短縮フォルダパスを生成する。
 * @param {string} filePath
 */
export function extractFolderLabel(filePath) {
  const parts = String(filePath ?? '').split('/');
  if (parts.length <= 1) {
    return '';
  }
  const dirParts = parts.slice(0, -1);
  if (dirParts[0] === 'Mainストレージ') {
    dirParts.shift();
  }
  if (dirParts.length <= 3) {
    return dirParts.join('/');
  }
  return `…/${dirParts.slice(-3).join('/')}`;
}

/**
 * 当日リアルタイム取得一覧と全体キャッシュ一覧を重複排除して統合する。
 * @param {{ todayPaths?: string[], cachedPaths?: string[], todayDirPath?: string }} params
 */
export function mergeAndDedupeVaultPaths({ todayPaths = [], cachedPaths = [], todayDirPath = '' }) {
  const normalizedTodayPrefix = todayDirPath ? `${todayDirPath.replace(/\/+$/, '')}/` : '';
  const seen = new Set();
  const merged = [];

  for (const path of todayPaths) {
    if (typeof path !== 'string' || !path || seen.has(path)) {
      continue;
    }
    seen.add(path);
    merged.push({
      path,
      fileName: extractFileName(path),
      folderLabel: extractFolderLabel(path),
      isToday: true,
    });
  }

  for (const path of cachedPaths) {
    if (typeof path !== 'string' || !path || seen.has(path)) {
      continue;
    }
    seen.add(path);
    merged.push({
      path,
      fileName: extractFileName(path),
      folderLabel: extractFolderLabel(path),
      isToday: Boolean(normalizedTodayPrefix && path.startsWith(normalizedTodayPrefix)),
    });
  }

  return merged;
}

/**
 * ハイブリッド検索を実行し、ヒット順（スコア降順）で候補リストを返す（純粋関数）。
 * @param {{
 *   query: string,
 *   todayPaths?: string[],
 *   cachedPaths?: string[],
 *   todayDirPath?: string,
 *   limit?: number
 * }} params
 */
export function searchHybridVaultFiles({
  query,
  todayPaths = [],
  cachedPaths = [],
  todayDirPath = '',
  limit = 30,
}) {
  const merged = mergeAndDedupeVaultPaths({ todayPaths, cachedPaths, todayDirPath });
  const rawQuery = String(query ?? '').trim().toLowerCase();

  if (!rawQuery) {
    return merged
      .map((item) => ({
        ...item,
        score: item.isToday ? 1000 : 100,
      }))
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return b.path.localeCompare(a.path, 'ja');
      })
      .slice(0, limit);
  }

  const queryWithoutExt = rawQuery.endsWith('.md') ? rawQuery.slice(0, -3) : rawQuery;
  const tokens = rawQuery.split(/\s+/).filter(Boolean);

  const scored = [];

  for (const item of merged) {
    const fileLower = item.fileName.toLowerCase();
    const fileStemLower = fileLower.endsWith('.md') ? fileLower.slice(0, -3) : fileLower;
    const pathLower = item.path.toLowerCase();

    let score = 0;

    if (fileLower === rawQuery || (queryWithoutExt && fileStemLower === queryWithoutExt)) {
      score = 1000;
    } else if (fileLower.startsWith(rawQuery) || (queryWithoutExt && fileStemLower.startsWith(queryWithoutExt))) {
      score = 700;
    } else if (fileLower.includes(rawQuery)) {
      score = 500;
    } else if (tokens.length > 1 && tokens.every((token) => fileLower.includes(token))) {
      score = 420;
    } else if (pathLower.includes(rawQuery)) {
      score = 260;
    } else if (tokens.every((token) => pathLower.includes(token))) {
      score = 180;
    } else {
      continue;
    }

    if (item.isToday) {
      score += 220;
    }

    scored.push({
      ...item,
      score,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.isToday !== b.isToday) return a.isToday ? -1 : 1;
    if (a.fileName.length !== b.fileName.length) return a.fileName.length - b.fileName.length;
    return b.path.localeCompare(a.path, 'ja');
  });

  return scored.slice(0, limit);
}

/**
 * ローカルストレージから Vault 全体キャッシュを読み込む。
 * リポジトリ・ブランチが一致しないキャッシュは無視する。
 */
export async function loadVaultTreeCache({
  repo,
  branch,
  storageArea = globalThis.chrome?.storage?.local,
}) {
  if (!storageArea || !repo) {
    return null;
  }

  const data = await storageArea.get(VAULT_TREE_CACHE_KEY);
  const cache = data?.[VAULT_TREE_CACHE_KEY];
  if (!cache || cache.repo !== repo || cache.branch !== (branch || 'main')) {
    return null;
  }

  return {
    repo: cache.repo,
    branch: cache.branch,
    updatedAt: typeof cache.updatedAt === 'number' ? cache.updatedAt : null,
    paths: Array.isArray(cache.paths) ? cache.paths : [],
    truncated: Boolean(cache.truncated),
  };
}

/**
 * Vault 全体キャッシュを chrome.storage.local へ保存する。
 */
export async function saveVaultTreeCache({
  repo,
  branch,
  paths,
  truncated = false,
  storageArea = globalThis.chrome?.storage?.local,
}) {
  const uniquePaths = [...new Set((paths ?? []).filter((p) => typeof p === 'string' && p.length > 0))];
  const payload = {
    repo,
    branch: branch || 'main',
    updatedAt: Date.now(),
    paths: uniquePaths,
    truncated: Boolean(truncated),
  };

  if (storageArea) {
    await storageArea.set({ [VAULT_TREE_CACHE_KEY]: payload });
  }

  return payload;
}

/**
 * 新規作成されたファイルパスをローカルキャッシュへ即時追加する。
 */
export async function addPathToVaultTreeCache({
  repo,
  branch,
  filePath,
  storageArea = globalThis.chrome?.storage?.local,
}) {
  const existing = await loadVaultTreeCache({ repo, branch, storageArea });
  const currentPaths = existing?.paths ?? [];
  if (currentPaths.includes(filePath)) {
    return existing;
  }

  return saveVaultTreeCache({
    repo,
    branch,
    paths: [filePath, ...currentPaths],
    truncated: existing?.truncated ?? false,
    storageArea,
  });
}
