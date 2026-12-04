import json, sys, time, urllib.request
from multiprocessing import Process, Queue
from argon2.low_level import hash_secret_raw, Type

FAUCET = "https://faucet.testnet.sui.io"
RECIPIENT = "0xb59a9bbdc0249700254f4b48871a77886c797a711e3c96b91120cb69734307fc"

def fetch_challenge():
    url = f"{FAUCET}/v3/challenge?recipient={RECIPIENT}"
    with urllib.request.urlopen(url, timeout=30) as r:
        return json.loads(r.read())

def worker(ch, start, stride, q):
    threshold = int(ch["threshold"])
    prefix = "\n".join([
        ch["domain"], ch["chainId"], ch["checkpointSeq"], ch["checkpointDigest"],
        ch["randomBytes"], ch["faucetAddress"], ch["recipient"],
    ]) + "\n"
    nonce = start
    while True:
        preimage = (prefix + str(nonce)).encode()
        h = hash_secret_raw(secret=preimage, salt=b"sui-faucet-pow-1", time_cost=1,
                            memory_cost=8192, parallelism=1, hash_len=32, type=Type.D, version=19)
        v = int.from_bytes(h[:8], "big")
        if v < threshold:
            q.put((nonce, h.hex()))
            return
        nonce += stride

def attempt():
    ch = fetch_challenge()
    print(f"challenge: checkpoint={ch['checkpointSeq']} difficulty={ch['difficulty']} window={ch['windowSeconds']}s amount={ch['amountMist']} MIST", flush=True)
    q = Queue()
    procs = [Process(target=worker, args=(ch, i, 4, q)) for i in range(4)]
    t0 = time.time()
    for p in procs: p.start()
    try:
        nonce, hash_hex = q.get(timeout=240)
    except Exception:
        for p in procs: p.terminate()
        print("grind timeout")
        return None
    for p in procs: p.terminate()
    print(f"solved nonce={nonce} in {time.time()-t0:.1f}s", flush=True)
    proof = {"recipient": RECIPIENT, "checkpointSeq": ch["checkpointSeq"],
             "nonce": str(nonce), "hashHex": hash_hex}
    req = urllib.request.Request(f"{FAUCET}/v3/gas", data=json.dumps(proof).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            resp = json.loads(r.read())
            print("RESPONSE:", json.dumps(resp)[:500])
            return resp
    except urllib.error.HTTPError as e:
        body = e.read().decode()[:500]
        print(f"HTTP {e.code}: {body}")
        return {"error": body}

for i in range(3):
    print(f"--- attempt {i+1} ---", flush=True)
    res = attempt()
    if res and res.get("status") == "success":
        print("SUCCESS digest:", res.get("digest"))
        break
    if res and "stale" in str(res.get("error", "")):
        print("stale checkpoint, retrying with fresh challenge")
        continue
    break
