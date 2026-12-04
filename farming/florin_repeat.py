#!/usr/bin/env python3
"""Florin repeat runner (Robinhood Chain Testnet 46630) for Superboard campaign credit.

Wraps florin_tasks.py (borrow FUSD vs SPY + 3x Stability Pool deposits + 1 Multiply)
into one repeatable run. Campaign ends 2026-12-13; tasks repeat x3 for credit.

Market-hours guard (checked first, exits 0 without sending when closed):
  - on-chain priceFeed.isStockPaused() (protocol pause Fri 20:00 - Sun 20:00 NY), OR
  - outside US market hours Mon-Fri 09:30-16:00 America/New_York.
Prints "market closed" and exits 0 in that case.

Usage:
  .venv/bin/python florin_repeat.py          # execute one repeat run (cron mode)
  .venv/bin/python florin_repeat.py --dry    # guard + balances + simulations only

Logs a summary to activity_log.json ("florin"); per-tx detail stays in
florin_run_log.json (written by florin_tasks.py). Keys never printed.
"""
import argparse, json, os, subprocess, sys, time
from datetime import datetime, time as dtime
from zoneinfo import ZoneInfo

DIR = os.path.expanduser("~/workspace/flop-airdrop")
os.chdir(DIR)
sys.path.insert(0, DIR)
import florin_tasks as F
from farm_lib import MAIN

EXPLORER = F.EXPLORER
NY = ZoneInfo("America/New_York")

def market_open_ny(now=None):
    now = now or datetime.now(NY)
    if now.weekday() >= 5:  # Sat/Sun
        return False, f"weekend ({now.strftime('%a %H:%M')} NY)"
    t = now.time()
    if t < dtime(9, 30) or t >= dtime(16, 0):
        return False, f"outside market hours ({now.strftime('%a %H:%M')} NY)"
    return True, f"open ({now.strftime('%a %H:%M')} NY)"

def log_task(entry):
    try:
        log = json.load(open("activity_log.json"))
    except Exception:
        log = {}
    sec = log.setdefault("florin", {"tasks": []})
    if isinstance(sec, dict):
        sec.setdefault("tasks", []).append(entry)
    json.dump(log, open("activity_log.json", "w"), indent=2)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry", action="store_true", help="guard + balances + simulations only (no sends)")
    args = ap.parse_args()
    ts = int(time.time())

    paused = bool(F.u256(F.eth_call(F.PRICE_FEED, F.selector("isStockPaused()"))))
    ny_open, ny_note = market_open_ny()
    eth_bal = int(F.rpc("eth_getBalance", [MAIN, "latest"]), 16)
    spy_bal = F.balance_of(F.SPY, MAIN)
    fusd_bal = F.balance_of(F.FUSD, MAIN)
    print(f"florin_repeat: paused_onchain={paused} ny={ny_note} | ETH={eth_bal/1e18} SPY={spy_bal/1e18} FUSD={fusd_bal/1e18}")

    if paused or not ny_open:
        print("market closed")
        log_task({"task": "florin_repeat_run", "ok": True, "ts": ts, "market_closed": True,
                  "paused_onchain": paused, "ny_note": ny_note, "dry": args.dry})
        return 0

    if eth_bal == 0:
        print("florin_repeat: ETH balance 0 — no gas, aborting")
        log_task({"task": "florin_repeat_run", "ok": False, "ts": ts, "note": "ETH balance 0"})
        return 1

    before = 0
    try:
        before = len(json.load(open(F.LOG_PATH)))
    except Exception:
        pass

    cmd = [sys.executable, "florin_tasks.py"] + ([] if args.dry else ["--execute", "--multiply"])
    print("running:", " ".join(cmd))
    out = subprocess.run(cmd, capture_output=True, text=True, timeout=1800, cwd=DIR)
    print(out.stdout[-3000:])
    if out.returncode != 0:
        print("florin_tasks stderr:", out.stderr[-1000:])

    new_entries = []
    try:
        new_entries = json.load(open(F.LOG_PATH))[before:]
    except Exception:
        pass
    txs = [e.get("tx") for e in new_entries if e.get("tx")]
    ok = out.returncode == 0 and (args.dry or all(e.get("ok") for e in new_entries if "ok" in e))
    log_task({"task": "florin_repeat_run", "ok": bool(ok), "ts": ts, "dry": args.dry,
              "txs": txs, "entries": new_entries})
    print(f"florin_repeat: {'dry-run simulations OK' if args.dry else f'{len(txs)} txs sent'}; ok={ok}")
    for h in txs:
        print(f"  {EXPLORER}/tx/{h}")
    return 0 if ok else 1

if __name__ == "__main__":
    sys.exit(main())
