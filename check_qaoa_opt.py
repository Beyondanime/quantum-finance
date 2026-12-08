"""How well CAN QAOA do on this QUBO? Use scipy Nelder-Mead with many
restarts on the exact expected-cost function (medium risk) for p=1,2,3.
Reports the best expected cost and the probability of the true optimum
bitstring (state 25 = AAPL, SPY, IEF). This sets the target for the JS
optimizer: if scipy finds it, the JS optimizer should too.
"""
import json
import numpy as np
from scipy.linalg import expm
from scipy.optimize import minimize

D = json.load(open("data.json"))
T = D["tickers"]
P = np.array([D["prices"][t] for t in T], dtype=float)
R = P[:, 1:] / P[:, :-1] - 1.0
mu = R.mean(axis=1) * 252
cov = np.cov(R) * 252

LAM, K, PC = 1.0, 3, 0.2
n = 5
c = np.array([mu[i] / K - LAM * cov[i, i] / (K * K) - PC * (1 - 2 * K) for i in range(n)])
cPair = np.zeros((n, n))
for i in range(n):
    for j in range(i + 1, n):
        cPair[i, j] = -2 * LAM * cov[i, j] / (K * K) - 2 * PC
m = max(np.abs(c).max(), np.abs(cPair).max())
c, cPair = c / m, cPair / m


def qubo_cost(bits):
    f = sum(c[i] for i in range(n) if bits[i])
    f += sum(cPair[i, j] for i in range(n) for j in range(i + 1, n) if bits[i] and bits[j])
    return -f


N = 32
cost = np.array([qubo_cost([(s >> q) & 1 for q in range(n)]) for s in range(N)])
Hc = np.diag(cost)
X = np.array([[0, 1], [1, 0]], dtype=complex)
I = np.eye(2, dtype=complex)
Hb = np.zeros((N, N), dtype=complex)
for q in range(n):
    ops = [I] * n
    ops[q] = X
    term = ops[n - 1]
    for qq in range(n - 2, -1, -1):
        term = np.kron(term, ops[qq])
    Hb += term
Uc_cache, Ub_cache = {}, {}


def run(angles):
    psi = np.ones(N, dtype=complex) / np.sqrt(N)
    p = len(angles) // 2
    for layer in range(p):
        g, b = angles[2 * layer], angles[2 * layer + 1]
        if g not in Uc_cache:
            Uc_cache[g] = expm(-1j * g * Hc)
        if b not in Ub_cache:
            Ub_cache[b] = expm(-1j * b * Hb)
        psi = Uc_cache[g] @ psi
        psi = Ub_cache[b] @ psi
    probs = np.abs(psi) ** 2
    return float(probs @ cost), probs


OPT = int(np.argmin(cost))
print("optimum state", OPT, "cost", cost[OPT])
rng = np.random.default_rng(0)
for p in (1, 2, 3):
    best = (np.inf, None, None)
    starts = []
    # grid starts for p=1
    if p == 1:
        for g in np.linspace(0, 2 * np.pi, 16, endpoint=False):
            for b in np.linspace(0, np.pi, 8, endpoint=False):
                starts.append([g, b])
    # random starts
    for _ in range(12):
        starts.append(list(rng.uniform(0, 2 * np.pi, 2 * p)))
    for x0 in starts:
        res = minimize(lambda a: run(a)[0], x0, method="Nelder-Mead",
                       options={"maxiter": 600, "xatol": 1e-4, "fatol": 1e-6})
        if res.fun < best[0]:
            best = (res.fun, res.x, run(res.x)[1])
    ec, angles, probs = best
    top = np.argsort(probs)[::-1][:3]
    print(f"p={p}: best expCost {ec:.4f} (optimum {cost[OPT]:.4f})  "
          f"P(optimum)={probs[OPT]:.3f}  most-probable state {int(top[0])} "
          f"({probs[top[0]]:.3f})  angles {np.round(angles, 3)}")
