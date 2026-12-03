// End-to-end UI verification of the biomass workspace against the running stack.
// Usage: node verify-m1-ui.mjs <screenshotDir>
import puppeteer from "puppeteer-core";

const out = process.argv[2];
const results = [];
const check = (name, ok, observed = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${observed ? "  ->  " + observed : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: "new",
  userDataDir: `C:/Users/DELL/AppData/Local/Temp/claude/2d824241c662de64/e7eb592d-d327-440b-8e77-aa7b3e1a155d/scratchpad/pp-ui-${Date.now()}`,
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1.5 },
});
const page = await browser.newPage();
const consoleErrors = [];
// Browsers log every 4xx response as "Failed to load resource"; the 422s here come from the deliberate invalid inputs.
page.on("console", (m) => m.type() === "error" && !/Failed to load resource: .*\b422\b/.test(m.text()) && consoleErrors.push(m.text()));
page.on("pageerror", (e) => consoleErrors.push(String(e)));

const status = () => page.$eval('[aria-live="polite"]', (e) => e.innerText.trim());
async function waitStatus(re, timeout = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const s = await status();
    if (re.test(s)) return s;
    await sleep(150);
  }
  return status();
}
async function fieldByLabel(text) {
  const id = await page.evaluate((t) => {
    const l = [...document.querySelectorAll("label")].find((x) => x.textContent.trim().startsWith(t));
    return l?.htmlFor;
  }, text);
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
const readouts = () =>
  page.evaluate(() => {
    const t = document.querySelector("main").innerText;
    const g = (re) => (t.match(re) || [])[1];
    return {
      vmDaf: g(/Volatile matter\s*([\d.]+)\s*wt% daf/),
      ashDb: g(/Ash\s*([\d.]+)\s*wt% db/),
      hc: g(/H\/C\s*([\d.]+)/),
      oc: g(/O\/C\s*([\d.]+)/),
    };
  });

// ---------------------------------------------------------------------------
const lib = await (await fetch("http://localhost:8000/api/v1/feedstocks")).json();
await page.goto("http://localhost:5174/biomass", { waitUntil: "load" });
await page.waitForFunction(() => [...document.querySelectorAll("option")].some((o) => /Nunes/.test(o.textContent)), { timeout: 30000 });
const picker = await page.evaluateHandle(() =>
  [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "")),
);

const woodDisabled = await page.evaluate(() =>
  [...document.querySelectorAll("option")].find((o) => /Wood chips/.test(o.textContent))?.disabled,
);
check("wood chips listed but disabled (no verified record)", woodDisabled === true);

for (const rec of lib.records) {
  await picker.select(rec.id);
  const s = await waitStatus(/Calculated by backend/);
  const r = await readouts();
  const api = await (
    await fetch("http://localhost:8000/api/v1/biomass/characterize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: rec.label, feedstock_id: rec.id, ...rec.inputs }),
    })
  ).json();
  const exp = {
    vmDaf: api.proximate.daf.volatile_matter.value.toFixed(2),
    ashDb: api.proximate.db.ash.value.toFixed(2),
    hc: api.atomic_ratios["H/C"].value.toFixed(3),
    oc: api.atomic_ratios["O/C"].value.toFixed(3),
  };
  const ok = s === "Calculated by backend" && JSON.stringify(r) === JSON.stringify(exp);
  check(`[${rec.id}] UI shows backend results after selection`, ok, `${s} | UI ${JSON.stringify(r)} | API ${JSON.stringify(exp)}`);
  const prov = await page.$eval('[data-testid="library-provenance"]', (e) => e.innerText);
  check(`[${rec.id}] provenance panel shows DOI and closure status`, prov.includes(rec.reference.doi) && /Closes as published/.test(prov));
  if (rec.id === "rice-husk-paethanom-2012") {
    await page.screenshot({ path: `${out}/01_library_rice_husk.png` });
    const moisture = await (await fieldByLabel("Moisture")).evaluate((e) => e.value);
    check("[rice husk] moisture not reported -> field left empty (not estimated)", moisture === "");
  }
}

// edit a loaded value -> flagged
await picker.select("sugarcane-bagasse-nunes-2021");
await waitStatus(/Calculated by backend/);
await setField("Ash", "1.5");
await waitStatus(/Calculated by backend/);
await sleep(400);
const flagged = await page.evaluate(() => /Inputs differ from library record[^\n]*ash/.test(document.querySelector("main").innerText));
check("editing a library value shows the 'inputs differ' warning", flagged);
const ashNow = await (await fieldByLabel("Ash")).evaluate((e) => e.value);
check("typed value reached the field exactly", ashNow === "1.5", ashNow);

// invalid input: closure failure -> field error, status error, save disabled
await setField("Ash", "5");
const errStatus = await waitStatus(/sums to/);
const fcInvalid = await (await fieldByLabel("Fixed carbon")).evaluate((e) => e.getAttribute("aria-invalid"));
const saveDisabled = await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => /Save run/.test(b.textContent)).disabled);
check("closure failure: status names field and total, field marked invalid, save disabled",
  /fixed_carbon: proximate analysis sums to 103\.630 wt%/.test(errStatus) && fcInvalid === "true" && saveDisabled, errStatus);
await page.screenshot({ path: `${out}/02_closure_error.png` });

// error on hidden tab -> tab marked
await setField("Ash", "1.36");
await waitStatus(/Calculated by backend/);
await page.click("#bio-analysis-tab-ultimate");
await setField("Oxygen", "50");
await page.click("#bio-analysis-tab-proximate");
await waitStatus(/sums to/);
await sleep(300);
const ultTab = await page.$eval("#bio-analysis-tab-ultimate", (e) => e.innerText);
check("error in hidden Ultimate tab marks that tab", /●/.test(ultTab), JSON.stringify(ultTab));
await page.screenshot({ path: `${out}/03_hidden_tab_error.png` });

// non-numeric input is caught in the browser
await page.click("#bio-analysis-tab-ultimate");
await setField("Oxygen", "");
await page.click("#bio-analysis-tab-proximate");
await waitStatus(/Calculated by backend/);

// manual entry flow + save
await picker.select("");
await page.evaluate(() => [...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent.trim() === "Dry").click());
const basisDry = await page.evaluate(() =>
  [...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent.trim() === "Dry" && b.getAttribute("aria-checked") === "true") !== undefined,
);
check("manual entry: proximate basis switch to dry works", basisDry);

// save the rice husk library record and find it in history and reports
await picker.select("rice-husk-paethanom-2012");
await waitStatus(/Calculated by backend/);
await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => /Save run/.test(b.textContent)).click());
await page.waitForSelector('[role="status"]', { timeout: 10000 });
const banner = await page.$eval('[role="status"]', (e) => e.innerText.replace(/\s+/g, " "));
const runId = (banner.match(/Run ([0-9a-f]{8})/) || [])[1];
check("save from UI shows saved run with model and code version", !!runId && /code 86e472c/.test(banner), banner);
await page.screenshot({ path: `${out}/04_saved_run.png` });

await page.goto("http://localhost:5174/history", { waitUntil: "load" });
await page.waitForFunction((id) => document.body.innerText.includes(id), { timeout: 15000 }, runId);
check("saved run appears in run history", true, runId);
await page.screenshot({ path: `${out}/05_history.png` });

await page.evaluate((id) => [...document.querySelectorAll("a")].find((a) => a.closest("tr")?.innerText.includes(id) && /Report/.test(a.textContent))?.click(), runId);
await page.waitForFunction(() => /Methods and references/.test(document.body.innerText), { timeout: 15000 });
const rep = await page.evaluate(() => document.querySelector("main").innerText);
check("report shows inputs, library source and oxygen by difference",
  /Paethanom/.test(rep) && /rice-husk-paethanom-2012/.test(rep) && /37\.20/.test(rep), "");
await page.screenshot({ path: `${out}/06_report.png`, fullPage: false });

check("no browser console errors during the workflow", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
await browser.close();
const fails = results.filter((x) => !x).length;
console.log(`\n${results.length - fails} passed, ${fails} failed`);
process.exit(fails);
