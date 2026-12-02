"""Model Context Protocol (MCP) stdio server for WorkSense AI.

Implements JSON-RPC 2.0 over newline-delimited stdio per the MCP specification,
exposing WorkSense burnout scoring, recovery recommendations, simulations,
methodology resources, and reusable prompt templates.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from mcp_server.burnout_engine import DEFAULT_CSV_PATH, BurnoutEngine, compute_burnout_score

SUPPORTED_PROTOCOL_VERSIONS = ("2025-03-26", "2024-11-05")
SERVER_INFO = {"name": "worksense-burnout-mcp", "version": "1.0.0"}

METHODOLOGY_RESOURCE_URI = "worksense://methodology/burnout-model"
DIRECTORY_RESOURCE_URI = "worksense://employees/directory"

METHODOLOGY_DOC = """# WorkSense AI — Burnout Scoring & Recovery Methodology

## 1. Burnout Score Model (0–100)
WorkSense computes a weekly burnout score using four weighted signals:
- **Overtime hours (35%)**: Weekly hours worked beyond standard 40h.
- **After-hours minutes (25%)**: Late/off-hours activity minutes per week.
- **Recovery / PTO deficit (20%)**: Absence of recent paid time off or recovery breaks.
- **Workload vs. baseline (20%)**: Total weekly hours relative to the engineer's historical baseline.

Risk tiers: `Low` (0–34.9), `Moderate` (35–64.9), `High` (65–79.9), `Critical` (80–100).

## 2. 4-Step Recovery Recommendation Engine (`WorkSenseRecommendations`)
1. **Burnout Risk**: Latest engineered burnout score.
2. **Recovery Deficit (0–100)**: Combines weeks since last PTO break (up to 60 pts) with elevated meeting load vs. personal average (up to 40 pts).
3. **Team Workload Forecast (Next 4 Weeks)**: Uses aggregated team patterns (Light < 90% avg, Heavy > 110% avg) to identify the lowest-friction recovery window.
4. **Actionable Recommendation**: Combines `need = burnout_risk + recovery_deficit` with the earliest light forecast week.

## 3. Privacy, Limitations & Responsible AI Use
- **Employee Scoping**: Individual queries are strictly scoped to the authenticated `employee_id`. Team forecasts expose only aggregated team averages—never peer records.
- **Not a Medical Diagnosis**: Burnout scores are operational workload proxies (hours, meetings, PTO), not clinical or psychological evaluations.
- **Human-in-the-Loop**: AI agents should present recommendations as supportive options and encourage direct conversation with managers or wellbeing resources when risk is high.
"""


def get_tool_definitions() -> list[dict[str, Any]]:
    """Return MCP tool definitions with JSON Schema input schemas."""
    return [
        {
            "name": "get_burnout_assessment",
            "description": (
                "Fetch an employee's current burnout score, risk category, overtime, days without break, "
                "available PTO, and 8-week burnout trend from the Python dataset engine."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "employee_id": {
                        "type": "string",
                        "description": "Employee identifier (for example, ENG_0001)."
                    }
                },
                "required": ["employee_id"],
                "additionalProperties": False,
            },
        },
        {
            "name": "get_recovery_recommendation",
            "description": (
                "Run the 4-step WorkSense recommendation pipeline to compute recovery deficit, "
                "need score, urgency, best upcoming PTO timing, and 4-week team workload outlook."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "employee_id": {
                        "type": "string",
                        "description": "Employee identifier (for example, ENG_0001)."
                    }
                },
                "required": ["employee_id"],
                "additionalProperties": False,
            },
        },
        {
            "name": "simulate_burnout_scenario",
            "description": (
                "Simulate how changes in weekly overtime hours, after-hours minutes, or planned PTO days "
                "affect an employee's projected burnout score and recovery deficit."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "employee_id": {
                        "type": "string",
                        "description": "Employee identifier (for example, ENG_0001)."
                    },
                    "overtime_hours_delta": {
                        "type": "number",
                        "description": "Change in weekly overtime hours (negative to reduce, positive to add).",
                        "default": 0,
                    },
                    "after_hours_min_delta": {
                        "type": "number",
                        "description": "Change in weekly after-hours minutes (negative to reduce, positive to add).",
                        "default": 0,
                    },
                    "planned_pto_days": {
                        "type": "number",
                        "description": "Number of PTO days planned for the simulated week (0 to 5).",
                        "default": 0,
                    },
                },
                "required": ["employee_id"],
                "additionalProperties": False,
            },
        },
        {
            "name": "compute_burnout_score",
            "description": (
                "Run the standalone Python 35/25/20/20 burnout predictor formula (O, A, R, W) on weekly inputs "
                "(overtime, after-hours minutes, PTO days, 4-week workload trend, and personal baselines)."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "overtime_hours_week": {"type": "number", "description": "Overtime hours worked in the week."},
                    "after_hours_min_week": {"type": "number", "description": "After-hours minutes worked in the week."},
                    "pto_days_week": {"type": "number", "description": "PTO days taken in the week."},
                    "workload_trend_4w": {
                        "type": "number",
                        "description": "4-week rolling average hours worked (falls back to total_hours_worked if omitted).",
                    },
                    "total_hours_worked": {
                        "type": "number",
                        "description": "Optional total hours worked in the week if workload_trend_4w is omitted.",
                    },
                    "baseline_hours": {
                        "type": "number",
                        "description": "Personal weekly baseline hours (defaults to 40).",
                        "default": 40,
                    },
                    "baseline_after_hrs": {
                        "type": "number",
                        "description": "Personal baseline after-hours minutes/week (defaults to 120).",
                        "default": 120,
                    },
                    "baseline_pto": {
                        "type": "number",
                        "description": "Personal baseline PTO days/week (defaults to 0).",
                        "default": 0,
                    },
                },
                "required": ["overtime_hours_week", "after_hours_min_week", "pto_days_week"],
                "additionalProperties": False,
            },
        },
        {
            "name": "get_team_workload_forecast",
            "description": (
                "Return privacy-preserving aggregated team workload patterns (average weekly hours and "
                "4-week light/moderate/heavy outlook) without exposing individual peer records."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "team": {
                        "type": "string",
                        "description": "Team name (for example, 'Qa Automation')."
                    }
                },
                "required": ["team"],
                "additionalProperties": False,
            },
        },
    ]


def get_resource_definitions() -> list[dict[str, Any]]:
    """Return MCP resource metadata."""
    return [
        {
            "uri": METHODOLOGY_RESOURCE_URI,
            "name": "WorkSense Burnout Methodology & AI Safeguards",
            "description": "Scoring weights, recovery rubric, privacy guarantees, and AI limitations.",
            "mimeType": "text/markdown",
        },
        {
            "uri": DIRECTORY_RESOURCE_URI,
            "name": "Employee & Team Directory Index",
            "description": "Non-sensitive index of sample employee IDs and available engineering teams.",
            "mimeType": "application/json",
        },
    ]


def get_prompt_definitions() -> list[dict[str, Any]]:
    """Return reusable MCP prompt templates."""
    return [
        {
            "name": "weekly_wellbeing_checkin",
            "description": "Run a grounded weekly burnout check-in using assessment and recovery tools.",
            "arguments": [
                {
                    "name": "employee_id",
                    "description": "Employee ID to inspect (e.g., ENG_0001).",
                    "required": True,
                }
            ],
        },
        {
            "name": "pto_timing_advisor",
            "description": "Find the optimal recovery window and simulate PTO impact for an employee.",
            "arguments": [
                {
                    "name": "employee_id",
                    "description": "Employee ID to advise (e.g., ENG_0001).",
                    "required": True,
                }
            ],
        },
    ]


class WorkSenseMCPServer:
    """Handles MCP JSON-RPC 2.0 requests against the Python BurnoutEngine."""

    def __init__(self, engine: BurnoutEngine, scoped_employee: str | None = None) -> None:
        self.engine = engine
        self.scoped_employee = scoped_employee.strip().upper() if scoped_employee else None

    def _check_employee_scope(self, employee_id: str) -> str | None:
        normalized = employee_id.strip().upper()
        if not normalized:
            return "Missing required parameter 'employee_id'."
        if self.scoped_employee and normalized != self.scoped_employee:
            return (
                f"Access denied: this session is scoped to {self.scoped_employee} "
                f"and cannot query {normalized}."
            )
        return None

    def call_tool(self, name: str, arguments: dict[str, Any] | None) -> dict[str, Any]:
        args = arguments or {}

        if name in {"get_burnout_assessment", "get_recovery_recommendation", "simulate_burnout_scenario"}:
            emp_id = str(args.get("employee_id", ""))
            scope_error = self._check_employee_scope(emp_id)
            if scope_error:
                return self._tool_result({"error": scope_error}, is_error=True)

        if name == "get_burnout_assessment":
            result = self.engine.get_burnout_assessment(str(args["employee_id"]))
            return self._tool_result(result, is_error="error" in result)

        if name == "get_recovery_recommendation":
            result = self.engine.get_recovery_recommendation(str(args["employee_id"]))
            return self._tool_result(result, is_error="error" in result)

        if name == "simulate_burnout_scenario":
            result = self.engine.simulate_burnout_scenario(
                employee_id=str(args["employee_id"]),
                overtime_hours_delta=float(args.get("overtime_hours_delta", 0.0)),
                after_hours_min_delta=float(args.get("after_hours_min_delta", 0.0)),
                planned_pto_days=float(args.get("planned_pto_days", 0.0)),
            )
            return self._tool_result(result, is_error="error" in result)

        if name == "compute_burnout_score":
            workload_trend = args.get("workload_trend_4w", args.get("total_hours_worked", args.get("baseline_hours", 40.0)))
            result = compute_burnout_score(
                overtime_hours_week=float(args["overtime_hours_week"]),
                after_hours_min_week=float(args["after_hours_min_week"]),
                pto_days_week=float(args["pto_days_week"]),
                workload_trend_4w=float(workload_trend),
                baseline_hours=float(args.get("baseline_hours", 40.0)),
                baseline_after_hrs=float(args.get("baseline_after_hrs", 120.0)),
                baseline_pto=float(args.get("baseline_pto", 0.0)),
            )
            return self._tool_result(result, is_error=False)

        if name == "get_team_workload_forecast":
            team = str(args.get("team", ""))
            if not team.strip():
                return self._tool_result({"error": "Missing required parameter 'team'."}, is_error=True)
            result = self.engine.get_team_workload_forecast(team)
            return self._tool_result(result, is_error="error" in result)

        return self._tool_result({"error": f"Unknown tool: {name}"}, is_error=True)

    @staticmethod
    def _tool_result(payload: dict[str, Any], is_error: bool) -> dict[str, Any]:
        return {
            "content": [{"type": "text", "text": json.dumps(payload, indent=2)}],
            "structuredContent": payload,
            "isError": is_error,
        }

    def read_resource(self, uri: str) -> dict[str, Any]:
        if uri == METHODOLOGY_RESOURCE_URI:
            return {
                "contents": [
                    {
                        "uri": uri,
                        "mimeType": "text/markdown",
                        "text": METHODOLOGY_DOC,
                    }
                ]
            }
        if uri == DIRECTORY_RESOURCE_URI:
            directory = self.engine.list_directory()
            return {
                "contents": [
                    {
                        "uri": uri,
                        "mimeType": "application/json",
                        "text": json.dumps(directory, indent=2),
                    }
                ]
            }
        raise KeyError(f"Resource not found: {uri}")

    @staticmethod
    def get_prompt(name: str, arguments: dict[str, Any] | None) -> dict[str, Any]:
        args = arguments or {}
        employee_id = str(args.get("employee_id", "ENG_0001")).strip().upper()
        if name == "weekly_wellbeing_checkin":
            return {
                "description": "Weekly burnout assessment and recovery check-in.",
                "messages": [
                    {
                        "role": "user",
                        "content": {
                            "type": "text",
                            "text": (
                                f"Perform a weekly wellbeing check-in for employee {employee_id}. "
                                f"Call `get_burnout_assessment` and `get_recovery_recommendation` for {employee_id}, "
                                "summarize the burnout score, key drivers, and recommended next steps concisely, "
                                "and note that scores are workload proxies rather than medical advice."
                            ),
                        },
                    }
                ],
            }
        if name == "pto_timing_advisor":
            return {
                "description": "PTO timing advisor comparing team light weeks and simulated recovery impact.",
                "messages": [
                    {
                        "role": "user",
                        "content": {
                            "type": "text",
                            "text": (
                                f"Help employee {employee_id} plan time off. "
                                f"Call `get_recovery_recommendation` and `simulate_burnout_scenario` with "
                                "planned_pto_days=2 to compare current risk vs. taking a 2-day break during the "
                                "earliest light team workload week."
                            ),
                        },
                    }
                ],
            }
        raise KeyError(f"Prompt not found: {name}")

    def handle_request(self, message: dict[str, Any]) -> dict[str, Any] | None:
        """Process a single JSON-RPC 2.0 request or notification."""
        req_id = message.get("id")
        method = message.get("method", "")
        params = message.get("params") or {}

        # Notifications do not have an `id` and expect no response.
        if req_id is None:
            return None

        try:
            if method == "initialize":
                requested_version = params.get("protocolVersion", SUPPORTED_PROTOCOL_VERSIONS[0])
                protocol_version = (
                    requested_version
                    if requested_version in SUPPORTED_PROTOCOL_VERSIONS
                    else SUPPORTED_PROTOCOL_VERSIONS[0]
                )
                return self._ok(
                    req_id,
                    {
                        "protocolVersion": protocol_version,
                        "capabilities": {
                            "tools": {"listChanged": False},
                            "resources": {"subscribe": False, "listChanged": False},
                            "prompts": {"listChanged": False},
                        },
                        "serverInfo": SERVER_INFO,
                    },
                )

            if method == "ping":
                return self._ok(req_id, {})

            if method == "tools/list":
                return self._ok(req_id, {"tools": get_tool_definitions()})

            if method == "tools/call":
                tool_name = str(params.get("name", ""))
                tool_args = params.get("arguments")
                return self._ok(req_id, self.call_tool(tool_name, tool_args))

            if method == "resources/list":
                return self._ok(req_id, {"resources": get_resource_definitions()})

            if method == "resources/read":
                uri = str(params.get("uri", ""))
                return self._ok(req_id, self.read_resource(uri))

            if method == "prompts/list":
                return self._ok(req_id, {"prompts": get_prompt_definitions()})

            if method == "prompts/get":
                prompt_name = str(params.get("name", ""))
                prompt_args = params.get("arguments")
                return self._ok(req_id, self.get_prompt(prompt_name, prompt_args))

            return self._error(req_id, -32601, f"Method not found: {method}")
        except KeyError as exc:
            return self._error(req_id, -32602, str(exc))
        except Exception as exc:  # noqa: BLE001
            return self._error(req_id, -32603, f"Internal error: {exc}")

    @staticmethod
    def _ok(req_id: Any, result: dict[str, Any]) -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": req_id, "result": result}

    @staticmethod
    def _error(req_id: Any, code: int, message: str) -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


def run_stdio_server(csv_path: Path | str = DEFAULT_CSV_PATH, scoped_employee: str | None = None) -> None:
    """Run the MCP JSON-RPC 2.0 loop over stdin/stdout."""
    engine = BurnoutEngine(csv_path=csv_path)
    server = WorkSenseMCPServer(engine=engine, scoped_employee=scoped_employee)
    print(
        f"[worksense-burnout-mcp] Ready with {len(engine.employees)} employees across {len(engine.teams)} teams.",
        file=sys.stderr,
        flush=True,
    )

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError as exc:
            error_resp = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": f"Parse error: {exc}"}}
            sys.stdout.write(json.dumps(error_resp) + "\n")
            sys.stdout.flush()
            continue

        response = server.handle_request(message)
        if response is not None:
            sys.stdout.write(json.dumps(response) + "\n")
            sys.stdout.flush()


def main() -> None:
    parser = argparse.ArgumentParser(description="WorkSense AI Burnout Model Context Protocol (MCP) Server")
    parser.add_argument("--csv", default=str(DEFAULT_CSV_PATH), help="Path to final_burnout_master.csv")
    parser.add_argument(
        "--scoped-employee",
        default=os.environ.get("WORKSENSE_SCOPED_EMPLOYEE"),
        help="Optional employee ID to enforce single-user privacy scoping",
    )
    args = parser.parse_args()
    run_stdio_server(csv_path=args.csv, scoped_employee=args.scoped_employee)


if __name__ == "__main__":
    main()
