# LinkedIn Post — EcoPrompt: Building an AI Energy Tracker

---

**🌿 I built a tool to measure the carbon footprint of my AI usage. Here's what worked, what didn't, and what the numbers actually mean.**

Over the past few weeks I've been building EcoPrompt — a Chrome extension + Python backend that tracks the real energy cost, CO₂ emissions, and what I'm calling "AI Debt" of every Claude conversation. Here's the full technical story.

---

**Why this matters**

Anthropic has published zero sustainability data. No per-inference energy figures. No carbon disclosures. No sustainability report.

Google published a landmark paper in August 2025 (Elsworth et al.) showing the median Gemini prompt consumes 0.24 Wh of energy — but that's Google measuring Google. For Claude, there is nothing.

California's SB 253 now legally requires Scope 1+2 emissions reporting from companies over $1B in revenue doing business in California starting 2026. Anthropic qualifies. The silence is a choice, not a limitation — and it's about to change by law.

This tool exists to make that gap visible.

---

**What I built**

Three components:

**1. EcoPrompt — Chrome Extension**
A floating widget on claude.ai showing tokens generated, energy estimate, CO₂, and AI Debt in real time. Draggable, minimizable, with model selector (Haiku / Sonnet / Opus) and CSV export.

**2. Claude Watcher — Python background service**
Watches `~/.claude/projects/` for new Claude Code sessions, reads exact token counts from JSONL transcripts, stores everything in a local SQLite database, and serves the data to the widget via `http://localhost:3748`. Zero cloud, zero cost — both SQLite and the HTTP server are built into Python's standard library.

**3. The energy model**
Built on three published sources:
- Jegham et al. 2025 (arxiv 2505.09598) — measured inference energy on AWS H100 infrastructure
- Elsworth et al. 2025 (Google) — first-party full-stack measurement showing GPU alone is only 58% of real energy
- Nowak & Crane 2002 (USDA) — 21.77 kgCO₂/yr absorbed per mature tree (the "AI Debt" baseline)

---

**The numbers that surprised me**

From one Claude Code session:
- Input tokens: 124 (my prompts — nearly nothing)
- Output tokens: 33,500 (Claude's replies)
- Cache create: 219,500
- Cache read: 2,330,000 ← this is the real story
- Total CO₂: 124 gCO₂ ≈ driving 0.6 km in a petrol car

Cache reads dominated at 90% of total tokens. Every tool call re-reads the entire codebase context from cache. Even at 10x cheaper per token than fresh input, 2.33 million of them add up fast.

AI Debt from that session: 0.57% toward owing one tree.
(1 tree absorbs 21,772 gCO₂/year — so you'd need ~175 similar sessions to owe one tree offset.)

---

**What worked**

✅ **SQLite + Python HTTP server for free**
Both are in Python's standard library. `import sqlite3` and `from http.server import HTTPServer` — no installs, no accounts, no cloud. The watcher runs as a background thread, stores all session data persistently, and serves JSON to the widget. One script, one file on disk.

✅ **Reading Claude Code transcripts**
Claude Code saves every session as JSONL to `~/.claude/projects/`. Each line is a message. The `message.usage` field contains exact `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, and `cache_read_input_tokens`. This gives ground-truth token counts that bypass all estimation entirely.

✅ **The AI Debt concept**
Replacing a generic "score" metric with a concrete physical debt — trees owed — lands differently. It turns an abstract CO₂ number into something actionable and accumulating. The progress bar toward the next tree owed is psychologically more compelling than a score counting down.

✅ **Separating 24h from all-time**
The widget shows rolling 24-hour usage (resets daily), but AI Debt is always cumulative. Debt doesn't disappear because you didn't use AI today.

---

**What didn't work**

❌ **Intercepting claude.ai's SSE stream for exact tokens**
The most important finding: claude.ai's internal API deliberately strips token counts from the Server-Sent Events stream. The `message_start` event sends `input_tokens: 0`. The `message_delta` event contains no `usage` field at all. Anthropic hides this data from the browser — the website itself knows the token count (for billing/rate limiting) but doesn't expose it anywhere readable.

This means for claude.ai users (not Claude Code), output tokens are always 0 in the DOM-based fallback. You get input estimates from `chars ÷ 4` (±20%) but output — the most expensive token type at 6× the cost of input — is invisible.

❌ **Location-based carbon intensity**
Your physical location doesn't matter. What matters is where Anthropic's servers are. A traceroute to claude.ai resolves to `2607:6bc0::10` — Anthropic's own AS399358 IP range, tagged as Anycast. The same IP is announced from multiple physical locations simultaneously, so you literally cannot determine which datacenter processed your specific request. The grid carbon intensity is unknowable per-request by design.

❌ **GPU model verification**
Anthropic has never disclosed what hardware runs inference. We assume H100 SXM (700W TDP) but it could be A100 (43% less energy), H200 (43% more), or custom silicon. This is the single largest uncertainty in the energy calculation.

---

**The honest uncertainty stack**

| Factor | Status | Error |
|---|---|---|
| Token count (Claude Code) | ✅ Exact from JSONL | ~0% |
| Token count (claude.ai) | ⚠️ chars ÷ 4 estimate | ±20% |
| Output tokens (claude.ai) | ❌ Always 0 (hidden) | 100% |
| GPU model | ❌ Unknown | ±50% |
| Carbon intensity | ⚠️ AWS US avg 0.287 kgCO₂/kWh | ±50% |
| Full-stack multiplier | ✅ 1.72× (Google paper) | ±15% |
| Tree absorption | ✅ 21.77 kg/yr (USDA) | ±10% |

Total CO₂ estimate for claude.ai: could be off ±300%. For Claude Code: ±60%.

---

**The infrastructure — completely free**

```python
import sqlite3          # built-in — the whole database
from http.server import HTTPServer  # built-in — the whole server

# SQLite: one file on disk, full SQL, persistent across restarts
con = sqlite3.connect('~/.claude/claude_energy.db')

# HTTP server: listens on localhost:3748, serves JSON to Chrome extension
server = HTTPServer(('localhost', 3748), Handler)
server.serve_forever()
```

No AWS. No Heroku. No Docker. No npm. The entire backend is ~350 lines of Python using only the standard library. It uses ~10MB of RAM — less than a browser tab.

---

**Key sources — worth reading**

1. **Elsworth et al. 2025** — "Measuring the environmental impact of delivering AI at Google Scale" (arxiv:2508.15734) — the first first-party full-stack AI inference energy measurement. Key finding: GPU-only measurements capture only 58% of real energy. CPU/DRAM (24%), idle machines (10%), and PUE overhead (8%) make up the rest. This is why every prior estimate was wrong.

2. **Jegham et al. 2025** — "How Hungry is AI?" (arxiv:2505.09598) — measured inference energy on AWS H100 infrastructure. The Sonnet figures (input: 190 gCO₂/Mtok, output: 1140 gCO₂/Mtok) are the best publicly available numbers for Claude-class models.

3. **Epoch AI / Simon Couch 2025** — "How much energy does ChatGPT use?" and related analysis. Key finding: output tokens cost ~6× input due to sequential autoregressive decoding vs parallel prefill.

4. **gwittebolle on dev.to** — "How I Measured 1 Tonne of CO₂ from My AI Coding Sessions" — a carbon consultant who built a similar bash+SQLite tool for Claude Code, accumulated 215 gCO₂ over 4 months of daily coding. Real data that validates the methodology.

5. **EcoLogits** (ecologits.ai) — open source Python library for inference emissions. Confirmed Anthropic's infrastructure PUE range of 1.09–1.14 and the 0.287 kgCO₂/kWh AWS US grid figure.

6. **Carbonlog by CNaught** — "How to actually measure the carbon footprint of AI code" — used the Jegham methodology, mapped Anthropic to AWS US at 0.287 kgCO₂/kWh. Also introduced the Scope 3 Category 1 framing: if your org uses Claude API, those emissions appear in your GHG inventory as Purchased Goods and Services.

7. **Nowak & Crane 2002** (USDA Forest Service) — the peer-reviewed source for 21.77 kgCO₂/yr per mature tree. The "21 kg" figure cited by EPA and most carbon calculators traces back to this paper.

---

**What's next**

Phase 2: Region selector — let users pick their grid zone (NYISO, CAISO, SERC-VA) since carbon intensity varies 4× across US regions.

Phase 3: Electricity Maps API integration — live carbon intensity updated hourly. When wind is blowing in your region, your CO₂ per prompt drops in real time.

Phase 4: Anthropic transparency advocacy — the tool's existence creates pressure for disclosure. California SB 253 means this isn't optional much longer anyway.

The code is open source. If you're building in AI governance, sustainability reporting, or just want to understand what your AI usage actually costs the planet — I'd love to connect.

---

*EcoPrompt is available as a Chrome extension + Python watcher. All estimates are order-of-magnitude only. Anthropic publishes no per-inference energy data — which is exactly why this tool exists.*

#AIGovernance #Sustainability #GreenAI #ClaudeAI #CarbonFootprint #OpenSource #ChromeExtension #Python #AIEthics #ClimateTech
