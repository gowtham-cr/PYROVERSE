// End-to-end UI verification of the heating-value model against the running stack.
// Usage: node verify-hv-ui.mjs <frontendOrigin> <apiOrigin> <screenshotDir>
import puppeteer from "puppeteer-core";

const [FE, API, out] = process.argv.slice(2);
const results = [];
const check = (name, ok, observed = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${observed ? "  ->  " + observed : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: "new",
  userDataDir: `C:/Users/DELL/AppData/Local/Temp/claude/2d824241c662de64/e7eb592d-d327-440b-8e77-aa7b3e1a155d/scratchpad/pp-hv-${Date.now()}`,
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1.5 },
});
const page = await browser.newPage();
const consoleErrors = [];
page.on("console", (m) => m.type() === "error" && !/Failed to load resource: .*\b422\b/.test(m.text()) && consoleErrors.push(m.text()));
page.on("pageerror", (e) => consoleErrors.push(String(e)));

const status = () => page.$eval('[aria-live="polite"]', (e) => e.innerText.trim());
async function waitStatus(re, timeout = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const s = await status();
    if (re.test(s)) return s;
    await sleep(150);
  }
  return status();
}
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
async function selectByLabel(label, value) {
  const el = await fieldByLabel(label);
  await el.select(value);
}
const clickRadio = (text) =>
  page.evaluate((t) => [...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent.trim() === t).click(), text);
const panelText = () => page.$eval('[data-testid="heating-value"]', (e) => e.innerText).catch(() => "");
const scrollToPanel = () => page.evaluate(() => document.querySelector('[data-testid="heating-value"]')?.scrollIntoView({ block: "center" }));

async function api(body) {
  const r = await fetch(`${API}/api/v1/biomass/characterize`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

const health = await (await fetch(`${API}/api/v1/health`)).json();
check("API is PYROVERSE and healthy", health.status === "ok", JSON.stringify(health).slice(0, 120));

const lib = await (await fetch(`${API}/api/v1/feedstocks`)).json();
const rec = lib.records.find((r) => r.id === "coconut-shell-jiang-2024");

await page.goto(`${FE}/biomass`, { waitUntil: "load" });
await page.waitForFunction(() => [...document.querySelectorAll("option")].some((o) => /Jiang/.test(o.textContent)), { timeout: 30000 });
const picker = await page.evaluateHandle(() => [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "")));
await picker.select(rec.id);
await waitStatus(/Calculated by backend/);
await sleep(300);
check("no heating value until the user asks for one", /enter a measured HHV or select/.test(await page.evaluate(() => document.querySelector("main").innerText)));

// 1. Opt-in estimate
await page.click("#bio-analysis-tab-properties");
await clickRadio("Channiwala & Parikh (2002)");
await waitStatus(/Calculated by backend/);
await sleep(500);
const apiEst = (await api({ name: rec.label, feedstock_id: rec.id, ...rec.inputs, hhv_estimate_method: "channiwala_parikh_2002" })).heating_value;
let t = await panelText();
check(
  "estimate: badge, published error and API value shown",
  /Estimate · Channiwala & Parikh \(2002\)/.test(t) && /Not a measured value/.test(t) && t.includes(apiEst.hhv_constant_volume.db.value.toFixed(3)),
  `UI has ${apiEst.hhv_constant_volume.db.value.toFixed(3)}: ${t.includes(apiEst.hhv_constant_volume.db.value.toFixed(3))}`,
);
check("estimate value equals MSD TC-1 (21.009 MJ/kg db)", apiEst.hhv_constant_volume.db.value.toFixed(3) === "21.009");
check("estimate is not labelled measured", !/Measured HHV/.test(t));
check(
  "LHV from the estimate shown and labelled estimate",
  t.includes(apiEst.lhv_constant_pressure.db.value.toFixed(3)) && apiEst.lhv_constant_pressure.db.provenance === "estimated_correlation",
  apiEst.lhv_constant_pressure.db.value.toFixed(3),
);
await scrollToPanel();
await page.screenshot({ path: `${out}/07_heating_value_estimate.png` });

// 2. Measured value alongside the estimate
await setField("HHV (measured)", "20.5");
await selectByLabel("Measurement condition", "constant_volume");
await waitStatus(/Calculated by backend/);
await sleep(500);
const apiMeas = (
  await api({ name: rec.label, feedstock_id: rec.id, ...rec.inputs, hhv_measured_mj_kg: 20.5, hhv_condition: "constant_volume", hhv_estimate_method: "channiwala_parikh_2002" })
).heating_value;
t = await panelText();
check(
  "measured: badge, measured value used, estimate only as comparison",
  /Measured HHV/.test(t) && /Correlation estimate for comparison/.test(t) && /only the measured value is used downstream/.test(t),
);
check(
  "measured: LHV (db) equals the API value",
  t.includes(apiMeas.lhv_constant_pressure.db.value.toFixed(3)) && apiMeas.lhv_constant_pressure.db.provenance === "engineering_calculation",
  apiMeas.lhv_constant_pressure.db.value.toFixed(3),
);
await scrollToPanel();
await page.screenshot({ path: `${out}/08_heating_value_measured.png` });

// 3. Invalid input: HHV outside the input guard
await setField("HHV (measured)", "75");
const errStatus = await waitStatus(/less than 60|Fix highlighted|must be/i);
const hhvInvalid = await (await fieldByLabel("HHV (measured)")).evaluate((e) => e.getAttribute("aria-invalid"));
const saveDisabled = await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => /Save run/.test(b.textContent)).disabled);
check("HHV 75 MJ/kg: field marked invalid, save disabled", hhvInvalid === "true" && saveDisabled, errStatus);
await page.screenshot({ path: `${out}/09_hhv_invalid.png` });

// 4. As-received entry without moisture -> named field error
await setField("HHV (measured)", "18");
await selectByLabel("HHV basis", "ar");
const arStatus = await waitStatus(/moisture_ar/);
check("as-received HHV without moisture: error names moisture_ar", /moisture_ar/.test(arStatus), arStatus);
await selectByLabel("HHV basis", "db");
await setField("HHV (measured)", "20.5");
await waitStatus(/Calculated by backend/);

// 5. Save and report
await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => /Save run/.test(b.textContent)).click());
await page.waitForSelector('[role="status"]', { timeout: 10000 });
const banner = await page.$eval('[role="status"]', (e) => e.innerText.replace(/\s+/g, " "));
const runId = (banner.match(/Run ([0-9a-f]{8})/) || [])[1];
check("run saved", !!runId, banner);
const runs = await (await fetch(`${API}/api/v1/runs/full?kind=biomass_characterization`)).json();
const saved = runs.find((r) => r.id.startsWith(runId));
check(
  "saved run stores the heating-value inputs and outputs",
  saved?.inputs.hhv_measured_mj_kg === 20.5 && saved?.inputs.hhv_estimate_method === "channiwala_parikh_2002" && saved?.outputs.heating_value?.method === "measured",
);
await page.goto(`${FE}/reports?run=${saved.id}`, { waitUntil: "load" });
await page.waitForFunction(() => /Methods and references/.test(document.body.innerText), { timeout: 15000 });
const rep = await page.evaluate(() => document.querySelector("main").innerText);
check(
  "report: heating value, correlation disclosure and reference",
  /Heating value/.test(rep) && /Includes an HHV estimated with the Channiwala & Parikh \(2002\) correlation/.test(rep) && /channiwala_parikh_2002/.test(rep),
);
await page.evaluate(() => [...document.querySelectorAll("h4")].find((h) => /Heating value/.test(h.textContent))?.scrollIntoView({ block: "start" }));
await page.screenshot({ path: `${out}/10_report_heating_value.png` });

check("no browser console errors during the workflow", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
await browser.close();
const fails = results.filter((x) => !x).length;
console.log(`\n${results.length - fails} passed, ${fails} failed`);
process.exit(fails);
