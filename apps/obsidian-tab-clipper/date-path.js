/**
 * JST 日付および ObsidianVault 内の当日 DFB フォルダパス生成ユーティリティ。
 *
 * 実リポジトリ（Mainストレージ/）で確認済みのパス形式:
 *   Mainストレージ/山口晃央/Past：山口晃央の過去/DFB/│25歳~30歳/〔YYYY年〕/〔M月〕/YYYY-MM-DD/
 *   ※「月」フォルダは 1月〜9月 がゼロ埋めなし（例: 〔8月〕, 〔12月〕）。
 *   ※ 年齢帯フォルダ等を将来変更しやすいよう定数として切り出している。
 */

export const VAULT_ROOT_DIR = 'Mainストレージ';
export const DFB_BASE_DIR = 'Mainストレージ/山口晃央/Past：山口晃央の過去/DFB';
export const DFB_AGE_RANGE_DIR = '│25歳~30歳';

export const DFB_DEFAULT_NEW_NOTE_PREFIX = '🔎：「';
export const DFB_DEFAULT_NEW_NOTE_SUFFIX = '」.md';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * Date オブジェクトから JST（UTC+9）の年月日パーツを取得する。
 * OS / ブラウザのローカルタイムゾーンに依存しない。
 * @param {Date} [now]
 */
export function getJstDateParts(now = new Date()) {
  const jst = new Date(now.getTime() + JST_OFFSET_MS);
  const year = jst.getUTCFullYear();
  const month = jst.getUTCMonth() + 1;
  const day = jst.getUTCDate();
  const yyyy = String(year);
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');

  return {
    year,
    month,
    day,
    yyyy,
    mm,
    dd,
    isoDate: `${yyyy}-${mm}-${dd}`,
  };
}

/**
 * 当日の JST 日付文字列（YYYY-MM-DD）を返す。
 * @param {Date} [now]
 */
export function getTodayJstIsoDate(now = new Date()) {
  return getJstDateParts(now).isoDate;
}

/**
 * 検索窓のデフォルト値（当日の JST 日付 YYYY-MM-DD.md）を返す。
 * @param {Date} [now]
 */
export function getDefaultSearchQuery(now = new Date()) {
  return `${getTodayJstIsoDate(now)}.md`;
}

/**
 * DFB 年フォルダ名を生成する（例: 〔2026年〕）。
 * @param {number} year
 */
export function formatDfbYearFolder(year) {
  return `〔${year}年〕`;
}

/**
 * DFB 月フォルダ名を生成する（実リポジトリ準拠・ゼロ埋めなし、例: 〔8月〕, 〔12月〕）。
 * @param {number} month
 */
export function formatDfbMonthFolder(month) {
  return `〔${month}月〕`;
}

/**
 * 当日 DFB フォルダの Vault 相対パス（末尾スラッシュなし）を返す。
 * @param {Date} [now]
 */
export function getTodayDfbDirPath(now = new Date()) {
  const { year, month, isoDate } = getJstDateParts(now);
  return [
    DFB_BASE_DIR,
    DFB_AGE_RANGE_DIR,
    formatDfbYearFolder(year),
    formatDfbMonthFolder(month),
    isoDate,
  ].join('/');
}

/**
 * デフォルト新規ノートファイル名（🔎：「YYYY-MM-DD」.md）を返す。
 * @param {Date} [now]
 */
export function getDefaultNewNoteFileName(now = new Date()) {
  return `${DFB_DEFAULT_NEW_NOTE_PREFIX}${getTodayJstIsoDate(now)}${DFB_DEFAULT_NEW_NOTE_SUFFIX}`;
}

/**
 * 任意のノートファイル名を検証・正規化する（.md 自動補完・危険文字ブロック）。
 * @param {string} rawName
 */
export function normalizeCustomNoteFileName(rawName) {
  const trimmed = String(rawName ?? '')
    .replace(/[\r\n\t\0]/g, '')
    .trim();

  if (!trimmed) {
    return {
      ok: false,
      message: '新規作成するファイル名を入力してください。',
    };
  }

  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed === '.' || trimmed === '..' || trimmed.includes('..')) {
    return {
      ok: false,
      message: 'ファイル名にスラッシュ（/ \\）や「..」は使用できません。',
    };
  }

  // OS・Obsidian で問題になりやすい禁止文字を全角・安全文字へ置換せず明確に弾く
  if (/[*?"<>|]/.test(trimmed)) {
    return {
      ok: false,
      message: 'ファイル名に * ? " < > | は使用できません。',
    };
  }

  const fileName = trimmed.toLowerCase().endsWith('.md') ? trimmed : `${trimmed}.md`;
  if (fileName === '.md') {
    return {
      ok: false,
      message: '拡張子以外のファイル名を入力してください。',
    };
  }

  return {
    ok: true,
    fileName,
  };
}

/**
 * 当日 DFB フォルダ配下のフルパスを組み立てる。
 * @param {string} fileName
 * @param {Date} [now]
 */
export function buildTodayDfbNotePath(fileName, now = new Date()) {
  return `${getTodayDfbDirPath(now)}/${fileName}`;
}
