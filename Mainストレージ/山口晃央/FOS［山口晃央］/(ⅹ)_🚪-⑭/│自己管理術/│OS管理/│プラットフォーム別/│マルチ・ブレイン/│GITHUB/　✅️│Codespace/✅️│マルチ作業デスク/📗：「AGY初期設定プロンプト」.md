---
意味: 新しく作成したGitHub Codespaces環境に対し、Obsidian Canvasビューア（外部画像対応・文字サイズ最適化パッチ適用済み）を一発で構築するためのAGY用セットアップ指示書。
---

# Codespaces 初期セットアップ指示書（AGY用）

新しく立ち上げたCodespaces環境で `~/.local/bin/agy` を起動し、以下のプロンプトをそのまま送信してください。

```text
現在のCodespaces環境を、ObsidianVaultの `.canvas` ファイルをブラウザ上で快適に表示・編集できる状態にセットアップしてください。リポジトリ内のファイルは一切変更しないでください。

【実行タスク】
1. 拡張機能のインストール
   - VS Code CLI（`code --install-extension dladdr.vsob`）を実行し、拡張機能「Obsidian Canvas for VS Code（dladdr.vsob）」をインストールしてください。

2. 拡張機能へのパッチ適用（外部画像描画・CSS最適化）
   - `~/.vscode-remote/extensions/` 配下にインストールされた `dladdr.vsob-*` フォルダ内の `media/main.js` と `media/main.css` を以下の仕様で改修してください。
   - 【main.jsの改修】
     - テキストノード内の Markdown画像記法（`![](https://...)`、`![alt](https://...)`、Obsidianサイズ指定 `![|300](https://...)`、`![alt|300x200](https://...)`、リンク付き画像 `[![alt](img)](link)`）および単一行・複数行のHTML `<img>` タグが `<img>` 要素として描画されるように変換処理を追加してください（`https:` / `http:` / `data:image/` / `blob:` のみ許可し、XSS対策とコードブロック・インラインコード内の保護を行うこと）。
     - 画像や `<img>` タグを含むテキストノードでもMarkdownレイアウトが有効になるようにしてください。
   - 【main.cssの改修】
     - 画像がカード幅に収まるよう `.node-preview img` 等に `max-width: 100%; height: auto;` を設定してください。
     - テキストノード内の文字がカード枠からはみ出さないよう、Obsidian本体に近いコンパクトな表示バランス（フォントサイズ小さめ・行間詰め・内側余白調整）に調整してください。

3. 構文チェックと完了報告
   - `node --check` 等でJSの構文エラーがないことを確認し、完了後に「`Ctrl + Shift + P` ＞ `Developer: Reload Window` を実行してください」と案内してください。
```
