#!/usr/bin/env python3
"""Automated Colab Remote MCP + SSH runner for city_infer.py."""
from __future__ import annotations

import argparse
import json
import os
import shlex
import subprocess
import sys
import tarfile
import time
from dataclasses import asdict
from pathlib import Path

from scripts.train import city_infer
from scripts.train.colab_mcp import (
    DEFAULT_GCP_PROJECT,
    ColabMCPClient,
    ColabMCPError,
    ensure_runtime,
    kernel_keepalive,
    normalize_runtime_id,
    remove_colab_session,
    run_remote_bash,
    runtime_short_name,
    ssh_base_args,
    stream_upload_entries,
    write_colab_session,
)

REMOTE_WORK = "/content/work"
REPO_ROOT = Path(__file__).resolve().parents[2]


def read_env_value(key: str, env_path: Path = REPO_ROOT / ".env") -> str:
    if os.getenv(key):
        return os.environ[key]
    if not env_path.is_file():
        return ""
    for line in env_path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        if k.strip() == key:
            return v.strip().strip('"').strip("'")
    return ""


def pull_new_quadrants(session_name: str, remote_quads_dir: str, local_quads_dir: Path) -> int:
    """Pull only quadrant PNGs present remotely that are missing locally."""
    local_quads_dir.mkdir(parents=True, exist_ok=True)
    res = run_remote_bash(
        session_name,
        f"ls -1 {shlex.quote(remote_quads_dir)} 2>/dev/null | grep -E '^q[+-][0-9]+_[+-][0-9]+\\.png$' || true",
        timeout=60,
    )
    remote_names = [line.strip() for line in res.stdout.splitlines() if line.strip()]
    missing = [name for name in remote_names if not (local_quads_dir / name).is_file()]
    if not missing:
        return 0

    proc = subprocess.Popen(
        [
            *ssh_base_args(session_name),
            "-T",
            "root@colab-runtime",
            f"tar -cf - -C {shlex.quote(remote_quads_dir)} -T -",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    assert proc.stdin is not None and proc.stdout is not None
    proc.stdin.write(("\n".join(missing) + "\n").encode("utf-8"))
    proc.stdin.close()
    proc.stdin = None

    pulled = 0
    with tarfile.open(fileobj=proc.stdout, mode="r|") as tf:
        for member in tf:
            if not member.isfile():
                continue
            name = Path(member.name).name
            if not city_infer._QUAD_FILE_RE.match(name):
                continue
            src = tf.extractfile(member)
            if src is None:
                continue
            dest = local_quads_dir / name
            tmp = dest.with_suffix(".tmp.png")
            tmp.write_bytes(src.read())
            os.replace(tmp, dest)
            pulled += 1
    proc.stdout.close()
    proc.stdout = None
    _, err = proc.communicate(timeout=600)
    if proc.returncode != 0:
        raise ColabMCPError(f"拉回象限失败 (rc={proc.returncode}): {err.decode(errors='ignore')[-800:]}")
    return pulled


def setup_remote_env(session_name: str, hf_token: str) -> None:
    """Install ostris/ai-toolkit and Python dependencies on the remote Colab VM."""
    script = f"""set -euo pipefail
nvidia-smi --query-gpu=name,memory.total --format=csv,noheader
mkdir -p {REMOTE_WORK}/scripts/train {REMOTE_WORK}/city/windows {REMOTE_WORK}/out/quadrants
if [ ! -d /content/ai-toolkit/.git ]; then
  git clone --depth 1 https://github.com/ostris/ai-toolkit.git /content/ai-toolkit
fi
if [ ! -f /content/ai-toolkit/.deps_installed ]; then
  python3 - <<'PY'
from pathlib import Path
ai_dir = Path("/content/ai-toolkit")
skip = ("torch", "torchvision", "torchaudio", "xformers", "numpy", "scipy", "-r ")
lines = []
for name in ("requirements_base.txt", "requirements.txt"):
    p = ai_dir / name
    if p.is_file():
        for raw in p.read_text().splitlines():
            s = raw.strip()
            if s and not s.startswith("#") and not s.lower().startswith(skip):
                lines.append(s)
(ai_dir / "requirements_filtered.txt").write_text("\\n".join(dict.fromkeys(lines)) + "\\n")
PY
  pip install -q -r /content/ai-toolkit/requirements_filtered.txt hf_transfer bitsandbytes
  touch /content/ai-toolkit/.deps_installed
fi
echo "ENV_READY"
"""
    t0 = time.time()
    res = run_remote_bash(session_name, script, timeout=900)
    for line in res.stdout.splitlines()[-5:]:
        print(f"  [remote] {line}", flush=True)
    if hf_token:
        run_remote_bash(
            session_name,
            f"umask 077 && cat > {REMOTE_WORK}/.hf_token <<'EOF'\n{hf_token}\nEOF\n",
            timeout=30,
        )
    print(f"[colab-remote] 远端环境就绪 ({time.time() - t0:.1f}s)", flush=True)


def _refresh_runtime_session(client: ColabMCPClient, session_name: str, rt_name: str) -> bool:
    try:
        live_rt = client.get_runtime(rt_name)
        if live_rt:
            write_colab_session(session_name, live_rt)
            return True
    except ColabMCPError:
        pass
    for live_rt in client.list_runtimes():
        if runtime_short_name(live_rt) == session_name:
            write_colab_session(session_name, live_rt)
            return True
    return False


def run_infer_command(args: argparse.Namespace) -> int:
    city_dir = args.city_dir.resolve()
    out_dir = args.out_dir.resolve()
    lora_path = args.lora.resolve()
    if not lora_path.is_file():
        raise FileNotFoundError(f"LoRA 权重不存在: {lora_path}")

    manifest_path = city_dir / "manifest.json"
    manifest_data = json.loads(manifest_path.read_text(encoding="utf-8"))
    scale = args.scale or str(manifest_data.get("scale", "fine"))
    input_name = city_infer.input_filename_for_scale(scale)

    windows = city_infer.load_window_coords(manifest_path, complete_only=args.complete_only)
    local_quads_dir = out_dir / "quadrants"
    existing_done = city_infer.scan_done_quadrants(local_quads_dir)
    steps = city_infer.plan_infill_schedule(windows, initial_done=existing_done)
    if not steps:
        print("[colab-remote] 所有目标象限在本地已全部完成，无需启动 Colab。")
        return 0

    uncond = sum(s.unconditioned_seams for s in steps)
    print(
        f"[colab-remote] 计划推理: scale={scale}, windows={len(windows)}, "
        f"steps={len(steps)}, unconditioned_seams={uncond}",
        flush=True,
    )
    if uncond > 0 and not args.allow_unconditioned:
        raise ColabMCPError(f"排程存在 {uncond} 条未条件化接缝，中止运行（如需强行执行请加 --allow-unconditioned）")

    stage_schedule = out_dir / "schedule-remote.json"
    stage_schedule.parent.mkdir(parents=True, exist_ok=True)
    stage_schedule.write_text(json.dumps({"steps": [asdict(s) for s in steps]}, indent=2) + "\n", encoding="utf-8")

    needed_ctx = sorted(city_infer.required_context_quadrants(steps))
    needed_wins = sorted({(qx // 2, qy // 2) for s in steps for qx, qy in s.todo_quads})
    entries: list[tuple[Path, str]] = [
        (REPO_ROOT / "scripts" / "train" / "city_infer.py", "scripts/train/city_infer.py"),
        (REPO_ROOT / "scripts" / "train" / "colab_infer.py", "scripts/train/colab_infer.py"),
        (REPO_ROOT / "scripts" / "train" / "make_config.py", "scripts/train/make_config.py"),
        (manifest_path, "city/manifest.json"),
        (stage_schedule, "out/schedule-remote.json"),
        (lora_path, f"lora/{lora_path.name}"),
    ]
    for c, r in needed_wins:
        wid = city_infer.window_id(c, r)
        p = city_dir / "windows" / wid / input_name
        if not p.is_file():
            raise FileNotFoundError(f"缺少待推理窗口输入文件: {p}")
        entries.append((p, f"city/windows/{wid}/{input_name}"))
    for qx, qy in needed_ctx:
        qname = city_infer.quad_filename(qx, qy)
        p = local_quads_dir / qname
        if not p.is_file():
            raise FileNotFoundError(f"缺少边界上下文象限: {p}")
        entries.append((p, f"out/quadrants/{qname}"))

    total_mb = sum(p.stat().st_size for p, _ in entries) / (1024 * 1024)
    print(
        f"[colab-remote] 待上传清单: {len(needed_wins)} 窗口 + {len(needed_ctx)} 边界象限 + LoRA "
        f"(共 {len(entries)} 文件, {total_mb:.1f} MB)",
        flush=True,
    )

    client = ColabMCPClient(gcp_project=args.gcp_project)
    hardwares = [h.strip().upper() for h in args.hardware.split(",") if h.strip()]
    rt = ensure_runtime(client, args.name, hardwares)
    rt_name = str(rt.get("name") or f"runtimes/{normalize_runtime_id(args.name)}")
    session_name = runtime_short_name(rt) or normalize_runtime_id(args.name)
    write_colab_session(session_name, rt)

    try:
        setup_remote_env(session_name, read_env_value("HF_TOKEN"))

        print(f"[colab-remote] 正在通过 SSH 流式上传 {total_mb:.1f} MB ...", flush=True)
        t_up = time.time()
        sent = stream_upload_entries(session_name, entries, REMOTE_WORK)
        print(f"[colab-remote] 上传完成: {sent / (1024 * 1024):.1f} MB ({time.time() - t_up:.1f}s)", flush=True)

        limit_flag = f"--limit {args.limit}" if args.limit else ""
        complete_flag = "--complete-only" if args.complete_only else ""
        launch = f"""set -euo pipefail
cd {REMOTE_WORK}
cat > {REMOTE_WORK}/run_infer.sh <<'RUNSH'
#!/usr/bin/env bash
set -euo pipefail
cd {REMOTE_WORK}
if [ -f {REMOTE_WORK}/.hf_token ]; then
  export HF_TOKEN="$(cat {REMOTE_WORK}/.hf_token)"
fi
export PYTHONPATH={REMOTE_WORK}
export PYTHONUNBUFFERED=1
rc=0
python3 -m scripts.train.city_infer \\
  --city-dir {REMOTE_WORK}/city \\
  --out-dir {REMOTE_WORK}/out \\
  --lora {REMOTE_WORK}/lora/{shlex.quote(lora_path.name)} \\
  --scale {shlex.quote(scale)} \\
  --schedule {REMOTE_WORK}/out/schedule-remote.json \\
  --preview-every {args.preview_every} \\
  {complete_flag} {limit_flag} || rc=$?
echo "$rc" > {REMOTE_WORK}/infer.rc
exit "$rc"
RUNSH
chmod +x {REMOTE_WORK}/run_infer.sh
rm -f {REMOTE_WORK}/infer.rc {REMOTE_WORK}/infer.log
setsid {REMOTE_WORK}/run_infer.sh > {REMOTE_WORK}/infer.log 2>&1 < /dev/null &
echo $! > {REMOTE_WORK}/infer.pid
sleep 1
cat {REMOTE_WORK}/infer.pid
"""
        pid = run_remote_bash(session_name, launch, timeout=60).stdout.strip().splitlines()[-1]
        print(f"[colab-remote] 远端推理已启动 (PID={pid}, session={session_name})", flush=True)

        target_quads = {q for s in steps for q in s.todo_quads}
        last_log_line = ""
        consecutive_errors = 0
        last_token_refresh = time.monotonic()
        while True:
            time.sleep(args.poll_interval)
            if time.monotonic() - last_token_refresh >= 1800:
                try:
                    _refresh_runtime_session(client, session_name, rt_name)
                    last_token_refresh = time.monotonic()
                except Exception as exc:
                    print(f"[colab-remote] 刷新 runtime token 警告: {exc}", flush=True)
            try:
                alive_res = run_remote_bash(
                    session_name,
                    f"pid=$(cat {REMOTE_WORK}/infer.pid 2>/dev/null || echo ''); "
                    f"if [ -n \"$pid\" ] && kill -0 \"$pid\" 2>/dev/null; then echo ALIVE; else echo DONE; fi; "
                    f"echo '---LOG---'; tail -n 5 {REMOTE_WORK}/infer.log 2>/dev/null || true",
                    timeout=60,
                )
                consecutive_errors = 0
                parts = alive_res.stdout.split("---LOG---", 1)
                state = parts[0].strip()
                log_tail = parts[1].strip() if len(parts) > 1 else ""
                if log_tail and log_tail != last_log_line:
                    for line in log_tail.splitlines():
                        print(f"  [infer] {line}", flush=True)
                    last_log_line = log_tail

                pulled = pull_new_quadrants(session_name, f"{REMOTE_WORK}/out/quadrants", local_quads_dir)
                done_now = sum(1 for q in target_quads if (local_quads_dir / city_infer.quad_filename(*q)).is_file())
                if pulled > 0 or state != "ALIVE":
                    print(
                        f"[colab-remote] 本地已同步 +{pulled} 象限 (本批进度 {done_now}/{len(target_quads)})",
                        flush=True,
                    )

                if state != "ALIVE":
                    rc_text = run_remote_bash(
                        session_name, f"cat {REMOTE_WORK}/infer.rc 2>/dev/null || echo -1", timeout=30
                    ).stdout.strip()
                    print(f"[colab-remote] 远端进程已结束 (rc={rc_text})", flush=True)
                    if rc_text != "0":
                        full_tail = run_remote_bash(
                            session_name, f"tail -n 40 {REMOTE_WORK}/infer.log 2>/dev/null || true", timeout=30
                        ).stdout
                        raise ColabMCPError(f"远端推理异常退出 (rc={rc_text}):\n{full_tail}")
                    break

                try:
                    kernel_keepalive(session_name)
                except Exception as exc:
                    print(f"[colab-remote] keepalive 警告（不影响远端任务）: {exc}", flush=True)
            except (ColabMCPError, subprocess.TimeoutExpired) as exc:
                if "远端推理异常退出" in str(exc):
                    raise
                consecutive_errors += 1
                print(
                    f"[colab-remote] 轮询第 {consecutive_errors}/5 次异常，刷新会话后重试: {exc}",
                    file=sys.stderr,
                    flush=True,
                )
                try:
                    if _refresh_runtime_session(client, session_name, rt_name):
                        last_token_refresh = time.monotonic()
                except Exception:
                    pass
                if consecutive_errors >= 5:
                    raise
                time.sleep(15)

        done_final = sum(1 for q in target_quads if (local_quads_dir / city_infer.quad_filename(*q)).is_file())
        print(f"[colab-remote] 本批完成！已落盘 {done_final}/{len(target_quads)} 个新象限到 {local_quads_dir}", flush=True)
        return 0
    finally:
        if not args.keep_runtime:
            print(f"[colab-remote] 正在销毁 Colab 实例 '{session_name}' ({rt_name}) ...", flush=True)
            try:
                client.delete_runtime(rt_name, allow_missing=True)
                remove_colab_session(session_name)
                remaining = client.list_runtimes()
                print(f"[colab-remote] 实例已销毁，当前活跃实例数: {len(remaining)}", flush=True)
            except Exception as exc:
                print(f"[colab-remote] 警告：销毁实例失败 ({exc})，请手工运行 colab sessions 检查！", file=sys.stderr, flush=True)


def stop_command(args: argparse.Namespace) -> int:
    client = ColabMCPClient(gcp_project=args.gcp_project)
    runtimes = client.list_runtimes()
    if not runtimes:
        print("[colab-remote] 当前无活跃 Colab 实例。")
        return 0
    rid = normalize_runtime_id(args.name) if args.name else None
    for rt in runtimes:
        short = runtime_short_name(rt)
        if rid is None or short == rid or short.startswith(f"{rid}-"):
            rt_name = str(rt.get("name") or f"runtimes/{short}")
            print(f"[colab-remote] 销毁实例 '{short}' ({rt_name}) ...", flush=True)
            client.delete_runtime(rt_name, allow_missing=True)
            remove_colab_session(short)
    print(f"[colab-remote] 剩余活跃实例数: {len(client.list_runtimes())}", flush=True)
    return 0


def status_command(args: argparse.Namespace) -> int:
    client = ColabMCPClient(gcp_project=args.gcp_project)
    print(json.dumps(client.list_runtimes(), ensure_ascii=False, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Colab Remote MCP + SSH automation for city_infer.")
    p.add_argument("--gcp-project", default=None, help=f"GCP quota project (default: {DEFAULT_GCP_PROJECT})")
    sub = p.add_subparsers(dest="cmd", required=True)

    p_run = sub.add_parser("run-infer", help="Provision GPU, upload minimal inputs, run city_infer, sync & teardown.")
    p_run.add_argument("--city-dir", type=Path, required=True)
    p_run.add_argument("--out-dir", type=Path, required=True)
    p_run.add_argument("--lora", type=Path, required=True)
    p_run.add_argument("--scale", choices=("coarse", "fine"), default=None)
    p_run.add_argument("--complete-only", action="store_true")
    p_run.add_argument("--hardware", default="A100", help="Comma-separated GPU priority, e.g. A100 or A100,L4")
    p_run.add_argument("--name", default="beijing-fine-infer")
    p_run.add_argument("--poll-interval", type=int, default=180, help="Seconds between progress/sync polls")
    p_run.add_argument("--preview-every", type=int, default=25)
    p_run.add_argument("--limit", type=int, default=None, help="Optional cap on steps (for smoke tests)")
    p_run.add_argument("--keep-runtime", action="store_true", help="Do not delete runtime on exit")
    p_run.add_argument("--allow-unconditioned", action="store_true")

    p_stop = sub.add_parser("stop", help="Delete active MCP runtime(s).")
    p_stop.add_argument("--name", default=None, help="Runtime name filter (default: delete all)")

    sub.add_parser("status", help="List active MCP runtimes.")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.cmd == "run-infer":
        return run_infer_command(args)
    if args.cmd == "stop":
        return stop_command(args)
    return status_command(args)


if __name__ == "__main__":
    raise SystemExit(main())
