#!/usr/bin/env python3
"""
システム②（ai_vault_sync）ユニットテスト

検証項目:
  1. 結合単位・ファイル名規則
     - Mainストレージ/山口晃央/FOS［山口晃央］/<サブフォルダ>/ -> FOS_<サブフォルダ名>.md
     - 半角ブラケット FOS[山口晃央] 互換性
     - その他 Mainストレージ/山口晃央/<最上位フォルダ>/ -> <最上位フォルダ名>.md
     - フォルダ名末尾の不可視制御文字（U+202A 等）の安全な除去
     - FULL_VAULT_ALL.md が絶対に生成されないこと
  2. 拡張子・フォルダ除外
     - `.md` と `.canvas` のみ抽出
     - 画像(.png/.jpg)・PDF(.pdf)・`.base`・`.git/`・`.obsidian/`・`apps/`・`.github/`・ルート直下ファイルは除外
     - サブフォルダ内のネストされた `.obsidian/` も除外
  3. 出力フォーマット
     - 先頭にディレクトリツリー（対象ファイルのみ）、その後に `<file path="...">...</file>` で本文を格納
     - 同一内容に対して決定論的（バイト一致）であること
  4. 安全ガード
     - リポジトリ配下への出力を拒否すること
  5. sync.sh 結合テスト（スタブ rclone）
     - `--dry-run` / `--execute` 時の rclone sync 引数（--drive-use-trash / --no-update-dir-modtime / --no-update-modtime / --dry-run）確認
     - 終了時に一時出力ディレクトリが確実に削除されていること
"""

from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(APP_DIR))

import build_bundles  # noqa: E402

SYNC_SH = APP_DIR / "sync.sh"


def write_file(path: Path, content: str | bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(content, bytes):
        path.write_bytes(content)
    else:
        path.write_text(content, encoding="utf-8")


class TestAiVaultSync(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="ai_vault_sync_test_"))
        self.repo = self.tmp / "repo"
        self.out = self.tmp / "out"
        self.repo.mkdir()

        # 除外されるべきルート・システム・他領域ファイル
        write_file(self.repo / "README.md", "root readme\n")
        write_file(self.repo / "GEMINI.md", "root gemini\n")
        write_file(self.repo / ".git/HEAD", "ref: refs/heads/main\n")
        write_file(self.repo / ".obsidian/config.md", "obsidian md\n")
        write_file(self.repo / "apps/tool/doc.md", "apps md\n")
        write_file(self.repo / ".github/workflows/ci.md", "github md\n")
        write_file(self.repo / "Mainストレージ/ルートメモ.md", "main root\n")
        write_file(self.repo / "Mainストレージ/山口晃央/直下ノート.md", "yamaguchi root\n")
        write_file(self.repo / "Mainストレージ/山口晃央/FOS［山口晃央］/FOS直下.md", "fos root\n")

        # 結合対象1: FOS［山口晃央］配下サブフォルダ（通常・不可視文字付き・ネスト.obsidian・除外拡張子混在）
        fos_a = self.repo / "Mainストレージ/山口晃央/FOS［山口晃央］/(ⅰ)_🌟-④"
        write_file(fos_a / "ノートA.md", "# タイトルA\n本文A")
        write_file(fos_a / "サブ/図解.canvas", '{"nodes":[],"edges":[]}\n')
        write_file(fos_a / "サブ/画像.png", b"\x89PNG\r\n\x1a\n")
        write_file(fos_a / "資料.pdf", b"%PDF-1.4")
        write_file(fos_a / "管理.base", "views: []\n")
        write_file(fos_a / ".obsidian/hidden.md", "must be excluded\n")

        fos_b = self.repo / "Mainストレージ/山口晃央/FOS［山口晃央］/(ⅱ)_💓-②\u202a"
        write_file(fos_b / "心ノート.md", "こころ\n")

        # 空（画像のみ）のFOSサブフォルダ -> 出力スキップされること
        fos_empty = self.repo / "Mainストレージ/山口晃央/FOS［山口晃央］/画像のみフォルダ"
        write_file(fos_empty / "photo.jpg", b"\xff\xd8\xff")

        # 結合対象2: その他最上位フォルダ
        past = self.repo / "Mainストレージ/山口晃央/Past：山口晃央の過去"
        write_file(past / "2026/日記.md", "今日の日記\n")
        write_file(past / "2026/写真.jpeg", b"\xff\xd8\xff")
        write_file(past / ".obsidian/workspace.md", "excluded\n")

        toolbox = self.repo / "Mainストレージ/山口晃央/ToolBox"
        write_file(toolbox / "テンプレ.md", "テンプレート\n")
        write_file(toolbox / "設計.canvas", '{"nodes":[1]}\n')

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_bundle_generation_rules_tree_format_and_exclusions(self) -> None:
        summary = build_bundles.generate_bundles(self.repo, self.out)

        generated_names = sorted(p.name for p in self.out.iterdir())
        expected_names = sorted(
            [
                "FOS_(ⅰ)_🌟-④.md",
                "FOS_(ⅱ)_💓-②.md",
                "Past：山口晃央の過去.md",
                "ToolBox.md",
            ]
        )
        self.assertEqual(generated_names, expected_names)
        self.assertNotIn("FULL_VAULT_ALL.md", generated_names)
        self.assertEqual(summary["bundle_count"], 4)
        self.assertEqual(summary["total_md"], 4)
        self.assertEqual(summary["total_canvas"], 2)
        self.assertEqual(summary["total_files"], 6)
        self.assertEqual(
            summary["skipped_empty_folders"],
            ["Mainストレージ/山口晃央/FOS［山口晃央］/画像のみフォルダ"],
        )

        # FOS_(ⅰ)_🌟-④.md の中身を詳細検証
        fos_a_text = (self.out / "FOS_(ⅰ)_🌟-④.md").read_text(encoding="utf-8")
        tree_pos = fos_a_text.index("## Directory Tree")
        files_pos = fos_a_text.index("## Files")
        self.assertLess(tree_pos, files_pos)

        tree_section = fos_a_text[tree_pos:files_pos]
        self.assertIn("(ⅰ)_🌟-④/", tree_section)
        self.assertIn("サブ/", tree_section)
        self.assertIn("図解.canvas", tree_section)
        self.assertIn("ノートA.md", tree_section)
        # 除外ファイル・フォルダはツリーにも本文にも絶対に現れないこと
        for forbidden in ("画像.png", "資料.pdf", "管理.base", ".obsidian", "hidden.md", "FOS直下.md", "ルートメモ.md", "README.md"):
            self.assertNotIn(forbidden, fos_a_text)

        # <file path="...">...</file> 形式の検証
        self.assertIn(
            '<file path="Mainストレージ/山口晃央/FOS［山口晃央］/(ⅰ)_🌟-④/サブ/図解.canvas">\n'
            '{"nodes":[],"edges":[]}\n'
            "</file>",
            fos_a_text,
        )
        self.assertIn(
            '<file path="Mainストレージ/山口晃央/FOS［山口晃央］/(ⅰ)_🌟-④/ノートA.md">\n'
            "# タイトルA\n本文A\n"
            "</file>",
            fos_a_text,
        )

        # 決定論性（再生成しても完全バイト一致すること）
        out2 = self.tmp / "out2"
        build_bundles.generate_bundles(self.repo, out2)
        for name in expected_names:
            self.assertEqual((self.out / name).read_bytes(), (out2 / name).read_bytes())

    def test_halfwidth_fos_folder_name_compatibility(self) -> None:
        repo2 = self.tmp / "repo_halfwidth"
        out2 = self.tmp / "out_halfwidth"
        write_file(
            repo2 / "Mainストレージ/山口晃央/FOS[山口晃央]/テスト課/memo.md",
            "halfwidth ok\n",
        )
        summary = build_bundles.generate_bundles(repo2, out2)
        self.assertEqual(summary["bundle_count"], 1)
        self.assertEqual([p.name for p in out2.iterdir()], ["FOS_テスト課.md"])

    def test_refuses_output_inside_repo_root(self) -> None:
        bad_out = self.repo / "bundles_inside_repo"
        with self.assertRaises(ValueError):
            build_bundles.generate_bundles(self.repo, bad_out)
        self.assertFalse(bad_out.exists())

    def test_sync_sh_dry_run_execute_and_temp_cleanup(self) -> None:
        log_file = self.tmp / "rclone_calls.jsonl"
        captured_src_file = self.tmp / "captured_src.txt"
        bin_dir = self.tmp / "fake_bin"
        bin_dir.mkdir()
        stub = bin_dir / "rclone"
        stub.write_text(
            f"""#!/usr/bin/env python3
import json, os, sys
from pathlib import Path

LOG_FILE = Path({str(log_file)!r})
CAPTURED_SRC = Path({str(captured_src_file)!r})
args = sys.argv[1:]
with LOG_FILE.open("a", encoding="utf-8") as lf:
    lf.write(json.dumps(args, ensure_ascii=False) + "\\n")

cmd = args[0] if args else ""
if cmd == "listremotes":
    print("gdrive:")
    sys.exit(0)
if cmd == "sync":
    src = Path(args[1])
    files = sorted(p.name for p in src.iterdir())
    CAPTURED_SRC.write_text(json.dumps({{"src": str(src), "files": files}}, ensure_ascii=False), encoding="utf-8")
    sys.exit(0)
sys.exit(0)
""",
            encoding="utf-8",
        )
        stub.chmod(stub.stat().st_mode | stat.S_IEXEC)

        env = os.environ.copy()
        env["PATH"] = f"{bin_dir}:{env['PATH']}"
        env["SOURCE_DIR"] = str(self.repo)

        # 1. --dry-run
        proc_dry = subprocess.run(
            ["bash", str(SYNC_SH), "--dry-run"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("ドライラン完了", proc_dry.stdout)
        calls = [json.loads(line) for line in log_file.read_text(encoding="utf-8").splitlines()]
        sync_calls = [c for c in calls if c[0] == "sync"]
        self.assertEqual(len(sync_calls), 1)
        sc = sync_calls[0]
        self.assertEqual(sc[2], "gdrive:AI_Vault_Bundle")
        self.assertIn("--drive-use-trash", sc)
        self.assertIn("--no-update-dir-modtime", sc)
        self.assertIn("--no-update-modtime", sc)
        self.assertIn("--dry-run", sc)

        captured = json.loads(captured_src_file.read_text(encoding="utf-8"))
        self.assertNotIn("FULL_VAULT_ALL.md", captured["files"])
        self.assertEqual(len(captured["files"]), 4)
        # 一時ディレクトリが終了後に確実に破棄されていること
        self.assertFalse(Path(captured["src"]).exists())

        # 2. --execute
        log_file.unlink()
        proc_exec = subprocess.run(
            ["bash", str(SYNC_SH), "--execute"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("本番同期完了", proc_exec.stdout)
        calls_exec = [json.loads(line) for line in log_file.read_text(encoding="utf-8").splitlines()]
        sync_exec = [c for c in calls_exec if c[0] == "sync"][0]
        self.assertEqual(sync_exec[2], "gdrive:AI_Vault_Bundle")
        self.assertNotIn("--dry-run", sync_exec)
        captured_exec = json.loads(captured_src_file.read_text(encoding="utf-8"))
        self.assertFalse(Path(captured_exec["src"]).exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
