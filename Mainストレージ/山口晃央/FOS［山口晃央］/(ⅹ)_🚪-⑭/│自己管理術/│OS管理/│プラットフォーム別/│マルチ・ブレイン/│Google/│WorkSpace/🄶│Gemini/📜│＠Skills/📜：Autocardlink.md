---
意味: URLや旧cardlinkブロックから、Obsidian・GitHub・汎用Markdownエディタの全環境で崩れない1行HTMLリンクカードを生成するGeminiスキル。
---
<table style="width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #555555; background-color: rgba(128, 128, 128, 0.12); border-radius: 14px; overflow: hidden; margin: 6px 0;"><tr><td style="border: none; padding: 10px 12px; vertical-align: middle; line-height: 1.35;"><a href="https://share.gemini.google/b4zSx450EDx5" style="font-weight: 600; font-size: 0.9em; text-decoration: none;">Gemini - direct access to Google AI</a><br><span style="font-size: 0.78em; opacity: 0.8;">Created with Gemini</span><br><span style="font-size: 0.7em; opacity: 0.65;">🌐 share.gemini.google</span></td><td align="center" valign="middle" width="120" style="border: none; padding: 8px 12px 8px 0; text-align: center; vertical-align: middle;"><img src="https://www.gstatic.com/lamda/images/gemini_aurora_thumbnail_4g_e74822ff0ca4259beb718.png" width="105" style="width: 105px; height: auto; border-radius: 8px; display: block; margin: 0 auto;"></td></tr></table>


# 📜：autocardlink（ACL / HTMLリンクカード）

## 概要・トリガー
- **呼び出しワード / 発火条件:** `@ACL` / `@ACL更新` / `@CardLink` / `ACL化` / `カードリンク` などの入力
- **対象 / 連携先:** Webページ・Google検索・Googleスプレッドシート・GAS・旧 `cardlink` ブロック → Obsidian / GitHub用HTML
- **動作:** 対象URLのメタデータを取得・補完し、外部CSSや環境依存変数を使わない「改行なしの1行 `<table>` HTMLカード」を出力する

## AIが陥りやすい罠・必須の制約事項（仕様の勘所）

「Google AIモード（udm=50）のURLは勝手に短縮するな、丸ごと残せ」
1. **AIモードスレッドIDの誤削除によるリンク切れ＝**
  - 通常のGoogle検索と同様の感覚で `mstk`・`mtid`・`csuir`・`atvm` 等を削ると、新規検索扱いになって元のAIモード回答ページが開けなくなる。
  - **対策:** `udm=50` を含むGoogle AIモードのURLはパラメータを一切削らず、元のURLをそのまま保持する（通常のWeb検索のみ `q` 等を残して短縮）。

「HTMLの中に改行を1つでも入れたらObsidianで崩れるぞ」
2. **Markdownパーサーによる自動 `<br>` 挿入＝**
  - HTMLタグ内に改行コードが含まれると、Obsidian等が空行や `<br>` に変換してカードが縦長に間延びする。
  - **対策:** `<table>` から `</table>` までを必ず完全な1行で出力し、カードの上下に空行を1行ずつ入れる。

「GitHubはstyleを全部消すから、tableのwidth属性を絶対に消すな」
3. **GitHub上でのCSS無効化によるレイアウト崩壊＝**
  - GitHubのMarkdownレンダラーは `style="..."` 属性をすべて除去する。
  - **対策:** 外側を `<div>` で囲まず `<table>` 単体とし、右セルの `width="120"`・`align="center"`・`valign="middle"` および `<img>` の `width="105"` をHTML属性として必ず残す。

「色はテーマ非依存の固定値とopacityを使え」
4. **Obsidian専用CSS変数の他環境での無効化＝**
  - `var(--background-secondary)` 等はGitHubや他エディタで機能しない。
  - **対策:** 枠線は `#555555`、背景色は `rgba(128, 128, 128, 0.12)`、文字の濃淡は `opacity` を使用する。
