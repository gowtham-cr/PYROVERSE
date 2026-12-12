# Independent Experimental Validation Report — M4 0-D Equilibrium Gasification

- **Model:** `gasification.equilibrium.gibbs_0d` version `1.0.0` (`packages/pyroverse_sim/src/pyroverse_sim/gasification/equilibrium.py`)
- **Date:** 2026-12-05
- **Calibration status:** **Zero calibration.** All 30 experimental runs were evaluated directly with the unchanged Gibbs minimization model and published NASA Glenn thermodynamic data (`gri30.yaml`, verified against NIST-JANAF). No parameter was fitted or adjusted to the validation data.

---

## 1. Independent Experimental Dataset

| Field | Value |
|---|---|
| Dataset | Biomass properties and gasification results dataset (`data_GASIF_biomass.csv`) |
| Authors | M. V. Gil, K. M. Jablonka, S. García, C. Pevida, B. Smit (2022) |
| Primary DOI / URL | `doi:10.5281/zenodo.7358117` — https://zenodo.org/records/7358117 |
| License | CC BY 4.0 |
| Local file & SHA-256 | `data/validation/gil2022_gasification/data_GASIF_biomass.csv`, `9b55c3405675dd114814ec37f30f8caa9005b5c83a6ddcdfb7534f1f2b5242c0` (MD5 `17f4a5f06aa48141076319b57ffaa915`) |
| Scope | 30 laboratory steam-air gasification runs across 10 biomasses (`AS`, `CHE`, `CHET`, `CS`, `GP`, `OS`, `PCL`, `PIN`, `PINT`, `PKS`) |
| Operating conditions | `T` = 973, 1073, 1173 K (699.85–899.85 °C); `SR` (equivalence ratio ER) = 0.13 and 0.25; `SBR` (steam-to-biomass ratio) = 0.06–2.37 kg/kg; atmospheric pressure (101.325 kPa) |
| Feedstock basis | Proximate (`VM`, `FC`, `ash`) and ultimate (`C`, `H`, `N`, `S`, `O`) close to 100.00 wt% on dry basis (`db`); moisture (`MC`) as received; measured `HHVbiom` in MJ/kg `db` |
| Reported gas output | Dry, N₂-free syngas volume fractions: `volCO2 + volCO + volCH4 + volH2 = 100.00 vol%` |

---

## 2. Numerical Closure & Convergence

- **M1 characterization:** 30/30 feedstock records passed proximate and ultimate mass-closure checks (within default ±0.5 wt% tolerance).
- **M4 Gibbs minimization (`agent="air_steam"`, `temperature_mode="specified"`):** 30/30 runs converged cleanly with zero solver failures.
- **Largest Cantera post-check residual:** `4.55 × 10⁻¹³ kJ/mol`
- **Largest atom balance residual:** `1.05 × 10⁻¹¹` (relative)

---

## 3. Quantitative Comparison Against Experiment (All 30 Runs)

Dry, N₂-free syngas composition (vol%, normalized across `H2`, `CO`, `CO2`, `CH4`):

| Species | Experimental Mean (vol%) | M4 0-D Equilibrium Mean (vol%) | Bias (Pred − Obs, pp) | MAE (pp) | RMSE (pp) |
|---|---:|---:|---:|---:|---:|
| **H₂** | 32.24 | 53.72 | +21.48 | 21.48 | 22.02 |
| **CO** | 30.37 | 25.13 | −5.25 | 9.46 | 11.58 |
| **CO₂** | 27.94 | 21.14 | −6.81 | 8.42 | 10.28 |
| **CH₄** | 9.44 | 0.02 | −9.42 | 9.42 | 9.52 |

### Breakdown by Equivalence Ratio (`SR` / ER)

| ER | Runs | H₂ bias / MAE (pp) | CO bias / MAE (pp) | CO₂ bias / MAE (pp) | CH₄ bias / MAE (pp) |
|---:|---:|---:|---:|---:|---:|
| 0.13 | 15 | +21.4 / 21.4 | −1.8 / 8.0 | −9.8 / 10.1 | −9.8 / 9.8 |
| 0.25 | 15 | +21.6 / 21.6 | −8.7 / 10.9 | −3.8 / 6.7 | −9.1 / 9.1 |

### Representative Parametric Trend Check — Palm Kernel Shell (`PKS`, 899.85 °C, ER = 0.13)

| Run | SBR (kg/kg) | Obs H₂ / CO / CO₂ / CH₄ (vol%) | Eq H₂ / CO / CO₂ / CH₄ (vol%) | Trend agreement |
|---:|---:|---|---|---|
| #23 | 0.06 | 28.4 / 37.4 / 23.5 / 10.6 | 46.9 / 51.7 / 1.2 / 0.2 | H₂ rises, CO falls with SBR |
| #24 | 0.17 | 29.7 / 37.6 / 21.9 / 10.8 | 48.7 / 47.1 / 4.2 / 0.0 | H₂ rises, CO₂ rises with SBR |
| #25 | 0.52 | 34.8 / 35.0 / 21.0 / 9.2 | 52.3 / 36.9 / 10.8 / 0.0 | WGS shift direction matches |
| #10 | 1.22 | 35.5 / 34.1 / 20.7 / 9.6 | 55.2 / 26.8 / 18.0 / 0.0 | Magnitude limited by kinetics in lab |

---

## 4. Where the 0-D Equilibrium Model Fails and Why

This validation confirms the exact physical limitations documented in `docs/methodology/gasification-equilibrium.md` §7 and `docs/methodology/optimization.md` §17:

1. **Severe underprediction of CH₄ (`−9.42 pp` bias; `0.02%` predicted vs `9.44%` measured):** At 700–900 °C and 101.325 kPa, unconstrained thermodynamic equilibrium drives steam methane reforming (`CH₄ + H₂O ⇌ CO + 3 H₂`) nearly to completion. Real laboratory and downdraft reactors have finite gas residence time and do not reach methanation/reforming equilibrium, leaving 6.8–12.1 vol% CH₄ (and uncracked tars) in the product gas.
2. **Systematic overprediction of H₂ (`+21.48 pp` bias; `53.72%` vs `32.24%`) and complete carbon conversion (`X_C = 1.000`):** Converting kinetically trapped CH₄, tars, and unconverted char all the way to equilibrium shifts the dry N₂-free gas strongly toward H₂, especially at high SBR (`1.0–2.37`).
3. **Excessive water-gas shift sensitivity at low SBR (`0.06–0.17`):** Equilibrium predicts only `1.2–4.2 vol% CO₂` at 900 °C and low steam whereas experiments measure `21.9–23.5 vol% CO₂` due to finite-rate Boudouard (`C + CO₂ ⇌ 2 CO`) kinetics and reactor non-isothermality.

## 5. Engineering Interpretation

- `gasification.equilibrium.gibbs_0d 1.0.0` is **verified** as a numerically exact thermodynamic upper-bound calculator (closing mass, elements, and Gibbs optimality to `< 10⁻¹¹`), and **qualitatively reproduces** the directional effects of increasing steam-to-biomass ratio (higher H₂, lower CO) and equivalence ratio (higher CO₂, lower combustible gas fraction).
- It is **not** a reactor-calibrated predictor of experimental CH₄, tar, char slip, or exact syngas composition — predicting those quantitatively requires a future 1-D zone kinetic model. Every M4 simulation and M8 optimization output therefore remains explicitly labelled `"optimum of the equilibrium model; not experimentally validated as reactor set points"`.
