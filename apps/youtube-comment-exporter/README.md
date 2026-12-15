# YouTube コメント Markdown 出力ツール

YouTube動画のURL（または動画ID）を指定すると、APIキー不要でコメント欄を全件取得し、親コメントと返信の階層構造を保ったまま Markdown（`.md`）ファイルとして保存するPythonツールです。

## 事前準備（初回のみ）

必要なパッケージをインストールします（この環境ではインストール済みです）。

```bash
pip3 install --user --break-system-packages -r apps/youtube-comment-exporter/requirements.txt
```

## 使い方

### 1. コマンドライン引数でURL（または動画ID）を指定して実行

```bash
python3 apps/youtube-comment-exporter/export_comments.py "https://www.youtube.com/watch?v=動画ID"
```

動画ID（11文字）だけの指定や、`youtu.be` / `shorts` のURLにも対応しています。

```bash
python3 apps/youtube-comment-exporter/export_comments.py 動画ID
```

### 2. 対話形式でURLを入力して実行

引数を付けずに実行すると、URLの入力を求められます。

```bash
python3 apps/youtube-comment-exporter/export_comments.py
```

### 3. オプション一覧

| オプション | 説明 | デフォルト |
| :--- | :--- | :--- |
| `-o`, `--output-dir <フォルダ>` | 保存先フォルダを指定 | `apps/youtube-comment-exporter/output/` |
| `--sort popular\|recent` | 並び順（人気順 / 新しい順） | `popular` |
| `--lang <言語コード>` | 投稿日時の表記言語 | `ja` |
| `--limit <件数>` | 取得件数の上限（省略時は全件取得） | 無制限 |

例：カレントディレクトリ（`.`）に新しい順で保存する場合

```bash
python3 apps/youtube-comment-exporter/export_comments.py "https://youtu.be/動画ID" -o . --sort recent
```

## 出力形式

ファイル名：`YYYY-MM-DD_動画タイトル.md`（タイトルが取得できない場合は `YYYY-MM-DD_動画ID.md`）

```markdown
- **投稿者名** (👍 高評価数 / 投稿日時)
  コメント本文
  - **返信者名** (👍 高評価数 / 投稿日時)
    返信本文
```
