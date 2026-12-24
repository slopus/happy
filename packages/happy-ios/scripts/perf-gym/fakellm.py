"""fakellm.py PORT_FILE: the perf gym's fake model, an OpenAI-compatible endpoint for
its throwaway daemon (`gym.py up` starts it).

The person's last message picks the reply:
  "stream P W"  -> P markdown sections (paragraph, list, table, code), W ms a word
  "status TEXT" -> the agent's `set_status` tool called with TEXT; then one short line
  "tool NAME JSON" -> the agent's tool NAME called with the JSON object (for example
                   `tool create_artifact {"type": "html"}`); then one line
  "echo\nTEXT"  -> TEXT, word by word, as written (Markdown the app must render)
anything else -> one short line at once (titles and other internal asks).
"""
import json, re, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from pathlib import Path

PARA = ("The reply streams one word at a time so the transcript grows under the reader "
        "while they scroll, fling and drag through a long history full of tables, lists and code.")


def section(i):
    return (
        f"### Part {i + 1}\n\n{PARA}\n\n"
        f"- first point of part {i + 1} with `inline code`\n- second point, **bold** and *italic*\n\n"
        f"| Column | Value | Note |\n| --- | --- | --- |\n| a{i} | {i * 3} | streamed |\n| b{i} | {i * 7} | table row |\n\n"
        f"```swift\nlet part = {i}\nprint(\"streaming part \\(part)\")\n```\n\n"
    )


def last_user_text(body):
    for message in reversed(body.get("messages") or []):
        if message.get("role") != "user":
            continue
        content = message.get("content")
        if isinstance(content, str):
            return content
        if isinstance(content, list):
            return " ".join(p.get("text", "") for p in content if isinstance(p, dict))
    return ""


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_GET(self):
        body = json.dumps({"object": "list", "data": [{"id": "fake-stream", "object": "model"}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def chunk(self, delta, finish=None):
        payload = {"id": "fake", "object": "chat.completion.chunk", "created": int(time.time()), "model": "fake-stream",
                   "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
        data = f"data: {json.dumps(payload)}\n\n".encode()
        self.wfile.write(f"{len(data):x}\r\n".encode() + data + b"\r\n")
        self.wfile.flush()

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length) or b"{}")
        text = last_user_text(body)
        m = re.search(r"stream (\d+) (\d+)", text)
        status = re.match(r"status (.+)", text.strip())
        named = re.match(r"tool (\w+) (\{.*\})$", text.strip(), re.S)
        answered = (body.get("messages") or [{}])[-1].get("role") == "tool"
        name = named.group(1) if named else "set_status"
        tool = next((t["function"] for t in body.get("tools") or [] if t.get("function", {}).get("name") == name), None)
        if (status or named) and tool and not answered and body.get("stream"):
            if named:
                arguments = json.loads(named.group(2))
            else:
                # The tool's one required argument, whatever the daemon names it.
                arguments = {(tool.get("parameters", {}).get("required") or ["status"])[0]: status.group(1)}
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            call = {"index": 0, "id": f"call_{int(time.time() * 1000)}", "type": "function",
                    "function": {"name": name, "arguments": json.dumps(arguments)}}
            self.chunk({"role": "assistant", "content": None, "tool_calls": [call]})
            self.chunk({}, "tool_calls")
            data = b"data: [DONE]\n\n"
            self.wfile.write(f"{len(data):x}\r\n".encode() + data + b"\r\n0\r\n\r\n")
            self.wfile.flush()
            return
        echo = re.match(r"echo\n(.+)$", text.strip(), re.S)
        if echo:
            reply, delay = echo.group(1), 0
        elif m:
            reply, delay = "".join(section(i) for i in range(int(m.group(1)))), int(m.group(2)) / 1000
        else:
            reply, delay = "Gym reply.", 0
        if not body.get("stream"):
            out = json.dumps({"id": "fake", "object": "chat.completion", "model": "fake-stream",
                              "choices": [{"index": 0, "message": {"role": "assistant", "content": reply}, "finish_reason": "stop"}],
                              "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        try:
            wait = re.search(r"\bwait (\d+)", text)
            if wait:
                time.sleep(int(wait.group(1)) / 1000)
            self.chunk({"role": "assistant", "content": ""})
            for word in re.findall(r"\S+\s*", reply):
                self.chunk({"content": word})
                if delay:
                    time.sleep(delay)
            self.chunk({}, "stop")
            data = b"data: [DONE]\n\n"
            self.wfile.write(f"{len(data):x}\r\n".encode() + data + b"\r\n0\r\n\r\n")
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass


if __name__ == "__main__":
    target = Path(sys.argv[1])
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        ready = target.with_suffix(".pending")
        ready.write_text(str(server.server_port))
        ready.replace(target)
        server.serve_forever()
