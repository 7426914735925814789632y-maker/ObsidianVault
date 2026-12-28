#!/usr/bin/env python3
"""
案B（Git差分同期 ＋ 分割初回補完）のローカル自動テスト

検証項目:
  1. 日本語・絵文字・空白・引用符・角括弧を含むファイルパスの差分抽出
  2. 追加(A)・変更(M)・削除(D)・リネーム(R)の正確な振り分け
  3. 除外最小化の確認（.obsidian / apps / .github / .base / .zip / GEMINI.md が対象に含まれ、
     .git/** と _sync_state/** のみが厳格に保護・除外されること）
  4. bootstrap モードのチャンク分割・カーソル再開・100%完了判定
  5. sync.sh のドライラン保護（dry_run=true で送信・削除・状態更新を一切行わないこと）と
     本番実行時の rclone 呼び出し順序・状態更新の検証（スタブ rclone を使用）
"""

from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
PLANNER = APP_DIR / "diff_planner.py"
SYNC_SH = APP_DIR / "sync.sh"
EXCLUDE_TXT = APP_DIR / "exclude.txt"


def git(repo: Path, *args: str) -> str:
    proc = subprocess.run(
        ["git", "-C", str(repo), *args],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        check=True,
    )
    return proc.stdout.strip()


def write_file(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


class TestGdriveMirrorPlanB(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="gdrive_mirror_test_"))
        self.repo = self.tmp / "repo"
        self.repo.mkdir()
        git(self.repo, "init")
        git(self.repo, "config", "user.name", "Test User")
        git(self.repo, "config", "user.email", "test@example.com")

        # 初期コミット（日本語・絵文字・空白・記号・バックアップ対象・保護対象）
        write_file(self.repo / "GEMINI.md", "root doc\n")
        write_file(self.repo / "Obsidianメイン.zip", "dummy zip\n")
        write_file(self.repo / ".obsidian/app.json", '{"test": true}\n')
        write_file(self.repo / "apps/tool/main.py", "print(1)\n")
        write_file(self.repo / ".github/workflows/sample.yml", "name: x\n")
        write_file(self.repo / "Mainストレージ/データ.base", "base\n")
        write_file(self.repo / "Mainストレージ/🔥_テスト✨/📝：「日記」.md", "v1\n")
        write_file(self.repo / "Mainストレージ/Untitled 3 [copy] 'a'.md", "keep\n")
        write_file(self.repo / "Mainストレージ/削除予定 ファイル🗑️.md", "bye\n")
        write_file(self.repo / "Mainストレージ/リネーム前 🌟.md", "move me\n")
        # 万一 _sync_state/ がリポジトリに混入しても保護されることを確認
        write_file(self.repo / "_sync_state/last_synced_commit.txt", "evil\n")

        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-m", "initial")
        self.base_sha = git(self.repo, "rev-parse", "HEAD")

        # 2回目コミット（追加・更新・削除・リネーム・_sync_state削除）
        write_file(self.repo / "Mainストレージ/🔥_テスト✨/📝：「日記」.md", "v2 updated\n")
        write_file(self.repo / "Mainストレージ/新規追加 ノート💡.md", "new\n")
        (self.repo / "Mainストレージ/削除予定 ファイル🗑️.md").unlink()
        (self.repo / "Mainストレージ/リネーム前 🌟.md").rename(
            self.repo / "Mainストレージ/リネーム後 🚀 [完了].md"
        )
        (self.repo / "_sync_state/last_synced_commit.txt").unlink()

        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-m", "second")
        self.head_sha = git(self.repo, "rev-parse", "HEAD")

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_diff_japanese_emoji_spaces_delete_rename_and_state_protection(self) -> None:
        copy_out = self.tmp / "copy.txt"
        delete_out = self.tmp / "delete.txt"

        proc = subprocess.run(
            [
                "python3",
                str(PLANNER),
                "diff",
                "--repo-root",
                str(self.repo),
                "--base",
                self.base_sha,
                "--head",
                self.head_sha,
                "--exclude-file",
                str(EXCLUDE_TXT),
                "--copy-out",
                str(copy_out),
                "--delete-out",
                str(delete_out),
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        summary = json.loads(proc.stdout)
        copies = copy_out.read_text(encoding="utf-8").splitlines()
        deletes = delete_out.read_text(encoding="utf-8").splitlines()

        self.assertEqual(
            copies,
            sorted(
                [
                    "Mainストレージ/🔥_テスト✨/📝：「日記」.md",
                    "Mainストレージ/新規追加 ノート💡.md",
                    "Mainストレージ/リネーム後 🚀 [完了].md",
                ]
            ),
        )
        self.assertEqual(
            deletes,
            sorted(
                [
                    "Mainストレージ/削除予定 ファイル🗑️.md",
                    "Mainストレージ/リネーム前 🌟.md",
                ]
            ),
        )
        # _sync_state は削除にもコピーにも絶対に含まれない
        for p in copies + deletes:
            self.assertFalse(p.startswith("_sync_state"))
            self.assertNotIn(".git", p.split("/"))
        self.assertEqual(summary["skipped_excluded"], 1)

    def test_bootstrap_includes_full_repo_and_chunks_cleanly(self) -> None:
        last_path_file = self.tmp / "last_path.txt"
        last_path_file.write_text("", encoding="utf-8")
        batch_out = self.tmp / "batch.txt"

        collected = []
        steps = 0
        while True:
            steps += 1
            proc = subprocess.run(
                [
                    "python3",
                    str(PLANNER),
                    "bootstrap",
                    "--repo-root",
                    str(self.repo),
                    "--exclude-file",
                    str(EXCLUDE_TXT),
                    "--last-path-file",
                    str(last_path_file),
                    "--chunk-size",
                    "3",
                    "--batch-out",
                    str(batch_out),
                ],
                capture_output=True,
                text=True,
                check=True,
            )
            info = json.loads(proc.stdout)
            chunk = batch_out.read_text(encoding="utf-8").splitlines()
            collected.extend(chunk)
            last_path_file.write_text(info["next_last_path"], encoding="utf-8")
            if info["is_complete_after_chunk"]:
                break

        self.assertGreaterEqual(steps, 3)
        # リポジトリ全体（.obsidian, apps, .github, .base, .zip, GEMINI.md, 絵文字/空白）が含まれること
        expected_included = {
            ".github/workflows/sample.yml",
            ".obsidian/app.json",
            "GEMINI.md",
            "Mainストレージ/Untitled 3 [copy] 'a'.md",
            "Mainストレージ/データ.base",
            "Mainストレージ/リネーム後 🚀 [完了].md",
            "Mainストレージ/新規追加 ノート💡.md",
            "Mainストレージ/🔥_テスト✨/📝：「日記」.md",
            "Obsidianメイン.zip",
            "apps/tool/main.py",
        }
        self.assertEqual(set(collected), expected_included)

    def _create_stub_rclone(self, state_dir: Path, log_file: Path) -> Path:
        bin_dir = self.tmp / "fake_bin"
        bin_dir.mkdir(exist_ok=True)
        stub = bin_dir / "rclone"
        stub.write_text(
            f"""#!/usr/bin/env python3
import json, os, sys
from pathlib import Path

STATE_DIR = Path({str(state_dir)!r})
LOG_FILE = Path({str(log_file)!r})
args = sys.argv[1:]

with LOG_FILE.open("a", encoding="utf-8") as lf:
    lf.write(json.dumps(args, ensure_ascii=False) + "\\n")

cmd = args[0] if args else ""
if cmd == "listremotes":
    print("gdrive:")
    sys.exit(0)
elif cmd == "cat":
    remote = args[1]
    fname = remote.split("_sync_state/", 1)[1]
    p = STATE_DIR / fname
    if not p.is_file():
        print("object not found", file=sys.stderr)
        sys.exit(4)
    sys.stdout.write(p.read_text(encoding="utf-8"))
    sys.exit(0)
elif cmd == "rcat":
    remote = args[1]
    fname = remote.split("_sync_state/", 1)[1]
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    (STATE_DIR / fname).write_text(sys.stdin.read(), encoding="utf-8")
    sys.exit(0)
elif cmd in ("copy", "deletefile"):
    sys.exit(0)
else:
    sys.exit(0)
""",
            encoding="utf-8",
        )
        stub.chmod(stub.stat().st_mode | stat.S_IEXEC)
        return bin_dir

    def test_sync_sh_dry_run_protection_and_execute_flow(self) -> None:
        state_dir = self.tmp / "remote_state"
        state_dir.mkdir()
        (state_dir / "last_synced_commit.txt").write_text(self.base_sha + "\n", encoding="utf-8")
        log_file = self.tmp / "rclone_calls.jsonl"
        fake_bin = self._create_stub_rclone(state_dir, log_file)

        env = os.environ.copy()
        env["PATH"] = f"{fake_bin}:{env['PATH']}"
        env["SOURCE_DIR"] = str(self.repo)
        env["EXCLUDE_FILE"] = str(EXCLUDE_TXT)

        # 1. diff + dry_run=true -> 転送は --dry-run のみ、deletefile と rcat は一切呼ばれない
        proc_dry = subprocess.run(
            ["bash", str(SYNC_SH), "--mode", "diff", "--dry-run"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("ドライラン完了", proc_dry.stdout)
        calls = [json.loads(l) for l in log_file.read_text(encoding="utf-8").splitlines()]
        cmds = [c[0] for c in calls]
        self.assertNotIn("deletefile", cmds)
        self.assertNotIn("rcat", cmds)
        copy_calls = [c for c in calls if c[0] == "copy"]
        self.assertEqual(len(copy_calls), 1)
        self.assertIn("--dry-run", copy_calls[0])
        self.assertIn("--no-traverse", copy_calls[0])
        self.assertIn("--no-update-dir-modtime", copy_calls[0])
        self.assertIn("--no-update-modtime", copy_calls[0])
        # last_synced_commit.txt が変わっていないこと
        self.assertEqual((state_dir / "last_synced_commit.txt").read_text(encoding="utf-8").strip(), self.base_sha)

        # 2. diff + execute -> copy(本番), deletefile(--drive-use-trash) x2, rcat(HEAD)
        log_file.unlink()
        proc_exec = subprocess.run(
            ["bash", str(SYNC_SH), "--mode", "diff", "--execute"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("同期完了", proc_exec.stdout)
        calls_exec = [json.loads(l) for l in log_file.read_text(encoding="utf-8").splitlines()]
        delete_calls = [c for c in calls_exec if c[0] == "deletefile"]
        self.assertEqual(len(delete_calls), 2)
        for dc in delete_calls:
            self.assertIn("--drive-use-trash", dc)
            self.assertNotIn("_sync_state", " ".join(dc))
        self.assertEqual((state_dir / "last_synced_commit.txt").read_text(encoding="utf-8").strip(), self.head_sha)

        # 3. bootstrap + dry_run=true -> 状態ファイルを作成・更新しない
        shutil.rmtree(state_dir)
        state_dir.mkdir()
        log_file.unlink()
        env["BOOTSTRAP_CHUNK_SIZE"] = "4"
        proc_boot_dry = subprocess.run(
            ["bash", str(SYNC_SH), "--mode", "bootstrap", "--dry-run"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("ドライランのため最初の1チャンク", proc_boot_dry.stdout)
        calls_bd = [json.loads(l) for l in log_file.read_text(encoding="utf-8").splitlines()]
        self.assertNotIn("rcat", [c[0] for c in calls_bd])
        self.assertEqual(list(state_dir.iterdir()), [])

        # 4. bootstrap + execute -> 全チャンク完走し last_synced_commit.txt を自動記録
        log_file.unlink()
        proc_boot_exec = subprocess.run(
            ["bash", str(SYNC_SH), "--mode", "bootstrap", "--execute"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("初回補完 100% 完了", proc_boot_exec.stdout)
        self.assertEqual((state_dir / "last_synced_commit.txt").read_text(encoding="utf-8").strip(), self.head_sha)

    def test_bootstrap_cutoff_and_diff_missing_state_safety(self) -> None:
        state_dir = self.tmp / "remote_state_cutoff"
        state_dir.mkdir()
        log_file = self.tmp / "rclone_cutoff.jsonl"
        bin_dir = self.tmp / "fake_bin_cutoff"
        bin_dir.mkdir()
        stub = bin_dir / "rclone"
        stub.write_text(
            f"""#!/usr/bin/env python3
import sys
from pathlib import Path
STATE_DIR = Path({str(state_dir)!r})
args = sys.argv[1:]
cmd = args[0] if args else ""
if cmd == "listremotes":
    print("gdrive:")
    sys.exit(0)
elif cmd == "cat":
    fname = args[1].split("_sync_state/", 1)[1]
    p = STATE_DIR / fname
    if not p.is_file():
        print("object not found", file=sys.stderr)
        sys.exit(4)
    sys.stdout.write(p.read_text(encoding="utf-8"))
    sys.exit(0)
elif cmd == "rcat":
    fname = args[1].split("_sync_state/", 1)[1]
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    (STATE_DIR / fname).write_text(sys.stdin.read(), encoding="utf-8")
    sys.exit(0)
elif cmd == "copy":
    # 1チャンク目で --max-duration 打ち切り (exit 10) をシミュレート
    sys.exit(10)
sys.exit(0)
""",
            encoding="utf-8",
        )
        stub.chmod(stub.stat().st_mode | stat.S_IEXEC)

        env = os.environ.copy()
        env["PATH"] = f"{bin_dir}:{env['PATH']}"
        env["SOURCE_DIR"] = str(self.repo)
        env["EXCLUDE_FILE"] = str(EXCLUDE_TXT)
        env["BOOTSTRAP_CHUNK_SIZE"] = "4"

        # 1. diff で last_synced_commit.txt 未作成なら安全に失敗する
        proc_missing = subprocess.run(
            ["bash", str(SYNC_SH), "--mode", "diff", "--execute"],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertNotEqual(proc_missing.returncode, 0)
        self.assertIn("last_synced_commit.txt が見つかりません", proc_missing.stderr)

        # 2. bootstrap で exit 10 (--max-duration) 時は exit 0 で安全中断し、カーソルや完了状態を進めない
        proc_cut = subprocess.run(
            ["bash", str(SYNC_SH), "--mode", "bootstrap", "--execute"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("安全に中断しました", proc_cut.stdout)
        self.assertFalse((state_dir / "bootstrap_last_path.txt").exists())
        self.assertFalse((state_dir / "last_synced_commit.txt").exists())

    def test_auto_mode_switches_between_bootstrap_and_diff(self) -> None:
        state_dir = self.tmp / "remote_state_auto"
        state_dir.mkdir()
        log_file = self.tmp / "rclone_auto.jsonl"
        fake_bin = self._create_stub_rclone(state_dir, log_file)

        env = os.environ.copy()
        env["PATH"] = f"{fake_bin}:{env['PATH']}"
        env["SOURCE_DIR"] = str(self.repo)
        env["EXCLUDE_FILE"] = str(EXCLUDE_TXT)
        env["BOOTSTRAP_CHUNK_SIZE"] = "5"

        # 1. last_synced_commit.txt 未存在 + --mode auto --dry-run -> bootstrap を自動選択し状態更新なし
        proc_auto_boot_dry = subprocess.run(
            ["bash", str(SYNC_SH), "--mode", "auto", "--dry-run"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("mode: bootstrap", proc_auto_boot_dry.stdout)
        self.assertIn("ドライランのため最初の1チャンク", proc_auto_boot_dry.stdout)
        self.assertFalse((state_dir / "last_synced_commit.txt").exists())

        # 2. last_synced_commit.txt 未存在 + --mode auto --execute -> bootstrap 完走し last_synced_commit.txt を作成
        log_file.unlink()
        proc_auto_boot_exec = subprocess.run(
            ["bash", str(SYNC_SH), "--mode", "auto", "--execute"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("mode: bootstrap", proc_auto_boot_exec.stdout)
        self.assertIn("初回補完 100% 完了", proc_auto_boot_exec.stdout)
        self.assertEqual(
            (state_dir / "last_synced_commit.txt").read_text(encoding="utf-8").strip(),
            self.head_sha,
        )

        # 3. last_synced_commit.txt を base_sha に戻し --mode auto --dry-run -> diff を自動選択（削除・更新なし）
        (state_dir / "last_synced_commit.txt").write_text(self.base_sha + "\n", encoding="utf-8")
        log_file.unlink()
        proc_auto_diff_dry = subprocess.run(
            ["bash", str(SYNC_SH), "--mode", "auto", "--dry-run"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("mode: diff", proc_auto_diff_dry.stdout)
        self.assertIn("ドライラン完了", proc_auto_diff_dry.stdout)
        calls_dry = [json.loads(l) for l in log_file.read_text(encoding="utf-8").splitlines()]
        self.assertNotIn("deletefile", [c[0] for c in calls_dry])
        self.assertNotIn("rcat", [c[0] for c in calls_dry])
        self.assertEqual(
            (state_dir / "last_synced_commit.txt").read_text(encoding="utf-8").strip(),
            self.base_sha,
        )

        # 4. last_synced_commit.txt 存在 + --mode auto --execute -> diff を自動実行して HEAD へ更新
        log_file.unlink()
        proc_auto_diff_exec = subprocess.run(
            ["bash", str(SYNC_SH), "--mode", "auto", "--execute"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("mode: diff", proc_auto_diff_exec.stdout)
        self.assertIn("同期完了", proc_auto_diff_exec.stdout)
        self.assertEqual(
            (state_dir / "last_synced_commit.txt").read_text(encoding="utf-8").strip(),
            self.head_sha,
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
