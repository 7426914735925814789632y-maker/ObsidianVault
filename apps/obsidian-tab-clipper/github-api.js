/**
 * GitHub Contents API / Trees API 連携モジュール。
 * 注意: GitHub PAT は Authorization ヘッダでのみ送信し、ログ・エラーメッセージへ一切出力しない。
 */

const GITHUB_API_BASE = 'https://api.github.com';
const BASE64_CHUNK_SIZE = 0x8000;

/**
 * Vault 相対パスを `/` 区切りのセグメント単位で URL エンコードする。
 * @param {string} vaultPath
 */
export function encodeGitHubPath(vaultPath) {
  return String(vaultPath ?? '')
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * UTF-8 文字列を安全に Base64 文字列へ変換する（日本語・絵文字・大容量対応）。
 * @param {string} text
 */
export function encodeUtf8ToBase64(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + BASE64_CHUNK_SIZE);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * GitHub API の Base64 文字列（途中改行あり）を UTF-8 文字列へ復元する。
 * @param {string} base64
 */
export function decodeBase64ToUtf8(base64) {
  const cleaned = String(base64 ?? '').replace(/[\r\n\s]/g, '');
  if (!cleaned) {
    return '';
  }
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * 保存完了通知で開く GitHub ブラウザURLを組み立てる。
 * @param {{ repo: string, branch: string, filePath: string }} params
 */
export function buildGitHubBlobUrl({ repo, branch, filePath }) {
  const encodedBranch = encodeGitHubPath(branch || 'main');
  const encodedPath = encodeGitHubPath(filePath);
  return `https://github.com/${repo}/blob/${encodedBranch}/${encodedPath}`;
}

function buildHeaders(pat, extra = {}) {
  return {
    Authorization: `Bearer ${pat}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  };
}

function assertGitHubConfig({ pat, repo }) {
  if (!String(pat ?? '').trim()) {
    throw new Error('GitHub PAT が未設定です。設定画面から保存してください。');
  }
  if (!String(repo ?? '').trim() || !String(repo).includes('/')) {
    throw new Error('対象リポジトリが未設定または不正です（例: owner/ObsidianVault）。');
  }
}

function createGitHubError(status, fallbackMessage, detail = '') {
  let message = fallbackMessage;
  if (status === 401) {
    message = 'GitHub 認証エラー（401）です。設定画面の GitHub PAT を確認してください。';
  } else if (status === 403) {
    message = 'GitHub 権限エラーまたはレート制限（403）です。PAT の Contents 権限を確認してください。';
  } else if (status === 404) {
    message = 'GitHub 上の対象リポジトリ／ブランチ／パスが見つかりません（404）。';
  } else if (status === 409) {
    message = 'GitHub 上で同時更新による競合（409）が発生しました。';
  } else if (detail) {
    message = `${fallbackMessage}（HTTP ${status}: ${detail.slice(0, 80)}）`;
  }
  const error = new Error(message);
  error.status = status;
  return error;
}

async function readErrorDetail(response) {
  try {
    const body = await response.json();
    return typeof body?.message === 'string' ? body.message : '';
  } catch {
    return '';
  }
}

/**
 * 指定ディレクトリ直下の `.md` ファイル一覧を GitHub Contents API でリアルタイム取得する。
 * ディレクトリ未作成（404）の場合は空配列を返す。
 */
export async function listDirectoryMarkdownFiles({
  pat,
  repo,
  branch = 'main',
  dirPath,
  fetchImpl = globalThis.fetch,
}) {
  assertGitHubConfig({ pat, repo });
  const encodedDir = encodeGitHubPath(dirPath);
  const url = `${GITHUB_API_BASE}/repos/${repo}/contents/${encodedDir}?ref=${encodeURIComponent(branch)}`;

  const response = await fetchImpl(url, {
    method: 'GET',
    headers: buildHeaders(pat),
  });

  if (response.status === 404) {
    return [];
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw createGitHubError(response.status, '当日DFBフォルダの取得に失敗しました。', detail);
  }

  const items = await response.json();
  if (!Array.isArray(items)) {
    return [];
  }

  return items
    .filter((item) => item?.type === 'file' && typeof item.path === 'string' && item.path.toLowerCase().endsWith('.md'))
    .map((item) => item.path)
    .sort((a, b) => a.localeCompare(b, 'ja'));
}

/**
 * GitHub Trees API で指定ルート配下（デフォルト: Mainストレージ）の全 `.md` パス一覧を取得する。
 */
export async function fetchVaultMarkdownTree({
  pat,
  repo,
  branch = 'main',
  rootPrefix = 'Mainストレージ',
  fetchImpl = globalThis.fetch,
}) {
  assertGitHubConfig({ pat, repo });
  const url = `${GITHUB_API_BASE}/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`;

  const response = await fetchImpl(url, {
    method: 'GET',
    headers: buildHeaders(pat),
  });

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw createGitHubError(response.status, 'Vault 全体のファイル一覧取得に失敗しました。', detail);
  }

  const data = await response.json();
  const tree = Array.isArray(data?.tree) ? data.tree : [];
  const prefixWithSlash = rootPrefix ? `${rootPrefix.replace(/\/+$/, '')}/` : '';

  const paths = tree
    .filter((entry) => {
      if (entry?.type !== 'blob' || typeof entry.path !== 'string') {
        return false;
      }
      if (!entry.path.toLowerCase().endsWith('.md')) {
        return false;
      }
      if (prefixWithSlash && !entry.path.startsWith(prefixWithSlash)) {
        return false;
      }
      return true;
    })
    .map((entry) => entry.path);

  return {
    paths,
    truncated: Boolean(data?.truncated),
  };
}

/**
 * 単一ファイルの最新本文と sha を GitHub Contents API で取得する。
 */
export async function getFileContent({
  pat,
  repo,
  branch = 'main',
  filePath,
  fetchImpl = globalThis.fetch,
}) {
  assertGitHubConfig({ pat, repo });
  const url = `${GITHUB_API_BASE}/repos/${repo}/contents/${encodeGitHubPath(filePath)}?ref=${encodeURIComponent(branch)}`;

  const response = await fetchImpl(url, {
    method: 'GET',
    headers: buildHeaders(pat),
  });

  if (response.status === 404) {
    return {
      exists: false,
      sha: null,
      content: '',
    };
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw createGitHubError(response.status, '追記先ファイルの読み込みに失敗しました。', detail);
  }

  const data = await response.json();
  if (data?.type !== 'file') {
    throw new Error('指定パスはファイルではありません。');
  }
  if (typeof data.content !== 'string') {
    throw new Error('ファイルサイズ上限等により本文を直接取得できませんでした（安全のため上書きを中止しました）。');
  }

  return {
    exists: true,
    sha: data.sha,
    content: decodeBase64ToUtf8(data.content),
  };
}

/**
 * GitHub Contents API でファイルを新規作成または更新する。
 */
export async function putFileContent({
  pat,
  repo,
  branch = 'main',
  filePath,
  content,
  sha = null,
  commitMessage,
  fetchImpl = globalThis.fetch,
}) {
  assertGitHubConfig({ pat, repo });
  const url = `${GITHUB_API_BASE}/repos/${repo}/contents/${encodeGitHubPath(filePath)}`;

  const body = {
    message: commitMessage,
    content: encodeUtf8ToBase64(content),
    branch,
  };
  if (sha) {
    body.sha = sha;
  }

  const response = await fetchImpl(url, {
    method: 'PUT',
    headers: buildHeaders(pat, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw createGitHubError(response.status, 'GitHub への保存に失敗しました。', detail);
  }

  const data = await response.json();
  return {
    filePath,
    sha: data?.content?.sha || null,
    commitSha: data?.commit?.sha || null,
    htmlUrl: data?.content?.html_url || buildGitHubBlobUrl({ repo, branch, filePath }),
  };
}

/**
 * 最新ファイルを取得して変換し、GitHub へ安全に書き込む。
 * 409 Conflict（他端末・Actions との同時更新）発生時は最新を再取得して 1 回自動リトライする。
 * リトライ後も失敗した場合はファイルを壊さずエラーを返す。
 */
export async function saveCardToGitHubFile({
  pat,
  repo,
  branch = 'main',
  filePath,
  buildUpdatedContent,
  commitMessage,
  maxConflictRetries = 1,
  fetchImpl = globalThis.fetch,
}) {
  let attempt = 0;

  while (attempt <= maxConflictRetries) {
    const current = await getFileContent({
      pat,
      repo,
      branch,
      filePath,
      fetchImpl,
    });

    const nextContent = buildUpdatedContent({
      exists: current.exists,
      currentContent: current.content,
    });

    try {
      const saved = await putFileContent({
        pat,
        repo,
        branch,
        filePath,
        content: nextContent,
        sha: current.exists ? current.sha : null,
        commitMessage,
        fetchImpl,
      });

      return {
        ...saved,
        created: !current.exists,
        retried: attempt > 0,
      };
    } catch (err) {
      if (err?.status === 409 && attempt < maxConflictRetries) {
        attempt += 1;
        continue;
      }
      if (err?.status === 409) {
        throw new Error(
          '他端末または自動整理との同時更新が競合しました（リトライ後も競合）。ファイルは変更されていないため、数秒後に再実行してください。'
        );
      }
      throw err;
    }
  }

  throw new Error('GitHub への保存を完了できませんでした。');
}
