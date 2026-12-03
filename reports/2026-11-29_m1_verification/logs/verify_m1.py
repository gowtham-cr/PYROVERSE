"""Live M1 verification against the running stack (API on :8000, PostgreSQL in Docker).

Independent of the PYROVERSE code: expected results are recomputed here from
first principles (component mass / basis mass; moles from IUPAC atomic weights).
Creates one saved run per library record, named "M1 verification - <label>".
Prints PASS/FAIL per check; exit code = number of failures.
"""

import json
import subprocess
import sys

import httpx

API = "http://localhost:8000/api/v1"
c = httpx.Client(timeout=20)
AW = {"C": 12.011, "H": 1.008, "N": 14.007, "O": 15.999, "S": 32.06}  # IUPAC conventional
results = []


def check(name, ok, observed=""):
    results.append(ok)
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f"  ->  {observed}" if observed else ""))


def close(a, b, tol=1e-6):
    return a is not None and b is not None and abs(a - b) <= tol


def psql(sql):
    out = subprocess.run(
        ["docker", "compose", "exec", "-T", "db", "psql", "-U", "pyroverse", "-d", "pyroverse", "-At", "-F", "|", "-c", sql],
        capture_output=True, text=True, cwd="E:/PYROVERSE",
    )
    return out.stdout.strip()


def expected(inp):
    """First-principles expectation for one input set (no PYROVERSE code)."""
    M = inp.get("moisture_ar")
    vm, ash, fc = inp["volatile_matter"], inp["ash"], inp.get("fixed_carbon")
    if inp["proximate_basis"] == "ar":
        total = 100.0
        water = M
    else:  # dry basis: take 100 kg of dry matter, add water only if moisture is known
        total = None
        water = None
    if fc is None:
        fc = 100.0 - vm - ash - (M if inp["proximate_basis"] == "ar" else 0.0)
    # absolute masses per 100 kg on the entered basis
    if inp["proximate_basis"] == "ar":
        dry = total - water
        vm_db, fc_db, ash_db = 100 * vm / dry, 100 * fc / dry, 100 * ash / dry
    else:
        vm_db, fc_db, ash_db = vm, fc, ash
    daf_mass = 100.0 - ash_db
    e = {
        "db": {"volatile_matter": vm_db, "fixed_carbon": fc_db, "ash": ash_db},
        "daf": {"volatile_matter": 100 * vm_db / daf_mass, "fixed_carbon": 100 * fc_db / daf_mass},
    }
    if M is not None:
        f = (100 - M) / 100
        e["ar"] = {"moisture": M, "volatile_matter": vm_db * f, "fixed_carbon": fc_db * f, "ash": ash_db * f}
    if inp.get("carbon") is not None:
        el = {k: inp.get(k) for k in ("carbon", "hydrogen", "nitrogen", "sulfur", "oxygen")}
        if inp["ultimate_basis"] == "daf":
            el = {k: (None if v is None else v * daf_mass / 100) for k, v in el.items()}
        if el["oxygen"] is None:
            el["oxygen"] = 100 - ash_db - sum(v for k, v in el.items() if k != "oxygen" and v is not None)
        e["ult_db"] = el
        e["ult_daf"] = {k: (None if v is None else 100 * v / daf_mass) for k, v in el.items()}
        molC = el["carbon"] / AW["C"]
        e["H/C"] = (el["hydrogen"] / AW["H"]) / molC
        e["O/C"] = (el["oxygen"] / AW["O"]) / molC
    return e


def compare(name, body, exp):
    bad = []
    for basis in ("ar", "db", "daf"):
        if basis in exp:
            for k, v in exp[basis].items():
                got = body["proximate"].get(basis, {}).get(k, {}).get("value")
                if not close(got, v):
                    bad.append(f"prox.{basis}.{k}: {got} != {v:.6f}")
        elif basis in body["proximate"]:
            bad.append(f"unexpected prox basis {basis}")
    if "ult_db" in exp:
        for basis, key in (("db", "ult_db"), ("daf", "ult_daf")):
            for k, v in exp[key].items():
                if v is None:
                    continue
                got = body["ultimate"][basis].get(k, {}).get("value")
                if not close(got, v):
                    bad.append(f"ult.{basis}.{k}: {got} != {v:.6f}")
        for r in ("H/C", "O/C"):
            got = body["atomic_ratios"][r]["value"]
            if not close(got, exp[r]):
                bad.append(f"{r}: {got} != {exp[r]:.6f}")
    check(name, not bad, "; ".join(bad[:4]) or "all bases, O and ratios match")


# ---------------------------------------------------------------- library API
lib = c.get(f"{API}/feedstocks")
check("GET /feedstocks returns 200", lib.status_code == 200, str(lib.status_code))
lib = lib.json()
recs = lib["records"]
check("library has 5 records, all passing closure as published",
      len(recs) == 5 and all(r["check"]["passes"] for r in recs), str([(r["id"], r["check"]["passes"]) for r in recs]))
types = {r["feedstock_type"] for r in recs}
missing = {m["feedstock_type"] for m in lib["no_verified_record"]}
check("rice husk, coconut shell, bagasse, sawdust selectable; wood chips explicitly listed as missing",
      {"Rice husk", "Coconut shell", "Sugarcane bagasse", "Sawdust"} <= types and "Wood chips" in missing,
      f"covered={sorted(types)} missing={sorted(missing)}")

ref_keys = {r["key"] for r in c.get(f"{API}/references").json()}
db_keys = set(psql("select key from \"references\"").splitlines())
for r in recs:
    rid = r["id"]
    one = c.get(f"{API}/feedstocks/{rid}")
    check(f"[{rid}] GET /feedstocks/{{id}} 200 and identical to list entry", one.status_code == 200 and one.json() == r)
    key, doi = r["reference"]["key"], r["reference"]["doi"]
    check(f"[{rid}] reference '{key}' served by API and stored in PostgreSQL", key in ref_keys and key in db_keys)
    h = httpx.get(f"https://doi.org/api/handles/{doi}", timeout=20)
    ok = h.status_code == 200 and h.json().get("responseCode") == 1
    url = next((v["data"]["value"] for v in h.json().get("values", []) if v.get("type") == "URL"), None) if ok else None
    check(f"[{rid}] DOI {doi} registered at doi.org", ok, url or str(h.status_code))
    # loaded values are exactly the published ones
    reported = {}
    for g in ("proximate", "ultimate"):
        for k, v in r["reported"].get(g, {}).items():
            if isinstance(v, (int, float)):
                reported[k] = v
    diffs = [f for f, v in r["inputs"].items()
             if isinstance(v, (int, float)) and reported.get("moisture" if f == "moisture_ar" else f) != v]
    check(f"[{rid}] every loaded value equals the published value", not diffs, str(diffs) if diffs else "")

check("unknown library record -> 404 problem", c.get(f"{API}/feedstocks/nope").status_code == 404)

# ---------------------------------------------------- calculations, per record
for r in recs:
    payload = {"name": f"M1 verification - {r['label']}", "feedstock_id": r["id"], **r["inputs"]}
    resp = c.post(f"{API}/biomass/characterize", json=payload)
    check(f"[{r['id']}] characterize 200", resp.status_code == 200, str(resp.status_code))
    body = resp.json()
    compare(f"[{r['id']}] results equal first-principles calculation", body, expected(r["inputs"]))
    check(f"[{r['id']}] closure totals reported as library check",
          [round(x["total"], 6) for x in body["checks"]] ==
          [round(t, 6) for t in (r["check"]["proximate_total"], r["check"]["ultimate_total"]) if t is not None])
    check(f"[{r['id']}] library provenance in assumptions, no 'edited' warning",
          any(r["id"] in a for a in body["assumptions"]) and not any("differ from library" in w for w in body["warnings"]))

# -------------------------------------------------- manual input combinations
manual = [
    ("ar proximate (FC given) + db ultimate (O by difference)",
     {"proximate_basis": "ar", "moisture_ar": 10, "volatile_matter": 63, "fixed_carbon": 18, "ash": 9,
      "ultimate_basis": "db", "carbon": 45, "hydrogen": 5.5, "nitrogen": 0.6, "sulfur": 0.1}),
    ("db proximate (FC by difference) + daf ultimate (O given)",
     {"proximate_basis": "db", "volatile_matter": 75, "ash": 8,
      "ultimate_basis": "daf", "carbon": 50, "hydrogen": 6, "nitrogen": 1, "sulfur": 0.2, "oxygen": 42.8}),
    ("db proximate + moisture known (as-received derived), no ultimate",
     {"proximate_basis": "db", "moisture_ar": 12.5, "volatile_matter": 70, "fixed_carbon": 18, "ash": 12}),
]
for name, inp in manual:
    resp = c.post(f"{API}/biomass/characterize", json={"name": "M1 manual", **inp})
    check(f"{name}: 200", resp.status_code == 200, resp.text[:120] if resp.status_code != 200 else "")
    if resp.status_code == 200:
        compare(f"{name}: first-principles match", resp.json(), expected(inp))
b = c.post(f"{API}/biomass/characterize", json={"name": "x", **manual[0][1]}).json()
check("closure check reported with total and tolerance (63+18+9+10=100)",
      b["checks"][0]["total"] == 100 and b["checks"][0]["tolerance"] == 0.5 and b["checks"][0]["passed"])
check("by-difference values carry 'by difference' and calculation provenance",
      b["ultimate"]["db"]["oxygen"]["assumptions"] == ["by difference"] and b["ultimate"]["db"]["oxygen"]["provenance"] == "engineering_calculation")
check("entered values keep user_input provenance; conversions are engineering_calculation",
      b["proximate"]["ar"]["volatile_matter"]["provenance"] == "user_input" and b["proximate"]["db"]["volatile_matter"]["provenance"] == "engineering_calculation")

# ------------------------------------------------------------ invalid inputs
base = {"name": "invalid", "proximate_basis": "db", "volatile_matter": 75, "ash": 5}
invalid = [
    ("as-received without moisture", {"proximate_basis": "ar"}, "moisture_ar"),
    ("negative ash", {"ash": -1}, "ash"),
    ("volatile matter > 100", {"volatile_matter": 101}, "volatile_matter"),
    ("moisture = 100", {"proximate_basis": "ar", "moisture_ar": 100}, "moisture_ar"),
    ("FC by difference negative", {"volatile_matter": 90, "ash": 20}, "fixed_carbon"),
    ("proximate closure fails", {"fixed_carbon": 30}, "fixed_carbon"),
    ("carbon without hydrogen", {"ultimate_basis": "db", "carbon": 50}, "hydrogen"),
    ("oxygen by difference negative", {"ultimate_basis": "db", "carbon": 60, "hydrogen": 40}, "oxygen"),
    ("ultimate closure fails", {"ultimate_basis": "db", "carbon": 50, "hydrogen": 6, "oxygen": 50}, "oxygen"),
    ("closure tolerance 0", {"closure_tolerance": 0}, "closure_tolerance"),
    ("closure tolerance 10", {"closure_tolerance": 10}, "closure_tolerance"),
    ("text in numeric field", {"ash": "abc"}, "ash"),
    ("unknown basis", {"proximate_basis": "wet"}, "proximate_basis"),
    ("unknown library record", {"feedstock_id": "nope"}, "feedstock_id"),
    ("empty sample name", {"name": ""}, "name"),
    ("missing volatile matter", {"volatile_matter": None}, "volatile_matter"),
]
before = c.get(f"{API}/overview").json()["total_runs"]
for name, override, field in invalid:
    p = {**base, **override}
    if override.get("volatile_matter", 0) is None:
        p.pop("volatile_matter")
    resp = c.post(f"{API}/biomass/characterize", json=p)
    body = resp.json()
    fields = [e.get("field") for e in (body.get("errors") or [])]
    ok = (resp.status_code == 422 and resp.headers["content-type"].startswith("application/problem+json")
          and field in fields and body.get("request_id") and body.get("detail"))
    check(f"invalid: {name} -> 422 on '{field}'", ok, f"{resp.status_code} {fields} '{body.get('detail', '')[:70]}'")
    save = c.post(f"{API}/runs/biomass", json=p)
    if save.status_code != 422:
        check(f"invalid: {name} not saved", False, str(save.status_code))
r = c.post(f"{API}/biomass/characterize", content=b"{bad json", headers={"content-type": "application/json"})
check("malformed JSON -> 422 problem", r.status_code == 422 and r.json()["title"] == "Validation failed")
check("no invalid input was saved as a run", c.get(f"{API}/overview").json()["total_runs"] == before)

# --------------------------------------------------------- saving + database
for rec in recs:
    payload = {"name": f"M1 verification - {rec['label']}", "feedstock_id": rec["id"], **rec["inputs"]}
    s = c.post(f"{API}/runs/biomass", json=payload)
    check(f"[{rec['id']}] save run 201", s.status_code == 201, str(s.status_code))
    run = s.json()
    row = psql(
        "select inputs->>'feedstock_id', code_version, model_id, model_version, "
        "outputs->'proximate'->'db'->'volatile_matter'->>'value', outputs->'ultimate'->'db'->'oxygen'->>'value', "
        f"outputs->'atomic_ratios'->'H/C'->>'value' from simulation_runs where id='{run['id']}'"
    ).split("|")
    exp = expected(rec["inputs"])
    ok = (row[0] == rec["id"] and row[1] == run["code_version"] and row[2] == "biomass.characterization.definitional"
          and close(float(row[4]), exp["db"]["volatile_matter"]) and close(float(row[5]), exp["ult_db"]["oxygen"])
          and close(float(row[6]), exp["H/C"]))
    check(f"[{rec['id']}] PostgreSQL row holds record id, versions and correct results", ok, "|".join(row[:4]))
check("overview count increased by 5", c.get(f"{API}/overview").json()["total_runs"] == before + 5)

fails = results.count(False)
print(f"\n{len(results) - fails} passed, {fails} failed")
sys.exit(fails)
