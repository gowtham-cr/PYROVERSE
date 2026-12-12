# PYROVERSE real-data workflow: import, checks, dashboard and reports — 2026-12-09

Scope: the request "Complete real data analysis and engineering report workflow" (phases 1–8). This report records what
was changed, how it was tested, and what the live end-to-end runs through the real frontend showed. Nothing was
committed or pushed.

## 1. Data protection

- Database backup before any live write: `artifacts/db-backups/pyroverse_2026-12-09_before_e2e.dump`
  (`pg_dump -Fc`, 662,799 bytes).
- Before the live runs: 162 simulation runs, 2 workflows, 13 jobs, Alembic `0005`; checksum of the original 97 runs
  `41170f4c499b599577c84fa1ae2aabab`; checksum of all 162 runs `b2767a23e326e01253641f1f78cd69d6`.
- No reset, no `down -v`, no volume deleted. Only the `api` and `worker` containers were rebuilt and recreated.
- During the session the Docker engine restarted once on its own (database and Redis exited with code 255 while an
  image was building; about 1 GB of 8 GB memory was free), and later the computer slept twice (an image build hung and
  failed without network; Docker Desktop was not running afterwards and was started again). Each time, after
  `docker compose up -d`, the database was intact (same counts and both checksums). The Docker data disk stayed on
  `E:\PYROVERSE\DockerDesktopWSL`. The work ran from 2026-12-09 to 2026-12-11.

## 2. Phase 1 audit findings

| Finding | Effect before the change |
|---|---|
| The "34,200-row limitation" is not a code limit: imports accept 50,000 rows and 15 MiB. | The 34,200-row file `Data_MPC_Syngas.xlsx` is a measured plant time series, not a feedstock table; the workflow refused it with a generic column-mapping error. |
| openpyxl read-only mode trusts the size an Excel file declares. | Files whose writer declared fewer rows than they hold were cut short silently. |
| Only one worksheet was read. | Rows on further sheets (for example `data_NEW_biomasses.xlsx`, Sheet2) were ignored without a message. |
| Header cells with several labels run together, stray empty header cells, title rows, byte-order marks. | Columns were shifted or unlabelled, or the header was not found. |
| No row accounting. | No way to show that every uploaded row reached a result. |
| The workflow page could not launch a file without feedstock columns. | The time-series path was reachable only through the API. |

## 3. What was built

Import (`backend/app/services/import_tables.py`, new; wired into `biomass_import.py`):
- Excel read to the last written row (`reset_dimensions`); CSV with BOM and mis-decoded BOM removed.
- Worksheets combined: continuation sheets (same header, or no header and the same width) appended; any other sheet
  reported as not imported, with the reason; an explicitly chosen sheet read alone. Every row keeps its worksheet and
  row number.
- Header detection past title rows; header repair only when it makes labels and data columns agree, reported for
  confirmation; DOI and link columns labelled from their values; unlabelled columns listed.
- Row accounting returned with preview, parse and workflow: rows read, blank, title/header, data, then accepted,
  rejected, invalid, duplicate, and `reconciled` (false with a critical finding when any data row has no result or the
  worksheets' rows do not add up).

Measured time series (`backend/app/services/timeseries_profile.py`, new; method in
`docs/methodology/measured-timeseries.md`):
- Recognised from the headers when nothing maps to a feedstock field and the user mapped nothing.
- Registered as a workflow (`dataset_kind = syngas_timeseries`): invalid cells, time axis, impossible gas values
  (sensor codes), gas closure per species group, measurement-vs-reference tracking, frozen sensors. Values are kept as
  read and labelled `measured`; nothing is simulated.
- M0 and M5 report the checks; M1–M4 and M6–M8 are blocked, each with the inputs it needs.

Frontend:
- Workflow page: when the analysis reports a time series, a notice explains what will run and the launch button
  ("Register and check the measured time series") is enabled.
- Dashboard (summary tab): row accounting panel and measured time-series profile panel.
- Batch import page: sheet choice includes "All matching sheets", row table shows sheet and row.

Reports (`backend/app/services/report_sections.py`, new; hooks in `exports.py`), generated at download time from the
saved workflow:
- PDF: data accounting with per-sheet table and header notes; measured profile (checks, columns, closure, tracking)
  with bar charts; engineering graphs per feedstock (HHV, char yield, CGE, H2); methods and equations; model ids and
  versions found in the results; units, provenance and assumptions; limitations (blocked modules with what they need;
  caveats only for models that ran); conclusions computed from the saved results.
- Excel: new sheets `Row_Accounting`, `Timeseries_Checks`, `Timeseries_Columns`, `Timeseries_Closure_Tracking`,
  `Methods_Limitations`; a Sheet column in `Dataset_Validation`.

Workspaces (phase 7): Student, Researcher and Engineer are a frontend setting (`frontend/src/stores/userMode.ts`) that
marks primary modules in the navigation and picks the dashboard section; no page is hidden and no API call changes.
All three use the same backend. No change was needed.

## 4. Defects found by the live runs and fixed

1. The page always sends the sheet name; with an explicit sheet (and for every CSV) the header row was counted as a
   data row in the per-sheet accounting (rows read 34,201, header rows 0). Fixed: the main sheet's counts are set from
   the header row actually used, for every reading path; reconciliation now also requires the worksheets' data rows to
   add up. Tests: `test_the_header_row_is_counted_once_however_the_table_is_read` (4 cases) and the page-flow test;
   three of them fail without the fix.
2. Gas closure excluded a row from every species group when any group had an impossible value: 489 rows of
   `Plt5_PG` were dropped because the `Plt6_RawSNG` sensors had failed. Fixed: exclusion per group. The `Plt5_PG` mean
   sum changed from 90.90 % to 90.61 % (34,199 rows used instead of 33,710). The test assertion added for it fails on
   the old rule.
3. The time-series notice sat below a 22-row mapping table; moved above it.
4. The PDF limitations repeated each blocked module's full message and listed model caveats for models that had not
   run; they now state what each blocked module needs and give caveats only for models that ran.
5. The workflow page's sheet picker showed "Sheet1" when the reader had combined Sheet1 and Sheet2; it now offers
   "All matching sheets (Sheet1 + Sheet2)" as on the batch-import page.
6. M8 recommended a cold gas efficiency of 104.02 % with no explanation on the dashboard or in the PDF. The value is
   correct (CGE counts only the fuel's LHV as input; the point needs 4.35 MJ/kg of external heat, see
   `docs/methodology/optimization.md` §4.4 and §22.5); the dashboard and the PDF conclusions now say so.
7. M2 gives the same char yield (0.301 kg/kg daf) for every feedstock, because its kinetics do not depend on
   composition. The PDF no longer draws identical bars as a "per feedstock" comparison; it states the value and why.

## 5. Live end-to-end runs through the frontend

Method: the Docker stack (API, worker, PostgreSQL, Redis) with the Vite frontend, in the browser pane. The real file
was put into the workflow page's own file input (`DataTransfer`, `change` event), so the page's handler, encoding,
analysis call, launch button and dashboard all ran; only the operating system's file dialog was not exercised. The
files were staged temporarily under `frontend/public/_e2e_tmp/` and removed afterwards.

### 5.1 `Data_MPC_Syngas.xlsx` (measured plant time series)

| Item | Result |
|---|---|
| File | 1,976,203 bytes, SHA-256 `1b8b8b30…df7f71`, one sheet (`Sheet1`), 14 columns |
| Workflow | `ab781363-bc77-4fe0-b863-983ff2827403`, `completed_with_warnings`; about 30 s analysis and 40 s registration in Docker |
| Accounting | 34,201 rows read = 1 header + 34,200 data; 34,199 complete + 1 with invalid cells = 34,200; reconciled; nothing dropped or changed |
| Invalid cells | 6 `NaN` cells in Sheet1 row 33407, kept and flagged |
| Time axis | 0 to 9.4997, strictly increasing, constant step 0.000277778 (1.000 s if the unit is hours; the file states no unit) |
| Impossible gas values | `Plt6_RawSNG_H2/CO/CO2/CH4`: 489, 489, 489, 487 values below −0.5, mostly exactly −25.0 or −24.99 (a sensor code), from Sheet1 row 21762 on |
| Noise | `Plt5_PG_CO` 563 and `Plt5_PG_CH4` 720 values between −0.158 and 0 (instrument noise) |
| Gas closure | `Plt5_PG` (5 species): 0.65–97.49 %, mean 90.61 %, 34,199 rows; `Plt6_RawSNG` (4 species): 37.70–97.16 %, mean 90.78 %, 33,711 rows (489 excluded); never above 100 % |
| Tracking (measurement − reference) | `Plt2_RawSNGVolFlow`: bias +0.0322, MAE 0.0620, RMSE 0.193, max 1.64; `Plt4_MethTemperature`: bias +7.50, MAE 8.82, RMSE 43.3, max 260.5 (column units) |
| Frozen values | `Plt5_PG_C2H4` constant for 5,100 consecutive samples |
| Modules | M0 warning, M5 warning (measured-data checks); M1–M4, M6–M8 blocked, each naming the inputs it needs |
| Simulation runs created | none |

Two earlier registrations of the same file (`3503624c…`, `1fef35c1…`) were made before defects 1 and 2 were fixed; they
remain in the database unchanged (their accounting shows 0 header rows, and the second keeps the old `Plt5_PG` closure
of 33,710 rows).

### 5.2 `data_NEW_biomasses.xlsx` (feedstock analyses, two sheets)

| Item | Result |
|---|---|
| File | 93,250 bytes, SHA-256 `66ef1084…331890`; Sheet1 (header + 62 rows) and Sheet2 (6 rows, no header, same 19 columns, appended) |
| Header | Repaired and reported for confirmation: cell 1 held 3 labels, cell 7 held 2; 1 blank header cell with no data column dropped |
| Accounting | 69 rows read = 1 header + 68 data; 59 accepted + 9 invalid = 68; reconciled |
| Refused rows | 9 rows without a sample name (Sheet1 rows 15, 18, 19, 26, 55, 60–63): listed with the reason, not imported, not filled in |
| Workflow | `b19e446d-ceb5-43c7-b3ee-9276f2cb110a`, `completed_with_warnings`, about 2.5 min in the worker |
| M1 | 59/59 characterized; HHV (db) 17.85–22.70 MJ/kg |
| M2–M4 | 25/25 each (the default limit of 25 simulated feedstocks; 34 deferred, stated in the module message). M2 char yield 0.301 kg/kg daf for all (see defect 7). M4 at 850 °C, air, ER 0.28: CGE (LHV) 82.3–95.4 %, gas LHV 6.19–6.73 MJ/Nm³ |
| M5 | 25/25 audited, all mass, element and energy closures passed, 0 anomalies |
| M6 | Digital Twin ready for the 25 runs |
| M7 | ML HHV for 59/59 (ultimate model 17.95–21.66 MJ/kg), labelled `ml_prediction`, never replacing the measured HHV |
| M8 | 1 NSGA-II study (almond hulls, air), 36 evaluations, 5/5 Pareto points verified; recommended 1166.1 °C, ER 0.171, CGE 104.02 % with Q⁺ 4.35 MJ/kg, gas LHV 8.30 MJ/Nm³. Search settings and saving candidates as runs remain pending team approval |

## 6. Database verification after the live runs

| Check | Before | After |
|---|---|---|
| Simulation runs | 162 | 296 (+59 characterization, +25 pyrolysis, +25 flowsheet, +25 gasification, all from workflow `b19e446d`) |
| Original 97 runs, checksum | `41170f4c499b599577c84fa1ae2aabab` | unchanged |
| The 162 runs from before the test, checksum | `b2767a23e326e01253641f1f78cd69d6` | unchanged |
| Workflows | 2 | 6 (3 time-series registrations, 1 biomass workflow) |
| Optimization studies / candidates | 2 / 162 | 3 / 243 |
| Alembic | `0005` | `0005` |
