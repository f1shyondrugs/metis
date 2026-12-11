#!/usr/bin/env python3
"""Planning and evaluation helper for the Metis installer matrix.

Run with: python3 -I tests/installer-matrix/evaluate.py <plan|build-plan|report> [options]

  plan        print the container cases to run (TSV, '-' = empty field)
  build-plan  print the images to build (TSV)
  report      evaluate result directories against expected.json and write
              summary.md, results.json and junit.xml (table on stdout)

The matrix definition (distros, cases, contracts, expectations) lives in
expected.json next to this file. Result directories are written by
scripts/test-installer-matrix.sh:

  <results>/<label>/<distro>/<variant>/<case>/{out.txt,rc,diff0.txt,diff1.txt,post.txt,meta.txt}
  <results>/_build/<distro>/<variant>/{status,build.log}

Exit status of `report` is 1 only for UNEXPECTED deviations (an expected pass
that failed, a timeout, a missing result, or an expectation that went stale).
Known defects are reported, but do not fail the run.
"""
import argparse
import datetime
import fnmatch
import html
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07")
STATIC_DISTRO = "_static"


def load():
    with open(os.path.join(HERE, "expected.json"), encoding="utf-8") as fh:
        return json.load(fh)


def read_text(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            return fh.read()
    except OSError:
        return None


def clean(text):
    text = ANSI.sub("", text).replace("\r\n", "\n").replace("\r", "\n")
    return text


def distro_variants(cfg, distro):
    return cfg["distros"][distro].get("variants", cfg["default_variants"])


def matches_any(name, patterns):
    return not patterns or any(fnmatch.fnmatch(name, p) for p in patterns)


def selected_cases(cfg, case_filter):
    names = [c for c in cfg["cases"] if matches_any(c, case_filter)]
    # a derived case needs the run of its base case
    for name in list(names):
        base = cfg["cases"][name].get("derive")
        if base and base not in names:
            names.append(base)
    return [c for c in cfg["cases"] if c in names]


def case_rows(cfg, distros, variants, cases, include_derived=True):
    """Yield (distro, variant, case) for all container-run (or derived) cases."""
    for distro in cfg["distros"]:
        if distros and distro not in distros:
            continue
        for variant in distro_variants(cfg, distro):
            if variants and variant not in variants:
                continue
            for name in cases:
                case = cfg["cases"][name]
                if case.get("pseudo") or case.get("static"):
                    continue
                if case.get("derive") and not include_derived:
                    continue
                if "only" in case and distro not in case["only"]:
                    continue
                if "variants" in case and variant not in case["variants"]:
                    continue
                yield distro, variant, name


def expected_for(cfg, distro, variant, case, label):
    field = "before" if label == "before" else "after"
    value = "pass"
    for rule in cfg.get("expected", []):
        if not (
            fnmatch.fnmatch(distro, rule.get("distro", "*"))
            and fnmatch.fnmatch(variant, rule.get("variant", "*"))
            and fnmatch.fnmatch(case, rule.get("case", "*"))
        ):
            continue
        if "any" in rule:
            value = rule["any"]
        if field in rule:
            value = rule[field]
    return value


def dash(value):
    value = "" if value is None else str(value)
    return value if value else "-"


# --------------------------------------------------------------------------- plan


def cmd_plan(args):
    cfg = load()
    cases = selected_cases(cfg, args.case)
    for distro, variant, name in case_rows(cfg, args.distro, args.variant, cases, include_derived=False):
        if args.label and expected_for(cfg, distro, variant, name, args.label).startswith("skip:"):
            continue
        case = cfg["cases"][name]
        row = [
            distro,
            variant,
            name,
            case.get("user", "tester"),
            case.get("mode", "nosystemd"),
            case.get("net", "default"),
            case.get("tmpfs", ""),
            case.get("api", "fixture"),
            "1" if case.get("unset_user") else "0",
            case.get("listener", ""),
            " ".join(case.get("args", [])),
            case.get("timeout", 300),
        ]
        print("\t".join(dash(x) for x in row))
    return 0


def cmd_build_plan(args):
    cfg = load()
    seen = set()
    cases = selected_cases(cfg, args.case)
    for distro, variant, _name in case_rows(cfg, args.distro, args.variant, cases, include_derived=False):
        if (distro, variant) in seen:
            continue
        seen.add((distro, variant))
        d = cfg["distros"][distro]
        bargs = " ".join("%s=%s" % kv for kv in cfg["variants"][variant]["build_args"].items())
        may_fail = d.get("variant_overrides", {}).get(variant, {}).get("build_may_fail", "")
        print("\t".join(dash(x) for x in [distro, variant, d["image"], d["family"], bargs, may_fail]))
    return 0


# ------------------------------------------------------------------------- report


def parse_diff(text):
    out = []
    for line in (text or "").splitlines():
        line = line.rstrip()
        if len(line) > 2 and line[0] in "ACD" and line[1] == " ":
            out.append((line[0], line[2:]))
    return out


def changed_paths(cfg, d0, d1):
    ignore = [re.compile(p) for p in cfg.get("diff_ignore", [])]
    before = set(parse_diff(d0))
    new = [e for e in parse_diff(d1) if e not in before and not any(r.search(e[1]) for r in ignore)]
    paths = [p for _k, p in new]
    # a changed parent directory only reflects its changed children
    keep = []
    for kind, path in new:
        if kind == "C" and any(o != path and o.startswith(path.rstrip("/") + "/") for o in paths):
            continue
        keep.append((kind, path))
    return keep


def probe_leftovers(post):
    found = []
    for line in (post or "").splitlines():
        m = re.match(r"EXISTS (\S+) entries=(\d+)", line.strip())
        if m and int(m.group(2)) > 0:
            found.append("%s (%s entries)" % (m.group(1), m.group(2)))
    return found


def check_contract(cfg, contract, text, rc, d0, d1, post):
    failures = []
    want = contract.get("exit")
    if rc == 124:
        failures.append("TIMEOUT")
    elif want == 0 and rc != 0:
        failures.append("exit code %s, expected 0" % rc)
    elif want == "nonzero" and rc == 0:
        failures.append("exit code 0, expected a non-zero exit")
    for pat in contract.get("match", []):
        if not re.search(pat, text, re.M):
            failures.append("missing: %s" % pat)
    any_pats = contract.get("match_any", [])
    if any_pats and not any(re.search(p, text, re.M) for p in any_pats):
        failures.append("none of: %s" % " | ".join(any_pats))
    for pat in contract.get("forbid", []):
        m = re.search(pat, text, re.M)
        if m:
            failures.append("forbidden text present: %s" % pat)
    if contract.get("nothing_changed"):
        if d0 is None or d1 is None:
            failures.append("no filesystem diff recorded")
        else:
            changes = changed_paths(cfg, d0, d1)
            if changes:
                sample = ", ".join("%s %s" % c for c in changes[:4])
                more = "" if len(changes) <= 4 else " (+%d more)" % (len(changes) - 4)
                failures.append("nothing_changed violated: %d path(s): %s%s" % (len(changes), sample, more))
        left = probe_leftovers(post)
        if left:
            failures.append("install dir not empty: %s" % ", ".join(left))
    return failures


def meta_value(meta, key):
    for line in (meta or "").splitlines():
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip()
    return ""


def tail_line(text):
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    if not lines:
        return "(no output)"
    pick = lines[-1]
    for l in lines:
        if "Traceback" in l:
            pick = "Traceback (most recent call last) ..."
            break
    return pick[:170]


def load_result(path):
    """Return a dict with the raw result files or None if not present."""
    rc_text = read_text(os.path.join(path, "rc"))
    if rc_text is None:
        return None
    try:
        rc = int(rc_text.strip())
    except ValueError:
        rc = 255
    return {
        "dir": path,
        "rc": rc,
        "text": clean(read_text(os.path.join(path, "out.txt")) or ""),
        "d0": read_text(os.path.join(path, "diff0.txt")),
        "d1": read_text(os.path.join(path, "diff1.txt")),
        "post": read_text(os.path.join(path, "post.txt")),
        "meta": read_text(os.path.join(path, "meta.txt")) or "",
    }


def build_state(results, distro, variant):
    base = os.path.join(results, "_build", distro, variant)
    status = (read_text(os.path.join(base, "status")) or "").strip()
    reason = (read_text(os.path.join(base, "reason")) or "").strip()
    return status, reason


def make_row(cfg, results, label, distro, variant, name):
    case = cfg["cases"][name]
    expected = expected_for(cfg, distro, variant, name, label)
    row = {
        "label": label,
        "distro": distro,
        "variant": variant,
        "case": name,
        "expected": expected,
        "title": case.get("title", ""),
        "evidence": "%s/%s/%s/%s" % (label, distro, variant, name),
        "rc": None,
        "duration": "",
        "failures": [],
        "tail": "",
    }
    kind, _, arg = expected.partition(":")
    if kind == "skip":
        row.update(status="SKIPPED", cell="SKIPPED", note=arg, deviation=False)
        return row
    if case.get("pseudo"):
        row.update(status="SKIPPED", cell="SKIPPED", note=case.get("skip_reason", "pseudo case"), deviation=False)
        return row

    base_name = case.get("derive", name)
    res = load_result(os.path.join(results, label, distro, variant, base_name))
    if res is None and distro != STATIC_DISTRO:
        bstatus, breason = build_state(results, distro, variant)
        if bstatus == "skipped":
            row.update(status="SKIPPED", cell="SKIPPED", note="image not built: %s" % breason, deviation=False)
            return row
        if bstatus == "failed":
            row.update(
                status="FEHLER",
                cell="FEHLER (Testumgebung: Build)",
                note="image build failed (see _build/%s/%s/build.log)" % (distro, variant),
                deviation=True,
            )
            return row
    if res is None:
        row.update(status="FEHLER", cell="FEHLER (kein Ergebnis)", note="no result directory", deviation=True)
        return row

    row["rc"] = res["rc"]
    row["duration"] = meta_value(res["meta"], "duration")
    row["tail"] = tail_line(res["text"])
    row["evidence"] = "%s/%s/%s/%s" % (label, distro, variant, base_name)
    failures = check_contract(cfg, case.get("contract", {}), res["text"], res["rc"], res["d0"], res["d1"], res["post"])
    row["failures"] = failures
    timed_out = res["rc"] == 124
    passed = not failures
    if kind == "pass":
        if passed:
            row.update(status="OK", cell="OK", note="", deviation=False)
        else:
            row.update(
                status="FEHLER",
                cell="FEHLER (TIMEOUT)" if timed_out else "FEHLER (UNERWARTET)",
                note="; ".join(failures),
                deviation=True,
            )
    elif kind == "fail":
        defect = cfg.get("defects", {}).get(arg, {})
        if timed_out:
            row.update(status="FEHLER", cell="FEHLER (TIMEOUT)", note="; ".join(failures), deviation=True)
        elif passed:
            row.update(
                status="OK",
                cell="OK (Erwartung veraltet: %s)" % arg,
                note="expected known defect %s, but the contract now holds" % arg,
                deviation=True,
            )
        else:
            row.update(
                status="FEHLER",
                cell="FEHLER (bekannt: %s)" % arg,
                note="%s | %s" % ("; ".join(failures), defect.get("text", "")),
                deviation=False,
                defect=arg,
            )
    else:
        row.update(status="FEHLER", cell="FEHLER (Erwartung ungueltig: %s)" % expected, note="bad expectation", deviation=True)
    return row


def collect_labels(results, wanted):
    if wanted:
        return wanted
    labels = []
    if os.path.isdir(results):
        for name in sorted(os.listdir(results)):
            if name.startswith("_") or not os.path.isdir(os.path.join(results, name)):
                continue
            labels.append(name)
    order = {"before": 0, "after": 1}
    labels.sort(key=lambda l: (order.get(l, 2), l))
    return labels


def build_rows(cfg, results, labels, distros, variants, case_filter):
    wanted_cases = [c for c in cfg["cases"] if matches_any(c, case_filter)]
    keys = []
    for distro, variant, name in case_rows(cfg, distros, variants, wanted_cases):
        keys.append((distro, variant, name))
    for name in wanted_cases:
        case = cfg["cases"][name]
        if case.get("static"):
            keys.append((STATIC_DISTRO, "-", name))
        elif case.get("pseudo"):
            for distro in cfg["distros"]:
                if distros and distro not in distros:
                    continue
                keys.append((distro, "-", name))
    case_order = list(cfg["cases"])
    dist_order = [STATIC_DISTRO] + list(cfg["distros"])
    keys.sort(key=lambda k: (dist_order.index(k[0]) if k[0] in dist_order else 99, k[1], case_order.index(k[2])))
    rows = {}
    for label in labels:
        for key in keys:
            rows[(label,) + key] = make_row(cfg, results, label, *key)
    return keys, rows


def fmt_table(header, body):
    widths = [len(h) for h in header]
    for r in body:
        for i, c in enumerate(r):
            widths[i] = max(widths[i], len(c))
    line = lambda r: "| " + " | ".join(c.ljust(widths[i]) for i, c in enumerate(r)) + " |"
    sep = "|" + "|".join("-" * (w + 2) for w in widths) + "|"
    return "\n".join([line(header), sep] + [line(r) for r in body])


def write_junit(path, labels, keys, rows):
    out = ['<?xml version="1.0" encoding="UTF-8"?>', "<testsuites>"]
    for label in labels:
        cases = [rows[(label,) + k] for k in keys]
        failures = sum(1 for r in cases if r["deviation"])
        skipped = sum(1 for r in cases if not r["deviation"] and (r["status"] == "SKIPPED" or r.get("defect")))
        out.append(
            '  <testsuite name="installer-matrix.%s" tests="%d" failures="%d" skipped="%d">'
            % (html.escape(label), len(cases), failures, skipped)
        )
        for r in cases:
            classname = "%s.%s.%s" % (label, r["distro"], r["variant"])
            time = r["duration"] or "0"
            out.append(
                '    <testcase classname="%s" name="%s" time="%s">'
                % (html.escape(classname), html.escape(r["case"]), html.escape(time))
            )
            if r["deviation"]:
                out.append('      <failure message="%s">%s</failure>' % (html.escape(r["cell"]), html.escape(r["note"])))
            elif r["status"] == "SKIPPED":
                out.append('      <skipped message="%s"/>' % html.escape(r["note"]))
            elif r.get("defect"):
                out.append('      <skipped message="%s"/>' % html.escape("KNOWN DEFECT %s: %s" % (r["defect"], r["note"])))
            out.append("    </testcase>")
        out.append("  </testsuite>")
    out.append("</testsuites>")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(out) + "\n")


def cmd_report(args):
    cfg = load()
    results = os.path.abspath(args.results)
    labels = collect_labels(results, args.label)
    if not labels:
        print("no result labels found in %s" % results, file=sys.stderr)
        return 2
    keys, rows = build_rows(cfg, results, labels, args.distro, args.variant, args.case)

    header = ["Distro", "Variant", "Case"] + labels
    body = []
    for k in keys:
        body.append([k[0], k[1], k[2]] + [rows[(l,) + k]["cell"] for l in labels])
    table = fmt_table(header, body)

    notes = []
    for label in labels:
        for k in keys:
            r = rows[(label,) + k]
            if r["status"] == "OK" and not r["deviation"]:
                continue
            tail = ""
            if r["status"] != "SKIPPED" and r["tail"]:
                tail = "\n      last line: %s" % r["tail"]
            notes.append("- [%s] %s/%s/%s: %s - %s%s\n      evidence: %s" % (
                label, k[0], k[1], k[2], r["cell"], r["note"], tail, r["evidence"]))

    counts = {}
    for label in labels:
        c = {"OK": 0, "FEHLER": 0, "SKIPPED": 0, "unerwartet": 0}
        for k in keys:
            r = rows[(label,) + k]
            c[r["status"]] += 1
            if r["deviation"]:
                c["unerwartet"] += 1
        counts[label] = c
    count_lines = [
        "- %s: OK=%d FEHLER=%d (davon unerwartet %d) SKIPPED=%d"
        % (l, c["OK"], c["FEHLER"], c["unerwartet"], c["SKIPPED"]) for l, c in counts.items()
    ]

    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    md = ["# Installer matrix result (%s)" % stamp, "", "Evidence directory: `%s/<label>/<distro>/<variant>/<case>/`" % results, "", table, ""]
    md += ["## Counts", ""] + count_lines + [""]
    if notes:
        md += ["## Findings and skips", ""] + notes + [""]
    used = sorted({rows[(l,) + k].get("defect") for l in labels for k in keys if rows[(l,) + k].get("defect")})
    if used:
        md += ["## Known defects referenced", ""]
        for d in used:
            info = cfg["defects"].get(d, {})
            md.append("- %s (%s) %s - %s" % (d, info.get("severity", "?"), info.get("where", ""), info.get("text", "")))
        md.append("")
    summary = "\n".join(md)

    os.makedirs(results, exist_ok=True)
    with open(os.path.join(results, "summary.md"), "w", encoding="utf-8") as fh:
        fh.write(summary + "\n")
    with open(os.path.join(results, "results.json"), "w", encoding="utf-8") as fh:
        json.dump([rows[(l,) + k] for l in labels for k in keys], fh, indent=1)
        fh.write("\n")
    write_junit(os.path.join(results, "junit.xml"), labels, keys, rows)
    print(summary)
    bad = sum(c["unerwartet"] for c in counts.values())
    if bad:
        print("RESULT: %d unexpected deviation(s)" % bad)
        return 1
    print("RESULT: no unexpected deviations")
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name, fn in (("plan", cmd_plan), ("build-plan", cmd_build_plan), ("report", cmd_report)):
        p = sub.add_parser(name)
        p.add_argument("--distro", action="append", default=[])
        p.add_argument("--variant", action="append", default=[])
        p.add_argument("--case", action="append", default=[])
        if name == "plan":
            p.add_argument("--label", default="")
        if name == "report":
            p.add_argument("--results", required=True)
            p.add_argument("--label", action="append", default=[])
        p.set_defaults(fn=fn)
    args = ap.parse_args()
    cfg = load()
    for d in args.distro:
        if d not in cfg["distros"]:
            print("unknown distro: %s (known: %s)" % (d, ", ".join(cfg["distros"])), file=sys.stderr)
            return 2
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
