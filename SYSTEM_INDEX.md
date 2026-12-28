# SYSTEM_INDEX.md — 全体管理台帳（ObsidianVault統合版）

本ファイルは `ObsidianVault` リポジトリ内で開発したツール・GAS・スクリプトを一元管理するための台帳です。
Gemini CLI は開発作業の開始時に本ファイルを確認し、完了時に必ず最新状態へ追記・更新します。

## ステータス記号
- `[TODO]`：未着手・計画中
- `[WIP]`：作成中・作業中
- `[BUG]`：エラー発生・修正中
- `[PASS]`：確認完了・承認済み
- `[DONE]`：本番反映・構築完了
- `[CHANGE]`：仕様変更・改修予定

---

## 管理台帳一覧

| ツール名 | 用途・概要 | 配置場所 | ステータス | GAS / スプレッドシート連携先 | 最終更新日 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| OS基盤（ObsidianVault自動開発OS） | ObsidianVault同居型 クラウド開発OS土台（`GEMINI.md`・`SETUP_GUIDE.md`・`.devcontainer/`・`apps/`・`.gitignore`・自動整形除外設定） | `/`（`.devcontainer/`, `GEMINI.md`, `SETUP_GUIDE.md`, `SYSTEM_INDEX.md`, `apps/`） | `[DONE]` | なし（OS本体・`clasp` / `gemini` CLI 認証済み） | 2026-12-14 |
| ObsidianVault自動整理（✅️フォルダ自動整理統合） | `✅️` / `✅` 付きフォルダの自動ノート作成・リネームおよび Vault 内プロパティ自動整理（push時＋毎日JST 03:00定期実行） | `.github/scripts/auto_organize.py`, `.github/workflows/organize.yml` | `[DONE]` | なし（GitHub Actions 自動実行） | 2026-12-14 |
| YouTubeコメントMarkdown出力ツール | APIキー不要（`youtube-comment-downloader`）でYouTube動画のコメント全件を親子階層構造つき `.md` ファイルに保存するPython CLIツール | `apps/youtube-comment-exporter/` | `[DONE]` | なし（ローカルPython実行） | 2026-12-15 |
| Obsidian Tab Clipper（Chromeサイドパネル拡張機能） | キーボード完結のタブ番号指定移動・切替（割り込み・入れ替え・ジャンプ・ピン留め保護）と、2段階ハイブリッド検索＋Gemini AI要約1行HTMLカード化（Geminiチャット規格化タイトル保持対応）＋GitHub直接追記を行うビルド不要MV3 Chrome拡張機能 | `apps/obsidian-tab-clipper/` | `[DONE]` | なし（GitHub Contents/Trees API・Gemini API・`chrome.storage.local`） | 2026-12-19 |
| gdrive_mirror（システム①：MD同期） | 案B・自動消化モード（`mode: auto`：`last_synced_commit.txt` 未存在なら `bootstrap`・存在すれば `diff` を自動判定）＋ Git差分同期（`mode: diff`）＆分割初回補完（`mode: bootstrap`：`--max-duration 15m`）でリポジトリ全体（`.git/**`・`/_sync_state/**` のみ除外）を Google Drive `ObsidianVault_Sync/` へ安全同期（`timeout-minutes: 20`・暫定1日4回定期実行） | `apps/gdrive_mirror/`, `.github/workflows/gdrive_mirror.yml` | `[WIP]` | なし（GitHub Actions・Google Drive `rclone` リモート `gdrive`・Secret `RCLONE_CONFIG_DATA`） | 2026-12-28 |
| ai_vault_sync（システム②：MD統合） | `Mainストレージ/山口晃央/` 配下の `.md`・`.canvas` のみをフォルダ単位（`FOS_<サブフォルダ名>.md` / `<最上位フォルダ名>.md`・`FULL_VAULT_ALL.md` 非生成・先頭ツリー＋`<file path="...">` 形式）で一時ディレクトリへ結合生成し、Google Drive `AI_Vault_Bundle/` へ毎日 04:30 JST 同期（送信後一時領域破棄・`push` 連動なし） | `apps/ai_vault_sync/`, `.github/workflows/ai_vault_sync.yml` | `[WIP]` | なし（GitHub Actions・Google Drive `rclone` リモート `gdrive`・Secret `RCLONE_CONFIG_DATA`） | 2026-12-28 |

---

## ツール別詳細メモ（AI追記用テンプレート）

### `youtube-comment-exporter`
- **概要：** YouTube動画のURL（または動画ID）を指定し、APIキー不要でコメント全件を親コメント＋返信の階層構造を保ったまま `YYYY-MM-DD_動画タイトル.md` 形式で保存するPythonスクリプト。コマンドライン引数・対話入力の両方に対応。
- **配置場所：** `apps/youtube-comment-exporter/`（本体：`export_comments.py`、依存：`requirements.txt`、説明書：`README.md`、デフォルト出力先：`output/`）
- **ステータス：** `[DONE]`（公開動画で全件取得・階層化・対話入力の動作確認済み・`.devcontainer/devcontainer.json` に自動インストール設定追記済み）
- **連携先（GAS Script ID / Spreadsheet）：** なし
- **注意事項・引き継ぎメモ：** Codespaces 再作成時は `.devcontainer/devcontainer.json` の `postCreateCommand` により `python3-pip` と `requirements.txt` が自動インストールされる。別環境では `pip3 install -r apps/youtube-comment-exporter/requirements.txt` を実行する。

### `obsidian-tab-clipper`
- **概要：** ビルド不要の Manifest V3 Chrome サイドパネル拡張機能。①2桁対応・キーボード完結のタブ番号指定移動・切替（`Enter` 割り込み・`Shift+Enter` 入れ替え・`Ctrl+Enter` ジャンプ・範囲外丸め・ピン留め保護）、②当日 DFB フォルダのリアルタイム取得＋`Mainストレージ/` 全体キャッシュによる2段階ハイブリッド検索と、Gemini API 要約（`gemini.google.com` 保存時は末尾固定サフィックスのみ除去し絵文字・記号込みの規格化タイトルをそのまま保持）・3段階サムネ補完・完全1行 `<table>` HTMLカード生成・GitHub 直接追記（新規作成時統一YAML＋既存追記時 `Updated:` 自動更新）を搭載。
- **配置場所：** `apps/obsidian-tab-clipper/`（`manifest.json`, `background.js`, `sidepanel.{html,css,js}`, `options.{html,js}`, `storage.js`, `tab-mover.js`, `date-path.js`, `card-formatter.js`, `page-extractor.js`, `gemini-api.js`, `github-api.js`, `vault-search.js`, `icons/`, `tests/`, `README.md`）
- **ステータス：** `[DONE]`（工程①〜④および Gemini チャット規格化タイトル保持改修完了・全自動単体テスト・構文チェック・秘密情報スキャン通過）
- **連携先（GAS Script ID / Spreadsheet）：** なし（GitHub Contents/Trees API・Gemini API とブラウザから直接通信。最小権限 `host_permissions` は2ドメインのみ）
- **注意事項・引き継ぎメモ：** ChromeOS では Google Drive 固定フォルダへ配置して「オフライン利用可」ON にし、`chrome://extensions/` から読み込む。GitHub PAT・Gemini APIキーは端末ローカル（`chrome.storage.local`）のみに保存。DFB 当日パス定数は `date-path.js` に切り出し済み（月フォルダは実リポジトリ準拠のゼロ埋めなし `〔M月〕`）。Gemini チャット保存時は `tab.title` / `document.title` / ページ内選択中タイトルから末尾サフィックスのみ除去し、汎用名のみの場合は従来のAIタイトル生成へフォールバックする。

### `gdrive_mirror`
- **概要：** 案B（自動消化モード `mode: auto` ＋ Git差分同期 `mode: diff` ＋ 分割初回補完 `mode: bootstrap`）でリポジトリ全体を Google Drive マイドライブ直下 `ObsidianVault_Sync/` へバックアップ同期するシステム①。除外は `.git/**` と Drive 側状態領域 `/_sync_state/**` のみに最小化。`mode: auto`（`schedule` 時既定）は Drive 側 `_sync_state/last_synced_commit.txt` の有無を自動判定し、未存在なら `bootstrap`（`--max-duration 15m`＋チャンク進捗カーソル）、存在すれば `diff`（差分のみ `--files-from-raw --no-traverse --no-update-dir-modtime --no-update-modtime` 転送・`--drive-use-trash` 削除）を実行する。
- **配置場所：** `apps/gdrive_mirror/`（`sync.sh`, `diff_planner.py`, `exclude.txt`, `README.md`, `tests/test_diff_planner.py`）、`.github/workflows/gdrive_mirror.yml`
- **ステータス：** `[WIP]`（2026-12-28 `mode: auto` 追加・`on.schedule` 暫定1日4回再有効化＆自動テスト通過・Push完了。定期実行での `bootstrap` 100% 自動消化〜`diff` 自動切替確認待ち）
- **連携先（GAS Script ID / Spreadsheet）：** なし（Google Drive `rclone` リモート名：`gdrive`／GitHub Actions Secret：`RCLONE_CONFIG_DATA`）
- **注意事項・引き継ぎメモ：** 認証設定 `rclone.conf` は GitHub Actions 実行時のみ `~/.config/rclone/rclone.conf` へ復元し、ジョブ終了時（`if: always()`）に破棄する。`permissions: contents: read`・`concurrency` 重複防止維持（`push` 連動なし）。`bootstrap` 100% 完了後は `.github/workflows/gdrive_mirror.yml` の `schedule` を `30 19,1,7,13 * * *`（1日4回）から `30 19 * * *`（毎日 04:30 JST の1日1回）へ戻す予定。

### `ai_vault_sync`
- **概要：** システム①と完全疎結合のシステム②（AI用結合Markdown自動生成＆同期）。`Mainストレージ/山口晃央/FOS［山口晃央］/<サブフォルダ>/` を `FOS_<サブフォルダ名>.md`、その他 `Mainストレージ/山口晃央/<最上位フォルダ>/` を `<最上位フォルダ名>.md` として、`.md` と `.canvas` のみを先頭ディレクトリツリー＋`<file path="...">...</file>` 形式で一時ディレクトリ（`/tmp/...`）へ生成し、Google Drive マイドライブ直下 `AI_Vault_Bundle/` へ `rclone sync --drive-use-trash --no-update-dir-modtime --no-update-modtime --checksum` で同期後、一時領域を自動破棄する。`FULL_VAULT_ALL.md` は生成しない。
- **配置場所：** `apps/ai_vault_sync/`（`build_bundles.py`, `sync.sh`, `README.md`, `tests/test_build_bundles.py`）、`.github/workflows/ai_vault_sync.yml`
- **ステータス：** `[WIP]`（2026-12-28 新規構築・ユニットテスト＆実リポジトリドライ生成確認通過・Push完了。GitHub Actions 実機テスト待ち）
- **連携先（GAS Script ID / Spreadsheet）：** なし（Google Drive `rclone` リモート名：`gdrive`／出力先：`gdrive:AI_Vault_Bundle`／GitHub Actions Secret：`RCLONE_CONFIG_DATA`）
- **注意事項・引き継ぎメモ：** リポジトリ配下への書き出しはプログラム側で拒否し、Git へ結合MDをコミットしない設計。ワークフローは毎日 04:30 JST（`30 19 * * *`）＋手動 `workflow_dispatch`（`dry_run` 既定 `true`）のみで `push` 連動なし。`timeout-minutes: 15`、`permissions: contents: read`、`concurrency` 重複防止、ジョブ終了時（`if: always()`）に `rclone.conf` 確実破棄。

### `<ツール名>`
- **概要：** 
- **配置場所：** `apps/<ツール名>/`
- **ステータス：** `[TODO]`
- **連携先（GAS Script ID / Spreadsheet）：** 未設定
- **注意事項・引き継ぎメモ：**
