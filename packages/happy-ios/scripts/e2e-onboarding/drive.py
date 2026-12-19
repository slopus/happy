#!/usr/bin/env python3
"""Send one command to RemoteDriverUITests and print its answer.
usage: drive.py <driver-dir> '<json>'"""
import json, os, sys, time
d = sys.argv[1]; cmd = json.loads(sys.argv[2])
counter = os.path.join(d, "next")
n = int(open(counter).read()) if os.path.exists(counter) else 1
p = os.path.join(d, f"cmd-{n}.json"); tmp = p + ".part"
open(tmp, "w").write(json.dumps(cmd)); os.rename(tmp, p)
out = os.path.join(d, f"out-{n}.json")
deadline = time.time() + float(cmd.get("hostTimeout", 120))
while not os.path.exists(out):
    if time.time() > deadline: print('{"ok": false, "error": "host timeout"}'); sys.exit(2)
    time.sleep(0.05)
time.sleep(0.05)
open(counter, "w").write(str(n + 1))
ans = json.load(open(out))
if "tree" in ans:
    print(ans["tree"])
else:
    print(json.dumps(ans))
