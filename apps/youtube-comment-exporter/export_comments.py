#!/usr/bin/env python3
"""YouTube動画のコメント欄を親子階層ごとMarkdown形式で保存するスクリプト。

APIキー不要（youtube-comment-downloader使用）で動作します。
コマンドライン引数または対話入力でYouTubeのURL・動画IDを指定できます。
"""

from __future__ import annotations

import argparse
import html
import re
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import requests
from youtube_comment_downloader import (
    SORT_BY_POPULAR,
    SORT_BY_RECENT,
    YoutubeCommentDownloader,
)

VIDEO_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{11}$")
DEFAULT_OUTPUT_DIR = Path(__file__).resolve().parent / "output"
REQUEST_TIMEOUT_SECONDS = 10
MAX_TITLE_LENGTH = 80


def extract_video_id(raw_input: str) -> str:
    """YouTubeのURLまたは動画IDから11文字の動画IDを抽出する。"""
    value = raw_input.strip()
    if not value:
        raise ValueError("YouTubeのURLまたは動画IDが入力されていません。")

    if VIDEO_ID_PATTERN.match(value):
        return value

    # スキーム省略（例: youtube.com/watch?v=...）にも対応
    candidate = value if "://" in value else f"https://{value}"
    parsed = urlparse(candidate)
    host = parsed.netloc.lower()

    if host.startswith("www."):
        host = host[4:]
    if host.startswith("m."):
        host = host[2:]

    video_id: str | None = None

    if host == "youtu.be":
        path_parts = [p for p in parsed.path.split("/") if p]
        if path_parts:
            video_id = path_parts[0]
    elif host in {"youtube.com", "youtube-nocookie.com", "music.youtube.com"}:
        if parsed.path == "/watch":
            video_id = parse_qs(parsed.query).get("v", [None])[0]
        else:
            path_parts = [p for p in parsed.path.split("/") if p]
            if len(path_parts) >= 2 and path_parts[0] in {"shorts", "embed", "live", "v"}:
                video_id = path_parts[1]

    if video_id and VIDEO_ID_PATTERN.match(video_id):
        return video_id

    raise ValueError(
        f"有効なYouTube URLまたは動画IDを認識できませんでした: {raw_input}"
    )


def fetch_video_metadata(video_id: str) -> dict[str, str]:
    """APIキー不要で動画タイトル・チャンネル名を取得する。"""
    watch_url = f"https://www.youtube.com/watch?v={video_id}"
    metadata = {
        "video_id": video_id,
        "url": watch_url,
        "title": "",
        "author": "",
    }

    # 1. YouTube oEmbed API（軽量・APIキー不要）
    try:
        oembed_url = "https://www.youtube.com/oembed"
        resp = requests.get(
            oembed_url,
            params={"url": watch_url, "format": "json"},
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
        if resp.ok:
            data = resp.json()
            metadata["title"] = str(data.get("title", "")).strip()
            metadata["author"] = str(data.get("author_name", "")).strip()
            if metadata["title"]:
                return metadata
    except requests.RequestException:
        pass

    # 2. フォールバック: 動画ページの<title>タグから取得
    try:
        resp = requests.get(
            watch_url,
            headers={"Accept-Language": "ja,en;q=0.8"},
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
        if resp.ok:
            match = re.search(r"<title>(.*?)</title>", resp.text, re.DOTALL | re.IGNORECASE)
            if match:
                page_title = html.unescape(match.group(1)).strip()
                page_title = re.sub(r"\s*-\s*YouTube\s*$", "", page_title).strip()
                if page_title and page_title != "YouTube":
                    metadata["title"] = page_title
    except requests.RequestException:
        pass

    return metadata


def sanitize_filename(name: str, fallback: str) -> str:
    """OSやObsidianで安全に扱えるファイル名へ整形する。"""
    # ファイルシステム禁止文字・制御文字を置換
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", name)
    # 連続する空白・アンダースコアを整理
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ._")
    if len(cleaned) > MAX_TITLE_LENGTH:
        cleaned = cleaned[:MAX_TITLE_LENGTH].rstrip(" ._")
    return cleaned or fallback


def fetch_comments_tree(
    video_id: str,
    sort_by: int = SORT_BY_POPULAR,
    language: str = "ja",
    limit: int | None = None,
) -> tuple[list[dict[str, Any]], dict[str, list[dict[str, Any]]], list[dict[str, Any]]]:
    """コメントを取得し、親コメントと返信の階層構造に整理する。

    Returns:
        (親コメント一覧, {親cid: [返信コメント一覧]}, 親不明の返信一覧)
    """
    downloader = YoutubeCommentDownloader()
    generator = downloader.get_comments(
        video_id,
        sort_by=sort_by,
        language=language,
    )

    parent_order: list[str] = []
    parents_by_id: dict[str, dict[str, Any]] = {}
    replies_by_parent: dict[str, list[dict[str, Any]]] = defaultdict(list)
    seen_cids: set[str] = set()

    total_fetched = 0
    for comment in generator:
        cid = str(comment.get("cid", "")).strip()
        if cid and cid in seen_cids:
            continue
        if cid:
            seen_cids.add(cid)

        total_fetched += 1
        if total_fetched % 100 == 0:
            print(f"  取得中... {total_fetched}件", flush=True)

        is_reply = bool(comment.get("reply")) or ("." in cid)
        if is_reply and "." in cid:
            parent_cid = cid.split(".", 1)[0]
            replies_by_parent[parent_cid].append(comment)
        else:
            if cid not in parents_by_id:
                parent_order.append(cid)
            parents_by_id[cid] = comment

        if limit is not None and total_fetched >= limit:
            print(f"  上限（{limit}件）に達したため取得を終了します。", flush=True)
            break

    parents: list[dict[str, Any]] = [parents_by_id[cid] for cid in parent_order]

    # 親が見つからない返信（limit指定時や削除済み親など）を退避
    orphan_replies: list[dict[str, Any]] = []
    for parent_cid, reply_list in list(replies_by_parent.items()):
        if parent_cid not in parents_by_id:
            orphan_replies.extend(reply_list)
            del replies_by_parent[parent_cid]

    return parents, dict(replies_by_parent), orphan_replies


def escape_inline_markdown(text: str) -> str:
    """投稿者名など1行要素内のMarkdown強調崩れを防ぐ。"""
    cleaned = text.replace("\r", "").replace("\n", " ").strip()
    return cleaned.replace("\\", "\\\\").replace("*", "\\*").replace("_", "\\_")


def format_comment_body(text: str, indent: str) -> list[str]:
    """コメント本文をMarkdownリスト配下のインデント付き複数行へ整形する。"""
    normalized = text.replace("\r\n", "\n").replace("\r", "\n").strip("\n")
    if not normalized.strip():
        return [f"{indent}（本文なし）"]

    lines = normalized.split("\n")
    formatted: list[str] = []
    for idx, line in enumerate(lines):
        stripped = line.rstrip()
        if not stripped:
            formatted.append("")
            continue
        # 行頭のMarkdown見出し誤爆を防止
        if re.match(r"^#{1,6}\s", stripped):
            stripped = "\\" + stripped
        # 次の行も本文が続く場合はMarkdown上で改行が維持されるよう末尾に2スペースを付与
        suffix = "  " if idx < len(lines) - 1 and lines[idx + 1].strip() else ""
        formatted.append(f"{indent}{stripped}{suffix}")
    return formatted


def format_single_comment(comment: dict[str, Any], is_reply: bool = False) -> list[str]:
    """1件のコメントをMarkdownのリスト項目として整形する。"""
    author = escape_inline_markdown(str(comment.get("author", "不明なユーザー")) or "不明なユーザー")
    votes = str(comment.get("votes", "0")).strip() or "0"
    published_time = str(comment.get("time", "日時不明")).strip() or "日時不明"
    heart_badge = " ❤️" if comment.get("heart") else ""
    paid_badge = f" 💰 {comment['paid']}" if comment.get("paid") else ""

    bullet_indent = "  " if is_reply else ""
    body_indent = "    " if is_reply else "  "

    header = f"{bullet_indent}- **{author}** (👍 {votes} / {published_time}){heart_badge}{paid_badge}"
    body_lines = format_comment_body(str(comment.get("text", "")), body_indent)
    return [header, *body_lines]


def build_markdown(
    metadata: dict[str, str],
    parents: list[dict[str, Any]],
    replies_by_parent: dict[str, list[dict[str, Any]]],
    orphan_replies: list[dict[str, Any]],
    sort_label: str,
    fetched_at: datetime,
) -> str:
    """動画情報とコメント階層からMarkdown全文を生成する。"""
    title = metadata["title"] or metadata["video_id"]
    total_parents = len(parents)
    total_replies = sum(len(v) for v in replies_by_parent.values()) + len(orphan_replies)
    total_comments = total_parents + total_replies

    lines: list[str] = [
        f"# {title}",
        "",
        f"- **動画URL**: {metadata['url']}",
        f"- **動画ID**: `{metadata['video_id']}`",
    ]
    if metadata["author"]:
        lines.append(f"- **チャンネル**: {metadata['author']}")
    lines.extend(
        [
            f"- **取得日時**: {fetched_at.strftime('%Y-%m-%d %H:%M:%S')}",
            f"- **並び順**: {sort_label}",
            f"- **コメント数**: 合計 {total_comments} 件（親コメント {total_parents} 件 / 返信 {total_replies} 件）",
            "",
            "---",
            "",
            "## コメント一覧",
            "",
        ]
    )

    if total_comments == 0:
        lines.append("（コメントはありませんでした。コメント欄が無効化されている可能性もあります。）")
        lines.append("")
        return "\n".join(lines)

    for parent in parents:
        cid = str(parent.get("cid", "")).strip()
        lines.extend(format_single_comment(parent, is_reply=False))
        for reply in replies_by_parent.get(cid, []):
            lines.extend(format_single_comment(reply, is_reply=True))

    if orphan_replies:
        lines.append("- **（親コメント未取得の返信）**")
        for reply in orphan_replies:
            lines.extend(format_single_comment(reply, is_reply=True))

    lines.append("")
    return "\n".join(lines)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """コマンドライン引数を解析する。"""
    parser = argparse.ArgumentParser(
        description="YouTube動画のコメント欄を階層構造付きMarkdownファイルとして保存します。"
    )
    parser.add_argument(
        "url",
        nargs="?",
        help="YouTube動画のURLまたは動画ID（省略時は対話形式で入力）",
    )
    parser.add_argument(
        "-o",
        "--output-dir",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help=f"出力先フォルダ（デフォルト: {DEFAULT_OUTPUT_DIR}）",
    )
    parser.add_argument(
        "--sort",
        choices=["popular", "recent"],
        default="popular",
        help="コメントの取得順（popular: 人気順 / recent: 新しい順、デフォルト: popular）",
    )
    parser.add_argument(
        "--lang",
        default="ja",
        help="投稿日時などの表示言語コード（デフォルト: ja）",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="最大取得コメント数（省略時は全件取得）",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    raw_url = args.url
    if not raw_url:
        try:
            raw_url = input("YouTube動画のURL（または動画ID）を入力してください: ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\n入力がキャンセルされました。")
            return 1

    try:
        video_id = extract_video_id(raw_url)
    except ValueError as exc:
        print(f"エラー: {exc}", file=sys.stderr)
        return 1

    sort_by = SORT_BY_POPULAR if args.sort == "popular" else SORT_BY_RECENT
    sort_label = "人気順" if args.sort == "popular" else "新しい順"

    print(f"動画ID: {video_id}")
    print("動画情報を取得しています...", flush=True)
    metadata = fetch_video_metadata(video_id)
    display_title = metadata["title"] or video_id
    print(f"タイトル: {display_title}")

    print(f"コメントを取得しています（並び順: {sort_label}）...", flush=True)
    try:
        parents, replies_by_parent, orphan_replies = fetch_comments_tree(
            video_id=video_id,
            sort_by=sort_by,
            language=args.lang,
            limit=args.limit,
        )
    except Exception as exc:  # noqa: BLE001
        print(f"コメントの取得中にエラーが発生しました: {exc}", file=sys.stderr)
        return 1

    fetched_at = datetime.now()
    markdown_text = build_markdown(
        metadata=metadata,
        parents=parents,
        replies_by_parent=replies_by_parent,
        orphan_replies=orphan_replies,
        sort_label=sort_label,
        fetched_at=fetched_at,
    )

    output_dir: Path = args.output_dir
    output_dir.mkdir(parents=True, exist_ok=True)

    safe_title = sanitize_filename(metadata["title"], fallback=video_id)
    filename = f"{fetched_at.strftime('%Y-%m-%d')}_{safe_title}.md"
    output_path = output_dir / filename
    output_path.write_text(markdown_text, encoding="utf-8")

    total_parents = len(parents)
    total_replies = sum(len(v) for v in replies_by_parent.values()) + len(orphan_replies)
    print(
        f"完了しました！ 合計 {total_parents + total_replies} 件"
        f"（親 {total_parents} 件 / 返信 {total_replies} 件）を保存しました。"
    )
    print(f"出力ファイル: {output_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
