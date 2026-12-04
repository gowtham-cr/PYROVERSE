# MSD: Engineering calculation engine (M5)

| | |
|---|---|
| Status | **Implemented and verified, 2026-11-29 (v1.0.0)**, with the defaults D-EC-1 … D-EC-10 (§9) awaiting team confirmation. Verification: §10. The verification found and corrected an M3 defect (M3 MSD §12). |
| Milestone | M5, as defined by the project team on 2026-11-29: mass, element and energy balances across integrated process streams; stream mixing and enthalpy; unit and overall closure; warnings for missing or estimated properties (D-15) |
| Code | `packages/pyroverse_sim/src/pyroverse_sim/calc/` (physics); `backend/app/api/v1/calc.py`, `backend/app/services/calc.py` (API); `frontend/src/features/calc/` (interface) |
| Depends on | M1 characterization and heating value, M2 pyrolyzer, M3 flowsheet, M4 equilibrium gasifier, unchanged |

## 1. Purpose

Provide one engineering calculation layer that works on the **actual outputs** of the verified models:

1. Rebuild every process stream of a saved run as a list of components with property data.
2. Calculate each stream's mass, element flows (C, H, O, N, S and inert ash) and energy (chemical + sensible). This is done **independently** of the code that produced the stream.
3. Close mass, element and energy balances for each unit and for the whole process, against stated tolerances.
4. Mix gas streams and heat or cool them, with mass, element and energy conservation and a water-condensation guard.
5. Report every missing, estimated, user-supplied or excluded property by name. Nothing is estimated to fill a gap.

The engine adds no new correlations. It uses the property data the unit models already use, plus the IAPWS water vapour-pressure equation (§4.4) for the dew point.

## 2. Sources of stream data (D-EC-10)

A saved run is re-solved from its stored inputs with the current code. The engine then checks that the recomputed key outputs reproduce the stored outputs (relative 10⁻⁹). A mismatch, for example after a code change, is reported and fails the checks.

| Saved run | Re-solved as | Equivalence (verified in M3, §9.1 of its MSD) |
|---|---|---|
| M3 flowsheet | The same route and inputs | — |
| M4 gasification | Flowsheet route A with the run's inputs; per kg dry fuel when the run has no feed rate | Route A = direct M4 (rel. 10⁻⁹) |
| M2 pyrolysis | Flowsheet route B with the run's inputs | Route B = direct M2 (rel. 10⁻¹²) |
| M1 characterization | Supplies the feed properties of all of the above | — |

**Whole-database check (added 2026-12-04).** `backend/scripts/audit_runs.py` applies the same check to every stored run, read-only (a read-only transaction on PostgreSQL, rolled back at the end): pyrolysis, gasification and flowsheet runs through this audit; biomass characterizations by re-characterizing the stored inputs and comparing every stored numeric value (relative 10⁻⁹). It prints one line per run (reproduced, differs, error) and exits with status 1 if any run differs or cannot be re-solved. A run that no longer reproduces is reported, never changed. Run it after any model change and before and after a deployment. Tests: `backend/tests/test_run_audit.py`.

The engine takes each stream's **component flows and temperature** from the solved result. It takes the **component properties** from the run's own data: the M1 analysis and HHV, the M2 product data, M4 species and route C char data. It then recomputes elements and energy. Agreement with the energies reported by M3 is a cross-check between two independent implementations (§10).

## 3. Components

| Component | Elements | Energy at T (relative to combustion products at 25 °C) | Property method |
|---|---|---|---|
| Gas species H₂, CO, CO₂, CH₄, H₂O, N₂, O₂ | Formula | h(T) − c·h_CO₂(25 °C) − (h/2)·h_H₂O,liq(25 °C) | Of the producing model (§4.1) |
| C₂H₄, C₂H₆, C₃H₈ (M2 gas only) | Formula | As above | M2 method only (§4.1) |
| Graphite (M4 residue) | C | h_C(gr)(T) − h_CO₂(25 °C), NASA | M4 |
| Liquid water (feed moisture) | H, O | 0 at 25 °C; **unknown at any other temperature** (no liquid heat capacity in the engine) | — |
| Unreacted sulfur (M4 residue) | S | −ΔfH°(SO₂) = 296.81 kJ/mol (CODATA via NIST WebBook); sensible heat **excluded**, as in M3 | — |
| Pseudo-components: organic matter, unconverted feed, char, tar, ash | Measured analysis, or **unknown** | HHV + c_p·(T − 25 °C), or HHV + an entered enthalpy rise that is valid **only at its stated temperature** | — |

Pseudo-component properties:
- **Organic matter and unconverted feed:** the M1 ultimate analysis (daf) and HHV (daf), each with its provenance (measured or labelled estimate).
- **Char, tar and ash in pyrolysis products:** the M2 product data (user-supplied). Char and tar compositions are unknown unless route C char data were entered (D-PY-1, D-FS-1).
- **Ash:** inert, HHV 0, carried as the pseudo-element "ash". Its heat capacity is the entered value. In the M4 residue without an ash heat capacity, its sensible heat is **excluded**, as approved for M4; this is reported as an exclusion.

**At 25 °C** a component's sensible enthalpy is zero by definition, so no heat capacity is needed there.

## 4. Property methods and data

### 4.1 One method per producing model (D-EC-3)

| Method | Used for | Data |
|---|---|---|
| NASA | M4 streams (gasifying agent, syngas, residue); outlets of every engine operation | NASA Glenn polynomials shipped with Cantera 3.2 (`nasa_gas.yaml`, `nasa_condensed.yaml`), as in M4; ΔH_vap(25 °C) from CODATA |
| GRI | M2 product gas and water vapour | GRI-Mech 3.0 (`gri30.yaml`) sensible enthalpies; gross heats of combustion from CODATA ΔfH°(CO₂, g) and ΔfH°(H₂O, l), exactly as M2 computes them |

Each stream is evaluated with the method of the model that produced it, so each unit's energy check uses the same data as the unit model.

**Mixing or heating.** Every inlet is re-evaluated with the NASA method. For an inlet produced with another method, the difference is reported as a named line ("property-method difference") in the operation's energy account.

**Species outside the NASA set** (C₂H₄, C₂H₆, C₃H₈) cannot enter an operation. NASA Glenn and NIST disagree for C₃H₈: NASA Glenn's ΔfH° is −104.68 kJ/mol, against the NIST WebBook's −103.8 ± 0.59 kJ/mol (Prosen & Rossini 1945). No hydrocarbon above CH₄ has a verified NASA-method enthalpy in this engine.

**How close the two datasets are.** For the M4 species the two methods agree to better than 0.001 kJ/mol in formation enthalpy and at 375 °C. The exception is N₂ sensible enthalpy, which differs by 0.007 kJ/mol.

### 4.2 Sensible enthalpy and validity range (D-EC-4)

Gas-phase calculations are limited to **25–1200 °C**:
- The lower limit is the energy reference temperature.
- The upper limit is the M4 validity limit.

Verification of NASA Glenn H(T) − H(298.15 K) against NIST-JANAF (§10):

| Species | Agreement with JANAF |
|---|---|
| N₂, O₂, H₂O, CO, CO₂, H₂ | Within 0.03 kJ/mol to 1200 K and 0.09 kJ/mol to 1500 K |
| **CH₄** | Within 0.05 kJ/mol to 500 K; NASA is higher by 0.47 kJ/mol at 1000 K and by 0.87 kJ/mol at 1200 K |

The CH₄ deviation is a stated limitation. The same data and the same deviation are already part of M4.

### 4.3 Energy basis (D-EC-2)

Energy is measured relative to the complete-combustion products at 25 °C (CO₂ gas, liquid water, SO₂, N₂, O₂, ash). This is the same basis as M3: gross chemical energy (HHV) plus sensible and latent heat. Elements are conserved in every unit, so a unit's heat duty equals E_out − E_in on this basis.

### 4.4 Water dew point (D-EC-5)

**Vapour pressure equation.** IAPWS SR1-86(1992), *Revised Supplementary Release on Saturation Properties of Ordinary Water Substance*, Eq. (1):

ln(p/p_c) = (T_c/T)·(a₁τ + a₂τ^1.5 + a₃τ³ + a₄τ^3.5 + a₅τ⁴ + a₆τ^7.5), τ = 1 − T/T_c

- Constants: T_c = 647.096 K, p_c = 22.064 MPa.
- Coefficients: a₁ = −7.85951783, a₂ = 1.84408259, a₃ = −11.7866497, a₄ = 22.6807411, a₅ = −15.9618719, a₆ = 1.80122502.
- Valid 273.16 K ≤ T ≤ 647.096 K (Eq. 10).
- Constants, coefficients and the program-verification values of Table 1 were read from the release (iapws.org) on 2026-11-29.

**Dew point.** The temperature at which p_sat equals the water partial pressure y_H₂O·P (ideal gas), found by Brent's method.

**Guard.** The engine models no phase change. An operation whose inlet or outlet lies below its water dew point is refused, with the dew point stated. Tar condensation cannot be checked, because no tar vapour pressure is available. The engine warns about this whenever tar is present. M4 equilibrium gas contains no tar, and the engine warns that a real producer gas would.

### 4.5 Gas-stream properties

These apply to streams that consist only of gas species:
- molar flows;
- wet and dry mole fractions;
- normal volume at 0 °C and 101.325 kPa (the M4 definition);
- dry-gas HHV and LHV per Nm³;
- water dew point.

The engine's values for M4 syngas must equal M4's own outputs (§10).

## 5. Balances (D-EC-7, D-EC-8, D-EC-9)

**Elements:** C, H, O, N, S and the inert pseudo-element "ash". These are the elements M1 analyses report.

**Unit mass balance.** Residual = |m_in − m_out − Δclosure| / m_in, where Δclosure is the analysis-closure term:
- Δclosure is the change in mass not represented by any element (analysis closure ≠ 100 wt%, within the M1 tolerance).
- It is computed only when every component on both sides has a known composition (for example, a unit that converts by elements, such as the gasifier).
- It is reported, never normalised away.

**Unit element balance.** For each element, residual = |in − out| / m_in. It is computed only when every component on both sides has a known composition. Otherwise the element balance is reported as "not checkable" with the unknown components named.

**Element flows by difference.** When all components of unknown composition sit on one side of a unit, the engine reports their implied combined element flows, (known inlet) − (known outlet). Example: tar + char from the pyrolyzer. These are labelled "derived by balance, not measured". A negative implied flow beyond tolerance flags an **inconsistency** between the entered product data and the feed analysis. It is reported as a consistency finding, separate from the closure checks.

**Unit energy balance.** Residual = |E_in + Q + ΣA − E_out| / E_ref.
- Q is the heat duty computed by the unit model itself.
- A are named adjustments, shown in the result. M4's duty excludes the oxidation energy of unreacted sulfur (S is not in the M4 species set). For every gasifier, whether in an M3 or an M4 run, Q is M4's own duty and the sulfur term n_S·296.81 kJ/mol is shown as an adjustment. M3 reports the sum of the two as its gasifier heat (M3 MSD §3).
- It is not checkable when any stream energy or Q is unknown; the missing properties are listed.

**Overall balance.** Taken over the boundary streams (those entering from or leaving to outside the units):
- Mass: in − out − ΣΔclosure.
- Each element.
- Energy: E_in + ΣQ + ΣA − E_out.

**Tolerances (D-FS-7, unchanged).**
- Mass and elements: 10⁻⁸ relative to the inlet mass.
- Energy: 10⁻⁶ relative to E_ref. E_ref is the chemical energy (HHV part) of all boundary inlets; for an operation it is the total inlet energy.

**Cross-check against M3.** For every stream, the engine energy is compared with the energy M3 reports. The difference must be within 10⁻⁹ of E_ref.

## 6. Operations

| Operation | Inputs | Result |
|---|---|---|
| Mixer, adiabatic | 1–6 gas streams from saved runs, outlet pressure ≤ the lowest inlet pressure | Outlet T by Brent on H_out(T) = ΣH_in within 25–1200 °C; composition and gas properties; balances |
| Mixer at a set T | As above plus T_out | Heat duty Q = H_out(T_out) − ΣH_in |
| Heater/cooler | One gas stream and T_out | Q = H(T_out) − H(T_in) |

**Refusals.** Each is a field error that names the cause:
- an inlet containing a component without a temperature-dependent enthalpy (tar, char, liquid water, sulfur, a C₂/C₃ hydrocarbon);
- an inlet or outlet below its water dew point;
- an outlet outside 25–1200 °C.

Pressure enters only through the dew point, because ideal-gas enthalpy does not depend on pressure.

## 7. Interface

A new **Engineering calculations** page (ENG-05, Process group) in the existing design:

1. **Balance audit.** Choose a saved pyrolysis, gasification or flowsheet run. The page shows:
   - the reproduction check;
   - overall closure readouts;
   - an element balance table (overall and per unit);
   - the energy account per unit (E_in, E_out, Q, adjustments, residual);
   - element flows by difference;
   - stream properties (mass, elements, chemical and sensible energy, gas properties, dew point, the M3 cross-check);
   - property warnings grouped as missing, estimated, user-supplied and excluded.
2. **Stream operation.** Choose gas streams from saved runs, then mix them (adiabatic or at a set temperature) or heat or cool one stream. The page shows the outlet, the duty, the balances and the warnings.

Results are recalculated from the saved runs on request and are not stored as new runs.

## 8. Assumptions

1. Ideal-gas mixtures; enthalpy independent of pressure.
2. No phase change in any engine operation (refused below the dew point).
3. Each stream is evaluated with the property method of the model that produced it (D-EC-3).
4. Unit heat duties are taken from the unit models; the engine checks them and does not replace them.
5. Every limitation of M1–M4 carries over.

## 9. Defaults (awaiting team confirmation)

| ID | Default |
|---|---|
| D-EC-1 | Scope as in §1. M5 is the engineering calculation engine, as defined by the team on 2026-11-29. The visualization engine and multi-run comparison, previously listed as M5 in architecture §11, need a milestone (D-15) |
| D-EC-2 | Energy basis: combustion products at 25 °C (§4.3) |
| D-EC-3 | Property method of the producing model; operations in NASA, with method differences reported (§4.1) |
| D-EC-4 | Gas-phase validity 25–1200 °C; CH₄ deviation from JANAF stated (§4.2) |
| D-EC-5 | No phase change; operations below the water dew point refused; IAPWS SR1-86 vapour pressure (§4.4) |
| D-EC-6 | Missing properties are never estimated. Exclusions inherited from approved unit models (M4 ash without c_p; sulfur sensible heat) are reported as exclusions |
| D-EC-7 | Elements C, H, O, N, S and inert ash |
| D-EC-8 | Element flows by difference, labelled derived, with inconsistency flags (§5) |
| D-EC-9 | Tolerances as D-FS-7 (§5) |
| D-EC-10 | Saved runs re-solved from stored inputs and checked against the stored outputs (§2) |

## 10. Verification

All checks below are **code verification**: the engine reproduces the unit models' outputs and closes their balances. None of them is experimental validation (D-7).

### 10.1 Property data against primary references

| Check | Result |
|---|---|
| IAPWS SR1-86 Table 1: p_sat at 273.16 K, 373.1243 K and 647.096 K | 611.657 Pa, 101 325 Pa and 22.064 MPa reproduced (rel. 10⁻⁶) |
| Dew point inverts the vapour pressure | At 101.325 kPa: 99.9743 °C (Table 1 normal boiling point, within 10⁻⁴ K) |
| NASA Glenn H(T) − H(298.15 K) against NIST-JANAF, 300–1500 K | N₂, O₂, H₂O, CO, CO₂, H₂ within 0.03 kJ/mol up to 1200 K and 0.09 kJ/mol up to 1500 K. CH₄ within 0.05 kJ/mol up to 500 K; +0.47 kJ/mol at 1000 K and +0.87 kJ/mol at 1200 K (stated in §4.2) |
| Adiabatic mixing of equal molar flows of N₂ at 400 K and 600 K | Within 0.3 K of the JANAF-interpolated 500.72 K |

### 10.2 Reproduction of the actual model outputs

**Physics tests:** `packages/pyroverse_sim/tests/verification/test_calc_engine.py`, 34 tests. Coconut-shell feed; product and char data are test inputs.

| Check | Result |
|---|---|
| Engine stream energies vs M3's reported energies, routes A, B, C, D and D-steam | Every stream ≤ 10⁻⁹ of E_ref (worst 2.4·10⁻¹¹) |
| Unit and overall balances, all routes | Mass ≤ 2·10⁻¹⁴, elements ≤ 1.5·10⁻¹³, energy ≤ 1.1·10⁻¹²; checks pass; data consistent |
| Gasifier | Each of C, H, O, N, S and ash closes (≤ 1.5·10⁻¹³). Sulfur term matches n_S·296.81 kJ/mol (rel. 10⁻⁹). Analysis closure −0.046 kg/h reported |
| Engine gas properties vs M4 outputs (dry composition, LHV, HHV, dry gas yield) | Equal to M4's reported values (abs. 10⁻¹⁰; M4 rounds to 10 decimals) |
| M4 run without feed rate; M4 run on a dry basis | Audited per kg dry fuel with its moisture; the syngas flow equals M4's (rel. 10⁻⁹) |
| M2 run as route B | Char flow and heat duty equal M2's (rel. 10⁻¹²). A gas containing C₃H₈ closes with the M2 property method |
| Element flows by difference, route C | Tar composition derived. The implied elements equal the tar mass less the consumed analysis closure (rel. 10⁻⁹) |
| Inconsistent product data (gas holding more O than the feed) | Negative implied O flagged; the audit reports "inconsistent" |
| Missing product data | Energy not checkable; tar HHV and gas composition named as missing; nothing estimated |
| Estimated HHV (Channiwala & Parikh) and inherited exclusions | Listed as estimated, and ash/sulfur sensible heat as excluded |
| Mixer and cooler | Mass, elements and energy conserved (≤ 10⁻¹²). Mixing two identical streams returns their temperature. The cooler duty equals the species enthalpy change computed directly from NASA data (rel. 10⁻¹²) |
| Refusals | Tar-containing stream, outlet below the dew point, outlet pressure above the inlet, temperature outside 25–1200 °C, a single stream to the mixer: each refused at its field |
| GRI-method inlet | Re-evaluated with NASA data; the difference is reported (< 0.1 %) |

**Backend:** `backend/tests/test_calc.py`, 11 tests.
- Audits of saved flowsheet runs (routes A–D), M4 runs (with and without a feed rate) and M2 runs, each reproducing the stored outputs.
- Per-element gasifier balances; tar and char by difference.
- Missing data listed, not estimated.
- Refusal of characterization or unknown runs.
- Mixing and cooling streams of saved runs.
- Operation refusals at the field.

**Frontend:** `frontend/src/features/calc/CalculationsPage.test.tsx`, 4 tests.
- The operation request rules.
- The audit view: element balance, flows by difference, property warnings.
- Mixing streams of two runs.
- A backend refusal shown at the field.

**Totals after M5:** physics 232, backend 121, frontend 78 tests, all passing. `ruff check` and the TypeScript check are clean.

### 10.3 Browser workflow on the running stack (2026-11-29, code `7761e4e-dirty`)

**Feed:** sugarcane bagasse, Nunes et al. (2021) library record, with the Channiwala & Parikh HHV estimate.

**Saved runs created for the workflow:**
- flowsheet route C (product and char data are **test inputs**, run named TEST);
- M4 air gasification (ER 0.3, 800 °C) and steam gasification (S/B 0.5, 850 °C), each at 100 kg/h;
- M2 pyrolysis without product data.

| Check | Result |
|---|---|
| Navigation and run list | The page is listed in the sidebar; only pyrolysis, gasification and flowsheet runs are offered |
| Route C audit | Checks pass, stored run reproduced, data consistent; overall mass 1.1·10⁻¹⁴, energy 2.4·10⁻¹⁴ |
| Route C tar by difference (derived from test data) | C 16.67, H 5.31, O 26.12, N 0.49 kg/h |
| Route C gasifier | Elements 6.8·10⁻¹⁴, energy 1.8·10⁻¹³; engine vs flowsheet stream energies ≤ 1.1·10⁻¹¹ |
| Property warnings | User-supplied product data and the estimated HHV listed |
| M4 air run audit | Stored composition, LHV (6.0243778542 MJ/Nm³), yield and duty reproduced; C, H, O, N, S, ash table shown |
| M2 run without product data | Energy not checkable; 16 missing items listed; nothing estimated |
| Adiabatic mixing of the air and steam syngas | 822.78 °C, equal to the API and between the inlets (800 and 850 °C); mass and elements exact, energy 1.8·10⁻¹⁶. ΣE_in 1262.124 kW = E_out |
| Cooling the steam syngas to 200 °C | Q = −58.232 kW, equal to the API; dew point 48.16 °C |
| Cooling to 43 °C | Refused at the field: below the 48.16 °C dew point |
| Browser console | No errors |
| Regression (M3 changed) | M1 21/21, heating value 14/14, M2 13/13, M4 11/11, M3 12/12 browser checks pass. Dry-basis route A now closes on the live stack (mass residual 1.9·10⁻¹⁴) |

Screenshots are in `reports/2026-11-29_m5_calc_verification/` (kept out of version control).

## 11. Limitations

- **Unknown compositions remain unknown.** Without measured product compositions (D-PY-1), char and tar element flows are unknown; the engine can only give their combined flows by difference.
- **No phase change.** Operations below the water dew point are refused, and tar condensation cannot be checked.
- **CH₄ enthalpy** deviates from JANAF above 500 K (§4.2). C₂H₆ and C₃H₈ are not available in operations.
- **Liquid water** is supported only at 25 °C.
- **No experimental validation (D-7).** The verification shows the engine reproduces and closes the unit models' balances, not that any balance matches a real plant.
