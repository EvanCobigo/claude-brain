#!/usr/bin/env python3
"""claude-brain cloud hook.

Claude Code runs this for each hook event. It forwards the event, plus any new
token usage from the session transcripts, to a claude-brain relay, so a cloud
session can be watched from a phone or the claude-brain terminal app.

Usage (from .claude/settings.json):  python3 claude_brain_relay.py <relay-url>

Auth: either add a network secret for the relay's host on the cloud
environment (recommended: the key never enters the session), or set
CLAUDE_BRAIN_KEY in the environment's variables.

By default it only runs in cloud sessions (CLAUDE_CODE_REMOTE=true).
Set CLAUDE_BRAIN_LOCAL=1 to also forward local sessions.
Any failure is silent: watching must never get in Claude's way.

Nothing is lost when the relay can't be reached. Each run first writes its events to a small spool on disk (a
private folder in the temp directory, one per session and relay), then one run at a time sends the spool, oldest
first, and removes what the relay has stored. What is left goes first at the next hook event, with its original
timestamps. The spool holds at most 8 MB and 3 days per session; beyond that the oldest events are dropped.
The key is never written there. A run ends within 12.5 s (the hooks are async, with a timeout of 15 s).

An event is sent twice only when the relay stored it but its answer got lost. So after a failure the relay is
first asked with an empty POST, which stores nothing, and gets the events once it answers again.
"""

import glob
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
import zlib
from datetime import datetime

MAX_STR = 2000

# The relay's limits: 1,000,000 bytes and 5,000 events a POST, 64,000 characters an event. Stay well under them.
POST_BYTES = 900_000
POST_ITEMS = 4000
EVENT_CHARS = 60_000

# The spool, per session.
SPOOL_BYTES = 8_000_000
SPOOL_FILES = 4000
SPOOL_AGE = 3 * 24 * 3600
FOLDER_AGE = 7 * 24 * 3600  # a session's folder is removed this long after its last hook

# New transcript lines taken in one go; the rest follows once these are sent.
READ_ITEMS = 4000
READ_BYTES = 2_000_000

# Seconds since the start of this run by which each step is over. The hooks' timeout is 15 s.
READ_BY = 4.0
GIT_BY = 6.0
SEND_BY = 11.0
EXIT_BY = 12.5
POST_SECONDS = 8.0  # one POST
POST_MIN = 1.5  # don't start one with less time left: a POST cut short may arrive twice

STARTED = time.monotonic()


def left(by):
    return STARTED + by - time.monotonic()


def shrink(v, size=MAX_STR, items=200, breaks=None):
    """Cut long strings but keep their line count, so +/- line stats survive (`breaks` caps the added line ends)."""
    if isinstance(v, str):
        if len(v) <= size:
            return v
        n = v.count("\n", size)
        return v[:size] + "\n" * (n if breaks is None else min(n, breaks))
    if isinstance(v, list):
        return [shrink(x, size, items, breaks) for x in v[:items]]
    if isinstance(v, dict):
        return {k: shrink(x, size, items, breaks) for k, x in v.items()}
    return v


def scalars(d):
    """The short plain values of a dict. Longer ones are left out, not cut: half a path is another path."""
    keep = [(k, v) for k, v in d.items() if v is None or isinstance(v, (bool, int, float)) or (isinstance(v, str) and len(v) <= 500)]
    return dict(keep[:40])


def encode(item):
    """One event as a line of JSON, made smaller if the relay would skip it for its size. None if it can't be sent."""
    for step in range(4):
        try:
            ev = item["event"]
            if step == 1:
                ev = shrink(ev, 500, 40, 4000)
            elif step == 2:
                ev = shrink(ev, 300, 10, 500)
            elif step == 3:
                ev = dict(scalars(ev), **{k: scalars(v) for k, v in ev.items() if k in ("tool_input", "tool_response") and isinstance(v, dict)})
            out = dict(item, event=ev)
            try:
                text = json.dumps(out, separators=(",", ":"), allow_nan=False)
            except ValueError:  # NaN and Infinity are not JSON: the relay would refuse the whole POST
                out = json.loads(json.dumps(out), parse_constant=lambda c: None)
                text = json.dumps(out, separators=(",", ":"))
            # the relay counts characters as JavaScript does (UTF-16 units, without \u escapes)
            if len(text) <= EVENT_CHARS or len(json.dumps(out, ensure_ascii=False, separators=(",", ":")).encode("utf-16-le", "surrogatepass")) // 2 <= EVENT_CHARS:
                return text.encode()
        except Exception:
            continue
    return None


# ---------- files: in a private folder, never through a symlink


def own_dir(path):
    """True if `path` is, or now becomes, a real directory that only this user can use."""
    try:
        try:
            os.mkdir(path, 0o700)
        except FileExistsError:
            pass
        st = os.lstat(path)
        if not stat.S_ISDIR(st.st_mode) or (hasattr(os, "getuid") and st.st_uid != os.getuid()):
            return False
        if hasattr(os, "getuid") and st.st_mode & 0o077:
            os.chmod(path, 0o700)
        return True
    except OSError:
        return False


def session_dir(session, relay):
    """The folder of this session and relay, or None. The home directory is used if someone else has taken the
    name in the temp directory."""
    who = str(os.getuid()) if hasattr(os, "getuid") else "user"
    name = "%s-%08x" % (re.sub(r"[^\w-]", "_", str(session or "x"))[:100], zlib.crc32(relay.encode("utf-8", "replace")))
    for root in (os.path.join(tempfile.gettempdir(), "claude-brain-" + who), os.path.join(os.path.expanduser("~"), ".claude-brain-hook")):
        if not own_dir(root):
            continue
        path = os.path.join(root, name)
        fresh = not os.path.lexists(path)
        if not own_dir(path):
            try:  # a file or a link where the folder should be
                os.unlink(path)
            except OSError:
                continue
            if not own_dir(path):
                continue
        if fresh:
            sweep(root)
        return path
    return None


def sweep(root):
    """Remove the folders of sessions that ended long ago."""
    try:
        for name in os.listdir(root):
            path = os.path.join(root, name)
            if time.time() - os.lstat(path).st_mtime > FOLDER_AGE:
                shutil.rmtree(path, ignore_errors=True)
    except OSError:
        pass


def read_file(path, most):
    """The bytes of a plain file of this user, or None."""
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0))
    except OSError:
        return None
    try:
        with os.fdopen(fd, "rb") as f:
            st = os.fstat(f.fileno())
            if not stat.S_ISREG(st.st_mode) or st.st_size > most or (hasattr(os, "getuid") and st.st_uid != os.getuid()):
                return None
            return f.read()
    except OSError:
        return None


def write_file(path, data):
    """Write all of it or nothing, readable by this user only (mkstemp makes a new 0600 file, and the rename
    replaces a planted link instead of following it)."""
    tmp = None
    try:
        fd, tmp = tempfile.mkstemp(prefix="tmp-", dir=os.path.dirname(path))
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
        return True
    except OSError:
        if tmp:
            remove(tmp)
        return False


def remove(path):
    try:
        os.unlink(path)
    except OSError:
        pass


def read_json(path):
    try:
        v = json.loads((read_file(path, 4_000_000) or b"").decode())
    except ValueError:
        return {}
    return v if isinstance(v, dict) else {}


NO_LOCK = -1


def lock(path, by, done=None):
    """Take a lock: a file descriptor to close, NO_LOCK where files can't be locked, or None when time is up or
    `done()` says the lock is no longer needed. The system frees it if this process dies. No run holds one lock
    while it waits for another, so they can't block each other."""
    try:
        import fcntl

        fd = os.open(path, os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0), 0o600)
    except (ImportError, OSError):
        return NO_LOCK
    while True:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return fd
        except (BlockingIOError, PermissionError, InterruptedError):
            pass
        except OSError:
            os.close(fd)
            return NO_LOCK
        if left(by) <= 0 or (done and done()):
            os.close(fd)
            return None
        time.sleep(0.03)


def unlock(fd):
    if fd is not None and fd != NO_LOCK:
        os.close(fd)


# ---------- the spool: a few files per hook run, one event per line, named by time so they sort in order

SPOOL_NAME = re.compile(r"^(\d{19})-\d+-\d+\.jsonl$")


class Spool:
    def __init__(self, folder):
        self.dir = folder
        self.id, self.n = os.urandom(8).hex(), 0
        self.mine = []  # files this run wrote
        self.loose = []  # this run's events when the disk can't take them

    def path(self, name):
        return os.path.join(self.dir, name)

    def files(self):
        """[(name, bytes)], oldest first."""
        out = []
        try:
            for name in os.listdir(self.dir) if self.dir else ():
                if SPOOL_NAME.match(name):
                    try:
                        out.append((name, os.lstat(self.path(name)).st_size))
                    except OSError:  # sent by another run meanwhile
                        pass
        except OSError:
            pass
        return sorted(out)

    def lines(self, items):
        # The relay ignores "id" today. It is there so that a relay can tell an event it already has from a new one.
        self.n += len(items)
        return [x for x in (encode(dict(it, id="%s-%d" % (self.id, self.n - i))) for i, it in enumerate(items)) if x]

    def add(self, items, at):
        """Write events to the spool, in the order of `at` (ns). False if the disk can't take them."""
        lines = self.lines(items)
        if not lines:
            return True
        if not self.dir:
            return False
        name = "%019d-%07d-%03d.jsonl" % (at, os.getpid(), len(self.mine))
        if not write_file(self.path(name), b"\n".join(lines) + b"\n"):
            return False
        self.mine.append(name)
        self.trim()
        return True

    def trim(self):
        """Keep the spool within its bounds: the oldest go first."""
        files = self.files()
        total, count, now = sum(n for _, n in files), len(files), time.time()
        for name, n in files:
            if total <= SPOOL_BYTES and count <= SPOOL_FILES and now - int(name[:19]) / 1e9 <= SPOOL_AGE:
                break
            remove(self.path(name))
            total -= n
            count -= 1

    def sent(self):
        """True once another run has sent everything this one wrote."""
        return not self.loose and not any(os.path.exists(self.path(n)) for n in self.mine)

    def load(self, name):
        """The good lines of a spool file. A damaged line is left out, a file that is no use is removed."""
        out = []
        for raw in (read_file(self.path(name), SPOOL_BYTES * 2) or b"").splitlines():
            try:
                item = json.loads(raw.decode("ascii"))
                if isinstance(item["event"], dict) and len(raw) < POST_BYTES:
                    out.append(raw)
            except Exception:
                pass
        if not out:
            remove(self.path(name))
        return out

    def batch(self, most_bytes, most_items, locked):
        """The oldest events that fit in one POST: (lines, [(file, lines left in it)])."""
        lines, parts, size = [], [], 2
        # without locks another run may be sending its own file right now: leave it unless that run is long over
        names = [n for n, _ in self.files() if locked or n in self.mine or time.time() - int(n[:19]) / 1e9 > 20]
        for name in names + [None]:
            have, n = self.load(name) if name else self.loose, 0
            while n < len(have) and len(lines) < most_items and (size + len(have[n]) + 1 <= most_bytes or not lines):
                lines.append(have[n])
                size += len(have[n]) + 1
                n += 1
            if n:
                parts.append((name, have[n:]))
            if n < len(have):
                break
        return lines, parts

    def forget(self, parts):
        """These were stored by the relay, or will never be."""
        for name, rest in parts:
            if name is None:
                self.loose = rest
            elif not rest or not write_file(self.path(name), b"\n".join(rest) + b"\n"):
                remove(self.path(name))


# ---------- sending


def ask(url, key, body, seconds):
    """One POST: (what came of it, seconds the relay asks to wait).

    ok: stored · big: 413 · bad: 400 · down: no connection, 5xx, 408, 425 · busy: 429 ·
    refused: 401, 403 and any other answer that is not the relay's (its address or the network settings are wrong)"""
    import urllib.error
    import urllib.request

    class Stay(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):  # following one would turn the POST into a GET, and give the key to another host
            return None

    headers = {"Content-Type": "application/json", "User-Agent": "claude-brain-hook"}
    if key:
        headers["Authorization"] = "Bearer " + key
    req = urllib.request.Request(url + "/event", data=body, headers=headers, method="POST")
    try:
        with urllib.request.build_opener(Stay).open(req, timeout=seconds) as r:
            answer = r.read(100_000)
    except urllib.error.HTTPError as e:
        try:
            wait = max(0.0, float(e.headers.get("Retry-After") or 0))
        except (TypeError, ValueError):
            wait = 0.0
        if e.code in (400, 413):
            return ("big" if e.code == 413 else "bad"), 0
        if e.code == 429:
            return "busy", wait
        return ("down" if e.code >= 500 or e.code in (408, 425) else "refused"), wait
    except Exception as e:  # a proxy that doesn't allow the host says so before there is a connection
        return ("refused" if re.search(r"Tunnel connection failed: 4(?!29|08)", str(e)) else "down"), 0
    try:
        return ("ok" if "stored" in json.loads(answer.decode()) else "refused"), 0
    except (ValueError, TypeError):
        return "refused", 0  # some other page answered, such as a login


def post(url, key, lines, seconds):
    """ask() in a thread, because urllib's timeout covers neither a slow name lookup nor an answer that trickles in."""
    out = []

    def run():
        try:
            out.append(ask(url, key, b"[" + b",".join(lines) + b"]", seconds))
        except Exception:
            out.append(("down", 0))

    t = threading.Thread(target=run, daemon=True)
    t.start()
    t.join(seconds)
    return out[0] if out else ("slow", 0)


def drain(spool, url, key, last):
    """Send the spool, oldest first. One run per session does this at a time; the others wait until it has sent
    theirs too, or take over. True when everything was sent. `last`: a turn ends, so another hook may be long in
    coming, and it is worth trying a relay that was down a moment ago."""
    held = lock(spool.path("send.lock"), SEND_BY, spool.sent) if spool.dir else NO_LOCK
    if held is None:
        return spool.sent()
    try:
        return send_all(spool, url, key, last, held != NO_LOCK)
    finally:
        unlock(held)


def send_all(spool, url, key, last, locked):
    state_path = spool.path("state.json") if spool.dir else None
    st = read_json(state_path) if state_path else {}

    def num(k, d):
        return st[k] if isinstance(st.get(k), (int, float)) else d

    fails, again, why = int(num("fails", 0)), num("next", 0), st.get("why")
    most, stuck = min(POST_ITEMS, max(1, int(num("most", POST_ITEMS)))), int(num("stuck", 0))
    if 0 < again - time.time() < 700 and not (last and why == "down"):
        return False
    known, size = fails > 0, POST_BYTES
    ping, answered = known, False
    pauses = [] if known else [0.4, 1.2]  # a hiccup is sat out here; a relay known to be down gets one try per run

    while True:
        lines, parts = spool.batch(size, most, locked)
        if not lines:
            if st and state_path:
                remove(state_path)
            return True
        if left(SEND_BY) < POST_MIN:
            return False
        if ping:
            what, wait = post(url, key, [], min(4.0, left(SEND_BY)))
            if what == "ok":
                ping, answered = False, True
                continue
        else:
            what, wait = post(url, key, lines, min(POST_SECONDS, left(SEND_BY)))
            if what in ("ok", "bad"):  # a 400 will not get better by asking again
                spool.forget(parts)
                if what == "ok":
                    answered, fails, stuck, most = False, 0, 0, min(POST_ITEMS, most * 8)
                continue
            if what == "big":
                if len(lines) == 1:
                    spool.forget(parts)
                else:
                    size = max(3, sum(map(len, lines)) // 2)
                continue
            if answered and what in ("down", "slow"):
                # it answers, but not to these events: fewer next time, and one that never gets through is dropped
                stuck += 1
                if stuck >= 5 and len(lines) == 1:
                    spool.forget(parts)
                    stuck = 0
                most, answered = max(1, len(lines) // 8), False
            if what == "down" and pauses:
                ping = True
        if what == "down" and pauses and wait <= pauses[0] and left(SEND_BY) > pauses[0] + POST_MIN:
            time.sleep(pauses.pop(0))
            continue
        fails += 1
        if what == "refused":  # a wrong key or a blocked host: someone has to change a setting first
            pause = min(300, 60 * 2 ** min(fails - 1, 9))
        else:
            pause = min(60, 2 ** min(fails, 9))
        st = {"fails": fails, "next": time.time() + min(600, max(pause, wait)), "why": "down" if what in ("down", "slow") and not wait else what, "most": most, "stuck": stuck}
        if state_path:
            write_file(state_path, json.dumps(st).encode())
        return False


# ---------- what is sent


def parse_ts(s):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except Exception:
        return time.time()


def usage_event(line, session, agent):
    if line.get("type") != "assistant":
        return None
    msg = line.get("message") or {}
    u = msg.get("usage")
    if not isinstance(u, dict):
        return None
    cc = u.get("cache_creation")
    if isinstance(cc, dict):
        w5 = cc.get("ephemeral_5m_input_tokens", 0) or 0
        w1 = cc.get("ephemeral_1h_input_tokens", 0) or 0
    else:
        w5, w1 = u.get("cache_creation_input_tokens", 0) or 0, 0
    requested = line.get("requestedModel") or ""
    ev = {
        "hook_event_name": "Usage",
        "session_id": session,
        "think": thinking_tokens(msg),
        # the 1M window's "[1m]" suffix is only on the requested model
        "model": requested if requested.lower().endswith("[1m]") else msg.get("model", ""),
        "message_id": msg.get("id") or line.get("uuid", ""),
        "input": u.get("input_tokens", 0) or 0,
        "output": u.get("output_tokens", 0) or 0,
        "cache_write_5m": w5,
        "cache_write_1h": w1,
        "cache_read": u.get("cache_read_input_tokens", 0) or 0,
    }
    if agent:
        ev["agent_id"] = agent
    return {"ts": parse_ts(line.get("timestamp", "")), "event": ev}


def thinking_tokens(msg):
    """Thinking tokens of one model call: the count Claude Code writes into the usage block, else an
    estimate (thinking text at ~4 characters a token, or the output the visible text doesn't explain)."""
    u = msg.get("usage") or {}
    details = u.get("output_tokens_details")
    if isinstance(details, dict) and isinstance(details.get("thinking_tokens"), int):
        return details["thinking_tokens"]
    blocks = msg.get("content")
    if not isinstance(blocks, list):
        return 0
    seen, think, visible = False, 0, 0
    for b in blocks:
        if not isinstance(b, dict):
            continue
        t = b.get("type")
        if t == "thinking":
            seen = True
            think += len(b.get("thinking") or "")
        elif t == "redacted_thinking":
            seen = True
        elif t == "text":
            visible += len(b.get("text") or "")
        elif t == "tool_use":
            visible += len(json.dumps(b.get("input")))
    if not seen:
        return 0
    return think // 4 if think else max(0, (u.get("output_tokens") or 0) - visible // 4)


MAX_TYPED = 16000


def typed_events(line, session, fresh_only):
    """Each block of text Claude wrote in a main-transcript line: its full words go to the relay, at the
    moment they landed. `fresh_only`: a transcript read for the first time is history, so only the last
    couple of minutes count."""
    if line.get("type") != "assistant" or line.get("isSidechain"):
        return []
    ts = parse_ts(line.get("timestamp", ""))
    if fresh_only and time.time() - ts > 120:
        return []
    out = []
    content = (line.get("message") or {}).get("content")
    for b in content if isinstance(content, list) else []:
        text = b.get("text") if isinstance(b, dict) and b.get("type") == "text" else None
        if isinstance(text, str) and text.strip():
            full = text.strip()[:MAX_TYPED]
            out.append({"ts": ts, "event": {"hook_event_name": "Typed", "session_id": session, "words": len(text.split()),
                                             "chars": len(text), "preview": " ".join(text.split())[:60], "text": full}})
    return out


def line_text(line):
    content = (line.get("message") or {}).get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and isinstance(b.get("text"), str))
    return ""


def limit_event(line, session):
    """A usage-limit message ("5-hour limit reached ∙ resets 4:20 PM"): a synthetic assistant line."""
    if line.get("type") != "assistant" or line.get("isSidechain"):
        return None
    msg = line.get("message") or {}
    text = line_text(line)
    low = text.lower()
    if not (line.get("isApiErrorMessage") or msg.get("model") == "<synthetic>"):
        return None
    if "limit" not in low or not any(w in low for w in ("reached", "hit", "resets")):
        return None
    ts = parse_ts(line.get("timestamp", ""))
    if time.time() - ts > 6 * 3600:
        return None
    # The viewer reads the reset time out of the text, in the viewer's local time.
    return {"ts": ts, "event": {"hook_event_name": "Limit", "session_id": session, "text": " ".join(text.split())[:200]}}


def interrupt_event(line, session):
    """You pressed Esc while Claude was writing: Claude Code logs "[Request interrupted by user]".

    No hook fires for that, so it is only seen when the next hook runs (an interrupt during
    a running tool is caught at once by PostToolUseFailure's is_interrupt instead)."""
    if line.get("type") != "user" or line.get("isSidechain"):
        return None
    if not line_text(line).lstrip().startswith("[Request interrupted by user"):
        return None
    ts = parse_ts(line.get("timestamp", ""))
    if time.time() - ts > 600:
        return None
    return {"ts": ts, "event": {"hook_event_name": "Interrupt", "session_id": session}}


def effort_event(line, session):
    """The level from a /effort command or its reply, e.g. <command-args>high</command-args>."""
    if line.get("type") != "user":
        return None
    text = line_text(line)
    if not text.lstrip().startswith(("<command-name>", "<local-command-stdout>")):
        return None
    low = text.lower()
    at = low.find("effort")
    if at < 0:
        return None
    hits = [(m.start(), m.group()) for m in re.finditer(r"xhigh|medium|high|low|max|auto", low[at : at + 120])]
    if not hits:
        return None
    ev = {"hook_event_name": "Effort", "session_id": session, "effort": min(hits)[1]}
    return {"ts": parse_ts(line.get("timestamp", "")), "event": ev}


def repo_name(url):
    """A remote's address as one short name, the same for every way to write it: host/owner/name. Never a user name,
    a password, a token, a port, or anything after ? or #. None when nothing is left to go by."""
    url = re.split(r"[?#]", str(url or "").strip().replace("\\", "/"), maxsplit=1)[0]
    m = re.match(r"([A-Za-z][A-Za-z0-9+.-]+)://(.*)$", url, re.S)
    if m and m.group(1).lower() != "file":
        host, _, path = m.group(2).partition("/")
        while "@" in path.split("/")[0]:  # a password with a slash in it
            host, _, path = path.partition("/")
        host = re.sub(r":\d*$", "", host.rsplit("@", 1)[-1])
    elif not m and re.match(r"[^/]*[^/:]{2,}:(?!/{2})", url):  # user@host:owner/name
        host, _, path = url.rsplit("@", 1)[-1].partition(":")
    else:  # a folder on this computer
        host, path = "file", (m.group(2) if m else url)
    path = re.sub(r"(\.git)?/*$", "", re.sub(r"/+", "/", path).strip("/"), count=1)
    m = re.match(r"git/([^/]+/[^/]+)$", path)
    if m and host in ("127.0.0.1", "localhost"):  # Claude Code on the web reaches GitHub through a door on its own machine
        host, path = "github.com", m.group(1)
    if not host or not path or "@" in host or ":" in host:
        return None
    return (host.lower() + "/" + path)[:200]


WORK_FILES, WORK_CHARS, WORK_TIPS = 300, 20000, 40


def git_work(cwd, branch, last):
    """What git says of the work on this branch, so that the relay can tell when a change is merged or gone: the head, which
    branch tips it holds (`has`) and the default branch holds (`into`), and the paths that differ from the default branch.
    A path has a mark before it: " " committed, "*" not yet, "-" deleted, "=" the default branch has it just like this.
    On the default branch itself, or without one, it is compared with the head first seen here (base "@<commit>").
    Paths, branch names and commit ids only, never a file's content. None when git can't say; `more`: the list was cut."""
    def git(*cmd):
        r = subprocess.run(("git",) + cmd, cwd=cwd, stdin=subprocess.DEVNULL, capture_output=True, timeout=max(0.1, left(GIT_BY)), env=dict(os.environ, GIT_OPTIONAL_LOCKS="0"))
        return r.stdout.decode("utf-8", "replace") if r.returncode == 0 else None

    def refs(*args):
        return [x.split() for x in (git("for-each-ref", *args) or "").splitlines()]

    def tips(of):
        return [x[0] for x in refs("--merged", of, "--sort=-committerdate", "--count=%d" % WORK_TIPS, "--format=%(objectname:short=12)", "refs/heads", "refs/remotes") if x]

    def differ(*cmd):
        out = git("-c", "diff.relative=false", "diff", "--name-status", "-z", "--no-renames", "--ignore-submodules", "--no-ext-diff", *cmd)
        if out is None:
            return None
        out = out.split("\0")
        return dict(zip(out[1::2], out[0::2]))

    at, head = time.time(), (git("rev-parse", "HEAD") or "").strip()
    if not head:
        return None
    known = {x[0]: x[1:] for x in refs("--format=%(refname) %(objectname) %(symref)", "refs/remotes/origin/HEAD", "refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master")}
    points = known.get("refs/remotes/origin/HEAD", [])[1:]
    main = points[0][len("refs/remotes/origin/"):] if points else next((n for n in ("main", "master") if any(k.endswith("/" + n) for k in known)), None)
    ends = sorted(refs("--format=%(objectname) %(refname)", "refs/remotes/origin/" + main, "refs/heads/" + main), key=lambda x: "/heads/" in x[1]) if main else []
    ends = list(dict.fromkeys(x[0] for x in ends))
    start = (git("merge-base", "HEAD", ends[0]) or "").strip() if ends and branch != main else ""
    first = last.setdefault("from", {})
    if start:
        base = main
    else:
        start = first.setdefault(branch, head)
        base = "@" + start[:12]
        while len(first) > 20:
            first.pop(next(iter(first)))
    diff, open_ = differ(start), differ("HEAD")
    if diff is None and start != head and base[0] == "@":  # the history was rewritten and cleaned up: begin again
        start = first[branch] = head
        base, diff = "@" + start[:12], differ(start)
    new = git("ls-files", "--others", "--exclude-standard", "-z", "--full-name", ":/")
    if diff is None or open_ is None or new is None:
        return None
    same = set()
    if base[0] != "@":
        for e in ends:
            d = differ(e)
            if d is None:
                return None
            same |= set(diff) - set(d)
    new = [p for p in new.split("\0") if p]
    marks = [("=" if p in same else "-" if s == "D" and p not in new else "*" if p in open_ else " ") + p for p, s in diff.items()] + ["*" + p for p in new if p not in diff]
    files, size = [], 0
    for m in sorted(marks, key=lambda m: m[0] == "="):
        size += len(m) + 4
        if len(files) >= WORK_FILES or size > WORK_CHARS:
            break
        files.append(m)
    been = [b for b in last.get("been", []) if b != branch]
    there = {x[0].split("/", 2 if x[0].startswith("refs/heads/") else 3)[-1] for x in refs("--format=%(refname)", "refs/heads", "refs/remotes")} if been else set()
    lost = [b for b in been if b not in there]
    last["been"] = (been + [branch])[-20:]
    work = {"head": head[:12], "base": base, "has": tips("HEAD"), "into": list(dict.fromkeys(t for e in ends for t in tips(e)))[:2 * WORK_TIPS], "files": files}
    if len(files) < len(marks):
        work["more"] = True
    if lost:
        work["lost"] = lost
    work["is"] = hashlib.sha1(json.dumps(work, sort_keys=True).encode()).hexdigest()[:12]
    if work["is"] == last.get("is") and at - last.get("is_t", 0) < 600:  # nothing new: the short word for it, and the whole again after a while, in case one never came
        return {"at": at, "is": work["is"]}
    last.update(is_t=at, **{"is": work["is"]})
    return dict(work, at=at)


def git_event(cwd, session, folder, soon=False):
    """Branch, uncommitted files, which repository and checkout it is, what became of the work on the branch, and open PR
    (if `gh` is installed), at most every 20 s, or right away (`soon`) after a command that may have changed the branch."""
    if not folder or not cwd:
        return None
    state_path = os.path.join(folder, "git.json")
    last = read_json(state_path)
    if time.time() - last.get("t", 0) < (2 if soon else 20):
        return None

    def run(*cmd):
        r = subprocess.run(cmd, cwd=cwd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=max(0.1, left(GIT_BY)), env=dict(os.environ, GH_PROMPT_DISABLED="1", GIT_OPTIONAL_LOCKS="0"))
        return r.stdout.strip() if r.returncode == 0 else None

    ev = {"hook_event_name": "Git", "session_id": session}
    try:
        branch = run("git", "rev-parse", "--abbrev-ref", "HEAD")
        if branch is None:
            return None
        ev["branch"] = branch if branch != "HEAD" else "detached " + (run("git", "rev-parse", "--short", "HEAD") or "")
        ev["dirty"] = len((run("git", "status", "--porcelain") or "").splitlines())
        if shutil.which("gh") and time.time() - last.get("pr_t", 0) > 120:
            last["pr_t"] = time.time()  # before asking: a gh that hangs is not asked again at every hook
            num = run("gh", "pr", "view", "--json", "number,state", "-q", 'select(.state=="OPEN") | .number')
            last["pr"] = int(num) if num and num.isdigit() else None
        if last.get("pr"):
            ev["pr"] = last["pr"]
        if last.get("cwd") != cwd:
            last.update(cwd=cwd, repo_t=0, repo=None, top=None)
        if time.time() - last.get("repo_t", 0) > 600:  # again after a while: a remote can be added or renamed. Noted before asking: if it hangs, not again soon
            last["repo_t"] = time.time()
            try:
                last["top"] = run("git", "rev-parse", "--show-toplevel") or last.get("top")
                urls = dict(x.split(None, 1) for x in (run("git", "config", "--get-regexp", r"^remote\..*\.url$") or "").splitlines() if " " in x)
                name = repo_name(urls.get("remote.origin.url") or next(iter(urls.values()), ""))
                if not name and not str(last.get("repo")).startswith("root:"):  # no remote: its first commit is the same in every copy
                    roots = sorted((run("git", "rev-list", "--max-parents=0", "HEAD") or "").split())
                    name = "root:" + roots[0] if roots else None
                last["repo"] = name or last.get("repo")
            except Exception:
                pass
        for k in ("repo", "top"):
            if last.get(k):
                ev[k] = last[k]
        # In a very large checkout that takes long: then not so often. An answer that never came says nothing
        if not ev["branch"].startswith("detached") and time.time() - last.get("work_t", 0) > 30 * last.get("work_s", 0):
            t0 = time.monotonic()
            try:
                work = git_work(cwd, branch, last)
                if work:
                    ev["work"] = work
            except Exception:
                pass
            took = time.monotonic() - t0
            last.update(work_t=time.time(), work_s=took if took > 1 else 0)
    except Exception:
        return None
    finally:
        last["t"] = time.time()
        write_file(state_path, json.dumps(last).encode())
    return {"ts": time.time(), "event": ev}


def news_events(line, session):
    """Claude Code's notices that a background agent or command ended, as it queues them: the task's id, the call that
    started it and how it ended, no words. As a rule SubagentStop or the notice's own prompt hook tells it too; this
    is for when they are missed, or while a long call holds the prompt back."""
    text = line.get("content")
    if line.get("type") != "queue-operation" or line.get("operation") != "enqueue" or not isinstance(text, str):
        return []
    out = []
    while True:  # one message can hold several
        m = re.match(r"\s*<task-notification>\s*(?=<task-id>)", text)
        if not m:
            return out
        text = text[m.end():]
        head = re.split(r"<(?:summary|result|event)>|</task-notification>", text, maxsplit=1)[0]
        got = {k: v for k, v in re.findall(r"<(task-id|tool-use-id|status)>\s*([^<\s]{1,100})", head)}
        if got.get("task-id") and got.get("status"):
            out.append({"ts": parse_ts(line.get("timestamp", "")),
                        "event": {"hook_event_name": "TaskNews", "session_id": session, "task_id": got["task-id"],
                                  "tool_use_id": got.get("tool-use-id", ""), "status": got["status"]}})
        end = text.find("</task-notification>")
        if end < 0:
            return out
        text = text[end + 20:]


def line_events(line, session, forced, history):
    """What one transcript line says: token usage, Claude's words, a limit, an effort level, an interrupt."""
    out = []
    agent = forced
    if agent is None and line.get("isSidechain"):
        agent = line.get("agentId")
    ev = usage_event(line, session, agent)
    if ev:
        out.append(ev)
    if agent is None:
        out += typed_events(line, session, history)
        out += news_events(line, session)
        out += [x for x in (limit_event(line, session), effort_event(line, session), interrupt_event(line, session)) if x]
    return out


def read_new(transcript, session, offsets):
    """Events from the lines appended to the transcript and its subagent transcripts since last time, and whether
    there are more to read. Moves `offsets` on."""
    out, size_out = [], 0
    # where each file ended when it was first seen: the lines before that are history, also when read in parts
    old = offsets.get("|history")
    old = offsets["|history"] = old if isinstance(old, dict) else {}
    files = [(transcript, None)]
    base = os.path.splitext(transcript)[0]
    for p in sorted(glob.glob(os.path.join(glob.escape(base), "subagents", "*.jsonl"))):
        stem = os.path.splitext(os.path.basename(p))[0]
        files.append((p, stem[6:] if stem.startswith("agent-") else stem))
    for path, forced in files:
        try:
            size = os.path.getsize(path)
            if path not in offsets:
                old[path] = size
            pos = offsets.get(path, 0)
            if not isinstance(pos, int) or size < pos:
                pos = 0
            offsets[path] = pos
            if size == pos:
                continue
            with open(path, "rb") as f:
                f.seek(pos)
                while pos < size:
                    if len(out) >= READ_ITEMS or size_out >= READ_BYTES or left(SEND_BY - 4) <= 0:
                        return out, True
                    raw = f.readline()
                    if not raw.endswith(b"\n"):  # still being written
                        break
                    pos += len(raw)
                    try:
                        new = line_events(json.loads(raw), session, forced, pos <= old.get(path, 0))
                    except Exception:
                        new = []
                    out += new
                    size_out += sum(300 + len(x["event"].get("text", "")) for x in new)
                    offsets[path] = pos
            if pos >= old.get(path, 0):
                old.pop(path, None)
        except OSError:
            continue
    return out, False


def collect(spool, transcript, session, by):
    """Spool the new transcript lines, and only then move on in the transcript: if this run is killed in between, or
    the disk is full, the lines are read again. True if there are more lines to read."""
    # with a lot waiting for the relay already, leave the lines in the transcript: they are safe there
    if not transcript or not spool.dir or sum(n for _, n in spool.files()) > SPOOL_BYTES // 2:
        return False
    held = lock(spool.path("read.lock"), by)
    if held is None:
        return False
    try:
        path = spool.path("offsets.json")
        offsets = read_json(path)
        if not offsets:  # the place an older version of this script saved
            offsets = read_json(os.path.join(tempfile.gettempdir(), "claude-brain-relay-%s.json" % (session or "x")))
        before = json.dumps(offsets)
        new, more = read_new(transcript, session, offsets)
        # named by the time now, not by the run's start: another run may have read the lines before these meanwhile
        if not spool.add(new, time.time_ns()):
            return False
        if json.dumps(offsets) != before:
            write_file(path, json.dumps(offsets).encode())
        return more
    except Exception:
        return False
    finally:
        unlock(held)


def settle(transcript):
    """At Stop the last line of text may not be in the transcript yet: wait (this hook runs in the
    background) until the file stops growing, for at most about a second and a half."""
    try:
        last = os.path.getsize(transcript)
        for _ in range(6):
            time.sleep(0.25)
            cur = os.path.getsize(transcript)
            if cur == last:
                break
            last = cur
    except OSError:
        pass


def moves(event):
    """A finished command with git or gh in it: it may have changed the branch, merged it or taken a change back."""
    x = event.get("tool_input")
    return event.get("tool_name") == "Bash" and isinstance(x, dict) and re.search(r"\b(git|gh)\b", str(x.get("command"))) is not None


def main():
    if os.environ.get("CLAUDE_CODE_REMOTE") != "true" and os.environ.get("CLAUDE_BRAIN_LOCAL") != "1":
        return
    relay = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("CLAUDE_BRAIN_RELAY", "")).rstrip("/")
    if not relay.startswith("https://") and not relay.startswith("http://"):
        return
    event = json.loads(sys.stdin.buffer.read().decode("utf-8", "replace") or "{}")
    if not isinstance(event, dict):
        return
    kind, session, transcript = event.get("hook_event_name"), event.get("session_id", ""), event.get("transcript_path")
    folder = session_dir(session, relay)
    spool = Spool(folder)
    own, at = [{"ts": time.time(), "event": shrink(event)}], time.time_ns()
    if transcript and kind == "Stop":
        settle(transcript)
    if not spool.add(own, at):
        spool.loose = spool.lines(own)
    more = collect(spool, transcript, session, READ_BY)
    git = git_event(event.get("cwd") or os.environ.get("CLAUDE_PROJECT_DIR"), session, folder, kind == "PostToolUse" and moves(event))
    if git:
        spool.add([git], time.time_ns())
    key = os.environ.get("CLAUDE_BRAIN_KEY")
    while drain(spool, relay, key, kind in ("Stop", "SessionEnd")) and more and left(SEND_BY - 4) > 0:
        more = collect(spool, transcript, session, SEND_BY - 4)


if __name__ == "__main__":
    # The last resort for the time budget: whatever is stuck, this process is gone in time. What it has spooled stays.
    guard = threading.Timer(EXIT_BY, os._exit, (0,))
    guard.daemon = True
    guard.start()
    try:
        main()
    except Exception:
        pass
    os._exit(0)  # don't wait for a POST that was given up on
