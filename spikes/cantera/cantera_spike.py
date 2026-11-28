"""Cantera spike (Milestone 0, decision A-5).

Checks whether Cantera is fit to be the equilibrium engine for the
gasification models:

  S1  Installation: Cantera imports, bundled NASA data files load.
  S2  Thermodynamic data vs NIST-JANAF (independent source): reaction Gibbs
      energy and enthalpy for water-gas shift, steam methane reforming,
      Boudouard and methanation, at 500-1200 K.
  S3  Gas-phase equilibrium: Cantera's equilibrium composition satisfies
      the JANAF equilibrium constant of the water-gas shift.
  S4  Gas + solid carbon (graphite) multiphase equilibrium: elements are
      conserved, and when graphite is present the Boudouard and methanation
      equilibria hold against JANAF constants.
  S5  Runtime per equilibrium call.

Acceptance criteria were fixed before running:
  - reaction Gibbs energy and enthalpy within 2 kJ/mol of JANAF;
  - equilibrium constants from computed compositions within 2 kJ/mol
    (expressed as RT * |ln K_cantera - ln K_JANAF|);
  - relative element-balance residual below 1e-9.

Run: python spikes/cantera/cantera_spike.py
Writes: spikes/cantera/results/python-<major.minor>.json
"""

from __future__ import annotations

import csv
import json
import math
import platform
import sys
import time
from pathlib import Path

import cantera as ct
import numpy as np

HERE = Path(__file__).resolve().parent
R = 8.314462618e-3  # kJ/(mol K), CODATA 2018
P0 = 1.0e5  # Pa, JANAF standard pressure (0.1 MPa)
TOL_KJ = 2.0
TOL_ELEM = 1e-9

GAS_SPECIES = ["CO", "CO2", "H2", "H2O", "CH4", "N2", "O2"]

# Reactions as {species: stoichiometric coefficient}, products positive.
REACTIONS = {
    "water_gas_shift  CO + H2O = CO2 + H2": {"CO": -1, "H2O": -1, "CO2": 1, "H2": 1},
    "steam_reforming  CH4 + H2O = CO + 3H2": {"CH4": -1, "H2O": -1, "CO": 1, "H2": 3},
    "boudouard        C(gr) + CO2 = 2CO": {"C(gr)": -1, "CO2": -1, "CO": 2},
    "methanation      C(gr) + 2H2 = CH4": {"C(gr)": -1, "H2": -2, "CH4": 1},
}
TEMPS = [500.0, 800.0, 1000.0, 1200.0]


def load_janaf() -> dict[tuple[str, float], tuple[float, float]]:
    data = {}
    with open(HERE / "reference_data" / "janaf_selected.csv", encoding="utf-8") as f:
        rows = (line for line in f if not line.startswith("#"))
        for r in csv.DictReader(rows):
            data[(r["species"], float(r["T_K"]))] = (float(r["dfH_kJ_per_mol"]), float(r["dfG_kJ_per_mol"]))
    return data


def janaf_reaction(janaf, rxn, T):
    """Reaction enthalpy and Gibbs energy (kJ/mol) from JANAF formation values.
    Graphite is the carbon reference state, so its formation values are zero."""
    dH = dG = 0.0
    for sp, nu in rxn.items():
        if sp == "C(gr)":
            continue
        h, g = janaf[(sp, T)]
        dH += nu * h
        dG += nu * g
    return dH, dG


def build_phases():
    gas_species = {s.name: s for s in ct.Species.list_from_file("nasa_gas.yaml")}
    missing = [s for s in GAS_SPECIES if s not in gas_species]
    if missing:
        raise RuntimeError(f"nasa_gas.yaml lacks species {missing}")
    gas = ct.Solution(thermo="ideal-gas", species=[gas_species[s] for s in GAS_SPECIES])
    condensed = {s.name: s for s in ct.Species.list_from_file("nasa_condensed.yaml")}
    if "C(gr)" not in condensed:
        raise RuntimeError("nasa_condensed.yaml lacks C(gr)")
    # FINDING: species from nasa_condensed.yaml carry no equation of state.
    # Without one, Cantera's fixed-stoichiometry phase uses a default density
    # that makes the molar volume unphysically large, so v*(P - P_ref) shifts
    # graphite's chemical potential by ~16 kJ/mol. A constant-volume EOS must
    # be given. Graphite density 2.26 g/cm3 (handbook value); at ~1 bar its
    # effect on the chemical potential is below 1e-3 kJ/mol.
    gr = condensed["C(gr)"].input_data
    gr["equation-of-state"] = {"model": "constant-volume", "density": "2.26 g/cm^3"}
    graphite = ct.Solution(thermo="fixed-stoichiometry", species=[ct.Species.from_dict(gr)])
    return gas, graphite


def species_thermo(gas, graphite):
    th = {s.name: s.thermo for s in gas.species()}
    th["C(gr)"] = graphite.species("C(gr)").thermo
    return th


def cantera_reaction(thermo, rxn, T):
    """Reaction enthalpy and Gibbs energy (kJ/mol) from Cantera species thermo,
    converted to the JANAF standard pressure of 1 bar.

    Element reference states cancel because each reaction is element-balanced.
    Cantera's bundled NASA data use a 1 atm reference pressure (FINDING), so the
    ideal-gas standard Gibbs energy is shifted by RT ln(P0 / P_ref) per mole of
    gas. Enthalpy of an ideal gas does not depend on pressure.
    """
    dH = dG = 0.0
    for sp, nu in rxn.items():
        t = thermo[sp]
        h = t.h(T) / 1e6  # J/kmol -> kJ/mol
        s = t.s(T) / 1e6
        g = h - T * s
        if sp != "C(gr)":
            g += R * T * math.log(P0 / t.reference_pressure)
        dH += nu * h
        dG += nu * g
    return dH, dG


def s2_thermo(janaf, thermo):
    out, ok = [], True
    p_refs = sorted({t.reference_pressure for t in thermo.values()})
    for name, rxn in REACTIONS.items():
        for T in TEMPS:
            jH, jG = janaf_reaction(janaf, rxn, T)
            cH, cG = cantera_reaction(thermo, rxn, T)
            row = {
                "reaction": name, "T_K": T,
                "dH_janaf": jH, "dH_cantera": round(cH, 3), "dH_diff": round(cH - jH, 3),
                "dG_janaf": jG, "dG_cantera": round(cG, 3), "dG_diff": round(cG - jG, 3),
            }
            row["pass"] = abs(row["dH_diff"]) <= TOL_KJ and abs(row["dG_diff"]) <= TOL_KJ
            ok &= row["pass"]
            out.append(row)
    return {
        "pass": bool(ok),
        "cantera_reference_pressures_Pa": p_refs,
        "note": "Cantera values converted from their reference pressure to 1 bar before comparison",
        "rows": out,
    }


def element_residual(before: np.ndarray, after: np.ndarray) -> float:
    return float(np.max(np.abs(after - before)) / max(np.max(np.abs(before)), 1e-300))


def s3_gas_equilibrium(janaf, gas):
    rows, ok = [], True
    wgs = REACTIONS["water_gas_shift  CO + H2O = CO2 + H2"]
    for T in [800.0, 1000.0, 1200.0]:
        gas.TPX = T, P0, "CO:1, H2O:1, N2:1"
        el0 = np.array([gas.elemental_mole_fraction(e) for e in gas.element_names])
        n0 = 3.0
        gas.equilibrate("TP")
        x = dict(zip(gas.species_names, gas.X, strict=True))
        # Gas-only equilibrium conserves atom ratios (total moles may change).
        el1 = np.array([gas.elemental_mole_fraction(e) for e in gas.element_names])
        k_comp = (x["CO2"] * x["H2"]) / (x["CO"] * x["H2O"])  # dn = 0
        _, dG = janaf_reaction(janaf, wgs, T)
        k_janaf = math.exp(-dG / (R * T))
        dev_kj = R * T * abs(math.log(k_comp) - math.log(k_janaf))
        res = element_residual(el0, el1)
        row = {
            "T_K": T, "K_from_composition": k_comp, "K_janaf": k_janaf,
            "deviation_kJ_per_mol": round(dev_kj, 4), "element_ratio_residual": res,
            "x_CH4": x["CH4"], "pass": dev_kj <= TOL_KJ and res <= TOL_ELEM,
        }
        ok &= row["pass"]
        rows.append(row)
    return {"pass": bool(ok), "rows": rows, "note": f"feed CO:H2O:N2 = 1:1:1, total {n0} mol basis"}



def solve_multiphase(gas, graphite, T, solver):
    """Equilibrate the test feed with graphite at T and 1 bar."""
    gas.TPX = T, P0, MULTIPHASE_FEED
    graphite.TP = T, P0
    mix = ct.Mixture([(gas, 1.7), (graphite, 1.0)])
    elements = sorted(set(gas.element_names) | set(graphite.element_names))
    el0 = np.array([mix.element_moles(e) for e in elements])
    mix.equilibrate("TP", solver=solver, max_steps=5000)
    el1 = np.array([mix.element_moles(e) for e in elements])
    return mix, element_residual(el0, el1)


def post_check(gas, graphite, n_graphite):
    """Independent check of a returned multiphase state, using chemical
    potentials (never trust a solver's return code alone):
      - gas phase: water-gas shift affinity is zero;
      - graphite present: Boudouard and methanation affinities are zero;
      - graphite absent: forming graphite must not be favourable
        (carbon activity <= 1, i.e. 2 mu_CO - mu_CO2 <= mu_C).
    Returns the worst violation in kJ/mol."""
    mu = dict(zip(gas.species_names, gas.chemical_potentials / 1e6, strict=True))
    mu_c = float(graphite.chemical_potentials[0] / 1e6)
    worst = abs(mu["CO"] + mu["H2O"] - mu["CO2"] - mu["H2"])
    if n_graphite > 1e-12:
        worst = max(worst, abs(2 * mu["CO"] - mu["CO2"] - mu_c), abs(mu["CH4"] - 2 * mu["H2"] - mu_c))
    else:
        worst = max(worst, max(0.0, (2 * mu["CO"] - mu["CO2"]) - mu_c))
    return worst


MULTIPHASE_FEED = "H2O:1.0, CO2:0.2, N2:0.5"
SOLVER = "gibbs"  # chosen from S5: the VCS solver fails in part of the range


def s4_multiphase(janaf, gas, graphite):
    """Gas + graphite equilibrium for a C/H/O test feed with excess carbon.
    The feed is a numerical test composition, not a specific biomass."""
    rows, ok = [], True
    for T in [800.0, 1000.0, 1200.0]:
        mix, res = solve_multiphase(gas, graphite, T, SOLVER)
        n_graphite = float(mix.phase_moles(1))
        x = dict(zip(gas.species_names, gas.X, strict=True))
        row = {
            "T_K": T, "solver": SOLVER, "graphite_mol_remaining": n_graphite,
            "element_residual": res, "x": {k: float(v) for k, v in x.items()},
        }
        row_ok = res <= TOL_ELEM
        if n_graphite > 1e-12:
            _, dG_b = janaf_reaction(janaf, REACTIONS["boudouard        C(gr) + CO2 = 2CO"], T)
            _, dG_m = janaf_reaction(janaf, REACTIONS["methanation      C(gr) + 2H2 = CH4"], T)
            # P = P0, so the pressure factor in each K is 1.
            k_b = x["CO"] ** 2 / x["CO2"]
            k_m = x["CH4"] / x["H2"] ** 2
            dev_b = R * T * abs(math.log(k_b) + dG_b / (R * T))
            dev_m = R * T * abs(math.log(k_m) + dG_m / (R * T))
            row.update({"boudouard_dev_vs_janaf_kJ": round(dev_b, 4), "methanation_dev_vs_janaf_kJ": round(dev_m, 4)})
            row_ok &= dev_b <= TOL_KJ and dev_m <= TOL_KJ
        else:
            row["note"] = "graphite fully gasified; JANAF carbon-activity checks not applicable"
        row["post_check_worst_kJ"] = post_check(gas, graphite, n_graphite)
        row_ok &= row["post_check_worst_kJ"] <= 1e-6
        row["pass"] = bool(row_ok)
        ok &= row_ok
        rows.append(row)
    return {"pass": bool(ok), "feed_mol": "gas 1.7 mol (" + MULTIPHASE_FEED + ") + graphite 1.0 mol", "rows": rows}


def s5_solver_robustness(gas, graphite):
    """Sweep 800-1300 K (101 points), including the temperature where graphite
    disappears, with each Cantera multiphase solver."""
    temps = np.linspace(800.0, 1300.0, 101)
    out = {}
    for solver in ["vcs", "gibbs", "auto"]:
        failures, worst = [], 0.0
        for T in temps:
            try:
                mix, res = solve_multiphase(gas, graphite, float(T), solver)
            except ct.CanteraError:
                failures.append(round(float(T), 1))
                continue
            worst = max(worst, post_check(gas, graphite, float(mix.phase_moles(1))), res)
        out[solver] = {"points": len(temps), "exceptions": len(failures), "failed_T_K": failures,
                       "worst_post_check_kJ_or_residual": worst}
    chosen = out[SOLVER]
    return {"pass": chosen["exceptions"] == 0 and chosen["worst_post_check_kJ_or_residual"] <= 1e-6,
            "chosen_solver": SOLVER, "solvers": out}


def s6_runtime(gas, graphite):
    temps = np.linspace(800.0, 1300.0, 500)
    t0 = time.perf_counter()
    for T in temps:
        gas.TPX = T, P0, "CO:1, H2O:1, N2:1"
        gas.equilibrate("TP")
    t_gas = (time.perf_counter() - t0) / len(temps)
    temps_m = np.linspace(800.0, 1300.0, 100)
    t0 = time.perf_counter()
    for T in temps_m:
        solve_multiphase(gas, graphite, float(T), SOLVER)
    t_mix = (time.perf_counter() - t0) / len(temps_m)
    return {"gas_TP_ms_per_call": round(t_gas * 1e3, 3), "multiphase_TP_ms_per_call": round(t_mix * 1e3, 3)}


def main() -> int:
    janaf = load_janaf()
    gas, graphite = build_phases()
    thermo = species_thermo(gas, graphite)
    results = {
        "environment": {
            "python": sys.version.split()[0], "platform": platform.platform(),
            "cantera": ct.__version__, "numpy": np.__version__,
            "gas_data": "nasa_gas.yaml (bundled with Cantera)",
            "condensed_data": "nasa_condensed.yaml, species C(gr), constant-volume EOS added",
        },
        "S1_installation": {"pass": True},
        "S2_thermo_vs_janaf": s2_thermo(janaf, thermo),
        "S3_gas_equilibrium": s3_gas_equilibrium(janaf, gas),
        "S4_multiphase_graphite": s4_multiphase(janaf, gas, graphite),
        "S5_solver_robustness": s5_solver_robustness(gas, graphite),
        "S6_runtime": s6_runtime(gas, graphite),
    }
    checks = ["S1_installation", "S2_thermo_vs_janaf", "S3_gas_equilibrium",
              "S4_multiphase_graphite", "S5_solver_robustness"]
    results["overall_pass"] = all(results[c]["pass"] for c in checks)

    out_dir = HERE / "results"
    out_dir.mkdir(exist_ok=True)
    tag = f"python-{sys.version_info.major}.{sys.version_info.minor}-{platform.system().lower()}"
    text = json.dumps(results, indent=2, default=lambda o: o.item() if hasattr(o, "item") else str(o))
    (out_dir / f"{tag}.json").write_text(text, encoding="utf-8")

    print(f"Cantera {ct.__version__} on Python {results['environment']['python']} ({platform.system()})")
    for c in checks:
        print(f"  {c}: {'PASS' if results[c]['pass'] else 'FAIL'}")
    s2 = results["S2_thermo_vs_janaf"]["rows"]
    print(f"  worst |dG diff| vs JANAF: {max(abs(r['dG_diff']) for r in s2):.3f} kJ/mol, "
          f"worst |dH diff|: {max(abs(r['dH_diff']) for r in s2):.3f} kJ/mol")
    for name, s in results["S5_solver_robustness"]["solvers"].items():
        worst = s['worst_post_check_kJ_or_residual']
        print(f"  solver {name}: {s['exceptions']}/{s['points']} exceptions, worst post-check {worst:.2e}")
    print(f"  runtime: {results['S6_runtime']}")
    print(f"OVERALL: {'PASS' if results['overall_pass'] else 'FAIL'}  -> {out_dir / (tag + '.json')}")
    return 0 if results["overall_pass"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
