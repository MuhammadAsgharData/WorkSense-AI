"""Python stdio MCP Client and Gemini tool-calling agent for WorkSense AI."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import requests

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SERVER_SCRIPT = REPO_ROOT / "mcp_server" / "server.py"
GEMINI_OPENAI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
EMPLOYEE_SCOPED_TOOLS = {
    "get_burnout_assessment",
    "get_recovery_recommendation",
    "simulate_burnout_scenario",
}


def load_local_env(env_path: Path | None = None) -> dict[str, str]:
    """Read key=value pairs from .env without requiring python-dotenv."""
    target = env_path or (REPO_ROOT / ".env")
    values: dict[str, str] = {}
    if not target.exists():
        return values
    for raw_line in target.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        values[key.strip()] = val.strip().strip('"').strip("'")
    return values


def _strip_additional_properties(schema: Any) -> Any:
    if isinstance(schema, dict):
        return {
            k: _strip_additional_properties(v)
            for k, v in schema.items()
            if k != "additionalProperties"
        }
    if isinstance(schema, list):
        return [_strip_additional_properties(item) for item in schema]
    return schema


class PythonMcpClient:
    """Synchronous stdio JSON-RPC 2.0 client for mcp_server/server.py."""

    def __init__(
        self,
        server_script: Path | str = DEFAULT_SERVER_SCRIPT,
        scoped_employee: str | None = None,
    ) -> None:
        self.server_script = str(server_script)
        self.scoped_employee = scoped_employee.strip().upper() if scoped_employee else None
        self._proc: subprocess.Popen[str] | None = None
        self._next_id = 1
        self.server_info: dict[str, Any] | None = None
        self.protocol_version: str | None = None

    def ensure_connected(self) -> None:
        if self._proc is not None and self._proc.poll() is None:
            return
        cmd = [sys.executable, self.server_script]
        if self.scoped_employee:
            cmd.extend(["--scoped-employee", self.scoped_employee])
        self._proc = subprocess.Popen(
            cmd,
            cwd=str(REPO_ROOT),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        init_result = self._request(
            "initialize",
            {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "worksense-streamlit-host", "version": "1.0.0"},
            },
        )
        self.protocol_version = init_result.get("protocolVersion")
        self.server_info = init_result.get("serverInfo")
        self._notify("notifications/initialized", {})

    def _notify(self, method: str, params: dict[str, Any]) -> None:
        if not self._proc or not self._proc.stdin:
            return
        self._proc.stdin.write(json.dumps({"jsonrpc": "2.0", "method": method, "params": params}) + "\n")
        self._proc.stdin.flush()

    def _request(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        if not self._proc or not self._proc.stdin or not self._proc.stdout:
            raise RuntimeError("MCP server process is not running")
        req_id = self._next_id
        self._next_id += 1
        payload = json.dumps({"jsonrpc": "2.0", "id": req_id, "method": method, "params": params})
        self._proc.stdin.write(payload + "\n")
        self._proc.stdin.flush()

        line = self._proc.stdout.readline()
        if not line:
            stderr_out = self._proc.stderr.read() if self._proc.stderr else ""
            raise RuntimeError(f"MCP server closed stdout unexpectedly: {stderr_out}")
        msg = json.loads(line)
        if "error" in msg:
            err = msg["error"]
            raise RuntimeError(f"MCP error ({err.get('code')}): {err.get('message')}")
        return msg.get("result", {})

    def get_status(self) -> dict[str, Any]:
        self.ensure_connected()
        tools = self._request("tools/list", {}).get("tools", [])
        resources = self._request("resources/list", {}).get("resources", [])
        prompts = self._request("prompts/list", {}).get("prompts", [])
        return {
            "connected": True,
            "protocol_version": self.protocol_version,
            "server_info": self.server_info,
            "tools": tools,
            "resources": resources,
            "prompts": prompts,
        }

    def list_tools(self) -> list[dict[str, Any]]:
        self.ensure_connected()
        return self._request("tools/list", {}).get("tools", [])

    def read_resource(self, uri: str) -> dict[str, Any]:
        self.ensure_connected()
        return self._request("resources/read", {"uri": uri})

    def call_tool_scoped(
        self,
        name: str,
        raw_args: dict[str, Any] | None,
        scoped_employee_id: str | None = None,
    ) -> dict[str, Any]:
        self.ensure_connected()
        args = dict(raw_args or {})
        effective_scope = scoped_employee_id or self.scoped_employee

        if effective_scope and name in EMPLOYEE_SCOPED_TOOLS:
            norm_scope = effective_scope.strip().upper()
            requested = str(args.get("employee_id") or norm_scope).strip().upper()
            if requested != norm_scope:
                return {
                    "structuredContent": {
                        "error": f"Privacy guardrail blocked access to {requested}; session is scoped to {norm_scope}."
                    },
                    "isError": True,
                }
            args["employee_id"] = norm_scope

        result = self._request("tools/call", {"name": name, "arguments": args})
        structured = result.get("structuredContent")
        if structured is None and result.get("content"):
            try:
                structured = json.loads(result["content"][0].get("text", "{}"))
            except json.JSONDecodeError:
                structured = {"text": result["content"][0].get("text", "")}
        return {
            "structuredContent": structured or {},
            "isError": bool(result.get("isError", False)),
        }

    def close(self) -> None:
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()
            try:
                self._proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self._proc.kill()
        self._proc = None


def run_gemini_mcp_agent(
    mcp_client: PythonMcpClient,
    gemini_api_key: str,
    employee_id: str,
    profile_summary: str,
    user_input: str,
    recent_messages: list[dict[str, str]],
    model: str = "gemini-3.5-flash-lite",
) -> dict[str, Any]:
    """Run a multi-step Gemini tool-calling loop backed by the Python MCP server."""
    if not gemini_api_key:
        raise ValueError("Missing GEMINI_API_KEY")

    mcp_tools = mcp_client.list_tools()
    openai_tools = [
        {
            "type": "function",
            "function": {
                "name": tool["name"],
                "description": tool.get("description", ""),
                "parameters": _strip_additional_properties(tool.get("inputSchema", {})),
            },
        }
        for tool in mcp_tools
    ]

    system_prompt = "\n".join(
        [
            "You are WorkSense AI, a privacy-first workplace wellbeing assistant connected to a Python Burnout & Recovery MCP Server.",
            f"Authenticated employee_id: {employee_id} ({profile_summary}).",
            "Always call the relevant MCP tools to retrieve live burnout scores, recovery recommendations, team forecasts, or what-if simulations before answering quantitative questions.",
            "Privacy & Safety Rules:",
            f"- Only inspect data for {employee_id} (or privacy-preserving aggregate team forecasts). Refuse requests about any other individual employee.",
            "- Burnout scores are operational workload proxies, not a medical or psychological diagnosis.",
            "- Keep responses concise, supportive, and grounded in tool outputs.",
        ]
    )

    messages: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
    for msg in recent_messages[-8:]:
        messages.append({"role": msg["role"], "content": msg["text"]})
    messages.append({"role": "user", "content": user_input})

    tool_trace: list[dict[str, Any]] = []
    local_env = load_local_env()
    chosen_model = (
        os.environ.get("GEMINI_MODEL", "").strip()
        or local_env.get("GEMINI_MODEL", "").strip()
        or model
    )

    for _ in range(4):
        resp = requests.post(
            GEMINI_OPENAI_ENDPOINT,
            headers={
                "Authorization": f"Bearer {gemini_api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": chosen_model,
                "messages": messages,
                "tools": openai_tools,
                "tool_choice": "auto",
                "temperature": 0.2,
            },
            timeout=30,
        )
        if not resp.ok:
            raise RuntimeError(f"Gemini API error ({resp.status_code}): {resp.text}")

        data = resp.json()
        assistant_msg = (data.get("choices") or [{}])[0].get("message")
        if not assistant_msg:
            raise RuntimeError("Gemini returned an empty response")

        tool_calls = assistant_msg.get("tool_calls") or []
        if not tool_calls:
            return {
                "reply": (assistant_msg.get("content") or "").strip() or "No response generated.",
                "tool_trace": tool_trace,
            }

        messages.append(
            {
                "role": "assistant",
                "content": assistant_msg.get("content") or "",
                "tool_calls": tool_calls,
            }
        )

        for tc in tool_calls:
            fn = tc.get("function", {})
            tool_name = fn.get("name", "")
            raw_args = fn.get("arguments") or "{}"
            try:
                parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
            except json.JSONDecodeError:
                parsed_args = {}

            call_result = mcp_client.call_tool_scoped(tool_name, parsed_args, scoped_employee_id=employee_id)
            tool_trace.append(
                {
                    "name": tool_name,
                    "arguments": parsed_args,
                    "result": call_result["structuredContent"],
                    "isError": call_result["isError"],
                }
            )
            messages.append(
                {
                    "role": "tool",
                    "tool_call_id": tc.get("id", ""),
                    "content": json.dumps(call_result["structuredContent"]),
                }
            )

    return {
        "reply": "I gathered your burnout metrics via MCP, but reached the tool-calling step limit. Try asking a more specific question.",
        "tool_trace": tool_trace,
    }