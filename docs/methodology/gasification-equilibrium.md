# MSD: Gasification — 0-D thermodynamic equilibrium (M4 v1)

| | |
|---|---|
| Status | **Implemented and verified 2026-11-29 (v1.0.0)** on the project team's instruction to build an initial equilibrium model: automated tests and a browser workflow against the running stack (§8). The choices in §10 are applied as defaults and await team confirmation. No experimental validation is claimed. The 1-D zone model, reformer and scale-up parts of M4 are not started. |
| Milestone | M4 (baseline; the 1-D downdraft zone model follows) |
| Code location | `packages/pyroverse_sim/src/pyroverse_sim/gasification/equilibrium.py`; tests `packages/pyroverse_sim/tests/verification/test_gasification.py`, `backend/tests/test_gasification.py` |
| Model ID | `gasification.equilibrium.gibbs_0d` 1.0.0 |
| Depends on | M1 characterization and heating value ([biomass-heating-value.md](biomass-heating-value.md), HV-11 for the feed enthalpy); M0 Cantera spike ([../../spikes/cantera/README.md](../../spikes/cantera/README.md)) |

## 1. Purpose

Predict the equilibrium syngas of a characterized biomass gasified with air, oxygen, steam or air + steam at a stated or adiabatic temperature. Outputs: composition (H₂, CO, CO₂, CH₄, H₂O, N₂, O₂), solid carbon, gas yield, heating value, carbon conversion, cold gas efficiency, heat duty, and mass, element and energy balance checks. Equilibrium is the limit a reactor approaches at long residence time with perfect mixing. It serves as the baseline against which the kinetic 1-D zone model and experimental data will be compared.

## 2. Method

Gibbs-energy minimum at fixed T and P over one ideal-gas phase (H₂, CO, CO₂, CH₄, H₂O, N₂, O₂) and pure solid carbon (graphite). The element amounts (C, H, O, N) come from the feed, its moisture and the gasifying agent.

The M0 spike established the usage rules: NASA species data bundled with Cantera; graphite with a constant-volume equation of state (2.26 g/cm³), without which its chemical potential is about 16 kJ/mol wrong; and a post-check of every state.

**Solver.** The spike's multiphase `gibbs` solver did not converge for a carbon-rich feed (ER 0.12) at 26 temperatures between 830 and 995 °C. v1 therefore uses a two-step method that gives the same Gibbs minimum:

1. Equilibrate the gas phase with all carbon in it, using Cantera's element-potential solver. If the carbon potential λ_C = 2 μ_CO − μ_CO₂ is not above μ_C(gr), solid carbon is not stable and this is the answer.
2. Otherwise, find by Brent's method the amount of solid carbon for which the remaining gas has λ_C = μ_C(gr). This is the stability condition of a pure solid phase.

The method agrees with the multiphase solver wherever that converges (relative 10⁻⁶, five conditions tested). It converges at all 121 temperatures of a 600–1200 °C sweep across the carbon boundary.

**Post-check (every state).** All gas chemical potentials (and graphite's, when present) must equal Σ a_ke·λ_e within 10⁻⁶ kJ/mol. With no graphite, the carbon activity must not exceed 1. The relative element residual must be below 10⁻⁹. A state that fails is rejected and no result is reported.

## 3. Thermodynamic data and verification

Reference: NIST-JANAF Thermochemical Tables (Chase 1998), tables C-093 (CO), C-095 (CO₂), H-064 (H₂O), C-067 (CH₄). Values copied unchanged into `tests/verification/data/janaf_gasification.csv` for 298.15–1600 K. Criterion (as in the M0 spike): reaction ΔrG° and ΔrH° within 2 kJ/mol, after converting Cantera's 1 atm reference pressure to JANAF's 1 bar.

| Reaction | ΔrG°, 800–1600 K | ΔrH°, 800–1500 K | ΔrH° at 1600 K |
|---|---|---|---|
| Water–gas shift | ≤ 0.04 kJ/mol | ≤ 0.07 | 0.10 |
| Steam reforming | ≤ 0.35 | ≤ 1.98 | **2.37 (fails)** |
| Boudouard | ≤ 0.25 | ≤ 0.03 | 0.02 |
| Methanation | ≤ 0.54 | ≤ 1.92 | **2.29 (fails)** |

**Temperature range of the model: 600–1200 °C (873–1473 K)**, inside the interval where every check passes. Above that, the methane reaction enthalpies of the NASA data drift from JANAF. Equilibrium constants recovered from computed compositions match JANAF for water–gas shift (1000, 1200 K) and for Boudouard and methanation with solid carbon present (1000 K).

## 4. Equations

Per kg of dry fuel; X_db in wt% from the M1 dry-basis ultimate analysis; molar masses IUPAC as in M1.

```
n_X        = 10 · X_db / M_X                                         mol/kg dry fuel, X = C, H, O, N
n_O2,st    = n_C + n_H/4 − n_O/2                                     stoichiometric O2 (C, H; fuel O credited)
n_O2       = ER · n_O2,st          n_N2 = n_O2 · 0.79/0.21 (air)     oxidant supplied
n_steam    = 1000 · S/B / M_H2O                                      steam supplied (S/B per kg dry fuel)
n_water    = 1000 · M_ar/(100 − M_ar) / M_H2O                        feed moisture
Elements:  C = n_C,  H = n_H + 2(n_water + n_steam),  O = n_O + n_water + n_steam + 2 n_O2,  N = n_N + 2 n_N2
```

Energy balance (reference elements at 25 °C):

```
H_in   = (1 − A_db/100)·HHV_p,gr,daf·1000 + n_C·h°(CO2) + (n_H/2)·h°(H2O,l)        organic matter (HV-11, S term omitted)
       + n_water·h°(H2O,l) + n_O2·h_O2(T_agent) + n_N2·h_N2(T_agent) + n_steam·h_H2O(g)(T_steam)
H_out  = Σ n_i·h_i(T) (gas) + n_C(gr)·h_C(gr)(T) + m_ash·c_p,ash·(T − 25)             ash term only if c_p is given
Q      = H_out − H_in                     heat to supply (+) or remove (−) to hold T; adiabatic mode solves Q(T) = 0
```

Gas properties and efficiencies:

```
Dry gas yield       V = (n_gas − n_H2O) · R·273.15 / 101325                  Nm³/kg dry fuel (ideal gas)
Gas LHV (HHV)       Σ n_i·LHV_i (HHV_i) / V, i = H2, CO, CH4; heats of combustion at 25 °C from the same NASA data
Carbon conversion   1 − n_C(gr)/n_C
CGE_LHV             Σ n_i·LHV_i / (LHV_p,ar · (1 + M_ar/(100 − M_ar)))       fuel energy per kg dry fuel, as-received LHV
CGE_HHV             Σ n_i·HHV_i / HHV_p,db
```

When the feed HHV is the Channiwala–Parikh estimate, Q, the adiabatic temperature and both efficiencies are labelled `estimated_correlation`.

## 5. Inputs and outputs

Inputs: a saved biomass characterization run (needs an ultimate analysis; the HHV is needed for energy results); agent (air, oxygen, steam, air + steam); ER (0 < ER < 1) for air and oxygen; S/B (0–5 kg/kg dry) and steam temperature (100–1000 °C) for steam; temperature mode (specified 600–1200 °C, or adiabatic); pressure (50–3000 kPa); agent inlet temperature; optional feed rate (kg/h, as-received or dry); optional ash heat capacity.

Outputs: temperature; wet, dry and dry N₂-free mole fractions; solid carbon; gas yield; dry-gas LHV and HHV; carbon conversion; cold gas efficiency (LHV and HHV); heat duty (MJ/kg dry fuel and kW); flows; mass in/out/residual; element residual; post-check value; equilibrium composition and carbon conversion versus temperature (600–1200 °C, same feed and agent); warnings, assumptions and the items still missing.

## 6. Assumptions

1. Thermodynamic equilibrium at the stated T and P (perfect mixing, infinite residence time); ideal-gas mixture.
2. Products limited to the seven gas species and graphite. No tar, higher hydrocarbons, NH₃, HCN, H₂S or COS.
3. Fuel nitrogen leaves as N₂. Ash is inert. Sulfur is not modelled: it is carried as an inert stream, with a warning giving its maximum effect on the heat duty.
4. Air is 21 mol% O₂ and 79 mol% N₂, with argon lumped with N₂.
5. The feed enters at 25 °C with liquid moisture. The oxidant enters at the agent temperature, and steam as an ideal gas at the steam temperature.
6. Adiabatic mode assumes no heat loss.

## 7. Validity and limitations

- Temperature 600–1200 °C (§3). Values outside it are refused, not extrapolated.
- Real gasifiers deviate from equilibrium, most strongly at lower temperatures and short residence times: they produce more CH₄, tar and char. Results are an idealised limit and are labelled so in the interface.
- Ash sensible heat is excluded unless an ash heat capacity is entered. The warning states how much each 1 kJ/(kg K) would add.
- A cold gas efficiency above 1 is possible when heat is supplied from outside (allothermal steam gasification); it is explained in the result.

## 8. Verification (implemented tests)

- **Data:** ΔrG° (800–1600 K) and ΔrH° (800–1500 K) against JANAF; a test documenting the 1600 K enthalpy deviation that sets the limit.
- **States:** element balance and post-check at 600–1200 °C; water–gas shift, Boudouard and methanation constants against JANAF.
- **Solver:** robustness over 121 temperatures across the carbon boundary; agreement with the multiphase `gibbs` solver.
- **Energy balance:** the adiabatic temperature for a methane feed agrees with Cantera's own HP equilibrium of CH₄ + air within 0.5 K, an independent algorithm.
- **Heats of combustion:** against CODATA values (H₂, CO).
- **Balances and behaviour:** compositions sum to 1; mass residual below 10⁻⁸ kg/kg; steam gasification is endothermic; carbon conversion rises with temperature; estimates are labelled; invalid inputs give field errors.

### 8.1 Results (2026-11-29)

| Check | Result |
|---|---|
| Physics tests (`test_gasification.py`) | 83 passed |
| API tests (`backend/tests/test_gasification.py`) | 14 passed |
| Frontend tests (gasification page and request) | 4 passed |
| Browser workflow on the rebuilt stack | 11/11 |

The browser workflow uses the bagasse library record (Nunes et al. 2021) with the opt-in HHV estimate:
- **Air, ER 0.3, 800 °C:** H₂ 24.0 mol% dry, gas LHV 6.02 MJ/Nm³, cold gas efficiency 85.1 %, all identical to the API. Mass residual 2.4·10⁻¹³ kg/kg, element residual 2.2·10⁻¹³, post-check 2.8·10⁻¹³ kJ/mol.
- **Adiabatic, ER 0.3:** 736.6 °C with zero heat duty.
- **Steam, S/B 0.5, 800 °C:** heat duty +5.80 MJ/kg dry fuel; the cold gas efficiency of 118.7 % is explained in the result.
- **1300 °C:** refused at the field, naming the verified range.
- **Saving and reporting:** the run saves and its report renders.

These are model outputs for verification, not measurements.

## 9. Experimental validation

Not performed. No experimental agreement is claimed. Candidate: independent downdraft data such as Jayah et al. (2003), subject to decision D-7 (full-text access). Such data will be used only for validation, never for calibration.

## 10. Decisions applied as defaults (team confirmation requested, D-13)

| ID | Decision | Applied default |
|---|---|---|
| D-GA-1 | Species set | H₂, CO, CO₂, CH₄, H₂O, N₂, O₂ + graphite (the set verified against JANAF) |
| D-GA-2 | Temperature range | 600–1200 °C, refused outside |
| D-GA-3 | Air composition | 21/79 mol% O₂/N₂ |
| D-GA-4 | ER definition | Stoichiometric O₂ for C and H, fuel O credited; S excluded |
| D-GA-5 | Steam-to-biomass basis | kg steam per kg dry fuel |
| D-GA-6 | Cold gas efficiency basis | Dry-gas chemical energy at 25 °C over the fuel's as-received LHV (dry if moisture unknown); HHV-basis value also reported |
| D-GA-7 | Ash sensible heat | Optional input; excluded with a quantified warning |
| D-GA-8 | Sulfur | Not modelled; inert, with a warning |
| D-GA-9 | Solver | Two-step carbon-activity method, cross-checked with the multiphase solver |
| D-GA-10 | Experimental validation | Planned (D-7); none claimed |
