# 🌿 EcoPrompt — AI Energy & Carbon Tracker

> Track the real energy cost, CO₂ emissions, and AI Debt of every Claude conversation — using exact token counts from Claude Code transcripts and a floating Chrome widget on claude.ai.

![License](https://img.shields.io/badge/license-MIT-green)
![Chrome](https://img.shields.io/badge/Chrome-extension-blue)
![Python](https://img.shields.io/badge/Python-3.8%2B-yellow)
![Zero cost](https://img.shields.io/badge/backend-zero%20cost-brightgreen)

---

## What it does

| Component | What it shows |
|---|---|
| **Chrome widget** | Tokens generated, energy (Wh), CO₂ (g), AI Debt, input/output split |
| **Model selector** | Switch Haiku / Sonnet / Opus — recalculates CO₂ instantly |
| **AI Debt bar** | Cumulative progress toward trees owed (21.77 kgCO₂/tree, EPA/USDA) |
| **24h window** | Widget shows rolling 24-hour usage. AI Debt is always cumulative |
| **CSV export** | Last 24h or complete history with cumulative trees owed column |

The widget shows `✓ CC EXACT` when connected to the Claude Code watcher (exact token counts from JSONL transcripts), or `~ EST` when falling back to DOM character estimation.

---

## Architecture

```
~/.claude/projects/*.jsonl          ← Claude Code writes exact token counts here
         ↓
claude_watcher.py                   ← watches for new sessions (Python, free)
  • reads JSONL transcripts
  • stores in SQLite (built into Python — no install)
  • serves http://localhost:3748    ← local HTTP server (built into Python — no install)
         ↓
Chrome extension                    ← polls localhost:3748 every 15 seconds
  • injector.js  (extension world)
  • content.js   (page world — intercepts fetch + renders widget)
  • background.js (energy calculations + chrome.storage)
```

**Zero cloud. Zero cost.** Both SQLite and the HTTP server are Python standard library — `import sqlite3` and `from http.server import HTTPServer`. No npm, no Docker, no external services.

---

## Quick start

### 1. Install the Chrome extension

1. Download or clone this repo
2. Open Chrome → `chrome://extensions`
3. Enable **Developer mode** (top right)
4. Click **Load unpacked** → select the `extension/` folder
5. Open [claude.ai](https://claude.ai) — the widget appears bottom-right

### 2. Start the Claude Code watcher (for exact tokens)

Requires Python 3.8+ and Claude Code installed.

```bash
# Clone the repo
git clone https://github.com/YOUR_USERNAME/ecoprompt.git
cd ecoprompt

# Run the watcher
python watcher/claude_watcher.py
```

You'll see:
```
🌿 Claude Code Energy Watcher
   Methodology: Jegham et al. 2025
🔍 Initial scan... Found 54 messages
📊 CO2: 124.209 gCO2 · Trees: 0.005705
🚀 Starting server on http://localhost:3748
```

The widget automatically detects the watcher and switches to `✓ CC EXACT` mode.

### 3. (Optional) Run on Windows startup

1. Press `Win + R` → type `shell:startup` → Enter
2. Create `start_ecoprompt.bat`:
```batch
@echo off
python C:\path\to\ecoprompt\watcher\claude_watcher.py
```
3. Save it in the startup folder — watcher runs automatically on boot.

---

## Energy model

### Emission factors — Jegham et al. 2025

Source: arxiv [2505.09598](https://arxiv.org/abs/2505.09598) — measured on AWS H100 infrastructure.

| Model | Input | Output | Cache create | Cache read |
|---|---|---|---|---|
| Claude Haiku | 95 | 570 | 95 | 9.5 |
| Claude Sonnet | 190 | 1,140 | 190 | 19 |
| Claude Opus | 500 | 3,000 | 500 | 50 |

Units: gCO₂e per million tokens. Output costs ~6× input (autoregressive decode vs parallel prefill).

### Full-stack multiplier — Elsworth et al. 2025

Source: Google paper [2508.15734](https://arxiv.org/abs/2508.15734) — first first-party full-stack measurement.

GPU alone captures only **58% of real energy**:
```
GPU accelerator:  58%  ← what prior studies measured
CPU & DRAM:       24%  ← running the server the GPU sits in
Idle machines:    10%  ← capacity reserved for availability
PUE overhead:      8%  ← cooling, power conversion
Full-stack:      1.72× GPU-only
```

### Carbon intensity

`0.287 kgCO₂/kWh` — AWS US regions (Jegham 2025 / Carbonlog by CNaught).

### AI Debt

`1 tree = 21,772 gCO₂/year` — Nowak & Crane 2002, USDA Forest Service. The EPA "one tree absorbs ~21 kg CO₂/year" figure traces to this peer-reviewed paper.

---

## What the numbers mean

From a real Claude Code session:

```
Input tokens:       124        (your prompts — nearly free)
Output tokens:    33,500       (Claude's replies — 6× more expensive)
Cache create:    219,500       (context being stored)
Cache read:    2,330,000       (context re-read every tool call ← dominates)
─────────────────────────────
Total CO₂:       124 gCO₂     ≈ driving 0.6 km in a petrol car
AI Debt:          0.0057 trees ≈ 0.57% toward owing one tree
```

Cache reads are 10× cheaper per token than fresh input — but at 2.33M tokens they still dominate. This is the Claude Code effect: every tool call re-reads the entire codebase context.

---

## Honest uncertainty

| Factor | Status | Error margin |
|---|---|---|
| Token count (Claude Code) | ✅ Exact — from JSONL transcripts | ~0% |
| Token count (claude.ai) | ⚠️ Estimated — chars ÷ 4 | ±20% |
| Output tokens (claude.ai) | ❌ Always 0 — hidden by Anthropic | N/A |
| GPU model | ❌ Undisclosed by Anthropic | ±50% |
| Carbon intensity | ⚠️ AWS US average | ±50% |
| Full-stack multiplier | ✅ Measured — Google paper | ±15% |
| Tree absorption | ✅ USDA peer-reviewed | ±10% |

**claude.ai total CO₂ error: ±200–300%.** Claude Code total CO₂ error: ±60%. Treat all numbers as order-of-magnitude signals, not precise measurements.

**Why claude.ai hides token counts:** The SSE stream claude.ai uses internally sends `input_tokens: 0` in `message_start` and no `usage` field in `message_delta`. This is deliberate — Anthropic strips the data. The only way to get exact counts is via the API (Claude Code) or Anthropic's token counting endpoint (requires API key).

---

## Why this exists

Anthropic has published no sustainability report, no per-inference energy data, and no carbon disclosures — scoring 31/100 on AI sustainability transparency indices.

California's SB 253 legally requires Scope 1+2 emissions reporting from companies with over $1B revenue doing business in California starting 2026. Anthropic qualifies.

This tool makes the gap visible. If your organisation uses Claude API, those emissions appear in your GHG inventory as **Scope 3, Category 1 — Purchased Goods and Services**.

---

## Roadmap

- [x] Chrome extension with floating widget
- [x] DOM-based token estimation (fallback)
- [x] Fetch stream interception attempt (claude.ai hides counts — documented)
- [x] Claude Code JSONL transcript reader (exact tokens)
- [x] SQLite + local HTTP server (zero cost)
- [x] Model-aware energy rates (Haiku / Sonnet / Opus)
- [x] AI Debt progress bar (all-time cumulative)
- [x] 24h rolling window in widget
- [x] CSV export (24h and all-time)
- [ ] Phase 2: Region grid selector (NYISO, CAISO, SERC-VA, EU)
- [ ] Phase 3: Electricity Maps API — live carbon intensity
- [ ] Phase 4: Chrome Web Store release
- [ ] Phase 5: Anthropic transparency advocacy

---

## Sources

1. Elsworth et al. 2025 — *Measuring the environmental impact of delivering AI at Google Scale* · [arxiv:2508.15734](https://arxiv.org/abs/2508.15734)
2. Jegham et al. 2025 — *How Hungry is AI?* · [arxiv:2505.09598](https://arxiv.org/abs/2505.09598)
3. Epoch AI / Simon Couch 2025 — *How much energy does ChatGPT use?* · [epoch.ai](https://epoch.ai/gradient-updates/how-much-energy-does-chatgpt-use)
4. gwittebolle 2026 — *How I Measured 1 Tonne of CO₂ from My AI Coding Sessions* · [dev.to](https://dev.to/gwittebolle/how-i-measured-1-tonne-of-co2-from-my-ai-coding-sessions-3b3d)
5. EcoLogits — *Open source LLM emissions calculator* · [ecologits.ai](https://ecologits.ai)
6. CNaught / Carbonlog — *How to actually measure the carbon footprint of AI code* · [cnaught.com](https://www.cnaught.com/blog/how-to-actually-measure-the-carbon-footprint-of-ai-code)
7. Nowak & Crane 2002 — *Carbon storage and sequestration by urban trees* · USDA Forest Service
8. Simon Couch 2026 — *The Carbon Cost of AI-Assisted Data Analysis* · [simonpcouch.com](https://simonpcouch.com/blog/2026-01-20-cc-impact/)

---

## Contributing

PRs welcome. If you have better energy data, cite your source. See [CONTRIBUTING.md](./CONTRIBUTING.md).

Key areas needing improvement:
- Better output token detection on claude.ai
- Regional carbon intensity data
- Validation against real power meter measurements

---

## License

[MIT](./LICENSE)
