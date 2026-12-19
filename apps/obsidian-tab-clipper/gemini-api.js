import { toSingleLineText } from './card-formatter.js';
import { DEFAULT_SETTINGS } from './storage.js';

/**
 * Gemini API 連携モジュール（ページ要約・カード用タイトル・新規ノート用「意味」生成）。
 * 注意: APIキーは x-goog-api-key ヘッダでのみ送信し、ログ・エラーメッセージ・URLへ一切出力しない。
 */

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const REQUEST_TIMEOUT_MS = 25000;
const GEMINI_CHAT_HOSTNAME = 'gemini.google.com';
const GEMINI_TITLE_SUFFIX_RE = /(?:\s+[-–—|]\s*|\s*｜\s*)(?:Google\s+Gemini|Gemini)\s*$/i;
const GENERIC_GEMINI_TITLE_RE = /^(?:[-–—|｜]\s*)?(?:Google\s+Gemini|Gemini)$/i;

/**
 * URL が gemini.google.com かどうかを判定する（純粋関数）。
 * @param {string} pageUrl
 */
export function isGeminiChatUrl(pageUrl) {
  if (!pageUrl) {
    return false;
  }
  try {
    const parsed = new URL(pageUrl);
    return parsed.hostname.toLowerCase() === GEMINI_CHAT_HOSTNAME;
  } catch {
    return false;
  }
}

/**
 * Gemini タブタイトルから末尾の固定サフィックス（" - Google Gemini" / " - Gemini" 等）のみを除去する。
 * 絵文字・記号・途中の文字は1文字も削らず・変換せず保持する。
 * @param {string} rawTitle
 */
export function stripGeminiTitleSuffix(rawTitle) {
  const singleLine = String(rawTitle ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (!singleLine) {
    return '';
  }
  return singleLine.replace(GEMINI_TITLE_SUFFIX_RE, '').trim();
}

/**
 * Gemini の汎用タイトル（チャット固有タイトルが取れていない状態）かどうかを判定する。
 * @param {string} title
 * @param {string} [pageUrl]
 */
export function isGenericGeminiTitle(title, pageUrl = '') {
  const cleaned = String(title ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (!cleaned) {
    return true;
  }
  if (GENERIC_GEMINI_TITLE_RE.test(cleaned)) {
    return true;
  }
  const normalizedUrl = String(pageUrl ?? '').trim();
  if (normalizedUrl && cleaned === normalizedUrl) {
    return true;
  }
  if (/^https?:\/\//i.test(cleaned) || cleaned.toLowerCase() === GEMINI_CHAT_HOSTNAME) {
    return true;
  }
  return false;
}

/**
 * gemini.google.com のページ情報から、AI生成を使わずそのまま採用すべき規格化タイトルを解決する。
 * チャット固有タイトルが取得できない場合（汎用名のみ）や他サイトの場合は null を返す。
 * @param {{
 *   url?: string,
 *   tabTitle?: string,
 *   documentTitle?: string,
 *   title?: string,
 *   geminiSelectedTitle?: string
 * } | null | undefined} pageInfo
 * @returns {string | null}
 */
export function resolveGeminiPreservedTitle(pageInfo) {
  if (!pageInfo || !isGeminiChatUrl(pageInfo.url)) {
    return null;
  }

  const candidates = [
    pageInfo.tabTitle,
    pageInfo.documentTitle,
    pageInfo.title,
    pageInfo.geminiSelectedTitle,
  ];

  for (const candidate of candidates) {
    const stripped = stripGeminiTitleSuffix(candidate);
    if (stripped && !isGenericGeminiTitle(stripped, pageInfo.url)) {
      return stripped;
    }
  }

  return null;
}

/**
 * Gemini のテキスト応答から JSON オブジェクトを安全に抽出・正規化する（純粋関数）。
 * @param {string} rawText
 * @param {{ fallbackTitle: string, fallbackUrl: string, fixedTitle?: string | null }} fallback
 */
export function parseGeminiSummaryJson(rawText, { fallbackTitle, fallbackUrl, fixedTitle = null }) {
  const trimmed = String(rawText ?? '').trim();
  let candidate = trimmed;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) {
    candidate = fenced[1].trim();
  }

  let parsed = null;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      } catch {
        parsed = null;
      }
    }
  }

  const preservedTitle =
    typeof fixedTitle === 'string' && fixedTitle.trim() ? fixedTitle.trim() : null;
  const safeFallbackTitle =
    preservedTitle || toSingleLineText(fallbackTitle) || toSingleLineText(fallbackUrl) || '無題のページ';

  if (!parsed || typeof parsed !== 'object') {
    const plainSummary = toSingleLineText(candidate).slice(0, 140) || `${safeFallbackTitle} の参照ページです。`;
    return {
      title: safeFallbackTitle,
      summary: plainSummary,
      meaning: plainSummary,
    };
  }

  const title = preservedTitle || toSingleLineText(parsed.title) || safeFallbackTitle;
  const summary =
    toSingleLineText(parsed.summary) ||
    `${title} の内容をまとめたページです。`;
  const meaning = toSingleLineText(parsed.meaning) || summary;

  return {
    title,
    summary,
    meaning,
  };
}

function buildPrompt(pageInfo, { fixedTitle = null } = {}) {
  const modeNote = pageInfo.contentExtracted
    ? '以下のWebページ情報（タイトル・URL・メタ説明・本文抜粋）をもとに、日本語で簡潔に要約してください。'
    : 'このページはPDFまたはブラウザ保護ページ等のため本文を直接取得できませんでした。URLとページタイトルから推測できる範囲で、事実を捏造せず簡潔に日本語で説明してください。';

  const jsonSchemaLines = fixedTitle
    ? [
        '{',
        '  "summary": "リンクカード本文用の日本語要約（1〜2文・50〜110文字目安・改行禁止）",',
        '  "meaning": "ObsidianノートのYAMLプロパティ『意味』に入れる1行概要（40〜90文字目安・改行禁止）"',
        '}',
      ]
    : [
        '{',
        '  "title": "リンクカード見出し用の分かりやすいタイトル（元タイトルを活かし60文字以内・改行禁止）",',
        '  "summary": "リンクカード本文用の日本語要約（1〜2文・50〜110文字目安・改行禁止）",',
        '  "meaning": "ObsidianノートのYAMLプロパティ『意味』に入れる1行概要（40〜90文字目安・改行禁止）"',
        '}',
      ];

  const parts = [
    modeNote,
    '出力は必ず次のキーのみを含む有効な JSON オブジェクト1つのみにしてください（説明文やMarkdown記法は不要）。',
    ...jsonSchemaLines,
    '',
    `URL: ${pageInfo.url}`,
    `ページタイトル: ${fixedTitle || pageInfo.title}`,
  ];

  if (pageInfo.metaDescription) {
    parts.push(`メタ説明: ${pageInfo.metaDescription}`);
  }
  if (pageInfo.bodyText) {
    parts.push('本文抜粋:');
    parts.push(pageInfo.bodyText);
  }

  return parts.join('\n');
}

function mapGeminiHttpError(status, detailMessage = '') {
  if (status === 400) {
    return 'Gemini API リクエストエラー（400）です。モデル名や設定内容を確認してください。';
  }
  if (status === 401 || status === 403) {
    return 'Gemini API 認証エラーです。設定画面の Gemini APIキーを確認してください。';
  }
  if (status === 404) {
    return '指定された Gemini モデル名が見つかりません（404）。設定画面でモデル名（既定: gemini-3.5-flash-lite / 予備: gemini-3.8-flash）を確認してください。';
  }
  if (status === 429) {
    return 'Gemini API の利用上限に達しました（429）。少し待ってから再試行してください。';
  }
  const suffix = detailMessage ? `（${toSingleLineText(detailMessage).slice(0, 80)}）` : '';
  return `Gemini API エラー（HTTP ${status}）が発生しました${suffix}。`;
}

/**
 * Gemini API を呼び出してページのタイトル・要約・意味を生成する。
 * @param {{
 *   apiKey: string,
 *   model: string,
 *   pageInfo: { url: string, title: string, metaDescription?: string, bodyText?: string, contentExtracted?: boolean },
 *   fetchImpl?: typeof fetch
 * }} params
 */
export async function summarizePageWithGemini({
  apiKey,
  model,
  pageInfo,
  fetchImpl = globalThis.fetch,
}) {
  const trimmedKey = String(apiKey ?? '').trim();
  const trimmedModel = String(model ?? '').trim() || DEFAULT_SETTINGS.geminiModel;

  if (!trimmedKey) {
    throw new Error('Gemini APIキーが未設定です。設定画面から保存してください。');
  }

  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(trimmedModel)}:generateContent`;
  const fixedTitle = resolveGeminiPreservedTitle(pageInfo);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': trimmedKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: buildPrompt(pageInfo, { fixedTitle }) }],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      let detail = '';
      try {
        const errBody = await response.json();
        detail = errBody?.error?.message || '';
      } catch {
        detail = '';
      }
      throw new Error(mapGeminiHttpError(response.status, detail));
    }

    const data = await response.json();
    const parts = data?.candidates?.[0]?.content?.parts ?? [];
    const combinedText = parts
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();

    if (!combinedText) {
      throw new Error('Gemini API から要約テキストを取得できませんでした。');
    }

    return parseGeminiSummaryJson(combinedText, {
      fallbackTitle: fixedTitle || pageInfo.title,
      fallbackUrl: pageInfo.url,
      fixedTitle,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('Gemini API がタイムアウトしました。通信環境を確認して再試行してください。');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}
