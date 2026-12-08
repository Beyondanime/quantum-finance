"""Cross-check the JS QAOA statevector simulator against an independent
numpy matrix implementation (exact 32x32 unitaries via scipy expm).

Uses the same QUBO (medium risk: lam=1.0, k=3, P=0.2) and compares
expected cost + top probabilities for several angle sets.
"""
import json
import numpy as np
from scipy.linalg import expm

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
print("scale 1/max|c| =", 1 / m)


def qubo_cost(bits):
    f = sum(c[i] for i in range(n) if bits[i])
    f += sum(cPair[i, j] for i in range(n) for j in range(i + 1, n) if bits[i] and bits[j])
    return -f


N = 32
cost = np.array([qubo_cost([(s >> q) & 1 for q in range(n)]) for s in range(N)])
Hc = np.diag(cost)
# Mixer: sum of X on each qubit (qubit q = bit q of the index).
X = np.array([[0, 1], [1, 0]], dtype=complex)
I = np.eye(2, dtype=complex)
Hb = np.zeros((N, N), dtype=complex)
for q in range(n):
    ops = [I] * n
    ops[q] = X
    # kron order: qubit 0 is the LEAST significant bit -> reverse kron
    term = ops[n - 1]
    for qq in range(n - 2, -1, -1):
        term = np.kron(term, ops[qq])
    Hb += term


def run(angles):
    psi = np.ones(N, dtype=complex) / np.sqrt(N)
    p = len(angles) // 2
    for layer in range(p):
        g, b = angles[2 * layer], angles[2 * layer + 1]
        psi = expm(-1j * g * Hc) @ psi
        psi = expm(-1j * b * Hb) @ psi
    probs = np.abs(psi) ** 2
    return float(probs @ cost), probs


for angles in ([0.5, 0.5], [1.0, 0.7], [0.5, 0.5, 1.2, 0.3], [2.0, 1.0, 0.5, 0.5]):
    ec, probs = run(angles)
    top = np.argsort(probs)[::-1][:3]
    print(f"angles {angles}: expCost {ec:.6f}  top states " +
          ", ".join(f"{s}({probs[s]:.3f})" for s in top))
# Also print the true optimum cost for reference.
print("min cost (optimum subset):", cost.min(), " at state", int(np.argmin(cost)),
      "bits", [(int(np.argmin(cost)) >> q) & 1 for q in range(n)])
print("cost range:", cost.min(), "..", cost.max())
