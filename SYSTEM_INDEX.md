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

---

## ツール別詳細メモ（AI追記用テンプレート）

### `<ツール名>`
- **概要：** 
- **配置場所：** `apps/<ツール名>/`
- **ステータス：** `[TODO]`
- **連携先（GAS Script ID / Spreadsheet）：** 未設定
- **注意事項・引き継ぎメモ：**
