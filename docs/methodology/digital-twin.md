# MSD: Digital Twin v1 — simulation-driven virtual twin (M6)

| | |
|---|---|
| Status | **Implemented and verified, 2026-11-29 (v1.0.0)**, with the defaults D-DT-1 … D-DT-8 (§7) awaiting team confirmation. Verification: §8. **Extended 2026-12-04 at the user's request (v1.1.0):** unsaved what-if states, operating conditions, mass and energy flows, state comparison, one-variable sensitivity and the G1 objectives of a state (D-DT-9 … D-DT-11, §10). Every value still comes from M1–M5 or the M8 evaluator; nothing is measured or live. |
| Milestone | M6 (architecture §8, approved requirement A-3: steady-state Digital Twin v1 with synchronized biomass and gas flow, temperature distribution, zones and controls; A-9: driven by simulation results only) |
| Code | `backend/app/services/twin.py`, `backend/app/api/v1/twin.py` (state assembly); `backend/app/services/twin_analysis.py` (sensitivity, G1 state; §10); `frontend/src/features/twin/` (3D view, `TwinAnalysis.tsx`, `whatIfModel.ts`) |
| Depends on | M1–M5, unchanged; the M8 G1 evaluator (`pyroverse_opt`, unchanged) for D-DT-11. The twin adds **no physics**. |

## 1. Purpose

Show a saved run in 3D: the equipment and streams of its route, each drawn from the run's computed results, with controls to inspect every unit and stream and to play back the one computed time series.

**Terminology (architecture §1).** There is no physical plant and no live data link. v1 is therefore a **simulation-driven virtual twin**: it shows stored, recomputed simulation state, not measurements.

## 2. What the models compute, and what the twin can show

| Quantity | Computed by | Shown in the twin |
|---|---|---|
| Units of the route and their connections | M3 | Equipment and transfer lines, laid out by flow order |
| Unit outlet temperatures (0-D) | M2 (final temperature), M4 (equilibrium temperature), M3 (splitter, separator, transfer) | Uniform unit colour on a fixed °C scale |
| Stream mass flows, temperatures, energies, compositions | M3, recomputed by M5 | Particle density along each line ∝ mass flow; values in the inspector |
| Unit heat duties, closure residuals | M2, M4, M3; balances by M5 | Inspector |
| Pyrolysis conversion along the temperature programme (wood, gas, tar, char vs time; T vs time) | M2 kinetics (Thurner, Mann & Beck 1980) | **Playback** of the pyrolyzer |
| Spatial temperature or composition fields, zone boundaries | **Nothing**. M2 and M4 are 0-D; the 1-D zone model is not built | Not shown. Gasifier zones are a labelled conceptual overlay without values |
| Equipment dimensions | **Nothing**. No scale-up model (D-6) | Conceptual geometry, not to scale |
| Gas and solid velocities | **Nothing**. They need geometry | Particle speed is fixed and stated as not physical |

## 3. Data source

The twin of a saved run is assembled by the backend:
1. The run is re-solved from its stored inputs: M2 runs as flowsheet route B, M4 runs as route A, M3 runs as saved (M5 D-EC-10).
2. The M5 reproduction check confirms the stored outputs are reproduced.
3. The M5 engine audits every unit.
4. Routes with a pyrolyzer get the M2 time series from a direct M2 run with the same programme, pressure and product data. The final state of that series must equal the flowsheet's pyrolyzer products (relative 10⁻⁹).

The frontend only plays back this state (architecture §8). Its only arithmetic is display mapping:
- temperature → colour;
- mass flow → particle count;
- interpolation of the stored time series between its computed points, for smooth playback (labelled).

## 4. Representation rules (D-DT-2, D-DT-3)

- Every element carries a badge.
  - **Conceptual representation (0-D, drawn uniformly):** every unit in v1.
  - **Simulated spatial result:** only when a 1-D profile exists. There is none in v1, so this badge does not yet appear.
- **0-D units are drawn uniformly at their outlet temperature**, the well-mixed convention of a 0-D unit.
  - For the pyrolyzer this is the final programme temperature. During playback it follows the computed T(t).
  - The gasifier interior is uniform at the equilibrium temperature. The drying, pyrolysis, oxidation and reduction zones can be shown as an outline labelled "conceptual, not simulated", without temperatures.
- Geometry is conceptual and not to scale (no scale-up model, D-6).
- A unit without a single outlet temperature is drawn neutral grey with the reason. No v1 unit is in that case: each has one outlet temperature.

## 5. Display mappings (D-DT-4, D-DT-5)

**Temperature colour.** A fixed scale from 25 °C to 1200 °C (the M5 gas-phase range), with an on-screen colour bar in °C.
- The colormap is a perceptually uniform sequential map: matplotlib "inferno", restricted to its 0.2–1.0 range so that 25 °C stays visible on the dark background.
- 9 stops, sampled from matplotlib's `_cm_listed.py` (indices 51 … 255): #420a68, #6c186e, #932667, #bc3754, #dd513a, #f3761b, #fca50a, #f6d746, #fcffa4. Linear interpolation in sRGB between them.
- A fixed scale makes colours comparable between runs.

**Particles.** Each line's particle count is proportional to its computed mass flow, relative to the largest flow in the run; every line with flow shows at least one particle. Colour follows the stream type: solid, vapour or gas. Speed is the same on every line and carries no meaning.

**Playback.**
- Time axis: residence time since the feed entered the pyrolyzer, in minutes, from the M2 solution (201 points). It plays at 60×, 300× or 1200× model time, with a scrubber.
- Between computed points, values are interpolated linearly for display; the inspector states the nearest computed point.
- Routes without a pyrolyzer (A) have no computed time series. The equilibrium gasifier is time-independent, so playback is disabled there with the reason.

## 6. Interface (no redesign)

> Superseded on 2026-12-05 by the plant redesign (§11, D-DT-12). This section describes v1.0 and v1.1.

The existing Digital Twin page keeps its layout: the 3D view on the left, View and Inspector panels on the right.
- **Without a run selected**, the existing conceptual gasifier view is unchanged.
- **With a run selected**, the page shows:
  - the plant scene (units, lines, particles, labels with ID and temperature);
  - a temperature colour bar;
  - badges for every display rule;
  - play, pause, speed and a scrubber for the pyrolyzer time series, with a chart of the fractions and temperature against time and a cursor;
  - an inspector for the selected unit or stream (computed metrics, closure from M5, inlets and outlets).
- **Controls:** orbit, zoom and pan, camera reset, labels and auto-rotate.
- **Links (added 2026-12-04):** the selected run is kept in the address (`/twin?run=<id>`). Run history and the saved-run banners of the pyrolysis, gasification and process pages open a run directly in the twin and in the M5 balance audit (`/calculations?run=<id>`, audited on arrival; the audit only reads the run).

## 7. Defaults (awaiting team confirmation)

| ID | Default |
|---|---|
| D-DT-1 | Scope: simulation-driven virtual twin of one saved M2, M3 or M4 run; steady state plus the M2 time series; no live or sensor data |
| D-DT-2 | Every unit is a conceptual 0-D representation drawn uniformly at its outlet temperature; gasifier zones are an unvalued conceptual overlay |
| D-DT-3 | Conceptual geometry, not to scale, until a scale-up model exists (D-6) |
| D-DT-4 | Fixed 25–1200 °C colour scale (inferno 0.2–1.0) with a colour bar |
| D-DT-5 | Particle count ∝ mass flow; particle speed not physical (no velocities computed) |
| D-DT-6 | Playback only of computed time series (M2); linear interpolation between computed points for display |
| D-DT-7 | Twin state re-solved from stored inputs, with the M5 reproduction check and M5 audit shown |
| D-DT-8 | Nothing stored: the twin is recomputed on request |
| D-DT-9 | What-if states (added 2026-12-04): the request of the shown state with edited operating parameters, solved by M3 exactly as the process page solves it and audited by M5; never stored; labelled "unsaved what-if" wherever it is shown |
| D-DT-10 | Sensitivity (added 2026-12-04): one variable at a time, 2–25 values entered by the user, one full M3 solve per value with every other input held; refused values reported with the model's reason, never extrapolated or interpolated |
| D-DT-11 | Objectives of a state (added 2026-12-04): the approved G1 pair and optional user-entered constraints from the M8 evaluator for one gasifier state (route A, air or oxygen, specified temperature, 101.325 kPa, agent at 25 °C); no search |
| D-DT-12 | Plant view (added 2026-12-05): the twin draws a connected plant — feed handling, dryer, splitter, pyrolysis, cyclone, char cooling, vapour condenser, gasifier, gas cleaning, syngas holder — with the route's computed units and streams placed on it; equipment without a model is labelled "not modelled" and only passes its computed stream through; particle density per unit length of line ∝ mass flow (§11) |

## 8. Verification

The twin adds no physics, so its verification checks that what is drawn equals what the models computed. None of it is experimental validation (D-7).

### 8.1 Automated tests

**Backend:** `backend/tests/test_twin.py`, 9 tests.
- For routes A–D, each twin contains exactly the route's units and their streams. Each run is reproduced and its balances close.
- Every unit is drawn at its outlet temperature.
- The pyrolyzer time series is the M2 solution:
  - it starts at T₀ and ends at T_f after ramp + hold;
  - wood + gas + tar + char = 1 (within 10⁻⁹) at every point checked;
  - its final state equals the flowsheet's pyrolyzer products.
- M4 runs have no time series and state why. The gasifier metrics are present.
- The representation rules are stated. Characterization runs and unknown runs are refused at the field.

**Frontend:** `frontend/src/features/twin/TwinPage.test.tsx`, 7 tests.
- Inferno end points, and grey for an unknown temperature.
- Particle counts proportional to mass flow.
- Layout in flow order.
- Linear interpolation of the time series.
- The conceptual view without a run.
- The plant twin: scene inputs, badges, colour bar, scrubbing changes the pyrolyzer temperature, inspector with closure.
- Playback disabled without a time series.

**Totals after M6:** physics 232, backend 130, frontend 85 tests, all passing. `ruff check` and the TypeScript check are clean.

### 8.2 Browser workflow on the running stack (2026-11-29, code `bf70a60-dirty`)

Feed: sugarcane bagasse (Nunes et al. 2021) with the Channiwala & Parikh HHV estimate. Runs:
- flowsheet route D (split 0.4; pyrolysis product data are **test inputs**, run named TEST);
- M4 air gasification at 800 °C, ER 0.3.

WebGL was rendered with SwiftShader in headless Edge.

| Check | Result |
|---|---|
| Twin API, route D | Reproduced, closed, time series consistent; 4 units, 9 streams, 201 time points |
| No run selected | Original conceptual gasifier view unchanged |
| Route D twin | All representation badges and the 25–1200 °C colour bar shown |
| 3D labels equal the API's outlet temperatures | M-102 25 °C, R-201 375 °C, S-202 375 °C, R-301 800 °C |
| Inspector, gasifier | T 800.0 °C, H₂ 24.042 mol% (dry) and "Balances close" equal the API |
| Inspector, syngas line | 106.174 kg/h, equal to the API |
| Scrubbing to t = 21 min | 235.0 °C, the stored M2 value. The pyrolyzer label shows 235 °C |
| Play at 300× | Advanced 12.9 min of model time in 2.5 s (expected 12.5) |
| M4 run | Playback disabled; "time-independent" reason shown |
| Browser console | No errors |
| Regression | M1 21/21, heating value 14/14, M2 13/13, M4 11/11, M3 12/12, M5 16/16 browser checks pass |

**Defects found and fixed during verification:**
- The playback clock lost time when several animation frames arrived before a re-render. It now advances a ref in the loop.
- Switching runs remounted the conceptual 3D view while loading; a loading panel is shown instead.
- Units sharing a flow column overlapped on screen; rows are spread further and the camera is raised.

Screenshots are in `reports/2026-11-29_m6_twin_verification/` (kept out of version control).

## 9. Limitations

- **No spatial results.** No temperature field, zone boundary or velocity is computed, so none is shown. They need the 1-D zone model (M4 roadmap) and scale-up geometry (D-6).
- **Geometry and particle speed are not physical.** Particle density is the only flow information in the animation.
- **One time series.** Playback covers only the M2 pyrolyzer; the rest of the plant is steady state.
- **No live data link.** Coupling to measurements would need the planned data-ingestion interface (architecture §1).
- **No experimental validation (D-7).**
- **What-if states are model results.** They change operating parameters only; the route, product data and char analysis of the saved run are kept. They are not stored, and cannot be saved from the twin (save a run on its module page).
- **Sensitivity is local and one variable at a time.** No interactions between variables, no uncertainty propagation, no global sensitivity indices.
- **The G1 check covers one state.** It is not an optimum; the M8 search is not built (optimization.md §20).

## 10. What-if states and analyses (added 2026-12-04)

**Request.** The user asked for interactive reactor parameters, temperature and operating-condition views, feed configuration, process state, scenario comparison, material and energy flows, optimization objectives and constraints, sensitivity analysis and performance comparison, **implemented where the existing models support them**, with every displayed value from a simulation or a clearly labelled example, and no fake live sensor data.

| Panel | Source of every value | What it shows |
|---|---|---|
| Interactive reactor parameters (what-if) | `POST /twin/what-if`: M3 (with M2 and M4 inside it), audited by M5 | Feed (any saved characterization run), feed rate and basis, route D split, pyrolysis final temperature, heating rate and hold time, gasifying agent, temperature mode, temperature, ER, S/B. The solved state replaces the 3D state, with an "unsaved what-if" badge, and a list of the inputs changed from the saved run |
| Operating conditions | The shown state(s) | Unit outlet temperatures (on the fixed colour scale when one state is shown) and unit heat duties; saved run and what-if side by side |
| Material and energy flows | The M3 solution's Sankey data and totals; stream energies from M5 conventions | Mass and energy Sankey, plant totals and residuals, stream table. The energy Sankey is withheld when an energy is missing (D-EC-6) |
| Process performance comparison | The shown state(s) and up to three other saved runs, each re-solved by `GET /twin/{id}` | Every computed metric by unit, with differences from the first column |
| Sensitivity analysis | `POST /twin/sensitivity`: one M3 solve per value | One output against one variable, the shown state marked; refused points listed with their reason; closure checks counted |
| Optimization objectives and constraints | `POST /twin/objectives`: `pyroverse_opt.evaluate` and `G1Problem.classify` | CGE and Q⁺ with provenance (estimated when the feed HHV is the correlation estimate, Rule 2); each entered constraint with g and its scaled violation; the two-call and audit checks; the §15 labels; whether the state lies in the G1 default bounds |

**What is not built, and why.**
- **No live or sensor data.** There is no plant and no data-ingestion interface (§9); nothing on the page claims real-time monitoring.
- **No optimization search.** Its settings (optimization.md §18 steps 4–7) are not approved.
- **No change to the completed Scenario comparison page** (optimization.md Q10 is open). Run comparison is in the twin instead.
- **No new physics, no stored results, no migration.** The saved-run endpoint `GET /twin/{run_id}` keeps every field; it gains `request`, `totals`, `sankey_mass` and `sankey_energy`.

**Verification.**
- Backend `tests/test_twin_analysis.py`, 14 tests:
  - the what-if of a saved run's request reproduces its twin exactly (routes A–D, and M2 and M4 runs) and stores nothing;
  - a what-if equals the flowsheet solve of the same request; out-of-range inputs are refused at the field;
  - each sensitivity point equals a direct solve at that value; model refusals are per point; impossible sweeps are refused;
  - G1 objectives agree with the twin's CGE (relative 10⁻⁹); constraints use the fixed scales; non-G1 states and feeds without HHV are refused; labels for a scanned library feed with estimated HHV.
- Frontend `TwinAnalysis.test.tsx` (6 tests) and `whatIfModel.test.ts` (7 tests): only edited inputs change; admissibility checks; sweep requests; G1 request without default constraints; flows; comparison with other saved runs.
- Browser check (2026-12-04, code `ecb0ff7`):
  - Setup: production build (`vite preview`) in Edge WebView2 on Intel UHD 620 (WebGL 2 through ANGLE/Direct3D 11), against an API on a restored copy of the stored runs.
  - Route D run `7a6ddf6e`: the 3D labels show M-102 25 °C, R-201 375 °C, R-301 800 °C and S-202 375 °C.
  - What-if at 900 °C: R-301 shows 900 °C. R-301 heat (8.545 kW) and plant external heat (−3.48 kW) equal the flowsheet solve of the same request. Only `gasifier.temperature_c` is listed as changed. The run count stays 97.
  - Sweep from 800 to 1000 °C, 9 points: all 9 solved with closure passed; the estimated-HHV note is shown.
  - G1 on the route D state: "does not apply".
  - G1 on M4 run `83aeea6d`: feasible, CV 0. CGE 0.8515 and Q⁺ 0.3317 MJ/kg equal the API, with the study labels and a two-call difference of 2.7 × 10⁻¹¹.
  - 5000 °C is refused at the field with the model's reason, and the saved state stays shown.
  - With the API stopped, the page shows "Twin not available".
  - Rendering cost per frame: 30 draw calls, 0.4–1.6 ms CPU, about 0.1 ms GPU. The frame rate was not measured because the pane was in the background (throttled to 1 Hz).

## 11. Plant redesign (added 2026-12-05, D-DT-12)

**Request.** Replace the isolated reactor diagram with a realistic, connected 3D biomass pyrolysis and gasification plant (hopper, conveyor, feed preparation, dryer, pyrolysis reactor, gasifier, cyclone, gas cleaning, syngas outlet, biochar and bio-oil collection), driven by the existing backend results, with no fake data, respecting routes A–D, on an 8 GB laptop. No backend, API or model change.

**What each piece of equipment stands for.** The plant (`frontend/src/features/twin/plant/plantModel.ts`) maps every twin node onto one piece of equipment:

| Kind | Equipment | Shown values |
|---|---|---|
| Computed unit | M-102 splitter, R-201 auger reactor, S-202 cyclone, C-205 cooling screw, R-301 downdraft gasifier | Outlet temperature, heat duty, closure and metrics from the twin; pressure only as the run's specified input (R-201, R-301) |
| Flowsheet boundary | F-101 hopper (Feedstock), K-301 blower (Agent supply), T-302 ash bin (Solid residue), V-501 syngas holder (Product gas), T-206 biochar bin (Char collection), E-203 condenser (Vapour and gas collection) | The computed streams that start or end there |
| Not modelled, stream passes | CV-101 conveyor, FP-101 shredder, D-101 dryer, G-401 wet scrubber | The computed stream that passes, unchanged, labelled "not modelled" (for example, the feed reaches the reactors at its as-received moisture) |
| Not modelled, no stream | T-204 bio-oil receiver | None: condensation is not modelled, so bio-oil is not separated from the vapour stream; the condensable tar of that stream is shown as part of the stream |

Drawing a unit as a specific type (auger reactor, cyclone, cooling screw, downdraft gasifier) does not change its model: the inspector says, for example, that S-202 is an ideal separator drawn as a cyclone.

**Routes.** The plant layout is fixed; a run's streams decide which lines carry flow and which equipment is in the route. Equipment outside the route is drawn as a translucent ghost and labelled "not in route". Without a run, the plant can outline any template route (A–D) or all of them, with no values; the connections follow the flowsheet engine's route definitions. A stream whose end points the plant does not know is listed as not drawn; a known pair without a plant path is drawn as a straight line, so no computed stream goes missing.

**Display rules (changes to §4–§6).**
- Units: the process volume (bed, vortex, heater bands) of each computed unit is drawn uniformly in the colour of its outlet temperature (D-DT-2, D-DT-4); shells, structure and pipes use fixed materials. Hot units add a glow whose strength follows that temperature.
- Particles: density per unit length of line ∝ computed mass flow relative to the largest flow of the state (2.4 particles per scene unit for the largest flow, at least one on any line with flow, at most 160 per line). Lines now differ in length, so a count ∝ mass flow (v1) would show long lines as sparse. Speed stays fixed and not physical (D-DT-5).
- Pulses along the pipes show flow direction only; without a run they are the only flow indication.
- Cutaway: reactor, separator, dryer, scrubber and condenser walls are open on the side facing the camera, under a glass wall; the toggle closes them.
- Gasifier zones stay a conceptual outline without values (§4), now selectable on R-301 in the plant.
- Labels show tag and computed temperature in the overview; names appear when the camera is close, or on hover and selection.

**Interface.** One plant view with and without a run: a simulation-status card (no data, recomputing, computed with checks, unsaved what-if, not available), camera presets (plant, feed, pyrolysis, gasification, top), zoom, focus on the selected equipment and reset, an information panel over the view with the selected element's key values (or why there are none), the inspector, and the equipment list. Playback, the timeline chart, the run state and all §10 analyses are unchanged.

**Cost.** One canvas; shared materials; static parts of each piece of equipment merged into one mesh per material (about 490 → 185 draw calls per frame for route D); shadow map drawn only when the scene changes; environment reflections rendered once from in-scene light panels (no image download); instanced flanges, pipe supports and particles; continuous rendering only while something moves and the canvas is visible; resolution drops when the frame rate does; a "Shadows and full resolution" toggle for slow graphics. No new dependency.

**Verification (2026-12-05, code `ecb0ff7` + working tree).**
- Frontend: `plantModel.test.ts` (11 tests: continuous paths, a path for every route connection, equipment states per route, no invented streams, unknown connections, particle density) and `TwinPage.test.tsx` (plant without data, route outline, pass-through equipment, inspector, information panel); the v1 tests of the flow-order layout and particle count were removed with that code. Whole suite 155/155 with three workers. Under full parallel load on the development machine (Docker, dev server and an animated 3D page open), single tests time out at random, also in unrelated pages; `TwinAnalysis.test.tsx` now allows for the lazy import as `TwinPage.test.tsx` already did.
- Browser, Vite dev server against the Docker stack (97 stored runs, unchanged after the checks): route D run `7a6ddf6e` shows M-102 25 °C, R-201 375 °C, S-202 375 °C, R-301 800 °C, C-205 not in route; route C run `9310b9e7` shows C-205 25 °C, M-102 and T-206 not in route; route B run `8e7bb82c` ghosts the gasification line; playback at t = 12 min shows R-201 at 145 °C; a what-if at 900 °C on M4 run `83aeea6d` shows R-301 at 900 °C with the "unsaved what-if" status; selecting the reactor in 3D, focus, presets and the zone overlay work; no console errors.
- The frame rate was not measured: the preview pane runs in the background (throttled to 1 Hz).
