// End-to-end UI verification of the M4 equilibrium gasifier against the running stack.
// Usage: node verify-gas-ui.mjs <frontendOrigin> <apiOrigin> <screenshotDir>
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

const lib = await (await fetch(`${API}/api/v1/feedstocks`)).json();
const rec = lib.records.find((r) => r.id === "sugarcane-bagasse-nunes-2021");
const feed = await post("/api/v1/runs/biomass", {
  name: "Sugarcane bagasse — Nunes et al. (2021), estimate HHV [gasification verification]",
  feedstock_id: rec.id,
  ...rec.inputs,
  hhv_estimate_method: "channiwala_parikh_2002",
});
check("feed run created", feed.status === 201, feed.json.id);
const feedId = feed.json.id;
const base = { name: "x", feed_run_id: feedId, agent: "air", temperature_mode: "specified", temperature_c: 800, equivalence_ratio: 0.3, steam_to_biomass: null, pressure_kpa: 101.325, agent_temperature_c: 25, steam_temperature_c: 150, feed_rate_kg_h: null, feed_rate_basis: "ar", ash_cp_kj_kg_k: null };

const browser = await puppeteer.launch({
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: "new",
  userDataDir: `C:/Users/DELL/AppData/Local/Temp/claude/2d824241c662de64/e7eb592d-d327-440b-8e77-aa7b3e1a155d/scratchpad/pp-gas-${Date.now()}`,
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
const clickRadio = (t) => page.evaluate((x) => [...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent.trim() === x).click(), t);
const statusText = () => page.$eval('[aria-live="polite"]', (e) => e.innerText.trim());
async function waitFor(fn, timeout = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = await fn();
    if (v) return v;
    await sleep(200);
  }
  return null;
}
const resultsText = () => page.$eval('[data-testid="gasification-results"]', (e) => e.innerText).catch(() => "");
const runAndWait = async () => {
  await clickButton("Run equilibrium");
  await waitFor(async () => /Calculated by backend|must|no adiabatic|outside|rejected/.test(await statusText()));
  await sleep(300);
};
const shot = async (name) => {
  await page.evaluate(() => document.querySelector('[data-testid="gasification-results"]')?.scrollIntoView({ block: "start" }));
  await sleep(2500); // chart animation
  await page.screenshot({ path: `${out}/${name}` });
};

await page.goto(`${FE}/gasification`, { waitUntil: "load" });
await page.waitForFunction((id) => [...document.querySelectorAll("option")].some((o) => o.value === id), { timeout: 30000 }, feedId);
await (await fieldByLabel("Feedstock")).select(feedId);
await setField("Run name", "Bagasse air gasification, ER 0.3, 800 °C [verification]");

// 1. Air, ER 0.3, 800 °C
await runAndWait();
let api = (await post("/api/v1/gasification/simulate", base)).json;
let t = await resultsText();
const h2 = (100 * api.composition_dry.H2.value).toFixed(1);
const lhv = api.gas_lhv_mj_nm3.value.toFixed(2);
const cge = (100 * api.cold_gas_efficiency_lhv.value).toFixed(1);
check("air: H2 (dry), gas LHV and cold gas efficiency equal the API", t.includes(h2) && t.includes(lhv) && t.includes(cge), `H2 ${h2} %, LHV ${lhv} MJ/Nm3, CGE ${cge} %`);
check("air: balances close and the post-check passes", Math.abs(api.balance.mass_residual_kg_per_kg) < 1e-8 && api.balance.element_residual < 1e-9 && api.balance.post_check_kj < 1e-6, `mass ${api.balance.mass_residual_kg_per_kg.toExponential(1)}, el ${api.balance.element_residual.toExponential(1)}, post ${api.balance.post_check_kj.toExponential(1)} kJ/mol`);
check("air: estimate labels and the no-validation statement are shown", /correlation estimate/.test(t) && /No experimental validation is claimed/.test(t));
await shot("15_gasification_air.png");

// 2. Adiabatic
await clickRadio("Adiabatic");
await runAndWait();
api = (await post("/api/v1/gasification/simulate", { ...base, temperature_mode: "adiabatic", temperature_c: null })).json;
t = await resultsText();
check("adiabatic: temperature equals the API and the heat duty is zero", t.includes(api.temperature_c.value.toFixed(1)) && Math.abs(api.heat_duty_mj_per_kg.value) < 1e-6, `${api.temperature_c.value.toFixed(1)} °C`);

// 3. Steam at 800 °C
await clickRadio("Specified");
await clickRadio("Steam");
await runAndWait();
api = (await post("/api/v1/gasification/simulate", { ...base, agent: "steam", equivalence_ratio: null, steam_to_biomass: 0.5 })).json;
t = await resultsText();
check("steam: endothermic heat duty shown", api.heat_duty_mj_per_kg.value > 0 && t.includes(api.heat_duty_mj_per_kg.value.toFixed(3)), `${api.heat_duty_mj_per_kg.value.toFixed(3)} MJ/kg dry fuel`);
check("steam: cold gas efficiency above 1 is explained", api.cold_gas_efficiency_lhv.value <= 1 || /above 1/.test(t), `${(100 * api.cold_gas_efficiency_lhv.value).toFixed(1)} %`);
await shot("16_gasification_steam.png");

// 4. Outside the verified range
await setField("Reactor temperature", "1300");
await runAndWait();
const st = await statusText();
check("1300 °C refused naming the verified range", /600/.test(st) && /1200/.test(st), st);
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: `${out}/17_gasification_refused.png` });

// 5. Save (air case) and report
await setField("Reactor temperature", "800");
await clickRadio("Air");
await runAndWait();
await clickButton("Save run");
await page.waitForSelector('[role="status"]', { timeout: 15000 });
const banner = await page.$eval('[role="status"]', (e) => e.innerText.replace(/\s+/g, " "));
const runId = (banner.match(/Run ([0-9a-f]{8})/) || [])[1];
check("gasification run saved", !!runId, banner);
const runs = await (await fetch(`${API}/api/v1/runs/full?kind=gasification`)).json();
const saved = runs.find((r) => r.id.startsWith(runId));
await page.goto(`${FE}/reports?run=${saved.id}`, { waitUntil: "load" });
await page.waitForFunction(() => /Methods and references/.test(document.body.innerText), { timeout: 15000 });
const rep = await page.evaluate(() => document.querySelector("main").innerText);
check("report shows inputs, composition, balances and references", /Gasifying agent/.test(rep) && /Equilibrium gas composition/.test(rep) && /Balance and equilibrium checks/.test(rep) && /janaf/.test(rep));
await sleep(2500);
await page.screenshot({ path: `${out}/18_gasification_report.png` });

check("no browser console errors during the workflow", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
await browser.close();
const fails = results.filter((x) => !x).length;
console.log(`\n${results.length - fails} passed, ${fails} failed`);
process.exit(fails);
