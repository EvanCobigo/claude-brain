"""Tests of the cloud hook against a local fake relay: python3 cloud/test_relay_hook.py"""

import importlib.util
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
import unittest
from collections import Counter
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "claude_brain_relay.py")
KEY = "very-secret-key"
SLOW = 14.0  # the hooks' timeout is 15 s


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        relay = self.server.relay
        body = self.rfile.read(int(self.headers["Content-Length"]))
        items = json.loads(body)
        with relay.lock:
            relay.posts.append((time.time(), len(body), len(items)))
        code, store, delay, head = relay.answer(items, body)
        if store:
            with relay.lock:
                relay.stored += [it for it in items if len(json.dumps(it)) <= 64_000]
        time.sleep(delay)
        try:
            self.send_response(code)
            for k, v in head.items():
                self.send_header(k, v)
            out = json.dumps({"stored": len(items)} if code == 200 else {"error": code}).encode()
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)
        except OSError:
            pass  # the hook gave up on it


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64


class FakeRelay:
    """answer(items, body) -> (status, store them?, seconds to wait, headers)"""

    def __init__(self, port=0):
        self.lock, self.posts, self.stored = threading.Lock(), [], []
        self.up()
        self.server = Server(("127.0.0.1", port), Handler)
        self.server.relay = self
        self.port = self.server.server_address[1]
        self.url = "http://127.0.0.1:%d" % self.port
        threading.Thread(target=self.server.serve_forever, args=(0.05,), daemon=True).start()

    def up(self):
        self.answer = lambda items, body: (413, False, 0, {}) if len(body) > 1_000_000 or len(items) > 5000 else (200, True, 0, {})

    def says(self, code, store=False, delay=0, **head):
        self.answer = lambda items, body: (code, store, delay, {k.replace("_", "-"): v for k, v in head.items()})

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def names(self):
        return [it["event"].get("n") for it in self.stored]


class HookTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="hooktest-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        for d in ("t", "home", "work"):
            os.mkdir(os.path.join(self.tmp, d))
        self.temp = os.path.join(self.tmp, "t")
        self.relay = FakeRelay()
        self.addCleanup(lambda: self.relay.close())
        self.env = {k: v for k, v in os.environ.items() if "proxy" not in k.lower() and not k.startswith("CLAUDE")}
        self.env.update(CLAUDE_CODE_REMOTE="true", CLAUDE_BRAIN_KEY=KEY, TMPDIR=self.temp, HOME=os.path.join(self.tmp, "home"))

    def start(self, n=None, kind="PreToolUse", script=HOOK, **more):
        ev = dict({"hook_event_name": kind, "session_id": "s1", "n": n}, **more)
        p = subprocess.Popen([sys.executable, script, self.relay.url], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=self.env, cwd=os.path.join(self.tmp, "work"))
        p.stdin.write(json.dumps(ev).encode())
        p.stdin.close()
        p.stdin = None
        return p

    def finish(self, p):
        out, err = p.communicate(timeout=30)
        self.assertEqual((p.returncode, out, err), (0, b"", b""))

    def hook(self, n=None, **k):
        t = time.monotonic()
        self.finish(self.start(n, **k))
        took = time.monotonic() - t
        self.assertLess(took, SLOW)
        return took

    def folder(self):
        root = os.path.join(self.temp, "claude-brain-%d" % os.getuid())
        return os.path.join(root, os.listdir(root)[0])

    def spooled(self):
        return sorted(f for f in os.listdir(self.folder()) if f.endswith(".jsonl"))

    def state(self):
        with open(os.path.join(self.folder(), "state.json")) as f:
            return json.load(f)

    def skip_wait(self):
        """As if the pause after a failure is over."""
        st = dict(self.state(), next=0)
        with open(os.path.join(self.folder(), "state.json"), "w") as f:
            json.dump(st, f)

    def transcript(self, lines, name="s.jsonl"):
        path = os.path.join(self.tmp, name)
        with open(path, "w") as f:
            for x in lines:
                f.write((x if isinstance(x, str) else json.dumps(x)) + "\n")
        return path


def said(i, text="x", ago=0):
    at = datetime.fromtimestamp(time.time() - ago, timezone.utc).isoformat().replace("+00:00", "Z")
    return {"type": "assistant", "uuid": "u%d" % i, "timestamp": at, "message": {"id": "m%d" % i, "model": "m", "usage": {"input_tokens": 1, "output_tokens": 2}, "content": [{"type": "text", "text": text}]}}


class Sending(HookTest):
    def test_one_event_is_one_post(self):
        self.hook(1)
        self.assertEqual(self.relay.names(), [1])
        self.assertEqual(len(self.relay.posts), 1)
        self.assertEqual(self.spooled(), [])

    def test_down_then_up_keeps_order_and_timestamps(self):
        port = self.relay.port
        self.relay.close()
        before = []
        for n in range(4):
            before.append(time.time())
            self.hook(n)
        self.assertEqual(len(self.spooled()), 4)
        self.relay = FakeRelay(port)
        self.skip_wait()
        after = time.time()
        self.hook(4)
        self.assertEqual(self.relay.names(), [0, 1, 2, 3, 4])
        ts = [it["ts"] for it in self.relay.stored]
        self.assertEqual(ts, sorted(ts))
        for n in range(4):
            self.assertTrue(before[n] <= ts[n] <= (before + [after])[n + 1])
        self.assertEqual(self.spooled(), [])
        self.assertFalse(os.path.exists(os.path.join(self.folder(), "state.json")))

    def test_pause_after_failure_and_a_turn_end_tries_anyway(self):
        self.relay.says(500)
        self.hook(1)
        self.assertEqual(len(self.relay.posts), 3)  # the first try, then an empty POST twice
        self.hook(2)
        self.assertEqual(len(self.relay.posts), 3)
        self.relay.up()
        self.hook(3, kind="Stop")
        self.assertEqual(self.relay.names(), [1, 2, 3])

    def test_a_hiccup_is_sat_out(self):
        left = [500]
        self.relay.answer = lambda items, body: (left.pop(), False, 0, {}) if left else (200, True, 0, {})
        self.hook(1)
        self.assertEqual(self.relay.names(), [1])

    def test_refused_and_busy(self):
        for code, least, most, head in ((401, 50, 61, {}), (403, 50, 61, {}), (404, 50, 61, {}), (302, 50, 61, {"Location": "/x"}), (429, 90, 101, {"Retry_After": "100"})):
            with self.subTest(code=code):
                shutil.rmtree(self.folder()) if os.listdir(self.temp) else None
                self.relay.posts.clear()
                self.relay.stored.clear()
                self.relay.says(code, **head)
                self.hook(1)
                self.hook(2, kind="Stop")  # not even at the end of a turn
                self.assertEqual(len(self.relay.posts), 1)
                self.assertEqual(len(self.spooled()), 2)
                self.assertTrue(least < self.state()["next"] - time.time() < most)
                self.relay.up()
                self.skip_wait()
                self.hook(3)
                self.assertEqual(self.relay.names(), [1, 2, 3])

    def test_400_is_not_tried_again(self):
        self.relay.says(400)
        self.hook(1)
        self.assertEqual((len(self.relay.posts), self.spooled()), (1, []))

    def test_413_halves(self):
        self.relay.answer = lambda items, body: (413, False, 0, {}) if len(body) > 20_000 else (200, True, 0, {})
        path = self.transcript([said(i, "word " * 100) for i in range(300)])
        self.hook(1, transcript_path=path)
        self.assertEqual(self.relay.names()[0], 1)
        self.assertEqual([it["event"]["message_id"] for it in self.relay.stored if "message_id" in it["event"]], ["m%d" % i for i in range(300)])
        self.assertEqual(self.spooled(), [])

    def test_answer_lost_after_storing_doubles_once_at_most(self):
        self.relay.says(200, store=True, delay=20)
        self.assertGreater(self.hook(1), 7)
        for n in (2, 3):  # still hanging: only empty POSTs
            self.skip_wait()
            self.hook(n)
        self.assertEqual(self.relay.names(), [1])
        self.relay.up()
        self.skip_wait()
        self.hook(4)
        self.assertEqual(self.relay.names(), [1, 1, 2, 3, 4])
        self.assertEqual(self.relay.stored[0]["id"], self.relay.stored[1]["id"])

    def test_an_event_that_never_gets_through_is_dropped(self):
        self.relay.answer = lambda items, body: (500, False, 0, {}) if any(it["event"].get("n") == 1 for it in items) else (200, True, 0, {})
        self.hook(1)
        for n in range(2, 9):
            if os.path.exists(os.path.join(self.folder(), "state.json")):
                self.skip_wait()
            self.hook(n)
        self.assertEqual(self.relay.names(), list(range(2, 9)))

    def test_time_budget(self):
        self.relay.answer = lambda items, body: (200, True, 2.5, {})  # slow, with more to send than fits in the time
        path = self.transcript([said(i, "w " * 1500) for i in range(12000)])
        took = self.hook(1, kind="Stop", transcript_path=path)
        self.assertGreater(took, 5)
        self.assertLess(took, 13.5)

    def test_answer_that_trickles_in(self):
        import socket

        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        s.listen(8)
        self.addCleanup(s.close)

        def serve():
            c, _ = s.accept()
            try:
                c.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\n")
                while True:
                    c.sendall(b" ")
                    time.sleep(0.2)
            except OSError:
                c.close()

        threading.Thread(target=serve, daemon=True).start()
        self.relay.url = "http://127.0.0.1:%d" % s.getsockname()[1]
        self.assertLess(self.hook(1), 13.5)
        self.assertEqual(len(self.spooled()), 1)
        self.assertEqual(self.state()["fails"], 1)


class Parallel(HookTest):
    def run20(self, script=HOOK):
        path = self.transcript([said(i) for i in range(500)])
        ps = [self.start(n, script=script, transcript_path=path) for n in range(20)]
        for p in ps:
            self.finish(p)

    def check(self, usage=500):
        self.assertEqual(sorted(n for n in self.relay.names() if n is not None), list(range(20)))
        ids = Counter(it["event"]["message_id"] for it in self.relay.stored if "message_id" in it["event"])
        self.assertEqual(len(ids), usage)
        return ids

    def test_20_hooks(self):
        self.run20()
        self.assertEqual(set(self.check().values()), {1})
        self.assertEqual(self.spooled(), [])

    def test_20_hooks_while_down(self):
        self.relay.says(503)
        self.run20()
        self.assertEqual(self.relay.stored, [])
        self.assertLess(len(self.relay.posts), 8)
        self.relay.up()
        self.skip_wait()
        self.hook()
        self.assertEqual(set(self.check().values()), {1})
        ts = [it["ts"] for it in self.relay.stored if it["event"].get("n") is not None]
        self.assertEqual(ts, sorted(ts))

    def test_without_fcntl(self):
        script = os.path.join(self.tmp, "hook.py")
        with open(HOOK) as f, open(script, "w") as g:
            g.write("import sys\nsys.modules['fcntl'] = None\n" + f.read())
        self.run20(script)
        self.check()  # each event once; usage lines may come twice, which the pages see by their message_id


class Content(HookTest):
    def test_huge_first_transcript(self):
        path = self.transcript(["not json", "[1]"] + [said(i, "old", ago=9000) for i in range(30_000)] + [said(30_000, "new")])
        for n in range(6):
            self.hook(n, transcript_path=path)
        ids = [it["event"]["message_id"] for it in self.relay.stored if "message_id" in it["event"]]
        self.assertEqual(ids, ["m%d" % i for i in range(30_001)])
        self.assertEqual([it["event"]["text"] for it in self.relay.stored if it["event"]["hook_event_name"] == "Typed"], ["new"])
        self.assertLess(max(p[1] for p in self.relay.posts), 1_000_000)
        self.assertLessEqual(max(p[2] for p in self.relay.posts), 5000)
        with open(path, "a") as f:
            f.write(json.dumps(said(30_001)) + "\n" + '{"half')
        self.hook(9, transcript_path=path)
        self.assertEqual(self.relay.stored[-2]["event"]["message_id"], "m30001")

    def test_oversized_event(self):
        big = {"file_path": "/a/b.py", "content": "é" * 9000, "edits": [{"new_string": "y" * 1900} for _ in range(150)]}
        self.hook(1, tool_name="Write", tool_input=big, transcript_path=self.transcript([said(1)]))
        first = self.relay.stored[0]["event"]
        self.assertEqual((first["n"], first["tool_name"], first["tool_input"]["file_path"]), (1, "Write", "/a/b.py"))
        many = {"k%d" % i: "z" * 400 for i in range(3000)}
        self.hook(2, tool_input=dict(many, file_path="/a/b.py"))
        self.assertEqual(self.relay.stored[-1]["event"]["n"], 2)
        self.hook(3, tool_input={"x": float("nan"), "s": "\ud800"})
        self.assertIsNone(self.relay.stored[-1]["event"]["tool_input"]["x"])

    def test_corrupt_spool(self):
        self.relay.says(401)
        self.hook(1)
        name = os.path.join(self.folder(), self.spooled()[0])
        with open(name, "ab") as f:
            f.write(b'\xff\x00{"event": 3}\n[]\n{"ts": 1, "ev')
        for i, junk in enumerate((b"", b"\x00" * 5000, b"{}")):
            with open(os.path.join(self.folder(), "%019d-1-0.jsonl" % (i + 1 + int(1e9 * (time.time() - 60)))), "wb") as f:
                f.write(junk)
        os.mkdir(os.path.join(self.folder(), "%019d-1-1.jsonl" % time.time_ns()))
        self.relay.up()
        for f in ("state.json", "offsets.json", "git.json"):
            with open(os.path.join(self.folder(), f), "w") as g:
                g.write('{"fails": "x", "next": [')
        self.hook(2)
        self.assertEqual(self.relay.names(), [1, 2])

    def test_planted_links(self):
        target = os.path.join(self.tmp, "target")
        os.mkdir(target)
        os.symlink(target, os.path.join(self.temp, "claude-brain-%d" % os.getuid()))
        self.relay.says(401)
        self.hook(1)
        self.assertEqual(os.listdir(target), [])
        self.assertEqual(len(os.listdir(os.path.join(self.tmp, "home", ".claude-brain-hook"))), 1)
        os.unlink(os.path.join(self.temp, "claude-brain-%d" % os.getuid()))
        self.hook(2)  # now in the temp directory; links to files are neither read nor written through
        victim = os.path.join(self.tmp, "victim")
        with open(victim, "w") as f:
            f.write('{"ts": 1, "event": {"n": 99}}\n')
        os.unlink(os.path.join(self.folder(), "state.json"))
        for f in ("state.json", "offsets.json", "%019d-1-0.jsonl" % time.time_ns()):
            os.symlink(victim, os.path.join(self.folder(), f))
        self.hook(3, transcript_path=self.transcript([said(1)]))
        self.relay.up()
        self.skip_wait()
        self.hook(4)
        self.assertEqual([n for n in self.relay.names() if n], [2, 3, 4])
        with open(victim) as f:
            self.assertEqual(f.read(), '{"ts": 1, "event": {"n": 99}}\n')

    def test_private_without_the_key(self):
        self.relay.says(401)
        self.hook(1, transcript_path=self.transcript([said(1)]))
        for root, dirs, files in os.walk(self.temp):
            for d in dirs:
                self.assertEqual(stat.S_IMODE(os.stat(os.path.join(root, d)).st_mode), 0o700)
            for f in files:
                self.assertEqual(stat.S_IMODE(os.stat(os.path.join(root, f)).st_mode), 0o600)
                with open(os.path.join(root, f), "rb") as g:
                    self.assertNotIn(KEY.encode(), g.read())

    def test_bounds(self):
        self.relay.says(401)
        self.hook(0)
        now = time.time_ns()
        old = "%019d-1-0.jsonl" % (now - 4 * 86400 * 10**9)
        files = [(old, 1)] + [("%019d-1-%d.jsonl" % (now - 10**12 + i, i), i) for i in range(12)]
        for name, i in files:
            with open(os.path.join(self.folder(), name), "w") as f:
                f.write(json.dumps({"ts": 1, "event": {"n": i, "x": "x" * 1_000_000}}) + "\n")
        self.hook(1)
        kept = self.spooled()
        self.assertLessEqual(sum(os.path.getsize(os.path.join(self.folder(), f)) for f in kept), 8_000_000)
        self.assertEqual(len(kept), 9)  # the 7 newest of the big ones and both small ones
        self.assertEqual(kept[0], files[6][0])

    def test_no_folder_still_sends(self):
        for p in (os.path.join(self.temp, "claude-brain-%d" % os.getuid()), os.path.join(self.tmp, "home", ".claude-brain-hook")):
            open(p, "w").close()
        self.hook(1, transcript_path=self.transcript([said(1)]))
        self.assertEqual(self.relay.names(), [1])

    def test_carries_on_from_the_old_versions_place(self):
        path = self.transcript([said(i) for i in range(10)])
        with open(os.path.join(self.temp, "claude-brain-relay-s1.json"), "w") as f:
            json.dump({path: os.path.getsize(path)}, f)
        self.hook(1, transcript_path=path)
        self.assertEqual(self.relay.names(), [1])

    def test_the_end_of_a_background_task(self):
        def note(task, status, rest=""):
            return ("<task-notification>\n<task-id>%s</task-id>\n<tool-use-id>t-%s</tool-use-id>\n<output-file>/tmp/x</output-file>\n"
                    "%s<summary>Agent \"SECRET\" finished</summary>\n<result>SECRET%s</result>\n</task-notification>"
                    % (task, task, "<status>%s</status>\n" % status if status else "", rest))

        def queued(text, op="enqueue"):
            return {"type": "queue-operation", "operation": op, "timestamp": "2026-01-02T03:04:05.000Z", "content": text}

        path = self.transcript([
            queued(note("a1", "completed", " <status>failed</status>") + "\n" + note("b2", "failed")),
            queued(note("a1", "completed"), "remove"),  # delivered: the same one again
            queued("why is <task-notification>\n<task-id>x</task-id> late?"),  # typed by hand
            queued(note("m3", "")),  # a watcher's news, not an end
            queued([{"type": "text", "text": "hello"}]),
            {"type": "user", "message": {"content": note("c4", "completed")}},
        ])
        self.hook(1, transcript_path=path)
        got = [it for it in self.relay.stored if it["event"]["hook_event_name"] == "TaskNews"]
        self.assertEqual([(it["event"]["task_id"], it["event"]["status"], it["event"]["tool_use_id"]) for it in got],
                         [("a1", "completed", "t-a1"), ("b2", "failed", "t-b2")])
        self.assertEqual(got[0]["ts"], 1767323045.0)
        self.assertNotIn("SECRET", json.dumps(got))

    def test_only_in_cloud_sessions(self):
        del self.env["CLAUDE_CODE_REMOTE"]
        self.hook(1)
        self.assertEqual((self.relay.posts, os.listdir(self.temp)), ([], []))


@unittest.skipUnless(shutil.which("node"), "needs node")
class DevRelay(HookTest):
    def test_everything_arrives_once(self):
        import socket
        import urllib.request

        with socket.socket() as s:  # a free port
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        js = os.path.join(os.path.dirname(HOOK), "..", "relay", "dev-relay.mjs")
        node = subprocess.Popen(["node", js, str(port)], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.addCleanup(node.stdout.close)
        self.addCleanup(node.wait)
        self.addCleanup(node.kill)
        self.assertTrue(re.match(rb"dev relay", node.stdout.readline()))
        self.relay.url = "http://127.0.0.1:%d" % port
        path = self.transcript([said(i, "hello there") for i in range(6000)])
        for p in [self.start(n, transcript_path=path) for n in range(10)]:
            self.finish(p)
        for n in range(10, 15):
            self.hook(n, kind="Stop" if n == 14 else "PostToolUse", transcript_path=path)
        rows, since, more = [], 0, True
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        while more:
            page = json.load(opener.open("http://127.0.0.1:%d/events?limit=2000&since=%d" % (port, since)))
            rows, since, more = rows + [r["event"] for r in page["events"]], page["next"], page["more"]
        self.assertEqual(sorted(e["n"] for e in rows if "n" in e), list(range(15)))
        self.assertEqual([e["message_id"] for e in rows if e["hook_event_name"] == "Usage"], ["m%d" % i for i in range(6000)])
        self.assertEqual(len([e for e in rows if e["hook_event_name"] == "Typed"]), 6000)
        self.assertEqual(len(rows), 12015)


class Repository(unittest.TestCase):
    """Which repository a session works in: one name for every copy, and never a secret in it."""

    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location("hook", HOOK)
        cls.hook = importlib.util.module_from_spec(spec)
        sys.dont_write_bytecode = True
        spec.loader.exec_module(cls.hook)

    def test_every_way_to_write_it_is_one_name(self):
        for url in ("https://github.com/o/r", "https://github.com/o/r.git", "https://GitHub.com/o/r/", "git@github.com:o/r.git", "ssh://git@github.com:22/o/r.git", "git://github.com/o/r", "http://local_proxy@127.0.0.1:41234/git/o/r"):
            self.assertEqual(self.hook.repo_name(url), "github.com/o/r", url)
        self.assertEqual(self.hook.repo_name("/srv/git/r.git"), "file/srv/git/r")
        self.assertEqual(self.hook.repo_name("file:///srv/git/r.git"), "file/srv/git/r")
        self.assertEqual(self.hook.repo_name("C:\\git\\r"), "file/C:/git/r")
        self.assertIsNone(self.hook.repo_name(""))

    def test_no_user_password_or_token(self):
        for url in ("https://ann:SECRET@github.com/o/r.git", "https://SECRET@github.com/o/r", "https://x-access-token:SECRET@github.com/o/r.git", "https://ann:SEC@RET@github.com/o/r", "https://ann:SEC/RET@github.com/o/r",
                    "https://github.com/o/r.git?token=SECRET", "https://github.com/o/r#SECRET", "ssh://ann:SECRET@github.com/o/r", "SECRET@github.com:o/r.git"):
            self.assertEqual(self.hook.repo_name(url), "github.com/o/r", url)

    def test_copies_and_worktrees_say_the_same_and_the_secret_stays_home(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp, True)
        env = dict(os.environ, GIT_AUTHOR_NAME="a", GIT_AUTHOR_EMAIL="a@b", GIT_COMMITTER_NAME="a", GIT_COMMITTER_EMAIL="a@b", GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull)
        git = lambda d, *a: subprocess.run(("git",) + a, cwd=os.path.join(tmp, d), env=env, check=True, capture_output=True)
        os.mkdir(os.path.join(tmp, "one"))
        git("one", "init", "-q", "-b", "main")
        git("one", "commit", "-q", "--allow-empty", "-m", "first", "--no-gpg-sign")
        git(".", "clone", "-q", "one", "two")
        git("two", "remote", "remove", "origin")
        self.hook.STARTED = time.monotonic()

        def ask(d, n):
            state = os.path.join(tmp, "state%s" % n)
            os.mkdir(state)
            event = self.hook.git_event(os.path.join(tmp, d), "s", state)["event"]
            with open(os.path.join(state, "git.json")) as f:
                return event, f.read()

        a, b = ask("one", 1)[0], ask("two", 2)[0]
        self.assertTrue(a["repo"].startswith("root:"))
        self.assertEqual(a["repo"], b["repo"])
        git("one", "remote", "add", "origin", "https://ann:SECRET@github.com/o/r.git")
        git("one", "worktree", "add", "-q", "-b", "feat", "../tree")
        for n, d in enumerate(("one", "tree"), 3):
            ev, kept = ask(d, n)
            self.assertEqual(ev["repo"], "github.com/o/r")
            self.assertEqual(os.path.basename(ev["top"]), d)
            self.assertNotIn("SECRET", json.dumps(ev) + kept)
        # the same session goes on: a remote that is added, renamed or taken away is noticed after a while, not at once
        state = os.path.join(tmp, "state2")

        def later(sec):
            with open(os.path.join(state, "git.json")) as f:
                last = json.load(f)
            last.update(t=0, repo_t=last["repo_t"] - sec)
            with open(os.path.join(state, "git.json"), "w") as f:
                json.dump(last, f)
            return self.hook.git_event(os.path.join(tmp, "two"), "s", state)["event"]

        git("two", "remote", "add", "origin", "https://github.com/o/r.git")
        self.assertEqual(later(1)["repo"], b["repo"])
        self.assertEqual(later(700)["repo"], "github.com/o/r")
        git("two", "remote", "set-url", "origin", "https://github.com/o/new.git")
        self.assertEqual(later(700)["repo"], "github.com/o/new")
        os.rename(os.path.join(tmp, "two", ".git", "config"), os.path.join(tmp, "config"))
        with open(os.path.join(tmp, "two", ".git", "config"), "w") as f:
            f.write("[core]\n\trepositoryformatversion = 0\n")
        self.assertEqual(later(700)["repo"], b["repo"], "no remote any more")

    def test_the_work_on_a_branch(self):
        """What git says of a change: open, committed, taken back, deleted, merged (also squashed), and a branch that is gone."""
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp, True)
        env = dict(os.environ, GIT_AUTHOR_NAME="a", GIT_AUTHOR_EMAIL="a@b", GIT_COMMITTER_NAME="a", GIT_COMMITTER_EMAIL="a@b", GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull)
        top, sub, tree, state = (os.path.join(tmp, d) for d in ("one", "one/sub", "tree", "state"))
        git = lambda *a, d=top: subprocess.run(("git",) + a, cwd=d, env=env, check=True, capture_output=True, text=True).stdout.strip()
        os.makedirs(sub)
        os.mkdir(state)

        def put(path, text, d=top):
            with open(os.path.join(d, path), "w") as f:
                f.write(text)

        def ask(d=sub, state=state):
            file = os.path.join(state, "git.json")
            if os.path.exists(file):
                with open(file) as f:
                    last = json.load(f)
                with open(file, "w") as f:
                    json.dump(dict(last, t=0), f)
            return self.hook.git_event(d, "s", state)["event"].get("work")

        git("init", "-q", "-b", "main")
        put("a.txt", "SECRET\n"), put("sub/b.txt", "1\n"), put(".gitignore", "*.log\n")
        git("add", "."), git("commit", "-qm", "one")
        w = ask()
        self.assertEqual((w["base"], w["files"]), ("@" + w["head"], []))
        self.assertEqual(set(ask()), {"at", "is"}, "nothing new is said in short")
        put("a.txt", "2\n")
        self.assertEqual(ask()["files"], ["*a.txt"])
        git("checkout", "-qb", "feat"), put("sub/n é.txt", "x"), put("x.log", "x")
        w = ask()
        self.assertEqual((w["base"], w["files"]), ("main", ["*a.txt", "*sub/n é.txt"]))
        git("commit", "-qam", "two"), os.remove(os.path.join(sub, "b.txt"))
        w = ask()
        self.assertEqual(w["files"], [" a.txt", "-sub/b.txt", "*sub/n é.txt"])
        self.assertNotIn("SECRET", json.dumps(w))
        self.assertIn(w["head"], w["has"])
        self.assertNotIn(w["head"], w["into"])
        git("checkout", "--", "sub/b.txt"), put("a.txt", "SECRET\n")
        self.assertEqual(ask()["files"], ["*sub/n é.txt"], "taken back")
        git("checkout", "--", "a.txt")
        # another branch, in a worktree of its own, holds it once it is merged there
        git("worktree", "add", "-q", "-b", "other", tree, "main")
        two = os.path.join(tmp, "two")
        os.mkdir(two)
        self.assertNotIn(w["head"], ask(tree, two)["has"])
        git("merge", "-q", "--no-ff", "-m", "m", "feat", d=tree)
        self.assertIn(w["head"], ask(tree, two)["has"])
        # the default branch: squashed, then merged for real
        git("checkout", "-q", "main"), git("merge", "-q", "--squash", "feat"), git("commit", "-qm", "three"), git("checkout", "-q", "feat")
        self.assertEqual(ask()["files"], ["*sub/n é.txt", "=a.txt"])
        git("checkout", "-q", "main"), git("merge", "-q", "-m", "m", "feat"), git("checkout", "-q", "feat")
        w = ask()
        self.assertEqual(w["files"], ["*sub/n é.txt"])
        self.assertIn(w["head"], w["into"])
        git("checkout", "-q", "main"), git("branch", "-D", "feat")
        self.assertEqual(ask()["lost"], ["feat"])
        # too many to say: then the list says so
        for i in range(400):
            put("f%d" % i, "")
        w = ask()
        self.assertTrue(w["more"] and len(w["files"]) == self.hook.WORK_FILES)
        git("checkout", "-q", "--detach")
        self.assertIsNone(ask(), "no branch, no work on one")
        for cmd, is_ in (("git merge feat", True), ("cd x && gh pr merge 4", True), ("ls digit", False)):
            self.assertEqual(self.hook.moves({"tool_name": "Bash", "tool_input": {"command": cmd}}), is_)


if __name__ == "__main__":
    unittest.main()
