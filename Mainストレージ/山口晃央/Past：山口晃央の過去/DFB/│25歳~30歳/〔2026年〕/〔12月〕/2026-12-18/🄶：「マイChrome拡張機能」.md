---
意味: Obsidian連携Chrome拡張機能の設定やAPIキー登録、エラー解消に関するGeminiとの対話ログ。
Created: 2026-12-18
Updated: 2026-12-19
---

<table style="width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #555555; background-color: rgba(128, 128, 128, 0.12); border-radius: 14px; overflow: hidden; margin: 6px 0;"><tr><td style="border: none; padding: 10px 12px; vertical-align: middle; line-height: 1.35;"><a href="https://gemini.google.com/app/c123ca31c68ff83f" style="font-weight: 600; font-size: 0.9em; text-decoration: none;">📝：「Obsidian連携＆タブ操作Chrome拡張」</a><br><span style="font-size: 0.78em; opacity: 0.8;">Obsidianとの連携機能やタブ操作を効率化するChrome拡張機能について紹介しているウェブページです。</span><br><span style="font-size: 0.7em; opacity: 0.65;">🌐 gemini.google.com</span></td><td align="center" valign="middle" width="120" style="border: none; padding: 8px 12px 8px 0; text-align: center; vertical-align: middle;"><img src="https://www.gstatic.com/lamda/images/gemini_aurora_thumbnail_4g_e74822ff0ca4259beb718.png" width="105" style="width: 105px; height: auto; border-radius: 8px; display: block; margin: 0 auto;"></td></tr></table>

<table style="width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #555555; background-color: rgba(128, 128, 128, 0.12); border-radius: 14px; overflow: hidden; margin: 6px 0;"><tr><td style="border: none; padding: 10px 12px; vertical-align: middle; line-height: 1.35;"><a href="https://gemini.google.com/app/d6cbbb84fe5161d7" style="font-weight: 600; font-size: 0.9em; text-decoration: none;">♜：「Obsidian連携＆タブ操作Chrome拡張」</a><br><span style="font-size: 0.78em; opacity: 0.8;">Google Geminiのアプリ画面であり、Obsidian連携やタブ操作機能を持つChrome拡張機能に関連するページと推測されます。</span><br><span style="font-size: 0.7em; opacity: 0.65;">🌐 gemini.google.com</span></td><td align="center" valign="middle" width="120" style="border: none; padding: 8px 12px 8px 0; text-align: center; vertical-align: middle;"><img src="https://www.gstatic.com/lamda/images/gemini_aurora_thumbnail_4g_e74822ff0ca4259beb718.png" width="105" style="width: 105px; height: auto; border-radius: 8px; display: block; margin: 0 auto;"></td></tr></table>


## 概要・トリガー
- **呼び出しワード / 発火条件:** `chrome://extensions/shortcuts` で設定した3ショートカット
  - サイドパネルを開く / 閉じる（例：`Alt + Shift + O` または競合しないキー）
  - タブ移動の数値入力欄へフォーカス：`Alt + Shift + T`
  - Obsidian保存（検索窓）へフォーカス：`Alt + Shift + S`
  - ※Chrome標準の「拡張機能を有効にする」は未設定のままでOK
- **対象 / 連携先:**
  - GitHub ソース保管先：`ObsidianVault/apps/obsidian-tab-clipper/`（`main` ブランチ）
  - ChromeOS ローカル実行先：`マイファイル > MyData > Chromeプラグイン > obsidian-tab-clipper`
  - 鍵の端末保存先：`chrome.storage.local`（1デバイス1回設定）
  - 鍵・台帳の控え：[GAS管理マスタ](https://docs.google.com/spreadsheets/d/1UcmqpuEhjzuPSnQnFzO21hcMdf1j9Afmu5ftzBdAaAU/edit)（`MASTER_KEYS` / `SYSTEM_SHEETS` / `README_運用ルール` の3タブ）
  - AI要約API：Gemini API（Google AI Studio 無料枠・モデル既定値 `gemini-3.5-flash-lite` / 予備 `gemini-3.8-flash`）
- **機能①：タブ番号指定移動＆ジャンプ（10個以上の2桁対応）**
  - `Enter`：指定番号（1始まり）の位置へ割り込み（挿入）移動
  - `Shift + Enter`：指定番号の位置のタブと入れ替え（スワップ）
  - `Ctrl + Enter`：指定番号のタブへジャンプ（アクティブ切り替え）
  - 移動・スワップ時はピン留めタブを保護し、範囲外番号は末尾へ丸める（ジャンプ時はピン留めタブも選択可）
- **機能②：WebページのAI要約カード化＆GitHub直接追記**
  - **2段階ハイブリッド検索：** 当日DFBフォルダ（`Mainストレージ/山口晃央/Past：山口晃央の過去/DFB/│25歳~30歳/〔YYYY年〕/〔MM月〕/YYYY-MM-DD/`）は毎回GitHubから最新取得し、`Mainストレージ/` 全体の `.md`（約12,600件）はキャッシュ検索＋手動更新ボタンで運用
  - **新規 `.md` 作成：** 当日フォルダ内に `🔎：「YYYY-MM-DD」.md` または任意名で作成し、1行目からYAML（`意味:` / `Created:` / `Updated:` ※`Waypoint:` は付与なし）を自動付与
  - **既存 `.md` 追記：** 先頭YAMLに `Updated:` があれば当日JST日付へ更新し、フロントマター直下（既存カードがある場合は連続する最下部カードの直下）へ1行 `<table>` カードをノータイムで即Push
  - **Geminiチャット特別ルール：** `gemini.google.com` 保存時はタイトルをAIに言い換えさせず、タブタイトルの規格化名称（`📝：「...」` 等）を末尾サフィックス除去のみでそのまま保持する（要約文のみAI生成）
  - **サムネ3段階フォールバック（空欄禁止）：** サイト別固定 → OGP画像（`og:image` / `twitter:image`） → Google Favicon API（`sz=128`）
- **コード更新時の反映手順:** Codespaces 左ツリーで `apps/obsidian-tab-clipper` を右クリック → ダウンロード → ローカルの `MyData/Chromeプラグイン/obsidian-tab-clipper` を上書き → `chrome://extensions/` の更新（↻）を押す

## AIが陥りやすい罠・必須の制約事項（仕様の勘所）

「未パッケージ拡張機能はローカル固定フォルダに置け」
1. **ドライブやLinuxコンテナ配置による起動時の消失・遅延＝**
  - ChromeOSは起動直後に元のフォルダへアクセスできないと、未パッケージ拡張機能を一覧から外すことがある。またローカル `.crx` パッケージ化はChrome仕様上ブロックされる。
  - **対策:** Googleドライブや `ダウンロード` ではなく、`マイファイル > MyData > Chromeプラグイン > obsidian-tab-clipper` のようなローカル固定フォルダに置いて読み込む（完全恒久化したい場合のみChromeウェブストア限定公開）。

「更新で読み直したら、まずリポジトリ名と鍵の2つを確認しろ」
2. **拡張機能フォルダ読み込み直しによるローカル保存値リセット＝**
  - フォルダを読み込み直すと `chrome.storage.local` が空になる場合がある。
  - **対策:** `GAS管理マスタ` の `MASTER_KEYS` から GitHub PAT・対象リポジトリ（`7426914735925814789632y-maker/ObsidianVault`）・Gemini APIキーを貼り直す。既定ブランチ（`main`）とモデル名（`gemini-3.5-flash-lite`）は設定画面で確認する。

「Geminiモデル名は旧IDだと404、課金設定は絶対に触るな」
3. **非推奨モデルIDとAPI無料枠のルール＝**
  - `gemini-2.5-flash` 等の旧モデル名は404になる。また定額サブスク（Google AI）とAPIは別枠。
  - **対策:** Google AI Studio で請求先（クレカ）未設定の無料枠キーを使い、モデル名は現行の `gemini-3.5-flash-lite`（予備 `gemini-3.8-flash`）にする。

「Geminiのチャット名はAIに要約させず、タブ名をそのまま使え」
4. **規格化タイトルの破壊防止＝**
  - AIにタイトルまで生成させると、`📝：「...」` のような規格化名が勝手に「〜の開発ログ」等に言い換えられてしまう。
  - **対策:** `gemini.google.com` では `tab.title` / `document.title` のサフィックスだけ削ってそのままカードタイトルに使い、要約文のみ Gemini API に任せる。

「開発のソースと日常データ部屋は絶対に混ぜるな」
5. **`ObsidianVault` の領域分離とダウンロード元＝**
  - `Mainストレージ/` と `apps/` を混ぜるとデータ破損の原因になる。また GitHub Web 画面にはフォルダ単体ダウンロード機能がない。
  - **対策:** 開発・改修は `apps/obsidian-tab-clipper/` に隔離して AGY で実施し、単体ダウンロードは必ず **GitHub Codespaces** の左エクスプローラー右クリックから行う。
