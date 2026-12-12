# Measured plant time series: registration and data checks

Status: implemented 2026-12-09 (v1). Code: `backend/app/services/timeseries_profile.py`, the time-series path of
`backend/app/services/workflow.py`, detection in `backend/app/services/biomass_import.py`
(`preview_dataset_kind`, `prepare_timeseries`). Tests: `backend/tests/test_timeseries_workflow.py`.

## 1. Purpose and scope

Some uploaded files are not tables of feedstock analyses but logs of a running plant: a time column, gas species
fractions, flows, temperatures, and measurement/reference pairs. Such a file contains none of the inputs that M1–M4 and
M6–M8 start from (sample name, proximate or ultimate analysis). Before this change the workflow refused it with a
generic column-mapping error.

The file is now registered as a workflow of kind `syngas_timeseries`: every row is accounted for, the measurements are
checked as read, and every module that cannot run is reported as blocked with the exact inputs it needs. Nothing is
simulated, estimated or changed; no simulation run is created. Values carry provenance `measured`.

## 2. Recognition

A file is treated as a time series only when all three hold:
1. no column maps to a feedstock field (the column mapper suggests nothing), and the user has mapped nothing;
2. at least three header labels contain a time, gas species, flow or temperature token
   (`time`, `h2`, `co`, `co2`, `ch4`, `c2h4`, `sng`, `syngas`, `volflow`, `temperature`, `meth`, as whole underscore-separated tokens);
3. the reader finds a header row.

A mapping chosen by the user is never overridden: if any column is mapped, the normal feedstock validation runs and its
errors are returned. A feedstock table with a temperature or time column is not affected (test
`test_a_table_of_feedstock_analyses_is_not_mistaken_for_a_time_series`).

## 3. Column roles

| Role | Rule (header, case-insensitive) |
|---|---|
| time | `time`, `t`, `timestamp`, `date`, `datetime`, `elapsed`, or ending in `_time` / `_timestamp` |
| reference | contains `reference` or `setpoint`, or ends in `_ref` |
| measurement | contains `measurement`, or ends in `_meas` |
| gas fraction | ends in a species token: H2, CO, CO2, CH4, C2H4, C2H6, C3H8, N2, O2, H2S, NH3, Ar |
| other | everything else |

The file states no units. Every unit-dependent statement prints its assumption with the result.

## 4. Checks

| Code | Severity | Rule |
|---|---|---|
| `TS_INVALID_CELLS` | warning | A cell is invalid when empty, text, or a missing marker (`NaN`, `N/A`, `#N/A`, `null`, `inf`, `#DIV/0!`, …). The row is kept; the cell is left out of the statistics; up to 20 rows are listed with worksheet and row number. |
| `TS_TIME_ORDER` | critical | Any time step ≤ 0. |
| `TS_TIME_REGULAR` | warning / info | Steps that differ from the median step by more than 1 % are counted. When the median step is below 1, the step is also printed in seconds under the stated assumption that time is in hours. |
| `TS_TIME_MISSING` | info | No time column recognised; time checks skipped. |
| `TS_GAS_IMPOSSIBLE` | warning | A gas-fraction value below −0.5 cannot be a fraction. The most common such value is reported: a repeated exact value (for example −25) indicates a sensor error code. These values stay in the data; the row is excluded from that group's closure check only. |
| `TS_GAS_NOISE` | info | Values between −0.5 and 0: instrument noise around zero, reported, not excluded. |
| `TS_GAS_CLOSURE` | warning / info | For each group of ≥ 3 species with a common prefix (for example `Plt5_PG_*`), the row sum over the rows in which every species of that group is a valid number not below −0.5 (a fault in another group's sensors does not remove a row). Rows above 100 % + 0.5 are counted (warning). A sum below 100 % is expected: the remainder is the species not measured (typically N2 and H2O). Values are read as % by volume; the range used is printed. |
| `TS_TRACKING` | info | For each measurement/reference pair with the same stem: bias (mean of measurement − reference), MAE, RMSE and maximum absolute error, in the column's own unit. |
| `TS_FROZEN` | info | Longest run of identical consecutive values per column (top three, reported when ≥ 3 samples); a long run can mean a frozen sensor or a held value. |
| `TS_ROWS` | info | Row totals: rows read, rows with every cell valid, rows with invalid cells. |

The tolerances (−0.5 noise floor, +0.5 closure tolerance, 1 % step regularity) are data-quality settings, not
physical constants; they are the same order as the composition closure tolerance used in M1 (§4).

## 5. Module eligibility

| Module | Result for a time series | What it needs |
|---|---|---|
| M0 | completed, or warning when any check warns | — |
| M1 | blocked | a feedstock sample name, a proximate analysis (VM, ash) and, for gasification, an ultimate analysis (C, H) |
| M2, M3 | blocked | a characterized feedstock from M1 (and, for M2, a temperature programme) |
| M4 | blocked | a characterized feedstock with an ultimate analysis |
| M5 | completed or warning: measured-data checks only | the mass and energy balance audit needs a saved M2–M4 run |
| M6 | blocked | a saved simulation run; the Digital Twin does not draw measured sensor data as simulation results |
| M7 | blocked | an ultimate or proximate analysis per sample |
| M8 | blocked | a characterized feedstock with ultimate analysis and heating value, and an M4 case |

## 6. Outputs

`WorkflowRun.dataset_summary` (`dataset_kind = syngas_timeseries`, `accounting`) and
`WorkflowRun.results.timeseries_profile` (columns with statistics, time axis, checks, gas closure, tracking, frozen
runs). The dashboard shows them in the summary tab; the PDF and Excel exports include them (sheets
`Row_Accounting`, `Timeseries_Checks`, `Timeseries_Columns`, `Timeseries_Closure_Tracking`).

## 7. Limitations

- Units are not stated in the file; percentages and hours are assumptions printed with the results.
- Recognition uses header tokens; a plant log with unusual labels falls back to the normal column-mapping message.
- The checks describe the data; they do not validate a model. Comparing these measurements with M4 predictions needs
  the feedstock analysis and the operating conditions of the plant, which the file does not contain.
