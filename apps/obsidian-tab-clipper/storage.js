/**
 * 設定のローカル永続化（chrome.storage.local）共通モジュール。
 * 注意: GitHub PAT や Gemini APIキー等の秘密情報は一切ログ出力しないこと。
 */

export const SETTINGS_STORAGE_KEY = 'obsidianTabClipperSettings';

export const DEFAULT_SETTINGS = Object.freeze({
  githubPat: '',
  githubRepo: '',
  githubBranch: 'main',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
});

export const RECOMMENDED_GEMINI_MODELS = Object.freeze([
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
]);

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * 設定値を正規化する（トリムおよびデフォルト補完）。
 * @param {Partial<typeof DEFAULT_SETTINGS>} raw
 */
export function normalizeSettings(raw = {}) {
  const safe = raw && typeof raw === 'object' ? raw : {};
  const githubPat = typeof safe.githubPat === 'string' ? safe.githubPat.trim() : '';
  const githubRepo = typeof safe.githubRepo === 'string' ? safe.githubRepo.trim() : '';
  const githubBranchRaw = typeof safe.githubBranch === 'string' ? safe.githubBranch.trim() : '';
  const geminiApiKey = typeof safe.geminiApiKey === 'string' ? safe.geminiApiKey.trim() : '';
  const geminiModelRaw = typeof safe.geminiModel === 'string' ? safe.geminiModel.trim() : '';

  return {
    githubPat,
    githubRepo,
    githubBranch: githubBranchRaw || DEFAULT_SETTINGS.githubBranch,
    geminiApiKey,
    geminiModel: geminiModelRaw || DEFAULT_SETTINGS.geminiModel,
  };
}

/**
 * 入力値の妥当性を検証する。
 * @param {Partial<typeof DEFAULT_SETTINGS>} raw
 */
export function validateSettingsInput(raw = {}) {
  const normalized = normalizeSettings(raw);
  const errors = [];

  if (normalized.githubRepo && !REPO_PATTERN.test(normalized.githubRepo)) {
    errors.push('対象リポジトリは「owner/repo」形式で入力してください（例: owner/ObsidianVault）。');
  }

  return {
    valid: errors.length === 0,
    errors,
    normalized,
  };
}

/**
 * 各設定項目の保存済み／未設定ステータスを算出する。
 * @param {ReturnType<typeof normalizeSettings>} settings
 */
export function getSettingsStatus(settings) {
  const normalized = normalizeSettings(settings);
  const fields = {
    githubPat: normalized.githubPat.length > 0,
    githubRepo: normalized.githubRepo.length > 0,
    githubBranch: normalized.githubBranch.length > 0,
    geminiApiKey: normalized.geminiApiKey.length > 0,
    geminiModel: normalized.geminiModel.length > 0,
  };

  const allConfigured =
    fields.githubPat &&
    fields.githubRepo &&
    fields.githubBranch &&
    fields.geminiApiKey &&
    fields.geminiModel;

  const anySecretOrRepoSet = fields.githubPat || fields.githubRepo || fields.geminiApiKey;

  let overall = 'unset';
  let overallLabel = '未設定';
  if (allConfigured) {
    overall = 'configured';
    overallLabel = '保存済み';
  } else if (anySecretOrRepoSet) {
    overall = 'partial';
    overallLabel = '一部未設定';
  }

  return {
    fields,
    overall,
    overallLabel,
  };
}

/**
 * chrome.storage.local から設定を読み込む。
 */
export async function loadSettings(storageArea = globalThis.chrome?.storage?.local) {
  if (!storageArea) {
    return { ...DEFAULT_SETTINGS };
  }
  const result = await storageArea.get(SETTINGS_STORAGE_KEY);
  return normalizeSettings(result?.[SETTINGS_STORAGE_KEY]);
}

/**
 * chrome.storage.local へ設定を保存する。
 * @param {Partial<typeof DEFAULT_SETTINGS>} rawSettings
 */
export async function saveSettings(rawSettings, storageArea = globalThis.chrome?.storage?.local) {
  const validation = validateSettingsInput(rawSettings);
  if (!validation.valid) {
    return {
      ok: false,
      errors: validation.errors,
      settings: validation.normalized,
    };
  }

  if (!storageArea) {
    return {
      ok: false,
      errors: ['ストレージAPIが利用できません。'],
      settings: validation.normalized,
    };
  }

  await storageArea.set({
    [SETTINGS_STORAGE_KEY]: validation.normalized,
  });

  return {
    ok: true,
    errors: [],
    settings: validation.normalized,
  };
}
