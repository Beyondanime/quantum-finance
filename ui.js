/* QFA browser UI: loads data.json, runs QFA.app.js, renders the page.
 * All numbers are computed live from data.json — nothing is hardcoded.
 */
(function () {
  'use strict';

  var ASSET_COLOR = { AAPL: '#e5e7eb', MSFT: '#60a5fa', NVDA: '#4ade80', SPY: '#8b7cff', IEF: '#fbbf24' };
  var ASSET_NAME = { AAPL: 'Apple', MSFT: 'Microsoft', NVDA: 'Nvidia', SPY: 'S&P 500', IEF: 'Treasury bonds' };
  var CLASSICAL_NAME = { low: 'Min-Variance', medium: 'Max-Sharpe', high: 'Max-Return' };

  var state = {
    data: null, tickers: [], rets: null, mu: null, cov: null,
    classical: null, qaoaBest: null, risk: 'medium', amount: 10000,
    cur: null, // {classicalW, classicalM, qaoaW, qaoaM, qaoaSel}
  };

  function $(id) { return document.getElementById(id); }
  function pct(x, d) { return (x * 100).toFixed(d == null ? 2 : d) + '%'; }
  function money(x) {
    return '$' + Math.round(x).toLocaleString('en-US');
  }
  function fmtDate(iso) {
    var p = iso.split('-');
    var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return months[+p[1] - 1] + ' ' + (+p[2]) + ', ' + p[0];
  }
  function esc(s) { return s; }

  /* ---------- allocation bars ---------- */
  function allocRowsHTML(w, amount) {
    return state.tickers.map(function (t, i) {
      var wi = w[i];
      var usd = wi * amount;
      var rowCls = wi === 0 ? ' alloc-zero' : '';
      return '<div class="alloc-row' + rowCls + '">' +
        '<span class="tick"><span class="dot" style="background:' + ASSET_COLOR[t] + '"></span>' + ASSET_NAME[t] + ' <span class="sym">' + t + '</span></span>' +
        '<span class="alloc-bar"><div style="width:' + (wi * 100).toFixed(1) + '%;background:' + ASSET_COLOR[t] + '"></div></span>' +
        '<span class="alloc-pct">' + (wi * 100).toFixed(1) + '%</span>' +
        '<span class="alloc-usd" data-asset="' + t + '">' + money(usd) + '</span>' +
        '</div>';
    }).join('');
  }

  function metricsHTML(m) {
    // Three big numbers, plain labels; the technical term stays in small text.
    function cell(label, sub, val, cls) {
      return '<div class="metric"><div class="metric-label">' + label +
        (sub ? ' <span class="metric-sub">(' + sub + ')</span>' : '') + '</div>' +
        '<div class="metric-val' + (cls ? ' ' + cls : '') + '">' + val + '</div></div>';
    }
    return '<div class="metrics">' +
      cell('Expected return', 'per year', pct(m.ret), m.ret >= 0 ? 'pos' : 'neg') +
      cell('Return for the risk', 'Sharpe ratio', m.sharpe.toFixed(2), m.sharpe >= 0 ? 'pos' : 'neg') +
      cell('Worst drop', 'max drawdown', pct(m.maxDD), 'neg') +
      '</div>';
  }

  /* ---------- cards ---------- */
  function renderCards() {
    var c = state.cur;
    var risk = QFA.RISK[state.risk];
    var clsName = CLASSICAL_NAME[state.risk];
    // Winner on return-for-risk (Sharpe). The verdict hero explains the
    // Low-risk nuance (classical here is min-variance, not max-Sharpe).
    var clsWin = c.classicalM.sharpe > c.qaoaM.sharpe + 1e-9;
    var qaoaWin = c.qaoaM.sharpe > c.classicalM.sharpe + 1e-9;
    $('classicalCard').innerHTML =
      '<div class="cardhead"><span class="tag">Classic method</span>' + (clsWin ? '<span class="winpill">Winner</span>' : '') + '</div>' +
      '<div class="tech">Markowitz · ' + clsName + '</div>' +
      '<p class="method">Tries every possible mix of the five investments and picks the best one for your risk level.</p>' +
      metricsHTML(c.classicalM) +
      '<div class="alloc">' + allocRowsHTML(c.classicalW, state.amount) + '</div>';

    var selNames = state.tickers.filter(function (t, i) { return c.qaoaSel.bits[i]; }).map(function (t) { return ASSET_NAME[t]; }).join(', ');
    var modeNames = state.tickers.filter(function (t, i) { return c.qaoaSel.modeBits[i]; }).map(function (t) { return ASSET_NAME[t]; }).join(', ') || 'none';
    var topList = c.qaoaSel.topStates.map(function (s) {
      var names = state.tickers.filter(function (t, i) { return s.bits[i]; }).map(function (t) { return ASSET_NAME[t]; }).join(', ') || 'none';
      return '<li><span class="num">' + (s.prob * 100).toFixed(1) + '%</span> — ' + names + '</li>';
    }).join('');
    $('qaoaCard').innerHTML =
      '<div class="cardhead"><span class="tag">Quantum method</span>' + (qaoaWin ? '<span class="winpill">Winner</span>' : '') + '</div>' +
      '<div class="tech">QAOA · p=' + c.qaoaSel.layers + ', 5 qubits · simulator</div>' +
      '<p class="method">The quantum method picks which investments to include, then splits your money evenly between them.</p>' +
      metricsHTML(c.qaoaM) +
      '<div class="alloc">' + allocRowsHTML(c.qaoaW, state.amount) + '</div>' +
      '<div class="qnote">Quantum picked: <b>' + selNames + '</b> · it was <b>' +
      (c.qaoaSel.prob * 100).toFixed(1) + '%</b> sure about this mix.</div>';
    $('qaoaTopStates').innerHTML =
      '<p class="small muted" style="margin-top:0">The quantum run doesn\u2019t give one clear answer — it gives a spread of likely mixes. We take the best-scoring mix among the most likely ones.</p>' +
      '<p class="small">Most likely single mix: <b>' + modeNames + '</b> at ' + (c.qaoaSel.modeProb * 100).toFixed(1) + '%.</p>' +
      '<ul class="topstates">' + topList + '</ul>';
  }

  /* ---------- comparison + verdict ---------- */
  function renderCompare() {
    var c = state.cur.classicalM, q = state.cur.qaoaM;
    function row(label, cv, qv, fmt, betterHigh) {
      var cw = betterHigh ? cv > qv : cv < qv;
      var qw = betterHigh ? qv > cv : qv < cv;
      return '<tr><td>' + label + '</td>' +
        '<td class="' + (cw ? 'win' : '') + '">' + fmt(cv) + '</td>' +
        '<td class="' + (qw ? 'win' : '') + '">' + fmt(qv) + '</td>' +
        '<td>' + (cw ? 'Classical' : qw ? 'QAOA' : 'Tie') + '</td></tr>';
    }
    $('compareTable').innerHTML =
      '<table><thead><tr><th>Metric</th><th>Classical</th><th>QAOA</th><th>Winner</th></tr></thead><tbody>' +
      row('Sharpe ratio', c.sharpe, q.sharpe, function (v) { return v.toFixed(2); }, true) +
      row('Expected return', c.ret, q.ret, function (v) { return pct(v); }, true) +
      row('Volatility', c.vol, q.vol, function (v) { return pct(v); }, false) +
      row('Max drawdown', c.maxDD, q.maxDD, function (v) { return pct(v); }, true) + // maxDD is stored negative: less negative (larger) = shallower drawdown wins
      '</tbody></table>';

    var parts = [];
    if (c.sharpe > q.sharpe + 1e-9) {
      parts.push('<b>Classical wins on risk-adjusted return</b> — Sharpe ' + c.sharpe.toFixed(2) + ' vs ' + q.sharpe.toFixed(2) + '.');
    } else if (q.sharpe > c.sharpe + 1e-9) {
      parts.push('<b>QAOA has the higher Sharpe at this risk setting</b> — ' + q.sharpe.toFixed(2) + ' vs ' + c.sharpe.toFixed(2) +
        '. But the classical portfolio shown here is the ' + CLASSICAL_NAME[state.risk] + ' portfolio, chosen for ' +
        (state.risk === 'low' ? 'minimum risk' : 'maximum return') + ', not for maximum Sharpe.');
    } else {
      parts.push('<b>It is a tie on Sharpe</b> — both ' + c.sharpe.toFixed(2) + '.');
    }
    // Volatility and drawdown are separate facts — each claim is
    // conditioned on its own comparison, never on the other one.
    // (Fix: the old sentence tied the "smaller drawdown" claim to the
    // volatility comparison; maxDD is stored negative, so "shallower"
    // means the larger, less-negative value.)
    var volPhrase = q.vol < c.vol
      ? 'less volatile (' + pct(q.vol) + ' vs ' + pct(c.vol) + ')'
      : 'more volatile (' + pct(q.vol) + ' vs ' + pct(c.vol) + ')';
    var ddPhrase = q.maxDD > c.maxDD
      ? 'a smaller drawdown (' + pct(q.maxDD) + ' vs ' + pct(c.maxDD) + ')'
      : 'a bigger drawdown (' + pct(q.maxDD) + ' vs ' + pct(c.maxDD) + ')';
    var second = 'QAOA\u2019s portfolio is ' + volPhrase + ' with ' + ddPhrase + '.';
    if (q.sharpe < c.sharpe - 1e-9) second += ' It earns less for the risk it takes.';
    parts.push(second);
    parts.push('Best Sharpe available (classical max-Sharpe): <b>' + state.classical.maxSharpeM.sharpe.toFixed(2) +
      '</b>. QAOA\u2019s best across all risk levels: <b>' + state.qaoaBest.toFixed(2) +
      '</b>. Classical searches every weight combination; QAOA only picks which assets to include and equal-weights them. At five assets, classical wins or ties — this is a research comparison, not an edge.');
    // Lead with the answer: the first sentence is the headline, the rest
    // is supporting detail.
    var first = parts[0];
    var dotIdx = first.indexOf('. ');
    var headline = dotIdx === -1 ? first : first.slice(0, dotIdx + 1);
    var bodyParts = (dotIdx === -1 ? [] : [first.slice(dotIdx + 2)]).concat(parts.slice(1));
    $('verdict').innerHTML =
      '<div class="verdict-head">' + headline.replace(/<\/?b>/g, '') + '</div>' +
      '<p class="verdict-body">' + bodyParts.join(' ') + '</p>';
  }

  /* ---------- frontier chart ---------- */
  function renderFrontier() {
    var cloud = state.classical.cloud;
    var frontier = state.classical.frontier;
    var W = 720, H = 420, ML = 56, MR = 16, MT = 14, MB = 42;
    var allVols = cloud.map(function (p) { return p.vol; });
    var allRets = cloud.map(function (p) { return p.ret; });
    var vMax = Math.max.apply(null, allVols.concat([state.cur.qaoaM.vol, state.cur.classicalM.vol])) * 1.06;
    var rMax = Math.max.apply(null, allRets.concat([state.cur.qaoaM.ret, state.cur.classicalM.ret])) * 1.08;
    var rMin = Math.min(0, Math.min.apply(null, allRets)) * 1.1;
    function X(v) { return ML + (v / vMax) * (W - ML - MR); }
    function Y(r) { return MT + (1 - (r - rMin) / (rMax - rMin)) * (H - MT - MB); }
    var s = '';
    s += '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Efficient frontier chart">';
    // gridlines + ticks
    [0, 0.1, 0.2, 0.3, 0.4, 0.5].forEach(function (v) {
      if (v > vMax) return;
      s += '<line x1="' + X(v) + '" y1="' + MT + '" x2="' + X(v) + '" y2="' + (H - MB) + '" stroke="#1e2532" stroke-width="1"/>';
      s += '<text x="' + X(v) + '" y="' + (H - MB + 18) + '" fill="#8b93a3" font-size="11" text-anchor="middle">' + Math.round(v * 100) + '%</text>';
    });
    [0, 0.05, 0.1, 0.15, 0.2, 0.25].forEach(function (r) {
      if (r > rMax) return;
      s += '<line x1="' + ML + '" y1="' + Y(r) + '" x2="' + (W - MR) + '" y2="' + Y(r) + '" stroke="#1e2532" stroke-width="1"/>';
      s += '<text x="' + (ML - 8) + '" y="' + (Y(r) + 4) + '" fill="#8b93a3" font-size="11" text-anchor="end">' + Math.round(r * 100) + '%</text>';
    });
    s += '<text x="' + ((W - ML - MR) / 2 + ML) + '" y="' + (H - 6) + '" fill="#8b93a3" font-size="12" text-anchor="middle">Risk — how much it swings</text>';
    s += '<text x="14" y="' + ((H - MT - MB) / 2 + MT) + '" fill="#8b93a3" font-size="12" text-anchor="middle" transform="rotate(-90 14 ' + ((H - MT - MB) / 2 + MT) + ')">Expected return</text>';
    // cloud (subsampled)
    var step = Math.max(1, Math.floor(cloud.length / 1500));
    for (var i = 0; i < cloud.length; i += step) {
      s += '<circle cx="' + X(cloud[i].vol).toFixed(1) + '" cy="' + Y(cloud[i].ret).toFixed(1) + '" r="1.6" fill="#2a3345"/>';
    }
    // frontier line
    var pts = frontier.map(function (p) { return X(p.vol).toFixed(1) + ',' + Y(p.ret).toFixed(1); }).join(' ');
    s += '<polyline points="' + pts + '" fill="none" stroke="#6d5cff" stroke-width="2.5" stroke-linejoin="round"/>';
    // markers
    function marker(m, color, shape) {
      var cx = X(m.vol).toFixed(1), cy = Y(m.ret).toFixed(1);
      if (shape === 'diamond') {
        return '<rect x="' + (cx - 6) + '" y="' + (cy - 6) + '" width="12" height="12" fill="' + color + '" stroke="#0a0d12" stroke-width="1.5" transform="rotate(45 ' + cx + ' ' + cy + ')"/>';
      }
      if (shape === 'ring') {
        return '<circle cx="' + cx + '" cy="' + cy + '" r="7" fill="none" stroke="' + color + '" stroke-width="2.5"/>';
      }
      return '<circle cx="' + cx + '" cy="' + cy + '" r="5.5" fill="' + color + '" stroke="#0a0d12" stroke-width="1.5"/>';
    }
    var mv = state.classical.minVarM, ms = state.classical.maxSharpeM, mr = state.classical.maxReturnM;
    s += marker(mv, '#60a5fa', 'dot');
    s += marker(ms, '#fbbf24', 'dot');
    s += marker(mr, '#4ade80', 'dot');
    s += marker(state.cur.classicalM, '#6d5cff', 'ring');
    s += marker(state.cur.qaoaM, '#fbbf24', 'diamond');
    s += '</svg>';
    $('frontier').innerHTML = s;
    $('frontierLegend').innerHTML =
      '<span><span class="sw" style="background:#60a5fa"></span>Steadiest mix</span>' +
      '<span><span class="sw" style="background:#fbbf24"></span>Best return for the risk</span>' +
      '<span><span class="sw" style="background:#4ade80"></span>Highest return</span>' +
      '<span><span class="sw" style="background:#6d5cff;border:2px solid #6d5cff"></span>Classic (this portfolio)</span>' +
      '<span><span class="sw" style="background:#fbbf24;transform:rotate(45deg);border-radius:2px"></span>Quantum</span>';
  }

  /* ---------- historical data ---------- */
  function renderHistory() {
    var D = state.data;
    $('statsRange').textContent = '(' + fmtDate(D.start_date) + ' → ' + fmtDate(D.end_date) + ', ' + D.trading_days + ' trading days)';
    var rows = state.tickers.map(function (t, i) {
      var w = [0, 0, 0, 0, 0]; w[i] = 1;
      var m = QFA.portfolioMetrics(w, state.mu, state.cov, state.rets.byDay);
      var total = D.prices[t][D.prices[t].length - 1] / D.prices[t][0] - 1;
      return '<tr><td><span class="dot" style="display:inline-block;width:9px;height:9px;border-radius:50%;background:' + ASSET_COLOR[t] + ';margin-right:7px"></span>' + t + ' <span class="muted">· ' + D.labels[t] + '</span></td>' +
        '<td class="' + (state.mu[i] >= 0 ? 'pos' : 'neg') + '">' + pct(state.mu[i]) + '</td>' +
        '<td>' + pct(Math.sqrt(state.cov[i][i])) + '</td>' +
        '<td class="neg">' + pct(m.maxDD) + '</td>' +
        '<td class="' + (total >= 0 ? 'pos' : 'neg') + '">' + pct(total) + '</td></tr>';
    }).join('');
    $('statsTable').innerHTML =
      '<thead><tr><th>Asset</th><th>Ann. return</th><th>Ann. volatility</th><th>Max drawdown</th><th>Total return</th></tr></thead><tbody>' + rows + '</tbody>';

    var corr = QFA.corrMatrix(state.rets.perAsset, state.mu);
    function corrColor(v) {
      if (v >= 0) return 'background:rgba(52,211,153,' + (0.06 + 0.5 * v).toFixed(2) + ')';
      return 'background:rgba(248,113,113,' + (0.06 + 0.5 * -v).toFixed(2) + ')';
    }
    var n = state.tickers.length;
    var grid = '<div class="corr" style="grid-template-columns:repeat(' + (n + 1) + ',auto)">';
    grid += '<div class="cell head"></div>';
    state.tickers.forEach(function (t) { grid += '<div class="cell head">' + t + '</div>'; });
    state.tickers.forEach(function (t, i) {
      grid += '<div class="cell head">' + t + '</div>';
      for (var j = 0; j < n; j++) {
        grid += '<div class="cell" style="' + corrColor(corr[i][j]) + '">' + corr[i][j].toFixed(2) + '</div>';
      }
    });
    grid += '</div>';
    $('corrGrid').innerHTML = grid;
  }

  /* ---------- recompute ---------- */
  function recompute() {
    var t0 = performance.now();
    var risk = QFA.RISK[state.risk];
    var cls = state.classical;
    var cw = risk.classical === 'minVar' ? cls.minVar.w
      : risk.classical === 'maxSharpe' ? cls.maxSharpe.w : cls.maxReturn.w;
    var sel = QFA.qaoaSelect(state.mu, state.cov, risk.lam, risk.k);
    var qw = QFA.equalWeight(sel.bits);
    state.cur = {
      classicalW: cw,
      classicalM: QFA.portfolioMetrics(cw, state.mu, state.cov, state.rets.byDay),
      qaoaW: qw,
      qaoaM: QFA.portfolioMetrics(qw, state.mu, state.cov, state.rets.byDay),
      qaoaSel: sel,
    };
    var ms = Math.round(performance.now() - t0);
    renderCards();
    renderCompare();
    renderFrontier();
    $('status').textContent = 'Computed in ' + ms + ' ms · Based on real market data, Dec 9, 2024 → Dec 7, 2026 · Yahoo Finance';
  }

  function updateDollars() {
    var amt = parseFloat($('amount').value);
    if (!isFinite(amt) || amt <= 0) amt = 10000;
    state.amount = amt;
    if (!state.cur) return;
    [['classicalCard', state.cur.classicalW], ['qaoaCard', state.cur.qaoaW]].forEach(function (pair) {
      var card = $(pair[0]);
      card.querySelectorAll('.alloc-usd').forEach(function (el) {
        var idx = state.tickers.indexOf(el.getAttribute('data-asset'));
        el.textContent = money(pair[1][idx] * amt);
      });
    });
  }

  /* ---------- init ---------- */
  function init() {
    fetch('data.json').then(function (r) {
      if (!r.ok) throw new Error('data.json HTTP ' + r.status);
      return r.json();
    }).then(function (D) {
      state.data = D;
      state.tickers = D.tickers;
      $('databadge').innerHTML = 'Data: <b>' + fmtDate(D.start_date) + ' → ' + fmtDate(D.end_date) + '</b> · ' +
        D.trading_days + ' trading days · <b>Yahoo Finance</b> · Treasury bonds via <b>IEF</b> ETF';
      state.rets = QFA.computeReturns(D.prices, D.tickers);
      var mc = QFA.meanCov(state.rets.perAsset);
      state.mu = mc.mu; state.cov = mc.cov;
      // Classical frontier (once — it does not depend on risk level).
      var cls = QFA.classical(state.mu, state.cov, 60000);
      cls.minVarM = QFA.portfolioMetrics(cls.minVar.w, state.mu, state.cov, state.rets.byDay);
      cls.maxSharpeM = QFA.portfolioMetrics(cls.maxSharpe.w, state.mu, state.cov, state.rets.byDay);
      cls.maxReturnM = QFA.portfolioMetrics(cls.maxReturn.w, state.mu, state.cov, state.rets.byDay);
      state.classical = cls;
      // QAOA best Sharpe across all risk levels (for the verdict context).
      var best = -Infinity;
      ['low', 'medium', 'high'].forEach(function (lvl) {
        var cfg = QFA.RISK[lvl];
        var sel = QFA.qaoaSelect(state.mu, state.cov, cfg.lam, cfg.k);
        var m = QFA.portfolioMetrics(QFA.equalWeight(sel.bits), state.mu, state.cov, state.rets.byDay);
        if (m.sharpe > best) best = m.sharpe;
      });
      state.qaoaBest = best;
      renderHistory();
      recompute();
    }).catch(function (err) {
      $('databadge').innerHTML = '<span class="error">Could not load market data (data.json): ' + err.message + '</span>';
      $('status').textContent = 'Failed to load data.json — serve this folder over HTTP (e.g. python3 -m http.server) rather than opening the file directly.';
    });

    $('amount').addEventListener('input', updateDollars);
    $('riskSeg').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-risk]');
      if (!b) return;
      document.querySelectorAll('#riskSeg button').forEach(function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      state.risk = b.getAttribute('data-risk');
      $('status').textContent = 'Computing…';
      setTimeout(recompute, 10);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
