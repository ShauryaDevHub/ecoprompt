# Contributing to EcoPrompt

Thanks for your interest. Here's how to help.

## Priority areas

### 1. Better output token detection on claude.ai
The biggest gap. claude.ai's internal SSE stream strips `usage` data. If you find a way to intercept the real token counts from the browser — network request interception, service worker, or any other approach — that would be the highest-impact contribution. Document your finding in a PR with the evidence.

### 2. Regional carbon intensity
The widget currently uses a single global value (0.287 kgCO₂/kWh). A dropdown of major grid regions with eGRID/Electricity Maps data would meaningfully improve accuracy. Good first PR.

### 3. Validation against real measurements
If you have access to a power meter and can run inference while measuring wall power, compare your measurements to the tool's estimates and open an issue with your findings.

### 4. Better model detection
The widget defaults to Sonnet. If claude.ai exposes the model name anywhere in the DOM or headers, auto-detecting it would remove a source of error.

## How to submit

- Open an issue first for significant changes
- Cite sources for any changes to energy constants
- Keep PRs focused — one thing per PR
- Update METHODOLOGY.md if you change the energy model

## Development setup

```bash
git clone https://github.com/YOUR_USERNAME/ecoprompt.git
cd ecoprompt

# Extension: load unpacked from extension/ folder in chrome://extensions
# Watcher: python watcher/claude_watcher.py
```

No build step. No npm. Edit files directly.

## Code of conduct

Be constructive, cite your sources, be honest about uncertainty.
