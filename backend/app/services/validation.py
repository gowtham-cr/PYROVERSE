"""Experimental vs. simulated gasification validation benchmark (Researcher workspace).

Compares the verified M4 0-D Gibbs equilibrium solver against the open-access
Gil et al. (2022) Zenodo 7358117 experimental biomass gasification dataset
(30 runs across 10 feedstocks, CC-BY-4.0). Never fabricates experimental values
or alters solver physics.
"""

from __future__ import annotations

import csv
import hashlib
import math
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel

from pyroverse_sim.biomass import BiomassSample, HeatingValueInput, characterize, heating_value
from pyroverse_sim.gasification import GasifierInput, simulate


class SpeciesMetricOut(BaseModel):
    species: str
    unit: str
    n: int
    mae: float
    rmse: float
    mean_bias: float


class ExperimentalComparisonRowOut(BaseModel):
    row_index: int
    biomass: str
    temperature_c: float
    equivalence_ratio: float
    steam_to_biomass: float
    hhv_mj_kg: float
    exp_h2_pct: float
    sim_h2_pct: float
    exp_co_pct: float
    sim_co_pct: float
    exp_co2_pct: float
    sim_co2_pct: float
    exp_ch4_pct: float
    sim_ch4_pct: float
    exp_gas_yield: float
    sim_gas_yield: float
    sim_cge_lhv_pct: float | None
    mass_residual: float


class GasificationValidationOut(BaseModel):
    dataset_id: str
    title: str
    citation: str
    doi: str
    license: str
    file_sha256: str
    model_id: str
    model_version: str
    n_runs: int
    n_feedstocks: int
    metrics: list[SpeciesMetricOut]
    rows: list[ExperimentalComparisonRowOut]
    limitations: list[str]


def _dataset_path() -> Path:
    here = Path(__file__).resolve()
    for parent in here.parents:
        cand = parent / "data" / "validation" / "gil2022_gasification" / "data_GASIF_biomass.csv"
        if cand.exists():
            return cand
    raise FileNotFoundError("Validation dataset data/validation/gil2022_gasification/data_GASIF_biomass.csv not found")


@lru_cache(maxsize=1)
def get_gasification_validation() -> GasificationValidationOut:
    """Run verified M4 0-D equilibrium against all 30 real Gil et al. (2022) experimental runs."""
    path = _dataset_path()
    raw = path.read_bytes()
    sha256 = hashlib.sha256(raw).hexdigest()

    rows_out: list[ExperimentalComparisonRowOut] = []
    feedstocks: set[str] = set()
    model_id = "gasification.equilibrium.gibbs_0d"
    model_version = "1.0.0"

    with path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        for idx, rec in enumerate(reader, start=1):
            bio = rec["BIOMASS"].strip()
            feedstocks.add(bio)
            t_c = float(rec["T (K)"]) - 273.15
            er = float(rec["SR"])
            sbr = float(rec["SBR"])
            hhv_val = float(rec["HHVbiom (MJ/kg)"])

            sample = BiomassSample(
                name=bio,
                proximate_basis="db",
                moisture_ar=float(rec["MC (%)"]),
                volatile_matter=float(rec["VM (%)"]),
                fixed_carbon=float(rec["FC (%)"]),
                ash=float(rec["ash (%)"]),
                ultimate_basis="db",
                carbon=float(rec["C (%)"]),
                hydrogen=float(rec["H (%)"]),
                nitrogen=float(rec["N (%)"]),
                sulfur=float(rec["S (%)"]),
                oxygen=float(rec["O (%)"]),
                closure_tolerance=2.0,
            )
            char = characterize(sample)
            hv = heating_value(HeatingValueInput(hhv_measured=hhv_val, hhv_basis="db"), char)
            sim = simulate(
                char,
                hv,
                GasifierInput(
                    agent="air_steam",
                    temperature_mode="specified",
                    temperature_c=t_c,
                    equivalence_ratio=er,
                    steam_to_biomass=sbr,
                ),
            )
            model_id = sim.model_id
            model_version = sim.model_version

            dn = sim.composition_dry_n2_free
            rows_out.append(
                ExperimentalComparisonRowOut(
                    row_index=idx,
                    biomass=bio,
                    temperature_c=round(t_c, 2),
                    equivalence_ratio=er,
                    steam_to_biomass=sbr,
                    hhv_mj_kg=hhv_val,
                    exp_h2_pct=float(rec["volH2 (%)"]),
                    sim_h2_pct=round(dn["H2"].value * 100.0, 3),
                    exp_co_pct=float(rec["volCO (%)"]),
                    sim_co_pct=round(dn["CO"].value * 100.0, 3),
                    exp_co2_pct=float(rec["volCO2 (%)"]),
                    sim_co2_pct=round(dn["CO2"].value * 100.0, 3),
                    exp_ch4_pct=float(rec["volCH4 (%)"]),
                    sim_ch4_pct=round(dn["CH4"].value * 100.0, 3),
                    exp_gas_yield=float(rec["GAS (m3/kg biom)"]),
                    sim_gas_yield=round(sim.gas_yield_dry_nm3_per_kg.value, 4),
                    sim_cge_lhv_pct=(
                        round(sim.cold_gas_efficiency_lhv.value * 100.0, 2)
                        if sim.cold_gas_efficiency_lhv is not None
                        else None
                    ),
                    mass_residual=sim.mass_residual_kg_per_kg,
                )
            )

    def _metric(label: str, unit: str, pairs: list[tuple[float, float]]) -> SpeciesMetricOut:
        n = len(pairs)
        diffs = [s - e for e, s in pairs]
        mae = sum(abs(d) for d in diffs) / n
        rmse = math.sqrt(sum(d * d for d in diffs) / n)
        bias = sum(diffs) / n
        return SpeciesMetricOut(
            species=label,
            unit=unit,
            n=n,
            mae=round(mae, 3),
            rmse=round(rmse, 3),
            mean_bias=round(bias, 3),
        )

    metrics = [
        _metric("H₂ (dry, N₂-free)", "mol%", [(r.exp_h2_pct, r.sim_h2_pct) for r in rows_out]),
        _metric("CO (dry, N₂-free)", "mol%", [(r.exp_co_pct, r.sim_co_pct) for r in rows_out]),
        _metric("CO₂ (dry, N₂-free)", "mol%", [(r.exp_co2_pct, r.sim_co2_pct) for r in rows_out]),
        _metric("CH₄ (dry, N₂-free)", "mol%", [(r.exp_ch4_pct, r.sim_ch4_pct) for r in rows_out]),
        _metric("Dry gas yield", "Nm³/kg", [(r.exp_gas_yield, r.sim_gas_yield) for r in rows_out]),
    ]

    return GasificationValidationOut(
        dataset_id="gil2022_gasification",
        title="Gil et al. (2022) — Experimental air–steam biomass gasification benchmark",
        citation="Gil et al. (2022), Experimental biomass gasification dataset, Zenodo 7358117.",
        doi="10.5281/zenodo.7358117",
        license="CC-BY-4.0",
        file_sha256=sha256,
        model_id=model_id,
        model_version=model_version,
        n_runs=len(rows_out),
        n_feedstocks=len(feedstocks),
        metrics=metrics,
        rows=rows_out,
        limitations=[
            "M4 is a 0-D thermodynamic Gibbs equilibrium model (infinite residence time, complete tar cracking).",
            "Thermodynamic equilibrium systematically under-predicts CH₄ and over-predicts H₂/CO "
            "compared to real fluidized/fixed-bed gasifiers because methane reforming and tar cracking "
            "are kinetically limited.",
            "Experimental values are read verbatim from "
            "data/validation/gil2022_gasification/data_GASIF_biomass.csv without modification.",
        ],
    )
