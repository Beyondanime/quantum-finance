/* DOM-shim test for ui.js: runs the real UI code in Node with a minimal
 * fake document/fetch, then exercises the risk buttons and amount input.
 * Catches runtime errors in the rendering code and confirms the expected
 * content is produced. Run: node test-ui.js
 */
const fs = require('fs');

class El {
  constructor(id) {
    this.id = id;
    this.innerHTML = '';
    this.textContent = '';
    this.value = '10000';
    this._listeners = {};
    this._attrs = {};
    this.classList = { add() {}, remove() {} };
  }
  addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); }
  querySelectorAll() { return []; }
  closest() { return this; }
  getAttribute(n) { return this._attrs[n]; }
  setAttribute(n, v) { this._attrs[n] = v; }
  dispatch(ev, arg) { (this._listeners[ev] || []).forEach((fn) => fn(arg)); }
}

const cache = {};
function getEl(id) { return (cache[id] = cache[id] || new El(id)); }
const riskButtons = ['low', 'medium', 'high'].map((r) => {
  const b = new El('risk-' + r);
  b.setAttribute('data-risk', r);
  return b;
});

global.document = {
  readyState: 'complete',
  getElementById: getEl,
  querySelectorAll: (sel) => (sel === '#riskSeg button' ? riskButtons : []),
  addEventListener() {},
};
global.fetch = (url) => Promise.resolve({
  ok: true,
  json: () => Promise.resolve(JSON.parse(fs.readFileSync('data.json', 'utf8'))),
});
global.performance = { now: () => Date.now() };

// Load the real app.js via require (UMD -> module.exports) and expose it
// as the global QFA, exactly as the browser <script> tag does. Then eval
// ui.js, which references the global QFA.
global.QFA = require('./app.js');
const uiSrc = fs.readFileSync('ui.js', 'utf8');
eval(uiSrc);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let failures = 0;
  const check = (name, ok, detail) => {
    console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''));
    if (!ok) failures++;
  };
  // Winner cell for a metric row in the comparison table HTML.
  function winnerOf(tableHtml, label) {
    var esc = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var m = tableHtml.match(new RegExp('<tr><td>' + esc + '</td><td[^>]*>[^<]*</td><td[^>]*>[^<]*</td><td>([^<]*)</td></tr>'));
    return m ? m[1] : null;
  }
  await sleep(1500); // let init + first recompute finish

  const badge = getEl('databadge').innerHTML;
  check('data badge shows range + source',
    badge.includes('2024') && badge.includes('2026') && badge.includes('Yahoo Finance') && badge.includes('IEF'),
    badge.replace(/<[^>]+>/g, '').slice(0, 120));
  const cls = getEl('classicalCard').innerHTML;
  check('classical card rendered', cls.includes('Markowitz') && cls.includes('Max-Sharpe') && cls.includes('AAPL'),
    cls.replace(/<[^>]+>/g, '').slice(0, 100));
  const q = getEl('qaoaCard').innerHTML;
  check('QAOA card rendered', q.includes('QAOA') && q.includes('AAPL') && q.includes('SPY') && q.includes('IEF'),
    q.replace(/<[^>]+>/g, '').slice(0, 100));
  const verdict = getEl('verdict').innerHTML;
  check('verdict rendered, classical wins at medium',
    verdict.includes('Classical wins') && verdict.includes('0.63') && verdict.includes('0.55'),
    verdict.replace(/<[^>]+>/g, '').slice(0, 140));
  const table = getEl('compareTable').innerHTML;
  check('comparison table rendered', table.includes('Sharpe ratio') && table.includes('Max drawdown'));
  // Regression: max drawdown is stored negative, so the SHALLOWER (less
  // negative) drawdown wins. Medium: Classical -30.27% vs QAOA -16.60% -> QAOA.
  check('Medium Max drawdown winner is QAOA (shallower)', winnerOf(table, 'Max drawdown') === 'QAOA',
    'winner=' + winnerOf(table, 'Max drawdown'));
  check('Medium Sharpe winner is Classical', winnerOf(table, 'Sharpe ratio') === 'Classical');
  check('Medium Expected return winner is Classical', winnerOf(table, 'Expected return') === 'Classical');
  check('Medium Volatility winner is QAOA (lower)', winnerOf(table, 'Volatility') === 'QAOA');
  // Regression: the drawdown claim must follow the drawdown comparison,
  // not the volatility comparison. Medium: QAOA shallower (-16.60% vs
  // -30.27%) and less volatile -> "smaller drawdown".
  check('Medium verdict: QAOA less volatile + smaller drawdown',
    verdict.includes('less volatile') && verdict.includes('smaller drawdown'),
    verdict.replace(/<[^>]+>/g, '').slice(0, 200));
  const frontier = getEl('frontier').innerHTML;
  check('frontier SVG rendered', frontier.includes('<svg') && frontier.includes('polyline') && frontier.includes('circle'));
  const stats = getEl('statsTable').innerHTML;
  check('stats table rendered', stats.includes('AAPL') && stats.includes('NVDA') && stats.includes('Ann. return'));
  const corr = getEl('corrGrid').innerHTML;
  check('correlation grid rendered', corr.includes('0.71') || corr.includes('0.70'));

  // Exercise the risk buttons: click Low, then High.
  const riskSeg = getEl('riskSeg');
  riskSeg.dispatch('click', { target: riskButtons[0] }); // low
  await sleep(800);
  const verdictLow = getEl('verdict').innerHTML;
  check('Low risk recomputes (QAOA Sharpe higher than min-var)',
    verdictLow.includes('QAOA has the higher Sharpe') && verdictLow.includes('Min-Variance'),
    verdictLow.replace(/<[^>]+>/g, '').slice(0, 140));
  const clsLow = getEl('classicalCard').innerHTML;
  check('Low classical card is Min-Variance', clsLow.includes('Min-Variance'));
  // Low: Classical -4.88% vs QAOA -17.66% -> Classical (shallower) wins.
  const tableLow = getEl('compareTable').innerHTML;
  check('Low Max drawdown winner is Classical (shallower)', winnerOf(tableLow, 'Max drawdown') === 'Classical',
    'winner=' + winnerOf(tableLow, 'Max drawdown'));
  check('Low Sharpe winner is QAOA', winnerOf(tableLow, 'Sharpe ratio') === 'QAOA');
  check('Low Expected return winner is QAOA', winnerOf(tableLow, 'Expected return') === 'QAOA');
  check('Low Volatility winner is Classical (lower)', winnerOf(tableLow, 'Volatility') === 'Classical');
  // Low: QAOA deeper drawdown (-17.66% vs -4.88%) and more volatile ->
  // "bigger drawdown". (Drawdown claim follows drawdown, not volatility.)
  check('Low verdict: QAOA more volatile + bigger drawdown',
    verdictLow.includes('more volatile') && verdictLow.includes('bigger drawdown'),
    verdictLow.replace(/<[^>]+>/g, '').slice(0, 200));

  riskSeg.dispatch('click', { target: riskButtons[2] }); // high
  await sleep(800);
  const verdictHigh = getEl('verdict').innerHTML;
  check('High risk recomputes (classical wins, close)',
    verdictHigh.includes('Classical wins') && verdictHigh.includes('0.62') && verdictHigh.includes('0.61'),
    verdictHigh.replace(/<[^>]+>/g, '').slice(0, 140));
  const clsHigh = getEl('classicalCard').innerHTML;
  check('High classical card is Max-Return', clsHigh.includes('Max-Return'));
  // High: Classical -33.36% vs QAOA -25.53% -> QAOA (shallower) wins.
  const tableHigh = getEl('compareTable').innerHTML;
  check('High Max drawdown winner is QAOA (shallower)', winnerOf(tableHigh, 'Max drawdown') === 'QAOA',
    'winner=' + winnerOf(tableHigh, 'Max drawdown'));
  check('High Sharpe winner is Classical', winnerOf(tableHigh, 'Sharpe ratio') === 'Classical');
  check('High Expected return winner is Classical', winnerOf(tableHigh, 'Expected return') === 'Classical');
  check('High Volatility winner is QAOA (lower)', winnerOf(tableHigh, 'Volatility') === 'QAOA');
  // High: QAOA shallower (-25.53% vs -33.36%) and less volatile ->
  // "smaller drawdown".
  check('High verdict: QAOA less volatile + smaller drawdown',
    verdictHigh.includes('less volatile') && verdictHigh.includes('smaller drawdown'),
    verdictHigh.replace(/<[^>]+>/g, '').slice(0, 200));

  // Exercise the amount input.
  const amount = getEl('amount');
  amount.value = '5000';
  amount.dispatch('input', {});
  check('amount input handled without error', true);

  console.log('\n' + (failures === 0 ? 'ALL UI CHECKS PASSED' : failures + ' UI CHECK(S) FAILED'));
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
