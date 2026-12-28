"""Unit tests for Colab Remote MCP tar streaming and quadrant sync."""
from __future__ import annotations

import subprocess
from pathlib import Path
from unittest.mock import patch

from scripts.train import colab_mcp, colab_remote


_REAL_POPEN = subprocess.Popen


def _local_ssh_popen(cmd: list[str], **kwargs):
    # Replace ["ssh", ..., "-T", "root@colab-runtime", "<bash_cmd>"] with local bash execution.
    return _REAL_POPEN(["bash", "-c", cmd[-1]], **kwargs)


def _local_run_remote_bash(session_name: str, script: str, *, timeout: int = 60, check: bool = True):
    return subprocess.run(["bash", "-c", script], capture_output=True, text=True, timeout=timeout, check=check)


def test_stream_upload_and_pull_new_quadrants_roundtrip(tmp_path: Path):
    src_file = tmp_path / "sample.bin"
    src_file.write_bytes(b"hello-world-123456")
    remote_dir = tmp_path / "remote_work"

    with (
        patch.object(colab_mcp, "ssh_base_args", return_value=["ssh"]),
        patch.object(colab_mcp.subprocess, "Popen", side_effect=_local_ssh_popen),
    ):
        sent = colab_mcp.stream_upload_entries("test-sess", [(src_file, "sub/sample.bin")], str(remote_dir))
    assert sent == len(b"hello-world-123456")
    assert (remote_dir / "sub" / "sample.bin").read_bytes() == b"hello-world-123456"

    remote_quads = tmp_path / "remote_quads"
    remote_quads.mkdir()
    (remote_quads / "q+000_000.png").write_bytes(b"bad-name")
    (remote_quads / "q+000_+000.png").write_bytes(b"png-bytes-a")
    (remote_quads / "q-001_+002.png").write_bytes(b"png-bytes-b")

    local_quads = tmp_path / "local_quads"
    local_quads.mkdir()
    (local_quads / "q+000_+000.png").write_bytes(b"already-local")

    with (
        patch.object(colab_remote, "run_remote_bash", side_effect=_local_run_remote_bash),
        patch.object(colab_remote, "ssh_base_args", return_value=["ssh"]),
        patch.object(colab_remote.subprocess, "Popen", side_effect=_local_ssh_popen),
    ):
        pulled = colab_remote.pull_new_quadrants("test-sess", str(remote_quads), local_quads)

    assert pulled == 1
    assert (local_quads / "q+000_+000.png").read_bytes() == b"already-local"
    assert (local_quads / "q-001_+002.png").read_bytes() == b"png-bytes-b"
    assert not (local_quads / "q+000_000.png").exists()
