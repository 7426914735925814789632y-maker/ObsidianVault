#!/usr/bin/env python3
"""
ObsidianVault -> Google Drive 案B（Git差分同期 & 分割初回補完）プランナー

標準ライブラリのみで動作し、日本語・絵文字・空白・引用符・記号を含むパスを
Git の `-z`（NUL区切り）出力から安全に処理する。

サブコマンド:
  1. diff      : BASE_SHA..HEAD の差分を抽出し、copy_list / delete_list を生成
  2. bootstrap : git ls-files の全追跡対象を辞書順でチャンク分割して次バッチを生成
  3. check-exclude : 除外ルール（.git/**, /_sync_state/**）が保護されているか検査
"""

from __future__ import annotations

import argparse
import json
import os
import posixpath
import subprocess
import sys
from pathlib import Path
from typing import Iterable, List, Set, Tuple


def normalize_rel_path(raw_path: str) -> str:
    """リポジトリ相対の POSIX パスへ正規化する（先頭 ./ や / は除去）。"""
    p = raw_path.replace("\\", "/")
    while p.startswith("./"):
        p = p[2:]
    p = p.lstrip("/")
    return p


def is_protected_or_excluded(rel_path: str, extra_excludes: Iterable[str] = ()) -> bool:
    """
    同期・削除対象から絶対に除外すべきパスを判定する。
    - .git / .git/**（どの階層でも除外）
    - _sync_state / _sync_state/**（ルート直下のDrive側管理領域を厳重保護）
    """
    p = normalize_rel_path(rel_path)
    if not p:
        return True

    parts = p.split("/")
    # .git はどの階層でも除外
    if ".git" in parts:
        return True
    # _sync_state はルート直下を絶対保護（万一同名ファイル/フォルダがコミットされても触らない）
    if parts[0] == "_sync_state":
        return True

    # exclude.txt に追加ルールがある場合にも対応（基本の ** / 先頭 / パターン）
    for rule in extra_excludes:
        if _match_simple_rule(p, rule):
            return True

    return False


def _match_simple_rule(rel_path: str, rule: str) -> bool:
    """rclone の簡易 exclude ルール（.git/**, /_sync_state/** 等）を照合する。"""
    r = rule.strip()
    if not r or r.startswith("#"):
        return False

    anchored = r.startswith("/")
    if anchored:
        r = r[1:]

    if r.endswith("/**"):
        prefix = r[:-3].rstrip("/")
        if not prefix:
            return False
        if anchored:
            return rel_path == prefix or rel_path.startswith(prefix + "/")
        parts = rel_path.split("/")
        prefix_parts = prefix.split("/")
        for i in range(len(parts) - len(prefix_parts) + 1):
            if parts[i : i + len(prefix_parts)] == prefix_parts:
                return True
        return False

    if anchored:
        return rel_path == r
    return posixpath.basename(rel_path) == r or rel_path == r


def load_exclude_rules(exclude_file: str | None) -> List[str]:
    if not exclude_file:
        return []
    path = Path(exclude_file)
    if not path.is_file():
        return []
    rules: List[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if s and not s.startswith("#"):
            rules.append(s)
    return rules


def run_git(repo_root: str, args: List[str]) -> bytes:
    proc = subprocess.run(
        ["git", "-C", repo_root, "-c", "core.quotePath=false", *args],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"git {' '.join(args)} failed (code {proc.returncode}): {err}")
    return proc.stdout


def parse_git_diff_z(raw: bytes) -> Tuple[List[str], List[str]]:
    """
    `git diff --name-status -z -M BASE HEAD` の生バイト列を解析し、
    (copy_candidates, delete_candidates) を返す。
    """
    tokens = [t.decode("utf-8", errors="surrogateescape") for t in raw.split(b"\0")]
    if tokens and tokens[-1] == "":
        tokens.pop()

    copies: List[str] = []
    deletes: List[str] = []
    i = 0
    n = len(tokens)
    while i < n:
        status = tokens[i]
        i += 1
        if not status:
            continue
        code = status[0]
        if code in ("R", "C"):
            if i + 1 >= n:
                raise ValueError(f"Incomplete rename/copy entry for status: {status}")
            old_path = normalize_rel_path(tokens[i])
            new_path = normalize_rel_path(tokens[i + 1])
            i += 2
            if code == "R":
                deletes.append(old_path)
                copies.append(new_path)
            else:  # C (copy)
                copies.append(new_path)
        elif code in ("A", "M", "T"):
            if i >= n:
                raise ValueError(f"Incomplete entry for status: {status}")
            path = normalize_rel_path(tokens[i])
            i += 1
            copies.append(path)
        elif code == "D":
            if i >= n:
                raise ValueError(f"Incomplete delete entry for status: {status}")
            path = normalize_rel_path(tokens[i])
            i += 1
            deletes.append(path)
        else:
            # 想定外ステータス（例: U 等）は安全のためエラー停止
            raise ValueError(f"Unsupported git diff status: {status}")

    return copies, deletes


def write_raw_list(out_path: str, paths: Iterable[str]) -> None:
    lines: List[str] = []
    for p in paths:
        if "\n" in p or "\r" in p:
            raise ValueError(f"改行文字を含むパスは処理できません: {p!r}")
        lines.append(p)
    content = "\n".join(lines) + ("\n" if lines else "")
    Path(out_path).write_text(content, encoding="utf-8")


def cmd_diff(args: argparse.Namespace) -> int:
    rules = load_exclude_rules(args.exclude_file)
    repo_root = os.path.abspath(args.repo_root)

    # コミット実在確認
    run_git(repo_root, ["cat-file", "-e", f"{args.base}^{{commit}}"])
    run_git(repo_root, ["cat-file", "-e", f"{args.head}^{{commit}}"])

    raw = run_git(repo_root, ["diff", "--name-status", "-z", "-M", args.base, args.head])
    raw_copies, raw_deletes = parse_git_diff_z(raw)

    copy_set: Set[str] = set()
    delete_set: Set[str] = set()
    skipped_excluded = 0

    for p in raw_copies:
        if is_protected_or_excluded(p, rules):
            skipped_excluded += 1
            continue
        full = os.path.join(repo_root, p)
        if os.path.isfile(full):
            copy_set.add(p)

    for p in raw_deletes:
        if is_protected_or_excluded(p, rules):
            skipped_excluded += 1
            continue
        delete_set.add(p)

    # HEAD に存在する（copy 対象の）パスは決して削除しない
    delete_set -= copy_set

    copies_sorted = sorted(copy_set)
    deletes_sorted = sorted(delete_set)

    write_raw_list(args.copy_out, copies_sorted)
    write_raw_list(args.delete_out, deletes_sorted)

    summary = {
        "mode": "diff",
        "base": args.base,
        "head": args.head,
        "copy_count": len(copies_sorted),
        "delete_count": len(deletes_sorted),
        "skipped_excluded": skipped_excluded,
    }
    print(json.dumps(summary, ensure_ascii=False))
    return 0


def cmd_bootstrap(args: argparse.Namespace) -> int:
    rules = load_exclude_rules(args.exclude_file)
    repo_root = os.path.abspath(args.repo_root)

    raw = run_git(repo_root, ["ls-files", "-z"])
    all_paths: List[str] = []
    skipped_excluded = 0

    for token in raw.split(b"\0"):
        if not token:
            continue
        p = normalize_rel_path(token.decode("utf-8", errors="surrogateescape"))
        if is_protected_or_excluded(p, rules):
            skipped_excluded += 1
            continue
        full = os.path.join(repo_root, p)
        if os.path.isfile(full):
            all_paths.append(p)

    # 決定論的な UTF-8 辞書順ソート（重複排除）
    all_paths = sorted(set(all_paths))
    total_count = len(all_paths)

    last_path = ""
    if args.last_path_file and os.path.isfile(args.last_path_file):
        last_path = Path(args.last_path_file).read_text(encoding="utf-8").strip()
    elif args.last_path:
        last_path = normalize_rel_path(args.last_path)

    if last_path:
        remaining = [p for p in all_paths if p > last_path]
    else:
        remaining = all_paths

    already_done = total_count - len(remaining)
    chunk_size = max(1, int(args.chunk_size))
    chunk = remaining[:chunk_size]
    next_last_path = chunk[-1] if chunk else last_path
    after_done = already_done + len(chunk)
    is_complete_after_chunk = len(remaining) <= len(chunk)

    write_raw_list(args.batch_out, chunk)

    summary = {
        "mode": "bootstrap",
        "total_count": total_count,
        "already_done": already_done,
        "chunk_count": len(chunk),
        "after_done": after_done,
        "remaining_after_chunk": max(0, total_count - after_done),
        "next_last_path": next_last_path,
        "is_complete_after_chunk": is_complete_after_chunk,
        "skipped_excluded": skipped_excluded,
    }
    print(json.dumps(summary, ensure_ascii=False))
    return 0


def cmd_check_exclude(args: argparse.Namespace) -> int:
    rules = load_exclude_rules(args.exclude_file)
    must_exclude = [
        ".git/config",
        ".git/HEAD",
        "sub/.git/config",
        "_sync_state/last_synced_commit.txt",
        "_sync_state/bootstrap_last_path.txt",
    ]
    leaks = [p for p in must_exclude if not is_protected_or_excluded(p, rules)]
    if leaks:
        print(f"ERROR: 保護対象パスが除外されていません: {leaks}", file=sys.stderr)
        return 1
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="ObsidianVault GDrive 案B 差分プランナー")
    sub = parser.add_subparsers(dest="command", required=True)

    p_diff = sub.add_parser("diff", help="Git コミット間の差分リストを生成")
    p_diff.add_argument("--repo-root", required=True)
    p_diff.add_argument("--base", required=True)
    p_diff.add_argument("--head", default="HEAD")
    p_diff.add_argument("--exclude-file", default="")
    p_diff.add_argument("--copy-out", required=True)
    p_diff.add_argument("--delete-out", required=True)
    p_diff.set_defaults(func=cmd_diff)

    p_boot = sub.add_parser("bootstrap", help="分割初回補完の次チャンクを生成")
    p_boot.add_argument("--repo-root", required=True)
    p_boot.add_argument("--exclude-file", default="")
    p_boot.add_argument("--last-path", default="")
    p_boot.add_argument("--last-path-file", default="")
    p_boot.add_argument("--chunk-size", type=int, default=100)
    p_boot.add_argument("--batch-out", required=True)
    p_boot.set_defaults(func=cmd_bootstrap)

    p_chk = sub.add_parser("check-exclude", help="除外・保護ルールの検証")
    p_chk.add_argument("--exclude-file", default="")
    p_chk.set_defaults(func=cmd_check_exclude)

    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
