---
意味: 現在使用中のChromebook（Lenovo IdeaPad Duet 370 Chromebook）のスペック・バッテリー状態・ボトルネック分析と軽量化ロードマップをまとめた端末情報ノート。
Waypoint: true
---
%% Begin Waypoint %%


%% End Waypoint %%


- タッチ対応の着脱式2-in-1 Chromebook（コードネーム：`wormdingler`）
- Chrome単体の操作性能は抜群に高い一方、Obsidian等のローカル操作は少しずつ重くなってきている

# 端末情報：Lenovo IdeaPad Duet 370 Chromebook (wormdingler)

## 1. 基本スペック
- **機種名（型番）**: Lenovo IdeaPad Duet 370 Chromebook（コードネーム：`wormdingler`）
- **CPU**: Qualcomm Snapdragon SC7180P / Snapdragon 7c Gen 2 (ARM64 / 8スレッド / 最大 2.554 GHz)
- **メモリ (RAM)**: 4 GB（※国内モデル `82T6000RJP` 基準／実機 `chrome://diagnostics` 下部で要確認）
- **ストレージ**: 約 128 GB eMMC
  - 使用中: **98.5 GB** / 使用可能: **29.5 GB**（空き約23%）
  - 主な内訳: Linux ストレージ `26.6 GB`、閲覧履歴データ `5.0 GB`、オフラインファイル `466 MB`、アプリ `98.8 MB`
- **OS**: Google ChromeOS バージョン `158.0.8127.98`（公式ビルド / 64ビット / プラットフォーム `158.16868.0`）
- **ディスプレイ**: 10.95型 2K IPS液晶（タッチパネル対応・USIペン対応）
- **バッテリー**: 3767 mAh / バッテリーヘルス **90%** / サイクル回数 **108回**

## 2. システム評価・bottleneck 分析
- **性能要約**: ARM64 最適化された ChromeOS と 8スレッド CPU の組み合わせにより、**Chrome 単体（Webブラウジング・GAS・Google Workspace 等）の動作は非常に軽快**。バッテリー状態（90%・108回）も良好。
- **ローカル操作（Obsidian 等）が重くなる主因**:
  1. **仮想化コンテナ＋メモリ制約**: Linux（Crostini）や Android コンテナ経由で Obsidian を動かす場合、ChromeOS 本体に仮想マシン分のメモリ消費が上乗せされ、スワップが発生しやすい（特に 4GB RAM 環境）。
  2. **ストレージ空き容量の圧迫**: eMMC（128 GB）の空きが **29.5 GB** まで減少しており、うち **Linux ストレージが 26.6 GB**、**閲覧履歴データが 5.0 GB** を占有。eMMC は残容量が減るとランダムI/O性能が落ちやすい。

## 3. 軽量化・高速化ロードマップ
- **[Phase 1] ChromeOS・ストレージの即時軽量化 (費用 0円)**
  - **閲覧履歴データの整理**: 占有している `5.0 GB` のキャッシュ・閲覧データを削除する
  - **Linux ストレージの整理**: `26.6 GB` 内の不要パッケージ・キャッシュ（`sudo apt autoremove && sudo apt clean` 等）や使わない仮想環境ファイルを削除し、空き容量を30%以上（約38GB超）へ戻す
  - **オフラインファイル・拡張機能の棚卸し**: `466 MB` のオフラインファイルや常駐拡張機能・開いたままのタブ数を削減し、RAM を解放する
- **[Phase 2] Obsidian 運用負荷の最適化 (費用 0円)**
  - **起動環境の整理**: Linux版と Android版で重い方を避け、不要な方の環境（特に使用頻度が低いなら Linux コンテナ停止）をオフにしてメモリ消費を抑える
  - **プラグイン・Vault の軽量化**: 常駐コミュニティプラグインの絞り込みや、重い機能（大規模インデックス再構築等）の実行タイミングを調整する
  - **クラウド／ブラウザ併用**: 大量データの閲覧や整理は軽快な Chrome 側（GitHub Web / Google Drive 等）と役割分担する
