// Requires Playwright Chromium. Load just the home fixture, without any HTTP server.
const assert = require('node:assert/strict');
const { chromium } = require('../../frontend/node_modules/playwright');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const asset = (file) => path.join(__dirname, '../static', file);

async function check() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(readFileSync(asset('index.html'), 'utf8'));
    await page.addStyleTag({ path: asset('style.css') });
    await page.evaluate(() => {
      window.fetch = async () => new Response(JSON.stringify({
        phase: 'home', material: '操作系统原理 · 课程样例', exam_date: '2027-01-15',
        generation_enabled: false,
      }));
    });
    await page.addScriptTag({ path: asset('app.js') });
    const start = page.getByRole('button', { name: '开始诊断', exact: true });
    for (const [width, height] of [[928, 665], [390, 665], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await start.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const box = await start.boundingBox();
      assert(box && box.x >= 0 && box.x + box.width <= width);
      assert(box.y >= 0 && box.y + box.height <= height);
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      assert(await page.getByRole('textbox', { name: '围绕课件提问' }).isVisible());
      console.log(width, height, box);
    }
  } finally {
    await browser.close();
  }
}
check();
