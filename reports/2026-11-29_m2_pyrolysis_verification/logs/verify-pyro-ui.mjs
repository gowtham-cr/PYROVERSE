// End-to-end UI verification of the M2 pyrolyzer against the running stack.
// Usage: node verify-pyro-ui.mjs <frontendOrigin> <apiOrigin> <screenshotDir>
// Product data entered here are arbitrary test inputs; the saved run is named TEST accordingly.
import puppeteer from "puppeteer-core";

const [FE, API, out] = process.argv.slice(2);
const results = [];
const check = (name, ok, observed = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${observed ? "  ->  " + observed : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body) => {
  const r = await fetch(`${API}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
};

// Feed: the cited bagasse record with the opt-in correlation estimate (so energy results are labelled estimates).
const lib = await (await fetch(`${API}/api/v1/feedstocks`)).json();
const rec = lib.records.find((r) => r.id === "sugarcane-bagasse-nunes-2021");
const feed = await post("/api/v1/runs/biomass", {
  name: "Sugarcane bagasse — Nunes et al. (2021), estimate HHV [pyrolysis verification]",
  feedstock_id: rec.id,
  ...rec.inputs,
  hhv_estimate_method: "channiwala_parikh_2002",
});
check("feed run created", feed.status === 201, feed.json.id);
const feedId = feed.json.id;

const browser = await puppeteer.launch({
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: "new",
  userDataDir: `C:/Users/DELL/AppData/Local/Temp/claude/2d824241c662de64/e7eb592d-d327-440b-8e77-aa7b3e1a155d/scratchpad/pp-py-${Date.now()}`,
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1.5 },
});
const page = await browser.newPage();
const consoleErrors = [];
page.on("console", (m) => m.type() === "error" && !/Failed to load resource: .*\b422\b/.test(m.text()) && consoleErrors.push(m.text()));
page.on("pageerror", (e) => consoleErrors.push(String(e)));

async function fieldByLabel(text) {
  const id = await page.evaluate((t) => [...document.querySelectorAll("label")].find((x) => x.textContent.trim().startsWith(t))?.htmlFor, text);
  return id ? page.$(`[id="${id}"]`) : null;
}
async function setField(label, value) {
  const el = await fieldByLabel(label);
  await el.focus();
  await page.keyboard.down("Control");
  await page.keyboard.press("KeyA");
  await page.keyboard.up("Control");
  await page.keyboard.press("Backspace");
  if (value !== "") await el.type(String(value));
}
const clickButton = (re) => page.evaluate((s) => [...document.querySelectorAll("button")].find((b) => new RegExp(s).test(b.textContent)).click(), re);
const statusText = () => page.$eval('[aria-live="polite"]', (e) => e.innerText.trim());
async function waitFor(fn, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = await fn();
    if (v) return v;
    await sleep(200);
  }
  return null;
}
const resultsText = () => page.$eval('[data-testid="pyrolysis-results"]', (e) => e.innerText).catch(() => "");

await page.goto(`${FE}/pyrolysis`, { waitUntil: "load" });
await page.waitForFunction((id) => [...document.querySelectorAll("option")].some((o) => o.value === id), { timeout: 30000 }, feedId);
const feedSelect = await fieldByLabel("Feedstock");
await feedSelect.select(feedId);
await setField("Run name", "TEST (pyrolysis verification; product data are not measurements)");

// 1. Kinetics and mass balance only
await clickButton("Run simulation");
await waitFor(async () => /Calculated by backend/.test(await statusText()));
const body = {
  name: "x",
  feed_run_id: feedId,
  programme: { t0_c: 25, tf_c: 375, heating_rate_k_min: 10, hold_min: 30 },
  feed_rate_kg_h: 10,
  feed_rate_basis: "ar",
  pressure_kpa: 101.325,
  particle_size_mm: null,
  products: {},
};
const api1 = (await post("/api/v1/pyrolysis/simulate", body)).json;
let t = await resultsText();
const ui = (key) => api1.yields_daf[key].value.toFixed(3);
check(
  "yields shown equal the API (gas, tar, char)",
  ["gas", "tar", "char"].every((k) => t.includes(ui(k))),
  ["gas", "tar", "char"].map((k) => `${k} ${ui(k)}`).join(", "),
);
check("char yield reproduces the source's char fraction (0.30)", Math.abs(api1.yields_daf.char.value - 0.3018) < 0.002, api1.yields_daf.char.value.toFixed(4));
check("mass balance closes", Math.abs(api1.mass_balance_residual_kg_h) < 1e-9, String(api1.mass_balance_residual_kg_h));
check("energy balance reported incomplete without product data", /Energy balance incomplete — needs:/.test(t) && api1.energy.total_kw === null);
check("drying heat shown", api1.energy.drying_kw.value > 0 && t.includes(api1.energy.drying_kw.value.toFixed(2)), api1.energy.drying_kw.value.toFixed(3) + " kW");
check("share of conversion outside the fitted range shown", t.includes((100 * api1.conversion_outside_fitted).toFixed(1)), (100 * api1.conversion_outside_fitted).toFixed(1) + " %");
await page.evaluate(() => document.querySelector('[data-testid="pyrolysis-results"]')?.scrollIntoView({ block: "start" }));
await page.screenshot({ path: `${out}/11_pyrolysis_yields.png` });

// 2. With product data (test inputs) the energy balance closes and carries the estimate label
const product = { "Gas CO": "30", "Gas CO2": "60", "Gas CH4": "6", "Gas H2": "4", "Char HHV": "28", "Tar HHV": "17", "Solid residue c_p": "1.5", "Tar enthalpy rise": "0.9" };
for (const [label, v] of Object.entries(product)) {
  // "Gas CO" must not match "Gas CO2": pick the label whose text is exactly the species
  const id = await page.evaluate((l) => [...document.querySelectorAll("label")].find((x) => x.childNodes[0]?.textContent?.trim() === l || x.textContent.trim().replace(/mol%.*$/, "").trim() === l)?.htmlFor, label);
  const el = await page.$(`[id="${id}"]`);
  await el.focus();
  await page.keyboard.down("Control");
  await page.keyboard.press("KeyA");
  await page.keyboard.up("Control");
  await page.keyboard.press("Backspace");
  await el.type(v);
}
await clickButton("Run simulation");
await waitFor(async () => /Calculated by backend/.test(await statusText()));
await sleep(300);
const api2 = (
  await post("/api/v1/pyrolysis/simulate", {
    ...body,
    products: {
      gas_composition_mol_pct: { CO: 30, CO2: 60, CH4: 6, H2: 4 },
      char_hhv_mj_kg: 28,
      tar_hhv_mj_kg: 17,
      solid_cp_kj_kg_k: 1.5,
      tar_enthalpy_rise_mj_kg: 0.9,
    },
  })
).json;
t = await resultsText();
const e2 = api2.energy;
check(
  "total heat demand shown and equals the sum of its terms",
  e2.total_kw && t.includes(e2.total_kw.value.toFixed(2)) &&
    Math.abs(e2.total_kw.value - (e2.drying_kw.value + e2.reaction_25c_kw.value + e2.sensible_kw.value)) < 1e-9,
  e2.total_kw ? e2.total_kw.value.toFixed(3) + " kW" : "none",
);
check("energy results depending on the estimated feed HHV are labelled estimates", e2.total_kw?.provenance === "estimated_correlation" && /correlation estimate/.test(t));
await page.evaluate(() => [...document.querySelectorAll("h2")].find((h) => /Energy balance/.test(h.textContent))?.scrollIntoView({ block: "center" }));
await page.screenshot({ path: `${out}/12_pyrolysis_energy.png` });

// 3. Above the verified range: refused at the field
await setField("Final temperature", "500");
await clickButton("Run simulation");
const refused = await waitFor(async () => /450/.test(await statusText()) && (await statusText()));
const tfInvalid = await (await fieldByLabel("Final temperature")).evaluate((el) => el.closest("div")?.parentElement?.innerText ?? "");
check("final temperature 500 °C refused with the 450 °C limit", !!refused && /450/.test(tfInvalid), refused || "");
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: `${out}/13_pyrolysis_refused.png` });

// 4. Back in range, save, report
await setField("Final temperature", "375");
await clickButton("Run simulation");
await waitFor(async () => /Calculated by backend/.test(await statusText()));
await clickButton("Save run");
await page.waitForSelector('[role="status"]', { timeout: 15000 });
const banner = await page.$eval('[role="status"]', (e) => e.innerText.replace(/\s+/g, " "));
const runId = (banner.match(/Run ([0-9a-f]{8})/) || [])[1];
check("pyrolysis run saved", !!runId, banner);
const runs = await (await fetch(`${API}/api/v1/runs/full?kind=pyrolysis`)).json();
const saved = runs.find((r) => r.id.startsWith(runId));
await page.goto(`${FE}/reports?run=${saved.id}`, { waitUntil: "load" });
await page.waitForFunction(() => /Methods and references/.test(document.body.innerText), { timeout: 15000 });
const rep = await page.evaluate(() => document.querySelector("main").innerText);
check("report shows inputs, results, kinetic source and references", /Temperature programme/.test(rep) && /Kinetic source/.test(rep) && /thurner_mann_1980/.test(rep) && /Mass balance/.test(rep));
await page.screenshot({ path: `${out}/14_pyrolysis_report.png` });

check("no browser console errors during the workflow", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
await browser.close();
const fails = results.filter((x) => !x).length;
console.log(`\n${results.length - fails} passed, ${fails} failed`);
process.exit(fails);
