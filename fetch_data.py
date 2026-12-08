"""Fetch ~2 years of daily adjusted closes for the QFA first slice.

Tickers: AAPL (Apple), MSFT (Microsoft), NVDA (Nvidia),
SPY (S&P 500 ETF), IEF (iShares 7-10 Year Treasury Bond ETF,
used here as the Treasury-bond proxy).
Source: Yahoo Finance chart API (query1.finance.yahoo.com),
the same feed yfinance wraps. Output: data.json

yfinance itself was unusable from this VM (its curl layer times out
at 10s behind the egress proxy), so this script calls the chart API
directly with a 60s timeout and a browser User-Agent.
"""
import json
import urllib.request
from datetime import date, datetime, timezone

import numpy as np

TICKERS = ["AAPL", "MSFT", "NVDA", "SPY", "IEF"]
LABELS = {
    "AAPL": "Apple",
    "MSFT": "Microsoft",
    "NVDA": "Nvidia",
    "SPY": "S&P 500 ETF",
    "IEF": "Treasury bonds via IEF ETF",
}
UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0 Safari/537.36")


def fetch(ticker):
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}"
           f"?range=2y&interval=1d&events=div,split")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as resp:
        payload = json.load(resp)
    result = payload["chart"]["result"][0]
    ts = result["timestamp"]
    adj = result["indicators"]["adjclose"][0]["adjclose"]
    out = {}
    for t, p in zip(ts, adj):
        if p is None:
            continue
        d = datetime.fromtimestamp(t, tz=timezone.utc).strftime("%Y-%m-%d")
        out[d] = float(p)
    return out


series = {}
for t in TICKERS:
    series[t] = fetch(t)
    print(f"{t}: {len(series[t])} days")

# Align on common trading days (inner join).
common = None
for t in TICKERS:
    s = set(series[t])
    common = s if common is None else common & s
dates = sorted(common)
prices = {t: [round(series[t][d], 4) for d in dates] for t in TICKERS}
print(f"common trading days: {len(dates)}  range: {dates[0]} .. {dates[-1]}")

# --- Stats (simple daily returns, 252 trading days/year) ---
rets = {}
for t in TICKERS:
    p = np.array(prices[t], dtype=float)
    rets[t] = p[1:] / p[:-1] - 1.0

stats = {}
for t in TICKERS:
    r = rets[t]
    ann_ret = float(r.mean() * 252)
    ann_vol = float(r.std(ddof=1) * np.sqrt(252))
    p = np.array(prices[t], dtype=float)
    peak = np.maximum.accumulate(p)
    dd = p / peak - 1.0
    stats[t] = {
        "ann_return": round(ann_ret, 6),
        "ann_vol": round(ann_vol, 6),
        "max_drawdown": round(float(dd.min()), 6),
        "total_return": round(float(p[-1] / p[0] - 1.0), 6),
    }

R = np.column_stack([rets[t] for t in TICKERS])
corr = np.corrcoef(R, rowvar=False)
correlation = [[round(float(corr[i, j]), 4) for j in range(len(TICKERS))]
               for i in range(len(TICKERS))]

out = {
    "source": "Yahoo Finance (query1.finance.yahoo.com chart API)",
    "fetched_at": date.today().isoformat(),
    "start_date": dates[0],
    "end_date": dates[-1],
    "trading_days": len(dates),
    "tickers": TICKERS,
    "labels": LABELS,
    "treasury_proxy": "IEF",
    "treasury_proxy_note": "Treasury bonds are represented by the IEF ETF (iShares 7-10 Year Treasury Bond ETF).",
    "dates": dates,
    "prices": prices,
    "stats": stats,
    "correlation": correlation,
}
with open("data.json", "w") as f:
    json.dump(out, f)
print(json.dumps(stats, indent=2))
print("correlation:")
for row in correlation:
    print(row)
