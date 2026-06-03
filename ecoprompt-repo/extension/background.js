// EcoPrompt Background Service Worker v4
// Intercepts claude.ai's streaming API responses to extract EXACT token counts
// Then calculates energy using latest research (Jegham 2025, EcoLogits, Google paper)

// ── Energy model (from Jegham et al. 2025 + EcoLogits methodology) ──────────
// Wh per million tokens — full stack (GPU + CPU/DRAM + idle + overhead)
// Anthropic runs on AWS + Google Cloud, USA regions
// PUE: 1.09–1.14 (EcoLogits datacenter config for Anthropic)
// Carbon intensity: 0.287 kgCO2/kWh (AWS US regions, Jegham/Carbonlog 2025)
// Full-stack multiplier: 1.72x GPU-only (Elsworth et al. Google paper 2025)

const MODELS = {
  // Wh per million tokens — output is 5x input (Epoch AI / Simon Couch 2025)
  // Full-stack adjusted with 1.72x multiplier and model size scaling
  'claude-haiku-4': {
    label: 'Claude Haiku',
    inputWhPerMT:  390 * 1.72,           // ~671 Wh/MT
    outputWhPerMT: 390 * 1.72 * 5,       // ~3354 Wh/MT
    cacheCreateWhPerMT: 490 * 1.72,      // ~843 Wh/MT
    cacheReadWhPerMT:    39 * 1.72,      // ~67 Wh/MT
  },
  'claude-sonnet-4': {
    label: 'Claude Sonnet',
    inputWhPerMT:  390 * 1.72 * 2.5,
    outputWhPerMT: 390 * 1.72 * 2.5 * 5,
    cacheCreateWhPerMT: 490 * 1.72 * 2.5,
    cacheReadWhPerMT:    39 * 1.72 * 2.5,
  },
  'claude-opus-4': {
    label: 'Claude Opus',
    inputWhPerMT:  390 * 1.72 * 8,
    outputWhPerMT: 390 * 1.72 * 8 * 5,
    cacheCreateWhPerMT: 490 * 1.72 * 8,
    cacheReadWhPerMT:    39 * 1.72 * 8,
  }
};

// Default to Sonnet if model not detected
const DEFAULT_MODEL = 'claude-sonnet-4';

// Carbon & water constants
const CO2_KG_PER_KWH  = 0.287;   // AWS US regions (Jegham 2025 / Carbonlog)
const WATER_L_PER_KWH = 1.15;    // Google WUE Category 2 (Elsworth et al. 2025)
const TREE_MG_CO2     = 21772000;  // mgCO2/yr = 21.772 kgCO2/yr (EPA / Nowak & Crane 2002)   // mgCO2/yr per tree (Nowak & Crane 2002)

function getModelKey(modelStr) {
  if (!modelStr) return DEFAULT_MODEL;
  const m = modelStr.toLowerCase();
  if (m.includes('haiku'))  return 'claude-haiku-4';
  if (m.includes('opus'))   return 'claude-opus-4';
  return 'claude-sonnet-4'; // sonnet is default
}

function calcWh(tokIn, tokOut, tokCacheCreate, tokCacheRead, modelKey) {
  const r = MODELS[modelKey] || MODELS[DEFAULT_MODEL];
  return (
    (tokIn          * r.inputWhPerMT)       / 1e6 +
    (tokOut         * r.outputWhPerMT)      / 1e6 +
    (tokCacheCreate * r.cacheCreateWhPerMT) / 1e6 +
    (tokCacheRead   * r.cacheReadWhPerMT)   / 1e6
  );
}

// ── Persistent storage ────────────────────────────────────────────────────────
function getTodayKey() { return new Date().toISOString().slice(0, 10); }

async function getState() {
  const today = getTodayKey();
  const data = await chrome.storage.local.get(['state', 'lastDay']);
  if (data.lastDay !== today) {
    const fresh = emptyState();
    await chrome.storage.local.set({ state: fresh, lastDay: today });
    return fresh;
  }
  return data.state || emptyState();
}

function emptyState() {
  return {
    prompts: 0,
    tokIn: 0, tokOut: 0, tokCacheCreate: 0, tokCacheRead: 0,
    totalWh: 0, totalMgCO2: 0, treesOwed: 0,
    model: DEFAULT_MODEL,
    log: []   // last 200 requests
  };
}

async function saveState(s) {
  await chrome.storage.local.set({ state: s, lastDay: getTodayKey() });
}

// ── SSE stream parser ─────────────────────────────────────────────────────────
// claude.ai streams responses as SSE. The final event contains usage data:
// data: {"type":"message_delta","usage":{"output_tokens":123}}
// And a message_start contains input token counts:
// data: {"type":"message_start","message":{"usage":{"input_tokens":45,...}}}

function parseSSEForTokens(text) {
  const result = {
    inputTokens:       0,
    outputTokens:      0,
    cacheCreateTokens: 0,
    cacheReadTokens:   0,
    model:             null,
    found:             false
  };

  const lines = text.split('\n');
  for (const line of lines) {
    if (!line.startsWith('data: ')) continue;
    try {
      const json = JSON.parse(line.slice(6));

      // message_start — has input token counts + model
      if (json.type === 'message_start' && json.message) {
        const u = json.message.usage || {};
        result.inputTokens       = u.input_tokens              || 0;
        result.cacheCreateTokens = u.cache_creation_input_tokens || 0;
        result.cacheReadTokens   = u.cache_read_input_tokens    || 0;
        result.model             = json.message.model           || null;
        result.found             = true;
      }

      // message_delta — has output token count
      if (json.type === 'message_delta' && json.usage) {
        result.outputTokens = json.usage.output_tokens || 0;
        result.found        = true;
      }
    } catch {}
  }
  return result;
}

// ── Request interception via declarativeNetRequest + fetch streaming ──────────
// We use a different approach: inject a fetch interceptor via content script
// Background listens for messages from content script with token data

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {

  // Content script found exact token counts from intercepted response
  if (msg.type === 'EXACT_TOKENS') {
    handleExactTokens(msg).then(metrics => sendResponse({ ok: true, metrics }));
    return true;
  }

  // Popup asking for current stats
  if (msg.type === 'GET_STATE') {
    getState().then(state => {
      sendResponse({ state, models: MODELS });
    });
    return true;
  }

  // Manual reset
  if (msg.type === 'RESET') {
    const fresh = emptyState();
    saveState(fresh).then(() => sendResponse({ ok: true }));
    return true;
  }
});

async function handleExactTokens(msg) {
  const state = await getState();
  const modelKey = getModelKey(msg.model || state.model);

  const tokIn          = msg.inputTokens       || 0;
  const tokOut         = msg.outputTokens      || 0;
  const tokCacheCreate = msg.cacheCreateTokens || 0;
  const tokCacheRead   = msg.cacheReadTokens   || 0;

  const wh    = calcWh(tokIn, tokOut, tokCacheCreate, tokCacheRead, modelKey);
  const mgCO2 = wh * CO2_KG_PER_KWH * 1e6;        // Wh → kWh → kgCO2 → mgCO2
  const waterMl = wh / 1000 * WATER_L_PER_KWH * 1000; // Wh→kWh→L→mL

  state.prompts       += 1;
  state.tokIn         += tokIn;
  state.tokOut        += tokOut;
  state.tokCacheCreate+= tokCacheCreate;
  state.tokCacheRead  += tokCacheRead;
  state.totalWh       += wh;
  state.totalMgCO2    += mgCO2;
  state.treesOwed      = Math.floor(state.totalMgCO2 / TREE_MG_CO2);
  state.model          = modelKey;

  state.log.push({
    ts:      new Date().toISOString(),
    tokIn, tokOut, tokCacheCreate, tokCacheRead,
    wh:      parseFloat(wh.toFixed(6)),
    mgCO2:   parseFloat(mgCO2.toFixed(6)),
    waterMl: parseFloat(waterMl.toFixed(4)),
    model:   modelKey
  });
  if (state.log.length > 200) state.log.splice(0, state.log.length - 200);

  await saveState(state);

  return {
    prompts: state.prompts,
    tokIn: state.tokIn, tokOut: state.tokOut,
    tokCacheCreate: state.tokCacheCreate,
    tokCacheRead:   state.tokCacheRead,
    totalWh:    state.totalWh,
    totalMgCO2: state.totalMgCO2,
    treesOwed:  state.treesOwed,
    lastWh:     wh,
    lastMgCO2:  mgCO2,
    lastWaterMl: waterMl,
    model:      modelKey,
    exact:      true
  };
}
