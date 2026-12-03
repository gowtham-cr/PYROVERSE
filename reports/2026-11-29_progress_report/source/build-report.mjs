// Build the PDF from report.html and check every page for overflowing content.
// Usage: node build-report.mjs <report.html> <out.pdf> [previewDir]
import puppeteer from "puppeteer-core";
import { pathToFileURL } from "node:url";

const [htmlPath, outPdf, previewDir] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: "new",
  userDataDir: `C:/Users/DELL/AppData/Local/Temp/claude/2d824241c662de64/e7eb592d-d327-440b-8e77-aa7b3e1a155d/scratchpad/pp-build-${Date.now()}`,
});
const page = await browser.newPage();
await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);

const report = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll("section.page").forEach((p, i) => {
    const c = p.querySelector(".content");
    const overflow = c.scrollHeight - c.clientHeight;
    // lowest bottom edge of any child relative to content box
    const box = c.getBoundingClientRect();
    let maxBottom = 0;
    c.querySelectorAll("*").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.height > 0) maxBottom = Math.max(maxBottom, r.bottom - box.top);
    });
    const brokenImgs = [...p.querySelectorAll("img")].filter((im) => !im.complete || im.naturalWidth === 0).map((im) => im.getAttribute("src"));
    out.push({ page: i + 1, overflowPx: overflow, usedPct: Math.round((maxBottom / box.height) * 100), brokenImgs });
  });
  return out;
});
for (const r of report) {
  const flag = r.overflowPx > 0 || r.usedPct > 100 ? "OVERFLOW" : r.brokenImgs.length ? "BROKEN-IMG" : "ok";
  console.log(`page ${String(r.page).padStart(2)}: used ${String(r.usedPct).padStart(3)}% of content area  ${flag}${r.brokenImgs.length ? " " + r.brokenImgs.join(",") : ""}`);
}

await page.pdf({ path: outPdf, preferCSSPageSize: true, printBackground: true });
if (previewDir) {
  await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 1.5 });
  const n = report.length;
  for (let i = 0; i < n; i++) {
    const el = (await page.$$("section.page"))[i];
    await el.screenshot({ path: `${previewDir}/page-${String(i + 1).padStart(2, "0")}.png` });
  }
}
await browser.close();
console.log("pdf:", outPdf);
