"""Official Google Colab Remote MCP client + colab CLI SSH transport helpers.

Provisions/deletes GPU runtimes via https://colaboratory.googleapis.com/mcp
(reusing the local `colab` CLI OAuth2 token + GCP quota project header) and
manages isolated session files + OpenSSH ProxyCommand helpers.
"""
from __future__ import annotations

import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tarfile
import time
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx

MCP_URL = "https://colaboratory.googleapis.com/mcp"
DEFAULT_GCP_PROJECT = os.getenv("COLAB_MCP_PROJECT", "")
CACHE_DIR = Path.home() / ".cache" / "isometric_mapv2"
COLAB_STATE_PATH = CACHE_DIR / "colab_sessions.json"


class ColabMCPError(RuntimeError):
    """Raised when Colab Remote MCP or SSH execution fails."""


def _find_colab_bin() -> str:
    colab_bin = shutil.which("colab")
    if not colab_bin:
        raise ColabMCPError("未找到 `colab` CLI，请先安装: uv tool install google-colab-cli")
    return colab_bin


def _find_colab_python(colab_bin: str) -> str:
    first_line = Path(colab_bin).read_text(encoding="utf-8", errors="ignore").splitlines()[0]
    if first_line.startswith("#!"):
        interp = first_line[2:].strip().split()[0]
        if Path(interp).is_file():
            return interp
    raise ColabMCPError(f"无法从 {colab_bin} 解析 Python 解释器路径")


def get_colab_oauth_token() -> str:
    """Reuse the local `colab` CLI OAuth2 token (auto-refreshes if expired)."""
    py = _find_colab_python(_find_colab_bin())
    proc = subprocess.run(
        [py, "-c", "import colab_cli.auth as a; print(a.get_credentials().credentials.token)"],
        capture_output=True,
        text=True,
        timeout=30,
    )
    token = proc.stdout.strip().splitlines()[-1] if proc.stdout.strip() else ""
    if proc.returncode != 0 or not token:
        raise ColabMCPError(f"获取 colab CLI OAuth token 失败 (rc={proc.returncode}): {proc.stderr.strip()}")
    return token


class ColabMCPClient:
    """Minimal JSON-RPC 2.0 client for https://colaboratory.googleapis.com/mcp."""

    def __init__(self, gcp_project: str | None = None) -> None:
        self.gcp_project = gcp_project or DEFAULT_GCP_PROJECT
        self._token: str | None = None
        self._req_id = 0

    def _headers(self) -> dict[str, str]:
        if not self._token:
            self._token = get_colab_oauth_token()
        headers = {
            "Authorization": f"Bearer {self._token}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if self.gcp_project:
            headers["x-goog-user-project"] = self.gcp_project
        return headers

    def call_tool(self, name: str, arguments: dict[str, Any] | None = None, timeout: float = 180.0) -> dict[str, Any]:
        self._req_id += 1
        payload = {
            "jsonrpc": "2.0",
            "id": self._req_id,
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments or {}},
        }
        try:
            resp = httpx.post(MCP_URL, headers=self._headers(), json=payload, timeout=timeout)
        except httpx.HTTPError as exc:
            raise ColabMCPError(f"调用 Colab MCP `{name}` 网络失败: {exc}") from exc

        if resp.status_code == 401:
            self._token = get_colab_oauth_token()
            resp = httpx.post(MCP_URL, headers=self._headers(), json=payload, timeout=timeout)

        try:
            body = resp.json()
        except Exception as exc:
            raise ColabMCPError(f"Colab MCP `{name}` 返回非 JSON (HTTP {resp.status_code}): {resp.text[:300]}") from exc

        result = body.get("result") or {}
        if resp.status_code != 200 or result.get("isError"):
            content = result.get("content") or []
            msg = content[0].get("text") if content and isinstance(content[0], dict) else json.dumps(body, ensure_ascii=False)
            raise ColabMCPError(f"Colab MCP `{name}` 失败 (HTTP {resp.status_code}): {msg}")

        sc = result.get("structuredContent")
        if isinstance(sc, dict):
            return sc
        content = result.get("content") or []
        if content and isinstance(content[0], dict) and content[0].get("text"):
            return json.loads(content[0]["text"])
        return {}

    def list_runtimes(self) -> list[dict[str, Any]]:
        return list((self.call_tool("list_runtimes", {}, timeout=30.0)).get("runtimes") or [])

    def get_runtime(self, name: str) -> dict[str, Any]:
        return self.call_tool("get_runtime", {"name": name}, timeout=30.0)

    def create_runtime(
        self, hardware: str, runtime_id: str, *, shape: str = "SHAPE_STANDARD", timeout: float = 180.0
    ) -> dict[str, Any]:
        hw = hardware.upper()
        if ":" in hw:
            hw, raw_shape = hw.split(":", 1)
            shape = raw_shape if raw_shape.startswith("SHAPE_") else f"SHAPE_{raw_shape}"
        if hw == "CPU":
            spec = {"variant": "VARIANT_CPU", "accelerator": "NONE", "shape": shape}
        elif hw.startswith("V"):
            spec = {"variant": "VARIANT_TPU", "accelerator": hw, "shape": shape}
        else:
            spec = {"variant": "VARIANT_GPU", "accelerator": hw, "shape": shape}
        return self.call_tool(
            "create_runtime",
            {
                "runtimeId": runtime_id,
                "requestId": str(uuid.uuid4()),
                "runtime": {"runtimeSpec": spec},
            },
            timeout=timeout,
        )

    def delete_runtime(self, name: str, *, allow_missing: bool = True) -> None:
        self.call_tool("delete_runtime", {"name": name, "allowMissing": allow_missing}, timeout=60.0)


def normalize_runtime_id(name: str) -> str:
    rid = re.sub(r"[^a-z0-9-]+", "-", name.lower()).strip("-")
    if not rid or not rid[0].isalpha():
        rid = f"rt-{rid or 'infer'}"
    return rid[:63].rstrip("-")


def extract_endpoint(rt: dict[str, Any]) -> str:
    url = str((rt.get("connectionInfo") or {}).get("url") or "")
    host = urlparse(url).hostname or ""
    m = re.match(r"^\d+-(.+?)(?:-[a-z])?\.", host)
    return m.group(1) if m else str(rt.get("name") or "").removeprefix("runtimes/")


def runtime_short_name(rt: dict[str, Any]) -> str:
    return str(rt.get("name") or "").removeprefix("runtimes/")


def runtime_hw(rt: dict[str, Any]) -> str:
    acc = str((rt.get("runtimeSpec") or {}).get("accelerator") or "NONE").upper()
    return "CPU" if acc == "NONE" else acc


def write_colab_session(session_name: str, rt: dict[str, Any], state_path: Path = COLAB_STATE_PATH) -> Path:
    state_path.parent.mkdir(parents=True, exist_ok=True)
    existing: dict[str, Any] = {}
    if state_path.is_file():
        try:
            existing = json.loads(state_path.read_text(encoding="utf-8"))
        except Exception:
            existing = {}

    conn = rt.get("connectionInfo") or {}
    spec = rt.get("runtimeSpec") or {}
    variant_map = {"VARIANT_GPU": "GPU", "VARIANT_TPU": "TPU", "VARIANT_CPU": "DEFAULT"}
    shape_map = {"SHAPE_HIGHMEM": "HIGH_RAM", "SHAPE_STANDARD": "STANDARD"}
    existing[session_name] = {
        "name": session_name,
        "token": conn.get("token", ""),
        "url": conn.get("url", ""),
        "endpoint": extract_endpoint(rt),
        "token_expires_at": conn.get("expireTime"),
        "variant": variant_map.get(str(spec.get("variant", "")), "GPU"),
        "accelerator": str(spec.get("accelerator", "NONE")),
        "machine_shape": shape_map.get(str(spec.get("shape", "")), "STANDARD"),
    }
    state_path.write_text(json.dumps(existing, indent=2), encoding="utf-8")
    os.chmod(state_path, 0o600)
    return state_path


def remove_colab_session(session_name: str, state_path: Path = COLAB_STATE_PATH) -> None:
    if not state_path.is_file():
        return
    try:
        data = json.loads(state_path.read_text(encoding="utf-8"))
        if session_name in data:
            del data[session_name]
            state_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    except Exception:
        pass


def ssh_base_args(session_name: str, state_path: Path = COLAB_STATE_PATH) -> list[str]:
    colab_bin = _find_colab_bin()
    proxy_cmd = (
        f"{shlex.quote(colab_bin)} --config {shlex.quote(str(state_path))} "
        f"ssh --proxy-mode -s {shlex.quote(session_name)}"
    )
    return [
        "ssh",
        "-o", "StrictHostKeyChecking=no",
        "-o", "UserKnownHostsFile=/dev/null",
        "-o", "LogLevel=ERROR",
        "-o", "ServerAliveInterval=15",
        "-o", "ServerAliveCountMax=6",
        "-o", f"ProxyCommand={proxy_cmd}",
    ]


def run_remote_bash(
    session_name: str,
    script: str,
    *,
    timeout: int = 600,
    check: bool = True,
    state_path: Path = COLAB_STATE_PATH,
) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(
        [*ssh_base_args(session_name, state_path), "-T", "root@colab-runtime", "bash -s"],
        input=script,
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    if check and proc.returncode != 0:
        tail = (proc.stdout + "\n" + proc.stderr).strip()[-1500:]
        raise ColabMCPError(f"远端命令失败 (rc={proc.returncode}):\n{tail}")
    return proc


def kernel_keepalive(session_name: str, state_path: Path = COLAB_STATE_PATH) -> bool:
    """Ping the Jupyter kernel via `colab exec` to prevent Colab idle reclamation."""
    proc = subprocess.run(
        [_find_colab_bin(), "--config", str(state_path), "exec", "-s", session_name],
        input="import time; _keepalive_ts = int(time.time())\n",
        capture_output=True,
        text=True,
        timeout=45,
    )
    return proc.returncode == 0


def stream_upload_entries(
    session_name: str,
    entries: list[tuple[Path, str]],
    remote_dir: str,
    *,
    state_path: Path = COLAB_STATE_PATH,
) -> int:
    """Stream local files into `remote_dir` via uncompressed tar over SSH."""
    proc = subprocess.Popen(
        [
            *ssh_base_args(session_name, state_path),
            "-T",
            "root@colab-runtime",
            f"mkdir -p {shlex.quote(remote_dir)} && tar -xf - -C {shlex.quote(remote_dir)}",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    assert proc.stdin is not None
    total_bytes = 0
    next_report = 100 * 1024 * 1024
    t0 = time.monotonic()
    try:
        with tarfile.open(fileobj=proc.stdin, mode="w|") as tf:
            for local_path, arcname in entries:
                tf.add(local_path, arcname=arcname, recursive=False)
                total_bytes += local_path.stat().st_size
                if total_bytes >= next_report:
                    mb = total_bytes / (1024 * 1024)
                    rate = mb / max(0.1, time.monotonic() - t0)
                    print(f"  [upload] {mb:.0f} MB ({rate:.2f} MB/s)", flush=True)
                    next_report += 100 * 1024 * 1024
    finally:
        proc.stdin.close()
        proc.stdin = None
    out, err = proc.communicate(timeout=1800)
    if proc.returncode != 0:
        raise ColabMCPError(f"SSH 上传失败 (rc={proc.returncode}): {(out + err).decode(errors='ignore')[-1000:]}")
    return total_bytes


def ensure_runtime(client: ColabMCPClient, name: str, hardwares: list[str]) -> dict[str, Any]:
    rid = normalize_runtime_id(name)
    runtimes = client.list_runtimes()
    for rt in runtimes:
        short = runtime_short_name(rt)
        if short == rid or rt.get("name") == name or short.startswith(f"{rid}-"):
            print(f"[colab-remote] 复用已有实例 '{short}' ({runtime_hw(rt)})", flush=True)
            return rt
    allowed = {h.split(":", 1)[0].upper() for h in hardwares}
    for rt in runtimes:
        if runtime_hw(rt) in allowed:
            print(f"[colab-remote] 复用可用实例 '{runtime_short_name(rt)}' ({runtime_hw(rt)})", flush=True)
            return rt

    errors: list[str] = []
    for hw in hardwares:
        cand = rid if len(hardwares) == 1 else normalize_runtime_id(f"{rid}-{hw.lower()}")
        print(f"[colab-remote] 申请 Colab {hw} 实例 '{cand}' (project={client.gcp_project}) ...", flush=True)
        t0 = time.time()
        try:
            rt = client.create_runtime(hw, cand, timeout=180.0)
            print(f"[colab-remote] 实例 '{cand}' ({hw}) 已就绪 ({time.time() - t0:.1f}s)", flush=True)
            return rt
        except ColabMCPError as exc:
            errors.append(f"{hw}: {exc}")
            print(f"[colab-remote] 申请 {hw} 失败: {exc}", file=sys.stderr, flush=True)
    raise ColabMCPError("所有硬件规格申请均失败: " + "; ".join(errors))
