/* Quantum Finance Analytics — first slice.
 *
 * Classical (Markowitz) vs QAOA portfolio optimization on 5 real assets,
 * all computed in the browser from real market data in data.json.
 *
 * Classical: random Dirichlet search + pairwise-transfer hill-climb
 *   for max-Sharpe, min-variance, and efficient-frontier points.
 * QAOA: 5-qubit statevector simulator (p = 1 and p = 2 layers),
 *   angles optimized by grid search + Nelder-Mead. The QAOA picks a
 *   SUBSET of assets (binary selection QUBO); the subset is then
 *   equal-weighted. That is the whole quantum contribution here — it
 *   does not set continuous weights, so it cannot beat the classical
 *   optimum. This is a research comparison, not an edge.
 *
 * Runs in the browser (fetch data.json) and in Node for testing
 * (require this file; call the exported pure functions with parsed
 * data.json). No dependencies.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.QFA = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var RF = 0.04; // risk-free rate, assumption (approx. current T-bill yield)
  var P_COUNT = 0.2; // QUBO penalty for deviating from the target asset count
  var RISK = {
    low: { label: 'Low', lam: 2.0, k: 4, classical: 'minVar' },
    medium: { label: 'Medium', lam: 1.0, k: 3, classical: 'maxSharpe' },
    high: { label: 'High', lam: 0.5, k: 2, classical: 'maxReturn' },
  };

  /* ---------------- data / stats ---------------- */

  // prices: {ticker: [close, ...]} in date order. Returns daily simple
  // returns as {perAsset: [[r...] x5], byDay: [[rAAPL, rMSFT, ...] x days]}.
  function computeReturns(prices, tickers) {
    var perAsset = tickers.map(function (t) {
      var p = prices[t];
      var out = [];
      for (var i = 1; i < p.length; i++) out.push(p[i] / p[i - 1] - 1);
      return out;
    });
    var byDay = [];
    for (var d = 0; d < perAsset[0].length; d++) {
      byDay.push(perAsset.map(function (a) { return a[d]; }));
    }
    return { perAsset: perAsset, byDay: byDay };
  }

  // Annualized mean vector and covariance (sample covariance, ddof=1,
  // x252 trading days) from per-asset daily returns.
  function meanCov(perAsset) {
    var n = perAsset.length;
    var T = perAsset[0].length;
    var mu = perAsset.map(function (r) {
      var s = 0;
      for (var i = 0; i < T; i++) s += r[i];
      return (s / T) * 252;
    });
    var cov = [];
    for (var i = 0; i < n; i++) {
      cov[i] = [];
      for (var j = 0; j < n; j++) {
        var s = 0;
        for (var d = 0; d < T; d++) s += (perAsset[i][d] - mu[i] / 252) * (perAsset[j][d] - mu[j] / 252);
        cov[i][j] = (s / (T - 1)) * 252;
      }
    }
    return { mu: mu, cov: cov };
  }

  function corrMatrix(perAsset, mu) {
    var n = perAsset.length;
    var T = perAsset[0].length;
    var sd = perAsset.map(function (r, i) {
      var m = mu[i] / 252, s = 0;
      for (var d = 0; d < T; d++) s += (r[d] - m) * (r[d] - m);
      return Math.sqrt(s / (T - 1));
    });
    var out = [];
    for (var i = 0; i < n; i++) {
      out[i] = [];
      for (var j = 0; j < n; j++) {
        var s = 0, mi = mu[i] / 252, mj = mu[j] / 252;
        for (var d = 0; d < T; d++) s += (perAsset[i][d] - mi) * (perAsset[j][d] - mj);
        out[i][j] = s / (T - 1) / (sd[i] * sd[j]);
      }
    }
    return out;
  }

  // Identical metric computation for BOTH portfolios (fair comparison).
  // w: weights (sum 1). mu/cov: annualized. byDay: daily asset returns.
  function portfolioMetrics(w, mu, cov, byDay) {
    var n = w.length;
    var ret = 0, i, j;
    for (i = 0; i < n; i++) ret += w[i] * mu[i];
    var v = 0;
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) v += w[i] * w[j] * cov[i][j];
    var vol = Math.sqrt(Math.max(v, 0));
    var sharpe = vol > 0 ? (ret - RF) / vol : 0;
    var val = 1, peak = 1, mdd = 0;
    for (var d = 0; d < byDay.length; d++) {
      var pr = 0;
      for (i = 0; i < n; i++) pr += w[i] * byDay[d][i];
      val *= 1 + pr;
      if (val > peak) peak = val;
      var dd = val / peak - 1;
      if (dd < mdd) mdd = dd;
    }
    return { ret: ret, vol: vol, sharpe: sharpe, maxDD: mdd };
  }

  /* ---------------- classical optimization ---------------- */

  function dirichlet(n) {
    var w = [], s = 0;
    for (var i = 0; i < n; i++) { w.push(-Math.log(Math.random())); s += w[i]; }
    return w.map(function (x) { return x / s; });
  }

  // Pairwise-transfer hill-climb on the simplex. objective: lower = better.
  function hillClimb(objective, w0, maxIter) {
    var n = w0.length;
    var w = w0.slice();
    var best = objective(w);
    var step = 0.05;
    for (var it = 0; it < (maxIter || 2000); it++) {
      var improved = false;
      for (var i = 0; i < n; i++) {
        for (var j = 0; j < n; j++) {
          if (i === j || w[j] < step) continue;
          var w2 = w.slice();
          w2[i] += step; w2[j] -= step;
          var v = objective(w2);
          if (v < best - 1e-12) { w = w2; best = v; improved = true; }
        }
      }
      if (!improved) {
        step *= 0.5;
        if (step < 1e-6) break;
      }
    }
    return { w: w, value: best };
  }

  function sharpeOf(w, mu, cov) {
    var ret = 0, v = 0, i, j;
    for (i = 0; i < w.length; i++) ret += w[i] * mu[i];
    for (i = 0; i < w.length; i++) for (j = 0; j < w.length; j++) v += w[i] * w[j] * cov[i][j];
    var vol = Math.sqrt(Math.max(v, 0));
    return vol > 0 ? (ret - RF) / vol : -Infinity;
  }

  function volOf(w, cov) {
    var v = 0, i, j;
    for (i = 0; i < w.length; i++) for (j = 0; j < w.length; j++) v += w[i] * w[j] * cov[i][j];
    return Math.sqrt(Math.max(v, 0));
  }

  // Random search + hill-climb. Returns maxSharpe, minVar, maxReturn and
  // a refined efficient-frontier point set [{vol, ret}].
  function classical(mu, cov, samples) {
    samples = samples || 60000;
    var n = mu.length;
    var cloud = [];
    var bestSharpe = { w: null, s: -Infinity };
    var bestVar = { w: null, v: Infinity };
    for (var s = 0; s < samples; s++) {
      var w = dirichlet(n);
      var sh = sharpeOf(w, mu, cov);
      var v = volOf(w, cov);
      var ret = 0;
      for (var i = 0; i < n; i++) ret += w[i] * mu[i];
      cloud.push({ vol: v, ret: ret });
      if (sh > bestSharpe.s) bestSharpe = { w: w, s: sh };
      if (v < bestVar.v) bestVar = { w: w, v: v };
    }
    var ms = hillClimb(function (w) { return -sharpeOf(w, mu, cov); }, bestSharpe.w);
    var mv = hillClimb(function (w) { var v = volOf(w, cov); return v * v; }, bestVar.w);
    var maxRet = { w: mu.map(function (m, i) { return i === mu.indexOf(Math.max.apply(null, mu)) ? 1 : 0; }) };
    // Refined frontier: min-variance for target returns between minVar
    // and maxReturn, via a penalty objective + hill-climb.
    var rMin = 0, rMax = 0;
    for (var i = 0; i < n; i++) rMin += mv.w[i] * mu[i];
    rMax = Math.max.apply(null, mu);
    var frontier = [];
    var steps = 14;
    for (var k = 0; k <= steps; k++) {
      var target = rMin + (rMax - rMin) * (k / steps);
      // Start from minVar weights; the penalty pulls return to target.
      var res = hillClimb(function (w) {
        var r = 0;
        for (var i = 0; i < n; i++) r += w[i] * mu[i];
        var v = volOf(w, cov);
        return v * v + 200 * (r - target) * (r - target);
      }, mv.w);
      var fr = 0;
      for (var i2 = 0; i2 < n; i2++) fr += res.w[i2] * mu[i2];
      frontier.push({ vol: volOf(res.w, cov), ret: fr });
    }
    // Upper envelope, sorted by vol.
    frontier.sort(function (a, b) { return a.vol - b.vol; });
    var env = [];
    var maxR = -Infinity;
    frontier.forEach(function (p) {
      if (p.ret > maxR + 1e-9) { env.push(p); maxR = p.ret; }
    });
    return {
      maxSharpe: { w: ms.w },
      minVar: { w: mv.w },
      maxReturn: { w: maxRet.w },
      frontier: env,
      cloud: cloud,
    };
  }

  /* ---------------- QAOA (5-qubit statevector simulator) ---------------- */

  // QUBO coefficients for subset selection. Maximize:
  //   f(x) = (1/k) sum mu_i x_i - lam (1/k^2) sum_ij cov_ij x_i x_j
  //          - P (sum x_i - k)^2
  // Coefficients are scaled so max |c| = 1 (keeps QAOA angles sane).
  function quboCoefficients(mu, cov, lam, k) {
    var n = mu.length;
    var c = [], cPair = [], i, j;
    for (i = 0; i < n; i++) {
      c.push(mu[i] / k - lam * cov[i][i] / (k * k) - P_COUNT * (1 - 2 * k));
    }
    for (i = 0; i < n; i++) {
      cPair[i] = [];
      for (j = 0; j < n; j++) cPair[i][j] = j > i ? -2 * lam * cov[i][j] / (k * k) - 2 * P_COUNT : 0;
    }
    var m = 0;
    c.forEach(function (v) { m = Math.max(m, Math.abs(v)); });
    for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) m = Math.max(m, Math.abs(cPair[i][j]));
    var s = 1 / m;
    return {
      c: c.map(function (v) { return v * s; }),
      cPair: cPair.map(function (row) { return row.map(function (v) { return v * s; }); }),
      scale: s,
    };
  }

  // Cost to MINIMIZE for a bitstring (array of 0/1, index = asset).
  function quboCost(bits, c, cPair) {
    var f = 0, i, j;
    for (i = 0; i < bits.length; i++) if (bits[i]) f += c[i];
    for (i = 0; i < bits.length; i++) for (j = i + 1; j < bits.length; j++) {
      if (bits[i] && bits[j]) f += cPair[i][j];
    }
    return -f;
  }

  // All 32 basis-state costs for the QUBO (bit q of index = asset q).
  function costTable(c, cPair) {
    var n = c.length, N = 1 << n, out = new Float64Array(N);
    for (var s = 0; s < N; s++) {
      var bits = [];
      for (var q = 0; q < n; q++) bits.push((s >> q) & 1);
      out[s] = quboCost(bits, c, cPair);
    }
    return out;
  }

  // One QAOA run: state is a Float64Array of 64 (interleaved re, im).
  // angles: [g1, b1, g2, b2, ...] for p layers. Returns {probs, expCost}.
  function runQAOA(cost, angles) {
    var N = cost.length;
    var n = Math.round(Math.log2(N));
    var state = new Float64Array(2 * N);
    var amp = 1 / Math.sqrt(N);
    for (var i = 0; i < N; i++) { state[2 * i] = amp; state[2 * i + 1] = 0; }
    var p = angles.length / 2;
    for (var layer = 0; layer < p; layer++) {
      var g = angles[2 * layer], b = angles[2 * layer + 1];
      // Cost unitary: exp(-i g C(s)) on each amplitude.
      for (var s = 0; s < N; s++) {
        var th = g * cost[s];
        var co = Math.cos(th), si = Math.sin(th);
        var re = state[2 * s], im = state[2 * s + 1];
        state[2 * s] = re * co + im * si;
        state[2 * s + 1] = im * co - re * si;
      }
      // Mixer: exp(-i b sum X_q) = Rx(2b) on every qubit.
      var cb = Math.cos(b), sb = Math.sin(b);
      for (var q = 0; q < n; q++) {
        var mask = 1 << q;
        for (var s2 = 0; s2 < N; s2++) {
          if (s2 & mask) continue;
          var t = s2 | mask;
          var r0 = state[2 * s2], i0 = state[2 * s2 + 1];
          var r1 = state[2 * t], i1 = state[2 * t + 1];
          state[2 * s2] = cb * r0 + sb * i1;
          state[2 * s2 + 1] = cb * i0 - sb * r1;
          state[2 * t] = sb * i0 + cb * r1;
          state[2 * t + 1] = -sb * r0 + cb * i1;
        }
      }
    }
    var probs = new Float64Array(N), expCost = 0, best = 0;
    for (var s3 = 0; s3 < N; s3++) {
      var pr = state[2 * s3] * state[2 * s3] + state[2 * s3 + 1] * state[2 * s3 + 1];
      probs[s3] = pr;
      expCost += pr * cost[s3];
      if (pr > probs[best]) best = s3;
    }
    return { probs: probs, expCost: expCost, bestState: best };
  }

  // Nelder-Mead (minimize f over an array). Standard implementation.
  function nelderMead(f, x0, step, maxIter) {
    var n = x0.length;
    step = step || 0.5;
    maxIter = maxIter || 400;
    var simplex = [x0.slice()];
    for (var i = 0; i < n; i++) {
      var x = x0.slice(); x[i] += step; simplex.push(x);
    }
    var vals = simplex.map(f);
    function sortSimplex() {
      var idx = simplex.map(function (_, i) { return i; })
        .sort(function (a, b) { return vals[a] - vals[b]; });
      simplex = idx.map(function (i) { return simplex[i]; });
      vals = idx.map(function (i) { return vals[i]; });
    }
    for (var iter = 0; iter < maxIter; iter++) {
      sortSimplex();
      // centroid of all but the worst
      var cen = new Array(n).fill(0);
      for (var i = 0; i < n; i++) for (var j = 0; j < n; j++) cen[j] += simplex[i][j] / n;
      var xr = cen.map(function (c, j) { return c + (c - simplex[n][j]); });
      var fr = f(xr);
      if (fr < vals[0]) {
        var xe = cen.map(function (c, j) { return c + 2 * (c - simplex[n][j]); });
        var fe = f(xe);
        if (fe < fr) { simplex[n] = xe; vals[n] = fe; } else { simplex[n] = xr; vals[n] = fr; }
      } else if (fr < vals[n - 1]) {
        simplex[n] = xr; vals[n] = fr;
      } else {
        var xc = cen.map(function (c, j) { return c + 0.5 * (simplex[n][j] - c); });
        var fc = f(xc);
        if (fc < vals[n]) { simplex[n] = xc; vals[n] = fc; }
        else {
          for (var i2 = 1; i2 <= n; i2++) {
            simplex[i2] = simplex[i2].map(function (v, j) { return simplex[0][j] + 0.5 * (v - simplex[0][j]); });
            vals[i2] = f(simplex[i2]);
          }
        }
      }
      // convergence: simplex small
      var spread = 0;
      for (var i3 = 1; i3 <= n; i3++) {
        for (var j3 = 0; j3 < n; j3++) spread = Math.max(spread, Math.abs(simplex[i3][j3] - simplex[0][j3]));
      }
      if (spread < 1e-6) break;
    }
    sortSimplex();
    return { x: simplex[0], f: vals[0] };
  }

  // Full QAOA: optimize p=1 by grid + Nelder-Mead (several starts),
  // then p=2 and p=3 warm-started from the previous best; keep the
  // angles with the lowest expected cost.
  //
  // Readout: QAOA outputs a DISTRIBUTION over subsets, spread across
  // several near-optimal ones (the energy gaps here are small, so no
  // single bitstring dominates — P(optimum) is only ~10%). That is
  // real QAOA behaviour, not a bug. As on real hardware, we take the
  // best-scoring subset among the most probable states — i.e. the best
  // of the samples the circuit would return — and report its
  // probability honestly. The single most-probable bitstring is also
  // returned for transparency.
  function qaoaSelect(mu, cov, lam, k) {
    var qb = quboCoefficients(mu, cov, lam, k);
    var cost = costTable(qb.c, qb.cPair);
    function expCostFor(angles) { return runQAOA(cost, angles).expCost; }
    function randStart(p) {
      var a = [];
      for (var i = 0; i < 2 * p; i++) a.push(Math.random() * 2 * Math.PI);
      return a;
    }
    // p=1: fine grid, then Nelder-Mead from the top 3 grid points plus
    // two random starts.
    var grid = [];
    for (var gi = 0; gi < 32; gi++) {
      for (var bi = 0; bi < 16; bi++) {
        var g = gi * Math.PI / 16, b = bi * Math.PI / 16;
        grid.push({ a: [g, b], f: expCostFor([g, b]) });
      }
    }
    grid.sort(function (x, y) { return x.f - y.f; });
    var best = { x: grid[0].a, f: grid[0].f };
    var starts1 = [grid[0].a, grid[1].a, grid[2].a, randStart(1), randStart(1)];
    starts1.forEach(function (s) {
      var r = nelderMead(expCostFor, s, 0.3, 300);
      if (r.f < best.f) best = r;
    });
    // p=2: warm start from p=1 (duplicated) + two random starts.
    var starts2 = [
      [best.x[0], best.x[1], best.x[0], best.x[1]],
      [best.x[0], best.x[1], 0.1, 0.1],
      randStart(2), randStart(2),
    ];
    starts2.forEach(function (s) {
      var r = nelderMead(expCostFor, s, 0.3, 400);
      if (r.f < best.f) best = r;
    });
    // p=3: warm start from the p=2 best.
    var s3 = best.x.length === 4
      ? [best.x[0], best.x[1], best.x[2], best.x[3], best.x[2], best.x[3]]
      : best.x;
    var r3 = nelderMead(expCostFor, s3, 0.3, 400);
    if (r3.f < best.f) best = r3;
    var angles = best.x;
    var p = angles.length / 2;
    var run = runQAOA(cost, angles);
    var n = mu.length;
    // Top states by probability; pick the lowest-cost one among them.
    var order = Array.from({ length: cost.length }, function (_, i) { return i; })
      .sort(function (a, b) { return run.probs[b] - run.probs[a]; });
    var top = order.slice(0, 8);
    var chosen = top[0];
    top.forEach(function (s) { if (cost[s] < cost[chosen]) chosen = s; });
    var mode = order[0];
    function bitsOf(s) {
      var bs = [];
      for (var q = 0; q < n; q++) bs.push((s >> q) & 1);
      return bs;
    }
    var bits = bitsOf(chosen);
    if (bits.every(function (b) { return b === 0; })) {
      var bi2 = mu.indexOf(Math.max.apply(null, mu));
      bits[bi2] = 1;
    }
    var topStates = order.slice(0, 5).map(function (s) {
      return { bits: bitsOf(s), prob: run.probs[s], cost: cost[s] };
    });
    return {
      bits: bits, prob: run.probs[chosen],
      modeBits: bitsOf(mode), modeProb: run.probs[mode],
      expCost: run.expCost, layers: p, angles: angles,
      topStates: topStates, quboScale: qb.scale,
    };
  }

  // Equal-weight allocation over a selected subset.
  function equalWeight(bits) {
    var k = bits.reduce(function (a, b) { return a + b; }, 0);
    return bits.map(function (b) { return b ? 1 / k : 0; });
  }

  return {
    RF: RF, P_COUNT: P_COUNT, RISK: RISK,
    computeReturns: computeReturns, meanCov: meanCov, corrMatrix: corrMatrix,
    portfolioMetrics: portfolioMetrics,
    classical: classical, hillClimb: hillClimb, sharpeOf: sharpeOf,
    quboCoefficients: quboCoefficients, quboCost: quboCost,
    costTable: costTable, runQAOA: runQAOA, nelderMead: nelderMead,
    qaoaSelect: qaoaSelect, equalWeight: equalWeight,
  };
});
