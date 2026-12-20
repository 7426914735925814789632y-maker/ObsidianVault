# gdrive_mirror（システム①：ObsidianVault → Google Drive ミラーリング同期）

`ObsidianVault` リポジトリのフォルダ階層をそのまま維持し、Google Drive マイドライブ直下の **`ObsidianVault_Sync/`** へ安全にミラーリング同期するツールです。

---

## 特長と安全設計
- **完全削除禁止**：`rclone sync` に `--drive-use-trash` を付与し、差分削除や上書き前の旧ファイルは Google Drive のゴミ箱へ送ります。
- **不要フォルダの自動除外**：`exclude.txt` により以下を同期対象から除外します。
  - `.git/**`
  - `.obsidian/**`（サブフォルダ内の `.obsidian/` も含む）
  - `apps/**`
  - `.github/**`
- **無駄な再アップロード防止**：`--checksum` により、GitHub Actions のチェックアウト時刻変化で全ファイルが再同期されるのを防ぎ、中身が変わったファイルだけを高速同期します。
- **安全なドライラン対応**：手動実行（`workflow_dispatch`）の既定値は `dry_run: true` です。
- **定期実行 ＋ 手動実行のみ**：毎日 **04:30 JST**（`cron: '30 19 * * *'`）の定期実行と手動実行のみで動作します（`push` 連動なし）。
- **機密情報の保護**：GitHub Actions Secrets（`RCLONE_CONFIG_DATA`）から実行時のみ `~/.config/rclone/rclone.conf` を復元し、ジョブ終了時に毎回破棄します。

---

## ファイル構成
| ファイル | 役割 |
| :--- | :--- |
| `apps/gdrive_mirror/sync.sh` | `rclone sync` 実行スクリプト（ローカル・GitHub Actions 共通） |
| `apps/gdrive_mirror/exclude.txt` | 同期除外パターン一覧 |
| `apps/gdrive_mirror/README.md` | 本ドキュメント（認証・設定・実行手順） |
| `.github/workflows/gdrive_mirror.yml` | GitHub Actions 定期／手動実行ワークフロー |

---

## 初回セットアップ手順（rclone 認証 ＋ GitHub Secrets 登録）

> **重要**：作成した `rclone.conf` の中身（OAuthトークン等）は **絶対にチャット・Issue・Gitコミットへ貼り付けないでください**。

### 手順1：手元のPC（ブラウザが使える端末）で `rclone` を準備
1. 公式サイト（https://rclone.org/downloads/）またはパッケージ管理ツール（macOS: `brew install rclone` / Windows: `winget install Rclone.Rclone` / Linux: `curl -fsSL https://rclone.org/install.sh | sudo bash`）で `rclone` をインストールします。

### 手順2：Google Drive リモート `gdrive` を対話作成
ターミナル（Windows は PowerShell またはコマンドプロンプト）で以下を実行します：
```bash
rclone config
```
画面の質問に以下のように進めます：
1. `n`（New remote）を入力して Enter
2. `name>` → **`gdrive`** と入力して Enter（※固定名）
3. `Storage>` → **`drive`**（Google Drive）と入力して Enter
4. `client_id>` → 空のまま Enter
5. `client_secret>` → 空のまま Enter
6. `scope>` → **`1`**（Full access all files）を入力して Enter
7. `service_account_file>` → 空のまま Enter
8. `Edit advanced config?` → `n`（No）を入力して Enter
9. `Use web browser to automatically authenticate rclone with remote?` → **`y`**（Yes）を入力して Enter
10. ブラウザが自動で開くので、同期したい **Google アカウントでログイン → アクセスを許可** をクリック
11. `Configure this as a Shared Drive (Team Drive)?` → `n`（No）を入力して Enter
12. 内容確認で `y`（Yes this is OK）を入力して Enter
13. `q`（Quit config）を入力して終了

### 手順3：`rclone.conf` の中身をコピー
ターミナルで以下を実行し、設定ファイルの場所を確認して中身をコピーします：
```bash
rclone config file
```
表示されたパスのファイルを開き、`[gdrive]` から末尾までの全文をコピーします（macOS/Linux の例：`cat "$(rclone config file | tail -n 1)"`）。

### 手順4：GitHub Actions Secrets に登録
1. GitHub でこのリポジトリ（`ObsidianVault`）を開く
2. 上部タブ **Settings** → 左メニュー **Secrets and variables** → **Actions** を開く
3. **New repository secret** をクリック
4. 以下を入力して **Add secret** をクリック：
   - **Name**：`RCLONE_CONFIG_DATA`
   - **Secret**：手順3でコピーした `rclone.conf` の全文

---

## 実行手順（GitHub Actions）

### 1. 初回ドライラン確認（推奨・安全）
1. GitHub リポジトリ上部タブ **Actions** を開く
2. 左メニューから **Google Drive Mirror Sync** を選択
3. **Run workflow** をクリック
4. `dry_run` が **チェック済み（`true`）** であることを確認し、**Run workflow** を実行
5. 実行ログで除外対象（`.git/`, `.obsidian/`, `apps/`, `.github/`）が含まれていないこと・意図しない削除がないことを確認

### 2. 本番同期（手動実行）
1. **Run workflow** をクリック
2. `dry_run` のチェックを外して（`false`）、**Run workflow** を実行
3. 完了後、Google Drive マイドライブ直下に `ObsidianVault_Sync/` が作成され、Vault のフォルダ階層が反映されていることを確認

---

## ローカル実行方法（任意）
手元の環境に `rclone` とリモート `gdrive` が設定済みの場合、リポジトリルートから以下で実行できます：
```bash
# ドライラン（安全確認）
bash apps/gdrive_mirror/sync.sh --dry-run

# 本番同期
bash apps/gdrive_mirror/sync.sh --execute
```
