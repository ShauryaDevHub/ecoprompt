# EcoPrompt Chrome Extension

Floating energy widget for claude.ai. Shows tokens, energy, CO₂, and AI Debt in real time.

## Files

| File | Purpose |
|---|---|
| `manifest.json` | Extension config (Manifest V3) |
| `injector.js` | Runs in extension world, injects content.js into page world |
| `content.js` | Runs in page world — fetch interceptor + widget UI |
| `background.js` | Service worker — energy calculations + chrome.storage |
| `popup.html` | Toolbar icon popup — all-time stats summary |
| `popup.js` | Popup logic |

## Install

1. Open Chrome → `chrome://extensions`
2. Enable Developer mode
3. Click Load unpacked → select this `extension/` folder

## How the two-world architecture works

Chrome extensions run in two isolated JavaScript environments:

```
Extension world (injector.js):
  Has access to chrome.* APIs
  Cannot intercept page's fetch() calls
         ↓ injects via <script> tag
Page world (content.js):
  Can intercept fetch() calls
  Cannot use chrome.* APIs
         ↓ window.postMessage bridge
injector.js relays messages to background.js via chrome.runtime
```

This is required because claude.ai's fetch calls are only interceptable from the page's own JavaScript context.

## Why output tokens show 0 on claude.ai

claude.ai's internal SSE stream deliberately strips token count data. The `message_start` event sends `input_tokens: 0`. The `message_delta` event contains no `usage` field. This is not a bug — Anthropic intentionally hides this data from the browser.

Exact token counts are only available via Claude Code (JSONL transcripts) or the Anthropic API (requires API key).
