"""WorkSense AI — Streamlit App powered by the Python MCP Server & Gemini."""

from __future__ import annotations

import json
import os
from datetime import date
from typing import Any

import pandas as pd
import plotly.graph_objects as go
import streamlit as st

from mcp_server.mcp_client import PythonMcpClient, load_local_env, run_gemini_mcp_agent
from mcp_server.server import METHODOLOGY_RESOURCE_URI

st.set_page_config(
    page_title="WorkSense AI — Burnout Intelligence",
    page_icon="WS",
    layout="wide",
    initial_sidebar_state="expanded",
)

CUSTOM_CSS = """
<style>
  .stApp {
    background-color: #f8fafc;
    color: #0f172a;
  }
  .block-container {
    padding-top: 1.5rem;
    padding-bottom: 2rem;
    max-width: 1280px;
  }
  div[data-testid="stMetric"] {
    background-color: #ffffff;
    border: 1px solid #e2e8f0;
    border-radius: 12px;
    padding: 14px 16px;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  }
  div[data-testid="stMetric"] label {
    color: #64748b;
    font-size: 0.78rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .ws-banner {
    background: #ffffff;
    border: 1px solid #e2e8f0;
    border-radius: 10px;
    padding: 10px 14px;
    font-size: 0.88rem;
    color: #475569;
    margin-bottom: 12px;
  }
  .ws-card {
    background: #ffffff;
    border: 1px solid #e2e8f0;
    border-radius: 12px;
    padding: 16px 18px;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
    margin-bottom: 12px;
  }
  .ws-pill {
    display: inline-block;
    border-radius: 999px;
    padding: 3px 10px;
    font-size: 0.76rem;
    font-weight: 600;
  }
  .ws-pill-low { background: #ecfdf5; color: #059669; border: 1px solid #a7f3d0; }
  .ws-pill-moderate { background: #fffbeb; color: #d97706; border: 1px solid #fde68a; }
  .ws-pill-high, .ws-pill-critical { background: #fef2f2; color: #dc2626; border: 1px solid #fecaca; }
  .ws-footer {
    margin-top: 20px;
    padding-top: 12px;
    border-top: 1px solid #e2e8f0;
    font-size: 0.78rem;
    color: #64748b;
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
"""
st.markdown(CUSTOM_CSS, unsafe_allow_html=True)


def get_secret(key: str) -> str:
    """Resolve API key from Streamlit secrets, process env, or local .env file."""
    try:
        if key in st.secrets:
            val = str(st.secrets[key]).strip()
            if val:
                return val
    except Exception:  # noqa: BLE001
        pass

    env_val = os.environ.get(key, "").strip()
    if env_val:
        return env_val

    local_env = load_local_env()
    return local_env.get(key, "").strip()


@st.cache_resource
def get_mcp_client() -> tuple[PythonMcpClient | None, str]:
    """Create and connect the Python MCP stdio client once per server process."""
    try:
        client = PythonMcpClient()
        client.ensure_connected()
        return client, ""
    except Exception as exc:  # noqa: BLE001
        return None, str(exc)


def offline_fallback_reply(user_input: str, assessment: dict[str, Any], rec: dict[str, Any]) -> str:
    """Deterministic fallback when GEMINI_API_KEY is not configured."""
    text = user_input.lower()
    if "pto" in text or "time off" in text or "break" in text or "simulate" in text:
        return (
            f"Your current burnout score is {assessment['burnout_score']} ({assessment['burnout_category']}). "
            f"Recommended action: {rec['recommendation']} (best week: {rec['best_pto_window_label']}). "
            "Configure GEMINI_API_KEY in Streamlit Secrets or .env to run full multi-step AI simulations."
        )
    if "focus" in text or "plan" in text:
        return (
            f"Focus plan for {assessment['employee_id']}: protect two 90-minute no-meeting blocks this week, "
            f"cap after-hours work (currently {assessment['after_hours_min_week']}m/wk), "
            f"and target recovery during {rec['best_pto_window_label']}."
        )
    return (
        f"{assessment['employee_id']} is at {assessment['burnout_score']} ({assessment['burnout_category']} risk) "
        f"with {assessment['total_hours_worked']}h worked and {assessment['overtime_hours_week']}h overtime. "
        f"Top recommendation: {rec['recommendation']}."
    )


def submit_agent_message(
    prompt: str,
    mcp_client: PythonMcpClient,
    gemini_key: str,
    employee_id: str,
    assessment: dict[str, Any],
    rec: dict[str, Any],
) -> None:
    st.session_state.messages.append({"role": "user", "text": prompt})
    profile_summary = (
        f"{assessment['employee_name']}, {assessment['role_level']}, team={assessment['team']}"
    )
    if gemini_key:
        try:
            result = run_gemini_mcp_agent(
                mcp_client=mcp_client,
                gemini_api_key=gemini_key,
                employee_id=employee_id,
                profile_summary=profile_summary,
                user_input=prompt,
                recent_messages=st.session_state.messages[:-1],
            )
            st.session_state.messages.append(
                {
                    "role": "assistant",
                    "text": result["reply"],
                    "tool_trace": result.get("tool_trace", []),
                }
            )
            st.session_state.chat_mode = "gemini-mcp"
            return
        except Exception as exc:  # noqa: BLE001
            st.session_state.chat_error = str(exc)

    fallback = offline_fallback_reply(prompt, assessment, rec)
    st.session_state.messages.append({"role": "assistant", "text": fallback, "tool_trace": []})
    st.session_state.chat_mode = "fallback"


def init_session_state() -> None:
    if "employee_id" not in st.session_state:
        st.session_state.employee_id = "ENG_0001"
    if "display_name" not in st.session_state:
        st.session_state.display_name = ""
    if "messages" not in st.session_state:
        st.session_state.messages = []
    if "chat_employee" not in st.session_state:
        st.session_state.chat_employee = ""
    if "chat_mode" not in st.session_state:
        st.session_state.chat_mode = "idle"
    if "chat_error" not in st.session_state:
        st.session_state.chat_error = ""


def render_workload_chart(recent_weeks: list[dict[str, Any]], baseline_hours: float) -> go.Figure:
    last_4 = recent_weeks[-4:]
    labels = [f"W{i + 5}" for i in range(len(last_4))]
    hours = [row["total_hours_worked"] for row in last_4]
    fig = go.Figure()
    fig.add_trace(
        go.Bar(
            x=labels,
            y=hours,
            marker_color="#2563eb",
            name="Hours worked",
            text=[f"{h:.1f}h" for h in hours],
            textposition="outside",
        )
    )
    fig.add_hline(
        y=baseline_hours,
        line_dash="dot",
        line_color="#059669",
        annotation_text=f"Baseline {baseline_hours:.1f}h",
        annotation_position="top right",
    )
    fig.update_layout(
        height=250,
        margin=dict(l=10, r=10, t=28, b=10),
        paper_bgcolor="rgba(0,0,0,0)",
        plot_bgcolor="rgba(0,0,0,0)",
        yaxis=dict(title="Hours", gridcolor="#e2e8f0", range=[0, max([*hours, baseline_hours, 40]) + 10]),
        xaxis=dict(showgrid=False),
        showlegend=False,
    )
    return fig


def render_burnout_trend_chart(recent_weeks: list[dict[str, Any]]) -> go.Figure:
    labels = [f"W{i + 1}" for i in range(len(recent_weeks))]
    scores = [row["burnout_score"] for row in recent_weeks]
    fig = go.Figure()
    fig.add_trace(
        go.Scatter(
            x=labels,
            y=scores,
            mode="lines+markers",
            line=dict(color="#2563eb", width=2.5),
            marker=dict(color="#ffffff", size=8, line=dict(color="#2563eb", width=2)),
            name="Burnout Score",
        )
    )
    fig.update_layout(
        height=250,
        margin=dict(l=10, r=10, t=28, b=10),
        paper_bgcolor="rgba(0,0,0,0)",
        plot_bgcolor="rgba(0,0,0,0)",
        yaxis=dict(title="Score (0–100)", gridcolor="#e2e8f0", range=[0, max([*scores, 40]) + 10]),
        xaxis=dict(showgrid=False),
        showlegend=False,
    )
    return fig


def main() -> None:
    init_session_state()
    mcp_client, mcp_error = get_mcp_client()
    gemini_key = get_secret("GEMINI_API_KEY")

    with st.sidebar:
        st.title("WorkSense AI")
        st.caption("Personal Burnout Intelligence · Python + MCP")

        preset_col1, preset_col2 = st.columns(2)
        if preset_col1.button("ENG_0001 (Low)", width="stretch"):
            st.session_state.employee_id = "ENG_0001"
            st.session_state.display_name = ""
            st.rerun()
        if preset_col2.button("ENG_0022 (Mod)", width="stretch"):
            st.session_state.employee_id = "ENG_0022"
            st.session_state.display_name = ""
            st.rerun()

        custom_id = st.text_input(
            "Employee ID (ENG_0001 – ENG_0500)",
            value=st.session_state.employee_id,
        ).strip().upper()
        if custom_id and custom_id != st.session_state.employee_id:
            st.session_state.employee_id = custom_id

        st.session_state.display_name = st.text_input(
            "Display Name (optional)",
            value=st.session_state.display_name,
            placeholder="e.g., Asghar",
        ).strip()

        st.divider()
        if mcp_client is None:
            st.error(f"MCP Connection Failed: {mcp_error}")
            if st.button("Retry MCP Connection", width="stretch"):
                get_mcp_client.clear()
                st.rerun()
            st.stop()

        mcp_status = mcp_client.get_status()
        st.success(
            f"MCP Connected · {len(mcp_status['tools'])} tools ({mcp_status['server_info']['name']})"
        )
        if gemini_key:
            st.info("Gemini + Python MCP Agent ready")
        else:
            st.warning("GEMINI_API_KEY not found — using local fallback replies.")

        with st.expander("Inspect MCP Tools & Resources"):
            st.markdown("**Tools**")
            for tool in mcp_status["tools"]:
                st.markdown(f"- `{tool['name']}`")
            st.markdown("**Resources**")
            for res in mcp_status["resources"]:
                st.markdown(f"- `{res['uri']}`")
            if st.button("Read Methodology Resource"):
                doc = mcp_client.read_resource(METHODOLOGY_RESOURCE_URI)
                st.markdown(doc["contents"][0]["text"])

    employee_id = st.session_state.employee_id
    assessment_res = mcp_client.call_tool_scoped(
        "get_burnout_assessment", {"employee_id": employee_id}, scoped_employee_id=employee_id
    )
    if assessment_res["isError"]:
        st.error(assessment_res["structuredContent"].get("error", f"Employee {employee_id} not found."))
        st.stop()

    rec_res = mcp_client.call_tool_scoped(
        "get_recovery_recommendation", {"employee_id": employee_id}, scoped_employee_id=employee_id
    )
    assessment = assessment_res["structuredContent"]
    rec = rec_res["structuredContent"]

    if st.session_state.chat_employee != employee_id:
        st.session_state.chat_employee = employee_id
        st.session_state.chat_error = ""
        st.session_state.messages = [
            {
                "role": "assistant",
                "text": (
                    f"Loaded **{assessment['employee_id']}** ({assessment['role_level']} · {assessment['team']}). "
                    f"Current burnout score is **{assessment['burnout_score']}** ({assessment['burnout_category']}). "
                    "Ask me about your workload, PTO timing, or run a what-if simulation."
                ),
                "tool_trace": [],
            }
        ]

    resolved_name = st.session_state.display_name or assessment["employee_name"]
    category = str(assessment["burnout_category"])
    pill_class = f"ws-pill ws-pill-{category.lower()}"

    top_left, top_right = st.columns([5, 1])
    with top_left:
        st.markdown(
            f"<div class='ws-banner'><strong>{date.today().strftime('%a %b %d, %Y')}</strong> · "
            f"{assessment['meetings_count_week']} meetings this week · "
            f"{assessment['overtime_hours_week']}h overtime · "
            f"Best PTO window: <strong>{rec['best_pto_window']}</strong></div>",
            unsafe_allow_html=True,
        )
    with top_right:
        plan_today_clicked = st.button("Plan today", width="stretch")

    header_col1, header_col2 = st.columns([4, 1])
    with header_col1:
        st.subheader(resolved_name)
        st.caption(f"{assessment['role_level']} · {assessment['team']} · {assessment['employee_id']}")
    with header_col2:
        st.markdown(
            f"<div style='text-align:right;margin-top:8px;'><span class='{pill_class}'>{category} risk</span></div>",
            unsafe_allow_html=True,
        )

    m1, m2, m3, m4 = st.columns(4)
    m1.metric("Burnout Score", f"{assessment['burnout_score']}", f"{category} tier (0–100)")
    m2.metric(
        "Hours This Week",
        f"{assessment['total_hours_worked']}h",
        f"+{assessment['overtime_hours_week']}h overtime",
    )
    m3.metric("Days Without Break", f"{assessment['days_without_break']}", "Since last PTO")
    m4.metric("PTO Available", f"{assessment['pto_available_days']}d", f"Best: {rec['best_pto_window']}")

    chart_col1, chart_col2 = st.columns([1, 1.35])
    with chart_col1:
        st.markdown("**Weekly Load vs Baseline**")
        st.plotly_chart(
            render_workload_chart(assessment["recent_8_weeks"], float(assessment["baseline_hours"])),
            width="stretch",
        )
    with chart_col2:
        st.markdown("**8-Week Burnout Trend**")
        st.plotly_chart(render_burnout_trend_chart(assessment["recent_8_weeks"]), width="stretch")

    # Interactive Python 35/25/20/20 Burnout Simulator
    with st.container(border=True):
        sim_h1, sim_h2 = st.columns([3, 1])
        with sim_h1:
            st.markdown("### Python 35/25/20/20 Burnout Simulator")
            st.caption("Live what-if scoring via MCP tool `simulate_burnout_scenario`")
        s_col1, s_col2 = st.columns(2)
        with s_col1:
            overtime_delta = st.slider("Overtime change (hours)", -10.0, 10.0, 0.0, 1.0)
            after_hours_delta = st.slider("After-hours change (minutes)", -180, 180, 0, 15)
            planned_pto = st.slider("Planned PTO days", 0.0, 5.0, 0.0, 0.5)

        sim_res = mcp_client.call_tool_scoped(
            "simulate_burnout_scenario",
            {
                "employee_id": employee_id,
                "overtime_hours_delta": overtime_delta,
                "after_hours_min_delta": after_hours_delta,
                "planned_pto_days": planned_pto,
            },
            scoped_employee_id=employee_id,
        )["structuredContent"]
        sim_data = sim_res.get("simulated", {})
        delta_score = sim_res.get("delta", {}).get("score_change", 0.0)
        comp = sim_data.get("components", {})

        with sim_h2:
            st.metric(
                "Projected Score",
                f"{sim_data.get('modeled_burnout_score', assessment['burnout_score'])}",
                f"{delta_score:+.1f} pts ({sim_data.get('burnout_category', category)})",
                delta_color="inverse",
            )

        with s_col2:
            st.markdown("**35 / 25 / 20 / 20 Component Breakdown**")
            factor_df = pd.DataFrame(
                {
                    "Component": [
                        "Overtime (O · 35%)",
                        "After-Hours (A · 25%)",
                        "Recovery Gap (R · 20%)",
                        "4w Workload (W · 20%)",
                    ],
                    "Load %": [
                        comp.get("overtime_O_35pct", 0.0),
                        comp.get("after_hours_A_25pct", 0.0),
                        comp.get("recovery_R_20pct", 0.0),
                        comp.get("workload_W_20pct", 0.0),
                    ],
                }
            )
            st.dataframe(
                factor_df,
                hide_index=True,
                width="stretch",
                column_config={
                    "Load %": st.column_config.ProgressColumn(
                        "Load %", min_value=0, max_value=100, format="%.1f%%"
                    )
                },
            )
            ask_sim_clicked = st.button("Ask AI about this scenario")

    # Recovery Recommendations
    with st.container(border=True):
        st.markdown("### Recovery Recommendations")
        r1, r2, r3 = st.columns(3)
        r1.markdown(
            f"**Top Action:** {rec['recommendation']}  \n*Urgency:* {rec['urgency']} · *Need score:* {rec['need_score']}"
        )
        r2.markdown("**Why this recommendation:**  \n" + " ".join(rec["reasons"][:2]))
        outlook = " | ".join(f"W{w['week']}: {w['intensity']}" for w in rec["workload_forecast_4w"])
        r3.markdown(f"**4-Week Team Outlook:**  \n{outlook}")

    # AI Agent Chat Section
    st.markdown("### WorkSense AI Assistant")
    if st.session_state.chat_error:
        st.warning(f"Gemini fallback triggered: {st.session_state.chat_error}")

    q1, q2, q3, q4 = st.columns(4)
    quick_prompt: str | None = None
    if q1.button("This week?", width="stretch"):
        quick_prompt = "Summarize my workload and burnout risk this week."
    if q2.button("Time off?", width="stretch"):
        quick_prompt = "Should I take time off, and which upcoming week is best?"
    if q3.button("Simulate 2 PTO days", width="stretch"):
        quick_prompt = "Simulate taking 2 PTO days and reducing overtime by 4 hours for me."
    if q4.button("Focus plan", width="stretch"):
        quick_prompt = "Create a concise focus and recovery plan for this week."

    if plan_today_clicked:
        quick_prompt = (
            "Build a realistic focus and recovery plan for today based on my current workload and burnout score."
        )
    elif ask_sim_clicked:
        quick_prompt = (
            f"I simulated overtime {overtime_delta:+.0f}h, after-hours {after_hours_delta:+d}m, "
            f"and {planned_pto:.1f} PTO days. Analyze the impact and recommend next steps."
        )

    if quick_prompt:
        with st.spinner("Querying Python MCP tools..."):
            submit_agent_message(quick_prompt, mcp_client, gemini_key, employee_id, assessment, rec)
        st.rerun()

    for msg in st.session_state.messages:
        with st.chat_message(msg["role"]):
            st.markdown(msg["text"])
            trace = msg.get("tool_trace") or []
            if trace:
                with st.expander(f"MCP Tools Used ({len(trace)})"):
                    for item in trace:
                        st.code(
                            f"{item['name']}({json.dumps(item['arguments'])})"
                            + (" [error]" if item.get("isError") else ""),
                            language="text",
                        )

    user_prompt = st.chat_input("Ask about your burnout score, PTO timing, or what-if scenarios...")
    if user_prompt:
        with st.spinner("Querying Python MCP tools..."):
            submit_agent_message(user_prompt, mcp_client, gemini_key, employee_id, assessment, rec)
        st.rerun()

    st.markdown(
        f"<div class='ws-footer'>"
        f"<span><strong>WorkSense AI</strong> · Python 35/25/20/20 Burnout Scorer + MCP Server</span>"
        f"<span>Operational workload proxy only (not medical advice) · Scoped to {employee_id}</span>"
        f"</div>",
        unsafe_allow_html=True,
    )


if __name__ == "__main__":
    main()