# WorkSense AI

A personal burnout intelligence dashboard for engineers. Built with Python, Streamlit, and the Model Context Protocol (MCP), it helps you track workload, spot burnout risk early, and plan recovery — with an AI assistant powered by Google Gemini.

## What it does

WorkSense AI gives you a clear picture of your weekly workload and burnout risk:

- **Burnout score (0–100)** based on overtime, after-hours work, recovery gaps, and workload trend
- **Risk tier** (Low / Moderate / High / Critical) so you know when to act
- **Recovery recommendations** — best time to take PTO, urgency, and why
- **What-if simulator** — see how cutting overtime or adding PTO days changes your score
- **AI chat assistant** — ask about your workload, PTO timing, or get a focus plan for the week

All employee data is strictly scoped to you. No one else's records are ever exposed.

## Tech stack

- **Python 3.10+** — burnout engine and MCP server
- **Streamlit** — interactive dashboard
- **Pandas + Plotly** — data processing and charts
- **Google Gemini** — AI agent chat (optional; works offline without it)
- **MCP (Model Context Protocol)** — connects the AI to your burnout data

## Run it locally

You only need Python. Node.js is optional (for the React frontend).

### 1. Clone and install

```bash
git clone https://github.com/MuhammadAsgharData/WorkSense-AI.git
cd WorkSense-AI
pip install -r requirements.txt
```

### 2. Configure (optional)

Copy the example env file and add your Gemini API key for live AI chat:

```bash
cp .env.example .env
```

Then open `.env` and set `GEMINI_API_KEY`. Without it, the app still runs — the chat uses smart local replies instead.

### 3. Start

```bash
streamlit run streamlit_app.py
```

Open the URL it prints (usually `http://localhost:8504`) and try employee ID `ENG_0001`.

### Or deploy to Streamlit Cloud

Push this repo to GitHub, go to [share.streamlit.io](https://share.streamlit.io), and deploy `streamlit_app.py`. Add your Gemini key in Advanced settings → Secrets.

## What recruiters should know

This project shows end-to-end ability to go from data to a working product:

- Built a custom MCP server that exposes burnout tools over stdio
- Wired an AI agent to call those tools and return grounded, traceable answers
- Designed a privacy-first architecture — employee data is scoped and never leaked
- Shipped a working Streamlit dashboard with charts, simulators, and chat

## Try it

Employee IDs range from `ENG_0001` to `ENG_0500`. Start with `ENG_0001` and explore the workload charts, PTO simulator, and AI assistant.

---

*WorkSense AI is an operational workload tool, not medical advice. If you're feeling overwhelmed, consider talking to your manager or a wellbeing professional.*
