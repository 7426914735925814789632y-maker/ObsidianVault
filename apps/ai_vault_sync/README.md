# ai_vault_sync（システム②：AI用 結合Markdown自動生成＆同期）

`ObsidianVault` 内の `.md` と `.canvas` ファイルをフォルダ単位で AI 読み込み用の結合 Markdown に自動生成し、Google Drive マイドライブ直下の **`AI_Vault_Bundle/`** へ同期する疎結合アプリです（システム① `gdrive_mirror` とは完全独立）。

---

## 抽出・結合ルール
- **抽出対象**：`.md` と `.canvas` のみ
  - 画像・PDF・`.base`・`.git/`・`.obsidian/`（サブフォルダ内も含む）・`apps/`・`.github/`・ルート直下ファイルは除外。
- **結合単位**：
  - `Mainストレージ/山口晃央/FOS［山口晃央］/<サブフォルダ>/` ➔ **`FOS_<サブフォルダ名>.md`**
  - その他 `Mainストレージ/山口晃央/<最上位フォルダ>/`（`FOS［山口晃央］` を除く）➔ **`<最上位フォルダ名>.md`**
  - **`FULL_VAULT_ALL.md` は生成しません。**
- **出力フォーマット**：
  - 各結合MDの先頭に **ディレクトリツリー**（`## Directory Tree`）を配置し、その後に **`<file path="...">...</file>`** 形式で各ファイル本文を格納します。
  - 出力はタイムスタンプ非依存の決定論的フォーマットのため、`rclone sync --checksum` で内容変更があった結合MDだけを効率的に更新できます。
- **Git 汚染ゼロ**：
  - 結合MDはリポジトリ外の一時ディレクトリ（`/tmp/ai_vault_bundle.XXXXXX`）へ生成し、同期終了後に `trap` で確実に破棄します。リポジトリ配下への出力はプログラム側で拒否します。

---

## ファイル構成
| ファイル | 役割 |
| :--- | :--- |
| `apps/ai_vault_sync/build_bundles.py` | 結合Markdown生成スクリプト（Python 標準ライブラリのみ） |
| `apps/ai_vault_sync/sync.sh` | 一時生成 → 安全チェック → `rclone sync` → 一時領域破棄スクリプト |
| `apps/ai_vault_sync/tests/test_build_bundles.py` | ユニットテスト（結合規則・ツリー・除外・安全ガード・`sync.sh` 動作） |
| `.github/workflows/ai_vault_sync.yml` | GitHub Actions ワークフロー（毎日 04:30 JST＋手動 `workflow_dispatch`／`push` 連動なし） |

---

## 同期・安全設定
- 同期先：`gdrive:AI_Vault_Bundle`（既存 Secret `RCLONE_CONFIG_DATA` とリモート名 `gdrive` を再利用）
- 同期コマンド：`rclone sync <一時出力dir> gdrive:AI_Vault_Bundle --drive-use-trash --no-update-dir-modtime --no-update-modtime --checksum ...`（ドライラン時は `--dry-run`）
- 権限・制限：`timeout-minutes: 15`、`permissions: contents: read`、重複防止 `concurrency`、ジョブ終了時（`if: always()`）に `rclone.conf` を確実削除。

---

## 手動実行（GitHub Actions）
1. GitHub リポジトリ上部タブ **Actions** → 左メニュー **AI Vault Bundle Sync** → **Run workflow**
2. まず `dry_run: true`（既定）で生成本数・同期予定を確認
3. 問題なければ `dry_run: false` で `gdrive:AI_Vault_Bundle` へ本番反映

---

## ローカルテスト・ドライ生成確認
```bash
# ユニットテスト
python3 -m unittest discover -s apps/ai_vault_sync/tests -v

# 実リポジトリでの結合MDドライ生成確認（/tmp に出力し確認後削除）
TMP_OUT="$(mktemp -d /tmp/ai_vault_dry.XXXXXX)"
python3 apps/ai_vault_sync/build_bundles.py --repo-root . --output-dir "${TMP_OUT}"
rm -rf "${TMP_OUT}"
```
