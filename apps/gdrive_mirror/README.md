# gdrive_mirror（システム①：ObsidianVault → Google Drive 案B・Git差分同期）

`ObsidianVault` リポジトリ全体を Google Drive マイドライブ直下の **`ObsidianVault_Sync/`** へ高速・安全にバックアップ同期するツールです。

---

## 特長と安全設計（案B：Git差分同期方式）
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
| `apps/gdrive_mirror/sync.sh` | 案B（`diff` / `bootstrap`）同期オーケストレーションスクリプト |
| `apps/gdrive_mirror/diff_planner.py` | Git 差分抽出・チャンク分割・保護パス検証（Python 標準ライブラリのみ） |
| `apps/gdrive_mirror/exclude.txt` | 最小除外リスト（`.git/**`, `/_sync_state/**`） |
| `apps/gdrive_mirror/tests/test_diff_planner.py` | ローカル自動テスト（日本語/絵文字/空白/削除/リネーム/ドライラン保護） |
| `.github/workflows/gdrive_mirror.yml` | GitHub Actions ワークフロー（`timeout-minutes: 20`／手動実行対応） |

---

## 初回補完・運用手順（GitHub Actions）

### 1. 初回補完（`mode: bootstrap`）
1. GitHub リポジトリ上部タブ **Actions** → 左メニュー **Google Drive Mirror Sync** を開く
2. **Run workflow** をクリック
3. 初回テスト確認：`mode: bootstrap`、`dry_run: true` で実行し、ログに先頭チャンクの検証結果が出ることを確認
4. 本番補完：`mode: bootstrap`、`dry_run: false` で実行
5. 1回最大15分で安全に区切られて緑（成功）で終了するので、ログ末尾に **`初回補完 100% 完了！`** が出るまで繰り返し **Run workflow（`mode: bootstrap`, `dry_run: false`）** を実行

### 2. 差分同期の動作確認（`mode: diff`）
1. `bootstrap` 完了後、**Run workflow** で `mode: diff`、`dry_run: true` を実行して差分抽出を確認
2. 問題なければ `mode: diff`、`dry_run: false` を実行し、数分で完了することを確認
3. 確認完了後、`.github/workflows/gdrive_mirror.yml` の `schedule`（毎日 04:30 JST）のコメントアウトを解除して定期実行を再有効化

---

## ローカルテスト実行
```bash
python3 -m unittest discover -s apps/gdrive_mirror/tests -v
```
