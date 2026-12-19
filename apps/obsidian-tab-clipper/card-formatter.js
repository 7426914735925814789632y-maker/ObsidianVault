import { getTodayJstIsoDate } from './date-path.js';

/**
 * 3段階サムネイル決定・1行<table>HTMLカード生成・Markdown挿入位置計算（純粋関数）。
 *
 * 確定フォーマット準拠:
 *   Mainストレージ内「📜：Autocardlink.md」の3環境対応1行<table>形式を厳守する。
 */

export const GEMINI_FIXED_THUMBNAIL_URL =
  'https://www.gstatic.com/lamda/images/gemini_aurora_thumbnail_4g_e74822ff0ca4259beb718.png';

export const GOOGLE_FIXED_THUMBNAIL_URL =
  'https://www.gstatic.com/images/branding/googlelogo/2x/googlelogo_color_116x41dp.png';

export const SITE_FIXED_THUMBNAIL_RULES = Object.freeze([
  {
    name: 'Gemini',
    hosts: ['gemini.google.com', 'share.gemini.google'],
    thumbnailUrl: GEMINI_FIXED_THUMBNAIL_URL,
  },
  {
    name: 'Google',
    hosts: ['www.google.com', 'google.com', 'www.google.co.jp', 'google.co.jp'],
    thumbnailUrl: GOOGLE_FIXED_THUMBNAIL_URL,
  },
  {
    name: 'ChatGPT',
    hosts: ['chatgpt.com', 'chat.openai.com'],
    thumbnailUrl: 'https://www.google.com/s2/favicons?domain=chatgpt.com&sz=128',
  },
  {
    name: 'Claude',
    hosts: ['claude.ai'],
    thumbnailUrl: 'https://www.google.com/s2/favicons?domain=claude.ai&sz=128',
  },
]);

/**
 * HTML 特殊文字をエスケープする。
 * @param {string} value
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 改行・制御文字を除去し、完全な1行テキストへ正規化する。
 * @param {string} value
 */
export function toSingleLineText(value) {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * URL からホスト名（ドメイン）を抽出する。
 * @param {string} pageUrl
 */
export function extractDomain(pageUrl) {
  try {
    const parsed = new URL(pageUrl);
    if (parsed.hostname) {
      return parsed.hostname.toLowerCase();
    }
    return parsed.protocol.replace(/:$/, '') || 'web';
  } catch {
    return 'web';
  }
}

/**
 * 相対URLを元ページ基準の絶対 http(s) URL に解決する。不正スキームは null。
 * @param {string | null | undefined} candidate
 * @param {string} baseUrl
 */
export function resolveAbsoluteHttpUrl(candidate, baseUrl) {
  const cleaned = toSingleLineText(candidate);
  if (!cleaned) {
    return null;
  }
  try {
    const resolved = baseUrl ? new URL(cleaned, baseUrl) : new URL(cleaned);
    if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
      return resolved.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * YouTube URL から動画IDを抽出する（該当しない場合は null）。
 * @param {string} pageUrl
 */
export function extractYouTubeVideoId(pageUrl) {
  try {
    const parsed = new URL(pageUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      const v = parsed.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) {
        return v;
      }
      const segments = parsed.pathname.split('/').filter(Boolean);
      if ((segments[0] === 'shorts' || segments[0] === 'embed' || segments[0] === 'live') && segments[1]) {
        return /^[A-Za-z0-9_-]{11}$/.test(segments[1]) ? segments[1] : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Google Favicon API（sz=128）URL を生成する。
 * @param {string} domain
 */
export function buildGoogleFaviconUrl(domain) {
  const safeDomain = domain && domain.includes('.') ? domain : 'google.com';
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(safeDomain)}&sz=128`;
}

/**
 * 3段階フォールバックでサムネイルURLを決定する（空欄禁止）。
 * ① サイト別固定ルール → ② OGP画像（og:image / twitter:image）→ ③ Google Favicon API（sz=128）
 * @param {{ pageUrl: string, ogImage?: string | null, twitterImage?: string | null }} params
 */
export function resolveThumbnailUrl({ pageUrl, ogImage = null, twitterImage = null }) {
  const domain = extractDomain(pageUrl);

  // 第1段階：サイト別固定ルール
  for (const rule of SITE_FIXED_THUMBNAIL_RULES) {
    if (rule.hosts.includes(domain)) {
      return {
        url: rule.thumbnailUrl,
        source: 'site-rule',
      };
    }
  }

  const ytVideoId = extractYouTubeVideoId(pageUrl);
  if (ytVideoId) {
    return {
      url: `https://i.ytimg.com/vi/${ytVideoId}/hqdefault.jpg`,
      source: 'site-rule',
    };
  }

  // 第2段階：OGP画像（og:image → twitter:image）
  const resolvedOg = resolveAbsoluteHttpUrl(ogImage, pageUrl);
  if (resolvedOg) {
    return {
      url: resolvedOg,
      source: 'ogp',
    };
  }

  const resolvedTwitter = resolveAbsoluteHttpUrl(twitterImage, pageUrl);
  if (resolvedTwitter) {
    return {
      url: resolvedTwitter,
      source: 'ogp',
    };
  }

  // 第3段階：Google Favicon API（sz=128）
  return {
    url: buildGoogleFaviconUrl(domain),
    source: 'favicon',
  };
}

/**
 * 確定フォーマットの「完全1行 <table> HTMLカード」を生成する。
 * URL はクエリパラメータ（udm=50 等）を一切削らずそのまま保持する。
 * @param {{
 *   url: string,
 *   title: string,
 *   summary: string,
 *   thumbnailUrl: string,
 *   domain?: string
 * }} params
 */
export function buildHtmlCard({ url, title, summary, thumbnailUrl, domain }) {
  const preservedUrl = String(url ?? '').replace(/[\r\n]/g, '').trim();
  const safeUrl = escapeHtml(preservedUrl);
  const safeTitle = escapeHtml(toSingleLineText(title) || preservedUrl || '無題のページ');
  const safeSummary = escapeHtml(toSingleLineText(summary) || 'Webページのリンクカードです。');
  const resolvedDomain = toSingleLineText(domain) || extractDomain(preservedUrl);
  const safeDomain = escapeHtml(resolvedDomain);
  const resolvedThumb =
    toSingleLineText(thumbnailUrl) || buildGoogleFaviconUrl(resolvedDomain);
  const safeThumb = escapeHtml(resolvedThumb);

  return (
    '<table style="width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #555555; background-color: rgba(128, 128, 128, 0.12); border-radius: 14px; overflow: hidden; margin: 6px 0;">' +
    '<tr>' +
    '<td style="border: none; padding: 10px 12px; vertical-align: middle; line-height: 1.35;">' +
    `<a href="${safeUrl}" style="font-weight: 600; font-size: 0.9em; text-decoration: none;">${safeTitle}</a>` +
    '<br>' +
    `<span style="font-size: 0.78em; opacity: 0.8;">${safeSummary}</span>` +
    '<br>' +
    `<span style="font-size: 0.7em; opacity: 0.65;">🌐 ${safeDomain}</span>` +
    '</td>' +
    '<td align="center" valign="middle" width="120" style="border: none; padding: 8px 12px 8px 0; text-align: center; vertical-align: middle;">' +
    `<img src="${safeThumb}" width="105" style="width: 105px; height: auto; border-radius: 8px; display: block; margin: 0 auto;">` +
    '</td>' +
    '</tr>' +
    '</table>'
  );
}

/**
 * YAML スカラー値（意味: ...）を安全に整形する。
 * @param {string} value
 */
export function formatYamlScalar(value) {
  const single = toSingleLineText(value);
  if (!single) {
    return '';
  }

  // YAML 構文に影響しうる文字を含む場合のみダブルクォートで安全に包む
  if (/[:#[\]{}&*!|>'"%@`]|^(?:true|false|null|~|-|\?)\b/i.test(single)) {
    const escaped = single.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `"${escaped}"`;
  }

  return single;
}

/**
 * 日付指定（YYYY-MM-DD 文字列または Date）を JST の YYYY-MM-DD へ正規化する。
 * @param {string | Date | null | undefined} dateInput
 */
function resolveIsoDate(dateInput) {
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
  }
  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    return getTodayJstIsoDate(dateInput);
  }
  return getTodayJstIsoDate();
}

/**
 * 新規作成ノート用テンプレート（YAMLフロントマター＋1行HTMLカード）を生成する。
 * 先頭YAMLは 意味 / Created / Updated の3項目に統一し、Waypoint は付与しない。
 * @param {{ meaning: string, cardHtml: string, date?: string | Date }} params
 */
export function buildNewNoteMarkdown({ meaning, cardHtml, date } = {}) {
  const safeMeaning = formatYamlScalar(meaning);
  const meaningLine = safeMeaning ? `意味: ${safeMeaning}` : '意味:';
  const isoDate = resolveIsoDate(date);
  const cleanCard = toSingleLineText(cardHtml);

  return `---\n${meaningLine}\nCreated: ${isoDate}\nUpdated: ${isoDate}\n---\n\n${cleanCard}\n`;
}

/**
 * 既存 Markdown 本文へ 1行 HTML カードを確定ルールどおりに挿入する。
 *
 * ルール:
 * 1. 先頭に YAML フロントマター（--- ... ---）がある場合、その直下を起点とする。
 *    また、フロントマター内に既存の Updated: プロパティがある場合のみ当日日付（YYYY-MM-DD）へ自動更新する。
 *    （YAML なし／Updated: なしの場合は追加・変更せず維持する）
 * 2. 起点から連続する <table ...> カード群（カード間の空行は許容）がある場合、
 *    連続する一番下のカードの直下に空行を挟んで追記する。
 *    （途中に本文・見出し等が現れた時点で連続終了とみなし、本文領域は壊さない）
 * 3. フロントマターあり＆連続カードなし → フロントマター直下に空行を挟んで挿入。
 * 4. フロントマターなし＆連続カードなし → 先頭に追記。
 *
 * @param {string} existingMarkdown
 * @param {string} cardHtml
 * @param {{ updatedDate?: string | Date }} [options]
 */
export function insertCardIntoMarkdown(existingMarkdown, cardHtml, options = {}) {
  const cleanCard = toSingleLineText(cardHtml);
  const original = String(existingMarkdown ?? '');
  const hasBom = original.startsWith('\uFEFF');
  const withoutBom = hasBom ? original.slice(1) : original;
  const usesCrlf = withoutBom.includes('\r\n');
  const normalized = withoutBom.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  if (!normalized.trim()) {
    const out = `${cleanCard}\n`;
    return (hasBom ? '\uFEFF' : '') + (usesCrlf ? out.replace(/\n/g, '\r\n') : out);
  }

  const hadTrailingNewline = normalized.endsWith('\n');
  const lines = normalized.split('\n');
  // 末尾改行由来の最後の空要素を除いて行配列として扱う
  if (hadTrailingNewline && lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  // 1) YAML フロントマター判定
  let fmEndIndex = -1;
  if (lines.length >= 2 && lines[0].trim() === '---') {
    for (let i = 1; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (trimmed === '---' || trimmed === '...') {
        fmEndIndex = i;
        break;
      }
    }
  }

  // 1.5) 既存 YAML フロントマターに Updated: がある場合のみ当日日付へ自動更新
  if (fmEndIndex >= 2) {
    const isoDate = resolveIsoDate(options?.updatedDate);
    for (let i = 1; i < fmEndIndex; i += 1) {
      if (/^Updated\s*:/.test(lines[i])) {
        lines[i] = `Updated: ${isoDate}`;
        break;
      }
    }
  }

  const bodyStartIndex = fmEndIndex >= 0 ? fmEndIndex + 1 : 0;

  // 2) 起点から連続する <table カード群の最終行を検出
  let lastCardEndIndex = -1;
  for (let i = bodyStartIndex; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed === '') {
      continue;
    }

    if (/^<table\b/i.test(trimmed)) {
      let endIdx = i;
      if (!/<\/table>/i.test(trimmed)) {
        for (let j = i + 1; j < lines.length; j += 1) {
          endIdx = j;
          if (/<\/table>/i.test(lines[j])) {
            break;
          }
        }
      }
      lastCardEndIndex = endIdx;
      i = endIdx;
      continue;
    }

    // 非カード行（見出し・本文・箇条書き等）に到達したら連続終了
    break;
  }

  const trimLeadingEmpty = (arr) => {
    let idx = 0;
    while (idx < arr.length && arr[idx].trim() === '') {
      idx += 1;
    }
    return arr.slice(idx);
  };

  let resultLines = [];

  if (lastCardEndIndex >= 0) {
    // 連続する一番下のカードの直下に空行を挟んで追記
    const before = lines.slice(0, lastCardEndIndex + 1);
    const after = trimLeadingEmpty(lines.slice(lastCardEndIndex + 1));
    resultLines = [...before, '', cleanCard];
    if (after.length > 0) {
      resultLines.push('', ...after);
    }
  } else if (fmEndIndex >= 0) {
    // YAML フロントマター直下に空行を挟んで挿入
    const frontmatter = lines.slice(0, fmEndIndex + 1);
    const after = trimLeadingEmpty(lines.slice(fmEndIndex + 1));
    resultLines = [...frontmatter, '', cleanCard];
    if (after.length > 0) {
      resultLines.push('', ...after);
    }
  } else {
    // フロントマターなし・カードなし → 先頭に追記
    const rest = trimLeadingEmpty(lines);
    resultLines = [cleanCard];
    if (rest.length > 0) {
      resultLines.push('', ...rest);
    }
  }

  const joined = `${resultLines.join('\n')}\n`;
  return (hasBom ? '\uFEFF' : '') + (usesCrlf ? joined.replace(/\n/g, '\r\n') : joined);
}
