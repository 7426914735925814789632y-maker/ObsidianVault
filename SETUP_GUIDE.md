# SETUP_GUIDE.md — Chromebook ブラウザ完結・導入手順書（ObsidianVault統合版）

Chromebook の Chrome ブラウザ操作だけで、既存の **`ObsidianVault`** リポジトリに「クラウドCLI駆動・丸投げ自動開発OS」を安全に同居させる手順書です。

---

## ステップ1：既存の `ObsidianVault` へ4ファイルを安全に追加
> **「新しいリポジトリは作らず、既存の `ObsidianVault` に既存ファイルと被らないよう4つ追加しろ（削除・上書き禁止）」**

1. Chrome で GitHub の既存リポジトリ **`ObsidianVault`** を開きます。
2. リポジトリ直下に `Mainストレージ/` や `.github/`（既存の GitHub Actions 等）があることを確認し、**同じ名前のファイルが既にないか目視チェック**します（既存ファイルは絶対に削除・上書きしないこと）。
3. 画面右上の **`Add file`** → **`Create new file`** から、以下の4ファイルを順番に作成して保存（`Commit changes`）します。
   - `.devcontainer/devcontainer.json`（ファイル名欄に `.devcontainer/devcontainer.json` と打つと自動でフォルダが作られます）
   - `GEMINI.md`
   - `SYSTEM_INDEX.md`
   - `SETUP_GUIDE.md`（本ファイル）

---

## ステップ2：課金上限 `$0` と自動停止の設定
> **「作業部屋を開く前に、課金上限 `$0` と30分自動停止を必ず設定しろ」**

1. GitHub 右上のアイコン → **`Settings`** を開く。
2. 左メニュー **`Billing and licensing`** → **`Budgets and alerts`**（または `Spending limits`）を開く。
3. **Codespaces** の予算上限を **`$0`** に設定して保存する（無料枠超過時の自動課金を防止）。
4. 左メニュー **`Codespaces`** を開き、**`Default idle timeout`** を **`30 minutes`**（または `15 minutes`）にして **`Save`** をクリック。

---

## ステップ3：APIキー登録（最初はスキップ可）
> **「最初は無料枠の `Login with Google` で始めるため、このステップは飛ばしてOK」**

- **無料枠で使う場合：** 何もせず **ステップ4へ進んでください。**
- **後から従量課金へ切り替える場合のみ：** 以下の手順で `GEMINI_API_KEY` を登録します。
  1. [Google AI Studio](https://aistudio.google.com/) で Gemini API キーを発行してコピーする。
  2. GitHub の **`Settings`** → **`Codespaces`** → **`Codespaces secrets`** の **`New secret`** をクリック。
  3. Name に `GEMINI_API_KEY`、Secret にキーを貼り、Repository access で **`ObsidianVault`** にチェックを入れて **`Add secret`** を押す。

---

## ステップ4：Codespaces の起動と初回認証
> **「`ObsidianVault` から作業部屋を開き、`Login with Google` と `clasp login --no-localhost` を通せ」**

1. **`ObsidianVault`** リポジトリのトップページで、緑色の **`<> Code`** → **`Codespaces`** タブ → **`Create codespace on main`**（またはデフォルトブランチ）をクリック。
2. ブラウザ上に VS Code が開き、下部のターミナルが落ち着くまで数分待つ（自動で `clasp` と `gemini` が導入される）。
3. ターミナルに以下を貼り付けて Enter を押し、バージョンが表示されるか確認する。
   ```bash
   gemini --version && clasp --version
   ```
4. **Gemini CLI の初回認証（無料枠 `Login with Google`）：**
   - ターミナルで `gemini` を実行し、認証方式で **`Login with Google`** を選択する。
   - 表示された URL を Chrome で開いて Google アカウントでログインし、認証を完了する。
   - 終了するときは `/quit`（または `Ctrl+C` を2回）を入力する。
5. **GAS 反映用 `clasp` の初回認証：**
   - ターミナルで以下を実行する。
     ```bash
     clasp login --no-localhost
     ```
   - 表示された URL を Chrome で開いて Google アカウントでログイン・許可し、表示された認証コードをターミナルに貼り付けて完了する。
   - 確認コマンド：
     ```bash
     clasp show-authorized-user
     ```
6. **作業開始・終了時の基本ルール（`GEMINI.md` 準拠）：**
   - 作業開始時は `git pull` で最新状態を取得する。
   - 新規ツール・GAS・スクリプトは `apps/<ツール名>/` 配下で管理し、`Mainストレージ/` は承認なしで変更しない。
   - 作業完了時は `SYSTEM_INDEX.md` を更新し、変更内容を確認してから `git add` → `git commit` → `git push` で同期する。

