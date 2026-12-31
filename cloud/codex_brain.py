"""Codex command hook. Keep beside claude_brain_relay.py for its disk queue.
Hook schemas: openai/codex cfbdbdcc4a6308425c91e70d30fca332f1bdd530.
"""
import http.client
import json
import os
import re
import subprocess
import sys
import threading
import time

import claude_brain_relay as relay

DIRECT = ("SessionStart", "SessionEnd", "UserPromptSubmit", "PreToolUse", "PostToolUse",
          "PermissionRequest", "SubagentStart", "SubagentStop", "Stop", "Interrupt", "PreCompact")
LOCAL = "http://127.0.0.1:7878"


def edits(patch):
    """Only count explicit diff lines. Deletes don't carry the former file."""
    files = {}
    name = None
    for line in patch.splitlines():
        header = re.fullmatch(r"\*\*\* (?:Add|Update|Delete) File: (.+)", line)
        if header:
            name = header[1]
            files.setdefault(name, ([], []))
        elif name and line.startswith("*** Move to: "):
            target = line[13:]
            files[target] = files.pop(name)
            name = target
        elif name and line.startswith(("+", "-")):
            files[name][line[0] == "+"].append(line[1:] + "\n")
        elif line == "*** End Patch":
            for path, (old, new) in files.items():
                yield dict(file_path=path, old_string="".join(old), new_string="".join(new))
            return


def events(h):
    kind = h["hook_event_name"]
    if not isinstance(h["session_id"], str) or not h["session_id"]:
        return
    base = {k: h[k] for k in ("session_id", "cwd", "agent_id", "agent_type", "model") if h.get(k)}
    base["ai"] = "chatgpt"
    if kind == "PostModelRequest":
        u = h.get("token_usage")
        if u:
            cached = u.get("cached_input_tokens", 0)
            yield dict(base, hook_event_name="Usage", message_id=h.get("response_id") or h["request_id"],
                       input=u["input_tokens"] - cached, cache_read=cached, output=u["output_tokens"],
                       think=u.get("reasoning_output_tokens", 0))
        return
    if kind not in DIRECT:
        return
    event = dict(base, hook_event_name=kind)
    for key in ("prompt", "tool_name", "tool_input", "tool_response", "tool_use_id",
                "last_assistant_message", "source", "reason", "trigger"):
        if key in h:
            event[key] = h[key]
    if event.get("tool_name") == "apply_patch" and kind in ("PreToolUse", "PostToolUse"):
        for i, change in enumerate(edits(h["tool_input"]["command"])):
            yield dict(event, tool_name="Edit", tool_input=change, tool_use_id=f"{h['tool_use_id']}:{i}")
        return
    if event.get("tool_name") == "spawn_agent":
        event["tool_name"] = "Agent"
        args = event.get("tool_input") or {}
        event["tool_input"] = dict(args, prompt=args.get("message", ""), subagent_type=args.get("agent_type", ""))
    text = event.get("last_assistant_message")
    if kind in ("Stop", "SubagentStop") and text and text.strip():
        yield dict(base, hook_event_name="Typed", text=text.strip(), words=len(text.split()),
                   chars=len(text), preview=" ".join(text.split())[:60])
    yield event


def git_event(h):
    """Only the checkout identity part of the Claude hook, within one shared deadline."""
    cwd = h.get("cwd")
    if not cwd:
        return None
    deadline = time.monotonic() + .32

    def run(*args):
        left = deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError
        result = subprocess.run(["git", *args], cwd=cwd, stdin=subprocess.DEVNULL,
                                capture_output=True, text=True, timeout=left,
                                env=dict(os.environ, GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0"))
        return result.stdout.strip() if result.returncode == 0 else ""

    try:
        top = run("rev-parse", "--show-toplevel")
        if not top:
            return None
        # NUL separates entries so a multiline config value cannot become a second remote.
        config = run("config", "-z", "--get-regexp", r"^remote\..*\.url$")
        urls = dict(item.split("\n", 1) for item in config.split("\0") if "\n" in item)
        url = urls.get("remote.origin.url") or next(iter(urls.values()), "")
        if "\n" in url or "\r" in url:
            return None
        repo = relay.repo_name(url)
        if not repo:
            roots = sorted(run("rev-list", "--max-parents=0", "HEAD").split())
            repo = "root:" + roots[0] if roots else None
        event = dict(hook_event_name="Git", session_id=h["session_id"], ai="chatgpt", top=top)
        if repo:
            event["repo"] = repo
        branch = run("rev-parse", "--abbrev-ref", "HEAD")
        if branch:
            event["branch"] = branch
        return event
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def collect(line):
    conn = http.client.HTTPConnection("127.0.0.1", 7878, timeout=0.5)
    try:
        conn.request("POST", "/event", json.dumps(json.loads(line)["event"]),
                     {"Content-Type": "application/json"})
        response = conn.getresponse()
        return response.status == 200 and response.read(128).strip() == b"{}"
    finally:
        conn.close()


def send_lock(spool):
    path = spool.path("send.lock")
    if os.name != "nt":
        return relay.lock(path, 1.5, spool.sent)
    # Windows has no flock. Serialize drainers so a retry can immediately
    # deliver older events before its own. Closing the descriptor releases it.
    import msvcrt
    fd = os.open(path, os.O_CREAT | os.O_RDWR, 0o600)
    while relay.left(1.5) > 0:
        try:
            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
            return fd
        except OSError:
            if spool.sent():
                break
            time.sleep(0.03)
    os.close(fd)
    return None


def main():
    url = (os.getenv("CODEX_BRAIN_RELAY") or LOCAL).rstrip("/")
    if not url.startswith(("https://", "http://127.0.0.1:")):
        return
    h = json.load(sys.stdin.buffer)
    rows = [{"ts": time.time(), "event": e} for e in events(h)]
    if not rows:
        return
    spool = relay.Spool(relay.session_dir("codex-" + h["session_id"], url))
    if h["hook_event_name"] in ("SessionStart", "UserPromptSubmit", "Stop"):
        git = git_event(h)
        if git:
            rows.append({"ts": time.time(), "event": git})
    if not spool.add(rows, time.time_ns()):
        return
    local = url == LOCAL
    key = os.getenv("CLAUDE_BRAIN_KEY") if url.startswith("https://") else None
    lock = send_lock(spool)
    if lock is None:
        return
    try:
        while relay.left(1.7) > 0.1:
            lines, parts = spool.batch(relay.POST_BYTES, 1 if local else relay.POST_ITEMS, lock != relay.NO_LOCK)
            if not lines:
                break
            if local:
                ok = collect(lines[0])
            else:
                ok = relay.ask(url, key, b"[" + b",".join(lines) + b"]", 1)[0] == "ok"
            if not ok:
                break
            spool.forget(parts)
    finally:
        relay.unlock(lock)


if __name__ == "__main__":
    guard = threading.Timer(2, os._exit, (0,))
    guard.daemon = True
    guard.start()
    try:
        main()
    except Exception:
        pass
