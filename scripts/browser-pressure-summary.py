import collections, json, math, re, sys
from pathlib import Path

MIB = 2 ** 20

def report(path):
    r = json.loads(Path(path).read_text())
    assert not r.get("failure"), r.get("failure")
    mixed = [s for s in r["snapshots"] if s["phase"].startswith("mixed-")]
    all_samples = r["snapshots"]
    http = collections.defaultdict(list)
    for row in r["requests"]:
        if row["phase"].startswith("mixed-"):
            http[row["path"]].append(row)
    def p95(rows):
        seq = sorted(x["ms"] for x in rows)
        return round(seq[math.ceil(.95 * len(seq)) - 1], 1)
    def bytes_mib(v):
        return round(v / MIB, 1)
    def total(psi, level):
        return int(re.search(rf"^{level} .* total=(\d+)", psi, re.M)[1])
    released = [r["summary"][f"cleanup-{c}"]["end"] for c in (1, 2)]
    idle, tail = r["summary"]["idle"], r["summary"]["cleanup-2"]
    actions = [x for x in r["browser"] if x["name"] == "navigate"]
    return {
        "page_MiB": r["pageMiB"],
        "ram_mixed_peak_MiB": bytes_mib(max(s["current"] for s in mixed)),
        "ram_idle_after_MiB": [bytes_mib(idle["end"]), *map(bytes_mib, released)],
        "chromium_pss_peak_MiB": round(max(s["chromePssKiB"] for s in mixed) / 1024, 1),
        "chromium_profiles_passive": r["summary"]["passive-1"]["browserRoots"],
        "chromium_processes_passive": r["summary"]["passive-1"]["chromeProcesses"],
        "chromium_profiles_mixed_peak": max(s["browserRoots"] for s in mixed),
        "chromium_processes_mixed_peak": max(s["chromeProcesses"] for s in mixed),
        "chromium_processes_after": [r["summary"][f"cleanup-{c}"]["chromeProcesses"] for c in (1, 2)],
        "chromium_processes_unreadable_pss_max": max(s["unreadablePss"] for s in mixed),
        "memory_events_delta": {k: v - all_samples[0]["events"][k] for k, v in all_samples[-1]["events"].items()},
        "memory_psi_some_full_ms": [round((total(all_samples[-1]["psi"],k)-total(all_samples[0]["psi"],k))/1000,1) for k in ("some","full")],
        "node_heap_used_MiB": [bytes_mib(s["node"]["heapUsed"]) for s in (idle,tail)],
        "node_external_MiB": [bytes_mib(s["node"]["external"]) for s in (idle,tail)],
        "browser_navigations": dict(collections.Counter(str(x["status"]) for x in actions)),
        "browser_capacity_codes": sorted({x.get("code") or "" for x in actions if x["status"]==429}),
        "preview_frames": sum(p["frames"] for p in r["previews"]),
        "web": {path: {"n": len(rows), "p95_ms": p95(rows), "non200": sum(x["status"] != 200 for x in rows)} for path,rows in http.items()},
    }

before, after = [report(p) for p in sys.argv[1:3]]
print(json.dumps({"before":before,"after":after}, indent=2))
if "--accept" in sys.argv[3:]:
    assert before["page_MiB"] == after["page_MiB"]
    assert after["chromium_processes_passive"] == 0
    assert after["chromium_processes_after"] == [0,0]
    assert after["ram_mixed_peak_MiB"] < before["ram_mixed_peak_MiB"]
    assert after["browser_navigations"].get("200",0) > 0
    assert after["browser_capacity_codes"] == ["browser_capacity"]
    assert all(v["non200"] == 0 for v in after["web"].values())
    assert after["memory_events_delta"]["oom_kill"] == 0
    print("BROWSER_PRESSURE_ACCEPTED")
