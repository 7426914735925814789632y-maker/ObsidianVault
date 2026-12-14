---
意味: ChromebookブラウザのみでObsidianVault整理とGAS/ツール開発・clasp反映までをクラウド完結させる自動開発OSの第1弾構築記録。
---

<table style="width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #555555; background-color: rgba(128, 128, 128, 0.12); border-radius: 14px; overflow: hidden; margin: 6px 0;"><tr><td style="border: none; padding: 10px 12px; vertical-align: middle; line-height: 1.35;"><a href="https://gemini.google.com/app/8f37d814c2dbf335" style="font-weight: 600; font-size: 0.9em; text-decoration: none;">📝：「クラウドCLI駆動・丸投げ自動開発OS」</a><br><span style="font-size: 0.78em; opacity: 0.8;">Antigravity CLI（agy）搭載のクラウド開発OS第1弾の要件整理・軌道修正を行い、構築完了まで伴走したヒアリング担当チャット。</span><br><span style="font-size: 0.7em; opacity: 0.65;">🌐 gemini.google.com</span></td><td align="center" valign="middle" width="120" style="border: none; padding: 8px 12px 8px 0; text-align: center; vertical-align: middle;"><img src="https://www.gstatic.com/lamda/images/gemini_aurora_thumbnail_4g_e74822ff0ca4259beb718.png" width="105" style="width: 105px; height: auto; border-radius: 8px; display: block; margin: 0 auto;"></td></tr></table>

<table style="width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #555555; background-color: rgba(128, 128, 128, 0.12); border-radius: 14px; overflow: hidden; margin: 6px 0;"><tr><td style="border: none; padding: 10px 12px; vertical-align: middle; line-height: 1.35;"><a href="https://gemini.google.com/app/bda5a91fa75d833b" style="font-weight: 600; font-size: 0.9em; text-decoration: none;">♜：「クラウドCLI駆動・丸投げ自動開発OS」</a><br><span style="font-size: 0.78em; opacity: 0.8;">GitHub Codespacesの課金防止・自動停止設定の確認を受理し、第1弾構築完了と日常の運用手順・MD記録をまとめた管制塔チャット。</span><br><span style="font-size: 0.7em; opacity: 0.65;">🌐 gemini.google.com</span></td><td align="center" valign="middle" width="120" style="border: none; padding: 8px 12px 8px 0; text-align: center; vertical-align: middle;"><img src="https://www.gstatic.com/lamda/images/gemini_aurora_thumbnail_4g_e74822ff0ca4259beb718.png" width="105" style="width: 105px; height: auto; border-radius: 8px; display: block; margin: 0 auto;"></td></tr></table>

<table style="width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #555555; background-color: rgba(128, 128, 128, 0.12); border-radius: 14px; overflow: hidden; margin: 6px 0;"><tr><td style="border: none; padding: 10px 12px; vertical-align: middle; line-height: 1.35;"><a href="https://gemini.google.com/app/9d92dd7b0ba7a09e" style="font-weight: 600; font-size: 0.9em; text-decoration: none;">👨‍💻-①：「クラウドCLI駆動・丸投げ自動開発OS」</a><br><span style="font-size: 0.78em; opacity: 0.8;">ObsidianVault統合版のdevcontainer・GEMINI.md等の全ファイル作成と、Codespaces上のCLI/clasp構築を完了した作業チャット。</span><br><span style="font-size: 0.7em; opacity: 0.65;">🌐 gemini.google.com</span></td><td align="center" valign="middle" width="120" style="border: none; padding: 8px 12px 8px 0; text-align: center; vertical-align: middle;"><img src="https://www.gstatic.com/lamda/images/gemini_aurora_thumbnail_4g_e74822ff0ca4259beb718.png" width="105" style="width: 105px; height: auto; border-radius: 8px; display: block; margin: 0 auto;"></td></tr></table>

## 概要・起動と日常の使い方
- **対象リポジトリ:** `ObsidianVault`（`main` / 完了コミット `63ae76cf`）
- **起動コマンド:** Codespaces ターミナルで `~/.local/bin/agy`（または `gemini`）を実行
- **構築済み環境・ファイル:**
  - `.devcontainer/devcontainer.json`（Node.js `v20.20.2` / `gemini` `0.73.0` / `clasp` `3.4.1` / Antigravity CLI `~/.local/bin/agy`）
  - `GEMINI.md`（AIルールブック：領域分離・`git pull`/`push`・台帳自動更新・最小コピペ・GAS事後ロック式）
  - `SYSTEM_INDEX.md`（全体管理台帳テンプレート）
  - `SETUP_GUIDE.md`（Chromebookブラウザ完結導入手順書）
  - `apps/.gitkeep`（開発ツール・GAS隔離フォルダ）
  - `.gitignore`（`.clasprc.json`・`.env` 等の機密ファイル除外ルール追加）
- **認証・アカウント保護設定（確認済み）:**
  - Google OAuth / `clasp login --no-localhost` 認証完了
  - GitHub Settings：Codespaces 自動停止 `30 minutes` / 課金上限 `$0.00`（`100% Usage blocked`）
- **日常の使い方（3ステップ）:**
  1. GitHub で `ObsidianVault` → `<> Code` → `Codespaces` から作業部屋を開く
  2. ターミナルで `~/.local/bin/agy` を実行してAIを起動する
  3. 日本語で作業を依頼し、終了時は「変更を保存（push）して終了して」と指示する

## AIが陥りやすい罠・必須の制約事項（仕様の勘所）

「Obsidianのデータ部屋と開発部屋は絶対に混ぜない」
1. **領域分離の厳守（`Mainストレージ/` vs `apps/`）＝**
  - 日記や知識データが格納されている `Mainストレージ/` を、開発作業中にAIが意図せず書き換えてしまうリスクがある。
  - **対策:** 新規ツール・GAS・スクリプトの開発は `apps/<ツール名>/` に隔離する。`Mainストレージ/` は指示外の自動変更を禁止し、整理・編集を行う際は必ず対象ファイル一覧を提示してオーナー承認後に保存する。

「既存の自動整理ロボットにOSファイルを触らせない」
2. **既存 GitHub Actions（`auto_organize.py`）との競合＝**
  - `ObsidianVault` 内で稼働している既存の自動整理スクリプトが、リポジトリ直下に配置したOS用ファイルを一般ノート等と誤認して移動・干渉する恐れがある。
  - **対策:** `.github/scripts/auto_organize.py` の対象外リストへ `.devcontainer`、`apps`、`GEMINI.md`、`SYSTEM_INDEX.md`、`SETUP_GUIDE.md`、`README.md` を追加して競合を解消済み。

「スマホ（Termux）との同期衝突と機密漏れをゼロにする」
3. **同期コンフリクトと認証情報の誤コミット＝**
  - スマホ（Termux）とクラウド作業部屋（Codespaces）の双方から同じリポジトリを更新するため、最新化漏れや `.clasprc.json` 等の認証情報流出が起きやすい。
  - **対策:** 作業開始前の `git pull` と終了時の変更確認・`git commit` & `git push` を必須化し、`.gitignore` に機密除外ルールを追加済み。鍵は「GAS用＝スプレッドシート（マスター設定表）＋事後ロック式 `PropertiesService`」「CLI/GitHub用＝環境変数・Secrets」に分離する。

「無料枠の暴走課金を仕組みで止める」
4. **Codespaces の放置による無料枠消費＝**
  - ブラウザを閉じ忘れて長時間放置すると、Codespaces の無料枠を消費し続けてしまう。
  - **対策:** GitHub Settings にて `Default idle timeout` を `30 minutes`、Budgets を `$0.00`（`100% Usage blocked`）に設定し、無料枠超過をブロックしている。
