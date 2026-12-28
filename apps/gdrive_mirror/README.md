# gdrive_mirror（システム①：ObsidianVault → Google Drive 案B・Git差分同期）

`ObsidianVault` リポジトリ全体を Google Drive マイドライブ直下の **`ObsidianVault_Sync/`** へ高速・安全にバックアップ同期するツールです。

---

## 特長と安全設計（案B：Git差分同期 ＋ 自動消化モード）
- **自動モード判定（`mode: auto`・`schedule` 時既定）**：
  - Google Drive 側の `ObsidianVault_Sync/_sync_state/last_synced_commit.txt` の有無を自動チェックし、未存在なら `bootstrap`（最大15分枠・途中セーブ）、存在すれば `diff`（Git差分同期・数分で完了）を自動選択します。
  - 初回補完の残りも定期スケジュールで放置消化でき、100% 完了した次回からは自動で差分同期へ切り替わります。
- **高速・低API負荷の差分同期（`mode: diff`）**：
  - Google Drive 側の `ObsidianVault_Sync/_sync_state/last_synced_commit.txt` に前回同期済みコミット SHA を保持します（リポジトリへの自動コミットなし／スマホ Termux 等との競合ゼロ）。
  - `git diff --name-status -z` で追加・変更・削除・リネームのみ抽出し、日本語・絵文字・空白・記号を含むパスも完全対応します。
  - 追加・変更・リネーム先は `rclone copy --files-from-raw ... --no-traverse --no-update-dir-modtime --no-update-modtime` でピンポイント転送（10,000超フォルダの全件スキャンと `SetModTime` 暴発を完全回避）。
  - 削除・リネーム元は `rclone deletefile --drive-use-trash` でゴミ箱送り（完全削除禁止）。
- **分割初回補完（`mode: bootstrap`）**：
  - 1回あたり最大 15分（`--max-duration 15m`／ワークフロー上限 `timeout-minutes: 20`）の安全枠で、`git ls-files` 全追跡ファイルをチャンク単位（既定100件）で順次補完します。
  - 進捗カーソル（`_sync_state/bootstrap_last_path.txt`）をチャンクごとに保存するため、途中終了しても次回実行で続きから自動再開し、100% 完了時に `last_synced_commit.txt` を自動記録します。
- **リポジトリ全体バックアップ（最小除外）**：
  - [exclude.txt](exclude.txt) で除外するのは **`.git/**`** と **`/_sync_state/**`** のみ。`.obsidian/`、`apps/`、`.github/`、`.base`、`.zip`、ルート管理ファイルを含めリポジトリ全体をバックアップします。
- **安全なドライラン保護**：
  - 既定は `dry_run: true`。ドライラン時は転送・削除・`_sync_state/` 更新を一切行いません。
- **機密情報の保護**：
  - GitHub Actions Secrets（`RCLONE_CONFIG_DATA`）から実行時のみ `~/.config/rclone/rclone.conf` を復元し、ジョブ終了時（`if: always()`）に破棄します。

---

## ファイル構成
| ファイル | 役割 |
| :--- | :--- |
| `apps/gdrive_mirror/sync.sh` | 案B（`auto` / `diff` / `bootstrap`）同期オーケストレーションスクリプト |
| `apps/gdrive_mirror/diff_planner.py` | Git 差分抽出・チャンク分割・保護パス検証（Python 標準ライブラリのみ） |
| `apps/gdrive_mirror/exclude.txt` | 最小除外リスト（`.git/**`, `/_sync_state/**`） |
| `apps/gdrive_mirror/tests/test_diff_planner.py` | ローカル自動テスト（`auto` 自動判定・日本語/絵文字/空白/削除/リネーム/ドライラン保護） |
| `.github/workflows/gdrive_mirror.yml` | GitHub Actions ワークフロー（`timeout-minutes: 20`・重複防止 `concurrency`・暫定1日4回定期実行＋手動実行対応） |

---

## 自動消化・運用手順（GitHub Actions）

### 1. 定期スケジュールによる自動消化（`mode: auto`）
- `.github/workflows/gdrive_mirror.yml` の `schedule` は `bootstrap` 完了まで暫定で **1日4回（04:30 / 10:30 / 16:30 / 22:30 JST = `30 19,1,7,13 * * *`）** で自動実行されます。
- `schedule` 実行時は `mode: auto` / `dry_run: false` で動作し、`last_synced_commit.txt` が未存在の間は `bootstrap`（最大15分枠・途中セーブ）を自動継続、100% 完了後は自動的に `mode: diff` へ移行します。
- `bootstrap` 100% 完了および `diff` 稼働確認後、`schedule` の cron を `30 19 * * *`（毎日 04:30 JST の1日1回）へ戻します。

### 2. 手動実行（`workflow_dispatch`）
1. GitHub リポジトリ上部タブ **Actions** → 左メニュー **Google Drive Mirror Sync** → **Run workflow**
2. `mode` は `auto`（既定）/ `diff` / `bootstrap` から選択、`dry_run` は既定 `true`（テスト確認のみ）
3. 本番反映したい場合のみ `dry_run: false` を選んで実行

---

## ローカルテスト実行
```bash
python3 -m unittest discover -s apps/gdrive_mirror/tests -v
```
