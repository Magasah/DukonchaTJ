import express from 'express';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server/app.mjs';
import { openDatabase } from '../server/database.mjs';

const profiles = {
  before: '.stage2-backup/dist',
  after: 'dist',
};
const arguments_ = process.argv.slice(2);
const selected = arguments_.length ? arguments_ : Object.keys(profiles);
const iterations = 7;
const runs = new Map();
const db = openDatabase(':memory:', true);
for (const name of selected) {
  if (!Object.hasOwn(profiles, name)) throw new Error('Use before or after.');
  const app = express();
  const directory = resolve(profiles[name]);
  app.get('/', (_req, res) => res.sendFile('index.html', { root: directory }));
  app.use('/assets', express.static(resolve(directory, 'assets')));
  app.use(createApp(db, { serveUI: false }));
  runs.set(name, { server: app.listen(0, '127.0.0.1'), timings: [] });
}
let browser;

async function sample(url) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
  });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 150,
      downloadThroughput: 1_600_000 / 8, uploadThroughput: 750_000 / 8,
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.addInitScript(() => {
      const painted = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const firstCard = new MutationObserver(async () => {
        const photo = document.querySelector('.ticket img');
        if (!photo) return;
        firstCard.disconnect();
        await photo.decode();
        await painted();
        window.catalogReady = performance.now();
      });
      firstCard.observe(document, { childList: true, subtree: true });
      document.addEventListener('input', (event) => {
        if (event.target.type !== 'search') return;
        const start = performance.now();
        const filtered = new MutationObserver(async () => {
          if (document.querySelectorAll('.ticket').length !== 1) return;
          filtered.disconnect();
          await painted();
          window.searchReady = performance.now() - start;
        });
        filtered.observe(document.querySelector('main'), { childList: true, subtree: true });
      }, { capture: true });
    });
    await page.goto(url);
    await page.waitForFunction(() => Number.isFinite(window.catalogReady));
    await page.getByRole('searchbox').focus();
    await page.keyboard.insertText('седан');
    await page.waitForFunction(() => Number.isFinite(window.searchReady));
    return await page.evaluate(() => ({
      catalog: window.catalogReady,
      search: window.searchReady,
    }));
  } finally {
    await context.close();
  }
}

try {
  await Promise.all([...runs.values()].map(({ server }) => server.listening ? null : once(server, 'listening')));
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });
  console.log(`Chromium ${browser.version()} | 390×844 | CPU 4× | RTT 150 ms | 1.6/0.75 Mbit/s | cold cache | ${iterations} recorded runs per build`);
  for (let iteration = 0; iteration <= iterations; iteration++) {
    const order = [...runs.values()];
    if (iteration % 2) order.reverse();
    for (const run of order) {
      const timing = await sample(`http://127.0.0.1:${run.server.address().port}/`);
      if (iteration) run.timings.push(timing);
    }
  }
  for (const [name, run] of runs) {
    const summarize = (key) => {
      const sorted = run.timings.map((value) => Math.round(value[key])).sort((a, b) => a - b);
      return { median: sorted[Math.floor(sorted.length / 2)], min: sorted[0], max: sorted.at(-1) };
    };
    console.log(name, JSON.stringify({ firstCardMs: summarize('catalog'), searchMs: summarize('search') }));
  }
} finally {
  if (browser) await browser.close();
  await Promise.all([...runs.values()].map(({ server }) => new Promise((done) => server.close(done))));
  db.close();
}
