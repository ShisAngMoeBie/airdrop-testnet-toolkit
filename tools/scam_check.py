#!/usr/bin/env python3
"""Phishing / drainer heuristics for any URL the agent is about to touch.

USAGE:
  CLI:    python3 scam_check.py <url> [--deep] [--text "<page text>"]
          Exit code: 0 = ok, 1 = warn, 2 = bad.  --deep adds an RDAP
          domain-age lookup (the ONLY network call this tool makes).
  Import: from scam_check import check_url, check_page_text, describe
          check_url(url, deep=False) -> {"verdict": ok|warn|bad, ...}

Static checks run offline and always. RDAP (domain age) is optional and cached.

verdict: ok | warn | bad
  bad   -> never auto-connect/sign, always gate
  warn  -> connect only with a gate
  ok    -> auto-connect allowed (still subject to the domain allowlist)

---
Cherry-picked 2026-12-05 from airdrop-agent (aa/scam_check.py) by setyamickala
(@airdropfind), audited in ~/workspace/airdrop-agent-audit/AUDIT.md.
Original repo: https://github.com/setyamickala/airdrop-agent

MIT License — Copyright (c) 2026 airdrop-agent contributors
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Local port changes (heuristics/verdict logic unchanged):
  - Removed airdrop-agent internal imports (config, db, log, mask) so the
    file is standalone; logging dropped, mask() reimplemented locally.
  - `requests` replaced with stdlib urllib (RDAP lookup only).
  - DB-backed RDAP cache replaced with an in-memory dict cache.
  - new_domain_auto_allowed() no longer consults a policy config; it is
    now purely "verdict == ok".
  - Added a small CLI (__main__) for smoke tests / pre-flight checks.
"""
from __future__ import annotations

import json
import re
import time
import urllib.request
from urllib.parse import urlparse

BRANDS = ["uniswap", "galxe", "zealy", "layer3", "questn", "intract", "guild", "opensea",
          "metamask", "rabby", "phantom", "discord", "telegram", "coinbase", "binance",
          "arbitrum", "optimism", "solana", "base", "linea", "scroll", "zksync"]
SUSPICIOUS_TLD = {"xyz", "top", "click", "site", "online", "live", "app", "fun", "icu", "buzz", "gq", "tk"}
DRAIN_WORDS = ["seed phrase", "recovery phrase", "validate wallet", "sync wallet", "claim reward",
               "airdrop claim", "connect to claim", "migrate wallet", "upgrade wallet"]
BAD_DOMAINS = set()

_RDAP_CACHE: dict[str, int] = {}


def _lev(a: str, b: str) -> int:
    if abs(len(a) - len(b)) > 2:
        return 9
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[-1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def _registrable(host: str) -> str:
    parts = host.split(".")
    return ".".join(parts[-2:]) if len(parts) >= 2 else host


def _mask(s: str, keep: int = 8) -> str:
    """Truncate long strings for display (local stand-in for upstream mask())."""
    s = str(s)
    return s if len(s) <= keep + 3 else s[:keep] + "..."


def check_url(url: str, deep: bool = False) -> dict:
    reasons: list[str] = []
    try:
        u = urlparse(url if "://" in url else "https://" + url)
    except ValueError:
        return {"verdict": "bad", "reasons": ["unparseable URL"], "host": ""}
    host = (u.hostname or "").lower()
    tld = host.rsplit(".", 1)[-1] if "." in host else ""
    verdict = "ok"
    if not host:
        return {"verdict": "bad", "reasons": ["no host"], "host": ""}
    if u.scheme != "https":
        reasons.append("not https")
        verdict = "warn"
    if re.fullmatch(r"[\d.]+", host):
        reasons.append("IP address, not a domain")
        verdict = "warn"
    if host.startswith("xn--") or ".xn--" in host:
        reasons.append("punycode domain (IDN homograph risk)")
        verdict = "bad"
    if tld in SUSPICIOUS_TLD:
        reasons.append(f"TLD .{tld} is over-used by drainers")
        verdict = "warn" if verdict == "ok" else verdict
    if host.count("-") >= 3:
        reasons.append("many hyphens")
        verdict = "warn" if verdict == "ok" else verdict
    if host in BAD_DOMAINS:
        reasons.append("known bad domain")
        verdict = "bad"

    reg = _registrable(host)
    name = reg.split(".")[0]
    for b in BRANDS:
        if name == b:
            break
        if b in name and name != b:
            # the brand's own domain is name == b; anything embedding it is a different
            # registrable domain (app-uniswap.org) and deserves a gate
            reasons.append(f"brand '{b}' embedded in '{name}'")
            verdict = "warn" if verdict == "ok" else verdict
        elif _lev(name, b) == 1 and name != b:
            reasons.append(f"lookalike of '{b}'")
            verdict = "bad"
            break
    if "login" in host or "verify" in host or "wallet" in name:
        reasons.append("login/verify keyword")

    if deep:
        age = domain_age(reg)
        if age is not None:
            if age < 30:
                reasons.append(f"domain only {age}d old")
                verdict = "bad"
            elif age < 120:
                reasons.append(f"domain {age}d old")
                verdict = "warn" if verdict == "ok" else verdict
    return {"verdict": verdict, "reasons": reasons, "host": host}


def domain_age(domain: str) -> int | None:
    """RDAP registration age in days (cached in-memory). None if unknown."""
    if domain in _RDAP_CACHE:
        return _RDAP_CACHE[domain]
    try:
        req = urllib.request.Request(
            f"https://rdap.org/domain/{domain}",
            headers={"User-Agent": "scam_check/1.0", "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=8) as r:
            if r.status != 200:
                return None
            payload = json.loads(r.read())
        for ev in payload.get("events", []):
            if ev.get("eventAction") == "registration":
                t = time.mktime(time.strptime(ev["eventDate"][:10], "%Y-%m-%d"))
                days = int((time.time() - t) / 86400)
                _RDAP_CACHE[domain] = days
                return days
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return None


def check_page_text(text: str) -> dict:
    low = (text or "").lower()
    hits = [w for w in DRAIN_WORDS if w in low]
    if "requesting" in low and "signature" in low and "seed" in low:
        hits.append("asks for seed phrase")
    if "approve all" in low or "set approval for all" in low:
        hits.append("asks for unlimited approval")
    verdict = "bad" if "seed phrase" in hits else ("warn" if len(hits) >= 2 else "ok")
    return {"verdict": verdict, "reasons": hits, "hits": hits}


def is_ok(verdict: str) -> bool:
    return verdict == "ok"


def new_domain_auto_allowed(host: str) -> bool:
    # Port note: upstream also consulted policy config (auto_allowlist_domains);
    # standalone version is purely verdict-based.
    return check_url("https://" + host)["verdict"] == "ok"


def describe(url: str) -> str:
    v = check_url(url, deep=True)
    return f"{v['verdict']}: {', '.join(v['reasons']) or 'no findings'} ({_mask(url, 8)})"


if __name__ == "__main__":
    import sys

    argv = sys.argv[1:]
    text = None
    if "--text" in argv:
        i = argv.index("--text")
        text = argv[i + 1] if i + 1 < len(argv) else ""
        argv = argv[:i] + argv[i + 2:]
    args = [a for a in argv if not a.startswith("--")]
    deep = "--deep" in argv
    if not args and text is None:
        print(__doc__.split("USAGE:")[1].split("---")[0].strip())
        sys.exit(64)
    worst = 0
    for url in args:
        v = check_url(url, deep=deep)
        print(f"{v['verdict']}: {url} -> {', '.join(v['reasons']) or 'no findings'}")
        worst = max(worst, {"ok": 0, "warn": 1, "bad": 2}[v["verdict"]])
    if text is not None:
        v = check_page_text(text)
        print(f"{v['verdict']}: page text -> {', '.join(v['reasons']) or 'no findings'}")
        worst = max(worst, {"ok": 0, "warn": 1, "bad": 2}[v["verdict"]])
    sys.exit(worst)
