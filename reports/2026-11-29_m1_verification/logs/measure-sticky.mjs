// Can every input in the sticky Sample definition panel be scrolled into view?
import puppeteer from "puppeteer-core";

const sizes = [[1440, 900], [1366, 768], [1920, 1080]];
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: "new",
  userDataDir: `C:/Users/DELL/AppData/Local/Temp/claude/2d824241c662de64/e7eb592d-d327-440b-8e77-aa7b3e1a155d/scratchpad/pp-m-${Date.now()}`,
});
const page = await browser.newPage();
for (const [w, h] of sizes) {
  await page.setViewport({ width: w, height: h });
  await page.goto("http://localhost:5174/biomass", { waitUntil: "load" });
  await page.waitForFunction(() => [...document.querySelectorAll("option")].some((o) => /Nunes/.test(o.textContent)), { timeout: 30000 });
  await page.evaluate(() => {
    const s = [...document.querySelectorAll("select")].find((x) => [...x.options].some((o) => o.value === "sugarcane-bagasse-nunes-2021"));
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    set.call(s, "sugarcane-bagasse-nunes-2021");
    s.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 2500));
  const res = await page.evaluate(async () => {
    const main = document.querySelector("main");
    const panel = [...document.querySelectorAll("section.panel")].find((s) => /Sample definition/.test(s.innerText));
    const mainBox = main.getBoundingClientRect();
    const unreachable = [];
    // try every scroll position of main; record each input's best visibility
    // A user can scroll the page and the panel itself: scrollIntoView does both.
    const inputs = [...panel.querySelectorAll("input, select, [aria-live]")];
    for (const i of inputs) {
      main.scrollTop = 0;
      i.scrollIntoView({ block: "nearest" });
      await new Promise((r) => requestAnimationFrame(() => r()));
      const b = i.getBoundingClientRect();
      const visible = b.height > 0 && b.top >= mainBox.top - 1 && b.bottom <= mainBox.bottom + 1;
      if (!visible) unreachable.push(i.id ? document.querySelector(`label[for="${i.id}"]`)?.textContent?.trim() || i.id : i.getAttribute("aria-live") ? "status line" : i.tagName);
    }
    return {
      position: getComputedStyle(panel).position,
      checked: inputs.length,
      panelScrolls: [...panel.querySelectorAll("*")].some((e) => getComputedStyle(e).overflowY === "auto" && e.scrollHeight > e.clientHeight + 1),
      sectionIsScroller: getComputedStyle(panel).overflowY !== "visible",
      headerVisibleAtBottom: (() => { const hb = panel.querySelector("header").getBoundingClientRect(); return hb.top >= mainBox.top - 1 && hb.bottom <= mainBox.bottom + 1; })(),
      panelHeight: Math.round(panel.getBoundingClientRect().height),
      mainHeight: Math.round(main.clientHeight),
      unreachable,
    };
  });
  console.log(`${w}x${h}`, JSON.stringify(res));
}
await browser.close();
