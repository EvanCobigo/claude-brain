"""Synthetic Codex hooks only. No credentials, external relay or real transcripts."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest
import urllib.request
from unittest.mock import patch

import codex_brain as cb


def hook(kind, **extra):
    return dict(hook_event_name=kind, session_id="demo", cwd="/sim/books", **extra)


class Sender(unittest.TestCase):
    def test_git_event(self):
        with tempfile.TemporaryDirectory() as cwd:
            subprocess.run(["git", "init", "-q", cwd], check=True)
            event = cb.git_event(dict(hook("SessionStart"), cwd=cwd))
            self.assertEqual(event["hook_event_name"], "Git")
            self.assertEqual(event["top"], str(Path(cwd).resolve()))
            self.assertEqual((event["session_id"], event["ai"]), ("demo", "chatgpt"))

    def test_remote_credentials(self):
        with tempfile.TemporaryDirectory() as cwd:
            subprocess.run(["git", "init", "-q", cwd], check=True)
            url = "https://login:fake-token@github.com/example/shop.git?access_token=secret"
            subprocess.run(["git", "remote", "add", "origin", url], cwd=cwd, check=True)
            event = cb.git_event(dict(hook("SessionStart"), cwd=cwd))
            self.assertEqual(event["repo"], "github.com/example/shop")
            self.assertNotRegex(json.dumps(event), "login|fake-token|secret")

    def test_no_git(self):
        with tempfile.TemporaryDirectory() as cwd:
            data = dict(hook("SessionStart"), cwd=cwd)
            self.assertIsNone(cb.git_event(data))
            with patch.dict(os.environ, PATH=cwd):
                self.assertIsNone(cb.git_event(data))

    @unittest.skipIf(os.name == "nt", "uses a POSIX executable")
    def test_stalled_git_still_queues_prompt(self):
        with tempfile.TemporaryDirectory() as tmp:
            git = Path(tmp, "git")
            git.write_text("#!/bin/sh\nexec /bin/sleep 8\n")
            git.chmod(0o700)
            data = dict(hook("UserPromptSubmit", prompt="Check the index"), cwd=tmp)
            env = dict(os.environ, PATH=tmp, TMPDIR=tmp, TEMP=tmp, TMP=tmp,
                       CODEX_BRAIN_RELAY="http://127.0.0.1:1")
            subprocess.run([sys.executable, "-B", cb.__file__], input=json.dumps(data).encode(),
                           env=env, timeout=2, check=True)
            rows = [json.loads(line)["event"] for f in Path(tmp).rglob("*.jsonl")
                    for line in f.read_text().splitlines()]
            self.assertEqual([e["hook_event_name"] for e in rows], ["UserPromptSubmit"])

    def test_mapping(self):
        change = "*** Begin Patch\n*** Update File: a\n@@\n-one\n+two\n*** Add File: b\n+\n+three\n*** End Patch"
        for kind in ("PreToolUse", "PostToolUse"):
            a, b = cb.events(hook(kind, tool_name="apply_patch", tool_use_id="tool",
                                  tool_input={"command": change}))
            self.assertEqual(a["tool_input"], dict(file_path="a", old_string="one\n", new_string="two\n"))
            self.assertEqual(b["tool_input"], dict(file_path="b", old_string="", new_string="\nthree\n"))
            self.assertEqual([a["tool_use_id"], b["tool_use_id"]], ["tool:0", "tool:1"])
        for kind in ("PermissionRequest", "PreToolUse", "PostToolUse"):
            h = hook(kind, tool_name="Bash", tool_input={"command": "echo sample"})
            self.assertEqual(list(cb.events(h)), [dict(h, ai="chatgpt")])
        start, = cb.events(hook("SubagentStart", agent_id="worker", agent_type="explorer"))
        self.assertEqual(start["agent_id"], "worker")
        spawn, = cb.events(hook("PreToolUse", tool_name="spawn_agent",
                               tool_input=dict(message="Sort samples", agent_type="explorer")))
        self.assertEqual((spawn["tool_name"], spawn["tool_input"]["prompt"]), ("Agent", "Sort samples"))
        for kind in ("Stop", "SubagentStop"):
            typed, end = cb.events(hook(kind, last_assistant_message="Two words", **(
                {"agent_id": "worker"} if kind == "SubagentStop" else {})))
            self.assertEqual((typed["words"], end["hook_event_name"]), (2, kind))
            self.assertEqual(typed.get("agent_id"), end.get("agent_id"))
        usage, = cb.events(hook("PostModelRequest", request_id="req", token_usage=dict(
            input_tokens=10, cached_input_tokens=4, output_tokens=5, reasoning_output_tokens=2)))
        self.assertEqual((usage["input"], usage["cache_read"], usage["output"], usage["think"]), (6, 4, 5, 2))
        self.assertFalse(list(cb.events(hook("PostModelRequest", token_usage=None))))

    @patch("http.client.HTTPConnection")
    def test_collector_shape(self, conn):
        response = conn.return_value.getresponse.return_value
        response.status, response.read.return_value = 200, b"{}"
        event = hook("SubagentStart", agent_id="worker")
        self.assertTrue(cb.collect(json.dumps(dict(event=event, ts=123))))
        self.assertEqual(json.loads(conn.return_value.request.call_args.args[2]), event)

    def test_queue(self):
        with tempfile.TemporaryDirectory() as tmp, socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
            url = f"http://127.0.0.1:{port}"
            folder = Path(__file__).resolve().parent

            def send(data):
                r = subprocess.run([sys.executable, "-B", str(folder / "codex_brain.py")], input=data,
                                   env=dict(os.environ, TMPDIR=tmp, TEMP=tmp, TMP=tmp, CODEX_BRAIN_RELAY=url),
                                   capture_output=True, timeout=4, check=True)
                self.assertEqual(r.stdout + r.stderr, b"")

            send(b"{")
            send(json.dumps(hook("UserPromptSubmit", prompt="Sort sample books")).encode())
            self.assertTrue(list(Path(tmp).rglob("*.jsonl")))
            sock.close()
            with subprocess.Popen(["node", str(folder.parent / "relay/dev-relay.mjs"), str(port)],
                                  stdout=subprocess.PIPE) as proc:
                try:
                    self.assertTrue(proc.stdout.readline())
                    send(json.dumps(hook("Stop", last_assistant_message="Sorted")).encode())
                    with urllib.request.urlopen(url + "/events", timeout=3) as res:
                        events = [row["event"] for row in json.load(res)["events"]]
                    self.assertEqual([e["hook_event_name"] for e in events], ["UserPromptSubmit", "Typed", "Stop"])
                    self.assertTrue(all(e["ai"] == "chatgpt" for e in events))
                finally:
                    proc.terminate()


if __name__ == "__main__":
    unittest.main()
