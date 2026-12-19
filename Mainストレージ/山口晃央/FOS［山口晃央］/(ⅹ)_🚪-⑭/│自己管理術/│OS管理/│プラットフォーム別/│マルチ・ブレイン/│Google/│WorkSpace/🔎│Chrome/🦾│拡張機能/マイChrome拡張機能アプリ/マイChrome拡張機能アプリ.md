---
意味: Chromeサイドパネルからキーボード操作でのタブ番号指定移動と、Gemini API要約付き1行HTMLカードのObsidianVault（GitHub）直接追記を行う拡張機能とマスタキー管理基盤の構築記録。
Waypoint: true
Created: 2026-12-19
Updated: 2026-12-19
---
📜：マイChrome拡張機能アプリ
## 概要・トリガー
- **呼び出しワード / 発火条件:** `chrome://extensions/shortcuts` で設定した3ショートカット（既定のサイドパネル開閉：`Alt + Shift + O`、タブ移動入力欄フォーカス、Obsidian検索窓フォーカス）
- **対象 / 連携先:**
  - 配置先：`ObsidianVault/apps/obsidian-tab-clipper/`（`main` ブランチ）
  - 連携先：GitHub API（`7426914735925814789632y-maker/ObsidianVault`）、Gemini API（`gemini-3.5-flash-lite` / Google AI Studio 無料枠）
  - 鍵・台帳管理：`GAS管理マスタ`（`MASTER_KEYS` / `SYSTEM_SHEETS` / `README_運用ルール` の3タブ構成）
- **動作:**
  - **機能①（タブ移動）：** 数値入力欄（10個以上の2桁対応・フォーカス時全選択）に番号を入れ、`Enter` で割り込み挿入、`Shift + Enter` で入れ替えスワップを実行（ピン留めタブ保護・範囲外は末尾丸め）。
  - **機能②（AIカード追記）：** 当日DFBフォルダは毎回GitHubから最新取得し、`Mainストレージ/` 全体の `.md` はキャッシュ検索（実測12,597件）＋手動更新。実行するとプレビューなしで本文/OGP抽出 → Gemini要約 → 3段階サムネ決定 → 1行 `<table>` カード生成 → YAMLフロントマター直下（または既存カード直下）へ即Push。未存在時は当日フォルダ内に `🔎：「YYYY-MM-DD」.md` または任意名で新規作成。
- **マスタキーブック:**
  - [GAS管理マスタ](https://docs.google.com/spreadsheets/d/1UcmqpuEhjzuPSnQnFzO21hcMdf1j9Afmu5ftzBdAaAU/edit)（稼働中スプシ4件：`GAS管理マスタ` / `UZU_Log` / `習慣_Log` / `家計簿_Log`）

## AIが陥りやすい罠・必須の制約事項（仕様の勘所）

「フォルダはGitHub画面じゃなくCodespacesから落とせ」
1. **GitHub Web UIにフォルダ単体ダウンロード機能がない＝**
  - `github.com` の通常画面でフォルダを右クリックしてもダウンロードは出ず、`Download ZIP` だと15,000ファイル超のリポジトリ全体を落とすことになり重い。
  - **対策:** **GitHub Codespaces** の左エクスプローラーで `apps/obsidian-tab-clipper` を右クリック → 「ダウンロード...」で単体取得する。ChromeOS実機では消さない固定フォルダ（Google Driveオフライン利用可等）へ置いて `chrome://extensions/` から読み込む。

「ショートカットの『拡張機能を有効にする』は空欄でいい」
2. **Chrome標準コマンドと専用コマンドの重複＝**
  - `chrome://extensions/shortcuts` に必ず出る「拡張機能を有効にする」は権限ではなくアイコンクリック相当の標準項目。
  - **対策:** 「拡張機能を有効にする」は未設定のままにし、専用の3項目（サイドパネル開閉・タブ移動フォーカス・Obsidian検索フォーカス）だけ割り当てる。

「Geminiモデル名は古いIDを入れると即404で止まる」
3. **非推奨モデルID指定による404エラーと課金事故＝**
  - `gemini-2.5-flash` 等の旧モデルIDは2026年12月時点で非推奨・404になる。また、定額サブスク（Google AI）とAPIキーは別枠のため誤設定に注意が必要。
  - **対策:** Google AI Studio で **請求先（クレカ）を紐づけず無料枠のみ** で発行し、モデル名は現行の **`gemini-3.5-flash-lite`**（予備：`gemini-3.8-flash`）を指定する。鍵の実値はコード・Git・ログに直書きせず、`chrome.storage.local` に端末ごとに保存し、控えのみ `GAS管理マスタ` の `MASTER_KEYS` に置く。

「1万件超の検索は『当日だけ生、全体はキャッシュ』の2段構え」
4. **GitHub API上限・遅延と既存GAS互換性の破壊＝**
  - 毎回 `Mainストレージ/` 全件を取得すると重くAPI上限にも触れる。また `GAS管理マスタ` の `MASTER_KEYS` に台帳情報を混ぜると `MasterKeyClient.gs` を壊す恐れがある。
  - **対策:** 当日DFBフォルダ（`.../│25歳~30歳/〔YYYY年〕/〔MM月〕/YYYY-MM-DD/`）のみ毎回Contents APIでリアルタイム取得し、全体一覧はTrees APIキャッシュ＋新規作成時の即時キャッシュ追加で運用する。稼働スプシ一覧は `SYSTEM_SHEETS`、運用規約は `README_運用ルール` の別タブへ分離する。

「CodespacesのAGYでは `auto` モードが出ない」
5. **コンテナ環境でのサンドボックス制限＝**
  - Codespaces の Linux コンテナでは端末サンドボックスが使えないため、`Shift + Tab` で切り替わるのは 空欄（`default`）→ `accept-edits` → `plan` の3種類のみになる。
  - **対策:** `accept-edits` を基本にし、安全なコマンドは確認画面の `2.`（この会話中は常に許可）で承認回数を減らす。


%% Waypoint %%
