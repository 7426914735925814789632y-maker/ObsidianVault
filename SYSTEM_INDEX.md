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
| gdrive_mirror（システム①：MD同期） | `rclone sync`（`--drive-use-trash`・`--checksum`・`--no-update-dir-modtime`・`--no-update-modtime`）でVaultのフォルダ階層を維持したままGoogle Driveマイドライブ直下 `ObsidianVault_Sync/` へミラーリング（暴走防止のため `timeout-minutes: 20` 化・定期実行一時停止中／案B・Git差分同期へ移行予定） | `apps/gdrive_mirror/`, `.github/workflows/gdrive_mirror.yml` | `[WIP]` | なし（GitHub Actions・Google Drive `rclone` リモート `gdrive`・Secret `RCLONE_CONFIG_DATA`） | 2026-12-22 |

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
- **概要：** Vault（リポジトリ）のフォルダ階層を維持したまま、Google Drive マイドライブ直下 `ObsidianVault_Sync/` へ `rclone sync`（`--drive-use-trash`・`--checksum`・`--no-update-dir-modtime`・`--no-update-modtime`）でミラーリングするシステム①。`.git/**`・`.obsidian/**`・`*.zip`・ルート直下の管理ファイル／作業ディレクトリを除外。
- **配置場所：** `apps/gdrive_mirror/`（`sync.sh`, `exclude.txt`, `README.md`）、`.github/workflows/gdrive_mirror.yml`
- **ステータス：** `[WIP]`（2026-12-22 緊急安全化完了：`timeout-minutes: 20` 化、`on.schedule` 一時停止、`--no-update-dir-modtime` / `--no-update-modtime` 追加、不要物除外反映済み。次ステップで案B・Git差分同期方式へ移行予定）
- **連携先（GAS Script ID / Spreadsheet）：** なし（Google Drive `rclone` リモート名：`gdrive`／GitHub Actions Secret：`RCLONE_CONFIG_DATA`）
- **注意事項・引き継ぎメモ：** 認証設定 `rclone.conf` は GitHub Actions 実行時のみ `~/.config/rclone/rclone.conf` へ復元し、ジョブ終了時（`if: always()`）に破棄する。Secret 名 `RCLONE_CONFIG_DATA` とリモート名 `gdrive` はセクション②（`apps/ai_vault_sync/`）でも再利用可能。定期実行は案B（Git差分同期）改修＆初回補完完了後に再有効化すること。

### `<ツール名>`
- **概要：** 
- **配置場所：** `apps/<ツール名>/`
- **ステータス：** `[TODO]`
- **連携先（GAS Script ID / Spreadsheet）：** 未設定
- **注意事項・引き継ぎメモ：**
