#!/usr/bin/env python3
"""Tells the relay what GitHub shows of a push to a codex/ branch. Codex in the cloud runs no hooks, so its pushes are all
there is to see. Run by .github/workflows/codex-pushes.yml, beside claude_brain_relay.py; standard library only.

Everything comes from GitHub's event file and from git: no prompt, thinking, command output or token is made up. Each event
has "via": "push". A commit is told in the one form the relay knows, `git commit` with its hash and first line.

STATE is a small file the workflow keeps in the Actions cache, one per branch: which pushes and commits were counted, and the
events the relay doesn't have yet. So a second run or a force push counts nothing twice, and a relay that was down gets the
events with the next push or run.
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from hashlib import sha256

import claude_brain_relay as relay

PREFIX = "codex/"
MAX_FILES, MAX_COMMITS = 300, 50
KEPT = 3000            # pushes and commits remembered per branch
KEEP_SECONDS = 6 * 86400  # the relay keeps events for 7 days
QUEUE_BYTES = 8_000_000
PAUSES = (0, 3, 10)    # before each of the three tries
SHA = re.compile(r"[0-9a-f]{40}([0-9a-f]{24})?")
SECRET_NAME = re.compile(
    r"(^|/)(\.env[^/]*|[^/]*\.env|\.dev\.vars[^/]*|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.htpasswd|id_(rsa|dsa|ecdsa|ed25519)[^/]*"
    r"|[^/]*(secret|credential|password|passwd|private[-_.]?key|api[-_.]?key|service[-_.]?account)[^/]*"
    r"|[^/]*\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx?|asc|gpg|tfvars|tfstate))$|(^|/)\.(ssh|aws|gnupg)/", re.I)
SECRET_TEXT = re.compile(
    r"-----BEGIN [A-Z ]*PRIVATE KEY|\bgh[pousr]_[A-Za-z0-9]{30}|\bgithub_pat_\w{30}|\bsk-[\w-]{20}|\bAKIA[0-9A-Z]{16}\b|\bxox[abprs]-[\w-]{10}|\bAIza[\w-]{30}")


def git(*args, data=None, ok=False):
    r = subprocess.run(("git",) + args, input=data, stdin=None if data is not None else subprocess.DEVNULL, capture_output=True, timeout=120,
                       env=dict(os.environ, GIT_TERMINAL_PROMPT="0"))
    if r.returncode and not ok:
        raise RuntimeError("git " + args[0] + " failed")  # never git's own words: they can hold an address
    return b"" if r.returncode else r.stdout


def text(b):
    return b.decode("utf-8", "replace")


def one_line(s, n=200):
    return " ".join(re.sub(r"[\x00-\x1f\x7f]", " ", s).split())[:n]


def commit(sha):
    """The commit's id if it is here or can be fetched (a force push leaves the old one on no branch), else None."""
    if not isinstance(sha, str) or not SHA.fullmatch(sha) or not sha.strip("0"):
        return None
    for fetch in (False, True):
        if fetch:
            git("fetch", "--quiet", "--no-tags", "origin", sha, ok=True)
        if git("rev-parse", "--verify", "--quiet", sha + "^{commit}", ok=True):
            return sha
    return None


def ancestor(a, b):
    return text(git("merge-base", a, b, ok=True)).strip() == a


# ---------- what a push did

def changes(a, b):
    """{path: (removed lines, added lines)} from a to b, renames followed. (None, None): only the name may be told."""
    if a == b:
        return {}
    raw = text(git("diff", "--raw", "-z", "--no-abbrev", "-M", "--no-ext-diff", "--ignore-submodules", a, b)).split("\0")
    out, i = {}, 0
    while i < len(raw) and raw[i].startswith(":"):
        old_mode, new_mode, old, new, how = raw[i][1:].split()
        names = raw[i + 1:i + 3] if how[0] in "RC" else raw[i + 1:i + 2]
        i += 1 + len(names)
        if "160000" in (old_mode, new_mode):  # a submodule
            continue
        if any(SECRET_NAME.search(n) for n in names):
            out[names[-1]] = (None, None)
            continue
        lines = blobs(old, new)
        if lines:
            out[names[-1]] = (None, None) if SECRET_TEXT.search("\n".join(lines[0] + lines[1])) else lines
    return out


def blobs(old, new):
    """The lines that differ between two files by their ids, or None for a binary file."""
    if old == new:
        return [], []
    empty = text(git("hash-object", "-w", "--stdin", data=b"")).strip()
    patch = git("diff", "-U0", "--no-ext-diff", "--no-textconv", "--no-color", *(x if x.strip("0") else empty for x in (old, new)))
    if re.search(rb"^Binary files .* differ$", patch.split(b"\n@@", 1)[0], re.M):
        return None
    removed, added, inside = [], [], False
    for line in patch.split(b"\n"):
        if line.startswith(b"@@"):
            inside = True
        elif inside and line[:1] in (b"-", b"+"):
            (removed if line[:1] == b"-" else added).append(text(line[1:]))
    return removed, added


def minus(lines, known):
    left, out = Counter(known), []
    for x in lines:
        if left[x]:
            left[x] -= 1
        else:
            out.append(x)
    return out


def edits(base, after, main):
    """What is new since `base`. After a force push or a merge from main the two can't just be compared: then it is the
    branch's own difference to main, less what it already differed by before."""
    start = text(git("merge-base", main, after, ok=True)).strip()
    if not start:  # shares no history with main
        return changes(base or text(git("hash-object", "-t", "tree", "-w", "--stdin", data=b"")).strip(), after)
    if not base:
        return changes(start, after)
    was = text(git("merge-base", main, base, ok=True)).strip()
    if was == start and ancestor(base, after):
        return changes(base, after)
    before, out = changes(was, base) if was else {}, {}
    for path, (removed, added) in changes(start, after).items():
        if path not in before:
            out[path] = (removed, added)
        elif removed is not None:
            o, a = (x or [] for x in before[path])
            new = minus(removed, o), minus(added, a)
            if any(new):
                out[path] = new
    return out


def same_as(sha):
    """What stays the same when a commit is rebased or reworded: the id of its patch."""
    parts = text(git("patch-id", "--stable", data=git("diff-tree", "-p", "--root", "--no-ext-diff", "--no-textconv", sha), ok=True)).split()
    return parts[0] if parts else sha


def subject(sha):
    s = one_line(text(git("show", "-s", "--format=%s", sha)))
    return "(first line not shown)" if SECRET_TEXT.search(s) else s


def commits(base, after, main):
    """[(id, patch id, first line)], oldest first."""
    ids = text(git("rev-list", "--reverse", "--topo-order", after, "--not", main, *([base] if base else []))).split()
    return [(x, same_as(x), subject(x)) for x in ids]


# ---------- the events

def base_event(repo, branch):
    top = os.getcwd()
    return {"session_id": "codex-push-" + sha256((repo + "\n" + branch).encode()).hexdigest()[:24], "cwd": top, "ai": "chatgpt", "via": "push", "goal": branch}


def push_events(ev, st, base, main):
    """The events of one push, and `st` brought up to date."""
    branch, after = ev["ref"][len("refs/heads/"):], ev["after"]
    if after in st["pushes"]:
        return []
    was = st["pushes"][-1] if st["pushes"] else ev.get("before") or ""
    known = commit(was)
    if known and not st["pushes"]:  # the branch is older than this workflow: ask git what it held
        st["commits"] = [p for _, p, _ in commits(None, known, main)]
    out = []
    if ev.get("created") or not st["pushes"]:
        out.append(dict(base, hook_event_name="SessionStart", source="startup"))
    git_ev = dict(base, hook_event_name="Git", branch=branch, repo=relay.repo_name(ev["repository"]["html_url"]), top=base["cwd"])
    out.append(git_ev)

    def call(tool, tool_id, args, answer):
        same = dict(base, tool_name=tool, tool_use_id=tool_id, tool_input=args)
        out.append(dict(same, hook_event_name="PreToolUse"))
        out.append(dict(same, hook_event_name="PostToolUse", tool_response=answer))

    if known or not was.strip("0"):
        files = edits(known, after, main)
    else:
        files = {}
        print("The branch's former state is gone, so its files can't be compared and none are told.")
    for i, (path, lines) in enumerate(sorted(files.items())[:MAX_FILES]):
        old, new = ("".join(x + "\n" for x in part or []) for part in lines)
        call("Edit", "push-%s-f%d" % (after[:12], i), dict(file_path=path, old_string=relay.shrink(old, 1500), new_string=relay.shrink(new, 1500)), {})
    told = set(st["commits"])
    fresh = [c for c in commits(known, after, main) if c[1] not in told]
    for sha, _, line in fresh[-MAX_COMMITS:]:
        call("Bash", "push-" + sha[:12], dict(command="git commit"), dict(stdout="[%s %s] %s" % (branch.replace("]", ")"), sha[:7], line)))
    out.append(dict(base, hook_event_name="Stop"))
    st["pushes"] = (st["pushes"] + [after])[-KEPT:]
    st["commits"] = (st["commits"] + [c[1] for c in fresh])[-KEPT:]
    return out


# ---------- sending

class Stay(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):  # following one would give the key to another host
        return None


def post(url, key, lines, seconds):
    """One POST: ok, bad (the relay can't read it), refused, down (it stored nothing), or unsure (its answer got lost)."""
    head = {"Content-Type": "application/json", "User-Agent": "claude-brain-push", "Authorization": "Bearer " + key}
    req = urllib.request.Request(url + "/event", data=("[" + ",".join(lines) + "]").encode(), headers=head, method="POST")
    try:
        with urllib.request.build_opener(Stay).open(req, timeout=seconds) as r:
            answer = r.read(100_000)
    except urllib.error.HTTPError as e:
        return "bad" if e.code in (400, 413) else "down" if e.code >= 500 or e.code in (408, 425, 429) else "refused"
    except urllib.error.URLError:
        return "down"
    except Exception:
        return "unsure"
    try:
        return "ok" if "stored" in json.loads(answer) else "refused"
    except (ValueError, TypeError):
        return "refused"


def send(url, key, queue, sent):
    """Sends the queue in order, calls sent(what is left) after each POST that arrived, and returns what is left."""
    while queue:
        n = size = 0
        while n < len(queue) and n < relay.POST_ITEMS and (not n or size + len(queue[n]) + 1 < relay.POST_BYTES):
            size += len(queue[n]) + 1
            n += 1
        for pause in PAUSES:
            time.sleep(pause)
            what = post(url, key, [], 10)  # stores nothing: only a relay that answers gets the events
            if what == "unsure":
                what = "down"
            if what == "ok":
                what = post(url, key, queue[:n], 30)
            if what != "down":
                break
        if what == "refused":
            print("The relay refused the events. Check the repository secret RELAY_POST_KEY.")
            return queue
        if what == "down":
            print("The relay can't be reached. The events are kept for the next run.")
            return queue
        if what == "unsure":  # sending them again could count them twice
            print("The relay's answer got lost. These events are not sent again.")
        queue = queue[n:]
        sent(queue)
    return queue


def load(path):
    try:
        with open(path, encoding="utf-8") as f:
            st = json.load(f)
        return {k: [x for x in st[k] if isinstance(x, str)] for k in ("pushes", "commits", "queue")}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def save(path, st):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path + ".new", "w", encoding="utf-8") as f:
        json.dump(st, f)
    os.replace(path + ".new", path)


def main():
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as f:
        ev = json.load(f)
    url, key, path = os.environ["RELAY_URL"].rstrip("/"), os.environ.get("RELAY_POST_KEY", "").strip(), os.environ["STATE"]
    gone = os.environ.get("GITHUB_EVENT_NAME") == "delete"
    ref = ev.get("ref") or ""
    branch = ref if gone else ref[len("refs/heads/"):] if ref.startswith("refs/heads/") else ""
    if not branch.startswith(PREFIX) or (gone and ev.get("ref_type") != "branch"):
        return print("Not a codex/ branch: nothing to tell.")
    base, st, now = base_event(ev["repository"]["full_name"], branch), load(path), time.time()
    if gone:
        st = st or dict(pushes=[], commits=[], queue=[])
        events = [dict(base, hook_event_name="SessionEnd", reason="other")]
    elif st is None and int(os.environ.get("GITHUB_RUN_ATTEMPT") or 1) > 1:
        return print("A second run, and what the first one counted is not known any more: nothing is sent.")
    else:
        st = st or dict(pushes=[], commits=[], queue=[])
        if not commit(ev["after"]):
            return print("The pushed commit is gone already: nothing to tell.")
        main_ref = "refs/remotes/origin/" + ev["repository"]["default_branch"]
        events = push_events(ev, st, base, text(git("rev-parse", "--verify", main_ref)).strip())
    queue = [q for q in st["queue"] if now - json.loads(q)["ts"] < KEEP_SECONDS]
    for i, e in enumerate(events):
        line = relay.encode(dict(ts=round(now - (len(events) - i) * 0.002, 3), event=e, id="%s-%s-%d" % (base["session_id"], ev.get("after", "end")[:12], i)))
        if line:
            queue.append(line.decode())
    while sum(map(len, queue)) > QUEUE_BYTES:
        queue.pop(0)
    count = Counter(e["hook_event_name"] if e["hook_event_name"] != "PostToolUse" else e["tool_name"] for e in events)
    print("This push: %d files, %d commits." % (count["Edit"], count["Bash"]))
    st["queue"] = queue
    save(path, st)  # before sending: a run that is cut off counts nothing twice
    if not key:
        return print("The repository secret RELAY_POST_KEY is missing, so nothing was sent.")
    if not send(url, key, queue, lambda rest: save(path, dict(st, queue=rest))):
        print("The relay is up to date.")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # watching never makes a push look failed, and an error may hold what must not be printed
        print("Nothing was sent: " + type(e).__name__)
        sys.exit(0)
