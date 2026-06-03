// EcoPrompt content.js v4.2
// Dual approach: fetch intercept (exact) + DOM scan (fallback)
(function() {
  if (window.__ecoPromptV42) return;
  window.__ecoPromptV42 = true;

  // ── 1. FETCH INTERCEPTOR ─────────────────────────────────────────────────
  // claude.ai uses a separate non-streaming request for token counts
  // We intercept ALL fetch calls and scan responses for token data

  const _fetch = window.fetch;
  window.fetch = async function(...args) {
    const res = await _fetch.apply(this, args);
    try {
      const url = (typeof args[0] === 'string' ? args[0] : args[0]?.url) || '';
      if (url.includes('claude') || url.includes('/api/') || url.includes('anthropic')) {
        const clone = res.clone();
        const contentType = res.headers.get('content-type') || '';

        if (contentType.includes('text/event-stream') || contentType.includes('stream')) {
          // Streaming response — read chunk by chunk
          readStream(clone);
        } else {
          // Non-streaming JSON response — may contain token counts
          clone.json().then(json => {
            console.log('[EcoPrompt JSON response]', JSON.stringify(json).slice(0, 300));
            extractTokensFromJSON(json);
          }).catch(() => {
            clone.text().then(text => {
              console.log('[EcoPrompt text response]', text.slice(0, 300));
              if (text.includes('input_tokens') || text.includes('output_tokens')) {
                try { extractTokensFromJSON(JSON.parse(text)); } catch(e) {}
              }
            }).catch(() => {});
          });
        }
      }
    } catch(e) {}
    return res;
  };

  // Also intercept XHR
  const _open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(m, url, ...r) {
    this._epUrl = url; return _open.apply(this, [m, url, ...r]);
  };
  const _send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function(...a) {
    this.addEventListener('load', () => {
      if (!this._epUrl) return;
      const text = this.responseText || '';
      if (text.includes('output_tokens') || text.includes('input_tokens')) {
        console.log('[EcoPrompt XHR]', text.slice(0, 400));
        try { extractTokensFromJSON(JSON.parse(text)); } catch(e) {}
      }
    });
    return _send.apply(this, a);
  };

  function extractTokensFromJSON(json) {
    if (!json) return;
    // Check all possible locations token counts might appear
    const usage = json.usage || json.token_usage || json.tokens ||
                  (json.message && json.message.usage) || {};

    const inputTokens       = usage.input_tokens                || 0;
    const outputTokens      = usage.output_tokens               || 0;
    const cacheCreateTokens = usage.cache_creation_input_tokens || 0;
    const cacheReadTokens   = usage.cache_read_input_tokens     || 0;
    const model             = json.model || (json.message && json.message.model) || null;

    if (inputTokens > 0 || outputTokens > 0) {
      console.log('[EcoPrompt] FOUND TOKENS in JSON:', {inputTokens, outputTokens, model});
      window.postMessage({
        source: 'ecoprompt-page', type: 'EXACT_TOKENS',
        exact: true, found: true,
        inputTokens, outputTokens,
        cacheCreateTokens, cacheReadTokens, model
      }, '*');
    }
  }

  function readStream(response) {
    if (!response.body) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let inputTokens=0, outputTokens=0;
    let cacheCreateTokens=0, cacheReadTokens=0;
    let model=null;

    function report() {
      if (inputTokens > 0 || outputTokens > 0) {
        console.log('[EcoPrompt] Stream report:', {inputTokens, outputTokens});
        window.postMessage({
          source: 'ecoprompt-page', type: 'EXACT_TOKENS',
          exact: true, found: true,
          inputTokens, outputTokens,
          cacheCreateTokens, cacheReadTokens, model
        }, '*');
      }
    }

    function pump() {
      reader.read().then(({ done, value }) => {
        if (done) { report(); return; }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const raw = line.replace(/^data:\s*/, '').trim();
          if (!raw || raw === '[DONE]') continue;
          try {
            const ev = JSON.parse(raw);
            // Log everything to find token location
            if (ev.type) console.log('[EcoPrompt SSE]', ev.type,
              JSON.stringify(ev).slice(0,200));

            if (ev.type === 'message_start' && ev.message) {
              const u = ev.message.usage || {};
              inputTokens       = u.input_tokens                || inputTokens;
              cacheCreateTokens = u.cache_creation_input_tokens || 0;
              cacheReadTokens   = u.cache_read_input_tokens     || 0;
              model             = ev.message.model              || model;
            }
            if (ev.type === 'message_delta' && ev.usage) {
              outputTokens = ev.usage.output_tokens || outputTokens;
              report();
            }
            // Scan entire event for any token counts
            const evStr = JSON.stringify(ev);
            if (evStr.includes('output_tokens') && outputTokens === 0) {
              const match = evStr.match(/"output_tokens":(\d+)/);
              if (match) { outputTokens = parseInt(match[1]); report(); }
            }
          } catch(e) {}
        }
        pump();
      }).catch(() => { report(); });
    }
    pump();
  }


  // ── 2. DOM FALLBACK (estimated tokens when fetch intercept misses) ─────────
  let lastMsgCount = 0;
  let lastExact = false;

  function scanDOM() {
    // Skip DOM scan if we already got exact tokens this round
    const selectors = [
      '[data-testid="human-turn"]',
      '[data-testid="assistant-turn"]',
      '[data-testid="user-message"]',
      '[class*="HumanTurn"]',
      '[class*="AssistantTurn"]',
      '[class*="human-turn"]',
      '[class*="assistant-turn"]',
      '.human-turn', '.assistant-turn'
    ];

    let turns = [];
    for (const sel of selectors) {
      const found = document.querySelectorAll(sel);
      if (found.length > turns.length) turns = Array.from(found);
    }

    if (turns.length <= lastMsgCount) return;

    let newIn = 0, newOut = 0;
    turns.forEach((el, i) => {
      if (i < lastMsgCount) return;
      const txt = el.innerText || '';
      const isHuman = el.dataset?.testid === 'human-turn' ||
                      el.dataset?.testid === 'user-message' ||
                      el.className?.includes?.('Human') ||
                      el.className?.includes?.('human');
      if (isHuman) newIn  += Math.max(1, Math.round(txt.length / 4));
      else         newOut += Math.max(1, Math.round(txt.length / 4));
    });

    lastMsgCount = turns.length;
    if (newIn + newOut === 0) return;

    // Only send DOM estimate if we haven't got exact tokens recently
    if (!lastExact) {
      window.postMessage({
        source: 'ecoprompt-page',
        type: 'EXACT_TOKENS',
        exact: false,
        found: true,
        inputTokens: newIn,
        outputTokens: newOut,
        cacheCreateTokens: 0,
        cacheReadTokens: 0,
        model: null
      }, '*');
    }
    lastExact = false; // reset for next round
  }

  // Reset exact flag when fetch intercept fires
  window.addEventListener('message', e => {
    if (e.data?.source === 'ecoprompt-page' && e.data?.exact) {
      lastExact = true;
    }
  });

  // Poll DOM every 2s as fallback
  setInterval(scanDOM, 2000);
  const obs = new MutationObserver(scanDOM);
  obs.observe(document.body || document.documentElement, { childList:true, subtree:true });

  // ── 3. WIDGET ─────────────────────────────────────────────────────────────
  const widget = document.createElement('div');
  widget.id = 'ep-widget';

  const css = document.createElement('style');
  css.textContent = `
    #ep-widget {
      position:fixed; bottom:20px; right:20px; width:255px;
      background:white; border:1.5px solid #9FE1CB; border-radius:16px;
      padding:12px 14px; z-index:2147483647;
      font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
      font-size:11px; box-shadow:0 4px 24px rgba(29,158,117,0.18);
      cursor:grab; user-select:none; transition: border-color 0.3s;
    }
    #ep-widget.exact { border-color:#1D9E75; }
    #ep-widget .hdr  { display:flex; align-items:center; gap:8px; margin-bottom:10px; }
    #ep-widget .ttl  { font-size:13px; font-weight:700; color:#085041; }
    #ep-widget .sub  { font-size:9px; color:#1D9E75; }
    #ep-widget .bdg  { font-size:8px; padding:2px 5px; border-radius:4px; font-weight:700; }
    #ep-widget .bdg.e { background:#D1FAE5; color:#065F46; }
    #ep-widget .bdg.s { background:#FEF3C7; color:#92400E; }
    #ep-widget .tog  { margin-left:auto; background:none; border:none; cursor:pointer; font-size:16px; color:#9FE1CB; }
    #ep-widget .main {
      background:#f0faf5; border-radius:10px; padding:10px 12px;
      margin-bottom:9px; display:flex; align-items:center; justify-content:space-between;
    }
    #ep-widget .tlbl { font-size:9px; color:#3B6D11; font-weight:700; text-transform:uppercase; letter-spacing:.05em; }
    #ep-widget .tnum { font-size:24px; font-weight:700; color:#085041; line-height:1.1; }
    #ep-widget .tsub { font-size:9px; color:#9FE1CB; margin-top:2px; }
    #ep-widget .ewh  { font-size:15px; font-weight:700; color:#1D9E75; text-align:right; }
    #ep-widget .grid { display:grid; grid-template-columns:1fr 1fr; gap:5px; margin-bottom:9px; }
    #ep-widget .card { background:#E1F5EE; border-radius:7px; padding:6px 8px; }
    #ep-widget .clbl { font-size:8px; color:#0F6E56; margin-bottom:1px; }
    #ep-widget .cval { font-size:12px; font-weight:700; color:#085041; }
    #ep-widget .debt { background:#FEF3C7; border-radius:8px; padding:7px 10px; margin-bottom:8px; }
    #ep-widget .bbg  { background:rgba(0,0,0,0.08); border-radius:4px; height:5px; overflow:hidden; margin:4px 0; }
    #ep-widget .bfil { height:100%; background:linear-gradient(90deg,#f87171,#fb923c); border-radius:4px; transition:width .6s; }
    #ep-widget .foot { display:flex; justify-content:space-between; align-items:center; }
    #ep-widget .btn  { background:none; border:1px solid #9FE1CB; border-radius:5px; padding:3px 7px; font-size:9px; color:#0F6E56; cursor:pointer; }
    #ep-widget .cite { font-size:8px; color:#9FE1CB; }
    #ep-widget .note { font-size:8px; color:#9FE1CB; margin-top:5px; line-height:1.5; }
    #ep-widget .ep-mbtn {
      flex:1; padding:4px 2px; border-radius:6px; border:1px solid #E1F5EE;
      font-size:9px; font-weight:600; cursor:pointer; background:white;
      color:#3B6D11; text-align:center; font-family:inherit;
    }
    #ep-widget .ep-mactive { background:#1D9E75; color:white; border-color:#1D9E75; }
  `;
  document.head.appendChild(css);

  // drag
  let drag=false, ox=0, oy=0;
  widget.addEventListener('mousedown', e => {
    if (e.target.closest('button')) return;
    drag=true; widget.style.cursor='grabbing';
    const r=widget.getBoundingClientRect();
    ox=e.clientX-r.left; oy=e.clientY-r.top;
  });
  document.addEventListener('mousemove', e => {
    if (!drag) return;
    widget.style.left=`${e.clientX-ox}px`;
    widget.style.top=`${e.clientY-oy}px`;
    widget.style.right='auto'; widget.style.bottom='auto';
  });
  document.addEventListener('mouseup',()=>{drag=false;widget.style.cursor='grab';});

  // state
  let D = { prompts:0, tokIn:0, tokOut:0, totalWh:0, totalMgCO2:0, treesOwed:0, model:null };
  let isExact=false, minimized=false;

  function fmtTok(n){ return !n?'0':n>=1000?(n/1000).toFixed(1)+'k':''+n; }
  function fmtWh(w){
    if(!w||w===0) return '0';
    if(w<0.001) return (w*1000).toFixed(3)+' mWh';
    return w.toFixed(4)+' Wh';
  }
  function fmtMg(m){
    if(!m||m<0.001) return '—';
    if(m<1000) return m.toFixed(3)+' mg';
    return (m/1000).toFixed(3)+' g';
  }

  function downloadFromWatcher(hours) {
    const url = `http://localhost:3748/export?hours=${hours}`;
    fetch(url)
      .then(r => r.text())
      .then(csv => {
        const label = hours === 0 ? 'all' : `${hours}h`;
        const blob  = new Blob([csv], {type:'text/csv'});
        const a     = document.createElement('a');
        a.href      = URL.createObjectURL(blob);
        a.download  = `claude-energy-${label}-${new Date().toISOString().slice(0,10)}.csv`;
        a.click();
      })
      .catch(() => {
        // Fallback — export from localStorage
        window.postMessage({ source:'ecoprompt-page', type:'EXPORT' }, '*');
      });
  }

  function render() {
    const trees=D.treesOwed||0;
    const tot=(D.tokIn||0)+(D.tokOut||0);
    const debtPct=D.totalMgCO2>0?Math.min(100,(D.totalMgCO2% 21_772_000)/21_772_000*100):0;
    const modelName=D.model?D.model.replace('claude-','').replace(/-\d+(\.\d+)?$/,''):'Claude';

    if(isExact) widget.classList.add('exact');
    else widget.classList.remove('exact');

    widget.innerHTML=`
      <div class="hdr">
        <span style="font-size:20px">🌿</span>
        <div>
          <div class="ttl">EcoPrompt</div>
          <div class="sub">${modelName}</div>
        </div>
        <span class="bdg ${isExact?'e':'s'}">${isExact?'✓ EXACT':'~ EST'}</span>
        <button class="tog" id="ep-tog">${minimized?'+':'−'}</button>
      </div>
      <div id="ep-body" style="display:${minimized?'none':'block'}">
        <!-- Model selector -->
        <div style="display:flex;gap:4px;margin-bottom:9px;">
          <button class="ep-mbtn ${(D.model||'sonnet')==='haiku'?'ep-mactive':''}" data-m="haiku">Haiku</button>
          <button class="ep-mbtn ${(D.model||'sonnet')==='sonnet'?'ep-mactive':''}" data-m="sonnet">Sonnet</button>
          <button class="ep-mbtn ${(D.model||'sonnet')==='opus'?'ep-mactive':''}" data-m="opus">Opus</button>
        </div>

        <div class="main">
          <div>
            <div class="tlbl">Tokens generated</div>
            <div class="tnum">${fmtTok(D.totalTok||tot)}</div>
            <div class="tsub">${D.prompts||0} prompt${(D.prompts||0)!==1?'s':''} · last 24h</div>
          </div>
          <div>
            <div style="font-size:9px;color:#3B6D11;font-weight:700;text-align:right;text-transform:uppercase;letter-spacing:.05em;">Energy</div>
            <div class="ewh">${fmtWh(D.totalWh)}</div>
            <div style="font-size:9px;color:#9FE1CB;text-align:right;">full-stack est.</div>
          </div>
        </div>
        <div class="grid">
          <div class="card"><div class="clbl">🌫 CO2</div><div class="cval">${fmtMg(D.totalMgCO2)}</div></div>
          <div class="card"><div class="clbl">📥 Input</div><div class="cval">${fmtTok(D.tokIn)}</div></div>
          <div class="card"><div class="clbl">📤 Output</div><div class="cval">${fmtTok(D.tokOut||0)}</div></div>
          <div class="card"><div class="clbl">♻️ Cache read</div><div class="cval">${fmtTok(D.tokCR||0)}</div></div>
        </div>
        <div class="debt">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:9px;color:#92400E;font-weight:700;">🌍 AI DEBT</span>
            <span style="font-size:11px;color:#f87171;font-weight:700;">${trees} tree${trees!==1?'s':''} owed</span>
          </div>
          <div class="bbg"><div class="bfil" style="width:${debtPct.toFixed(1)}%"></div></div>
          <div style="display:flex;justify-content:space-between;">
            <span style="font-size:8px;color:#92400E;">${debtPct.toFixed(1)}% to next 🌱</span>
            <span style="font-size:8px;color:#92400E;">21.77 kgCO2/tree</span>
          </div>
        </div>
        <div class="foot" style="flex-wrap:wrap;gap:4px;">
          <button class="btn" id="ep-reset">↺ Reset</button>
          <button class="btn" id="ep-csv24">↓ 24h CSV</button>
          <button class="btn" id="ep-csvall">↓ All CSV</button>
        </div>
        <div style="font-size:8px;color:#9FE1CB;margin-top:4px;text-align:center;">
          Jegham·Elsworth·EcoLogits · 0.287 kgCO2/kWh
        </div>
        <div class="note">${isExact?'✓ Exact tokens from API stream':'~ DOM estimate — send a message to activate'} · 0.287 kgCO2/kWh</div>
      </div>
    `;

    widget.querySelector('#ep-tog').onclick = ()=>{ minimized=!minimized; render(); };
    widget.querySelectorAll('[data-m]').forEach(btn => {
      btn.onclick = () => {
        ccModel = btn.dataset.m;
        if (ccStats) recalcFromStats(ccStats, ccModel);
        else D.model = ccModel;
        render();
      };
    });
    widget.querySelector('#ep-reset').onclick = ()=>{
      window.postMessage({ source:'ecoprompt-page', type:'RESET' }, '*');
    };
    widget.querySelector('#ep-csv24').onclick = ()=>{
      downloadFromWatcher(24);
    };
    widget.querySelector('#ep-csvall').onclick = ()=>{
      downloadFromWatcher(0);
    };
  }

  // listen for metrics back from extension
  window.addEventListener('message', e => {
    if (!e.data || e.data.source !== 'ecoprompt-ext') return;

    if (e.data.type === 'METRICS' && e.data.metrics) {
      const m = e.data.metrics;
      D = { ...D, ...m };
      if (e.data.metrics.exact) isExact = true;
      render();
    }
    if (e.data.type === 'INIT_STATE' && e.data.state) {
      const s = e.data.state;
      D = {
        prompts: s.prompts||0, tokIn: s.tokIn||0, tokOut: s.tokOut||0,
        totalWh: s.totalWh||0, totalMgCO2: s.totalMgCO2||0,
        treesOwed: s.treesOwed||0, model: s.model||null
      };
      render();
    }
    if (e.data.type === 'RESET_DONE') {
      D = { prompts:0, tokIn:0, tokOut:0, totalWh:0, totalMgCO2:0, treesOwed:0, model:null };
      isExact = false; lastMsgCount = 0; render();
    }
  });

  // append widget
  function mount() {
    if (document.body && !document.getElementById('ep-widget')) {
      document.body.appendChild(widget);
      render();
    }
  }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);

  // also retry mounting in case SPA delayed body
  setTimeout(mount, 1000);
  setTimeout(mount, 3000);

  // ── Poll Claude Code watcher (localhost:3748) for exact numbers ───────────
  // ── Model energy rates (gCO2/Mtok, Jegham 2025) ─────────────────────────
  const CC_FACTORS = {
    haiku:  { input: 95,  output: 570,  cc: 95,  cr: 9.5  },
    sonnet: { input: 190, output: 1140, cc: 190, cr: 19   },
    opus:   { input: 500, output: 3000, cc: 500, cr: 50   }
  };
  let ccModel = 'sonnet';
  let ccStats  = null;

  function calcWhFromCO2(co2mg, model) {
    // Wh = CO2_mg / 1000 / 0.287 — reverse of CO2 = Wh * 0.287 * 1000
    return (co2mg / 1000) / 0.287;
  }

  function recalcFromStats(stats, model) {
    if (!stats) return;
    // Use 24h window — prefer today's data, fall back to allTime
    const src = (stats.today && stats.today.messages > 0) ? stats.today : stats.allTime;
    if (!src) return;
    const f = CC_FACTORS[model] || CC_FACTORS.sonnet;

    // today object has: messages, tokIn, tokOut, mgCO2
    // allTime has: messages, tokIn, tokOut, tokCacheCreate, tokCacheRead, totalMgCO2
    const tokIn  = src.tokIn  || 0;
    const tokOut = src.tokOut || 0;
    const tokCC  = src.tokCacheCreate || 0;
    const tokCR  = src.tokCacheRead   || 0;

    // Recalculate CO2 with selected model factors
    const co2_mg = (
      tokIn  * f.input  +
      tokOut * f.output +
      tokCC  * f.cc     +
      tokCR  * f.cr
    ) / 1_000_000 * 1000;

    const totalTok = tokIn + tokOut + tokCC + tokCR;

    D = {
      prompts:    src.messages || 0,
      tokIn,
      tokOut,
      tokCC,
      tokCR,
      totalTok,
      totalWh:    calcWhFromCO2(co2_mg, model),
      totalMgCO2: co2_mg,
      treesOwed:  Math.floor(co2_mg / 21_772_000),
      model,
      source:     'claude_code',
      window:     '24h'
    };
    isExact = true;
  }

  function pollClaudeCode() {
    fetch('http://localhost:3748/stats?hours=24')
      .then(r => r.json())
      .then(stats => {
        ccStats = stats;
        recalcFromStats(stats, ccModel);
        render();
      })
      .catch(() => {});
  }

  // Poll every 15 seconds
  pollClaudeCode();
  setInterval(pollClaudeCode, 15000);

})();
