"""Independent ground truth for the QFA site (spot-check for the JS).

Computes from data.json, using scipy (a different optimizer than the
browser's random-search + hill-climb):
  - mean vector mu (annualized) and covariance Sigma (annualized)
  - max-Sharpe, min-variance, max-return portfolios
  - brute-force best QUBO subset for each risk level (32 subsets)
    with equal-weight allocation, and its metrics
  - max drawdown for any weight vector
Risk-free rate Rf = 4.0% (assumption, stated on the site).
QUBO: f(x) = (1/k) sum mu_i x_i - lam * (1/k^2) sum_ij Sigma_ij x_i x_j
             - P * (sum x_i - k)^2,  P = 0.2, k = k_target.
"""
import itertools
import json

import numpy as np
from scipy.optimize import minimize

RF = 0.04
P = 0.2
RISK = {
    "low": {"lam": 2.0, "k": 4},
    "medium": {"lam": 1.0, "k": 3},
    "high": {"lam": 0.5, "k": 2},
}

with open("data.json") as f:
    D = json.load(f)
tickers = D["tickers"]
prices = np.array([D["prices"][t] for t in tickers], dtype=float)  # (5, T)
rets = prices[:, 1:] / prices[:, :-1] - 1.0  # (5, T-1) simple daily returns
mu = rets.mean(axis=1) * 252
cov = np.cov(rets) * 252
print("mu (ann):", {t: round(float(mu[i]), 4) for i, t in enumerate(tickers)})
print("vol (ann):", {t: round(float(np.sqrt(cov[i, i])), 4) for i, t in enumerate(tickers)})


def metrics(w):
    w = np.asarray(w, dtype=float)
    r = float(w @ mu)
    v = float(np.sqrt(w @ cov @ w))
    s = (r - RF) / v if v > 0 else 0.0
    # Max drawdown of the historical portfolio value.
    pr = w @ rets  # daily portfolio returns
    val = np.cumprod(1.0 + pr)
    val = np.insert(val, 0, 1.0)
    peak = np.maximum.accumulate(val)
    dd = float((val / peak - 1.0).min())
    return {"return": r, "vol": v, "sharpe": s, "max_drawdown": dd}


def fmt(m):
    return (f"ret {m['return']*100:6.2f}%  vol {m['vol']*100:6.2f}%  "
            f"Sharpe {m['sharpe']:5.2f}  maxDD {m['max_drawdown']*100:6.2f}%")


def wfmt(w):
    return {t: round(float(w[i]), 4) for i, t in enumerate(tickers)}


# --- Classical portfolios (scipy SLSQP, several starts) ---
cons = [{"type": "eq", "fun": lambda w: w.sum() - 1.0}]
bnds = [(0.0, 1.0)] * 5
rng = np.random.default_rng(7)
starts = [np.ones(5) / 5] + [rng.dirichlet(np.ones(5)) for _ in range(8)]

best_sharpe = None
for s in starts:
    res = minimize(lambda w: -(w @ mu - RF) / np.sqrt(w @ cov @ w),
                   s, method="SLSQP", bounds=bnds, constraints=cons,
                   options={"maxiter": 500, "ftol": 1e-12})
    if res.success and (best_sharpe is None or -res.fun > best_sharpe[0]):
        best_sharpe = (-res.fun, res.x)
print("\nMAX-SHARPE:", fmt(metrics(best_sharpe[1])), wfmt(best_sharpe[1]))

# Min-variance, analytic (unconstrained-to-simplex is exact here if all w>=0).
inv = np.linalg.inv(cov)
w_mv = inv @ np.ones(5)
w_mv = w_mv / w_mv.sum()
print("MIN-VAR (analytic):", fmt(metrics(w_mv)), wfmt(w_mv))
if (w_mv < -1e-9).any():
    print("  NOTE: analytic min-var has negative weights; use SLSQP instead")

w_mr = np.zeros(5)
w_mr[int(np.argmax(mu))] = 1.0
print("MAX-RETURN:", fmt(metrics(w_mr)), wfmt(w_mr))

# --- QAOA ground truth: brute-force all 32 subsets ---
for level, cfg in RISK.items():
    lam, k = cfg["lam"], cfg["k"]
    best = None
    for bits in itertools.product([0, 1], repeat=5):
        x = np.array(bits, dtype=float)
        n = int(x.sum())
        f = (x @ mu) / k - lam * (x @ cov @ x) / (k * k) - P * (n - k) ** 2
        if best is None or f > best[0]:
            best = (f, bits)
    bits = best[1]
    sel = [tickers[i] for i, b in enumerate(bits) if b]
    w = np.array([1.0 / len(sel) if b else 0.0 for b in bits])
    print(f"\nQUBO {level} (lam={lam}, k={k}): best subset {sel}  f={best[0]:.4f}")
    print("  equal-weight metrics:", fmt(metrics(w)), wfmt(w))
    # Also show the best subset's f without the count penalty, for reference.
    x = np.array(bits, dtype=float)
    f_nopen = (x @ mu) / k - lam * (x @ cov @ x) / (k * k)
    print(f"  f without count penalty: {f_nopen:.4f}")

print("\nRF =", RF, " P =", P)
