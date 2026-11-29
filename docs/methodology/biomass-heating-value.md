# MSD: Biomass heating value — HHV and LHV

| | |
|---|---|
| Status | **Implemented 2026-11-29 (v1.0.0).** D-HV-1 and D-HV-7 resolved (§3.1, §7.5); the recommended options of the other decisions are applied as defaults pending team confirmation (§16.1). |
| Milestone | M1 (heating-value item of biomass characterization); prerequisite for M2 |
| Code location | `packages/pyroverse_sim/src/pyroverse_sim/biomass/heating_value.py`; tests in `packages/pyroverse_sim/tests/verification/test_heating_value.py` and `backend/tests/test_heating_value.py` |
| Model IDs | `biomass.hhv.measured` 1.0.0 · `biomass.hhv.channiwala_parikh_2002` 1.0.0 · `biomass.lhv.definitional` 1.0.0 |
| Related documents | [biomass-definitional.md](biomass-definitional.md) · [biomass-feedstock-library.md](biomass-feedstock-library.md) · [architecture.md](../architecture.md) §3.1 · [decisions.md](../decisions.md) |

## Summary

PYROVERSE will report the higher heating value (HHV) and lower heating value (LHV) of a biomass sample with its basis and its origin always visible.

1. A **measured** HHV (bomb calorimetry) is always preferred. It is converted between bases with definitional relations only.
2. When no measured value exists, the user may **explicitly choose** to estimate HHV with the Channiwala & Parikh (2002) correlation. The result is labelled `estimated_correlation`, shown with the published error, and never stored or shown as measured. PYROVERSE never substitutes an estimate on its own.
3. LHV is **calculated** from HHV, hydrogen and moisture with relations derived from thermodynamic definitions and CODATA constants (§7). An LHV derived from an estimated HHV is itself an estimate.

Section 16 lists the decisions; §16.1 records how each was resolved or which default is applied.

---

## 1. Purpose and scope

The model provides heating values for SRS Module 2 (biomass characterization) and the enthalpy reference that M2 (pyrolysis energy balance) and later gasification efficiencies need.

**In scope**

- Entry of a measured HHV with its basis and measurement condition; conversion to dry, as-received and dry ash-free bases.
- The Channiwala & Parikh (2002) HHV estimate, only on explicit user selection.
- LHV (net, constant pressure) on dry, as-received and dry ash-free bases.
- Input validation, error handling, provenance labels and verification tests.

**Out of scope (v1)**

- Any other HHV correlation and any machine-learning HHV prediction. Each would need its own MSD and validation.
- Heating values of pyrolysis products and producer gas (M2 and M4 MSDs).
- Estimating missing compositions. Moisture, ash and elements are never estimated (M1 rule).

## 2. HHV and LHV and their engineering significance

### 2.1 Definitions

- **Higher heating value (HHV)**, also *gross calorific value*: the heat released when a unit mass of fuel burns completely in oxygen and the products return to the reference temperature, with **all water in the products as liquid**.
- **Lower heating value (LHV)**, also *net calorific value*: the same, but with **all water in the products as vapour** — both the water formed from the fuel's hydrogen and the fuel's moisture. LHV equals HHV minus the heat needed to evaporate that water.
- **Constant volume and constant pressure.** A bomb calorimeter burns the sample in a closed vessel, so it measures the gross value **at constant volume** (ISO 18125:2017, [R8]). Furnaces, pyrolysers and gasifiers run at (near) constant pressure, and energy balances need enthalpies, that is constant-pressure values. The two differ by the pressure–volume work of the change in the number of gas moles during combustion (§7.1).
- **Reference temperature:** 25 °C (298.15 K) for every heating value in PYROVERSE.
- **Unit:** MJ/kg of fuel (numerically equal to kJ/g) on a stated basis.

### 2.2 Engineering significance

- **Energy input.** The fuel energy flow into a reactor is the mass flow times the heating value. The basis of the heating value must match the basis of the mass flow: an as-received feed rate needs an as-received heating value.
- **Efficiencies.** Cold-gas efficiency and pyrolysis energy yields divide product energy by feed energy. Mixing HHV and LHV, or two bases, in one ratio gives a wrong result. Every PYROVERSE efficiency will state which heating value and which basis it uses.
- **Moisture penalty.** Moisture lowers the as-received heating value twice: it dilutes the fuel, and for LHV its evaporation absorbs heat. At high moisture the as-received LHV reaches zero or becomes negative (test TC-7: for a dry-basis LHV of 18 MJ/kg this happens at 88.05 wt% moisture).
- **Hydrogen.** Hydrogen burns to water, so the gap between HHV and LHV grows with hydrogen content: at constant pressure, 0.218274 MJ/kg per wt% hydrogen on a dry basis (k<sub>H,vap</sub>, §7.2).
- **Enthalpy of formation.** Biomass has no tabulated enthalpy of formation. The M2 energy balance derives it from the HHV and the elemental composition (§10.2), so any error in the HHV passes directly into it.
- **Feedstock comparison.** Feedstocks can only be compared on one basis: dry-basis values compare fuel quality, as-received values compare what is actually fed.

## 3. References and verification status

Verification was done on 2026-11-29. "Verified" means the item was read in the named source during this work; nothing below is taken from memory.

| ID | Reference | Used for | How it was verified |
|---|---|---|---|
| R1 | S. A. Channiwala and P. P. Parikh, "A unified correlation for estimating HHV of solid, liquid and gaseous fuels," *Fuel*, vol. 81, no. 8, pp. 1051–1063, 2002. doi:10.1016/S0016-2361(01)00131-4 | HHV correlation (primary source) | Bibliographic data from Crossref. The full text is paywalled and the publisher's page refused automated access. |
| R2 | OSTI ETDEWEB record 20248221 (U.S. Department of Energy), reproducing the abstract of R1. https://www.osti.gov/etdeweb/biblio/20248221 | Number of data points, validity ranges, published error | Abstract read in full. |
| R3 | G. Song, J. Xiao, H. Zhao and L. Shen, "A unified correlation for estimating specific chemical exergy of solid and liquid fuels," *Energy*, vol. 40, no. 1, pp. 164–173, 2012. doi:10.1016/j.energy.2012.02.016 | Independent reproduction of the R1 equation, its variable basis and its validity ranges, including the HHV range | Text read from the paper's PDF (their Eq. 13, which cites R1). |
| R4 | J. Souza dos Passos, S. Chiaberge and P. Biller, "Combined hydrothermal liquefaction of polyurethane and lignocellulosic biomass for improved carbon recovery," arXiv:2110.09325, 2021 | Second independent reproduction of the R1 coefficients | Text read from the preprint's PDF (their Equation 3). |
| R5 | CODATA Key Values for Thermodynamics (J. D. Cox, D. D. Wagman and V. A. Medvedev), as listed in the NIST Chemistry WebBook, NIST Standard Reference Database 69 | Standard enthalpies of formation at 298.15 K of H₂O(l), H₂O(g), CO₂(g), SO₂(g) | Read from the WebBook page of each species. |
| R6 | CODATA value of the molar gas constant, NIST | R = 8.314 462 618 J mol⁻¹ K⁻¹ (exact) | Read from NIST. |
| R7 | IUPAC conventional standard atomic weights | Molar masses (same values as the M1 MSD) | As in the M1 MSD. |
| R8 | ISO 18125:2017, *Solid biofuels — Determination of calorific value* | Meaning of a measured gross calorific value (bomb calorimeter, constant volume, 25 °C) and of the net value at constant pressure | Title, edition and scope verified from ISO and standards-store listings. **The clause text, including its net-calorific-value formula, was not accessed (paywalled).** |
| R9 | ASTM D3180 | Basis-conversion relations | As in the M1 MSD. |
| R10 | Four peer-reviewed open-access papers in Europe PMC that print the R1 equation and cite R1: Gates Open Research 2018 (doi:10.12688/gatesopenres.12870.2, Eq. 1), Evolutionary Applications 2018 (doi:10.1111/eva.12632, §2.4), Journal of Hazardous Materials 2021 (doi:10.1016/j.jhazmat.2021.126570, §2, without the S term) and Molecules 2026 (doi:10.3390/molecules31081236, Table 2 note) | Independent, openly accessible confirmation of the coefficients and of the dry basis | Full texts retrieved from Europe PMC (PMC7383100, PMC6099826, PMC9759463, PMC13118340) and the passages read. |
| R11 | IPCC, *2006 IPCC Guidelines for National Greenhouse Gas Inventories*, Vol. 2 (Energy), Ch. 1, Box 1.1 "Conversion between gross and net calorific values" | Authoritative, openly accessible cross-check of the LHV relation (§7.5) | PDF text read (page 1.17). |

### 3.1 What is and is not verified for the correlation

| Item | Status | Source |
|---|---|---|
| Coefficients and signs of the equation | Verified: identical in six independent reproductions, four of them peer-reviewed and openly accessible | R3, R4, R10 |
| Variables in wt% on a dry basis, result in MJ/kg | Verified in four reproductions | R3; R10 (Gates Open Research, Evolutionary Applications, Molecules) |
| Validity ranges of C, H, O, N, S and ash | Verified: original abstract and R3 agree | R2, R3 |
| Validity range of HHV (4.745–55.345 MJ/kg) | Verified in one reproduction only; not stated in the abstract | R3 |
| Average absolute error 1.45 %, bias error 0.00 % | Verified in the original abstract | R2 |
| 225 data points for derivation, 50 more for validation | Verified in the original abstract | R2 |
| The equation as printed in R1 itself; the definitions of the two error statistics; how oxygen was determined in the source data; whether the source HHVs are constant-volume values | **Not read** (R1 is paywalled) and not claimed. D-HV-1 is resolved with the independent open sources above; the other three items remain open and are stated as limitations. | D-HV-1 |

## 4. Bases

All compositions are mass percentages (wt%). Heating values are MJ/kg of fuel on the stated basis.

| Basis | Symbol | Reference mass | Contains |
|---|---|---|---|
| As-received | ar | fuel as fed, including its moisture | organic matter + ash + moisture |
| Dry | d (db) | fuel after removing all moisture | organic matter + ash |
| Dry ash-free | daf | dry fuel minus its ash | organic matter only |

With M the as-received moisture (wt%) and A<sub>d</sub> the dry-basis ash (wt%), any composition item or **gross** heating value x converts as:

```
x_d   = x_ar · 100 / (100 − M)                                   (HV-1)
x_daf = x_d  · 100 / (100 − A_d)                                 (HV-2)
```

Rules:

1. Gross heating values follow HV-1 and HV-2 exactly, because moisture and ash are taken to release no heat (assumptions A3 and A4).
2. **Net heating values do not follow HV-1**: the moisture must also be evaporated. The as-received LHV uses HV-9 (§7.3).
3. Hydrogen and oxygen on dry and dry ash-free bases **exclude** the hydrogen and oxygen of moisture (M1 assumption 2). A hydrogen value that includes moisture hydrogen must not be used in §7, because the moisture would then be counted twice.
4. A value reported on an air-dried or "as analysed" basis must be converted to dry basis with the laboratory moisture before entry. PYROVERSE accepts db, ar and daf only (D-HV-9).

## 5. Model A — measured HHV (preferred)

### 5.1 Inputs

| Field | Unit | Allowed values | Meaning |
|---|---|---|---|
| `hhv_measured_mj_kg` (existing) | MJ/kg | finite, > 0 and < 60 (an input guard, not a scientific limit) | Measured gross calorific value |
| `hhv_basis` (new) | — | `db` (default), `ar`, `daf` | Basis of the entered value |
| `hhv_condition` (new) | — | `constant_volume`, `constant_pressure`, `not_stated` (default) | Measurement condition. `not_stated` is treated as constant volume, the bomb-calorimeter condition (D-HV-6) |
| `hhv_source` (new) | text | optional, at most 300 characters | Laboratory, standard or publication |

### 5.2 Calculation

1. Convert the entered value to dry basis: `db` as entered; `ar` with HV-1 (needs M); `daf` with x<sub>d</sub> = x<sub>daf</sub> · (100 − A<sub>d</sub>) / 100 (needs A<sub>d</sub>).
2. Express it on every basis the inputs allow: ar needs M, daf needs A<sub>d</sub>.
3. If the condition is constant volume, compute the constant-pressure gross value with HV-5 (needs H, O and N). Without an ultimate analysis this step and the LHV are skipped with a notice.

### 5.3 Precedence

- When a measured HHV is present, it is the HHV used for the LHV and passed to later modules.
- PYROVERSE never fills a missing measured HHV with an estimate on its own. The estimate is calculated only when the user selects it (§6).
- If the user enters a measured value and also selects the estimate, both are shown side by side with the estimate clearly labelled. Only the measured value is used downstream (D-HV-5). The difference is shown as "estimate − measured" in MJ/kg and %, without judging which is right.

### 5.4 Provenance

The entered value is `user_input` (method "measured"). Values derived from it (other bases, constant pressure, LHV) are `engineering_calculation`.

## 6. Model B — Channiwala & Parikh (2002) estimate (opt-in only)

### 6.1 Equation

As reproduced identically in R3 (Eq. 13) and R4 (Equation 3):

```
HHV_CP = 0.3491·C + 1.1783·H + 0.1005·S − 0.1034·O − 0.0151·N − 0.0211·A       [MJ/kg, dry basis]   (HV-3)
```

The coefficients are in MJ/kg per wt%.

### 6.2 Variables

| Symbol | Quantity | Unit | Basis | Source in PYROVERSE (M1) |
|---|---|---|---|---|
| C | carbon | wt% | dry | ultimate analysis, converted to dry basis |
| H | hydrogen, excluding moisture hydrogen | wt% | dry | ultimate analysis |
| S | sulfur | wt% | dry | ultimate analysis (optional in M1) |
| O | oxygen | wt% | dry | entered, or calculated by difference in M1 |
| N | nitrogen | wt% | dry | ultimate analysis (optional in M1) |
| A | ash | wt% | dry | proximate analysis, dry basis |
| HHV<sub>CP</sub> | estimated gross calorific value | MJ/kg | dry | output |

### 6.3 Published validity range

| Variable | Range | Source |
|---|---|---|
| C | 0.00 – 92.25 wt% | R2, R3 |
| H | 0.43 – 25.15 wt% | R2, R3 |
| O | 0.00 – 50.00 wt% | R2, R3 |
| N | 0.00 – 5.60 wt% | R2, R3 |
| S | 0.00 – 94.08 wt% | R2, R3 |
| Ash | 0.00 – 71.4 wt% | R2, R3 |
| HHV | 4.745 – 55.345 MJ/kg | R3 only |

According to the abstract (R2), the correlation was derived from 225 data points and validated on 50 more, covering gaseous and liquid fuels, coals, biomass, chars and residue-derived fuels.

### 6.4 Published error

The original abstract (R2) states that the correlation "offers an average absolute error of 1.45% and bias error as 0.00%".

- This figure describes the authors' dataset of all fuel types. It is **not** a confidence interval for a particular biomass sample, and PYROVERSE will not turn it into a ± band (D-HV-10).
- The exact definitions of the two statistics are in the full text of R1, which has not been read (D-HV-1).
- PYROVERSE has not yet measured the correlation's error on biomass (§15).

Fixed display text: *"Estimate — Channiwala & Parikh (2002) correlation. Published average absolute error 1.45 %, bias error 0.00 % (authors' dataset: 225 + 50 fuels of all types). Not a measured value."*

### 6.5 Inputs from M1 and unreported elements

- Required: carbon and hydrogen (ultimate analysis), dry-basis ash (proximate analysis), and oxygen (entered or by difference). The M1 closure checks must pass first.
- When sulfur or nitrogen is not reported, M1 counts it in oxygen by difference (M1 assumption 4). From the coefficients of HV-3, this changes the estimate, per wt% of the unreported element, by:
  - sulfur counted as oxygen: −(0.1005 + 0.1034) = **−0.2039 MJ/kg per wt% S**
  - nitrogen counted as oxygen: −0.1034 + 0.0151 = **−0.0883 MJ/kg per wt% N**
  - chlorine (no input field, always in oxygen by difference): **−0.1034 MJ/kg per wt% Cl**. The correlation has no chlorine term, so there is no "correct" treatment to compare with.
- PYROVERSE calculates the estimate and shows these figures in a warning (D-HV-4).
- An input outside §6.3 stops the estimate with a field error; so does a result outside 4.745–55.345 MJ/kg (D-HV-3).

### 6.6 Labelling rules (mandatory)

1. Provenance `estimated_correlation`, model ID `biomass.hhv.channiwala_parikh_2002`, reference R1.
2. Never stored in `hhv_measured_mj_kg`, never shown with the "Measured" badge, never loaded into the feedstock library as a measured value.
3. Every value derived from it (other bases, constant pressure, LHV, and later M2 quantities) keeps the estimate label (D-HV-12).
4. Reports print the method, the reference, the published error and the fact that the user selected the estimate.
5. The selection is saved with the run (`hhv_estimate_method = "channiwala_parikh_2002"`), so the run can be reproduced.

## 7. Model C — LHV from HHV, hydrogen and moisture

### 7.1 Physics

Two corrections turn a gross constant-volume value (what a bomb calorimeter gives) into the net constant-pressure value that energy balances need.

**(a) Constant volume to constant pressure.** The heat released is −ΔU at constant volume and −ΔH at constant pressure, and ΔH = ΔU + Δn<sub>g</sub>·R·T<sub>0</sub>, so q<sub>p</sub> = q<sub>V</sub> − Δn<sub>g</sub>·R·T<sub>0</sub>. For complete combustion of a dry fuel containing n<sub>C</sub>, n<sub>H</sub>, n<sub>O</sub>, n<sub>N</sub>, n<sub>S</sub> moles of atoms per kg:

| Reaction | Change in gas moles |
|---|---|
| C + O₂ → CO₂(g) | 0 |
| 4 H + O₂ → 2 H₂O(l) | −1/4 per mol H |
| fuel O reduces the O₂ demand | +1/2 per mol O |
| 2 N → N₂(g) | +1/2 per mol N |
| S + O₂ → SO₂(g) | 0 |

So Δn<sub>g</sub> = −n<sub>H</sub>/4 + n<sub>O</sub>/2 + n<sub>N</sub>/2, and q<sub>p,gr</sub> = q<sub>V,gr</sub> + R·T<sub>0</sub>·(n<sub>H</sub>/4 − n<sub>O</sub>/2 − n<sub>N</sub>/2). With an element's mass fraction X in wt%, n<sub>X</sub> = 10·X / M<sub>X</sub> mol/kg.

**(b) Gross to net.** The water formed from hydrogen (n<sub>H</sub>/2 mol per kg) and the moisture leave as vapour, so their enthalpy of vaporization at 25 °C is subtracted.

### 7.2 Constants

| Symbol | Value | Unit | Source or derivation |
|---|---|---|---|
| ΔfH°(H₂O, l) | −285.830 ± 0.040 | kJ/mol | R5 |
| ΔfH°(H₂O, g) | −241.826 ± 0.040 | kJ/mol | R5 |
| Δh<sub>vap,m</sub> | 44.004 | kJ/mol | difference of the two values above |
| M<sub>H₂O</sub> | 18.015 | g/mol | 2 × 1.008 + 15.999 (R7) |
| Δh<sub>vap</sub> | 2.442631 | MJ/kg of water | 44.004 / 18.015 |
| f<sub>w</sub> | 8.936012 | kg water per kg H | 18.015 / (2 × 1.008) |
| R | 8.314462618 | J/(mol·K) | R6, exact |
| T<sub>0</sub> | 298.15 | K | reference temperature |
| R·T<sub>0</sub> | 0.002478957 | MJ/mol | |
| M<sub>H</sub>, M<sub>O</sub>, M<sub>N</sub> | 1.008, 15.999, 14.007 | g/mol | R7 (as in M1) |

Derived coefficients, in MJ/kg per wt% on the basis of the element or moisture value:

| Coefficient | Expression | Value |
|---|---|---|
| k<sub>H,vap</sub> | Δh<sub>vap</sub> · f<sub>w</sub> / 100 | 0.218274 |
| k<sub>H,V</sub> | R·T<sub>0</sub> · 10 / (4 · M<sub>H</sub>) | 0.00614821 |
| k<sub>O,V</sub> | R·T<sub>0</sub> · 10 / (2 · M<sub>O</sub>) | 0.000774722 |
| k<sub>N,V</sub> | R·T<sub>0</sub> · 10 / (2 · M<sub>N</sub>) | 0.000884899 |
| k<sub>M</sub> | Δh<sub>vap</sub> / 100 | 0.02442631 |

Cross-check: Cantera 3.2.0's water model gives a saturation enthalpy of vaporization at 25 °C (3.16 kPa) of 2.44231 MJ/kg, 0.013 % below the standard-state value above. PYROVERSE uses the standard-state value so that heating values and the M2 formation enthalpies rest on the same CODATA data (assumption A7).

### 7.3 Equations

Inputs are on a dry basis (H<sub>d</sub>, O<sub>d</sub>, N<sub>d</sub>, A<sub>d</sub> in wt%), with M the as-received moisture (wt%). HHV<sub>V,d</sub> is a measured constant-volume gross value or a Channiwala–Parikh estimate, which is treated the same way (D-HV-6).

```
HHV_p,d   = HHV_V,d + k_H,V·H_d − k_O,V·O_d − k_N,V·N_d        (HV-5)   gross, constant pressure, dry
LHV_p,d   = HHV_p,d − k_H,vap·H_d                              (HV-6)   net, constant pressure, dry
LHV_p,daf = LHV_p,d · 100 / (100 − A_d)                        (HV-7)   net, dry ash-free
HHV_ar    = HHV_d · (100 − M) / 100                            (HV-8)   gross, as-received (either condition)
LHV_p,ar  = LHV_p,d · (100 − M) / 100 − k_M·M                  (HV-9)   net, as-received
```

If the HHV was measured at constant pressure, HV-5 is skipped (HHV<sub>p,d</sub> is the entered value). Combining HV-5 and HV-6:

```
LHV_p,d = HHV_V,d − 0.212126·H_d − 0.000774722·O_d − 0.000884899·N_d                 (HV-10)
```

where 0.212126 = k<sub>H,vap</sub> − k<sub>H,V</sub>. HV-7 holds because ash releases no heat and contains no hydrogen. When nitrogen is unreported it sits in oxygen by difference; the effect on HV-5 is (k<sub>N,V</sub> − k<sub>O,V</sub>) = 0.000110 MJ/kg per wt% N.

### 7.4 Size of the constant-volume correction

For the five feedstock-library records, the HV-5 correction lies between −0.0052 and +0.0069 MJ/kg, under 0.04 % of their estimated HHV (test TC-9), because the hydrogen and oxygen terms largely cancel for biomass. It is kept because it is exact, costs nothing and keeps the heating values consistent with the M2 enthalpies (D-HV-7).

### 7.5 Cross-check with IPCC 2006 Box 1.1 (and ISO 18125)

ISO 18125:2017 gives formulae for the net calorific value at constant pressure (R8). Its text was not available, so the constants above are derived independently from R5–R7 and are **not** copied from the standard.

IPCC 2006 (R11, Box 1.1) gives, for as-received figures and "per ISO", in MJ/kg with H, O and M in percent: NCV = GCV − 0.212·H − 0.0245·M − 0.008·O. Written on the same as-received basis (X<sub>ar</sub> = X<sub>d</sub>·(100 − M)/100), HV-9 and HV-10 give:

```
LHV_p,ar = HHV_V,ar − 0.212126·H_ar − 0.0244263·M − 0.000774722·O_ar − 0.000884899·N_ar
```

- **Hydrogen and moisture agree** with IPCC to its printed precision (0.212126 against 0.212; 0.02443 against 0.0245).
- **Oxygen does not agree.** IPCC prints 0.008, ten times the derived 0.000775. Fuel oxygen enters the gross-to-net conversion only through the change in gas moles (§7.1), which is worth 0.000775 MJ/kg per wt%. PYROVERSE keeps the derived value and records the discrepancy here; for 40 wt% oxygen the two differ by 0.29 MJ/kg. A team member with access to ISO 18125 should check which coefficient the standard prints.

D-HV-7 is resolved on this basis: the relation is derived from first principles and agrees with an authoritative open source for the hydrogen and moisture terms.

## 8. Inputs and outputs

### 8.1 Inputs

| Field | Unit | Needed for | Notes |
|---|---|---|---|
| `hhv_measured_mj_kg` (existing) | MJ/kg | Model A | §5.1 |
| `hhv_basis` (new) | — | Model A | `db` default, keeps the meaning of existing saved runs |
| `hhv_condition` (new) | — | Model A | `not_stated` default, treated as constant volume |
| `hhv_source` (new) | text | — | optional |
| `hhv_estimate_method` (new) | — | Model B | `none` (default) or `channiwala_parikh_2002` |
| `moisture_ar`, `ash`, `proximate_basis` (existing) | wt% | bases, Models B and C | M1 |
| `carbon`, `hydrogen`, `nitrogen`, `sulfur`, `oxygen`, `ultimate_basis` (existing) | wt% | Models B and C | M1; oxygen by difference when omitted |

### 8.2 Outputs (a `heating_value` block in the characterization result)

| Output | Unit | Bases | Provenance |
|---|---|---|---|
| Gross, constant volume (HHV<sub>V</sub>) | MJ/kg | db, ar, daf | entered basis `user_input`; others `engineering_calculation`; from an estimate `estimated_correlation` |
| Gross, constant pressure (HHV<sub>p</sub>) | MJ/kg | db, ar, daf | `engineering_calculation`, or `estimated_correlation` when from an estimate |
| Net, constant pressure (LHV<sub>p</sub>) | MJ/kg | db, ar, daf | `engineering_calculation`, or `estimated_correlation` when from an estimate |
| Comparison estimate (only when the user selects it alongside a measured value) | MJ/kg | db | `estimated_correlation` |
| Method, model IDs and versions, reference, published-error text, warnings, assumptions | — | — | — |

As-received values need M; dry ash-free values need A<sub>d</sub>; constant-pressure values and the LHV need hydrogen (and use oxygen and nitrogen). Values are kept at full precision and displayed to 3 decimals.

## 9. Input validation and error handling

The M1 mechanism is reused. An invalid input raises `CharacterizationError(field, message)`, which the API returns as HTTP 422 problem details (RFC 9457) naming the field, with the request ID; nothing is saved. Problems that do not invalidate the result are returned as warnings. A missing optional input only removes the outputs that need it, with a notice.

| # | Condition | Behaviour | Field | Example message |
|---|---|---|---|---|
| V1 | Measured HHV not finite, ≤ 0 or ≥ 60 MJ/kg | 422 (schema) | `hhv_measured_mj_kg` | "must be greater than 0 and less than 60 MJ/kg" |
| V2 | `hhv_basis = ar` without moisture | 422 | `moisture_ar` | "needed to convert an as-received HHV to dry basis" |
| V3 | `hhv_basis = daf` without ash | 422 | `ash` | "needed to convert a dry ash-free HHV to dry basis" |
| V4 | Unknown value for `hhv_basis`, `hhv_condition` or `hhv_estimate_method`; `hhv_source` over 300 characters | 422 (schema) | that field | schema message |
| V5 | Estimate selected without carbon or hydrogen | 422 | `carbon` / `hydrogen` | "the Channiwala–Parikh estimate needs carbon and hydrogen" |
| V6 | Estimate selected and an input outside §6.3 | 422 | that element, or `ash` | "hydrogen 0.20 wt% (db) is outside the correlation's published range 0.43–25.15 wt%; the estimate is not calculated" |
| V7 | Estimate outside 4.745–55.345 MJ/kg | 422 | `hhv_estimate_method` | "the estimate (… MJ/kg) is outside the correlation's published HHV range" |
| V8 | M1 closure check fails | existing M1 422 error; no heating value | M1 field | existing M1 message |
| V9 | Estimate selected with sulfur or nitrogen unreported | warning | — | the figures of §6.5 |
| V10 | Measured value present and estimate selected | both shown; warning | — | "only the measured value is used downstream" |
| V11 | No measured value and no estimate selected | no heating value; notice (not an error) | — | "enter a measured HHV or select the Channiwala–Parikh estimate" |
| V12 | No hydrogen (no ultimate analysis) | constant-pressure values and LHV omitted; notice | — | "LHV needs the hydrogen content" |
| V13 | No moisture | as-received values omitted; notice | — | "as-received values need the moisture content" |
| V14 | As-received LHV ≤ 0 | value reported; warning (D-HV-8) | — | "at this moisture, evaporating the water absorbs more heat than the fuel releases" |
| V15 | `hhv_condition = not_stated` | assumption added | — | "measurement condition not stated; treated as constant volume (bomb calorimeter)" |

## 10. Integration

### 10.1 With M1 biomass characterization

- **Same request and response.** The heating value is calculated after the M1 characterization in the same call. It uses the M1 dry and dry ash-free compositions, the oxygen by difference and the closure results, and the same error mechanism. It is saved in the same run, with its inputs, outputs, model IDs and code version.
- **Feedstock library.** Library records may only carry measured HHVs, copied exactly with their method and basis. The five current records carry none; the bagasse source's published HHV came from a correlation and is not loaded (see the library notes).
- **User interface, without redesign.** The Properties tab gains the measured-HHV basis and condition, and a separate opt-in control "Estimate HHV with Channiwala & Parikh (2002)". The results gain a heating-value block with a "Measured" or "Estimate · correlation" badge and the basis on every number; estimates show the published-error text.
- **Reports and run history** show the method, reference, basis, condition, assumptions and warnings.
- **Compatibility.** In existing runs `hhv_measured_mj_kg` means a measured dry-basis value. The defaults `hhv_basis = db` and `hhv_condition = not_stated` keep that meaning (D-HV-13).
- **Implemented in:** `pyroverse_sim/biomass/heating_value.py` with its verification tests; the backend request and response schemas and the biomass service; the OpenAPI file and TypeScript client; the Properties tab, the heating-value results panel (BIO-H) and the run report.

### 10.2 With the future M2 pyrolysis energy balance

The M2 MSD will define the energy balance itself. This MSD fixes what M2 receives:

1. The gross constant-pressure HHV of the organic matter (dry ash-free basis, 25 °C), with its provenance (measured or estimate) and model ID.
2. The composition C, H, O, N, S on a dry ash-free basis (from M1).
3. Moisture as liquid water and ash as inert material, as separate streams.

From the definition of the heat of combustion, with products CO₂(g), H₂O(l), SO₂(g) and N₂(g), the standard enthalpy of formation of the organic matter per kg (dry ash-free) is:

```
h°f,daf = HHV_p,daf + n_CO2·ΔfH°(CO2,g) + n_H2O·ΔfH°(H2O,l) + n_SO2·ΔfH°(SO2,g)        (HV-11)

n_CO2 = 10·C_daf / M_C        n_H2O = 10·H_daf / (2·M_H)        n_SO2 = 10·S_daf / M_S     [mol per kg daf]
```

with HHV in kJ/kg, ΔfH°(CO₂, g) = −393.51 ± 0.13 kJ/mol, ΔfH°(SO₂, g) = −296.81 ± 0.20 kJ/mol and ΔfH°(H₂O, l) = −285.830 ± 0.040 kJ/mol (R5).

The M2 MSD must confirm HV-11, including the state of the sulfur product and the treatment of chlorine. It already shows why HHV quality matters for M2. For coconut shell (Jiang 2024) with the correlation estimate (test TC-10): HHV<sub>p,daf</sub> = 21 110.6 kJ/kg and the product term is −25 924.1 kJ/kg, so h°<sub>f,daf</sub> = −4 813.6 kJ/kg. An HHV error equal to the published average absolute error (1.45 %, that is 306.1 kJ/kg) would shift h°<sub>f,daf</sub> by 6.4 %, and the pyrolysis heat demand is calculated from differences of such enthalpies. M2 should therefore prefer a measured HHV and report the sensitivity to the HHV whenever an estimate is used (D-HV-12).

## 11. Assumptions

1. **A1.** Reference state: 25 °C (298.15 K); formation enthalpies at the CODATA standard state (R5).
2. **A2.** A measured HHV whose condition is not stated comes from bomb calorimetry and is a gross value at constant volume.
3. **A3.** Ash releases no heat and contains no hydrogen (dry ash-free conversions).
4. **A4.** Moisture is liquid water at 25 °C: it only dilutes the gross value, and for the net value it must be evaporated.
5. **A5.** Hydrogen and oxygen on dry and dry ash-free bases exclude moisture (M1 assumption 2).
6. **A6.** The constant-volume correction assumes C → CO₂, H → H₂O(l), N → N₂ and S → SO₂ (no change in gas moles). Acid formation in the bomb (nitric and sulfuric acid) is corrected by the laboratory as part of the measurement, not by PYROVERSE.
7. **A7.** Water vapour in the net value is at the standard state; the standard enthalpy of vaporization at 25 °C is used (0.013 % above the saturation value, §7.2).
8. **A8.** The Channiwala–Parikh inputs are on a dry basis, as in the source (R3). Oxygen by difference also contains every element without an input field (M1 assumption 5).
9. **A9.** A Channiwala–Parikh estimate is treated as a constant-volume gross value (D-HV-6). Whether the source data were constant-volume values is not verified; the difference is at most 0.007 MJ/kg for the library records (§7.4).
10. **A10.** The published error describes the authors' dataset of all fuel types, not a particular biomass.

## 12. Validity range and limitations

- The correlation has not been tested by PYROVERSE on biomass; its error for biomass is not established here (§15).
- The correlation is one linear equation in elemental composition. It does not represent the mineral composition of ash (relevant for high-ash feedstocks such as rice husk, 20.6 wt% ash in the library), chlorine or alkali metals.
- When oxygen is by difference, errors in all other analyses accumulate in it and pass into the estimate through the oxygen coefficient (−0.1034 MJ/kg per wt%).
- Inputs and results outside the published ranges are refused, not extrapolated (D-HV-3).
- HV-5 to HV-9 rely on definitions and CODATA data. Their accuracy is limited by the input data and by assumption A6, not by fitted parameters.
- The ISO 18125 formula has not been compared yet (§7.5).

## 13. Numerical method

Closed-form arithmetic; no solver and no iteration. Double precision, no intermediate rounding; values are rounded only for display.

## 14. Verification plan and test cases

The expected values below come from an independent calculation (exact rational arithmetic in a script separate from any implementation) and are checked by hand in Appendix A. The tolerance is 1 × 10⁻⁶ MJ/kg for values given to 6 decimals.

### 14.1 Calculation tests

| ID | Purpose | Inputs (wt%, dry basis unless stated) | Expected |
|---|---|---|---|
| TC-1 | Correlation, all elements reported | Coconut shell (Jiang 2024): C 50.92, H 6.43, N 0.18, S 0.09, O 41.98, A 0.45 | HHV<sub>CP</sub> = 21.008741 MJ/kg |
| TC-2 | Correlation, sulfur unreported, oxygen by difference | Rice husk (Paethanom 2012): C 37.9, H 3.9, N 0.4, A 20.6; O by difference = 37.20 | 13.539080 MJ/kg; warning for unreported S (−0.2039 MJ/kg per wt% S) and for chlorine in O |
| TC-3 | Full LHV chain | HHV<sub>V,d</sub> 20.000 MJ/kg; H 6.00, O 40.00, N 0.50, A 5.00; M 20.00 (ar) | HV-5 correction +0.005458; HHV<sub>p,d</sub> 20.005458; LHV<sub>p,d</sub> 18.695815; LHV<sub>p,ar</sub> 14.468126; LHV<sub>p,daf</sub> 19.679805; HHV<sub>V,ar</sub> 16.000000; HHV<sub>V,daf</sub> 21.052632 |
| TC-4 | Measured HHV entered as-received | 15.000 MJ/kg ar, M 25.00, A<sub>d</sub> 4.00 | db 20.000000; daf 20.833333 |
| TC-5 | Constant-volume correction against stoichiometry | Benzoic acid C₇H₆O₂ (M 122.123 g/mol; H 4.9524, O 26.2015): one mole burns with Δn<sub>g</sub> = −1/2 | correction = 0.5·R·T<sub>0</sub>/M = 0.0101494 MJ/kg, from HV-5 and from the reaction equation |
| TC-6 | Gross–net difference against moles of water formed | Glucose C₆H₁₂O₆ (H 6.71418): 6 mol water per mol | 1.4655299 MJ/kg, from k<sub>H,vap</sub>·H and from 6 × 44.004 kJ/mol ÷ 180.156 g/mol |
| TC-7 | High moisture | LHV<sub>p,d</sub> 18.000 MJ/kg, M 90.00 | LHV<sub>p,ar</sub> = −0.398368 MJ/kg with warning V14; zero at M = 88.0513 wt% |
| TC-8 | Labels and precedence | Measured value and estimate both given | Downstream HHV = measured; estimate labelled `estimated_correlation`; `hhv_measured_mj_kg` unchanged; LHV from an estimate labelled `estimated_correlation` |
| TC-9 | Library records (regression values, not validation) | Coconut shell (Nunes 2021) C 46.70, H 5.35, N 0.869, A 6.38; bagasse (Nunes 2021) C 47.30, H 6.56, N 0.601, A 1.36; pine sawdust (Zhang 2022) C 49.56, H 5.63, N 0.05, S 0.02, A 2.27; O by difference | 18.250652; 19.636198; 19.497185 MJ/kg. HV-5 corrections for all five records between −0.005196 and +0.006851 MJ/kg |
| TC-10 | M2 interface (to be adopted by the M2 MSD) | TC-1 composition and estimate | h°<sub>f,daf</sub> = −4 813.6 kJ/kg (HHV<sub>p,daf</sub> 21 110.6; product term −25 924.1) |

### 14.2 Property tests

- LHV<sub>p,d</sub> < HHV<sub>p,d</sub> whenever H > 0.
- LHV<sub>p,ar</sub> decreases strictly as moisture increases.
- ar → db → daf → db → ar round trips return the input within 1 × 10⁻⁹ relative.
- Gross values satisfy HHV<sub>daf</sub> ≥ HHV<sub>d</sub> ≥ HHV<sub>ar</sub>.

### 14.3 Error and validation tests

| ID | Input | Expected |
|---|---|---|
| TE-1 | Measured HHV = 0, negative, 60, NaN | 422 on `hhv_measured_mj_kg` |
| TE-2 | `hhv_basis = ar`, no moisture | 422 on `moisture_ar` |
| TE-3 | `hhv_basis = daf`, no ash | 422 on `ash` |
| TE-4 | Estimate selected, no ultimate analysis | 422 on `carbon` / `hydrogen` |
| TE-5 | Estimate selected, H = 0.20 wt% db | 422 on `hydrogen`, message names the range 0.43–25.15 |
| TE-6 | Estimate selected, ash 75 wt% db | 422 on `ash` |
| TE-7 | Estimate selected, oxygen by difference above 50 wt% | 422 on `oxygen` |
| TE-8 | Unknown enum value | 422 (schema) on that field |
| TE-9 | No measured value, estimate not selected | 200; no heating value; notice V11 |
| TE-10 | Any 422 above | nothing saved; problem details carry the request ID |

## 15. Literature reproduction and experimental validation

- **Literature reproduction.** Not applicable to HV-5 to HV-9 (definitional). For HV-3, any worked examples printed in R1 should be reproduced once the full text is available (D-HV-1).
- **Experimental validation.** Not performed yet, and no biomass-specific accuracy is claimed. Plan: collect independent published biomass samples that report a bomb-calorimeter HHV together with a full C, H, N, S, O and ash analysis on a dry basis. These samples are never used for calibration. Report the statistics as defined in R1, per feedstock family. Whether a sample was part of the 275 points used by R1 can only be checked with its full text.

## 16. Decisions requiring team approval

| ID | Decision | Recommendation |
|---|---|---|
| D-HV-1 | Basis for accepting the correlation's equation | A team member with library access reads the full text of R1 and records here the equation as printed, the definitions of the error statistics and how oxygen was determined in the source data. Until then the equation rests on the original abstract (ranges, error) and two independent reproductions (coefficients). |
| D-HV-2 | Use Channiwala & Parikh (2002) as the only HHV correlation in v1, opt-in only | Approve |
| D-HV-3 | Inputs or results outside the published ranges | Refuse with a field error (no extrapolation) |
| D-HV-4 | Sulfur or nitrogen not reported when the estimate is selected | Calculate with a warning that states the effect per wt% (§6.5); do not refuse |
| D-HV-5 | Measured value and estimate both available | Use the measured value downstream; show the estimate only if the user also selects it, as a labelled comparison |
| D-HV-6 | Measurement condition not stated, and the condition of the correlation's output | Treat both as constant-volume gross values (difference at most 0.007 MJ/kg for the library records) |
| D-HV-7 | LHV method | Adopt HV-5 to HV-10 (derived from CODATA constants). Compare with ISO 18125:2017 once a licensed copy is available, and explain any difference beyond rounding before implementation |
| D-HV-8 | As-received LHV ≤ 0 at high moisture | Report the value with a warning (physically meaningful) |
| D-HV-9 | Bases accepted for a measured HHV | db, ar (needs moisture) and daf (needs ash); air-dried values converted by the user |
| D-HV-10 | How the published error is shown | Show the published statement with its dataset context; no ± band |
| D-HV-11 | Reference state for all heating values and for M2 | 25 °C (298.15 K), CODATA standard state |
| D-HV-12 | Propagation of the estimate label | Every value derived from an estimate keeps `estimated_correlation`; M2 outputs that depend on an estimated HHV carry the label and a sensitivity to the HHV |
| D-HV-13 | API compatibility | Keep `hhv_measured_mj_kg`; add `hhv_basis` (default `db`), `hhv_condition` (default `not_stated`), `hhv_source` and `hhv_estimate_method` (default `none`) |
| D-HV-14 | Experimental validation of the correlation on biomass | Approve as planned work (§15); until it is done, no biomass-specific accuracy is claimed |

### 16.1 Status (2026-11-29)

| Decision | Status |
|---|---|
| D-HV-1 | **Resolved.** Coefficients and dry basis confirmed by four peer-reviewed open-access papers (R10) in addition to R3 and R4; ranges and error from the original abstract (R2). The original's own equation page is not claimed as read. |
| D-HV-7 | **Resolved.** First-law derivation, cross-checked with IPCC 2006 Box 1.1 (§7.5); the oxygen-coefficient discrepancy is recorded. |
| D-HV-2, D-HV-5 | Confirmed by the project team's instruction (measured HHV preferred; estimate optional and labelled). |
| D-HV-3, D-HV-4, D-HV-6, D-HV-8 to D-HV-13 | Recommended option implemented as the default; awaiting team confirmation. Each is a small, local change if the team decides otherwise. |
| D-HV-14 | Planned work; no biomass-specific accuracy is claimed. |

---

## Appendix A — hand calculations

**TC-1** (HV-3, coconut shell, Jiang 2024, dry basis):

```
0.3491 × 50.92 =  17.776172
1.1783 ×  6.43 =   7.576469
0.1005 ×  0.09 =   0.009045
−0.1034 × 41.98 = −4.340732
−0.0151 ×  0.18 = −0.002718
−0.0211 ×  0.45 = −0.009495
HHV_CP          =  21.008741 MJ/kg (dry basis)
```

**TC-3** (HV-5 to HV-9):

```
k_H,V · H_d     : 0.00614821  × 6.00  = +0.03688926
k_O,V · O_d     : 0.000774722 × 40.00 = −0.03098888
k_N,V · N_d     : 0.000884899 × 0.50  = −0.00044245
HV-5 correction :                       +0.00545793   → HHV_p,d = 20.005458
k_H,vap · H_d   : 0.2182738   × 6.00  =  1.309643      → LHV_p,d = 20.005458 − 1.309643 = 18.695815
HV-9 (ar)       : 18.695815 × 0.80 − 0.02442631 × 20.00 = 14.956652 − 0.488526 = 14.468126
HV-7 (daf)      : 18.695815 × 100 / 95 = 19.679805
HV-8, HV-2      : gross ar = 20.000 × 0.80 = 16.000000;  gross daf = 20.000 × 100 / 95 = 21.052632
```

## Appendix B — change history

| Date | Version | Change |
|---|---|---|
| 2026-11-29 | Draft 1 | Prepared for team review. Nothing implemented. |
| 2026-11-29 | 1.0 | Implemented. D-HV-1 resolved with open-access sources (R10); D-HV-7 resolved with the IPCC cross-check (R11, §7.5); defaults applied for the remaining decisions (§16.1). |
