/* Node verification harness for the QFA site.
 * Run: node test.js
 * Checks the JS math against the Python ground truth (verify.py):
 *   - JS-computed per-asset stats match data.json (Python) stats
 *   - classical max-Sharpe / min-var / max-return match scipy
 *   - QAOA selected subset matches the brute-force QUBO optimum
 *   - allocations sum to 100%, metrics are sane
 */
const fs = require('fs');
const QFA = require('./app.js');
const D = JSON.parse(fs.readFileSync('data.json', 'utf8'));
const T = D.tickers;

let failures = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''));
  if (!ok) failures++;
}
function approx(a, b, tol) { return Math.abs(a - b) <= tol; }

// ---- 1. stats from prices match Python's data.json stats ----
const rets = QFA.computeReturns(D.prices, T);
const { mu, cov } = QFA.meanCov(rets.perAsset);
T.forEach((t, i) => {
  const st = D.stats[t];
  check(`stats ${t} ann_return`, approx(mu[i], st.ann_return, 1e-4),
    `js ${mu[i].toFixed(4)} vs py ${st.ann_return}`);
  check(`stats ${t} ann_vol`, approx(Math.sqrt(cov[i][i]), st.ann_vol, 1e-4),
    `js ${Math.sqrt(cov[i][i]).toFixed(4)} vs py ${st.ann_vol}`);
});
const corr = QFA.corrMatrix(rets.perAsset, mu);
T.forEach((t, i) => T.forEach((u, j) => {
  check(`corr ${t}/${u}`, approx(corr[i][j], D.correlation[i][j], 1e-3),
    `js ${corr[i][j].toFixed(3)} vs py ${D.correlation[i][j]}`);
}));

// ---- 2. classical optimization vs scipy ground truth ----
const cls = QFA.classical(mu, cov, 60000);
function m(w) { return QFA.portfolioMetrics(w, mu, cov, rets.byDay); }
function sum1(w) { return Math.abs(w.reduce((a, b) => a + b, 0) - 1) < 1e-9; }

const ms = m(cls.maxSharpe.w);
check('maxSharpe weights sum to 1', sum1(cls.maxSharpe.w));
check('maxSharpe Sharpe ~0.63', approx(ms.sharpe, 0.63, 0.02), `js ${ms.sharpe.toFixed(3)}`);
check('maxSharpe return ~20.05%', approx(ms.ret, 0.2005, 0.01), `js ${(ms.ret * 100).toFixed(2)}%`);
check('maxSharpe vol ~25.52%', approx(ms.vol, 0.2552, 0.01), `js ${(ms.vol * 100).toFixed(2)}%`);
check('maxSharpe maxDD ~-30.27%', approx(ms.maxDD, -0.3027, 0.01), `js ${(ms.maxDD * 100).toFixed(2)}%`);
console.log('  maxSharpe weights:', T.map((t, i) => t + ' ' + (cls.maxSharpe.w[i] * 100).toFixed(1) + '%').join(', '));

const mv = m(cls.minVar.w);
check('minVar weights sum to 1', sum1(cls.minVar.w));
check('minVar vol ~5.31%', approx(mv.vol, 0.0531, 0.01), `js ${(mv.vol * 100).toFixed(2)}%`);
check('minVar return ~2.55%', approx(mv.ret, 0.0255, 0.01), `js ${(mv.ret * 100).toFixed(2)}%`);
check('minVar maxDD ~-4.97%', approx(mv.maxDD, -0.0497, 0.01), `js ${(mv.maxDD * 100).toFixed(2)}%`);
console.log('  minVar weights:', T.map((t, i) => t + ' ' + (cls.minVar.w[i] * 100).toFixed(1) + '%').join(', '));

const mr = m(cls.maxReturn.w);
check('maxReturn is 100% AAPL', cls.maxReturn.w[0] === 1);
check('maxReturn return ~22.18%', approx(mr.ret, 0.2218, 0.005), `js ${(mr.ret * 100).toFixed(2)}%`);

// frontier sanity: monotonic, spans minVar..maxReturn
const fr = cls.frontier;
check('frontier non-empty', fr.length >= 8, `points: ${fr.length}`);
let mono = true;
for (let i = 1; i < fr.length; i++) if (fr[i].vol < fr[i - 1].vol - 1e-9 || fr[i].ret < fr[i - 1].ret - 1e-9) mono = false;
check('frontier vol/ret non-decreasing', mono);
console.log('  frontier: vol ' + (fr[0].vol * 100).toFixed(1) + '%..' + (fr[fr.length - 1].vol * 100).toFixed(1) +
  '%, ret ' + (fr[0].ret * 100).toFixed(1) + '%..' + (fr[fr.length - 1].ret * 100).toFixed(1) + '%');

// ---- 3. QAOA vs brute-force ground truth ----
// Python brute-force optima: low [AAPL,MSFT,SPY,IEF], medium [AAPL,SPY,IEF], high [AAPL,SPY]
const EXPECTED = {
  low: [1, 1, 0, 1, 1],
  medium: [1, 0, 0, 1, 1],
  high: [1, 0, 0, 1, 0],
};
const EXPECTED_SHARPE = { low: 0.42, medium: 0.55, high: 0.61 };
for (const level of ['low', 'medium', 'high']) {
  const cfg = QFA.RISK[level];
  const sel = QFA.qaoaSelect(mu, cov, cfg.lam, cfg.k);
  const w = QFA.equalWeight(sel.bits);
  const qm = m(w);
  const got = sel.bits.join('');
  const want = EXPECTED[level].join('');
  check(`QAOA ${level} subset matches brute-force`, got === want,
    `got [${sel.bits.map((b, i) => b ? T[i] : '').filter(Boolean).join(',')}] prob ${(sel.prob * 100).toFixed(1)}% p=${sel.layers}`);
  check(`QAOA ${level} weights sum to 1`, sum1(w));
  check(`QAOA ${level} Sharpe ~${EXPECTED_SHARPE[level]}`, approx(qm.sharpe, EXPECTED_SHARPE[level], 0.03),
    `js ${qm.sharpe.toFixed(3)}`);
  console.log(`  QAOA ${level}: ret ${(qm.ret * 100).toFixed(2)}% vol ${(qm.vol * 100).toFixed(2)}% ` +
    `Sharpe ${qm.sharpe.toFixed(2)} maxDD ${(qm.maxDD * 100).toFixed(2)}%`);
}

// ---- 4. who-won inputs (medium = default) ----
const qmMed = m(QFA.equalWeight(QFA.qaoaSelect(mu, cov, 1.0, 3).bits));
check('medium: classical Sharpe beats QAOA Sharpe', ms.sharpe > qmMed.sharpe,
  `classical ${ms.sharpe.toFixed(2)} vs QAOA ${qmMed.sharpe.toFixed(2)}`);

console.log('\n' + (failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'));
process.exit(failures === 0 ? 0 : 1);
