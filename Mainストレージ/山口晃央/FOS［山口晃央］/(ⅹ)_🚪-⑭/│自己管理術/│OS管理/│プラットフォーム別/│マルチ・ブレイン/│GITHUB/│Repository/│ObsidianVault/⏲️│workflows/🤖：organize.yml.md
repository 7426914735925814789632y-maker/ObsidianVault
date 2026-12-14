---
意味: push時と毎日深夜3時（JST）に自動起動し、auto_organize.pyを実行して変更を自動コミット＆プッシュするGitHub Actionsワークフロー
---

## 概要・トリガー
- **素人向けの役割（なぜ必要か）:** 「自動整理工場のタイマー兼司令塔」。Vault に変化があった時や毎晩深夜に自動で作業用パソコンを立ち上げ、現場作業員（[[🤖：auto_organize.py]]）を呼び出して整理させ、結果を GitHub へ保存する段取りを担当する。
- **実際の所在パス:** `.github/workflows/organize.yml`
  - GitHub Actions の仕様上、ワークフロー定義ファイルは必ず `.github/workflows/` 配下に配置する必要がある。
- **トリガー設定（手動実行トリガーなし）:**
  1. `push`：`main` または `master` ブランチへのプッシュ時（新規フォルダ作成・スマホ等からの同期時）
  2. `schedule`：`cron: '0 18 * * *'`（**毎日 日本時間 03:00** / UTC 18:00 に定期チェック）
- **対象 / 連携先:** `.github/scripts/auto_organize.py`、`permissions: contents: write`
- **動作:** Python 3.11 環境を準備して `python .github/scripts/auto_organize.py` を実行し、`git diff --staged --quiet` で差分がある場合のみ `[skip ci]` 付きで自動コミット＆プッシュする。

## 重要設定と制約事項（仕様の勘所）

「`[skip ci]` とイベント種別チェックで無限ループと定期実行スキップを両方防ぐ」
1. **`[skip ci]` による無限ループ防止＝**
   - 自動コミット時のメッセージに `[skip ci]`（`"Auto-organize vault and update properties [skip ci]"`）を付与し、ジョブ実行条件に以下を設定している：
     ```yaml
     if: github.event_name == 'schedule' || !contains(github.event.head_commit.message, '[skip ci]')
     ```
   - これにより、Actions 自身のプッシュによる再発火（無限ループ）を防ぎつつ、`schedule` 実行時は直前コミットが `[skip ci]` であっても確実に動作する。

「同時起動が重なっても順番待ちさせ、実行途中のジョブを途中で殺さない」
2. **`concurrency` 設定による競合回避＝**
   - ワークフロー全体に以下を設定している：
     ```yaml
     concurrency:
       group: auto-organize-vault
       cancel-in-progress: false
     ```
   - `push` と `schedule` や連続プッシュが重なった場合でも、同時実行による `git push` 競合や途中中断（`cancel-in-progress: true` による中途半端な終了）を防ぎ、安全に順次処理させる。

「Botのメールアドレスと書き込み権限を正しく保つ」
3. **コミット署名と権限＝**
   - `permissions: contents: write` によりリポジトリへの書き込み権限を明示している。
   - コミット時の `user.name` は `github-actions[bot]`、`user.email` は正規の Bot アドレス `41898282+github-actions[bot]@users.noreply.github.com` を使用する。
