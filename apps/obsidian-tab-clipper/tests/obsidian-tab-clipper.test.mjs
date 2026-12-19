import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  executeTabJump,
  executeTabMove,
  parseTabPositionInput,
  planTabJump,
  planTabMove,
  simulateOperations,
} from '../tab-mover.js';
import {
  buildHtmlCard,
  buildNewNoteMarkdown,
  insertCardIntoMarkdown,
  resolveThumbnailUrl,
} from '../card-formatter.js';
import {
  DEFAULT_SETTINGS,
  RECOMMENDED_GEMINI_MODELS,
  SETTINGS_STORAGE_KEY,
  loadSettings,
  normalizeSettings,
} from '../storage.js';
import {
  isGeminiChatUrl,
  isGenericGeminiTitle,
  parseGeminiSummaryJson,
  resolveGeminiPreservedTitle,
  stripGeminiTitleSuffix,
  summarizePageWithGemini,
} from '../gemini-api.js';
import { extractActiveTabPageInfo } from '../page-extractor.js';
import { getTodayDfbDirPath, getTodayJstIsoDate } from '../date-path.js';
import { searchHybridVaultFiles } from '../vault-search.js';
import { decodeBase64ToUtf8, encodeUtf8ToBase64, saveCardToGitHubFile } from '../github-api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');

function makeTabs(count, { pinnedCount = 0, activeIndex = 0 } = {}) {
  return Array.from({ length: count }, (_, idx) => ({
    id: 100 + idx,
    index: idx,
    pinned: idx < pinnedCount,
    active: idx === activeIndex,
    title: `Tab ${idx + 1}`,
  }));
}

/* ============================================================================
 * 1. 番号指定タブジャンプ & 既存移動/入れ替え維持
 * ========================================================================== */

test('planTabJump: 通常タブから指定番号（2桁含む）へ切り替え計画を作れる', () => {
  const tabs = makeTabs(12, { pinnedCount: 2, activeIndex: 4 });
  const plan = planTabJump({ tabs, requestedPosition: 11 });

  assert.equal(plan.ok, true);
  assert.equal(plan.noop, false);
  assert.equal(plan.mode, 'jump');
  assert.equal(plan.fromPosition, 5);
  assert.equal(plan.toPosition, 11);
  assert.equal(plan.clampedReason, null);
  assert.equal(plan.targetTabId, 110);
});

test('planTabJump: ピン留めタブへのジャンプおよびピン留めタブからのジャンプを許可する', () => {
  const tabsFromNormal = makeTabs(6, { pinnedCount: 2, activeIndex: 4 });
  const toPinned = planTabJump({ tabs: tabsFromNormal, requestedPosition: 1 });

  assert.equal(toPinned.ok, true);
  assert.equal(toPinned.noop, false);
  assert.equal(toPinned.toPosition, 1);
  assert.equal(toPinned.targetTabId, 100);
  assert.equal(toPinned.targetTabPinned, true);
  assert.equal(toPinned.clampedReason, null);

  const tabsFromPinned = makeTabs(6, { pinnedCount: 2, activeIndex: 0 });
  const fromPinned = planTabJump({ tabs: tabsFromPinned, requestedPosition: 4 });

  assert.equal(fromPinned.ok, true);
  assert.equal(fromPinned.noop, false);
  assert.equal(fromPinned.fromPosition, 1);
  assert.equal(fromPinned.toPosition, 4);
  assert.equal(fromPinned.targetTabId, 103);
});

test('planTabJump: 1未満は1番目へ、総数超は右端へクランプする', () => {
  const tabs = makeTabs(5, { pinnedCount: 2, activeIndex: 3 });

  const low = planTabJump({ tabs, requestedPosition: 0 });
  assert.equal(low.ok, true);
  assert.equal(low.toPosition, 1);
  assert.equal(low.targetTabId, 100);
  assert.equal(low.clampedReason, 'BELOW_MIN');

  const negative = planTabJump({ tabs, requestedPosition: -9 });
  assert.equal(negative.ok, true);
  assert.equal(negative.toPosition, 1);
  assert.equal(negative.targetTabId, 100);
  assert.equal(negative.clampedReason, 'BELOW_MIN');

  const high = planTabJump({ tabs, requestedPosition: 99 });
  assert.equal(high.ok, true);
  assert.equal(high.toPosition, 5);
  assert.equal(high.targetTabId, 104);
  assert.equal(high.clampedReason, 'ABOVE_MAX');
});

test('executeTabJump: 全角数字を解釈し chrome.tabs.update(id, { active: true }) を呼ぶ', async () => {
  const tabs = makeTabs(12, { pinnedCount: 2, activeIndex: 3 });
  const updatedCalls = [];
  const movedCalls = [];

  const mockTabsApi = {
    async query() {
      return tabs;
    },
    async update(tabId, props) {
      updatedCalls.push({ tabId, props });
    },
    async move(tabId, props) {
      movedCalls.push({ tabId, props });
    },
  };

  const result = await executeTabJump({ rawInput: '１２', tabsApi: mockTabsApi });
  assert.equal(result.ok, true);
  assert.equal(result.toPosition, 12);
  assert.deepEqual(updatedCalls, [{ tabId: 111, props: { active: true } }]);
  assert.equal(movedCalls.length, 0);

  // すでにアクティブなタブ指定は noop で update を呼ばない
  const noopResult = await executeTabJump({ rawInput: '4', tabsApi: mockTabsApi });
  assert.equal(noopResult.ok, true);
  assert.equal(noopResult.noop, true);
  assert.equal(updatedCalls.length, 1);
});

test('既存機能維持: 割り込み(insert)・入れ替え(swap)・ピン留め保護が維持されている', async () => {
  const tabs = makeTabs(6, { pinnedCount: 2, activeIndex: 4 });

  // 割り込み（ピン留め領域指定はピン留め直後の3番目へ丸め）
  const insertPlan = planTabMove({ tabs, requestedPosition: 1, mode: 'insert' });
  assert.equal(insertPlan.ok, true);
  assert.equal(insertPlan.toPosition, 3);
  assert.equal(insertPlan.clampedReason, 'PINNED_PROTECTED');
  const afterInsert = simulateOperations(tabs, insertPlan.operations);
  assert.deepEqual(
    afterInsert.map((t) => t.id),
    [100, 101, 104, 102, 103, 105]
  );

  // 入れ替え（5番目と3番目）
  const swapPlan = planTabMove({ tabs, requestedPosition: 3, mode: 'swap' });
  assert.equal(swapPlan.ok, true);
  assert.equal(swapPlan.mode, 'swap');
  const afterSwap = simulateOperations(tabs, swapPlan.operations);
  assert.deepEqual(
    afterSwap.map((t) => t.id),
    [100, 101, 104, 103, 102, 105]
  );

  // ピン留めタブがアクティブな状態での移動は引き続きブロック
  const pinnedActiveTabs = makeTabs(5, { pinnedCount: 2, activeIndex: 0 });
  const blocked = planTabMove({ tabs: pinnedActiveTabs, requestedPosition: 4, mode: 'insert' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'PINNED_ACTIVE_TAB');

  // executeTabMove のモック実行確認
  const moveCalls = [];
  const res = await executeTabMove({
    rawInput: '6',
    mode: 'insert',
    tabsApi: {
      async query() {
        return tabs;
      },
      async move(tabId, props) {
        moveCalls.push({ tabId, props });
      },
    },
  });
  assert.equal(res.ok, true);
  assert.deepEqual(moveCalls, [{ tabId: 104, props: { index: 5 } }]);
});

test('parseTabPositionInput: 空文字・不正文字を弾き整数を解釈する', () => {
  assert.equal(parseTabPositionInput('').ok, false);
  assert.equal(parseTabPositionInput('abc').ok, false);
  assert.deepEqual(parseTabPositionInput('０'), { ok: true, value: 0 });
  assert.deepEqual(parseTabPositionInput('－２'), { ok: true, value: -2 });
});

/* ============================================================================
 * 2. 新規 .md 先頭YAML統一 & 既存 .md 追記時 Updated: 自動更新
 * ========================================================================== */

test('buildNewNoteMarkdown: 意味 / Created / Updated の3項目に統一し Waypoint を付与しない', () => {
  const card = buildHtmlCard({
    url: 'https://example.com/article?udm=50&foo=bar',
    title: 'テスト記事',
    summary: 'テスト要約です。',
    thumbnailUrl: 'https://example.com/og.png',
  });

  const md = buildNewNoteMarkdown({
    meaning: 'テスト記事の要点まとめ',
    cardHtml: card,
    date: '2026-12-19',
  });

  assert.equal(
    md,
    `---\n意味: テスト記事の要点まとめ\nCreated: 2026-12-19\nUpdated: 2026-12-19\n---\n\n${card}\n`
  );
  assert.equal(/Waypoint/i.test(md), false);
});

test('buildNewNoteMarkdown: Date 指定時は JST 日付へ変換される', () => {
  // UTC 2026-12-19T16:30:00Z は JST 2026-12-20 01:30:00
  const utcLateNight = new Date('2026-12-19T16:30:00Z');
  const md = buildNewNoteMarkdown({
    meaning: 'コロン: を含む概要',
    cardHtml: '<table><tr><td>card</td></tr></table>',
    date: utcLateNight,
  });

  assert.match(md, /^---\n意味: "コロン: を含む概要"\nCreated: 2026-12-20\nUpdated: 2026-12-20\n---\n\n<table/);
  assert.equal(/Waypoint/i.test(md), false);
});

test('insertCardIntoMarkdown: YAML内に Updated: がある場合のみ当日日付へ自動更新する', () => {
  const existing = [
    '---',
    '意味: 既存ノート',
    'Waypoint: false',
    'Created: 2026-11-23',
    'Updated: 2026-12-01',
    '---',
    '',
    '<table><tr><td>old</td></tr></table>',
    '',
    '## 本文',
    'Updated: 2000-01-01',
    '',
  ].join('\n');

  const newCard = '<table><tr><td>new</td></tr></table>';
  const result = insertCardIntoMarkdown(existing, newCard, { updatedDate: '2026-12-19' });

  const expected = [
    '---',
    '意味: 既存ノート',
    'Waypoint: false',
    'Created: 2026-11-23',
    'Updated: 2026-12-19',
    '---',
    '',
    '<table><tr><td>old</td></tr></table>',
    '',
    '<table><tr><td>new</td></tr></table>',
    '',
    '## 本文',
    'Updated: 2000-01-01',
    '',
  ].join('\n');

  assert.equal(result, expected);
});

test('insertCardIntoMarkdown: Updated: が空値でも当日日付へ更新され、CRLF/BOM を維持する', () => {
  const existing = '\uFEFF---\r\n意味: テスト\r\nUpdated:\r\n---\r\n\r\n本文です。\r\n';
  const newCard = '<table><tr><td>card</td></tr></table>';
  const result = insertCardIntoMarkdown(existing, newCard, { updatedDate: '2026-12-19' });

  assert.equal(
    result,
    '\uFEFF---\r\n意味: テスト\r\nUpdated: 2026-12-19\r\n---\r\n\r\n<table><tr><td>card</td></tr></table>\r\n\r\n本文です。\r\n'
  );
});

test('insertCardIntoMarkdown: YAMLあり・Updated: なしは Updated を追加せず維持する', () => {
  const existing = [
    '---',
    '意味:',
    'Waypoint: true',
    '---',
    '',
    '### メモ',
    '',
  ].join('\n');

  const newCard = '<table><tr><td>card</td></tr></table>';
  const result = insertCardIntoMarkdown(existing, newCard, { updatedDate: '2026-12-19' });

  assert.equal(
    result,
    ['---', '意味:', 'Waypoint: true', '---', '', newCard, '', '### メモ', ''].join('\n')
  );
  assert.equal(result.includes('Updated:'), false);
});

test('insertCardIntoMarkdown: YAMLなしはYAMLを追加せず本文中の Updated: も触らない', () => {
  const existing = '# タイトル\nUpdated: 2025-05-05\n本文\n';
  const newCard = '<table><tr><td>card</td></tr></table>';
  const result = insertCardIntoMarkdown(existing, newCard, { updatedDate: '2026-12-19' });

  assert.equal(result, `${newCard}\n\n# タイトル\nUpdated: 2025-05-05\n本文\n`);
});

/* ============================================================================
 * 3. Gemini モデル名デフォルト修正 & 既存保存値非上書き
 * ========================================================================== */

test('storage: 未設定時デフォルトは gemini-3.5-flash-lite、予備候補は gemini-3.8-flash、既存保存値は上書きしない', async () => {
  assert.equal(DEFAULT_SETTINGS.geminiModel, 'gemini-3.5-flash-lite');
  assert.deepEqual(RECOMMENDED_GEMINI_MODELS, ['gemini-3.5-flash-lite', 'gemini-3.8-flash']);

  // 未設定・空文字 -> デフォルト適用
  assert.equal(normalizeSettings({}).geminiModel, 'gemini-3.5-flash-lite');
  assert.equal(normalizeSettings({ geminiModel: '   ' }).geminiModel, 'gemini-3.5-flash-lite');

  // 既存保存値（旧モデルや任意カスタム値）は上書きしない
  let setCalled = false;
  const mockStorage = {
    async get(key) {
      assert.equal(key, SETTINGS_STORAGE_KEY);
      return {
        [SETTINGS_STORAGE_KEY]: {
          githubPat: 'dummy-pat-for-test',
          githubRepo: 'owner/repo',
          githubBranch: 'main',
          geminiApiKey: 'dummy-key-for-test',
          geminiModel: 'gemini-3.8-flash',
        },
      };
    },
    async set() {
      setCalled = true;
    },
  };

  const loaded = await loadSettings(mockStorage);
  assert.equal(loaded.geminiModel, 'gemini-3.8-flash');
  assert.equal(setCalled, false);

  const loadedCustom = await loadSettings({
    async get() {
      return { [SETTINGS_STORAGE_KEY]: { geminiModel: 'custom-saved-model' } };
    },
    async set() {
      setCalled = true;
    },
  });
  assert.equal(loadedCustom.geminiModel, 'custom-saved-model');
  assert.equal(setCalled, false);
});

test('gemini-api: モデル未指定時は gemini-3.5-flash-lite を使い、指定時は既存値を尊重し、404案内を含む', async () => {
  const requestedUrls = [];
  const mockFetch = async (url) => {
    requestedUrls.push(url);
    return {
      ok: true,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ title: 'T', summary: 'S', meaning: 'M' }) }],
              },
            },
          ],
        };
      },
    };
  };

  await summarizePageWithGemini({
    apiKey: 'test-only-key',
    model: '',
    pageInfo: { url: 'https://example.com', title: 'Ex', contentExtracted: true },
    fetchImpl: mockFetch,
  });
  assert.match(requestedUrls[0], /\/models\/gemini-3\.5-flash-lite:generateContent$/);

  await summarizePageWithGemini({
    apiKey: 'test-only-key',
    model: 'gemini-3.8-flash',
    pageInfo: { url: 'https://example.com', title: 'Ex', contentExtracted: true },
    fetchImpl: mockFetch,
  });
  assert.match(requestedUrls[1], /\/models\/gemini-3\.8-flash:generateContent$/);

  await assert.rejects(
    () =>
      summarizePageWithGemini({
        apiKey: 'test-only-key',
        model: 'missing-model',
        pageInfo: { url: 'https://example.com', title: 'Ex', contentExtracted: true },
        fetchImpl: async () => ({
          ok: false,
          status: 404,
          async json() {
            return { error: { message: 'Not Found' } };
          },
        }),
      }),
    /gemini-3\.5-flash-lite.*gemini-3\.8-flash/
  );
});

/* ============================================================================
 * 4. UI・ドキュメント整合 & 回帰テスト
 * ========================================================================== */

test('UI整合: sidepanel.html / options.html / sidepanel.js に工程4の変更が反映されている', () => {
  const sidepanelHtml = fs.readFileSync(path.join(APP_DIR, 'sidepanel.html'), 'utf8');
  const optionsHtml = fs.readFileSync(path.join(APP_DIR, 'options.html'), 'utf8');
  const sidepanelJs = fs.readFileSync(path.join(APP_DIR, 'sidepanel.js'), 'utf8');

  // ジャンプボタン・Ctrl+Enter案内
  assert.match(sidepanelHtml, /id="jump-tab-btn"/);
  assert.match(sidepanelHtml, /切替\/ジャンプ/);
  assert.match(sidepanelHtml, /Ctrl\+Enter/);

  // Gemini モデルデフォルトと予備案内（旧モデルIDが残っていないこと）
  for (const html of [sidepanelHtml, optionsHtml]) {
    assert.match(html, /gemini-3\.5-flash-lite/);
    assert.match(html, /gemini-3\.8-flash/);
    assert.equal(html.includes('gemini-2.5-flash'), false);
    assert.equal(html.includes('gemini-2.5-pro'), false);
    assert.equal(html.includes('gemini-2.0-flash'), false);
  }

  // Ctrl+Enter ハンドラと既存 Enter / Shift+Enter の維持
  assert.match(sidepanelJs, /event\.ctrlKey/);
  assert.match(sidepanelJs, /handleTabJump/);
  assert.match(sidepanelJs, /event\.shiftKey \? 'swap' : 'insert'/);
});

test('回帰確認: date-path / vault-search / thumbnail / github-api 409リトライ', async () => {
  const sampleDate = new Date('2026-12-19T03:00:00Z');
  assert.equal(getTodayJstIsoDate(sampleDate), '2026-12-19');
  assert.equal(
    getTodayDfbDirPath(sampleDate),
    'Mainストレージ/山口晃央/Past：山口晃央の過去/DFB/│25歳~30歳/〔2026年〕/〔12月〕/2026-12-19'
  );

  const thumb = resolveThumbnailUrl({ pageUrl: 'https://gemini.google.com/app/123' });
  assert.equal(thumb.source, 'site-rule');

  const hits = searchHybridVaultFiles({
    query: '2026-12-19',
    todayPaths: ['Mainストレージ/a/2026-12-19.md'],
    cachedPaths: ['Mainストレージ/a/2026-12-19.md', 'Mainストレージ/b/old.md'],
    todayDirPath: 'Mainストレージ/a',
  });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].isToday, true);

  // UTF-8 Base64 往復
  const sampleText = '意味: 日本語テスト🔎';
  assert.equal(decodeBase64ToUtf8(encodeUtf8ToBase64(sampleText)), sampleText);

  // 409 Conflict 1回リトライ確認
  let putAttempts = 0;
  const mockFetch = async (_url, init) => {
    if (init.method === 'GET') {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            type: 'file',
            sha: `sha-${putAttempts}`,
            content: encodeUtf8ToBase64('---\n意味: test\nUpdated: 2026-12-01\n---\n\n本文\n'),
          };
        },
      };
    }
    putAttempts += 1;
    if (putAttempts === 1) {
      return {
        ok: false,
        status: 409,
        async json() {
          return { message: 'Conflict' };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          content: { sha: 'sha-final', html_url: 'https://github.com/owner/repo/blob/main/a.md' },
          commit: { sha: 'commit-1' },
        };
      },
    };
  };

  const saved = await saveCardToGitHubFile({
    pat: 'dummy-pat-value',
    repo: 'owner/repo',
    branch: 'main',
    filePath: 'Mainストレージ/a.md',
    commitMessage: 'test commit',
    buildUpdatedContent: ({ currentContent }) =>
      insertCardIntoMarkdown(currentContent, '<table><tr><td>c</td></tr></table>', {
        updatedDate: '2026-12-19',
      }),
    fetchImpl: mockFetch,
  });

  assert.equal(saved.retried, true);
  assert.equal(putAttempts, 2);
});

/* ============================================================================
 * 5. Gemini チャット保存時の規格化タイトル保持・サフィックス除去・フォールバック
 * ========================================================================== */

test('stripGeminiTitleSuffix: 末尾の固定サフィックスのみ除去し絵文字・記号を1文字も削らず保持する', () => {
  assert.equal(
    stripGeminiTitleSuffix('📝：「Obsidian連携＆タブ操作Chrome拡張」 - Google Gemini'),
    '📝：「Obsidian連携＆タブ操作Chrome拡張」'
  );
  assert.equal(
    stripGeminiTitleSuffix('♜：「全体管制塔」 - Gemini'),
    '♜：「全体管制塔」'
  );
  assert.equal(
    stripGeminiTitleSuffix('👨‍💻-①：「自動開発OS構築」 – Google Gemini'),
    '👨‍💻-①：「自動開発OS構築」'
  );
  assert.equal(
    stripGeminiTitleSuffix('👨‍💻-①：「自動開発OS構築」 | Gemini'),
    '👨‍💻-①：「自動開発OS構築」'
  );
  assert.equal(
    stripGeminiTitleSuffix('✅️：「テスト」｜Google Gemini'),
    '✅️：「テスト」'
  );
  // タイトル途中の "Gemini" や末尾サフィックス無しはそのまま保持
  assert.equal(
    stripGeminiTitleSuffix('📝：「Gemini API連携」 - Google Gemini'),
    '📝：「Gemini API連携」'
  );
  assert.equal(
    stripGeminiTitleSuffix('📝：「Obsidian連携＆タブ操作Chrome拡張」'),
    '📝：「Obsidian連携＆タブ操作Chrome拡張」'
  );
  assert.equal(stripGeminiTitleSuffix('My-Gemini'), 'My-Gemini');
});

test('isGeminiChatUrl / isGenericGeminiTitle / resolveGeminiPreservedTitle: 優先順位とフォールバック判定', () => {
  assert.equal(isGeminiChatUrl('https://gemini.google.com/app/c123ca31c68ff83f'), true);
  assert.equal(isGeminiChatUrl('https://GEMINI.GOOGLE.COM/u/0/app/abc'), true);
  assert.equal(isGeminiChatUrl('https://example.com/app/123'), false);

  assert.equal(isGenericGeminiTitle('Google Gemini'), true);
  assert.equal(isGenericGeminiTitle('Gemini'), true);
  assert.equal(isGenericGeminiTitle('  google  gemini  '), true);
  assert.equal(isGenericGeminiTitle('https://gemini.google.com/app/123', 'https://gemini.google.com/app/123'), true);
  assert.equal(isGenericGeminiTitle('📝：「Gemini」'), false);

  // 1) tabTitle が規格化タイトルならそのまま最優先採用
  assert.equal(
    resolveGeminiPreservedTitle({
      url: 'https://gemini.google.com/app/c123ca31c68ff83f',
      tabTitle: '📝：「Obsidian連携＆タブ操作Chrome拡張」 - Google Gemini',
      documentTitle: 'Google Gemini',
      geminiSelectedTitle: '別候補',
    }),
    '📝：「Obsidian連携＆タブ操作Chrome拡張」'
  );

  // 2) tabTitle が汎用名でも documentTitle に固有タイトルがあれば採用
  assert.equal(
    resolveGeminiPreservedTitle({
      url: 'https://gemini.google.com/app/c123ca31c68ff83f',
      tabTitle: 'Google Gemini',
      documentTitle: '♜：「管制塔チャット」 - Gemini',
    }),
    '♜：「管制塔チャット」'
  );

  // 3) tabTitle / documentTitle ともに汎用名でもページ内選択中タイトルがあれば採用
  assert.equal(
    resolveGeminiPreservedTitle({
      url: 'https://gemini.google.com/app/c123ca31c68ff83f',
      tabTitle: 'Google Gemini',
      documentTitle: 'Gemini',
      title: 'Google Gemini',
      geminiSelectedTitle: '👨‍💻-①：「ページ内選択タイトル」',
    }),
    '👨‍💻-①：「ページ内選択タイトル」'
  );

  // 4) 汎用名のみでチャット固有タイトルが取れない場合は null（AI生成フォールバック）
  assert.equal(
    resolveGeminiPreservedTitle({
      url: 'https://gemini.google.com/app/c123ca31c68ff83f',
      tabTitle: 'Google Gemini',
      documentTitle: 'Gemini',
      title: 'Google Gemini',
      geminiSelectedTitle: '',
    }),
    null
  );

  // 5) gemini.google.com 以外のページは常に null（従来どおりAIタイトル生成）
  assert.equal(
    resolveGeminiPreservedTitle({
      url: 'https://example.com/article',
      tabTitle: '📝：「一般記事」 - Google Gemini',
      documentTitle: '📝：「一般記事」 - Google Gemini',
    }),
    null
  );
});

test('summarizePageWithGemini: gemini.google.com の規格化タイトルはAI生成させずそのまま保持し、要約文のみAI生成する', async () => {
  const capturedPrompts = [];
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    capturedPrompts.push(body.contents[0].parts[0].text);
    return {
      ok: true,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [
                  {
                    // 万一AIが別のtitleを返しても無視され、summary/meaningだけ採用されること
                    text: JSON.stringify({
                      title: 'AIが言い換えてしまった別タイトル',
                      summary: 'Obsidian連携とタブ操作を行うChrome拡張機能の設計・改修ログです。',
                      meaning: 'Chrome拡張機能の設計と改修ログ',
                    }),
                  },
                ],
              },
            },
          ],
        };
      },
    };
  };

  const result = await summarizePageWithGemini({
    apiKey: 'test-only-key',
    model: 'gemini-3.5-flash-lite',
    pageInfo: {
      url: 'https://gemini.google.com/app/c123ca31c68ff83f',
      tabTitle: '📝：「Obsidian連携＆タブ操作Chrome拡張」 - Google Gemini',
      documentTitle: '📝：「Obsidian連携＆タブ操作Chrome拡張」 - Google Gemini',
      title: '📝：「Obsidian連携＆タブ操作Chrome拡張」 - Google Gemini',
      bodyText: 'Chrome拡張機能の開発ログ本文...',
      contentExtracted: true,
    },
    fetchImpl: mockFetch,
  });

  // タイトルは1文字も変えず規格化タイトルがそのまま残る
  assert.equal(result.title, '📝：「Obsidian連携＆タブ操作Chrome拡張」');
  // 要約文・意味は従来どおりAI生成結果が使われる
  assert.equal(result.summary, 'Obsidian連携とタブ操作を行うChrome拡張機能の設計・改修ログです。');
  assert.equal(result.meaning, 'Chrome拡張機能の設計と改修ログ');
  // プロンプトでAIに "title" キーを生成させていないこと
  assert.equal(capturedPrompts[0].includes('"title"'), false);
  assert.match(capturedPrompts[0], /"summary"/);

  // buildHtmlCard に渡しても絵文字・記号がそのまま保持されること
  const card = buildHtmlCard({
    url: 'https://gemini.google.com/app/c123ca31c68ff83f',
    title: result.title,
    summary: result.summary,
    thumbnailUrl: resolveThumbnailUrl({ pageUrl: 'https://gemini.google.com/app/c123ca31c68ff83f' }).url,
  });
  assert.equal(card.includes('>📝：「Obsidian連携＆タブ操作Chrome拡張」</a>'), true);
  assert.equal(card.includes('\n'), false);
});

test('summarizePageWithGemini: gemini.google.com でも汎用タイトルのみの場合は従来のAIタイトル生成へフォールバックする', async () => {
  const capturedPrompts = [];
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    capturedPrompts.push(body.contents[0].parts[0].text);
    return {
      ok: true,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      title: 'AIフォールバック生成タイトル',
                      summary: 'チャット内容の要約文です。',
                      meaning: 'チャット内容の概要',
                    }),
                  },
                ],
              },
            },
          ],
        };
      },
    };
  };

  const result = await summarizePageWithGemini({
    apiKey: 'test-only-key',
    model: 'gemini-3.5-flash-lite',
    pageInfo: {
      url: 'https://gemini.google.com/app/c123ca31c68ff83f',
      tabTitle: 'Google Gemini',
      documentTitle: 'Google Gemini',
      title: 'Google Gemini',
      geminiSelectedTitle: '',
      bodyText: 'チャット本文...',
      contentExtracted: true,
    },
    fetchImpl: mockFetch,
  });

  assert.equal(result.title, 'AIフォールバック生成タイトル');
  assert.equal(result.summary, 'チャット内容の要約文です。');
  assert.match(capturedPrompts[0], /"title"/);
});

test('parseGeminiSummaryJson: fixedTitle 指定時はJSONパース失敗時でも規格化タイトルを保持する', () => {
  const parsed = parseGeminiSummaryJson('JSONではない平文要約です', {
    fallbackTitle: 'Google Gemini',
    fallbackUrl: 'https://gemini.google.com/app/123',
    fixedTitle: '👨‍💻-①：「テスト」',
  });
  assert.equal(parsed.title, '👨‍💻-①：「テスト」');
  assert.equal(parsed.summary, 'JSONではない平文要約です');
});

test('extractActiveTabPageInfo: tabTitle / documentTitle / geminiSelectedTitle を保持して返す', async () => {
  const info = await extractActiveTabPageInfo({
    tabsApi: {
      async query() {
        return [
          {
            id: 42,
            url: 'https://gemini.google.com/app/c123ca31c68ff83f',
            title: '📝：「Obsidian連携＆タブ操作Chrome拡張」 - Google Gemini',
          },
        ];
      },
    },
    scriptingApi: {
      async executeScript() {
        return [
          {
            result: {
              documentTitle: 'Google Gemini',
              geminiSelectedTitle: '📝：「Obsidian連携＆タブ操作Chrome拡張」',
              ogImage: null,
              twitterImage: null,
              metaDescription: '',
              bodyText: '本文抜粋テキスト',
            },
          },
        ];
      },
    },
  });

  assert.equal(info.tabTitle, '📝：「Obsidian連携＆タブ操作Chrome拡張」 - Google Gemini');
  assert.equal(info.documentTitle, 'Google Gemini');
  assert.equal(info.geminiSelectedTitle, '📝：「Obsidian連携＆タブ操作Chrome拡張」');
  assert.equal(resolveGeminiPreservedTitle(info), '📝：「Obsidian連携＆タブ操作Chrome拡張」');
});
