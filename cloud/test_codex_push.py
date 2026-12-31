"""Tests of the push script with made-up repositories and the local test relay: python3 cloud/test_codex_push.py"""
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.request

HERE = Path(__file__).resolve().parent
KEY, NONE = "made-up-key-4711", "0" * 40


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Relay:
    def __init__(self, port=None):
        self.port = port or free_port()
        self.url = "http://127.0.0.1:%d" % self.port
        self.proc = subprocess.Popen(["node", str(HERE.parent / "relay/dev-relay.mjs"), str(self.port)], stdout=subprocess.PIPE)
        assert self.proc.stdout.readline()

    def get(self, path):
        with urllib.request.urlopen(self.url + path, timeout=5) as r:
            return json.load(r)

    def events(self):
        return [x["event"] for x in self.get("/events?limit=2000")["events"]]

    def close(self):
        self.proc.kill(), self.proc.wait(), self.proc.stdout.close()


class Pushes(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.hub, self.dev, self.run_no = self.tmp / "hub.git", self.tmp / "dev", 0
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("GIT_", "GITHUB_", "RELAY_"))}
        self.env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1", GIT_AUTHOR_NAME="a", GIT_AUTHOR_EMAIL="a@b", GIT_COMMITTER_NAME="a", GIT_COMMITTER_EMAIL="a@b")
        self.git("init", "-q", "--bare", "-b", "main", str(self.hub), cwd=self.tmp)
        self.git("config", "uploadpack.allowAnySHA1InWant", "true", cwd=self.hub)  # as GitHub does
        self.git("init", "-q", "-b", "main", str(self.dev), cwd=self.tmp)
        self.git("remote", "add", "origin", str(self.hub))
        self.commit("start", **{"a.txt": "one\ntwo\nthree\n", "old.txt": "".join("line %d\n" % i for i in range(20))})
        self.git("push", "-q", "origin", "main")
        self.relay = Relay()
        self.addCleanup(lambda: self.relay.close())
        self.git("checkout", "-q", "-b", "codex/demo")

    def git(self, *args, cwd=None):
        return subprocess.run(("git",) + args, cwd=cwd or self.dev, env=self.env, check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, message, *more, **files):
        for name, body in files.items():
            path = self.dev / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body if isinstance(body, bytes) else body.encode())
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", message, *more)

    def push(self, branch="codex/demo"):
        """Pushes as GitHub sees it, and gives the event."""
        r = subprocess.run(["git", "rev-parse", "-q", "--verify", "refs/heads/" + branch], cwd=self.hub, capture_output=True, text=True)
        before = r.stdout.strip() or NONE
        self.git("push", "-q", "-f", "origin", "HEAD:refs/heads/" + branch)
        return self.event(ref="refs/heads/" + branch, before=before, after=self.git("rev-parse", "HEAD"), created=before == NONE)

    def event(self, **more):
        return dict(more, repository=dict(full_name="Demo/shop", html_url="https://github.com/Demo/shop", default_branch="main"))

    def tell(self, event, name="push", key=KEY, attempt=1, url=None, state="state.json", script=HERE / "codex_push.py"):
        """One run of the workflow: a fresh checkout, the kept state, and what it adds to the relay."""
        self.run_no += 1
        work, path = self.tmp / ("run%d" % self.run_no), self.tmp / "event.json"
        self.git("clone", "-q", "file://" + str(self.hub), str(work), cwd=self.tmp)
        path.write_text(json.dumps(event))
        old = len(self.relay.events()) if self.relay.proc.poll() is None else 0
        env = dict(self.env, GITHUB_EVENT_PATH=str(path), GITHUB_EVENT_NAME=name, GITHUB_RUN_ATTEMPT=str(attempt), RELAY_URL=url or self.relay.url, STATE=str(self.tmp / state))
        if key is not None:
            env["RELAY_POST_KEY"] = key
        code = "import sys; sys.path.insert(0, %r); import codex_push as p; p.PAUSES = (0, .05, .05); p.main()" % str(HERE)
        r = subprocess.run([sys.executable, "-B", "-c", code], cwd=work, env=env, capture_output=True, text=True, timeout=120)
        self.log = r.stdout + r.stderr
        self.assertEqual(r.returncode, 0, self.log)
        self.assertNotIn(KEY, self.log)
        return self.relay.events()[old:] if self.relay.proc.poll() is None else []

    def edits(self, events):
        n = lambda s: s.count("\n")
        return {e["tool_input"]["file_path"]: (n(e["tool_input"]["new_string"]), n(e["tool_input"]["old_string"])) for e in events if e["hook_event_name"] == "PostToolUse" and e["tool_name"] == "Edit"}

    def commits(self, events):
        return [e["tool_response"]["stdout"].split("] ", 1)[1] for e in events if e["hook_event_name"] == "PostToolUse" and e["tool_name"] == "Bash"]

    def kinds(self, events):
        return [e["hook_event_name"] for e in events if "ToolUse" not in e["hook_event_name"]]

    def test_first_and_second_push_and_a_second_run(self):
        self.commit("Add a book\n\nmore words", **{"a.txt": "one\n2\nthree\nfour\n", "new/b.txt": "x\ny\n"})
        first = self.push()
        ev = self.tell(first)
        self.assertEqual(self.kinds(ev), ["SessionStart", "Git", "Stop"])
        self.assertEqual(self.edits(ev), {"a.txt": (2, 1), "new/b.txt": (2, 0)})
        self.assertEqual(self.commits(ev), ["Add a book"])
        self.assertTrue(all((e["ai"], e["via"], e["goal"]) == ("chatgpt", "push", "codex/demo") for e in ev))
        self.assertEqual((ev[1]["repo"], ev[1]["branch"]), ("github.com/Demo/shop", "codex/demo"))
        self.assertFalse({e["hook_event_name"] for e in ev} & {"UserPromptSubmit", "Typed", "Usage"})
        self.assertEqual(self.tell(first, attempt=2), [])
        self.commit("Second", **{"a.txt": "one\n2\nthree\n"})
        two = self.tell(self.push())
        self.assertEqual((self.kinds(two), self.edits(two), self.commits(two)), (["Git", "Stop"], {"a.txt": (0, 1)}, ["Second"]))
        self.assertEqual(two[0]["session_id"], ev[0]["session_id"])
        self.assertEqual(self.tell(first), [])  # an old run started again after a newer push
        note, = self.relay.get("/memory")["notes"]
        self.assertEqual((note["files"]["a.txt"], len(note["commits"]), note["branch"], note["ai"]), ([2, 2, 2], 2, "codex/demo", "chatgpt"))
        self.assertEqual([o["name"] for o in self.relay.get("/offices")["offices"]], ["shop"])

    def test_force_push(self):
        self.commit("One", **{"a.txt": "one\ntwo\nthree\nfour\n"})
        self.commit("Two", **{"b.txt": "x\n"})
        first = self.push()
        self.tell(first)
        # reworded, one line more, on top of a newer main
        self.git("checkout", "-q", "main"), self.commit("Main goes on", **{"m.txt": "m\n"}), self.git("push", "-q", "origin", "main")
        self.git("checkout", "-q", "codex/demo"), self.git("rebase", "-q", "main")
        self.commit("Two, better", "--amend", **{"b.txt": "x\ny\n"})
        ev = self.tell(self.push())
        self.assertEqual((self.kinds(ev), self.edits(ev), self.commits(ev)), (["Git", "Stop"], {"b.txt": (1, 0)}, ["Two, better"]))
        self.commit("Other words", "--amend")
        ev = self.tell(self.push())
        self.assertEqual((self.edits(ev), self.commits(ev)), ({}, []))
        self.git("reset", "-q", "--hard", first["after"])
        self.assertEqual(self.tell(self.push()), [])

    def test_force_push_of_a_branch_nothing_is_known_of(self):
        self.commit("One", **{"a.txt": "one\ntwo\nthree\nfour\n"})
        self.push()
        self.commit("One again", "--amend", **{"b.txt": "x\n"})
        event = self.push()
        ev = self.tell(event)
        self.assertEqual((self.kinds(ev), self.edits(ev)), (["SessionStart", "Git", "Stop"], {"b.txt": (1, 0)}))
        self.assertEqual(self.tell(event, attempt=2, state="lost.json"), [])
        self.assertIn("second run", self.log)

    def test_main_merged_into_the_branch(self):
        self.commit("One", **{"b.txt": "x\n"})
        self.tell(self.push())
        self.git("checkout", "-q", "main"), self.commit("Main goes on", **{"m.txt": "m\n"}), self.git("push", "-q", "origin", "main")
        self.git("checkout", "-q", "codex/demo"), self.git("merge", "-q", "-m", "Merge main", "main")
        ev = self.tell(self.push())
        self.assertEqual((self.edits(ev), self.commits(ev)), ({}, ["Merge main"]))

    def test_deleted_branch(self):
        self.commit("One", **{"b.txt": "x\n"})
        sid = self.tell(self.push())[0]["session_id"]
        self.git("push", "-q", "origin", ":codex/demo")
        ev, = self.tell(self.event(ref="codex/demo", ref_type="branch"), "delete", state="other.json")
        self.assertEqual((ev["hook_event_name"], ev["session_id"], ev["via"]), ("SessionEnd", sid, "push"))
        self.assertEqual(self.tell(self.event(ref="claude/x", ref_type="branch"), "delete"), [])
        self.assertEqual(self.tell(self.event(ref="codex/demo", ref_type="tag"), "delete"), [])

    def test_new_branch_without_commits(self):
        ev = self.tell(self.push())
        self.assertEqual((self.kinds(ev), self.edits(ev), self.commits(ev), len(ev)), (["SessionStart", "Git", "Stop"], {}, [], 3))

    def test_renamed_binary_and_secret_files(self):
        self.git("mv", "old.txt", "moved é.txt")
        self.commit("Move", **{"moved é.txt": "".join("line %d\n" % i for i in range(20)) + "last\n", "pic.png": b"\x89PNG\0\1\2", ".env": "PASS=hunter2\n",
                               "conf/server.key": "hunter2\n", "code.py": "T = 'ghp_" + "a1B2" * 9 + "'\n"})
        ev = self.tell(self.push())
        self.assertEqual(self.edits(ev), {"moved é.txt": (1, 0), ".env": (0, 0), "conf/server.key": (0, 0), "code.py": (0, 0)})
        self.assertNotRegex(json.dumps(ev), "hunter2|ghp_|pic.png")

    def test_names_from_outside_are_only_text(self):
        bad = "codex/$(touch${IFS}pwned)`id`;x"
        self.git("checkout", "-q", "-b", bad)
        self.commit('"; touch pwned; $(touch pwned) \x1b[31m', **{"-rf $(touch pwned)": "x\n", "a\nb": "y\n"})
        ev = self.tell(self.push(bad))
        self.assertEqual((ev[0]["goal"], set(self.edits(ev))), (bad, {"-rf $(touch pwned)", "a\nb"}))
        self.assertEqual(self.commits(ev), ['"; touch pwned; $(touch pwned) [31m'])
        self.assertFalse(list(self.tmp.rglob("pwned")))

    def test_limits(self):
        for i in range(55):
            self.commit("c%d" % i)
        self.commit("Many", **{"f%03d.txt" % i: "word " * 50 + "\n" + "line\n" * 3000 for i in range(310)})
        event = self.push()
        ev = self.tell(event)
        c = self.commits(ev)
        self.assertEqual((len(self.edits(ev)), len(c), c[0], c[-1]), (300, 50, "c6", "Many"))
        self.assertEqual(set(self.edits(ev).values()), {(3001, 0)})
        self.assertEqual(self.tell(event), [])

    def test_missing_secret(self):
        self.commit("One", **{"b.txt": "x\n"})
        event = self.push()
        for key in (None, ""):
            self.assertEqual(self.tell(event, key=key), [])
            self.assertIn("RELAY_POST_KEY is missing", self.log)
        self.assertEqual(self.commits(self.tell(event, attempt=2)), ["One"])

    def test_relay_down_then_up(self):
        port = self.relay.port
        self.relay.close()
        self.commit("One", **{"b.txt": "x\n"})
        event = self.push()
        self.tell(event)
        self.assertIn("can't be reached", self.log)
        self.relay = Relay(port)
        self.commit("Two", **{"b.txt": "x\ny\n"})
        ev = self.tell(self.push())
        self.assertEqual((self.commits(ev), self.kinds(ev)), (["One", "Two"], ["SessionStart", "Git", "Stop", "Git", "Stop"]))
        self.assertEqual(self.tell(event, attempt=2), [])

    def serve(self, *answers):
        """A server that gives these answers in order; None: it takes the request and hangs up."""
        s = socket.create_server(("127.0.0.1", 0))
        s.settimeout(20)
        got = []

        def run():
            for a in answers:
                c, _ = s.accept()
                with c, c.makefile("rb") as f:
                    n = 0
                    while (line := f.readline()) not in (b"\r\n", b""):
                        n = int(line.split(b":")[1]) if line.lower().startswith(b"content-length:") else n
                    got.append(len(json.loads(f.read(n))))
                    if a:
                        c.sendall(b"HTTP/1.1 %d X\r\nLocation: http://127.0.0.1:1/\r\nContent-Length: 12\r\nConnection: close\r\n\r\n{\"stored\":0}" % a)
        t = threading.Thread(target=run, daemon=True)
        t.start()
        self.addCleanup(s.close)
        return "http://127.0.0.1:%d" % s.getsockname()[1], got, t

    def test_three_tries_a_lost_answer_and_a_refusal(self):
        self.commit("One", **{"b.txt": "x\n"})
        event = self.push()
        for answers, says, posts, kept in (((503, 503, 503), "can't be reached", [0, 0, 0], True), ((200, 500, 200, 200), "up to date", [0, 7, 0, 7], False),
                                           ((200, None), "not sent again", [0, 7], False), ((401,), "refused", [0], True), ((302,), "refused", [0], True)):
            with self.subTest(answers):
                url, got, t = self.serve(*answers)
                state = "s%s.json" % len(list(self.tmp.glob("s*.json")))
                self.tell(event, url=url, state=state)
                t.join(5)
                self.assertIn(says, self.log)
                self.assertEqual((got, bool(json.loads((self.tmp / state).read_text())["queue"])), (posts, kept))

    def test_the_workflow(self):
        y = (HERE.parent / ".github/workflows/codex-pushes.yml").read_text()
        self.assertNotRegex(y, r"pull_request")
        self.assertEqual(re.findall(r"permissions:\n((?:  .*\n)+)", y), ["  contents: read\n"])
        self.assertEqual(re.findall(r"run: (.*)", y), ["python3 cloud/codex_push.py"])
        self.assertIn('branches: ["codex/**"]', y)


if __name__ == "__main__":
    unittest.main()
