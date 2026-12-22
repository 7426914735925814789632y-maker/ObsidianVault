#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# ObsidianVault -> Google Drive ミラーリング同期スクリプト（システム①）
#
# 機能:
#   - リポジトリのフォルダ階層を維持したまま、Google Drive マイドライブ直下
#     「ObsidianVault_Sync/」へ rclone sync でミラーリングする。
#   - 完全削除を禁止し、--drive-use-trash により差分削除分はゴミ箱へ送る。
#   - デフォルトは安全側のドライラン（DRY_RUN=true）。
#   - 機密情報（rclone.conf の内容やトークン等）は一切出力しない。
#
# 環境変数（任意上書き）:
#   RCLONE_REMOTE : rclone リモート名（既定: gdrive）
#   TARGET_DIR    : Google Drive 側コピー先フォルダ名（既定: ObsidianVault_Sync）
#   DRY_RUN       : "true" または "false"（既定: true）
#   SOURCE_DIR    : 同期元ディレクトリ（既定: リポジトリルート）
#   EXCLUDE_FILE  : 除外リストファイル（既定: 本スクリプトと同階層の exclude.txt）
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

RCLONE_REMOTE="${RCLONE_REMOTE:-gdrive}"
TARGET_DIR="${TARGET_DIR:-ObsidianVault_Sync}"
DRY_RUN="${DRY_RUN:-true}"
SOURCE_DIR="${SOURCE_DIR:-${REPO_ROOT}}"
EXCLUDE_FILE="${EXCLUDE_FILE:-${SCRIPT_DIR}/exclude.txt}"

# 引数で --dry-run / --execute が渡された場合にも対応
for arg in "$@"; do
  case "${arg}" in
    --dry-run)
      DRY_RUN="true"
      ;;
    --execute)
      DRY_RUN="false"
      ;;
    *)
      echo "ERROR: 未知の引数です: ${arg}" >&2
      echo "使用方法: $0 [--dry-run | --execute]" >&2
      exit 1
      ;;
  esac
done

# 1. DRY_RUN の厳密バリデーション（想定外値での誤同期を防止）
if [[ "${DRY_RUN}" != "true" && "${DRY_RUN}" != "false" ]]; then
  echo "ERROR: DRY_RUN は 'true' または 'false' を指定してください（指定値: '${DRY_RUN}'）" >&2
  exit 1
fi

# 2. 必須コマンド・ファイル存在確認
if ! command -v rclone >/dev/null 2>&1; then
  echo "ERROR: rclone コマンドが見つかりません。先に rclone をインストールしてください。" >&2
  exit 1
fi

if [[ ! -d "${SOURCE_DIR}" ]]; then
  echo "ERROR: 同期元ディレクトリが見つかりません: ${SOURCE_DIR}" >&2
  exit 1
fi

if [[ ! -f "${EXCLUDE_FILE}" ]]; then
  echo "ERROR: 除外リストが見つかりません: ${EXCLUDE_FILE}" >&2
  exit 1
fi

# 3. リモート設定の存在確認（設定中身やトークンは絶対に出力しない）
if ! rclone listremotes 2>/dev/null | grep -Fxq "${RCLONE_REMOTE}:"; then
  echo "ERROR: rclone リモート '${RCLONE_REMOTE}:' が見つかりません。" >&2
  echo "rclone.conf に [${RCLONE_REMOTE}] セクションが正しく設定されているか確認してください。" >&2
  exit 1
fi

# 4. 除外リスト適用チェック（ローカル同期元に対して除外対象が0件であることを確認）
echo "=========================================="
echo " ObsidianVault Google Drive Mirror Sync"
echo "=========================================="
echo "同期モード   : $([[ "${DRY_RUN}" == "true" ]] && echo "DRY-RUN（ドライラン・変更なし）" || echo "EXECUTE（本番同期・反映あり）")"
echo "同期元       : ${SOURCE_DIR}"
echo "同期先       : ${RCLONE_REMOTE}:${TARGET_DIR}"
echo "除外リスト   : ${EXCLUDE_FILE}"
echo "削除方式     : --drive-use-trash（ゴミ箱送り）"
echo "=========================================="

echo "[事前チェック] 除外設定の適用状況を確認しています..."
EXCLUDED_LEAKS="$(
  rclone lsf "${SOURCE_DIR}" \
    --recursive \
    --exclude-from "${EXCLUDE_FILE}" \
    | grep -E '(^|/)(\.git|\.obsidian)/|^(apps|\.github)/' || true
)"

if [[ -n "${EXCLUDED_LEAKS}" ]]; then
  echo "ERROR: 除外されるべきパスが同期対象に含まれています。処理を中止します。" >&2
  echo "${EXCLUDED_LEAKS}" | head -n 20 >&2
  exit 1
fi
echo "[事前チェック] OK: 除外対象（.git/, .obsidian/, apps/, .github/）は同期対象から除外されています。"

# 5. rclone sync オプション構築
# - --drive-use-trash       : 完全削除を禁止し、差分削除分をゴミ箱送りにする
# - --checksum              : GitHub Actions checkout 時の mtime 変化による無駄な再同期を防ぐ
# - --no-update-dir-modtime : checkout ごとに全フォルダへ SetModTime 書込が暴発するのを防ぐ
# - --no-update-modtime     : チェックサム一致ファイルへの不要な mtime 更新書込を防ぐ
# - --create-empty-src-dirs : 空ディレクトリも含め元フォルダ階層を維持する
# - --fast-list             : Google Drive の一覧取得 API 呼び出しを削減して高速化
# - --tpslimit / retries    : Google Drive API のレート制限超過を緩和・自動リトライ
# 注意: -vv（デバッグログ）は認証ヘッダ等が出力される恐れがあるため使用しない
RCLONE_ARGS=(
  sync
  "${SOURCE_DIR}"
  "${RCLONE_REMOTE}:${TARGET_DIR}"
  --exclude-from "${EXCLUDE_FILE}"
  --drive-use-trash
  --checksum
  --no-update-dir-modtime
  --no-update-modtime
  --create-empty-src-dirs
  --fast-list
  --transfers 4
  --checkers 8
  --tpslimit 8
  --tpslimit-burst 10
  --low-level-retries 10
  --retries 3
  --stats 30s
  --stats-one-line
  --verbose
)

if [[ "${DRY_RUN}" == "true" ]]; then
  RCLONE_ARGS+=(--dry-run)
fi

echo "[実行] rclone sync を開始します..."
rclone "${RCLONE_ARGS[@]}"
echo "[完了] rclone sync が正常終了しました。"
