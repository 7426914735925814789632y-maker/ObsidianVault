#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# ObsidianVault -> Google Drive 案B（Git差分同期 ＋ 分割初回補完）スクリプト
#
# 機能:
#   - モード0: auto（schedule時・手動時既定）
#       Google Drive 側の _sync_state/last_synced_commit.txt の有無を確認し、
#       未存在なら bootstrap（最大15分枠・途中セーブ）、存在すれば diff（Git差分同期）を
#       自動判定して実行する。
#   - モード1: diff（通常運用・Git差分同期）
#       Google Drive 側の _sync_state/last_synced_commit.txt から前回コミットを取得し、
#       git diff --name-status -z で抽出した変更・追加・削除・リネーム分だけを
#       ピンポイント転送（--files-from-raw + --no-traverse）＆ゴミ箱送り削除する。
#   - モード2: bootstrap（初回未同期分の分割補完）
#       --max-duration 15m（既定）の時間枠内で、git ls-files の全追跡ファイルを
#       チャンク単位で分割転送しつつ _sync_state/ に進捗を保存。
#       100% 完了時に _sync_state/last_synced_commit.txt を自動記録する。
#   - 保護・安全設計:
#       - 除外対象は .git/** と /_sync_state/** のみ（リポジトリ全体をバックアップ）。
#       - 完全削除を禁止し、削除時は --drive-use-trash でゴミ箱へ送る。
#       - デフォルトは安全側のドライラン（DRY_RUN=true）。ドライラン時は送信・削除・
#         状態ファイル更新を一切行わない。
#       - 機密情報（rclone.conf の内容やトークン等）は一切出力しない（-vv 禁止）。
#
# 環境変数（任意上書き）:
#   SYNC_MODE                  : "auto" / "diff" / "bootstrap"（既定: auto）
#   DRY_RUN                    : "true" または "false"（既定: true）
#   RCLONE_REMOTE              : rclone リモート名（既定: gdrive）
#   TARGET_DIR                 : Google Drive 側コピー先フォルダ名（既定: ObsidianVault_Sync）
#   SOURCE_DIR                 : 同期元リポジトリディレクトリ（既定: リポジトリルート）
#   EXCLUDE_FILE               : 除外リストファイル（既定: 同階層の exclude.txt）
#   BOOTSTRAP_CHUNK_SIZE       : bootstrap 1チャンクあたりファイル数（既定: 100）
#   BOOTSTRAP_MAX_SECONDS      : bootstrap 最大稼働秒数（既定: 900 = 15m）
#   BOOTSTRAP_SOFT_STOP_SECONDS: 次チャンク開始を打ち切る経過秒数（既定: 780 = 13m）
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
PLANNER="${SCRIPT_DIR}/diff_planner.py"

SYNC_MODE="${SYNC_MODE:-auto}"
DRY_RUN="${DRY_RUN:-true}"
RCLONE_REMOTE="${RCLONE_REMOTE:-gdrive}"
TARGET_DIR="${TARGET_DIR:-ObsidianVault_Sync}"
SOURCE_DIR="${SOURCE_DIR:-${REPO_ROOT}}"
EXCLUDE_FILE="${EXCLUDE_FILE:-${SCRIPT_DIR}/exclude.txt}"

BOOTSTRAP_CHUNK_SIZE="${BOOTSTRAP_CHUNK_SIZE:-100}"
BOOTSTRAP_MAX_SECONDS="${BOOTSTRAP_MAX_SECONDS:-900}"
BOOTSTRAP_SOFT_STOP_SECONDS="${BOOTSTRAP_SOFT_STOP_SECONDS:-780}"

STATE_DIR_NAME="_sync_state"
STATE_REMOTE_DIR="${RCLONE_REMOTE}:${TARGET_DIR}/${STATE_DIR_NAME}"
LAST_COMMIT_FILE="last_synced_commit.txt"
BOOT_BASE_FILE="bootstrap_base_commit.txt"
BOOT_CURSOR_FILE="bootstrap_last_path.txt"

# 引数解析（--mode auto|diff|bootstrap, --dry-run, --execute）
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
    --mode)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --mode には auto / diff / bootstrap のいずれかを指定してください。" >&2
        exit 1
      fi
      SYNC_MODE="$2"
      shift 2
      ;;
    *)
      echo "ERROR: 未知の引数です: $1" >&2
      echo "使用方法: $0 [--mode auto|diff|bootstrap] [--dry-run | --execute]" >&2
      exit 1
      ;;
  esac
done

# 1. バリデーション
if [[ "${DRY_RUN}" != "true" && "${DRY_RUN}" != "false" ]]; then
  echo "ERROR: DRY_RUN は 'true' または 'false' を指定してください（指定値: '${DRY_RUN}'）" >&2
  exit 1
fi

if [[ "${SYNC_MODE}" != "auto" && "${SYNC_MODE}" != "diff" && "${SYNC_MODE}" != "bootstrap" ]]; then
  echo "ERROR: SYNC_MODE は 'auto' / 'diff' / 'bootstrap' のいずれかを指定してください（指定値: '${SYNC_MODE}'）" >&2
  exit 1
fi

# 2. 必須コマンド・ファイル確認
for cmd in rclone git python3; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "ERROR: ${cmd} コマンドが見つかりません。" >&2
    exit 1
  fi
done

if [[ ! -d "${SOURCE_DIR}" ]]; then
  echo "ERROR: 同期元ディレクトリが見つかりません: ${SOURCE_DIR}" >&2
  exit 1
fi

if [[ ! -f "${EXCLUDE_FILE}" ]]; then
  echo "ERROR: 除外リストが見つかりません: ${EXCLUDE_FILE}" >&2
  exit 1
fi

if [[ ! -f "${PLANNER}" ]]; then
  echo "ERROR: 差分プランナーが見つかりません: ${PLANNER}" >&2
  exit 1
fi

# 3. リモート設定の存在確認（設定中身やトークンは絶対に出力しない）
if ! rclone listremotes 2>/dev/null | grep -Fxq "${RCLONE_REMOTE}:"; then
  echo "ERROR: rclone リモート '${RCLONE_REMOTE}:' が見つかりません。" >&2
  echo "rclone.conf に [${RCLONE_REMOTE}] セクションが正しく設定されているか確認してください。" >&2
  exit 1
fi

# 4. 保護ルール事前チェック（.git/** と /_sync_state/** が確実に保護されること）
python3 "${PLANNER}" check-exclude --exclude-file "${EXCLUDE_FILE}"

HEAD_SHA="$(git -C "${SOURCE_DIR}" rev-parse HEAD)"

TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

# 共通 rclone コピーオプション（--files-from-raw + --no-traverse 用）
COMMON_RCLONE_FLAGS=(
  --no-traverse
  --checksum
  --no-update-dir-modtime
  --no-update-modtime
  --drive-use-trash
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

# Drive 側状態ファイルの読み取り（未作成時のみ空文字を返し、認証/通信エラーは異常終了）
read_state_file() {
  local filename="$1"
  local out_file="${TMP_DIR}/state_read.out"
  local err_file="${TMP_DIR}/state_read.err"
  local rc=0

  set +e
  rclone cat "${STATE_REMOTE_DIR}/${filename}" >"${out_file}" 2>"${err_file}"
  rc=$?
  set -e

  if [[ ${rc} -eq 0 ]]; then
    tr -d '\r\n' <"${out_file}"
    return 0
  fi

  # rclone exit code 3 (dir not found) / 4 (file not found) または not found メッセージは未作成扱い
  if [[ ${rc} -eq 3 || ${rc} -eq 4 ]] || grep -qiE 'directory not found|object not found|file not found|not found' "${err_file}"; then
    return 0
  fi

  echo "ERROR: 状態ファイル '${STATE_DIR_NAME}/${filename}' の読み取りに失敗しました (exit=${rc})。" >&2
  cat "${err_file}" >&2
  exit "${rc}"
}

# Drive 側状態ファイルの書き込み（DRY_RUN=true では絶対に書き込まない）
write_state_file() {
  local filename="$1"
  local value="$2"

  if [[ "${DRY_RUN}" == "true" ]]; then
    echo "[DRY-RUN] 状態ファイルの更新をスキップしました: ${STATE_DIR_NAME}/${filename}"
    return 0
  fi

  printf '%s\n' "${value}" | rclone rcat "${STATE_REMOTE_DIR}/${filename}"
}

# Drive 側ファイルの安全なゴミ箱送り削除（存在しない場合はスキップ）
trash_remote_file() {
  local remote_path="$1"
  local err_file="${TMP_DIR}/delete.err"
  local rc=0

  if [[ "${DRY_RUN}" == "true" ]]; then
    echo "[DRY-RUN] 削除予定（ゴミ箱送り）: ${remote_path}"
    return 0
  fi

  set +e
  rclone deletefile --drive-use-trash "${remote_path}" 2>"${err_file}"
  rc=$?
  set -e

  if [[ ${rc} -eq 0 ]]; then
    echo "[DELETE] ゴミ箱へ移動しました: ${remote_path}"
    return 0
  fi

  if [[ ${rc} -eq 3 || ${rc} -eq 4 ]] || grep -qiE 'directory not found|object not found|file not found|not found' "${err_file}"; then
    echo "[SKIP] リモートに存在しないため削除をスキップしました: ${remote_path}"
    return 0
  fi

  echo "ERROR: 削除に失敗しました: ${remote_path} (exit=${rc})" >&2
  cat "${err_file}" >&2
  return "${rc}"
}

echo "=========================================="
echo " ObsidianVault Google Drive Sync (案B)"
echo "=========================================="
echo "同期モード   : ${SYNC_MODE}"
echo "実行モード   : $([[ "${DRY_RUN}" == "true" ]] && echo "DRY-RUN（ドライラン・変更/状態更新なし）" || echo "EXECUTE（本番反映あり）")"
echo "同期元       : ${SOURCE_DIR}"
echo "同期先       : ${RCLONE_REMOTE}:${TARGET_DIR}"
echo "状態保存先   : ${STATE_REMOTE_DIR}/${LAST_COMMIT_FILE}"
echo "HEAD コミット: ${HEAD_SHA}"
echo "除外リスト   : ${EXCLUDE_FILE}"
echo "削除方式     : --drive-use-trash（ゴミ箱送り）"
echo "=========================================="

# ==============================================================================
# モード1: diff（Git 差分同期）
# ==============================================================================
run_diff_mode() {
  local preloaded_base_sha="${1:-}"
  local base_sha=""

  if [[ -n "${preloaded_base_sha}" ]]; then
    base_sha="${preloaded_base_sha}"
  else
    echo "[diff] Google Drive から前回同期コミットを取得しています..."
    base_sha="$(read_state_file "${LAST_COMMIT_FILE}")"
  fi

  if [[ -z "${base_sha}" ]]; then
    echo "ERROR: ${STATE_REMOTE_DIR}/${LAST_COMMIT_FILE} が見つかりません。" >&2
    echo "初回補完が未完了のため、先に mode: auto または mode: bootstrap（dry_run: false）を完了してください。" >&2
    exit 1
  fi

  echo "[diff] 前回同期コミット: ${base_sha}"

  if [[ "${base_sha}" == "${HEAD_SHA}" ]]; then
    echo "[diff] 差分なし（すでに最新コミット ${HEAD_SHA} と同期済みです）。"
    return 0
  fi

  if ! git -C "${SOURCE_DIR}" cat-file -e "${base_sha}^{commit}" 2>/dev/null; then
    echo "ERROR: 前回コミット '${base_sha}' がローカル Git 履歴に見つかりません。" >&2
    echo "actions/checkout に fetch-depth: 0 が設定されているか確認してください。" >&2
    exit 1
  fi

  local copy_list="${TMP_DIR}/diff_copy.txt"
  local delete_list="${TMP_DIR}/diff_delete.txt"
  local summary_json

  summary_json="$(
    python3 "${PLANNER}" diff \
      --repo-root "${SOURCE_DIR}" \
      --base "${base_sha}" \
      --head "${HEAD_SHA}" \
      --exclude-file "${EXCLUDE_FILE}" \
      --copy-out "${copy_list}" \
      --delete-out "${delete_list}"
  )"
  echo "[diff] 差分解析結果: ${summary_json}"

  local copy_count delete_count
  copy_count="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["copy_count"])' "${summary_json}")"
  delete_count="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["delete_count"])' "${summary_json}")"

  # 1. 追加・更新・リネーム先ファイルの転送
  if [[ "${copy_count}" -gt 0 ]]; then
    echo "[diff] 転送対象ファイル数: ${copy_count} 件"
    local copy_args=(
      copy
      "${SOURCE_DIR}"
      "${RCLONE_REMOTE}:${TARGET_DIR}"
      --files-from-raw "${copy_list}"
      "${COMMON_RCLONE_FLAGS[@]}"
    )
    if [[ "${DRY_RUN}" == "true" ]]; then
      copy_args+=(--dry-run)
    fi
    rclone "${copy_args[@]}"
  else
    echo "[diff] 転送対象ファイルはありません。"
  fi

  # 2. 削除・リネーム元ファイルのゴミ箱送り
  if [[ "${delete_count}" -gt 0 ]]; then
    echo "[diff] 削除対象ファイル数（ゴミ箱送り）: ${delete_count} 件"
    while IFS= read -r rel_path || [[ -n "${rel_path}" ]]; do
      [[ -z "${rel_path}" ]] && continue
      # 念のための二重保護
      if [[ "${rel_path}" == _sync_state/* || "${rel_path}" == "_sync_state" || "${rel_path}" == .git/* || "${rel_path}" == */.git/* ]]; then
        echo "[PROTECT] 保護対象パスのため削除をスキップしました: ${rel_path}"
        continue
      fi
      trash_remote_file "${RCLONE_REMOTE}:${TARGET_DIR}/${rel_path}"
    done <"${delete_list}"
  else
    echo "[diff] 削除対象ファイルはありません。"
  fi

  # 3. 本番正常終了時のみ last_synced_commit.txt を更新
  write_state_file "${LAST_COMMIT_FILE}" "${HEAD_SHA}"
  if [[ "${DRY_RUN}" == "false" ]]; then
    echo "[diff] 同期完了: ${LAST_COMMIT_FILE} を ${HEAD_SHA} へ更新しました。"
  else
    echo "[diff] ドライラン完了（転送・削除・状態ファイル更新は行っていません）。"
  fi
}

# ==============================================================================
# モード2: bootstrap（初回未同期分の分割補完・--max-duration 15m 安全制御）
# ==============================================================================
run_bootstrap_mode() {
  local start_epoch
  start_epoch="$(date +%s)"

  echo "[bootstrap] 分割補完の進捗状態を確認しています..."
  local boot_base_sha last_path
  boot_base_sha="$(read_state_file "${BOOT_BASE_FILE}")"
  last_path="$(read_state_file "${BOOT_CURSOR_FILE}")"

  if [[ -z "${boot_base_sha}" ]]; then
    boot_base_sha="${HEAD_SHA}"
    echo "[bootstrap] 新規の初回補完セッションを開始します（基準コミット: ${boot_base_sha}）。"
    write_state_file "${BOOT_BASE_FILE}" "${boot_base_sha}"
  else
    echo "[bootstrap] 前回の分割補完セッションを再開します（基準コミット: ${boot_base_sha}）。"
  fi

  if [[ -n "${last_path}" ]]; then
    echo "[bootstrap] 前回完了カーソル: ${last_path}"
  else
    echo "[bootstrap] カーソル未設定のため先頭から開始します。"
  fi

  local last_path_file="${TMP_DIR}/boot_last_path.txt"
  printf '%s' "${last_path}" >"${last_path_file}"

  local batch_file="${TMP_DIR}/boot_batch.txt"
  local chunks_done=0

  while true; do
    local now_epoch elapsed remaining_sec
    now_epoch="$(date +%s)"
    elapsed=$((now_epoch - start_epoch))
    remaining_sec=$((BOOTSTRAP_MAX_SECONDS - elapsed))

    if [[ "${chunks_done}" -gt 0 && "${elapsed}" -ge "${BOOTSTRAP_SOFT_STOP_SECONDS}" ]]; then
      echo "=========================================="
      echo "[bootstrap] 安全稼働時間（${BOOTSTRAP_SOFT_STOP_SECONDS}秒）に到達したため、今回の分割補完を正常終了します。"
      echo "[bootstrap] 次回もう一度 mode: bootstrap（dry_run: false）を実行すると続きから自動再開します。"
      echo "=========================================="
      return 0
    fi

    if [[ "${remaining_sec}" -lt 60 ]]; then
      remaining_sec=60
    fi

    local summary_json
    summary_json="$(
      python3 "${PLANNER}" bootstrap \
        --repo-root "${SOURCE_DIR}" \
        --exclude-file "${EXCLUDE_FILE}" \
        --last-path-file "${last_path_file}" \
        --chunk-size "${BOOTSTRAP_CHUNK_SIZE}" \
        --batch-out "${batch_file}"
    )"

    local total_count already_done chunk_count after_done remaining_after next_last_path is_complete
    total_count="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["total_count"])' "${summary_json}")"
    already_done="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["already_done"])' "${summary_json}")"
    chunk_count="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["chunk_count"])' "${summary_json}")"
    after_done="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["after_done"])' "${summary_json}")"
    remaining_after="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["remaining_after_chunk"])' "${summary_json}")"
    next_last_path="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["next_last_path"])' "${summary_json}")"
    is_complete="$(python3 -c 'import json,sys; print("true" if json.loads(sys.argv[1])["is_complete_after_chunk"] else "false")' "${summary_json}")"

    echo "[bootstrap] チャンク実行: ${already_done} -> ${after_done} / ${total_count} 件（今回 ${chunk_count} 件 / 残り ${remaining_after} 件 / 残り予算 ${remaining_sec}s）"

    if [[ "${chunk_count}" -eq 0 ]]; then
      echo "[bootstrap] 残りファイルは 0 件です。完了処理へ進みます。"
      break
    fi

    local boot_args=(
      copy
      "${SOURCE_DIR}"
      "${RCLONE_REMOTE}:${TARGET_DIR}"
      --files-from-raw "${batch_file}"
      --max-duration "${remaining_sec}s"
      --cutoff-mode soft
      "${COMMON_RCLONE_FLAGS[@]}"
    )
    if [[ "${DRY_RUN}" == "true" ]]; then
      boot_args+=(--dry-run)
    fi

    local rc=0
    set +e
    rclone "${boot_args[@]}"
    rc=$?
    set -e

    if [[ "${DRY_RUN}" == "true" ]]; then
      echo "[bootstrap] ドライランのため最初の1チャンク（${chunk_count}件）のみ検証して終了します（転送・状態更新なし）。"
      return 0
    fi

    # exit code 8 / 10 は rclone の --max-duration / --max-transfer による安全打ち切り
    if [[ ${rc} -eq 8 || ${rc} -eq 10 ]]; then
      echo "=========================================="
      echo "[bootstrap] --max-duration（最大15分枠）に到達したため安全に中断しました（exit=${rc}）。"
      echo "[bootstrap] 未完了チャンクのカーソルは進めていないため、次回 mode: bootstrap 実行時に欠落なく自動再開します。"
      echo "=========================================="
      return 0
    fi

    if [[ ${rc} -ne 0 ]]; then
      echo "ERROR: bootstrap チャンク転送でエラーが発生しました (exit=${rc})。" >&2
      exit "${rc}"
    fi

    # チャンク成功 → 進捗カーソルを Drive へ即保存
    printf '%s' "${next_last_path}" >"${last_path_file}"
    write_state_file "${BOOT_CURSOR_FILE}" "${next_last_path}"
    chunks_done=$((chunks_done + 1))

    if [[ "${is_complete}" == "true" ]]; then
      echo "[bootstrap] 全 ${total_count} 件の補完転送が完了しました！"
      break
    fi
  done

  # 100% 完了時：last_synced_commit.txt に基準コミットを記録し、bootstrap 仮ファイルを片付ける
  # ※ 基準コミット（boot_base_sha）を記録することで、分割補完中に追加・変更・削除された最新コミットも
  #    次回の mode: diff で漏れなく自動追従される。
  write_state_file "${LAST_COMMIT_FILE}" "${boot_base_sha}"
  if [[ "${DRY_RUN}" == "false" ]]; then
    trash_remote_file "${STATE_REMOTE_DIR}/${BOOT_CURSOR_FILE}" || true
    trash_remote_file "${STATE_REMOTE_DIR}/${BOOT_BASE_FILE}" || true
    echo "=========================================="
    echo "[bootstrap] 初回補完 100% 完了！"
    echo "[bootstrap] ${LAST_COMMIT_FILE} に基準コミット (${boot_base_sha}) を記録しました。"
    echo "[bootstrap] 次回以降の mode: auto（定期実行）では自動的に mode: diff（Git差分同期）へ切り替わります。"
    echo "=========================================="
  fi
}

# ==============================================================================
# モード解決（auto -> diff / bootstrap 自動判定）と実行
# ==============================================================================
if [[ "${SYNC_MODE}" == "auto" ]]; then
  echo "[auto] ${STATE_REMOTE_DIR}/${LAST_COMMIT_FILE} の存在を確認しています..."
  AUTO_BASE_SHA="$(read_state_file "${LAST_COMMIT_FILE}")"
  if [[ -n "${AUTO_BASE_SHA}" ]]; then
    echo "[auto] ${LAST_COMMIT_FILE} を検出しました（${AUTO_BASE_SHA}） -> mode: diff（Git差分同期）で実行します。"
    run_diff_mode "${AUTO_BASE_SHA}"
  else
    echo "[auto] ${LAST_COMMIT_FILE} が未存在です -> mode: bootstrap（初回分割補完・最大15分枠）で実行します。"
    run_bootstrap_mode
  fi
elif [[ "${SYNC_MODE}" == "diff" ]]; then
  run_diff_mode
else
  run_bootstrap_mode
fi
