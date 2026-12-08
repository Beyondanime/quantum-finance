# Quantum Finance Analytics (QFA) — first slice

A static research site that compares **classical** (Markowitz mean-variance)
vs **quantum** (QAOA) portfolio optimization on the same real market data —
side by side, with an honest "who won" readout.

**Live site:** https://beyondanime.github.io/quantum-finance/

This is a research and learning tool, not an investment product and not a
trading edge. At five assets, classical optimization wins or ties; the QAOA
run here is a software simulator, not real quantum hardware.

## The example portfolio

$10,000 across five assets (fixed for this first slice):

| Ticker | Asset | Ann. return | Ann. vol |
|---|---|---|---|
| AAPL | Apple | 22.18% | 29.09% |
| MSFT | Microsoft | 6.56% | 29.81% |
| NVDA | Nvidia | 10.17% | 51.54% |
| SPY | S&P 500 ETF | 11.59% | 17.61% |
| IEF | Treasury bonds via IEF ETF | 1.76% | 5.55% |

Treasury bonds are represented by the IEF ETF (iShares 7–10 Year Treasury
Bond ETF). The risk-free rate used for Sharpe ratios is 4.0%, an assumption
stated on the site.

## Data

Real daily adjusted closes from **Yahoo Finance**, 500 trading days,
**2024-12-09 → 2026-12-07**, stored in `data.json` (prices, per-asset stats,
correlation matrix). No fabricated numbers — every figure on the site is
computed in the browser from `data.json`.

Refresh the data with:

```bash
python3 fetch_data.py   # writes a fresh data.json (Yahoo chart API)
```

(`yfinance` itself is unusable from this VM — its curl layer times out
behind the egress proxy — so `fetch_data.py` calls the Yahoo chart API
directly. Same feed, same adjusted closes.)

## How it works

**Classical — Markowitz mean-variance** (`app.js: classical`). Random
Dirichlet search (60,000 portfolios) + pairwise-transfer hill-climb for the
max-Sharpe, min-variance, and max-return portfolios, plus a refined
efficient frontier. Risk tolerance picks the portfolio: Low → min-variance,
Medium → max-Sharpe, High → max-return.

**Quantum — QAOA** (`app.js: qaoaSelect`). 5 qubits, one per asset. The
problem is a QUBO — maximize expected return, minus a risk penalty
(variance), minus a penalty for picking the wrong number of assets — solved
with a statevector simulator at p = 3 layers, angles optimized by grid
search + Nelder-Mead. QAOA outputs a *distribution* over subsets (the
winning subset typically holds only ~10–20% probability, because the energy
gaps are small); as on real hardware, we take the best-scoring subset among
the most probable samples. The selected subset is then **equal-weighted** —
QAOA picks *which* assets, not how much of each.

**Comparison.** Both portfolios are scored with the identical metric
function (expected return, volatility, Sharpe, max drawdown from the
historical daily returns), so the comparison is apples-to-apples.

## The honest result (default: Medium risk)

| | Classical (max-Sharpe) | QAOA (AAPL, SPY, IEF) |
|---|---|---|
| Expected return | 20.05% | 11.84% |
| Volatility | 25.52% | 14.19% |
| Sharpe | **0.63** | 0.55 |
| Max drawdown | −30.27% | −16.60% |

Classical wins on risk-adjusted return. QAOA's portfolio is less volatile
with a smaller drawdown, but it earns less for the risk it takes. Best
Sharpe available (classical max-Sharpe): 0.63. QAOA's best across all risk
levels: 0.61. Classical searches every weight combination; QAOA only picks
which assets to include. At five assets, classical wins or ties.

## Run locally

```bash
python3 -m http.server 8321   # then open http://localhost:8321/
```

(Serve over HTTP — `fetch('data.json')` does not work from `file://`.)

## Verify

```bash
node test.js       # JS math vs independent Python/scipy ground truth (verify.py)
node test-ui.js    # UI rendering + controls, via a DOM shim
python3 verify.py  # the Python ground truth itself
```

`test.js` checks the JS-computed stats against `data.json`, the classical
portfolios against scipy, and the QAOA subsets against a brute-force search
of all 32 subsets. The JS QAOA simulator was also cross-checked against an
independent numpy matrix implementation (`check_qaoa.py`) — identical
expected costs and probabilities to 6 decimal places.

## Files

- `index.html` — page structure + CSS (dark, data-dense)
- `app.js` — all math: stats, classical optimizer, QAOA simulator (also
  `require()`-able in Node for testing)
- `ui.js` — DOM rendering, controls, frontier chart, verdict
- `data.json` — real market data (Yahoo Finance)
- `fetch_data.py` — data pipeline (Yahoo chart API)
- `verify.py`, `test.js`, `test-ui.js`, `check_qaoa.py`, `check_qaoa_opt.py` —
  verification scripts

## Cost

$0. Static HTML/CSS/JS, no backend, no accounts, no paid APIs, no
subscriptions, no paywall. Hosted free on GitHub Pages.
