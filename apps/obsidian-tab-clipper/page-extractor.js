/**
 * アクティブタブの URL・タイトル・本文・OGP 情報を安全に取得するモジュール。
 * - URL はクエリパラメータ（udm=50 等）を含め一切削らず完全保持する。
 * - PDF や chrome:// 等のスクリプト注入不可ページでも例外で止めず、URL とタイトルを返却する。
 */

const MAX_BODY_CHARS = 5000;

function extractDomMetadataInPage(maxChars) {
  const getMeta = (selectors) => {
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      const val = el?.getAttribute('content')?.trim();
      if (val) {
        return val;
      }
    }
    return null;
  };

  const ogImage = getMeta([
    'meta[property="og:image:secure_url"]',
    'meta[property="og:image"]',
    'meta[name="og:image"]',
  ]);

  const twitterImage = getMeta([
    'meta[name="twitter:image"]',
    'meta[property="twitter:image"]',
    'meta[name="twitter:image:src"]',
  ]);

  const metaDescription =
    getMeta([
      'meta[property="og:description"]',
      'meta[name="description"]',
      'meta[name="twitter:description"]',
    ]) || '';

  const candidateRoot =
    document.querySelector('main') ||
    document.querySelector('article') ||
    document.querySelector('[role="main"]');

  let rawText = '';
  if (candidateRoot?.innerText && candidateRoot.innerText.trim().length >= 120) {
    rawText = candidateRoot.innerText;
  } else if (document.body?.innerText) {
    rawText = document.body.innerText;
  }

  const normalizedBody = rawText
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxChars);

  const extractGeminiSelectedTitle = () => {
    if ((location.hostname || '').toLowerCase() !== 'gemini.google.com') {
      return '';
    }

    const ignoredTitles = /^(?:Google\s+Gemini|Gemini|新しいチャット|New\s+chat)$/i;
    const pickValidText = (el) => {
      if (!el) return '';
      const text = (el.textContent || '')
        .replace(/[\r\n\t]+/g, ' ')
        .trim();
      if (!text || text.length > 200 || ignoredTitles.test(text)) {
        return '';
      }
      return text;
    };

    const selectedSelectors = [
      '[data-test-id="conversation"].selected .conversation-title',
      '.conversation.selected .conversation-title',
      'a.selected .conversation-title',
      '[aria-current="page"] .conversation-title',
      '[aria-selected="true"] .conversation-title',
      'top-bar-actions [data-test-id="conversation-title"]',
      'header [data-test-id="conversation-title"]',
      '.conversation-title-container .conversation-title',
    ];

    for (const selector of selectedSelectors) {
      const val = pickValidText(document.querySelector(selector));
      if (val) {
        return val;
      }
    }

    // URL のチャットIDに一致するサイドバーのリンク要素からタイトルを取得（他チャット誤取得を防止）
    const pathMatch = (location.pathname || '').match(/\/(?:app|gem\/[^/]+)\/([A-Za-z0-9_-]+)/);
    if (pathMatch?.[1]) {
      const chatId = pathMatch[1];
      const links = document.querySelectorAll('a[href]');
      for (const link of links) {
        const href = link.getAttribute('href') || '';
        if (!href.includes(chatId)) {
          continue;
        }
        const titleEl = link.querySelector('.conversation-title') || link;
        const val = pickValidText(titleEl);
        if (val) {
          return val;
        }
      }
    }

    return '';
  };

  return {
    documentTitle: (document.title || '').trim(),
    geminiSelectedTitle: extractGeminiSelectedTitle(),
    ogImage,
    twitterImage,
    metaDescription,
    bodyText: normalizedBody,
  };
}

function isScriptableUrl(url) {
  if (!url) {
    return false;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'chromewebstore.google.com' || (host === 'chrome.google.com' && parsed.pathname.startsWith('/webstore'))) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 現在ウィンドウのアクティブタブからページ情報を取得する。
 * @param {{
 *   windowId?: number | null,
 *   tabsApi?: typeof chrome.tabs,
 *   scriptingApi?: typeof chrome.scripting
 * }} [options]
 */
export async function extractActiveTabPageInfo({
  windowId = null,
  tabsApi = globalThis.chrome?.tabs,
  scriptingApi = globalThis.chrome?.scripting,
} = {}) {
  if (!tabsApi) {
    throw new Error('Chrome Tabs API が利用できません。');
  }

  const query = windowId != null ? { active: true, windowId } : { active: true, currentWindow: true };
  const [activeTab] = await tabsApi.query(query);

  if (!activeTab) {
    throw new Error('アクティブなタブが見つかりません。');
  }

  const url = String(activeTab.url || activeTab.pendingUrl || '').trim();
  if (!url) {
    throw new Error('アクティブタブのURLを取得できませんでした。');
  }

  const fallbackTitle = String(activeTab.title || '').trim();
  const baseInfo = {
    tabId: activeTab.id,
    url,
    title: fallbackTitle || url,
    tabTitle: fallbackTitle,
    documentTitle: '',
    geminiSelectedTitle: '',
    ogImage: null,
    twitterImage: null,
    metaDescription: '',
    bodyText: '',
    contentExtracted: false,
  };

  if (!scriptingApi || activeTab.id == null || !isScriptableUrl(url)) {
    return baseInfo;
  }

  try {
    const results = await scriptingApi.executeScript({
      target: { tabId: activeTab.id },
      func: extractDomMetadataInPage,
      args: [MAX_BODY_CHARS],
    });

    const extracted = results?.[0]?.result;
    if (!extracted) {
      return baseInfo;
    }

    const hasContent = Boolean(extracted.bodyText || extracted.metaDescription || extracted.ogImage || extracted.twitterImage);
    const documentTitle = String(extracted.documentTitle || '').trim();
    const geminiSelectedTitle = String(extracted.geminiSelectedTitle || '').trim();

    return {
      tabId: activeTab.id,
      url,
      title: documentTitle || fallbackTitle || url,
      tabTitle: fallbackTitle,
      documentTitle,
      geminiSelectedTitle,
      ogImage: extracted.ogImage || null,
      twitterImage: extracted.twitterImage || null,
      metaDescription: extracted.metaDescription || '',
      bodyText: extracted.bodyText || '',
      contentExtracted: hasContent,
    };
  } catch {
    // PDF・保護ページ・通信途中のページ等ではフォールバックして URL とタイトルから要約する
    return baseInfo;
  }
}
