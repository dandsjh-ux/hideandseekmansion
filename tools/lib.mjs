// Shared by the tests. Needs puppeteer-core (set PPT to any path beside its node_modules) and the host program running with --token test.
import { createRequire } from 'node:module'; import path from 'node:path'; import fs from 'node:fs';
const require = createRequire(process.env.PPT || import.meta.url), pp = require('puppeteer-core');
export const PORT = process.env.PORT || 8123, URL0 = `http://127.0.0.1:${PORT}/`, problems = [];
export const launch = (o = {}) => (pp.launch || pp.default.launch)({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new', protocolTimeout: 300000, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--no-first-run', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'], defaultViewport: { width: 1120, height: 630 }, ...o });
// one player in their own private browser window. The real mouse is never captured.
export async function open(b, { host, name, q = 'high', view, wait = true } = {}) {
  const c = await b.createBrowserContext(), p = await c.newPage(); if (view) await p.setViewport(view);
  await p.evaluateOnNewDocument(() => { Element.prototype.requestPointerLock = () => Promise.resolve(); });
  p.on('console', m => { if (['error', 'warn'].includes(m.type())) { problems.push(`${name || 'host'}: ${m.text().slice(0, 300)}`); } }); p.on('pageerror', e => problems.push(`${name || 'host'} PAGEERROR ${e.message}`));
  await p.goto(URL0 + `?q=${q}` + (host ? '#host=test' : '')); if (!host) { await p.waitForSelector('#join:not([hidden])'); await p.type('#name', name); await p.click('#join button'); }
  if (wait) await p.waitForFunction('document.body.classList.contains("ready")||document.querySelector("#gone").classList.contains("on")', { timeout: 120000 }); return p;
}
export const shot = (p, dir, n) => { fs.mkdirSync(dir, { recursive: true }); return p.screenshot({ path: path.join(dir, n + '.jpg'), type: 'jpeg', quality: 84 }); }, sleep = ms => new Promise(r => setTimeout(r, ms));
