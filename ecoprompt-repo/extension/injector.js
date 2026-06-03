// injector.js - runs in extension world, bridges to page world
(function() {
  // Inject content.js into MAIN world
  const s = document.createElement('script');
  s.src = chrome.runtime.getURL('content.js');
  (document.head || document.documentElement).appendChild(s);

  // Bridge messages from page world → background
  window.addEventListener('message', e => {
    if (!e.data || e.data.source !== 'ecoprompt-page') return;

    if (e.data.type === 'EXACT_TOKENS') {
      chrome.runtime.sendMessage({
        type: 'EXACT_TOKENS',
        inputTokens:       e.data.inputTokens,
        outputTokens:      e.data.outputTokens,
        cacheCreateTokens: e.data.cacheCreateTokens || 0,
        cacheReadTokens:   e.data.cacheReadTokens   || 0,
        model:             e.data.model,
        exact:             e.data.exact || false
      }, res => {
        if (res?.metrics) {
          window.postMessage({ source:'ecoprompt-ext', type:'METRICS', metrics: res.metrics, exact: e.data.exact }, '*');
        }
      });
    }

    if (e.data.type === 'RESET') {
      chrome.runtime.sendMessage({ type:'RESET' }, () => {
        window.postMessage({ source:'ecoprompt-ext', type:'RESET_DONE' }, '*');
      });
    }
  });

  // Push existing state on load
  setTimeout(() => {
    chrome.runtime.sendMessage({ type:'GET_STATE' }, res => {
      if (res?.state) {
        window.postMessage({ source:'ecoprompt-ext', type:'INIT_STATE', state: res.state }, '*');
      }
    });
  }, 500);
})();
