#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# ObsidianVault -> Google Drive システム②（AI用結合MD自動生成・同期）
#
# 機能:
#   - リポジトリ配下には一切ファイルを書き出さず、一時ディレクトリ（/tmp 等）へ
#     結合Markdown（FOS_<サブフォルダ名>.md / <最上位フォルダ名>.md）を生成する。
#   - FULL_VAULT_ALL.md は生成しない。
#   - rclone sync でマイドライブ直下 gdrive:AI_Vault_Bundle へ安全同期する
#     （--drive-use-trash --no-update-dir-modtime --no-update-modtime --checksum）。
#   - 終了時は trap により一時ディレクトリを確実に破棄する。
#   - デフォルトは安全側のドライラン（DRY_RUN=true）。
#   - 機密情報（rclone.conf の内容やトークン等）は一切出力しない（-vv 禁止）。
#
# 環境変数（任意上書き）:
#   DRY_RUN       : "true" または "false"（既定: true）
#   RCLONE_REMOTE : rclone リモート名（既定: gdrive）
#   TARGET_DIR    : Google Drive 側出力フォルダ名（既定: AI_Vault_Bundle）
#   SOURCE_DIR    : 同期元リポジトリディレクトリ（既定: リポジトリルート）
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
BUILDER="${SCRIPT_DIR}/build_bundles.py"

DRY_RUN="${DRY_RUN:-true}"
RCLONE_REMOTE="${RCLONE_REMOTE:-gdrive}"
TARGET_DIR="${TARGET_DIR:-AI_Vault_Bundle}"
SOURCE_DIR="${SOURCE_DIR:-${REPO_ROOT}}"

# 引数解析（--dry-run / --execute）
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN="true"
      shift
      ;;
    --execute)
      DRY_RUN="false"
      shift
      ;;
    *)
      echo "ERROR: 未知の引数です: $1" >&2
      echo "使用方法: $0 [--dry-run | --execute]" >&2
      exit 1
      ;;
  esac
done

# 1. バリデーション
if [[ "${DRY_RUN}" != "true" && "${DRY_RUN}" != "false" ]]; then
  echo "ERROR: DRY_RUN は 'true' または 'false' を指定してください（指定値: '${DRY_RUN}'）" >&2
  exit 1
fi

for cmd in python3 rclone; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "ERROR: ${cmd} コマンドが見つかりません。" >&2
    exit 1
  fi
done

if [[ ! -d "${SOURCE_DIR}" ]]; then
  echo "ERROR: 同期元ディレクトリが見つかりません: ${SOURCE_DIR}" >&2
  exit 1
fi

if [[ ! -f "${BUILDER}" ]]; then
  echo "ERROR: 結合生成スクリプトが見つかりません: ${BUILDER}" >&2
  exit 1
fi

# 2. リモート設定の存在確認（設定中身やトークンは絶対に出力しない）
if ! rclone listremotes 2>/dev/null | grep -Fxq "${RCLONE_REMOTE}:"; then
  echo "ERROR: rclone リモート '${RCLONE_REMOTE}:' が見つかりません。" >&2
  echo "rclone.conf に [${RCLONE_REMOTE}] セクションが正しく設定されているか確認してください。" >&2
  exit 1
fi

# 3. 一時出力ディレクトリ作成（終了時に確実破棄・リポジトリ外へ隔離）
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ai_vault_bundle.XXXXXX")"
BUNDLE_DIR="${TMP_DIR}/bundles"
SUMMARY_JSON="${TMP_DIR}/summary.json"
cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

echo "=========================================="
echo " AI Vault Bundle Sync（システム②）"
echo "=========================================="
echo "実行モード : $([[ "${DRY_RUN}" == "true" ]] && echo "DRY-RUN（ドライラン・Drive反映なし）" || echo "EXECUTE（本番反映あり）")"
echo "同期元     : ${SOURCE_DIR}"
echo "同期先     : ${RCLONE_REMOTE}:${TARGET_DIR}"
echo "一時出力先 : ${BUNDLE_DIR}（送信後に自動破棄）"
echo "削除方式   : --drive-use-trash（ゴミ箱送り）"
echo "=========================================="

# 4. 結合Markdown生成
echo "[build] AI用結合Markdownを一時ディレクトリへ生成しています..."
python3 "${BUILDER}" \
  --repo-root "${SOURCE_DIR}" \
  --output-dir "${BUNDLE_DIR}" >"${SUMMARY_JSON}"

BUNDLE_COUNT="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["bundle_count"])' "${SUMMARY_JSON}")"
TOTAL_FILES="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["total_files"])' "${SUMMARY_JSON}")"
TOTAL_MD="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["total_md"])' "${SUMMARY_JSON}")"
TOTAL_CANVAS="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["total_canvas"])' "${SUMMARY_JSON}")"
TOTAL_BYTES="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["total_bytes"])' "${SUMMARY_JSON}")"

echo "[build] 生成完了: ${BUNDLE_COUNT} 本 / 合計 ${TOTAL_FILES} ファイル（.md: ${TOTAL_MD}, .canvas: ${TOTAL_CANVAS}） / ${TOTAL_BYTES} bytes"

# 安全ガード：0件で rclone sync を走らせて Drive 側を空にする事故を防止
if [[ "${BUNDLE_COUNT}" -lt 1 ]]; then
  echo "ERROR: 生成された結合MDが 0 件のため、安全のため rclone sync を中止しました。" >&2
  exit 1
fi

if [[ -e "${BUNDLE_DIR}/FULL_VAULT_ALL.md" ]]; then
  echo "ERROR: 禁止ファイル FULL_VAULT_ALL.md が検出されたため中止しました。" >&2
  exit 1
fi

echo "[build] 生成ファイル一覧:"
python3 - "${SUMMARY_JSON}" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as fh:
    data = json.load(fh)
for b in data["bundles"]:
    print(f"  - {b['filename']} ({b['file_count']} files / {b['bytes']} bytes)")
PY

# 5. Google Drive へ同期
RCLONE_ARGS=(
  sync
  "${BUNDLE_DIR}"
  "${RCLONE_REMOTE}:${TARGET_DIR}"
  --drive-use-trash
  --no-update-dir-modtime
  --no-update-modtime
  --checksum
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

echo "[sync] Google Drive (${RCLONE_REMOTE}:${TARGET_DIR}) へ同期を開始します..."
rclone "${RCLONE_ARGS[@]}"

if [[ "${DRY_RUN}" == "true" ]]; then
  echo "[sync] ドライラン完了（Google Drive への書き込み・削除は行っていません）。"
else
  echo "[sync] 本番同期完了: ${RCLONE_REMOTE}:${TARGET_DIR} を更新しました。"
fi
