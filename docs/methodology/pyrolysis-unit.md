# MSD: Pyrolyzer unit with energy closure (M2)

| | |
|---|---|
| Status | **Implemented 2026-11-29 (v1.0.0).** The project team approved the recommended options of D-PY-1 … D-PY-6 on 2026-11-29 (§9). Primary kinetics verified against the original source (§3). |
| Milestone | M2 |
| Code location | `packages/pyroverse_sim/src/pyroverse_sim/pyrolysis/` (`kinetics.py`, `thermo.py`, `unit.py`); tests `packages/pyroverse_sim/tests/verification/test_pyrolysis.py`, `backend/tests/test_pyrolysis.py` |
| Model IDs | `pyrolysis.unit.isothermal_particle` 1.0.0 · kinetic set `pyrolysis.kinetics.thurner_mann_1980` 1.0.0 |
| Depends on | M1 characterization ([biomass-definitional.md](biomass-definitional.md)) and heating value ([biomass-heating-value.md](biomass-heating-value.md), interface §10.2) |
| Architecture | [architecture.md](../architecture.md) §3.2; decisions D-4 and D-5 are settled for v1 by D-12 in [decisions.md](../decisions.md) |

## 1. Purpose

Calculate, for a characterized biomass feed and stated operating conditions, the yields of gas, tar (condensable primary volatiles) and char, and the heat that the pyrolyzer must supply, with mass and energy balances that close and with every number's provenance shown. Serves the SRS pyrolysis requirements and supplies the upstream streams for the gasifier (M3/M4).

## 2. Scope of M2 v1

| In v1 | Later (separate MSDs) |
|---|---|
| Primary decomposition wood → gas, tar, char by three parallel first-order reactions (§3) | Component-based schemes (CRECK; cellulose/hemicellulose/lignin) |
| Isothermal, kinetically controlled particles (thermally thin) at the reactor temperature, for a stated residence time | Particle heat-transfer models (Biot/pyrolysis-number regimes), heating-rate histories |
| Batch (time-resolved) and continuous steady state with a residence time | Fluidized-bed hydrodynamics, residence-time distributions |
| Mass balance (total and by element) and energy balance with heat demand | Transient reactor dynamics |
| Drying of the feed moisture | Secondary tar cracking — **only if D-PY-3 approves a verified source** |

## 3. Primary kinetics — verified source

**Source K1.** F. Thurner, U. Mann and S. R. Beck, *Kinetic investigation of wood pyrolysis*, Texas Tech University, report prepared for the U.S. Department of Energy (Fuels from Biomass Systems Branch), June 1980. OSTI ID 6809951, full text at https://www.osti.gov/servlets/purl/6809951. The values below were read from the scanned report (Table 2, report page 40). The authors' journal paper is F. Thurner and U. Mann, *Ind. Eng. Chem. Process Des. Dev.* 20 (1981) 482–488, doi:10.1021/i200014a015 (paywalled, not read).

Scheme (three parallel first-order reactions, rate constants k = A·exp(−E/RT)):

```
wood --k1--> gas        wood --k2--> tar        wood --k3--> char
```

| Reaction | A as printed (min⁻¹) | A (s⁻¹) = printed / 60 | E (kJ/mol) | 90 % confidence interval of E (kJ/mol) |
|---|---|---|---|---|
| k1, wood → gas | 8.607 × 10⁵ | 1.434 × 10⁴ | 88.6 | ± 23.1 |
| k2, wood → tar | 2.475 × 10⁸ | 4.125 × 10⁶ | 112.7 | ± 29.8 |
| k3, wood → char | 4.426 × 10⁷ | 7.377 × 10⁵ | 106.5 | ± 27.2 |
| k1 + k2 (volatiles) | 1.039 × 10⁸ | 1.732 × 10⁶ | 106.5 | ± 27.4 |

Experimental basis stated in the report: Missouri oak sawdust, dried at 120 °C, surface-average particle size 0.840 mm; 300–400 °C, atmospheric pressure, nitrogen; parameters fitted at seven temperatures between 325 and 385 °C using data between 3 and 10 min to exclude secondary reactions; chemical reaction rate-controlling below 450 °C for particles smaller than 2 mm. Residue mass fraction at complete conversion: mean 0.299, standard deviation 0.028.

**Consistency check (independent of the fit).** The char fraction at complete conversion of the scheme is k3/(k1 + k2 + k3). With Table 2 it is 0.3013 at 325 °C, 0.3026 at 355 °C and 0.3018 at 385 °C, within the reported 0.299 ± 0.028. This becomes a literature-reproduction test (§8).

**Validity.** The parameters are fitted at 325–385 °C. Typical slow-pyrolysis and fast-pyrolysis reactors run at 400–600 °C, outside that range (D-PY-2).

## 4. Governing equations

Mass fractions relative to the initial dry, ash-free reactive mass, isothermal temperature T, time t:

```
dw_W/dt = −(k1 + k2 + k3)·w_W                                  (PY-1)
dw_i/dt =  k_i·w_W          for i = gas (1), tar (2), char (3)  (PY-2)

Analytical solution for constant T (w_W(0) = 1):
w_W(t) = exp(−k·t),   w_i(t) = (k_i / k)·(1 − exp(−k·t)),   k = k1 + k2 + k3      (PY-3)
```

PY-3 will be the verification reference for the numerical solver (`scipy.integrate.solve_ivp`, BDF), which is needed once temperature varies or secondary reactions are added. Ash passes through unchanged and is reported with the char; moisture leaves as water vapour in the drying step.

## 5. Energy balance (implemented)

Reference state 25 °C and the CODATA standard state, consistent with the heating-value MSD. A positive heat is heat the reactor must supply. Feed enters at 25 °C; all products leave at the final temperature T.

```
Q_total = Q_drying + Q_reaction,25 + Q_sensible                                         (PY-4)

Q_drying       = m_water·[Δh_vap(25 °C) + h_H2O,g(T) − h_H2O,g(25 °C)]                  (PY-5)
Q_reaction,25  = Σ_products m_i·HHV_i − m_converted·HHV_feed,daf                        (PY-6)
Q_sensible     = m_gas·Δh_gas(25 °C → T) + m_solid·c_p,solid·(T − 25) + m_tar·Δh_tar     (PY-7)
```

- **PY-6 (Hess's law).** Each stream's enthalpy of formation equals its gross heating value plus the formation enthalpies of its complete-combustion products (heating-value MSD HV-11). When the products contain exactly the converted feed's elements, the combustion-product terms cancel, leaving PY-6. It is verified on methane decomposition, CH₄ → C + 2 H₂, which PY-6 reproduces as 74.6 kJ/mol = −ΔfH°(CH₄) (NIST). The element balance itself is not checked in v1, because product elemental compositions are not entered; this is stated with every result.
- **HHV_feed,daf** is the constant-pressure gross value from the heating-value model. If it is a Channiwala–Parikh estimate, the reaction heat and the total are labelled `estimated_correlation`.
- **Gas.** HHV and sensible enthalpy from the entered composition, using GRI-Mech 3.0 species data in Cantera (`gri30.yaml`). Its 298.15 K formation enthalpies for CO, CO₂, CH₄, C₂H₄, C₂H₆, C₃H₈ and H₂O agree with the NIST WebBook values within the stated uncertainties (tested). Combustion products use the CODATA values for CO₂(g) and H₂O(l).
- **Water vapour** sensible enthalpy from the same data. A sanity bound is tested: mean c_p between 1.86 and 2.0 kJ/(kg K) for 25–355 °C.
- **Char, tar and solid properties** are user inputs (D-PY-1, D-PY-4): char HHV (per kg ash-free char), tar HHV (per kg of condensate, reaction water included), mean solid-residue c_p (char, ash and unconverted feed), and the tar's enthalpy rise from liquid at 25 °C to vapour at T. When any is missing, the affected terms and the total are **not reported** and the missing items are listed. Nothing is estimated.

## 6. Inputs and outputs

Inputs: a saved biomass characterization run (re-characterized with the current model, including its heating value); temperature programme (initial temperature, final temperature, heating rate, hold time); feed rate (kg/h, as-received or dry); pressure; particle size; optional measured product data (gas composition, char and tar HHV, solid c_p, tar enthalpy rise). A carrier gas is not modelled in v1.
Outputs: mass fractions of unconverted feed, gas, tar and char versus time (201 points) with the temperature; final yields (kg/kg daf) and stream flows (kg/h); mass-balance residual; energy balance terms (kW) and the reaction heat per kg converted (MJ/kg); the share of the conversion that happened outside the fitted temperature range; the kinetic parameter set with its source; warnings and assumptions. Every value carries its provenance.

## 7. Limitations

- Kinetic "tar" is the primary condensable volatile fraction, not a measured bio-oil yield; the UI must not call it bio-oil yield.
- One kinetic set from one oak-sawdust study; feedstock-specific kinetics are not available for the M1 library feedstocks.
- Secondary reactions of the tar are not in the scheme: the source excluded them by fitting only 3–10 min data, because tar condensed in its reactor decomposed at longer times. Where secondary reactions matter (higher temperatures, longer vapour residence times), v1 will over-predict tar (D-PY-3).
- Isothermal, thermally thin particles only.

## 8. Verification and validation plan

- Verification: PY-3 against the ODE solver (relative error below 10⁻⁸); mass conservation Σw = 1 at every time; unit conversion of A (min⁻¹ → s⁻¹); element and energy balance residuals below stated tolerances.
- Literature reproduction: char fraction at complete conversion against K1 (0.299 ± 0.028), and the composition–time curves of K1 (report Figures 15–16) at 369 and 392 °C, digitised with the digitisation recorded.
- Experimental validation: independent published pyrolysis yield data (not used for any fit), chosen under D-PY-5.

## 9. Decisions (approved 2026-11-29)

| ID | Decision | Options | Recommendation |
|---|---|---|---|
| D-PY-1 | Product composition model for the energy and element balances (architecture D-4) | (a) Neves et al. (2011) empirical correlations, after verification from the paper; (b) user-supplied or literature-measured product compositions; (c) element balance with gas composition from a cited experiment and tar by difference | (b) for v1, with (c) as an option: no unverified correlation; (a) only if the paper's equations can be verified |
| D-PY-2 | Use of the kinetics outside 325–385 °C | Refuse; allow with a validity warning; add further verified parameter sets | Allow up to 450 °C with a warning (the source states kinetic control below 450 °C); refuse above until a verified high-temperature set is added |
| D-PY-3 | Secondary tar cracking | Omit in v1; add after a source is verified (e.g. Liden et al. 1988 or Boroson et al. 1989 — not yet read) | Omit in v1 and state the limitation |
| D-PY-4 | Heat capacities of biomass and char, and the char/tar heating values | Published correlations (to be verified); user input | Verify a published correlation before implementation; until then user input |
| D-PY-5 | Experimental validation dataset | To be selected from open publications with yields at stated temperature and residence time | Team to approve the candidate list |
| D-PY-6 | Reactor types in v1 (architecture D-5) | Batch / continuous stirred, fixed bed, fluidized bed | Batch and continuous (ideal, isothermal) only |

**Approved 2026-11-29** by the project team: the recommended option of every row is implemented. In v1 this means (1) product data are user-supplied, (2) final temperatures are refused below 300 °C and above 450 °C and warned outside 325–385 °C, (3) no secondary tar cracking, (4) heat capacities and the tar enthalpy rise are user input, (5) the validation dataset is still to be selected, and (6) operation is ideal batch or continuous, with every particle following the stated temperature programme.

## 10. Implementation status

Implemented in v1.0.0: kinetics along a heating ramp and hold (BDF solver, verified against the exact isothermal solution and against independent quadrature for a linear ramp); mass balance; energy balance PY-4 … PY-7; API `POST /api/v1/pyrolysis/simulate` and saved runs `POST /api/v1/runs/pyrolysis`; Pyrolysis workspace (inputs, yield–time chart, balances, validity, kinetic source) and run report.

v1.0.1 (2026-12-04): every run's assumptions state the material the kinetic set was measured on (Missouri oak sawdust) and that rates for other feedstocks are extrapolated (§7). No numerical change: stored v1.0.0 runs reproduce unchanged.

Still open: literature reproduction of the source's composition–time curves (report Figures 15–16, needs digitising); the independent validation dataset (D-PY-5); secondary tar cracking and heat-capacity correlations once verified sources are chosen (D-PY-3, D-PY-4); element balances once product compositions are entered.
