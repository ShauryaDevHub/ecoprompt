// EcoPrompt Popup JS — token-aware display
const TIPS = [
  "Shorter prompts use less energy. Be concise!",
  "Batch related questions into one message — saves tokens.",
  "One long chat > many short ones. Reuse your conversation.",
  "Close unused AI tabs to cut idle compute.",
  "Ask follow-ups in the same chat instead of starting over."
];

function updateUI(metrics) {
  const { energy, water, co2, trees, total, totalTokens, score, perAI } = metrics;

  document.getElementById('total-prompts').textContent = total;
  document.getElementById('m-energy').textContent = energy.toFixed(4);
  document.getElementById('m-energy-sub').textContent = '~' + (totalTokens || 0) + ' tokens total';
  document.getElementById('m-water').textContent = water.toFixed(2);
  document.getElementById('m-water-sub').textContent = '≈ ' + (water / 250).toFixed(3) + ' glasses';
  document.getElementById('m-co2').textContent = co2.toFixed(4);
  const treesOwed = metrics.treesOwed != null ? Math.floor(metrics.treesOwed) : 0;
  const aiDebtPct = metrics.aiDebtPct != null ? metrics.aiDebtPct : 0;
  document.getElementById('m-trees').textContent = treesOwed;
  const sub = document.getElementById('m-trees-sub');
  if (sub) sub.textContent = aiDebtPct.toFixed(1) + '% to next tree';

  // Score bar
  const treesOwedVal = metrics.treesOwed != null ? Math.floor(metrics.treesOwed) : 0;
  const aiDebtPctVal = metrics.aiDebtPct != null ? metrics.aiDebtPct : 0;
  document.getElementById('score-val').textContent = treesOwedVal + ' tree' + (treesOwedVal !== 1 ? 's' : '') + ' owed';
  const fill = document.getElementById('score-fill');
  fill.style.width = aiDebtPctVal + '%';
  fill.style.background = aiDebtPctVal < 30 ? '#1D9E75' : aiDebtPctVal < 70 ? '#EF9F27' : '#D85A30';

  // Per-AI breakdown
  const maxCount = Math.max(1, ...Object.values(perAI || {}).map(v => typeof v === 'object' ? v.prompts || v : v));
  ['claude','chatgpt','gemini'].forEach(ai => {
    const raw = perAI && perAI[ai];
    const count = typeof raw === 'object' ? (raw.prompts || raw) : (raw || 0);
    document.getElementById('cnt-' + ai).textContent = count;
    document.getElementById('bar-' + ai).style.width = ((count / maxCount) * 100) + '%';
  });

  // Coral reef
  const reefScore = Math.max(0, Math.round(100 - (totalTokens || 0) / 40));
  const reefBar = document.getElementById('reef-bar');
  reefBar.style.width = reefScore + '%';
  reefBar.style.background = reefScore > 60 ? '#1D9E75' : reefScore > 30 ? '#EF9F27' : '#D85A30';
  const reefLabel = reefScore > 70 ? 'Thriving' : reefScore > 40 ? 'Stressed' : reefScore > 10 ? 'Bleaching' : 'Critical';
  document.getElementById('reef-label').textContent = reefLabel;

  // Buddy
  const debtFrac = metrics.treesOwed || 0;
  const buddyData = debtFrac < 0.001
    ? ['😊','Eco hero!','Barely any debt']
    : debtFrac < 0.01 ? ['😐','Growing debt','Use prompts wisely']
    : debtFrac < 0.1  ? ['😟','Debt rising','Consider offsetting']
    : ['😢','Plant a tree!','Significant AI debt'];
  document.getElementById('buddy-emoji').textContent = buddyData[0];
  document.getElementById('buddy-msg').textContent = buddyData[1];
  document.getElementById('buddy-sub').textContent = buddyData[2];

  // Forest
  const numTreesDisplay = Math.min(4, Math.floor(metrics.treesOwed || 0));
  document.getElementById('forest-display').textContent = numTreesDisplay === 0 ? '🌱' : '🌳'.repeat(numTreesDisplay);
  document.getElementById('forest-label').textContent = (metrics.treesOwed || 0).toFixed(4) + ' trees owed';

  // Tip
  document.getElementById('tip-text').textContent = TIPS[total % TIPS.length];
}

chrome.runtime.sendMessage({ type: 'GET_STATS' }, res => {
  if (res && res.metrics) updateUI(res.metrics);
});

document.getElementById('btn-reset').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'RESET' }, () => {
    chrome.runtime.sendMessage({ type: 'GET_STATS' }, res => {
      if (res && res.metrics) updateUI(res.metrics);
    });
  });
});

document.getElementById('btn-plant').addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://onetreeplanted.org' });
});
