---
意味: ✅️/✅付きフォルダのノート自動作成・リネームおよびVault内のプロパティ整理を実行するPythonスクリプト本体
---

## 概要・トリガー
- **素人向けの役割（なぜ必要か）:** 「Vault 整理の現場作業員」。司令塔（[[🤖：organize.yml]]）から呼び出され、リポジトリ内を隅々まで巡回して「✅️」付きフォルダの Waypoint ノート生成＆リネームや、Markdown プロパティの自動整備を実際に行う。
- **実際の所在パス:** `.github/scripts/auto_organize.py`
  - ワークフロー専用のスクリプトとして `.github/scripts/` に隔離し、Obsidian の通常ノート領域（`Mainストレージ/`）を汚さない構成としている。
- **呼び出し元:** `.github/workflows/organize.yml` から `python .github/scripts/auto_organize.py` で実行される。
- **主な機能:**
  1. `process_checkmark_folders()`：`✅️` / `✅` 付きフォルダの自動ノート作成・リネーム
  2. 全 MD の初期整備（`意味` プロパティ補完・既存フォルダノートへの `Waypoint: true` 補完）
  3. `Waypoint: false` をトリガーにした同名フォルダ作成＆移動
  4. `所在フォルダ` プロパティに基づくファイル／フォルダの自動移動・新規フォルダ作成
  5. `anki: true` かつ `Waypoint: true` フォルダ内の同階層ノートへの `card: true` 伝播

## `process_checkmark_folders()` の処理ロジックと安全策

「子フォルダから親フォルダへ（ボトムアップ）処理し、入れ子でもパスを壊さない」
1. **再帰検索とベース名抽出＝**
   - `os.walk(root, topdown=False)` で深い階層から順に走査するため、`✅️親/✅子` のような入れ子構造でも子→親の順で安全にリネームできる。
   - 先頭が `\u2705`（`✅`）で始まるフォルダを検知し、正規表現 `CHECKMARK_PREFIX_RE = re.compile(r'^\u2705\uFE0F?[\s\u3000]*')` で異体字セレクタ（`U+FE0F`）付きの「✅️」・通常の「✅」および直後の半角・全角スペースを一括除去して `base_name` を作る。
   - `base_name` が空文字、または `.` / `..` になる不正なケースはスキップする。

「ノートを先に作り、フォルダを後にリネームする」
2. **ファイル作成 → リネームの順序と重複回避＝**
   - **① `[ベース名].md` の作成：** 対象フォルダ直下に `old_dir / f"{base_name}.md"` を作成する。既に同名ファイルが存在する場合は `if not note_path.exists():` により**上書きせずスキップ**し、手書きメモの消失を防ぐ。
   - 書き込むテンプレート（`FOLDER_NOTE_TEMPLATE`）は以下の通り：
     ```markdown
     ---
     意味: 
     Waypoint: true
     ---
     %% Waypoint %%
     ```
   - **② フォルダのリネーム：** ノート作成後、`new_dir = p_dir / base_name` がまだ存在しない場合のみ `old_dir.rename(new_dir)` を実行する。同名フォルダが既に存在する場合は重複エラーを回避するためリネームをスキップする（その場合でも作成されるノート名は `✅️` 無しの `[ベース名].md` になる）。

「システム領域や開発領域は絶対に対象外にする」
3. **除外ディレクトリ・ファイル設定＝**
   - `IGNORE_DIRS = {'.git', '.github', '.obsidian', '.trash', 'ToolBox', '.devcontainer', 'apps'}` に含まれるディレクトリ配下は `is_ignored()` で完全に除外し、Git 管理情報・Obsidian 設定・ゴミ箱・Actions 定義・開発用アプリ領域に誤って触れないようにしている。
   - リポジトリ直下の OS 基盤ドキュメント（`IGNORE_ROOT_FILES`: `GEMINI.md`, `SYSTEM_INDEX.md`, `SETUP_GUIDE.md`, `README.md`）も自動整形の対象外としている。
