#!/usr/bin/env python3
"""
ObsidianVault AI用結合Markdown（システム②：ai_vault_sync）生成スクリプト

標準ライブラリのみで動作し、以下のルールで一時ディレクトリへ結合Markdownを生成する:
  - 抽出対象: `.md` と `.canvas` のみ（画像・PDF・`.base`・`.git/`・`.obsidian/`・`apps/`・`.github/`・ルート直下ファイルは除外）
  - 結合単位:
      1. `Mainストレージ/山口晃央/FOS［山口晃央］/<サブフォルダ>/` -> `FOS_<サブフォルダ名>.md`
         （半角ブラケット `FOS[山口晃央]` にも対応）
      2. その他 `Mainストレージ/山口晃央/<最上位フォルダ>/`（FOS を除く） -> `<最上位フォルダ名>.md`
      3. `FULL_VAULT_ALL.md` は絶対に生成しない
  - 出力フォーマット:
      各結合MDの先頭にディレクトリツリー、その後に `<file path="...">...</file>` 形式で本文を格納
  - 安全設計:
      リポジトリ配下（Git管理領域）への出力を拒否し、必ず一時ディレクトリ（`/tmp/...` 等）へ出力する。
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

ALLOWED_EXTENSIONS = {".md", ".canvas"}
EXCLUDED_DIR_NAMES = {".git", ".obsidian", ".github", ".trash", "apps"}
FORBIDDEN_BUNDLE_NAMES = {"FULL_VAULT_ALL.md"}

# フォルダ名に混入した不可視制御文字（双方向制御・BOM・C0/C1制御文字）のみ除去
# 絵文字結合子（ZWJ: U+200D）や異体字セレクタ（U+FE0F）は保持する
_STRIP_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]")


@dataclass(frozen=True)
class BundleTarget:
    bundle_filename: str
    source_dir: Path
    source_rel_posix: str


@dataclass(frozen=True)
class BundleResult:
    filename: str
    source_dir: str
    file_count: int
    md_count: int
    canvas_count: int
    bytes: int


def is_fos_dir_name(name: str) -> bool:
    """`FOS［山口晃央］`（全角）と `FOS[山口晃央]`（半角）の両方を正規化判定する。"""
    normalized = name.replace("［", "[").replace("］", "]")
    return normalized == "FOS[山口晃央]"


def sanitize_filename_component(name: str) -> str:
    """出力ファイル名として安全な文字列へ整形する（可視文字・絵文字は保持）。"""
    cleaned = _STRIP_CONTROL_RE.sub("", name)
    cleaned = cleaned.replace("/", "_").replace("\\", "_").strip()
    if not cleaned:
        raise ValueError(f"出力ファイル名が空になりました: {name!r}")
    return cleaned


def decode_text_safely(raw: bytes) -> str:
    """UTF-8(BOM対応) -> CP932 -> UTF-8(置換) の順で安全にデコードし改行をLFへ統一する。"""
    for encoding in ("utf-8-sig", "cp932"):
        try:
            text = raw.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    else:
        text = raw.decode("utf-8", errors="replace")
    return text.replace("\r\n", "\n").replace("\r", "\n")


def escape_xml_attr(value: str) -> str:
    """`<file path="...">` の属性値に含まれる最小限の危険文字をエスケープする。"""
    return value.replace("&", "&amp;").replace('"', "&quot;")


def ensure_output_outside_repo(repo_root: Path, output_dir: Path) -> None:
    """Git リポジトリ配下への書き出しを禁止する安全ガード。"""
    repo_resolved = repo_root.resolve()
    out_resolved = output_dir.resolve()
    if out_resolved == repo_resolved or repo_resolved in out_resolved.parents:
        raise ValueError(
            f"安全ガード: 出力先 '{out_resolved}' が Git リポジトリ配下 '{repo_resolved}' にあります。"
            " /tmp 配下などの一時ディレクトリを指定してください。"
        )


def discover_bundle_targets(repo_root: Path, vault_rel: str = "Mainストレージ/山口晃央") -> List[BundleTarget]:
    """結合単位となるフォルダ一覧を決定論的な順序で収集する。"""
    vault_root = repo_root / Path(vault_rel)
    if not vault_root.is_dir():
        raise FileNotFoundError(f"対象ルートフォルダが見つかりません: {vault_root}")

    targets: List[BundleTarget] = []
    seen_filenames: Dict[str, str] = {}

    def register(filename: str, dir_path: Path) -> None:
        if filename in FORBIDDEN_BUNDLE_NAMES:
            raise ValueError(f"禁止ファイル名が生成されようとしました: {filename}")
        rel_posix = dir_path.relative_to(repo_root).as_posix()
        if filename in seen_filenames:
            raise ValueError(
                f"出力ファイル名が衝突しました: '{filename}' "
                f"({seen_filenames[filename]} vs {rel_posix})"
            )
        seen_filenames[filename] = rel_posix
        targets.append(
            BundleTarget(
                bundle_filename=filename,
                source_dir=dir_path,
                source_rel_posix=rel_posix,
            )
        )

    entries = sorted(vault_root.iterdir(), key=lambda p: p.name)
    for entry in entries:
        if not entry.is_dir() or entry.is_symlink():
            continue
        if entry.name in EXCLUDED_DIR_NAMES or entry.name.startswith("."):
            continue

        if is_fos_dir_name(entry.name):
            sub_entries = sorted(entry.iterdir(), key=lambda p: p.name)
            for sub in sub_entries:
                if not sub.is_dir() or sub.is_symlink():
                    continue
                if sub.name in EXCLUDED_DIR_NAMES or sub.name.startswith("."):
                    continue
                safe_sub = sanitize_filename_component(sub.name)
                register(f"FOS_{safe_sub}.md", sub)
        else:
            safe_top = sanitize_filename_component(entry.name)
            register(f"{safe_top}.md", entry)

    targets.sort(key=lambda t: t.bundle_filename)
    return targets


def collect_target_files(source_dir: Path) -> List[Path]:
    """対象ディレクトリ配下の `.md` と `.canvas` のみを再帰収集する（除外フォルダをスキップ）。"""
    matched: List[Path] = []
    for dirpath, dirnames, filenames in os.walk(source_dir, followlinks=False):
        dirnames[:] = sorted(
            d for d in dirnames if d not in EXCLUDED_DIR_NAMES and not d.startswith(".")
        )
        for fname in sorted(filenames):
            if fname.startswith("."):
                continue
            ext = os.path.splitext(fname)[1].lower()
            if ext not in ALLOWED_EXTENSIONS:
                continue
            full_path = Path(dirpath) / fname
            if full_path.is_file() and not full_path.is_symlink():
                matched.append(full_path)

    matched.sort(key=lambda p: p.relative_to(source_dir).as_posix())
    return matched


def render_directory_tree(root_label: str, rel_paths: Sequence[Tuple[str, ...]]) -> str:
    """抽出対象ファイルの相対パス群から ASCII/Unicode ディレクトリツリー文字列を生成する。"""
    tree: Dict[str, Optional[dict]] = {}
    for parts in rel_paths:
        node = tree
        for part in parts[:-1]:
            child = node.get(part)
            if child is None:
                child = {}
                node[part] = child
            node = child
        node[parts[-1]] = None

    lines: List[str] = [f"{root_label}/"]

    def walk(node: Dict[str, Optional[dict]], prefix: str) -> None:
        # ディレクトリ先・ファイル後で決定論的にソート
        items = sorted(node.items(), key=lambda kv: (kv[1] is None, kv[0]))
        total = len(items)
        for idx, (name, child) in enumerate(items):
            is_last = idx == total - 1
            connector = "└── " if is_last else "├── "
            if child is not None:
                lines.append(f"{prefix}{connector}{name}/")
                next_prefix = prefix + ("    " if is_last else "│   ")
                walk(child, next_prefix)
            else:
                lines.append(f"{prefix}{connector}{name}")

    walk(tree, "")
    return "\n".join(lines)


def build_bundle_markdown(
    repo_root: Path,
    target: BundleTarget,
    files: Sequence[Path],
) -> Tuple[str, int, int]:
    """1結合ファイル分の Markdown 全文を生成する（決定論的出力・タイムスタンプ非依存）。"""
    md_count = 0
    canvas_count = 0
    rel_tuples: List[Tuple[str, ...]] = []

    for fpath in files:
        ext = fpath.suffix.lower()
        if ext == ".md":
            md_count += 1
        elif ext == ".canvas":
            canvas_count += 1
        rel_tuples.append(fpath.relative_to(target.source_dir).parts)

    bundle_stem = Path(target.bundle_filename).stem
    tree_root_label = sanitize_filename_component(target.source_dir.name)
    tree_text = render_directory_tree(tree_root_label, rel_tuples)

    parts: List[str] = [
        f"# {bundle_stem}\n\n",
        f"- Source: `{target.source_rel_posix}/`\n",
        f"- Files: {len(files)} (`.md`: {md_count}, `.canvas`: {canvas_count})\n\n",
        "## Directory Tree\n\n",
        "```text\n",
        tree_text,
        "\n```\n\n",
        "## Files\n",
    ]

    for fpath in files:
        repo_rel = fpath.relative_to(repo_root).as_posix()
        attr_path = escape_xml_attr(repo_rel)
        content = decode_text_safely(fpath.read_bytes())
        parts.append(f'\n<file path="{attr_path}">\n')
        if content:
            parts.append(content)
            if not content.endswith("\n"):
                parts.append("\n")
        parts.append("</file>\n")

    return "".join(parts), md_count, canvas_count


def generate_bundles(
    repo_root: Path,
    output_dir: Path,
    vault_rel: str = "Mainストレージ/山口晃央",
) -> Dict[str, object]:
    """全結合単位の Markdown を一時出力ディレクトリへ生成し、サマリー辞書を返す。"""
    repo_root = repo_root.resolve()
    output_dir = output_dir.resolve()
    ensure_output_outside_repo(repo_root, output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    targets = discover_bundle_targets(repo_root, vault_rel=vault_rel)
    results: List[BundleResult] = []
    skipped_empty: List[str] = []

    total_md = 0
    total_canvas = 0
    total_bytes = 0

    for target in targets:
        files = collect_target_files(target.source_dir)
        if not files:
            skipped_empty.append(target.source_rel_posix)
            continue

        markdown, md_count, canvas_count = build_bundle_markdown(repo_root, target, files)
        out_path = output_dir / target.bundle_filename
        encoded = markdown.encode("utf-8")
        out_path.write_bytes(encoded)

        total_md += md_count
        total_canvas += canvas_count
        total_bytes += len(encoded)
        results.append(
            BundleResult(
                filename=target.bundle_filename,
                source_dir=target.source_rel_posix,
                file_count=len(files),
                md_count=md_count,
                canvas_count=canvas_count,
                bytes=len(encoded),
            )
        )

    # 最終安全確認：FULL_VAULT_ALL.md が存在しないことを保証
    for forbidden in FORBIDDEN_BUNDLE_NAMES:
        if (output_dir / forbidden).exists():
            raise RuntimeError(f"禁止ファイルが検出されました: {forbidden}")

    return {
        "bundle_count": len(results),
        "total_files": total_md + total_canvas,
        "total_md": total_md,
        "total_canvas": total_canvas,
        "total_bytes": total_bytes,
        "skipped_empty_folders": skipped_empty,
        "bundles": [
            {
                "filename": r.filename,
                "source_dir": r.source_dir,
                "file_count": r.file_count,
                "md_count": r.md_count,
                "canvas_count": r.canvas_count,
                "bytes": r.bytes,
            }
            for r in results
        ],
    }


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="ObsidianVault AI用結合Markdown（システム②）生成スクリプト"
    )
    parser.add_argument("--repo-root", required=True, help="ObsidianVault リポジトリルートパス")
    parser.add_argument("--output-dir", required=True, help="結合MDの一時出力ディレクトリ（リポジトリ外）")
    parser.add_argument(
        "--vault-rel",
        default="Mainストレージ/山口晃央",
        help="結合対象ルート（リポジトリ相対パス、既定: Mainストレージ/山口晃央）",
    )
    args = parser.parse_args(argv)

    summary = generate_bundles(
        repo_root=Path(args.repo_root),
        output_dir=Path(args.output_dir),
        vault_rel=args.vault_rel,
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
