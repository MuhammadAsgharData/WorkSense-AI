"""Unit and stdio protocol integration tests for the WorkSense AI MCP Server."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from mcp_server.burnout_engine import DEFAULT_CSV_PATH, BurnoutEngine, compute_burnout_score
from mcp_server.mcp_client import PythonMcpClient
from mcp_server.server import (
    DIRECTORY_RESOURCE_URI,
    METHODOLOGY_RESOURCE_URI,
    WorkSenseMCPServer,
)

REPO_ROOT = Path(__file__).resolve().parent.parent


def test_compute_burnout_score_scales_with_overtime_and_pto() -> None:
    low = compute_burnout_score(
        overtime_hours_week=0.0,
        after_hours_min_week=40.0,
        pto_days_week=1.0,
        workload_trend_4w=32.0,
        baseline_hours=40.0,
        baseline_after_hrs=120.0,
        baseline_pto=0.0,
    )
    high = compute_burnout_score(
        overtime_hours_week=18.0,
        after_hours_min_week=420.0,
        pto_days_week=0.0,
        workload_trend_4w=58.0,
        baseline_hours=40.0,
        baseline_after_hrs=120.0,
        baseline_pto=0.5,
    )
    assert low["burnout_score"] == 0.0
    assert low["burnout_category"] == "Low"
    assert high["burnout_score"] >= 65.0
    assert high["burnout_category"] in {"High", "Critical"}


def test_burnout_engine_assessment_recommendation_and_simulation() -> None:
    engine = BurnoutEngine(DEFAULT_CSV_PATH)
    assessment = engine.get_burnout_assessment("ENG_0001")
    assert assessment["employee_id"] == "ENG_0001"
    assert len(assessment["recent_8_weeks"]) == 8

    rec = engine.get_recovery_recommendation("ENG_0001")
    assert rec["employee_id"] == "ENG_0001"
    assert len(rec["workload_forecast_4w"]) == 4
    assert rec["urgency"] in {"Low", "Medium", "High"}

    sim = engine.simulate_burnout_scenario("ENG_0001", overtime_hours_delta=-4.0, planned_pto_days=2.0)
    assert sim["current"]["modeled_burnout_score"] == sim["current"]["recorded_burnout_score"]
    assert sim["simulated"]["planned_pto_days"] == 2.0
    assert sim["simulated"]["modeled_burnout_score"] <= sim["current"]["modeled_burnout_score"]

    team = engine.get_team_workload_forecast(assessment["team"])
    assert team["team"] == assessment["team"]
    assert len(team["next_4_weeks"]) == 4


def test_mcp_server_privacy_scoping_blocks_other_employees() -> None:
    engine = BurnoutEngine(DEFAULT_CSV_PATH)
    server = WorkSenseMCPServer(engine=engine, scoped_employee="ENG_0001")

    allowed = server.call_tool("get_burnout_assessment", {"employee_id": "ENG_0001"})
    assert allowed["isError"] is False

    blocked = server.call_tool("get_burnout_assessment", {"employee_id": "ENG_0002"})
    assert blocked["isError"] is True
    assert "Access denied" in blocked["structuredContent"]["error"]


def test_mcp_stdio_protocol_end_to_end() -> None:
    requests = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}},
        {"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        {
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "get_burnout_assessment", "arguments": {"employee_id": "ENG_0001"}},
        },
        {
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {"name": "get_recovery_recommendation", "arguments": {"employee_id": "ENG_0001"}},
        },
        {
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "simulate_burnout_scenario",
                "arguments": {"employee_id": "ENG_0001", "planned_pto_days": 2},
            },
        },
        {
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {
                "name": "compute_burnout_score",
                "arguments": {
                    "overtime_hours_week": 10,
                    "after_hours_min_week": 240,
                    "pto_days_week": 0,
                    "total_hours_worked": 50,
                    "baseline_hours": 40,
                },
            },
        },
        {
            "jsonrpc": "2.0",
            "id": 7,
            "method": "tools/call",
            "params": {"name": "get_team_workload_forecast", "arguments": {"team": "Qa Automation"}},
        },
        {"jsonrpc": "2.0", "id": 8, "method": "resources/list", "params": {}},
        {
            "jsonrpc": "2.0",
            "id": 9,
            "method": "resources/read",
            "params": {"uri": METHODOLOGY_RESOURCE_URI},
        },
        {
            "jsonrpc": "2.0",
            "id": 10,
            "method": "resources/read",
            "params": {"uri": DIRECTORY_RESOURCE_URI},
        },
        {"jsonrpc": "2.0", "id": 11, "method": "prompts/list", "params": {}},
        {
            "jsonrpc": "2.0",
            "id": 12,
            "method": "prompts/get",
            "params": {"name": "pto_timing_advisor", "arguments": {"employee_id": "ENG_0001"}},
        },
        {"jsonrpc": "2.0", "id": 13, "method": "unknown/method", "params": {}},
    ]

    stdin_payload = "\n".join(json.dumps(r) for r in requests) + "\n"
    proc = subprocess.run(
        [sys.executable, str(REPO_ROOT / "mcp_server" / "server.py")],
        input=stdin_payload,
        text=True,
        capture_output=True,
        check=True,
        timeout=20,
    )

    lines = [json.loads(line) for line in proc.stdout.strip().splitlines() if line.strip()]
    by_id = {msg["id"]: msg for msg in lines}

    assert len(lines) == 13  # Notification id=None produces no output line.
    assert by_id[1]["result"]["serverInfo"]["name"] == "worksense-burnout-mcp"

    tool_names = {t["name"] for t in by_id[2]["result"]["tools"]}
    assert tool_names == {
        "get_burnout_assessment",
        "get_recovery_recommendation",
        "simulate_burnout_scenario",
        "compute_burnout_score",
        "get_team_workload_forecast",
    }

    assert by_id[3]["result"]["structuredContent"]["employee_id"] == "ENG_0001"
    assert by_id[4]["result"]["structuredContent"]["best_pto_window"]
    assert by_id[5]["result"]["structuredContent"]["simulated"]["planned_pto_days"] == 2.0
    assert by_id[6]["result"]["structuredContent"]["burnout_score"] > 0
    assert by_id[7]["result"]["structuredContent"]["team"] == "Qa Automation"
    assert len(by_id[8]["result"]["resources"]) == 2
    assert "Burnout Scoring" in by_id[9]["result"]["contents"][0]["text"]
    assert "ENG_0001" in by_id[10]["result"]["contents"][0]["text"]
    assert len(by_id[11]["result"]["prompts"]) == 2
    assert "ENG_0001" in by_id[12]["result"]["messages"][0]["content"]["text"]
    assert by_id[13]["error"]["code"] == -32601


def test_python_mcp_client_for_streamlit() -> None:
    client = PythonMcpClient(scoped_employee="ENG_0001")
    try:
        status = client.get_status()
        assert status["connected"] is True
        assert len(status["tools"]) == 5

        ok = client.call_tool_scoped("get_burnout_assessment", {"employee_id": "ENG_0001"})
        assert ok["isError"] is False
        assert ok["structuredContent"]["employee_id"] == "ENG_0001"

        blocked = client.call_tool_scoped("get_burnout_assessment", {"employee_id": "ENG_0002"})
        assert blocked["isError"] is True
        assert "Privacy guardrail" in blocked["structuredContent"]["error"]
    finally:
        client.close()
