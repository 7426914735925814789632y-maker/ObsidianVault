---
意味: GitHubのWeb画面上で特定フォルダ直下のMarkdownファイルをメモリ上のみで結合し、プレビュー・一括コピー・完全破棄できるChromeブックマークレット。
---

## 概要・トリガー
- **呼び出しワード / 発火条件:** Chromeブックマークバーの専用ボタンをクリック（手動起動・自動実行なし）
- **対象 / 連携先:** GitHub Web画面（`github.com` 内の `tree` / `blob` / リポジトリトップ）、GitHub Contents API、ブラウザ `localStorage`（キー：`gh_dv_combiner_pat`）
- **動作:** 現在のURLからリポジトリと対象フォルダを特定し、直下の `.md` ファイルを名前昇順で結合して画面上部のフローティングUI（`#gh-dv-combiner-box`）に表示。「📋 全文を一括コピー」「🔽 プレビュー表示切替」「🔑 PAT再設定」「✕ 閉じる（メモリ・DOM完全破棄）」を提供する。

## AIが陥りやすい罠・必須の制約事項（仕様の勘所）

「日本語フォルダのURLは、一度元に戻してからAPI用にエンコードしろ」
1. **パーセントエンコーディングの二重適用による404エラー＝**
  - `location.pathname` はすでにURLエンコード済みの文字列（`%XX`）を返すため、日本語や全角記号（`｜` 等）を含むフォルダパスをそのまま `encodeURIComponent()` に渡すと二重エンコード（`%25`）となりAPIが `404 Not Found` を返す。
  - **対策:** パス分割後に必ず `decodeURIComponent()` で一度デコードしてから、APIリクエスト組み立て時に `encodeURIComponent()` を適用する。

「Privateリポジトリの本文は `download_url` ではなくAPI直叩きで取れ」
2. **PrivateリポジトリにおけるRAW本文の取得失敗＝**
  - GitHub Contents APIが返す `download_url` はトークン付きヘッダでの取得やCORSと相性が悪く、Privateリポジトリでは失敗しやすい。
  - **対策:** ファイル本文の取得も Contents API エンドポイントに対し、`Authorization: Bearer <PAT>` と `Accept: application/vnd.github.v3.raw` ヘッダを付与して直接取得する。PATは `Contents: Read-only` 権限のFine-grained PATを `localStorage`（`gh_dv_combiner_pat`）にのみ保存し、コード内に直書きしない。

「チャットから1行コードをコピペするときは、ブラケットとリンク化に気をつけろ」
3. **チャットUI特有のコード破損（配列ブラケット欠落・Markdownリンク化）＝**
  - チャット画面上のコードブロックからコピペする際、`[0]` などの配列ブラケットが欠落したり、コード内の `https://api.github.com/...` が自動で `[url](url)` 記法に化けて構文エラーになることがある。
  - **対策:** 配列アクセスは `.at(0)` / `.at(1)` 等を使用し、URL文字列はMarkdownリンク化されていないプレーンテキストの1行コード（`javascript:(async function(){...})();`）として登録する。

「ゼロストレージ徹底：閉じたら変数もDOMも必ず空にしろ」
4. **15,000件超Vaultへの重複データ生成・キャッシュ残留の禁止＝**
  - リポジトリ内に結合済みMDファイルを生成・蓄積するとファイル数が爆発し、またブラウザ側に結合結果を残すと容量圧迫や古いデータ参照の原因になる。
  - **対策:** 結合テキストはメモリ変数（`combinedText`）にのみ保持し、「✕ 閉じる」や「🔑 PAT再設定」実行時に `combinedText = null`・`preview.value = ''`・`box.remove()` で完全破棄する。
