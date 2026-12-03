import puppeteer from "puppeteer-core";
const [FE, feedId, out] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: "new",
  userDataDir: `C:/Users/DELL/AppData/Local/Temp/claude/2d824241c662de64/e7eb592d-d327-440b-8e77-aa7b3e1a155d/scratchpad/pp-ps-${Date.now()}`,
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1.5 } });
const page = await browser.newPage();
await page.goto(`${FE}/pyrolysis`, { waitUntil: "load" });
await page.waitForFunction((id) => [...document.querySelectorAll("option")].some((o) => o.value === id), { timeout: 30000 }, feedId);
const id = await page.evaluate(() => [...document.querySelectorAll("label")].find((x) => x.textContent.trim().startsWith("Feedstock"))?.htmlFor);
await (await page.$(`[id="${id}"]`)).select(feedId);
await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => /Run simulation/.test(b.textContent)).click());
await page.waitForSelector('[data-testid="pyrolysis-results"]', { timeout: 20000 });
await page.evaluate(() => document.querySelector('[data-testid="pyrolysis-results"]').scrollIntoView({ block: "start" }));
await new Promise((r) => setTimeout(r, 2500)); // let the chart animation finish
await page.screenshot({ path: `${out}/11_pyrolysis_yields.png` });
await browser.close(); console.log("saved");
