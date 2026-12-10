#!/usr/bin/env node
/* Playwright check harness for ez-cabinet.
 *   node ez-cabinet/tests/check.js --target src|dist [--only a,b] [--viewport WxH]
 * Serves ez-cabinet/ on a random localhost port and runs every check in CHECKS at
 * each of its viewports. Exits 0 only when everything passes.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const ALLOWED_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net'];

const VIEWPORTS = {
  '1440x900': { width: 1440, height: 900 },
  '1200x800': { width: 1200, height: 800 },
  '1024x768': { width: 1024, height: 768 },
  '1280x620': { width: 1280, height: 620 },
  '1200x609': { width: 1200, height: 609 }, // the Claude app viewer's frame
  '390x844': { width: 390, height: 844, isMobile: true, hasTouch: true },
  '375x667': { width: 375, height: 667, isMobile: true, hasTouch: true },
  '844x390': { width: 844, height: 390, isMobile: true, hasTouch: true },
};
const ALL = Object.keys(VIEWPORTS);

// longtask: the one unsplittable ScrollTrigger.refresh, measured worst 708 ms over 16 runs x 1.15, rounded up to 5
const REFRESH_MS = 815;
// longtask: the longest single setup (work() creates the most triggers), measured worst 700 ms over 16 runs x 1.15
const SETUP_MS = 805;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ------------------------------------------------------------- helpers */

/** Scroll to `progress` (0-1) of the pinned ScrollTrigger whose trigger is `sectionSelector`. */
async function scrollPin(page, sectionSelector, progress) {
  const ok = await page.evaluate(([sel, p]) => {
    const el = document.querySelector(sel);
    const st = window.ScrollTrigger && ScrollTrigger.getAll().find(t => t.pin && t.trigger === el);
    if (!st) return false;
    window.scrollTo(0, st.start + (st.end - st.start) * p);
    return true;
  }, [sectionSelector, progress]);
  if (!ok) throw new Error(`no pinned ScrollTrigger for ${sectionSelector}`);
  await sleep(900);
}

/** C2 sticky bar run: `pins` also asserts it hides while the Assembly and Process pins are active. */
async function stickyBarRun({ page }, pins, sections = ['#about', '#services', '#boxcount', '#work', '#reviews', '#faq']) {
  const out = [];
  const state = () => page.evaluate(() => {
    const b = document.querySelector('.callbar');
    if (!b) return null;
    const cs = getComputedStyle(b), r = b.getBoundingClientRect();
    return { op: parseFloat(cs.opacity), pe: cs.pointerEvents, display: cs.display, tf: cs.transform, top: r.top, bottom: r.bottom, vh: innerHeight,
      links: Array.from(b.querySelectorAll('a')).map(a => ({ t: a.textContent.trim(), h: a.getAttribute('href') })) };
  });
  const visible = s => s && s.display !== 'none' && s.op >= 0.99 && s.pe === 'auto' && s.top >= 0 && s.bottom <= s.vh + 0.5;
  const hidden = s => !s || s.display === 'none' || (s.op <= 0.01 && s.pe === 'none');
  const jump = async (sel, off) => {
    await page.evaluate(([q, o]) => { const r = document.querySelector(q).getBoundingClientRect(); window.scrollTo(0, scrollY + r.top + o); }, [sel, off]);
    await sleep(1100);
  };
  const first = await state();
  if (!first) return ['no .callbar'];
  const bad = (what, s) => out.push(`${what}: opacity ${s && s.op}, pointer-events ${s && s.pe}, top ${s && Math.round(s.top)}, bottom ${s && Math.round(s.bottom)}`);
  if (!hidden(first)) bad('the bar shows over the hero', first);
  for (const sel of sections) {
    await jump(sel, 100);
    const s = await state();
    if (!visible(s)) bad(`bar not visible in ${sel}`, s);
    else if (sel === sections[0]) {
      const hrefs = s.links.map(l => l.h);
      if (!(hrefs[0] || '').startsWith('sms:+17078497077')) out.push(`first bar link is ${hrefs[0]}, expected sms:+17078497077`);
      if (!(hrefs[1] || '').startsWith('tel:+17078497077')) out.push(`second bar link is ${hrefs[1]}, expected tel:+17078497077`);
      if (s.links.length !== 2 || !/^text/i.test(s.links[0].t) || !/^call/i.test(s.links[1].t)) out.push(`bar links read ${JSON.stringify(s.links.map(l => l.t))}, expected Text photos then Call`);
    }
  }
  if (sections.includes('#faq')) {
    // the last FAQ item can be scrolled fully clear of the bar while the bar still shows
    await page.evaluate(() => {
      const items = document.querySelectorAll('.faq__item');
      const r = items[items.length - 1].getBoundingClientRect();
      window.scrollTo(0, scrollY + r.bottom - (innerHeight - 90));
    });
    await sleep(1100);
    const r = await page.evaluate(() => { const items = document.querySelectorAll('.faq__item'); return items[items.length - 1].getBoundingClientRect().bottom; });
    const s = await state();
    if (!visible(s)) bad('bar hidden with the last FAQ item just above it', s);
    else if (r > s.top) out.push(`last FAQ item bottom ${Math.round(r)} is below the bar top ${Math.round(s.top)}`);
  }
  if (pins) {
    for (const sel of ['.assembly', '.process']) {
      await scrollPin(page, sel, 0.5);
      const s = await state();
      if (!hidden(s)) bad(`bar not hidden while ${sel} is pinned`, s);
    }
  }
  if (sections.length > 1) {
    await jump('#contact', 100);
    let s = await state();
    if (!hidden(s)) bad('bar not hidden over #contact', s);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await sleep(1100);
    s = await state();
    if (!hidden(s)) bad('bar not hidden at the footer', s);
    await jump('#services', 100);
    await page.click('.menu-btn');
    await sleep(1000);
    s = await state();
    if (!hidden(s)) bad('bar not hidden while the menu is open', s);
    if (!pins && s && s.tf !== 'none') out.push(`bar transform is ${s.tf} under reduced motion, expected none`);
  }
  return out;
}


/** C3 Box Count, driven by the keyboard alone: chips, steppers, ZIP. `price` false is the PRICES = null run (no "$" digits anywhere). */
async function boxCountRun(ctx, { price = true, cdn = true } = {}) {
  const { page, requests, consoleErrors } = ctx;
  const out = [];
  const active = () => page.evaluate(() => { const a = document.activeElement; return a ? (a.dataset.step ? `step:${a.dataset.step}:${a.dataset.dir}` : a.id || a.name + ':' + a.value) : ''; });
  const tabTo = async (want, max = 60) => {
    for (let i = 0; i < max; i++) { await page.keyboard.press('Tab'); if ((await active()) === want) return true; }
    return false;
  };
  await page.evaluate(() => document.querySelector('#landlords a').focus());
  await page.keyboard.press('Tab');
  if ((await active()) !== 'bc-service:furniture') { out.push(`Tab from the landlords link reached "${await active()}", expected the Furniture assembly chip`); return out; }
  await page.keyboard.press('Space');
  for (const [want, n] of [['step:dresser:1', 2], ['step:bed:1', 1]]) {
    if (!(await tabTo(want))) { out.push(`Tab never reached ${want}`); return out; }
    for (let i = 0; i < n; i++) await page.keyboard.press('Enter');
  }
  if (!(await tabTo('bc-zip'))) { out.push('Tab never reached the ZIP field'); return out; }
  await page.keyboard.type('43068');
  await sleep(200);
  const read = () => page.evaluate(() => ({
    price: document.querySelector('#boxcount output').textContent.trim(),
    parts: Array.from(document.querySelectorAll('#boxcount .bc-parts li')).map(li => ({ key: (li.querySelector('.bc-part__key') || {}).textContent, text: li.textContent })),
    label: (document.querySelector('#boxcount .bc-label') || {}).textContent || '', labelShown: !!document.querySelector('#boxcount .bc-label') && document.querySelector('#boxcount .bc-label').getClientRects().length > 0,
    raises: (document.querySelector('#boxcount .bc-raises') || {}).textContent || '', raisesShown: !!document.querySelector('#boxcount .bc-raises') && document.querySelector('#boxcount .bc-raises').getClientRects().length > 0,
    msg: (document.querySelector('#bc-message') || {}).value || '',
    note: (document.querySelector('#boxcount .bc-zipnote') || {}).textContent || '',
    live: document.querySelector('#boxcount output').getAttribute('aria-live'),
    prices: window.EZ.PRICES && window.EZ.PRICES.label,
  }));
  let s = await read();
  if (s.live !== 'polite') out.push(`<output> aria-live is ${s.live}`);
  if (price) {
    if (s.price !== '$225–$450') out.push(`<output> reads "${s.price}", expected "$225–$450"`);
    if (!s.labelShown || s.label.trim() !== s.prices) out.push(`price label reads "${s.label.trim()}", expected PRICES.label`);
    if (!s.raisesShown || s.raises.trim() !== 'Additional charges may apply for complex installations, same-day service, or long-distance travel outside Franklin County. Discounts may be available for multiple items or larger jobs.') out.push(`"what raises the price" reads "${s.raises.trim()}"`);
  } else {
    if (s.price !== '') out.push(`<output> reads "${s.price}" with PRICES null`);
    if (s.labelShown || s.raisesShown) out.push('the price label or the raises line shows with PRICES null');
  }
  if (s.parts.length !== 2) out.push(`${s.parts.length} lettered parts, expected 2`);
  else {
    if (s.parts[0].key !== 'A' || !/dresser/i.test(s.parts[0].text)) out.push(`part A reads "${s.parts[0].key}" "${s.parts[0].text}"`);
    if (s.parts[1].key !== 'B' || !/bed/i.test(s.parts[1].text)) out.push(`part B reads "${s.parts[1].key}" "${s.parts[1].text}"`);
  }
  if (!s.msg.includes('2 × dresser')) out.push('the message lacks "2 × dresser"');
  if (!s.msg.includes('1 × bed')) out.push('the message lacks "1 × bed"');
  if (!s.msg.includes('ZIP: 43068')) out.push('the message lacks "ZIP: 43068"');
  if (s.note) out.push(`ZIP note "${s.note}" shows for an in-area ZIP`);
  // an outside ZIP
  await page.locator('#bc-zip').fill('');
  await page.keyboard.type('43015');
  await sleep(200);
  s = await read();
  if (s.note.trim() !== 'Outside Franklin County? Text me; a travel charge may apply.') out.push(`outside ZIP note reads "${s.note.trim()}"`);
  // typed text is text, never markup
  await page.locator('#bc-notes').fill('<img src=x onerror="window.__xss=1"> & <b>bold</b>');
  await sleep(200);
  const x = await page.evaluate(() => ({ imgs: document.querySelectorAll('#boxcount img, #boxcount b').length, xss: !!window.__xss, msg: document.querySelector('#bc-message').value }));
  if (x.imgs || x.xss) out.push('notes were injected as markup');
  if (!x.msg.includes('<img src=x onerror="window.__xss=1"> & <b>bold</b>')) out.push('the message does not carry the notes verbatim');
  await page.locator('#bc-zip').fill('43068');
  // geometry: steppers 44 px, no overflow, no images, no section number
  const g = await page.evaluate(() => {
    const sec = document.querySelector('#boxcount');
    const small = Array.from(sec.querySelectorAll('.bc-step button')).filter(b => b.getClientRects().length).map(b => b.getBoundingClientRect()).filter(r => r.width < 43.5 || r.height < 43.5).length;
    const se = document.scrollingElement;
    const visible = Array.from(sec.querySelectorAll('.bc-step button')).filter(b => b.getClientRects().length);
    // desktop: the page's pinned Work track widens scrollWidth on its own, so judge this section's own boxes there
    const own = Math.round(Math.max(...Array.from(sec.querySelectorAll('*')).map(e => e.getBoundingClientRect().right)) - innerWidth);
    const over = Math.max(0, own, innerWidth < 900 ? se.scrollWidth - innerWidth : 0);
    const imgs = sec.querySelectorAll('img').length;
    const label = (sec.querySelector('.boxcount__label') || {}).textContent || '';
    const email = sec.querySelectorAll('a[href^="mailto:" i]').length;
    return { small, steppers: visible.length, over, imgs, label, email };
  });
  if (!g.steppers) out.push('no visible stepper buttons');
  if (g.small) out.push(`${g.small} stepper buttons are under 44 px`);
  if (g.over > 0) out.push(`horizontal overflow of ${g.over} px`);
  if (g.imgs) out.push(`${g.imgs} <img> in Box Count`);
  if (!g.label.trim() || /\d/.test(g.label)) out.push(`label "${g.label.trim()}" is empty or numbered`);
  if (g.email) out.push('an email link in Box Count');
  if (!price) {
    const t = await page.evaluate(() => document.body.innerText + '\n' + document.querySelector('#bc-message').value);
    const m = t.match(/\$\d/);
    if (m) out.push(`price text "${t.slice(Math.max(0, m.index - 20), m.index + 20).replace(/\n/g, ' ')}" shows with PRICES null`);
  }
  for (const u of requests) {
    if (u.startsWith('data:') || u.startsWith('blob:')) continue;
    const h = new URL(u).hostname;
    if (h !== '127.0.0.1' && h !== 'localhost' && !ALLOWED_HOSTS.includes(h)) out.push(`disallowed host: ${u}`);
  }
  return out.concat(consoleErrors.filter(e => cdn || !/cdn\.jsdelivr\.net|ERR_FAILED/.test(e)).map(e => `console: ${e}`));
}

/** C3/C4: build "2 dressers + 1 bed" with notes in whichever page or frame holds Box Count; returns EZ.message(state) as the page sees it. */
const SEND_NOTES = 'Gate code: 4#2 & leave by the shed?\nThanks 🙂';
async function buildSendJob(fr) {
  await fr.locator('#boxcount-app label.bc-opt:has(input[data-service="furniture"])').click();
  for (const [k, n] of [['dresser', 2], ['bed', 1]]) {
    const plus = fr.locator(`#boxcount-app [data-step="${k}"][data-dir="1"]`);
    for (let i = 0; i < n; i++) await plus.click();
  }
  await fr.locator('#bc-notes').fill(SEND_NOTES);
  await sleep(300);
  return fr.evaluate(() => document.querySelector('#bc-message').value);
}
const norm = t => t.replace(/’/g, "'");

/** D6: the fridge sheet. In print media only #fridge shows, on exactly one Letter page, with and without a result, inline and in the sheet. */
async function printRun(ctx) {
  const { page, consoleErrors, consoleWarnings } = ctx;
  const out = [];
  const pages = async () => ((await page.pdf({ format: 'Letter' })).toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
  const snap = () => page.evaluate(() => {
    const shown = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
    const f = document.getElementById('fridge');
    const txt = e => e ? e.textContent.replace(/\s+/g, ' ').trim() : '';
    const others = Array.from(document.body.children).filter(e => e !== f && getComputedStyle(e).display !== 'none').map(e => e.tagName.toLowerCase() + (e.className ? '.' + e.className : ''));
    const faq = document.getElementById('faq-ready');
    const job = f && f.querySelector('.fridge__job');
    const ink = 'rgb(13, 12, 10)';
    const inkless = [], fills = [];
    if (f) f.querySelectorAll('*').forEach(e => {
      if (!shown(e)) return;
      const cs = getComputedStyle(e);
      if (Array.from(e.childNodes).some(n => n.nodeType === 3 && n.textContent.trim()) && cs.color !== ink) inkless.push(`${e.className || e.tagName} ${cs.color}`);
      if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none') fills.push(`${e.className || e.tagName} ${cs.backgroundColor} ${cs.backgroundImage.slice(0, 30)}`);
    });
    const pageRule = Array.from(document.styleSheets).some(sh => { try { return Array.from(sh.cssRules).some(r => r.constructor.name === 'CSSPageRule' && r.style.margin); } catch (e) { return false; } });
    return {
      has: !!f, shown: !!f && shown(f), others, inkless, fills, pageMargin: pageRule,
      name: txt(f && f.querySelector('.fridge__name')), tel: txt(f && f.querySelector('.fridge__tel')),
      job: !!job && shown(job), parts: job ? Array.from(job.querySelectorAll('.bc-parts li')).map(txt) : [],
      price: txt(job && job.querySelector('.bc-price')), msg: job && job.querySelector('.fridge__msg') ? job.querySelector('.fridge__msg').textContent : null,
      jobText: txt(job),
      controls: f ? Array.from(f.querySelectorAll('button, textarea, input, select, a, svg, img, canvas')).filter(shown).map(e => e.tagName.toLowerCase()) : [],
      readyQ: txt(f && f.querySelector('.fridge__ready h2')), readyA: txt(f && f.querySelector('.fridge__ready p')),
      faqQ: txt(faq && faq.querySelector('.faq__q')), faqA: txt(faq && faq.querySelector('.faq__a p')),
    };
  });
  const base = (label, r) => {
    if (!r.has) { out.push(`${label}: no #fridge`); return false; }
    if (!r.shown) out.push(`${label}: #fridge does not show in print`);
    if (r.others.length) out.push(`${label}: other things show in print: ${r.others.slice(0, 5).join(', ')}`);
    if (r.controls.length) out.push(`${label}: controls or images in the sheet: ${r.controls.join(', ')}`);
    if (r.inkless.length) out.push(`${label}: lettering not in --ink: ${r.inkless.slice(0, 3).join('; ')}`);
    if (r.fills.length) out.push(`${label}: background fills: ${r.fills.slice(0, 3).join('; ')}`);
    if (!r.name) out.push(`${label}: no business name`);
    if (!r.tel.includes('(707) 849-7077')) out.push(`${label}: phone reads "${r.tel}"`);
    if (!r.faqA || r.readyA !== r.faqA) out.push(`${label}: ready text "${r.readyA}" is not the FAQ answer "${r.faqA}"`);
    if (!r.faqQ || r.readyQ !== r.faqQ) out.push(`${label}: ready heading "${r.readyQ}" is not the FAQ question "${r.faqQ}"`);
    if (!r.pageMargin) out.push(`${label}: no @page margin`);
    return true;
  };

  // 1. screen: the sheet is not there
  const s0 = await page.evaluate(() => { const f = document.getElementById('fridge'); return f ? f.getClientRects().length : -1; });
  if (s0 !== 0) out.push(`#fridge is ${s0 < 0 ? 'missing' : 'visible'} on screen`);

  // 2. Ctrl+P before any result: name, phone and the ready text, no empty result frame, one page
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  let r = await snap();
  if (base('no result', r) && r.job) out.push('no result: an empty result frame prints');
  let n = await pages();
  if (n !== 1) out.push(`no result: ${n} pages, expected 1`);
  await page.emulateMedia({ media: 'screen' });

  // 3. a result, with the message edited
  await buildSendJob(page);
  await page.fill('#bc-message', (await page.inputValue('#bc-message')) + '\nBring the allen key set.');
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  const screen = await page.evaluate(() => ({
    parts: Array.from(document.querySelectorAll('#boxcount-app .bc-parts li')).map(e => e.textContent.replace(/\s+/g, ' ').trim()),
    price: document.querySelector('#bc-price').textContent.replace(/\s+/g, ' ').trim(),
    msg: document.querySelector('#bc-message').value,
  }));
  const btn = page.locator('#boxcount-app #bc-print');
  if (!(await btn.count())) { out.push('no Print button in Box Count'); return out; }
  await btn.evaluate(e => e.scrollIntoView({ block: 'center' }));
  await sleep(1300);
  await btn.click();
  if ((await page.evaluate(() => window.__printed)) !== 1) out.push('the Print button did not call window.print once');
  await page.emulateMedia({ media: 'print' });
  r = await snap();
  if (base('result', r)) {
    if (!r.job) out.push('result: no result block');
    if (r.parts.join('|') !== screen.parts.join('|') || r.parts.length < 2) out.push(`result: job lines ${JSON.stringify(r.parts)} differ from the screen's ${JSON.stringify(screen.parts)}`);
    if (!screen.price.includes('$') || !r.price.includes(screen.price)) out.push(`result: price "${r.price}" differs from the screen's "${screen.price}"`);
    if (r.msg !== screen.msg || !r.msg.includes('Bring the allen key set.')) out.push('result: the message is not the visitor\'s edited text');
  }
  n = await pages();
  if (n !== 1) out.push(`result: ${n} pages, expected 1`);

  // 4. the same sheet while the Box Count dialog is open
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.EZ.openBox('furniture'));
  await sleep(900);
  if (!(await page.locator('#boxsheet #bc-print').count())) out.push('no Print button inside the Box Count dialog');
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const d = await snap();
  if (base('dialog', d) && d.jobText !== r.jobText) out.push('dialog: the sheet differs from the inline one');
  if (await page.evaluate(() => document.getElementById('boxsheet').getClientRects().length > 0)) out.push('dialog: the dialog itself prints');
  n = await pages();
  if (n !== 1) out.push(`dialog: ${n} pages, expected 1`);
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => document.getElementById('boxsheet').close());

  // 5. Share: hidden without navigator.share; with it, called with the message; an AbortError is caught silently
  const reopen = async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 }).catch(() => {});
    await sleep(500);
    return buildSendJob(page);
  };
  await page.addInitScript(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); });
  await reopen();
  let sh = await page.evaluate(() => { const b = document.querySelector('#boxcount-app #bc-share'); return b ? b.getClientRects().length > 0 : null; });
  if (sh !== false) out.push(`Share is ${sh === null ? 'missing from the DOM' : 'shown'} with navigator.share undefined, expected hidden`);
  await page.addInitScript(() => {
    window.__shared = [];
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: data => { window.__shared.push(data); return window.__shared.length > 1 ? Promise.reject(new DOMException('cancelled', 'AbortError')) : Promise.resolve(); },
    });
  });
  const msg = await reopen();
  const share = page.locator('#boxcount-app #bc-share');
  sh = (await share.count()) ? await share.evaluate(b => b.getClientRects().length > 0) : null;
  if (!sh) out.push('Share is not shown when navigator.share exists');
  else {
    await share.evaluate(e => e.scrollIntoView({ block: 'center' }));
    await sleep(1300);
    await share.click();
    await sleep(200);
    await share.click();   // the stub rejects this one with AbortError
    await sleep(300);
    const calls = await page.evaluate(() => window.__shared);
    if (calls.length !== 2) out.push(`navigator.share was called ${calls.length} times, expected 2`);
    else if (calls[0].text !== msg) out.push(`navigator.share text ${JSON.stringify(calls[0].text)} is not the message ${JSON.stringify(msg)}`);
  }
  return out.concat(consoleErrors.map(e => `console: ${e}`), consoleWarnings.filter(w => !WARN_OK.some(re => re.test(w))).map(w => `console warning: ${w}`));
}

/** C3 part 2: the buttons, the "Didn't open?" panel, the clipboard, the QR (desktop) and the service rows. */
async function boxSendRun(ctx) {
  const { page, viewport } = ctx;
  const out = [];
  const desktop = !viewport.mobile;
  const panelText = () => page.evaluate(() => {
    const p = Array.from(document.querySelectorAll('.bc-didnt')).find(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
    return p ? { text: p.textContent, area: (p.querySelector('textarea') || {}).value, ro: p.querySelector('textarea') ? p.querySelector('textarea').readOnly : null } : null;
  });
  if (desktop) {
    // the QR library blocked: the number shows where the QR would be (a failed request leaves one network line; that is expected here)
    await page.route('**/cdn.jsdelivr.net/npm/qrcode-generator@**', route => route.abort());
    await buildSendJob(page);
    await sleep(1500);
    const f = await page.evaluate(() => { const q = document.querySelector('#bc-qr'); return q && { text: q.textContent, svg: !!q.querySelector('svg'), shown: q.getClientRects().length > 0 }; });
    if (!f || !f.shown) out.push('no visible #bc-qr area on desktop when the QR library fails');
    else {
      if (f.svg) out.push('a QR image shows although its library was blocked');
      if (!f.text.includes('(707) 849-7077')) out.push(`with the QR library blocked #bc-qr reads "${f.text.trim()}", expected the number`);
    }
    await page.unroute('**/cdn.jsdelivr.net/npm/qrcode-generator@**');
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 }).catch(() => {});
    await sleep(500);
  }
  const msg = await buildSendJob(page);
  if (!msg.includes('Gate code: 4#2 & leave by the shed?') || !msg.includes('2 × dresser')) out.push(`the message lacks the job or the notes: ${JSON.stringify(msg)}`);
  const box = page.locator('#boxcount-app');
  const text = box.getByRole('link', { name: /Text it to Elab/, includeHidden: true });
  const call = box.getByRole('link', { name: /^Call \(707\) 849-7077/ });
  const copy = box.getByRole('button', { name: 'Copy message' });
  const tt = box.getByRole('link', { name: /Prefer Thumbtack\?/ });
  // Lenis and the pins lag a scroll: bring the control to the middle, let the page settle, then tap it
  const tap = async l => { await l.evaluate(e => e.scrollIntoView({ block: 'center' })); await sleep(1300); await l.click(); };
  const attrs = async l => l.evaluate(a => ({ href: a.getAttribute('href'), shown: a.getClientRects().length > 0, target: a.target }));
  const c = await attrs(call);
  if (c.href !== 'tel:+17078497077' || !c.shown) out.push(`Call is ${JSON.stringify(c)}`);
  const t = await tt.count() ? await attrs(tt) : null;
  const want = await page.evaluate(() => window.EZ.THUMBTACK.cabinets);
  if (!t || t.href !== want || t.target !== '_blank') out.push(`Prefer Thumbtack is ${JSON.stringify(t)}, expected ${want} in a new tab`);
  if (!(await copy.count())) out.push('no "Copy message" button');
  const t0 = await text.count() ? await attrs(text) : null;
  if (!t0) out.push('no "Text it to Elab" link');
  if (desktop) {
    if (t0 && t0.shown) out.push('"Text it to Elab" is shown on desktop');
    // the QR appears (lazy library from jsDelivr, with SRI) and carries the sms link
    await page.waitForFunction(() => { const q = document.querySelector('#bc-qr'); return q && q.querySelector('svg'); }, null, { timeout: 8000 }).catch(() => {});
    const q = await page.evaluate(() => {
      const el = document.querySelector('#bc-qr'), s = Array.from(document.scripts).find(x => /qrcode-generator/.test(x.src));
      const r = el && el.querySelector('svg') && el.querySelector('svg').getBoundingClientRect();
      return { href: el && el.getAttribute('data-href'), svg: !!(el && el.querySelector('svg')), w: r ? r.width : 0, shown: !!el && el.getClientRects().length > 0,
        src: s && s.src, integrity: s && s.getAttribute('integrity'), cross: s && s.getAttribute('crossorigin'), sms: (document.querySelector('#bc-text') || {getAttribute: () => null}).getAttribute('href') };
    });
    if (!q.shown || !q.svg || q.w < 100) out.push(`QR not visible: ${JSON.stringify(q)}`);
    if (!q.href || !q.href.startsWith('sms:+17078497077') || q.href !== q.sms) out.push(`QR data-href is ${q.href}, expected the Text link's href ${q.sms}`);
    else if (decodeURIComponent(q.href.split(/[?&]body=/)[1]) !== msg) out.push('QR data-href body is not the message');
    if (q.src !== 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js') out.push(`QR script src is ${q.src}`);
    if (!/^sha384-/.test(q.integrity || '') || q.cross !== 'anonymous') out.push(`QR script integrity ${q.integrity}, crossorigin ${q.cross}`);
  } else {
    if (!t0 || !t0.shown) out.push('"Text it to Elab" is not shown on a phone');
    else {
      if (!t0.href.startsWith('sms:+17078497077')) out.push(`Text href is ${t0.href}`);
      const body = t0.href.split(/[?&]body=/)[1];
      if (body === undefined || decodeURIComponent(body) !== msg) out.push(`Text body is not the message: ${body}`);
    }
    if (await page.evaluate(() => !!document.querySelector('#bc-qr') && document.querySelector('#bc-qr').getClientRects().length > 0)) out.push('a QR shows on a phone');
    // no response to the tap: the panel shows within 1500 ms, with the number and the whole message
    await tap(text);
    await sleep(1450);
    const p = await panelText();
    if (!p) out.push('no "Didn\'t open?" panel 1450 ms after tapping Text');
    else {
      if (!norm(p.text).includes("Didn't open?")) out.push('the panel has no "Didn\'t open?" heading');
      if (!p.text.includes('(707) 849-7077')) out.push('the panel lacks the number');
      if (p.area !== msg) out.push('the panel textarea is not the whole message');
      if (p.ro !== true) out.push('the panel textarea is not read-only');
    }
  }
  // the clipboard: with permission the message lands there; without it Copy leaves the message selected and says so
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  await tap(copy);
  await sleep(300);
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(e => 'ERR ' + e.message));
  if (clip !== msg) out.push(`the clipboard holds ${JSON.stringify(String(clip).slice(0, 60))}, expected the message`);
  await page.evaluate(() => { window.getSelection().removeAllRanges(); document.activeElement.blur(); });
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true }); });
  await tap(copy);
  await sleep(300);
  const sel = await page.evaluate(() => {
    const ta = document.querySelector('#bc-message'), hint = document.querySelector('#bc-copyhint');
    return { all: document.activeElement === ta && ta.selectionStart === 0 && ta.selectionEnd === ta.value.length, hint: hint && hint.getClientRects().length > 0 ? hint.textContent.trim() : '' };
  });
  if (!sel.all) out.push('after a refused copy the message is not selected');
  if (!sel.hint) out.push('after a refused copy there is no hint');
  // every service row opens the sheet with that chip chosen
  const rows = await page.evaluate(() => Array.from(document.querySelectorAll('.service__link[data-service]')).map(a => a.getAttribute('data-service')));
  if (rows.length !== 6) out.push(`${rows.length} service rows carry data-service, expected 6`);
  for (const id of rows) {
    const row = page.locator(`.service__link[data-service="${id}"]`);
    await row.evaluate(e => e.scrollIntoView({ block: 'center' }));
    await sleep(1300);
    await row.click();
    await sleep(400);
    const d = await page.evaluate(id2 => {
      const dlg = document.querySelector('dialog[open]');
      const chip = dlg && dlg.querySelector(`input[name="bc-service"][value="${id2}"]`);
      return { open: !!dlg, checked: !!(chip && chip.checked), inside: !!(dlg && dlg.querySelector('#bc-message')) };
    }, id);
    if (!d.open) out.push(`row "${id}" did not open a dialog`);
    else if (!d.checked) out.push(`row "${id}" opened the dialog without its chip checked`);
    await page.keyboard.press('Escape');
    await sleep(300);
  }
  const mailto = await page.evaluate(() => document.querySelectorAll('a[href^="mailto:" i]').length);
  if (mailto) out.push(`${mailto} mailto: links`);
  return out;
}

/** In an app frame (desktop 1200x609 and phone 390x844) the scheme links may be blocked: the panel must still show. */
async function boxSendFrameRun(ctx) {
  const { page, frame } = ctx;
  const out = [];
  const hasPanel = () => frame.evaluate(() => Array.from(document.querySelectorAll('.bc-didnt')).some(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && e.textContent.includes('(707) 849-7077')));
  if (ctx.frameName === 'desktop') {
    await buildSendJob(frame);
    await frame.locator('#bc-call').click();
    await sleep(1450);
    if (!(await hasPanel())) out.push('no "Didn\'t open?" panel 1450 ms after tapping Box Count\'s Call in the 1200x609 frame');
  } else {
    await frame.evaluate(() => { const r = document.querySelector('#services').getBoundingClientRect(); scrollTo(0, scrollY + r.top + 100); });
    await sleep(1300);
    await frame.locator('.callbar__text').click();
    await sleep(1450);
    if (!(await hasPanel())) out.push('no "Didn\'t open?" panel 1450 ms after tapping the sticky bar\'s Text in the 390x844 frame');
    const cover = await frame.evaluate(() => {
      const p = Array.from(document.querySelectorAll('.bc-didnt')).find(e => e.getClientRects().length), b = document.querySelector('.callbar');
      if (!p) return null;
      const pr = p.getBoundingClientRect(), br = b.getBoundingClientRect();
      return { overlap: Math.min(pr.bottom, br.bottom) - Math.max(pr.top, br.top), ro: p.querySelector('textarea') ? p.querySelector('textarea').readOnly : true, trapped: !!document.querySelector('dialog[open]') };
    });
    if (cover && cover.overlap > 0) out.push(`the panel covers the bar by ${Math.round(cover.overlap)} px`);
    if (cover && !cover.ro) out.push('the panel textarea is not read-only');
  }
  return out;
}

/** C4 and V26: one 64 px "Price my job" in #contact, the text and Thumbtack alternatives, and no old quote wording. */
async function ctaRun(ctx) {
  const { page } = ctx;
  const out = [];
  const info = await page.evaluate(() => {
    const sec = document.querySelector('#contact');
    const prim = Array.from(sec.querySelectorAll('a, button')).filter(e => /^Price my job/.test(e.textContent.trim()));
    const smsEl = Array.from(sec.querySelectorAll('a[href^="sms:"]')).find(a => a.textContent.includes('(707) 849-7077'));
    const ttEl = Array.from(sec.querySelectorAll('a')).find(a => /Request on Thumbtack\s*↗/.test(a.textContent.trim()));
    const old = Array.from(document.querySelectorAll('a, button')).map(e => e.textContent.replace(/\s+/g, ' ').trim()).filter(t => /^(Start a project|Get a quote|Get a free quote)/i.test(t));
    const bad = Array.from(document.querySelectorAll('a, button')).filter(e => /Price my job/.test(e.textContent)).map(e => ({ t: e.textContent.trim(), href: e.getAttribute('href'), where: e.closest('.header, .menu, .hero, .work__outro, #contact, .footer') ? e.closest('.header, .menu, .hero, .work__outro, #contact, .footer').className.split(' ')[0] || e.closest('#contact').id : '?' }));
    return {
      prim: prim.map(e => ({ h: e.getBoundingClientRect().height, href: e.getAttribute('href') })), sms: smsEl && smsEl.getAttribute('href'),
      tt: ttEl && { href: ttEl.getAttribute('href'), target: ttEl.target }, old, bad, thumb: window.EZ.THUMBTACK.cabinets,
      strong: document.querySelectorAll('#contact .btn').length,
    };
  });
  if (info.prim.length !== 1) out.push(`${info.prim.length} "Price my job" buttons in #contact, expected 1`);
  else if (info.prim[0].h < 64) out.push(`the #contact button is ${info.prim[0].h.toFixed(0)} px tall, expected at least 64`);
  if (info.strong !== 1) out.push(`${info.strong} .btn elements in #contact, expected one primary action`);
  if (!info.sms || !info.sms.startsWith('sms:+17078497077')) out.push(`#contact sms link is ${info.sms}`);
  if (!info.tt || info.tt.href !== info.thumb || info.tt.target !== '_blank') out.push(`#contact Thumbtack link is ${JSON.stringify(info.tt)}`);
  if (info.old.length) out.push(`old quote wording on buttons or links: ${info.old.join(' | ')}`);
  // header, hero, work outro and #contact open the sheet; the menu keeps a plain link to #boxcount
  const opener = [['.header__cta', true], ['.hero__ctas .btn', true], ['.work__outro .btn', true], ['#contact .btn', true]];
  if (ctx.viewport.mobile) opener[0][1] = false; // the header button is desktop only; phones have the menu
  const press = async (el, sel) => {
    if (sel !== '.work__outro .btn' || ctx.viewport.mobile) return el.click();
    const r = await el.evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    return page.mouse.click(r.x, r.y);
  };
  for (const [sel, expect] of opener) {
    if (!expect) continue;
    const el = page.locator(sel).first();
    if (sel === '.header__cta') await page.evaluate(() => scrollTo(0, 0));
    else if (sel === '.work__outro .btn' && !ctx.viewport.mobile) await scrollPin(page, '.work', 0.99); // the outro rides the pinned track's last frame; a mouse click at its centre, as the cursor check does
    else await el.scrollIntoViewIfNeeded();
    await sleep(900);
    if (!(await el.evaluate(e => e.getClientRects().length))) { out.push(`${sel} is not visible`); continue; }
    if (await el.getAttribute('href') !== '#boxcount') out.push(`${sel} href is ${await el.getAttribute('href')}, expected #boxcount`);
    await press(el, sel);
    await sleep(900);
    const d = await page.evaluate(() => { const dlg = document.querySelector('dialog[open]'); return { open: !!dlg, focusIn: !!dlg && dlg.contains(document.activeElement), bar: getComputedStyle(document.querySelector('.callbar')).display === 'none' ? 'hidden' : getComputedStyle(document.querySelector('.callbar')).visibility, mainInert: document.querySelector('main').inert }; });
    if (!d.open) { out.push(`${sel} did not open the sheet`); continue; }
    if (!d.focusIn) out.push(`${sel}: focus did not move into the sheet`);
    if (!d.mainInert) out.push(`${sel}: the page behind is not inert`);
    if (d.bar !== 'hidden') out.push(`${sel}: the sticky bar is ${d.bar} while the sheet is open`);
    // a visible Close button, and Esc, close it with focus back on the opener
    await page.keyboard.press('Escape');
    await sleep(400);
    const back = await page.evaluate(sel2 => ({ open: !!document.querySelector('dialog[open]'), onOpener: document.activeElement === document.querySelector(sel2) }), sel);
    if (back.open) out.push(`${sel}: Esc did not close the sheet`);
    if (!back.onOpener) out.push(`${sel}: focus did not return to the opener (${await page.evaluate(() => document.activeElement.outerHTML.slice(0, 80).replace(/\n/g, " "))})`);
    await press(el, sel);
    await sleep(400);
    const close = page.locator('dialog[open] [data-sheet-close]');
    if (!(await close.count()) || !(await close.first().evaluate(e => e.getClientRects().length))) { out.push(`${sel}: no visible close button`); await page.keyboard.press('Escape'); continue; }
    const cb = await close.first().boundingBox();
    if (cb.width < 43.5 || cb.height < 43.5) out.push(`${sel}: the close button is ${cb.width}x${cb.height}`);
    await close.first().click();
    await sleep(400);
    if (await page.evaluate(() => !!document.querySelector('dialog[open]'))) out.push(`${sel}: the close button did not close the sheet`);
  }
  const menuLink = await page.evaluate(() => { const a = document.querySelector('.menu__foot a'); return a && { t: a.textContent.trim(), href: a.getAttribute('href') }; });
  if (!menuLink || !/^Price my job/.test(menuLink.t) || menuLink.href !== '#boxcount') out.push(`menu quote link is ${JSON.stringify(menuLink)}`);
  const anyMail = await page.evaluate(() => document.querySelectorAll('a[href^="mailto:" i]').length);
  if (anyMail) out.push(`${anyMail} mailto: links`);
  return out;
}

/** Step down the whole page, then step every horizontal scroller through its scrollLeft. */
async function scrollThrough(page) {
  const vh = await page.evaluate(() => innerHeight);
  const step = Math.round(vh * 0.6);
  for (let y = 0; ; y += step) {
    await page.evaluate(v => window.scrollTo(0, v), y);
    await sleep(250);
    const done = await page.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 2);
    if (done) break;
  }
  const scrollers = await page.evaluate(() => {
    const found = [];
    document.querySelectorAll('*').forEach((el, i) => {
      const ox = getComputedStyle(el).overflowX;
      if ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 10) {
        el.setAttribute('data-hscroll', String(i));
        found.push(i);
      }
    });
    return found;
  });
  for (const id of scrollers) {
    const sel = `[data-hscroll="${id}"]`;
    const w = await page.evaluate(s => {
      const el = document.querySelector(s);
      el.scrollIntoView({ block: 'center' });
      return [el.clientWidth, el.scrollWidth];
    }, sel);
    await sleep(250);
    for (let x = 0; x < w[1]; x += Math.max(50, Math.round(w[0] * 0.6))) {
      await page.evaluate(([s, v]) => { document.querySelector(s).scrollLeft = v; }, [sel, x]);
      await sleep(250);
    }
    await page.evaluate(s => { document.querySelector(s).scrollLeft = 0; }, sel);
  }
  await sleep(250);
}

/* In-page source: the composited [r,g,b] behind (x, y), or null when an image-like element is hit first. Passed to
 * page.evaluate as source text so contrastFailures can reuse it for every element at one stop. */
function pageBgAt(x, y) {
  const parse = c => (c.match(/[\d.]+/g) || []).map(Number);
  const layers = [];
  for (const el of document.elementsFromPoint(x, y)) {
    if (/^(img|canvas|video|picture)$/i.test(el.tagName) || (el.tagName.toLowerCase() === 'image' && el.ownerSVGElement)) return null;
    const c = parse(getComputedStyle(el).backgroundColor);
    if (c.length < 3) continue;
    const a = c.length > 3 ? c[3] : 1;
    if (a === 0) continue;
    layers.push([c[0], c[1], c[2], a]);
    if (a >= 1) break;
  }
  let out = [255, 255, 255]; // the canvas behind everything
  for (const [r, g, b, a] of layers.reverse()) out = [r * a + out[0] * (1 - a), g * a + out[1] * (1 - a), b * a + out[2] * (1 - a)];
  return out;
}

/** The fixed .callbar covers page text at the bottom of the screen; page-text sampling must read the page, not the bar
 *  (the bar's own links are judged by barContrastFailures). While hidden this way elementsFromPoint skips it. */
const hideBar = page => page.evaluate(() => { const s = document.createElement('style'); s.id = '__nobar'; s.textContent = '.callbar{visibility:hidden!important}'; document.head.appendChild(s); });
const showBar = page => page.evaluate(() => { const s = document.getElementById('__nobar'); if (s) s.remove(); });

/** The bar's own link text against the colour behind it (the link's fill, else the bar's), at the same 4.5:1 floor as page text. */
async function barContrastFailures(page) {
  const links = await page.evaluate(() => {
    const bar = document.querySelector('.callbar');
    if (!bar || getComputedStyle(bar).display === 'none') return [];
    const parse = c => (c.match(/[\d.]+/g) || []).map(Number);
    return Array.from(bar.querySelectorAll('a')).map(a => {
      const own = parse(getComputedStyle(a).backgroundColor), back = parse(getComputedStyle(bar).backgroundColor);
      return { name: a.textContent.trim(), fg: parse(getComputedStyle(a).color), bg: own.length > 3 && own[3] < 0.5 ? back : own };
    });
  });
  return links.map(l => ({ l, r: contrastRatio(l.fg, l.bg) })).filter(x => x.r < 4.5).map(x => `.callbar link "${x.l.name}" ${x.r.toFixed(2)}:1`);
}

/** The colour behind (x, y) in viewport coordinates: backgrounds of elementsFromPoint composited top-down until opaque. */
async function bgColorAt(page, x, y) {
  return page.evaluate(`(${pageBgAt})(${x}, ${y})`);
}

/** WCAG contrast ratio of two [r,g,b] colours. */
function contrastRatio(a, b) {
  const lum = c => c.slice(0, 3).map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** Press Tab up to `max` times (stopping when focus leaves the page), waiting 300 ms after each, and record where focus went:
 *  the focused element's data-k key, its rect, the viewport height and .work.scrollLeft. */
async function tabThrough(page, max = 250) {
  const seen = [];
  await page.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    await sleep(300);
    const s = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const r = el.getBoundingClientRect(), w = document.querySelector('.work');
      return { key: el.dataset.k, top: r.top, bottom: r.bottom, vh: innerHeight, scrollLeft: w ? w.scrollLeft : 0 };
    });
    if (!s) break;
    seen.push(s);
  }
  return seen;
}

/** The focus-ring facts of the focused element: outline, and the colour behind a point 3 px outside its edge. */
async function focusRing(page) {
  const f = await page.evaluate(async () => {
    await Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {}))); // a skip link still sliding in
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    const pts = [[r.left - 3, r.top + r.height / 2], [r.right + 3, r.top + r.height / 2], [r.left + r.width / 2, r.top - 3], [r.left + r.width / 2, r.bottom + 3]];
    const on = pts.filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
    const c = (cs.outlineColor.match(/[\d.]+/g) || []).map(Number);
    return { name: el.tagName.toLowerCase() + '.' + (el.className || el.textContent.trim().slice(0, 20)), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), color: c, pts: on, at: [r.left, r.top, r.right, r.bottom].map(Math.round).join() };
  });
  // a point over a photo or canvas has no flat colour to judge: try the element's other sides, else bg stays null
  if (f) {
    await hideBar(page); // the ring is judged against the page around the element, not the phone bar over it
    for (const [x, y] of f.pts) { f.bg = await bgColorAt(page, x, y); if (f.bg) break; }
    await showBar(page);
  }
  return f;
}

/** In-page: judge every visible text element against the colour behind it (no node-side maths, so it is quick).
 *  Its luminance maths duplicates contrastRatio because the function is injected as page source. */
function pageJudgeText(bgAt, opts) {
  const parse = c => (c.match(/[\d.]+/g) || []).map(Number);
  const lum = c => c.slice(0, 3).map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const vw = innerWidth, vh = innerHeight, out = [];
  document.querySelectorAll(opts.only || 'body *').forEach(el => {
    if (/^(script|style|noscript|head|title|meta|link)$/i.test(el.tagName)) return;
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
    if (el.closest('[aria-hidden="true"]')) return;
    const r = el.getBoundingClientRect();
    const x0 = Math.max(r.left, 0), x1 = Math.min(r.right, vw), y0 = Math.max(r.top, 0), y1 = Math.min(r.bottom, vh);
    if (r.width === 0 || r.height === 0 || y1 - y0 < 8 || x1 - x0 < 8) return;
    let op = 1;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      op *= parseFloat(cs.opacity);
    }
    if (op < 0.5) return;
    const px = (x0 + x1) / 2, py = (y0 + y1) / 2;
    if (!document.elementsFromPoint(px, py).includes(el)) return; // clipped or covered at the sample point
    const bg = bgAt(px, py);
    if (!bg) return; // over an image
    const cs = getComputedStyle(el), fg = parse(cs.color), a = fg.length > 3 ? fg[3] : 1; // the text's own colour: a reveal's in-flight opacity is a transient, not a palette fault
    const col = [0, 1, 2].map(i => fg[i] * a + bg[i] * (1 - a));
    const ratio = (Math.max(lum(col), lum(bg)) + 0.05) / (Math.min(lum(col), lum(bg)) + 0.05);
    if (ratio >= (parseFloat(cs.fontSize) < 24 ? 4.5 : 3)) return;
    const sel = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + [...el.classList].slice(0, 2).map(c => '.' + c).join('');
    out.push([sel, ratio]);
  });
  return out;
}

/**
 * Walk the page from the top in steps of `step` x innerHeight and judge the text at each stop: WCAG contrast of every
 * element with its own text (visible by 8px or more, opacity 0.5 or more, not aria-hidden) against the colour behind it,
 * at least 4.5 under 24px and 3 from there. Text over images is skipped. One failure per selector, with the ratio and
 * the scrollY of its first appearance. `only` narrows the judged elements to a selector.
 */
async function contrastFailures(page, { step = 0.25, only } = {}) {
  const seen = new Map();
  const vh = await page.evaluate(() => innerHeight);
  await hideBar(page);
  await page.mouse.move(-20, -20); // off the page: a hovered row inverts its colours with a pseudo-element, which elementsFromPoint cannot see
  for (let y = 0; ; y += Math.max(1, Math.round(step * vh))) {
    await page.evaluate(v => window.scrollTo(0, v), y);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await sleep(150);
    const found = await page.evaluate(`(${pageJudgeText})(${pageBgAt}, ${JSON.stringify({ only })})`);
    const at = await page.evaluate(() => Math.round(scrollY));
    for (const [sel, ratio] of found) if (!seen.has(sel)) seen.set(sel, `${sel} ${ratio.toFixed(2)}:1 at y=${at}`);
    if (await page.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 2)) break;
  }
  await showBar(page);
  return [...seen.values()];
}

/**
 * Messages for every pair of rendered, visible elements whose rects intersect by more than 2px.
 * Visible means: the product of opacity up the ancestor chain is > 0.05, no ancestor is
 * display:none or visibility:hidden, and the rect still has area after clipping by every
 * ancestor whose overflow is not visible. clip-path on ancestors is NOT considered.
 */
async function overlaps(page, selectors) {
  return page.evaluate(sels => {
    const effectiveRect = el => {
      let r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      let opacity = 1;
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden') return null;
        opacity *= parseFloat(cs.opacity);
        if (opacity <= 0.05) return null;
        if (n !== el && (cs.overflowX !== 'visible' || cs.overflowY !== 'visible')) {
          const c = n.getBoundingClientRect();
          const left = cs.overflowX !== 'visible' ? Math.max(r.left, c.left) : r.left;
          const right = cs.overflowX !== 'visible' ? Math.min(r.right, c.right) : r.right;
          const top = cs.overflowY !== 'visible' ? Math.max(r.top, c.top) : r.top;
          const bottom = cs.overflowY !== 'visible' ? Math.min(r.bottom, c.bottom) : r.bottom;
          if (right <= left || bottom <= top) return null;
          r = { left, right, top, bottom };
        }
      }
      return r;
    };
    const items = [];
    sels.forEach(sel => document.querySelectorAll(sel).forEach((el, i) => {
      const r = effectiveRect(el);
      if (r) items.push({ el, r, name: `${sel}[${i}]` });
    }));
    const out = [];
    for (let a = 0; a < items.length; a++) {
      for (let b = a + 1; b < items.length; b++) {
        if (items[a].el.contains(items[b].el) || items[b].el.contains(items[a].el)) continue;
        const A = items[a].r, B = items[b].r;
        const w = Math.min(A.right, B.right) - Math.max(A.left, B.left);
        const h = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
        if (w > 2 && h > 2) out.push(`${items[a].name} overlaps ${items[b].name} by ${w.toFixed(0)}x${h.toFixed(0)}px`);
      }
    }
    return out;
  }, selectors);
}

/** D9 mobile work layout assertions, shared by workmobile and workmobilenocdn. */
async function workMobileRun({ page, viewport }) {
  const out = [];
  await page.evaluate(() => scrollTo(0, document.querySelector('.work').getBoundingClientRect().top + scrollY));
  await sleep(1200);
  const read = () => page.evaluate(() => {
    const sec = document.querySelector('.work'), track = sec.querySelector('.work__track'), cards = [...sec.querySelectorAll('.work-card')];
    const intro = sec.querySelector('.work__intro'), hud = sec.querySelector('.work__hud'), count = hud && hud.querySelector('span'), bar = sec.querySelector('.work__hud-bar'), fill = sec.querySelector('.work__hud-fill');
    const vw = innerWidth, vh = innerHeight;
    const ratio = i => { const r = i.getBoundingClientRect(); const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)), h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0)); return r.width && r.height ? (w * h) / (r.width * r.height) : 0; };
    const c0 = cards[0].getBoundingClientRect(), c1 = cards[1].getBoundingClientRect();
    const cs = hud && getComputedStyle(hud), b = bar && bar.getBoundingClientRect();
    return {
      top: sec.getBoundingClientRect().top, n: cards.length, vw,
      introIn: !!intro && track.contains(intro), introBottom: intro && intro.getBoundingClientRect().bottom, trackTop: track.getBoundingClientRect().top,
      best: Math.max(...cards.flatMap(c => [...c.querySelectorAll('img')]).map(ratio)),
      w0: c0.width, peek: vw - c1.left, left0: c0.left,
      hud: !!hud, shown: !!hud && cs.display !== 'none' && cs.visibility !== 'hidden', aria: hud && hud.getAttribute('aria-hidden'),
      text: count ? count.textContent.replace(/\s+/g, ' ').trim() : null,
      barW: b ? b.width : 0, fill: fill ? (new DOMMatrix(getComputedStyle(fill).transform).a) : -1,
    };
  });
  let m = await read();
  if (Math.abs(m.top) > 2) out.push(`.work top is ${m.top.toFixed(0)}, expected 0`);
  if (m.introIn) out.push('the intro is inside the track, expected above it');
  else if (m.introBottom > m.trackTop + 1) out.push(`the intro ends at ${m.introBottom.toFixed(0)}, below the track's top ${m.trackTop.toFixed(0)}`);
  if (m.best < 0.5) out.push(`best card photo is ${(m.best * 100).toFixed(0)}% in view at section entry, want 50%+`);
  if (Math.abs(m.w0 - m.vw * 0.82) > 1.5) out.push(`card is ${m.w0.toFixed(1)}px wide, want 82vw (${(m.vw * 0.82).toFixed(1)})`);
  if (Math.abs(m.peek - m.vw * 0.09) > 2) out.push(`next card peeks ${m.peek.toFixed(1)}px, want 9vw (${(m.vw * 0.09).toFixed(1)})`);
  const pad = String(m.n).padStart(2, '0');
  if (!m.hud || !m.shown) out.push('the counter is not displayed');
  else {
    if (m.aria !== 'true') out.push('the counter is not aria-hidden="true"');
    if (m.text !== `01 / ${pad}`) out.push(`counter reads "${m.text}", expected "01 / ${pad}"`);
    if (!(m.barW > 20)) out.push(`the progress hairline is ${m.barW.toFixed(0)}px wide`);
    if (!(m.fill > 0.05 && m.fill < 1)) out.push(`the hairline fill is ${m.fill} at card 1, expected a share of the bar`);
  }
  const first = m.fill;
  await page.evaluate(() => { const t = document.querySelector('.work__track'), c = document.querySelectorAll('.work-card'); t.scrollTo({ left: c[1].offsetLeft - c[0].offsetLeft, behavior: 'instant' }); });
  await sleep(900);
  m = await read();
  if (m.text !== `02 / ${pad}`) out.push(`after snapping to card 2 the counter reads "${m.text}", expected "02 / ${pad}"`);
  if (!(m.fill > first + 0.05)) out.push(`the hairline fill went ${first} -> ${m.fill} on card 2, expected it to grow`);
  return out;

}

/** True if elementFromPoint at the element's centre is the element or a descendant. */
async function visibleAt(page, selector) {
  return page.evaluate(sel => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  }, selector);
}

/**
 * Failures of the static fallback page (CDN failed or too slow): the loader gone; nothing the intro or a reveal hides
 * left hidden; every text legible against the background behind it (each section paints its own); no scroll lock on html or body, and a wheel scrolls the page.
 */
async function fallbackFailures(page) {
  const out = await page.evaluate(() => {
    const o = [];
    const shown = el => {
      let a = 1;
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
        a *= parseFloat(cs.opacity);
      }
      return a;
    };
    const loader = document.querySelector('.loader');
    if (loader && shown(loader) > 0.05) o.push('loader still visible');
    document.querySelectorAll('.header, .hero__title, [data-hero-fade], .level, [data-reveal], [data-lines], [data-words], .step, .work-card, .review, .fig')
      .forEach(el => { if (el.getClientRects().length && shown(el) < 0.99) o.push(`hidden: ${el.tagName.toLowerCase()}.${el.className}`); });
    const rgba = c => (c.match(/[\d.]+/g) || []).map(Number);
    const lum = c => c.slice(0, 3).map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const behind = el => {
      for (let n = el; n; n = n.parentElement) {
        const c = rgba(getComputedStyle(n).backgroundColor);
        if (c.length >= 3 && (c.length < 4 || c[3] > 0.5)) return c;
      }
      return [255, 255, 255];
    };
    const bad = [];
    document.querySelectorAll('main :is(.label, h1, h2, h3, p, blockquote, dt, dd, summary), footer :is(.label, address, a), .header a').forEach(el => {
      const r = el.getBoundingClientRect(), fg = rgba(getComputedStyle(el).color);
      if (r.width < 2 || r.height < 2 || shown(el) < 0.5 || (fg.length > 3 && fg[3] === 0)) return;
      const bg = behind(el), l1 = lum(fg), l2 = lum(bg), ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      if (ratio < 3) bad.push(`${el.tagName.toLowerCase()}.${el.className} rgb(${fg.slice(0, 3)}) on rgb(${bg.slice(0, 3)}) ${ratio.toFixed(1)}:1`);
    });
    if (bad.length) o.push(`illegible text, ${bad.length} elements: ${bad.slice(0, 4).join('; ')}`);
    const locked = [document.documentElement, document.body].filter(e => /hidden|clip/.test(getComputedStyle(e).overflowY));
    if (locked.length) o.push(`scroll locked: ${locked.map(e => e.tagName.toLowerCase()).join(', ')} overflow-y hidden`);
    return o;
  });
  const y0 = await page.evaluate(() => scrollY);
  await page.mouse.move(200, 300);
  await page.mouse.wheel(0, 600);
  await sleep(600);
  const y1 = await page.evaluate(() => scrollY);
  if (y1 <= y0) out.push(`a wheel did not scroll the page (scrollY ${y0} -> ${y1})`);
  return out;
}

/**
 * The fixed header in a fallback state (CDN blocked, no JS): scroll so each bone-themed section in turn sits under the top
 * 100 px of the viewport, and judge every visible header link in view against the colour really behind it
 * (bgColorAt composites elementsFromPoint; the header is not a DOM descendant of the section it covers).
 */
async function headerBackdropFailures(page) {
  const out = [];
  const secs = await page.evaluate(() => Array.from(document.querySelectorAll('main section[data-theme="bone"]'))
    .map(el => ({ id: el.id || el.className, top: el.getBoundingClientRect().top + scrollY })));
  for (const sec of secs) {
    await page.evaluate(y => scrollTo(0, y), Math.max(0, sec.top - 30));
    await sleep(300);
    const links = await page.evaluate(() => Array.from(document.querySelectorAll('.header a')).flatMap(a => {
      const r = a.getBoundingClientRect(), cs = getComputedStyle(a);
      if (cs.display === 'none' || cs.visibility === 'hidden' || r.width < 2 || r.height < 2 || r.bottom <= 0 || r.top >= innerHeight) return [];
      let alpha = 1;
      for (let n = a; n && n.nodeType === 1; n = n.parentElement) alpha *= parseFloat(getComputedStyle(n).opacity);
      if (alpha < 0.5) return [];
      return [{ text: a.innerText.replace(/\s+/g, ' ').trim() || a.getAttribute('aria-label') || a.className,
        color: (cs.color.match(/[\d.]+/g) || []).map(Number), cx: r.left + r.width / 2, cy: r.top + r.height / 2, y: Math.round(scrollY) }];
    }));
    for (const l of links) {
      const bg = await bgColorAt(page, l.cx, l.cy);
      if (!bg) continue;
      const ratio = contrastRatio(l.color, bg);
      if (ratio < 3) out.push(`header link "${l.text}" ratio:${ratio.toFixed(1)} over ${sec.id} at y=${l.y}`);
    }
  }
  await page.evaluate(() => scrollTo(0, 0));
  return out;
}

/* -------------------------------------------------------------- checks */

// Images with no layout box (display:none, e.g. the desktop-only pinned process shots on mobile) are
// lazy and never fetched by the browser, so they are exempt; every rendered image must be loaded.
// Dedupe (dist): a data-dup img must not still show the 1x1 placeholder gif and must carry the same
// src as its data-img twin.
async function imageFailures(page) {
  return page.evaluate(() => {
    const out = [];
    const label = i => `${(i.currentSrc || i.src).slice(0, 60)} (${i.getAttribute('data-img') || i.getAttribute('data-dup') || 'no data attr'})`;
    for (const i of document.images) {
      const dup = i.getAttribute('data-dup');
      if (dup) {
        const twin = document.querySelector(`img[data-img="${dup}"]`);
        if (!twin) out.push(`dedupe: no img[data-img="${dup}"] for a duplicate`);
        else if (i.src !== twin.src) out.push(`dedupe: duplicate src differs from original: ${label(i)}`);
        if (i.src.startsWith('data:image/gif')) out.push(`dedupe: still the placeholder gif: ${label(i)}`);
      }
      if (i.getClientRects().length === 0) continue;
      if (!(i.complete && i.naturalWidth > 1)) out.push(`image not loaded: ${label(i)}`);
    }
    return out;
  });
}


const PROCESS_SELS = ['.process__head', '.process__count',
  '.step:not([style*="visibility: hidden"]) .step__title', '.step:not([style*="visibility: hidden"]) .step__body',
  '.process__progress', '.process__frame'];
const processSteps = 4;

const hasPin = (page, sel) => page.evaluate(s => {
  const el = document.querySelector(s);
  return !!(window.ScrollTrigger && ScrollTrigger.getAll().some(t => t.pin && t.trigger === el));
}, sel);

const ASSEMBLY_PARTS = ['side-l', 'side-r', 'top', 'bottom', 'back', 'shelf', 'plinth', 'door-l', 'door-r', 'hinges', 'cams', 'pulls'];
// only the visible step caption: hidden ones carry visibility:hidden (autoAlpha), as in the process pin
const ASSEMBLY_SELS = ['.assembly .label', '#assembly-title', '.assembly__cue', '.assembly__count',
  '.assembly__step:not([style*="visibility: hidden"])', '.assembly__stage'];

/** Each .part's own translation in SVG units: its CTM against its parent's (getCTM includes GSAP's transform). */
const partOffsets = page => page.evaluate(() => Array.from(document.querySelectorAll('#assembly .part')).map(p => {
  const m = p.parentNode.getCTM().inverse().multiply(p.getCTM());
  return { part: p.dataset.part, d: Math.hypot(m.e, m.f), skew: Math.abs(m.a - 1) + Math.abs(m.d - 1) + Math.abs(m.b) + Math.abs(m.c) };
}));
const notHome = offs => offs.filter(o => o.d > 0.5 || o.skew > 0.001).map(o => `${o.part} (${o.d.toFixed(1)} units)`);

/** The assembled static drawing: no offsets, strokes drawn, callouts shown, photo visible below it. */
async function assemblyStatic(page, tag) {
  const out = [];
  const off = notHome(await partOffsets(page));
  if (off.length) out.push(`${tag}: parts not assembled: ${off.join(', ')}`);
  const st = await page.evaluate(() => {
    const svg = document.querySelector('.assembly__svg');
    const op = el => { let o = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity); return o; };
    return {
      undrawn: Array.from(svg.querySelectorAll('[pathLength]')).filter(s => parseFloat(getComputedStyle(s).strokeDashoffset) > 0.001).length,
      faded: Array.from(svg.querySelectorAll('.callout')).filter(c => op(c) < 0.99).length,
      svgOp: op(svg),
    };
  });
  if (st.undrawn) out.push(`${tag}: ${st.undrawn} strokes not fully drawn`);
  if (st.faded) out.push(`${tag}: ${st.faded} callouts not fully visible`);
  if (st.svgOp < 0.99) out.push(`${tag}: drawing opacity ${st.svgOp.toFixed(2)}`);
  // Without JS the photo may be an unfilled data-dup copy (dist): then the whole figure (frame and caption too) must be out of the layout.
  const gone = await page.evaluate(() => {
    const img = document.querySelector('.assembly__photo img'), fig = document.querySelector('.assembly__photo');
    if (!img || !fig || !img.hasAttribute('data-dup') || (img.complete && img.naturalWidth > 1)) return null;
    const b = fig.getBoundingClientRect();
    return { display: getComputedStyle(fig).display, w: b.width, h: b.height };
  });
  if (gone) {
    if (gone.display !== 'none' && gone.w > 0 && gone.h > 0) out.push(`${tag}: photo is an unfilled copy but its figure still shows (${Math.round(gone.w)}x${Math.round(gone.h)}) as an empty frame and caption`);
    return out;
  }
  await page.evaluate(() => document.querySelector('.assembly__photo img').scrollIntoView({ block: 'center' }));
  await sleep(700);
  if (!(await visibleAt(page, '.assembly__photo img'))) out.push(`${tag}: photo not visible below the drawing`);
  // visibleAt also hits a 1x1 placeholder (dist: a deduplicated copy without the script that fills it)
  const nw = await page.evaluate(() => { const i = document.querySelector('.assembly__photo img'); return i.complete ? i.naturalWidth : 0; });
  if (!(nw > 1)) out.push(`${tag}: photo not loaded (naturalWidth ${nw})`);
  const below =await page.evaluate(() => document.querySelector('.assembly__photo').getBoundingClientRect().top >= document.querySelector('.assembly__svg').getBoundingClientRect().bottom - 1);
  if (!below) out.push(`${tag}: photo is not below the drawing`);
  return out;
}

/** Each callout letter's box inside its ring (r=1em of the group); with minPx, callout letters and dimension labels
 *  at least that many px tall on screen (font-size times the drawing's scale). */
async function assemblyLabels(page, tag, minPx) {
  const r = await page.evaluate(() => {
    const px = t => parseFloat(getComputedStyle(t).fontSize) * t.getScreenCTM().a;
    return {
      callouts: Array.from(document.querySelectorAll('.assembly__svg .callout')).map(c => {
        const t = c.querySelector('text'), rb = c.querySelector(':scope > circle:not(.callout__dot)').getBBox(), b = t.getBBox();
        const rad = rb.width / 2, cx = rb.x + rad, cy = rb.y + rad;
        const far = Math.max(...[[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]
          .map(([x, y]) => Math.hypot(x - cx, y - cy)));
        return { id: t.textContent.trim(), fill: far / rad, px: px(t) };
      }),
      dims: Array.from(document.querySelectorAll('.assembly__svg .dim text')).map(t => ({ id: t.textContent.trim(), px: px(t) })),
    };
  });
  const out = [];
  const outside = r.callouts.filter(c => c.fill > 1);
  if (outside.length) out.push(`${tag}: callout letters reach outside their rings (up to ${Math.max(...outside.map(c => c.fill)).toFixed(2)}x the radius): ${outside.map(c => c.id).join('')}`);
  if (minPx) {
    for (const [what, list, sep] of [['callout letters', r.callouts, ''], ['dimension labels', r.dims, ' ']]) {
      const small = list.filter(l => !(l.px >= minPx));
      if (small.length) out.push(`${tag}: ${what} ${Math.min(...small.map(l => l.px)).toFixed(1)}px on screen, expected >= ${minPx}: ${small.map(l => l.id).join(sep)}`);
    }
  }
  return out;
}

/** Collisions among the drawing's tags in the current state (all in screen px): ring gaps >= 2, no leader through another
 *  ring's centre, no ring touching a dimension label, every ring inside the frame, and no visible model line within
 *  0.62 r of a tag centre. Returns {fails, crossed} where crossed lists the letters a model line crosses. */
async function assemblyCollisions(page, tag) {
  const r = await page.evaluate(() => {
    const svg = document.querySelector('.assembly__svg'), fr = document.querySelector('.assembly__frame').getBoundingClientRect();
    const eff = el => { let o = 1; for (let n = el; n && n !== svg; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity); return o; };
    const pt = (m, x, y) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
    const tags = Array.from(svg.querySelectorAll('.callout')).filter(c => eff(c) > 0.5).map(c => {
      const ring = c.querySelector(':scope > circle:not(.callout__dot)'), m = c.getScreenCTM(), ln = c.querySelector('line');
      const [cx, cy] = pt(m, 0, 0);
      const em = parseFloat(getComputedStyle(c).fontSize);
      const num = (el, a) => { const v = el.getAttribute(a); return v.endsWith('em') ? parseFloat(v) * em : parseFloat(v); };
      return { id: c.querySelector('text').textContent.trim(), cx, cy, r: ring.getBBox().width / 2 * m.a,
        a: pt(m, num(ln, 'x1'), num(ln, 'y1')), b: pt(m, num(ln, 'x2'), num(ln, 'y2')) };
    });
    const dims = Array.from(svg.querySelectorAll('.dim text')).map(t => { const b = t.getBoundingClientRect(); return { id: t.textContent.trim(), l: b.left, t: b.top, rt: b.right, bt: b.bottom }; });
    const lines = Array.from(svg.querySelectorAll('.assembly__model path')).filter(p => getComputedStyle(p).visibility !== 'hidden'
      && parseFloat(getComputedStyle(p).strokeDashoffset) < 0.01 && eff(p) > 0.5);
    const pts = [];
    for (const p of lines) {
      const m = p.getScreenCTM(), len = p.getTotalLength(), n = Math.max(1, Math.ceil(len * m.a / 1.5));
      for (let i = 0; i <= n; i++) { const q = p.getPointAtLength(len * i / n); pts.push([...pt(m, q.x, q.y), p]); }
    }
    const crossed = tags.map(t => [t.id, pts.find(([x, y]) => Math.hypot(x - t.cx, y - t.cy) < 0.62 * t.r)]).filter(([, q]) => q)
      .map(([id, q]) => id + ' (' + ((q[2].closest('.part') || {}).dataset || {}).part + ' ' + q[2].getAttribute('class') + ')');
    const seg = (p, a, b) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
    };
    const fails = [];
    tags.forEach((t, i) => {
      tags.forEach((u, j) => {
        if (j <= i) return;
        const gap = Math.hypot(t.cx - u.cx, t.cy - u.cy) - t.r - u.r;
        if (gap < 2) fails.push(`rings ${t.id} and ${u.id} are ${gap.toFixed(1)}px apart`);
      });
      tags.forEach(u => {
        if (u !== t && seg([u.cx, u.cy], t.a, t.b) < u.r) fails.push(`leader of ${t.id} runs within the ring of ${u.id}`);
      });
      dims.forEach(d => {
        const dx = Math.max(d.l - t.cx, 0, t.cx - d.rt), dy = Math.max(d.t - t.cy, 0, t.cy - d.bt);
        if (Math.hypot(dx, dy) < t.r) fails.push(`ring ${t.id} touches dimension ${d.id}`);
      });
      if (t.cx - t.r < fr.left || t.cx + t.r > fr.right || t.cy - t.r < fr.top || t.cy + t.r > fr.bottom) fails.push(`ring ${t.id} leaves the frame`);
    });
    return { fails, crossed, n: tags.length };
  });
  const out = r.fails.map(f => `${tag}: ${f}`);
  if (!r.n) out.push(`${tag}: no callouts visible`);
  return { fails: out, crossed: r.crossed };
}

/** The pinned 4:3 drawing/photo frame fits its stage: width ~ min(stage width, stage height x 4/3), inside the stage
 *  and the viewport. Returns a failure string or null. */
async function assemblyFrameFit(page, tag) {
  const r = await page.evaluate(() => {
    const st = document.querySelector('.assembly__stage'), fr = document.querySelector('.assembly__frame');
    const s = st.getBoundingClientRect(), f = fr.getBoundingClientRect();
    return { sw: s.width, sh: s.height, sl: s.left, sr: s.right, stp: s.top, sb: s.bottom,
      fw: f.width, fh: f.height, fl: f.left, fr: f.right, ft: f.top, fb: f.bottom, vw: innerWidth };
  });
  const want = Math.min(r.sw, r.sh * 4 / 3);
  const inside = r.fl >= r.sl - 1 && r.fr <= r.sr + 1 && r.ft >= r.stp - 1 && r.fb <= r.sb + 1 && r.fr <= r.vw + 1;
  if (Math.abs(r.fw - want) > 2 || !inside) {
    return `${tag}: frame ${r.fw.toFixed(0)}x${r.fh.toFixed(0)} at x ${r.fl.toFixed(0)}-${r.fr.toFixed(0)}, ` +
      `stage ${r.sw.toFixed(0)}x${r.sh.toFixed(0)} at x ${r.sl.toFixed(0)}-${r.sr.toFixed(0)} (viewport ${r.vw}), expected width ${want.toFixed(0)}`;
  }
  return null;
}

/** Viewport resizes: at the top of the page then into the pin, while pinned and back, across the mobile breakpoint
 *  (matchMedia teardown) and below 500px tall (no pin, static frame). */
async function assemblyResize(browser, url) {
  const out = [];
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const pg = await c.newPage();
    await pg.goto(url, { waitUntil: 'load' });
    await pg.waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 }).catch(() => {});
    await sleep(500);
    const resize = async (w, h) => { await pg.setViewportSize({ width: w, height: h }); await sleep(1500); };
    const fit = async tag => { await scrollPin(pg, '.assembly', 0.5); const m = await assemblyFrameFit(pg, tag); if (m) out.push(m); };
    await resize(1024, 768);
    await fit('resized 1440x900 -> 1024x768 at the top, then pinned');
    await resize(1280, 620);
    await fit('resized to 1280x620 while pinned');
    await resize(1440, 900);
    await fit('resized back to 1440x900 while pinned');
    await resize(820, 900);
    await fit('resized to 820x900 (mobile layout) while pinned');
    await resize(1000, 450);
    const short = await pg.evaluate(() => ({
      pin: !!(window.ScrollTrigger && ScrollTrigger.getAll().find(t => t.pin && t.trigger === document.querySelector('.assembly'))),
      width: document.querySelector('.assembly__frame').style.width,
    }));
    if (short.pin || short.width) out.push(`resized to 1000x450: pin ${short.pin}, frame inline width "${short.width}" (expected static)`);
    await resize(1440, 900);
    await fit('resized from 1000x450 back to 1440x900');
  } finally { await c.close(); }
  return out;
}

/** The assembly pin mid-build at scroll progress p: the section's blocks clear of each other, and one step caption. */
async function assemblyMid(page, p) {
  const out = [];
  await scrollPin(page, '.assembly', p);
  (await overlaps(page, ASSEMBLY_SELS)).forEach(m => out.push(`p=${p}: ${m}`));
  const vis = await page.evaluate(() => Array.from(document.querySelectorAll('.assembly__step')).filter(s => s.style.visibility !== 'hidden').length);
  if (vis !== 1) out.push(`p=${p}: ${vis} step captions visible, expected 1`);
  return out;
}

/** Loads `url` in an iframe of width x height inside `page`, as the Claude app's desktop window shows the site; returns the frame. */
async function openInFrame(page, url, { width, height }, waitUntil = 'load') {
  const wrap = new URL('/__frame.html', url).href;
  await page.route(wrap, route => route.fulfill({ contentType: 'text/html',
    body: `<!DOCTYPE html><html><body style="margin:0"><iframe src="${url}" width="${width}" height="${height}" style="display:block;border:0"></iframe></body></html>` }));
  await page.goto(wrap, { waitUntil });
  return (await page.waitForSelector('iframe')).contentFrame();
}

/** The convex hull of [x, y] points, counter-clockwise (Andrew's monotone chain). */
function convexHull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => {
    const h = [];
    for (const q of list) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    return h.slice(0, -1);
  };
  return half(p).concat(half(p.reverse()));
}

/** Init script: every WebGL2 fence reads unsignalled for its first 30 ms, so each frame the 3D watchdog times takes at
 *  least that long (SwiftShader alone lands near the watchdog's 22 ms limit on this machine). */
function slowFences() {
  const W = WebGL2RenderingContext.prototype, fence = W.fenceSync, status = W.getSyncParameter, born = new WeakMap();
  W.fenceSync = function (...a) { const f = fence.apply(this, a); born.set(f, performance.now()); return f; };
  W.getSyncParameter = function (f, p) { return p === this.SYNC_STATUS && performance.now() - born.get(f) < 30 ? this.UNSIGNALED : status.call(this, f, p); };
}

/** ASSEMBLY_MODEL as the page has it: the generated block in src/index.html (the build copies it unchanged). */
const assemblyModel = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8').match(/const ASSEMBLY_MODEL = (\{.*\});$/m)[1]);

/** Waits up to `ms` for window.__ez3d to settle on 'on' or 'failed'; returns {state, reason} as it stands then. */
async function ez3dSettled(doc, ms) {
  await doc.waitForFunction(() => window.__ez3d && /^(on|failed)$/.test(__ez3d.state), null, { timeout: ms, polling: 100 }).catch(() => {});
  return doc.evaluate(() => (window.__ez3d ? { state: __ez3d.state, reason: __ez3d.reason } : { state: 'missing', reason: '' }));
}

/** The 3D view of the assembly stays off (spec B5 fallback) in `doc` (the page or a frame): state 'off' with the gate's
 *  reason, no canvas, every SVG part at opacity 1, and not a word in the console about it. `want` is the gate's
 *  reason; 'software renderer' (SwiftShader's rejection) is expected only where the page reports 4 or more cores, as
 *  the core check comes first. */
async function assembly3dOff(doc, ctx, want) {
  await sleep(1500); // time for a load the gate should never have started
  const d = await doc.evaluate(() => ({
    ez3d: window.__ez3d ? { state: __ez3d.state, reason: __ez3d.reason } : null,
    canvas: !!document.querySelector('.assembly__gl'),
    parts: Array.from(document.querySelectorAll('.assembly__svg .part')).map(p => getComputedStyle(p).opacity),
    cores: navigator.hardwareConcurrency,
  }));
  if (!d.ez3d) return ['no window.__ez3d'];
  const out = [];
  if (d.ez3d.state !== 'off') out.push(`__ez3d.state is ${d.ez3d.state} (${d.ez3d.reason}), expected off`);
  if (!d.ez3d.reason) out.push('__ez3d.reason is empty: the gate never ran');
  else if ((want !== 'software renderer' || d.cores >= 4) && d.ez3d.reason !== want) out.push(`__ez3d.reason is "${d.ez3d.reason}", expected "${want}"`);
  if (d.canvas) out.push('an .assembly__gl canvas exists');
  const shown = d.parts.filter(o => o === '1').length;
  if (!d.parts.length || shown !== d.parts.length) out.push(`${shown} of ${d.parts.length} .part groups at opacity 1`);
  return out.concat(ctx.consoleWarnings.map(w => `console warning: ${w}`), ctx.consoleErrors.map(e => `console: ${e}`));
}

/** Line-pixel parity of the 3D canvas with the SVG parts it stands in for, in the current state (labels, grid and photo
 *  hidden for both): of each view's brass pixels, the share with a brass pixel of the other within 2 px, and the counts. */
async function assembly3dParity(page) {
  const clip = await (await page.$('.assembly__frame')).boundingBox();
  const bare = await page.addStyleTag({ content: '.assembly__svg :is(.callout,.dim),.assembly__photo{visibility:hidden!important}.assembly__frame{background:none!important}' });
  await page.evaluate(() => { document.querySelector('.assembly__svg').style.visibility = 'hidden'; });
  const gl = await page.screenshot({ clip });
  await page.evaluate(() => { document.querySelector('.assembly__svg').style.visibility = ''; document.querySelector('.assembly__gl').style.visibility = 'hidden'; });
  const parts = await page.addStyleTag({ content: '.assembly__svg .part{opacity:1!important}' });
  const svg = await page.screenshot({ clip });
  await page.evaluate(tags => { tags.forEach(t => t.remove()); document.querySelector('.assembly__gl').style.visibility = ''; }, [bare, parts]);
  return page.evaluate(async pngs => {
    const imgs = await Promise.all(pngs.map(b64 => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = 'data:image/png;base64,' + b64; })));
    const W = imgs[0].width, H = imgs[0].height;
    const [a, b] = imgs.map(img => {
      const c = new OffscreenCanvas(W, H), x = c.getContext('2d');
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, W, H).data, m = new Uint8Array(W * H);
      for (let i = 0; i < W * H; i++) m[i] = d[i * 4] + d[i * 4 + 1] - 25 > 60 ? 1 : 0; // brass over the ink (13,12,10)
      return m;
    });
    const near = (m, x, y) => { for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (m[(y + dy) * W + x + dx]) return true; return false; };
    const share = (m1, m2) => {
      let n = 0, k = 0;
      for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) if (m1[y * W + x]) { n++; if (near(m2, x, y)) k++; }
      return { n, pct: n ? 100 * k / n : 0 };
    };
    return { gl: share(a, b), svg: share(b, a) };
  }, [gl.toString('base64'), svg.toString('base64')]);
}

/** The finished 3D model reads on the ink (V10): the assembled model's box corners go through the live camera, and at
 *  each corner of their 2D hull the brightest pixel within 2 px of the canvas alone (drawing, photo and grid hidden)
 *  must reach 3:1 against --ink. Returns failures, and the corner ratios for the record. */
async function assembly3dCorners(page, tag) {
  const pts = await page.evaluate(m => {
    const ctm = document.querySelector('.assembly__svg').getScreenCTM(), f = document.querySelector('.assembly__frame').getBoundingClientRect(), out = [];
    for (const s of m.prims) if (s.kind === 'box') for (const x of [s.min[0], s.max[0]]) for (const y of [s.min[1], s.max[1]]) for (const z of [s.min[2], s.max[2]]) {
      const [u, v] = window.__ez3d.gl.project([x, y, z]), q = new DOMPoint(u, v).matrixTransform(ctm);
      out.push([q.x - f.left, q.y - f.top]);
    }
    return out;
  }, assemblyModel());
  const hull = convexHull(pts);
  const clip = await (await page.$('.assembly__frame')).boundingBox();
  const bare = await page.addStyleTag({ content: '.assembly__svg,.assembly__photo{visibility:hidden!important}.assembly__frame{background:none!important}' });
  const shot = await page.screenshot({ clip });
  await page.evaluate(t => t.remove(), bare);
  const best = await page.evaluate(async ([b64, corners]) => {
    const img = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = 'data:image/png;base64,' + b64; });
    const c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, img.width, img.height).data;
    const lum = (r, g, b) => [r, g, b].map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    return corners.map(([cx, cy]) => {
      let top = null, L = -1;
      for (let y = Math.round(cy) - 2; y <= Math.round(cy) + 2; y++) for (let X = Math.round(cx) - 2; X <= Math.round(cx) + 2; X++) {
        if (X < 0 || y < 0 || X >= img.width || y >= img.height) continue;
        const k = (y * img.width + X) * 4, l = lum(d[k], d[k + 1], d[k + 2]);
        if (l > L) { L = l; top = [d[k], d[k + 1], d[k + 2]]; }
      }
      return top;
    });
  }, [shot.toString('base64'), hull]);
  const out = [], ratios = [];
  hull.forEach((p, i) => {
    const r = best[i] ? contrastRatio(best[i], [13, 12, 10]) : 0;
    ratios.push(+r.toFixed(2));
    if (!(r >= 3)) out.push(`${tag}: the hull corner at ${p.map(v => Math.round(v)).join(',')} px peaks at rgb(${best[i]}), ${r.toFixed(2)}:1 on the ink, expected >= 3:1`);
  });
  if (hull.length < 4) out.push(`${tag}: the model's projected hull has ${hull.length} corners`);
  return { out, ratios };
}

const keyboardRun = async ({ page }) => {
  const want = await page.evaluate(() => Array.from(document.querySelectorAll('main a[href], main button, main summary'))
    .filter(el => el.getClientRects().length && !el.closest('[inert]') && !(el.closest('details:not([open])') && el.tagName !== 'SUMMARY'))
    .map((el, i) => (el.dataset.k = 'k' + i)));
  const seen = await tabThrough(page), order = seen.map(s => s.key).filter(Boolean), out = [];
  want.forEach(k => { const n = order.filter(o => o === k).length; if (n !== 1) out.push(`${k} focused ${n} times`); });
  if (order.join() !== want.filter(k => order.includes(k)).join()) out.push('focus order differs from DOM order');
  seen.filter(s => s.key && (s.bottom <= 0 || s.top >= s.vh)).forEach(s => out.push(`${s.key} focused off-screen`));
  seen.filter(s => s.scrollLeft !== 0).forEach(s => out.push(`.work scrolled to ${s.scrollLeft} while ${s.key} had focus`));
  return out;
};

// Console warnings the page cannot avoid. Each entry needs a comment saying why it is unavoidable.
const WARN_OK = [];

async function slowAssetsRun(ctx) {
  const { page } = ctx;
  const out = [];
  await page.waitForFunction(() => window.__loaderGone !== null, null, { timeout: 20000, polling: 100 }).catch(() => {});
  const gone = await page.evaluate(() => window.__loaderGone);
  if (gone === null) out.push('the loader never went');
  else if (gone > 10250) out.push(`the loader was gone at ${Math.round(gone)} ms, expected at most 10250`);
  await page.waitForFunction(() => window.ScrollTrigger && ScrollTrigger.getAll().some(t => t.pin), null, { timeout: 8000 }).catch(() => {});
  const pins = await page.evaluate(() => window.ScrollTrigger ? ScrollTrigger.getAll().filter(t => t.pin).length : 0);
  if (!pins) out.push('no pinned ScrollTrigger exists');
  if (!(await page.locator('h1').first().isVisible())) out.push('h1 not visible');
  return out.concat(ctx.consoleErrors.map(e => `console: ${e}`));
}

// Samples the loader every 100 ms for `ms`: counter digits, the fill's computed scaleX, whether the loader shows, gsap.
async function sampleLoader(page, ms) {
  const samples = [];
  const t0 = Date.now();
  const start = await page.evaluate(() => performance.now()).catch(() => 0);
  while (Date.now() - t0 < ms) {
    const x = await page.evaluate(() => {
      const l = document.querySelector('.loader'), f = document.querySelector('.loader__fill');
      const d = Array.from(document.querySelectorAll('.loader__digit')).map(e => e.textContent).join('');
      const m = f ? new DOMMatrix(getComputedStyle(f).transform) : null;
      return { t: performance.now(), n: d ? parseInt(d, 10) : -1, scale: m ? m.a : -1,
        loader: !!l && getComputedStyle(l).display !== 'none' && getComputedStyle(l).visibility !== 'hidden', gsap: !!window.gsap };
    }).catch(() => null);
    if (x) samples.push(x);
    await sleep(100);
  }
  return samples;
}
function counterFailures(samples, tag) {
  const out = [];
  const live = samples.filter(x => x.n >= 0 && x.loader);
  for (let i = 1; i < live.length; i++) if (live[i].n < live[i - 1].n) { out.push(`${tag}: counter went back ${live[i - 1].n} -> ${live[i].n} at ${Math.round(live[i].t)} ms`); break; }
  return out;
}

/* ------------------------------------------------------ D4: Your turn */
// the build order (the flattened ASSEMBLY_FLIGHTS) and the chips A-L: each one's part and the name its label and the hints use
const TURN_ORDER = ['bottom', 'cams', 'side-l', 'side-r', 'back', 'top', 'plinth', 'shelf', 'hinges', 'door-l', 'door-r', 'pulls'];
const TURN_CHIPS = [['A', 'side-l', 'left side'], ['B', 'side-r', 'right side'], ['C', 'top', 'top'], ['D', 'bottom', 'bottom'], ['E', 'back', 'back panel'], ['F', 'shelf', 'shelf'],
  ['G', 'plinth', 'plinth'], ['H', 'door-l', 'left door'], ['I', 'door-r', 'right door'], ['J', 'hinges', 'hinges'], ['K', 'cams', 'cam locks'], ['L', 'pulls', 'pulls']];
const TURN_HELLO = "Tap the parts in the order I'd put them on.";
const TURN_DOORS = "Doors before hinges? That's how they hang crooked.";
const TURN_END = /^12 parts, (\d+) s\. Want me to do yours\?$/;
const assemblyExplode = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8').match(/const ASSEMBLY_EXPLODE = (\{.*\});$/m)[1].replace(/'/g, '"'));

/** The Your turn block as shown: its other buttons, the status line's visible text (’ as '), the chips, and focus. */
const turnRead = page => page.evaluate(() => {
  const b = document.querySelector('.yourturn'), st = b && b.querySelector('[role="status"]'), a = document.activeElement;
  return b && {
    shown: b.getClientRects().length > 0,
    go: Array.from(b.querySelectorAll('button:not(.yt-chip)')).filter(x => x.getClientRects().length).map(x => x.textContent.trim()),
    status: st ? st.innerText.replace(/’/g, "'").replace(/\s+/g, ' ').trim() : null,
    chips: Array.from(b.querySelectorAll('.yt-chip')).map(c => {
      const r = c.getBoundingClientRect();
      return { part: c.dataset.part, name: c.textContent.replace(/\s+/g, ' ').trim(), shown: c.getClientRects().length > 0, disabled: c.disabled, type: c.getAttribute('type'), w: r.width, h: r.height, bg: getComputedStyle(c).backgroundColor };
    }),
    focus: !a || a === document.body ? 'body' : a.matches('.yt-chip') ? a.dataset.part : a.matches('.yourturn [role="status"] a[href="#boxcount"][data-service="rta"]') ? 'end link' : a.tagName.toLowerCase() + '.' + a.className,
  };
});

/** Scrolls the "Your turn" button to the middle of the viewport (clear of the phone bar), then presses it. */
async function turnGo(page) {
  await page.evaluate(() => { const g = document.querySelector('.yourturn__go'); window.scrollTo(0, scrollY + g.getBoundingClientRect().top - innerHeight / 2); });
  await sleep(700);
  await page.click('.yourturn__go');
}

/** Ruling 5: while playing, the exploded parts, every chip and the status line are on screen together, clear of the
 *  header and of the phone bar (the band between them). Thresholds: each part's box at least 90% inside the band and
 *  inside the viewport's width, its centre on the drawing (not on the photo or anything over the frame); every chip and
 *  the status line wholly inside the band; the drawing at full opacity. */
async function turnInView(page, tag) {
  const r = await page.evaluate(() => {
    const head = document.querySelector('.header'), hdr = head.getBoundingClientRect(), hs = getComputedStyle(head), bar = document.querySelector('.callbar'), bs = getComputedStyle(bar);
    const top = hs.visibility !== 'hidden' && parseFloat(hs.opacity) > 0.1 ? Math.max(0, hdr.bottom) : 0; // hidden under reduced motion it stays put, see-through
    const bottom = bs.display !== 'none' && bs.visibility !== 'hidden' && parseFloat(bs.opacity) > 0.1 ? bar.getBoundingClientRect().top : innerHeight;
    const op = el => { let o = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity); return o; };
    const span = el => { const b = el.getBoundingClientRect(); return [b.top, b.bottom]; };
    return {
      top, bottom, vw: innerWidth, svg: op(document.querySelector('.assembly__svg')),
      parts: Array.from(document.querySelectorAll('.assembly__svg .part')).map(p => {
        const b = p.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return { part: p.dataset.part, inside: (Math.min(b.bottom, bottom) - Math.max(b.top, top)) / b.height, l: b.left, r: b.right, on: !!hit && !!hit.closest('.assembly__frame') && !hit.closest('.assembly__photo') };
      }),
      chips: Array.from(document.querySelectorAll('.yourturn .yt-chip')).map(c => [c.dataset.part, ...span(c)]),
      status: span(document.querySelector('.yourturn [role="status"]')),
    };
  });
  const out = [], band = `${Math.round(r.top)}-${Math.round(r.bottom)}`;
  const outside = ([t, b]) => t < r.top - 0.5 || b > r.bottom + 0.5;
  r.parts.forEach(p => {
    if (!(p.inside >= 0.9) || p.l < -0.5 || p.r > r.vw + 0.5) out.push(`${tag}: the ${p.part} part is ${Math.round(Math.max(0, p.inside) * 100)}% inside the clear band ${band} (x ${Math.round(p.l)}-${Math.round(p.r)})`);
    else if (!p.on) out.push(`${tag}: the middle of the ${p.part} part is not on the drawing`);
  });
  r.chips.filter(c => outside(c.slice(1))).forEach(([p, t, b]) => out.push(`${tag}: the ${p} chip (${Math.round(t)}-${Math.round(b)}) is outside the clear band ${band}`));
  if (outside(r.status)) out.push(`${tag}: the status line (${r.status.map(Math.round).join('-')}) is outside the clear band ${band}`);
  if (r.svg < 0.99) out.push(`${tag}: the drawing's opacity is ${r.svg.toFixed(2)}`);
  return out;
}

/** Ruling 4: back up in the pin the timeline owns the parts again, and going down through it builds the cabinet as
 *  before. At p=0.5 (scrub settled) each part sits where its own flight tween says (home once done, fully exploded
 *  before it starts; one mid-flight is not judged) and the block is idle; at p=0.999 every part is home, the photo is
 *  in, the drawing faded under it and the counter at 04. */
async function turnHandedBack(page, EX, tag) {
  const out = [];
  const settle = async p => {
    await scrollPin(page, '.assembly', p);
    for (let a = NaN, b = -1, end = Date.now() + 5000; a !== b && Date.now() < end; await sleep(300)) { a = b; b = await page.evaluate(() => __asmTl().time()); }
  };
  await settle(0.5);
  const r = await page.evaluate(() => {
    const tl = __asmTl(), t = tl.time();
    return { t, parts: Array.from(document.querySelectorAll('.assembly__svg .part')).map(p => {
      const tw = tl.getTweensOf(p)[0], s = tw.startTime(), e = s + tw.totalDuration(), m = p.parentNode.getCTM().inverse().multiply(p.getCTM());
      return { part: p.dataset.part, d: Math.hypot(m.e, m.f), at: t >= e - 1e-6 ? 'home' : t <= s + 1e-6 ? 'out' : 'mid' };
    }) };
  });
  r.parts.forEach(p => {
    const want = p.at === 'home' ? 0 : p.at === 'out' ? Math.hypot(...EX[p.part]) : null;
    if (want !== null && Math.abs(p.d - want) > 0.5) out.push(`${tag}, back in the pin (t=${r.t.toFixed(2)}): the ${p.part} part is ${p.d.toFixed(1)} units out, its flight says ${want.toFixed(1)}`);
  });
  const s = await turnRead(page);
  if (s.chips.some(c => c.shown) || s.status !== TURN_HELLO) out.push(`${tag}, back in the pin: ${s.chips.filter(c => c.shown).length} chips shown, the line reads "${s.status}"`);
  await settle(0.999);
  const off = notHome(await partOffsets(page));
  if (off.length) out.push(`${tag}, down through the pin again: parts not home at p=0.999: ${off.join(', ')}`);
  if (!(await visibleAt(page, '.assembly__photo img'))) out.push(`${tag}, down through the pin again: the photo is not visible at p=0.999`);
  const end = await page.evaluate(() => ({
    count: document.querySelector('.assembly__count').textContent.replace(/\s+/g, ' ').trim(),
    svgOp: parseFloat(getComputedStyle(document.querySelector('.assembly__svg')).opacity),
  }));
  if (end.count !== '04 / 04' || end.svgOp > 0.2) out.push(`${tag}, down through the pin again: counter "${end.count}", drawing opacity ${end.svgOp}`);
  return out;
}

/** Scrolls `doc` (a page or frame) to timeline time t of the assembly pin and waits for the scrub to catch up there. */
async function asmSettle(doc, t) {
  const time = () => doc.evaluate(() => ScrollTrigger.getAll().find(s => s.trigger && s.trigger.id === 'assembly').animation.time());
  const dur = await doc.evaluate(() => ScrollTrigger.getAll().find(s => s.trigger && s.trigger.id === 'assembly').animation.duration());
  await scrollPin(doc, '.assembly', t / dur);
  for (let a = NaN, b = -1, end = Date.now() + 5000; a !== b && Date.now() < end; await sleep(300)) { a = b; b = await time(); }
}

/** D7 at assembly timeline time t (seeked exactly, events on, so the 3D renders it): the drawing's box on screen, the
 *  photo's data-box on screen and their IoU. The drawing is the union of its .part paths' rects or, with the 3D on, the
 *  bounding box of the model's box corners through the live camera (js/gl.js project, then the SVG's screen matrix).
 *  data-box is "x0 y0 x1 y1" in fractions of the image, mapped through object-fit: cover and the object-position as laid
 *  out. `moved` and `apart` compare the drawing's groups (.assembly__model, .assembly__dims) with the SVG: moved off
 *  it, and moved differently from each other. */
async function matchCut(doc, t) {
  return doc.evaluate(([t, m]) => {
    const tl = ScrollTrigger.getAll().find(s => s.trigger && s.trigger.id === 'assembly').animation;
    tl.seek(t, false);
    const svg = document.querySelector('.assembly__svg'), img = document.querySelector('.assembly__shot img'), gl = window.__ez3d && __ez3d.gl;
    const bounds = pts => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[2])), Math.max(...pts.map(p => p[3]))];
    let draw;
    if (gl) {
      const ctm = svg.getScreenCTM(), pts = [];
      for (const s of m.prims) if (s.kind === 'box') for (const x of [s.min[0], s.max[0]]) for (const y of [s.min[1], s.max[1]]) for (const z of [s.min[2], s.max[2]]) {
        const [u, v] = gl.project([x, y, z]), q = new DOMPoint(u, v).matrixTransform(ctm);
        pts.push([q.x, q.y, q.x, q.y]);
      }
      draw = bounds(pts);
    } else draw = bounds(Array.from(svg.querySelectorAll('.part > path')).map(p => { const b = p.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }));
    const own = g => { const k = svg.getScreenCTM().inverse().multiply(g.getScreenCTM()); return [k.a, k.b, k.c, k.d, k.e, k.f]; };
    const [mo, di] = ['.assembly__model', '.assembly__dims'].map(s => own(svg.querySelector(s)));
    const moved = Math.abs(mo[0] - 1) + Math.abs(mo[1]) + Math.abs(mo[2]) + Math.abs(mo[3] - 1) + Math.abs(mo[4]) + Math.abs(mo[5]) > 1e-3;
    const apart = mo.some((v, i) => Math.abs(v - di[i]) > 1e-3);
    const f = (img.dataset.box || '').trim().split(/\s+/).map(Number), cs = getComputedStyle(img);
    if (f.length !== 4 || f.some(v => !(v >= 0 && v <= 1)) || !(f[0] < f[2] && f[1] < f[3])) return { err: `the photo's data-box is "${img.dataset.box}", expected "x0 y0 x1 y1" in fractions of the image` };
    if (cs.objectFit !== 'cover') return { err: `the photo's object-fit is ${cs.objectFit}, expected cover` };
    const r = img.getBoundingClientRect(), nw = +img.getAttribute('width'), nh = +img.getAttribute('height'), k = Math.max(r.width / nw, r.height / nh);
    const [px, py] = cs.objectPosition.split(' ').map((v, i) => { const free = i ? r.height - nh * k : r.width - nw * k; return v.endsWith('%') ? free * parseFloat(v) / 100 : parseFloat(v); });
    const box = [r.left + px + f[0] * nw * k, r.top + py + f[1] * nh * k, r.left + px + f[2] * nw * k, r.top + py + f[3] * nh * k];
    const area = b => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
    const meet = area([Math.max(draw[0], box[0]), Math.max(draw[1], box[1]), Math.min(draw[2], box[2]), Math.min(draw[3], box[3])]);
    return { t: tl.time(), draw, box, iou: meet / (area(draw) + area(box) - meet), moved, apart, threeD: !!gl };
  }, [t, assemblyModel()]);
}

const CHECKS = {
  drawing: { viewports: ['1440x900', '390x844'], run: async ({ page }) => page.evaluate(() => {
    const tl = __asmTl(), out = [];
    // a linear draw-in stroke, then an E.out dimension line (sampled early, where E.out still moves)
    for (const [sel, fs] of [['.part > .w', [0.2, 0.4, 0.6, 0.8]], ['.dim path', [0.05, 0.1, 0.15, 0.2]]]) {
      const el = document.querySelector('.assembly__svg ' + sel), tw = tl.getTweensOf(el)[0], own = tw.vars.duration;
      const v = fs.map(f => { tl.seek(tw.startTime() + own * f, false); return parseFloat(getComputedStyle(el).strokeDashoffset); });
      if (!v.every(x => x > 0 && x < 1)) out.push(`${sel}: stroke-dashoffset ${v} not strictly between 0 and 1`);
      if (!v.every((x, i) => !i || x < v[i - 1])) out.push(`${sel}: stroke-dashoffset ${v} not decreasing`);
    }
    return out;
  }) },
  asmtimeline: { viewports: ['1440x900'], run: async ({ page }) => page.evaluate(() => {
    const tl = __asmTl(), L = tl.labels, out = [];
    if (!(L.flightsEnd > 0)) out.push('no flightsEnd label');
    if (!(L.dims >= L.flightsEnd)) out.push(`dimensions start at ${L.dims}, before the last flight ends at ${L.flightsEnd}`);
    // B5 doors: the 3D's G tweens sit on this timeline. The doors land, swing open and close, and only then do the pulls
    // set off; every 3D flight runs with its SVG flight; and the dimensions (SVG and 3D) have drawn by the fade
    const svg = document.querySelector('.assembly__svg'), kids = tl.getChildren(false, true, false);
    const flight = p => tl.getTweensOf(svg.querySelector(`.part[data-part="${p}"]`))[0], end = tw => tw.startTime() + tw.totalDuration();
    const hinge = kids.filter(tw => 'hinge' in tw.vars), up = hinge.find(tw => tw.vars.hinge === 1);
    if (!up) out.push('no tween opens the doors (G.hinge to 1)');
    else {
      const home = end(flight('door-l')), off = flight('pulls').startTime(), G = up.targets()[0];
      const open = Math.min(...hinge.map(tw => tw.startTime())), shut = Math.max(...hinge.map(end));
      if (!(open >= home - 1e-6)) out.push(`the doors swing from t=${open.toFixed(2)}, before they land at ${home.toFixed(2)}`);
      if (!(shut <= off + 1e-6)) out.push(`the doors swing until t=${shut.toFixed(2)}, after the pulls set off at ${off.toFixed(2)}`);
      tl.seek(end(up), false);
      if (G.hinge !== 1) out.push(`at t=${end(up).toFixed(2)} G.hinge is ${G.hinge}, expected the doors fully open (1)`);
      tl.seek(off, false);
      if (G.hinge !== 0) out.push(`as the pulls set off (t=${off.toFixed(2)}) G.hinge is ${G.hinge}, expected the doors closed (0)`);
    }
    const firsts = ['bottom', 'cams', 'side-l', 'side-r', 'back', 'top', 'plinth', 'shelf', 'hinges', 'door-l', 'pulls'];
    const left = kids.filter(tw => 'left' in tw.vars);
    if (left.length !== firsts.length) out.push(`${left.length} 3D flight tweens, expected ${firsts.length}`);
    else firsts.forEach((p, i) => {
      const a = flight(p), b = left[i];
      if (Math.abs(a.startTime() - b.startTime()) > 1e-6 || Math.abs(end(a) - end(b)) > 1e-6) out.push(`the ${p} flight: SVG ${a.startTime().toFixed(2)}-${end(a).toFixed(2)}, 3D ${b.startTime().toFixed(2)}-${end(b).toFixed(2)}`);
    });
    const dims = kids.filter(tw => 'dims' in tw.vars || tw.targets().some(t => t instanceof Element && t.closest('.dim')));
    const drawn = dims.length ? Math.max(...dims.map(end)) : NaN;
    if (!(drawn <= L.fade + 1e-6)) out.push(`the dimensions draw until t=${drawn.toFixed(2)}, past the fade at ${L.fade}`);
    return out;
  }) },
  hosts: {
    viewports: ALL,
    run: async ctx => {
      const bad = [];
      for (const url of ctx.requests) {
        if (url.startsWith('data:') || url.startsWith('blob:')) continue;
        const u = new URL(url);
        const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
        if (local) {
          if (u.pathname === '/favicon.ico') continue;
          if (ctx.target === 'dist' && u.pathname !== '/index.html') bad.push(`dist made a localhost request: ${u.pathname}`);
        } else if (!ALLOWED_HOSTS.includes(u.hostname)) {
          bad.push(`disallowed host: ${url}`);
        }
      }
      return bad;
    },
  },
  images: {
    viewports: ALL,
    run: async ctx => {
      await scrollThrough(ctx.page);
      return imageFailures(ctx.page);
    },
  },
  labels: {
    viewports: ['1440x900'],
    run: async ctx => {
      const out = [];
      const d = await ctx.page.evaluate(() => ({
        labels: Array.from(document.querySelectorAll('.label')).map(e => e.textContent.trim()).filter(t => /^\(\d\d\)/.test(t)).map(t => t.slice(0, 4)),
        figs: Array.from(document.querySelectorAll('.fig__no')).map(e => getComputedStyle(e, '::before').content),
        resets: Array.from(document.querySelectorAll('*')).filter(e => /\bfig\b/.test(getComputedStyle(e).counterReset)).map(e => `${e.tagName.toLowerCase()}:${getComputedStyle(e).counterReset}`),
        incs: Array.from(document.querySelectorAll('*')).filter(e => /\bfig\b/.test(getComputedStyle(e).counterIncrement)).map(e => `${e.tagName.toLowerCase()}.${e.className}:${getComputedStyle(e).counterIncrement}`),
        nos: document.querySelectorAll('.fig__no').length,
        figs2: document.querySelectorAll('.fig').length,
        misplaced: Array.from(document.querySelectorAll('.fig__no')).filter(e => e.closest('.fig') !== e.parentElement).length,
        badInc: Array.from(document.querySelectorAll('.fig, .fig__no')).filter(e => getComputedStyle(e).counterIncrement !== (e.matches('.fig') ? 'fig 1' : 'none')).length,
        mono: getComputedStyle(document.querySelector('.label')).fontFamily,
      }));
      const want = ['(01)', '(02)', '(03)', '(04)', '(05)', '(06)', '(07)', '(08)'];
      if (d.labels.join(',') !== want.join(',')) out.push(`section labels ${d.labels.join(',')} != ${want.join(',')}`);
      if (!d.figs.length) out.push('no .fig__no found');
      // Chromium reports a counter() content unresolved, so the digits cannot be read back from computed style;
      // accept the resolved form, or the counter form with the counter incremented once per caption.
      d.figs.forEach((c, i) => {
        if (/^"FIG\. \d\d"$/.test(c)) { if (Number(c.slice(6, 8)) !== i + 1) out.push(`fig__no[${i}] is ${c}, not consecutive from 01`); }
        else if (c !== '"FIG. " counter(fig, decimal-leading-zero)') out.push(`fig__no[${i}] content ${c}`);
      });
      const total = 8; // 2 intro figures, the assembly photo, 5 work cards
      if (d.resets.length !== 1 || d.resets[0] !== 'main:fig 0') out.push(`counter-reset on: ${d.resets.join(', ') || 'nothing'} (want only main:fig 0)`);
      if (d.misplaced) out.push(`${d.misplaced} .fig__no not a direct child of .fig`);
      if (d.badInc) out.push(`${d.badInc} elements with wrong counter-increment`);
      if (d.incs.length !== d.nos || d.nos !== d.figs2) out.push(`counter-increment on ${d.incs.length}, .fig ${d.figs2}, .fig__no ${d.nos}: ${d.incs.join(' | ')}`);
      if (d.nos !== total) out.push(`${d.nos} figures, expected ${total}`);
      if (!d.mono.includes('JetBrains Mono')) out.push(`.label font-family is ${d.mono}`);
      const src = fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8');
      const eases = src.match(/ease:\s*['"](power|expo|sine|circ|back|elastic|bounce)[^'"]*['"]/g) || [];
      if (eases.length) out.push(`non-trio eases in src: ${eases.length} (first: ${eases[0]})`);
      return out;
    },
  },
  console: {
    viewports: ALL,
    run: async ctx => ctx.consoleErrors.map(e => `console: ${e}`)
      .concat(ctx.consoleWarnings.filter(w => !WARN_OK.some(re => re.test(w))).map(w => `console warning: ${w}`)),
  },
  jsonld: {
    viewports: ['1440x900'],
    run: async ({ page }) => {
      const d = await page.evaluate(() => {
        const meta = k => { const m = document.querySelector(`meta[property="${k}"], meta[name="${k}"]`); return m && m.content; };
        const blocks = [...document.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent);
        return {
          blocks, title: document.title, desc: meta('description'),
          og: ['og:title', 'og:description', 'og:type', 'twitter:card'].map(k => [k, meta(k)]),
          cdn: [...document.querySelectorAll('script[src*="cdn.jsdelivr.net"]')].map(s => [s.src, s.getAttribute('integrity'), s.getAttribute('crossorigin')]),
        };
      });
      const out = [];
      let j = null;
      if (d.blocks.length !== 1) out.push(`${d.blocks.length} ld+json blocks`);
      try { j = JSON.parse(d.blocks[0]); } catch (e) { return out.concat(`JSON-LD does not parse: ${e.message}`); }
      if ('aggregateRating' in j) out.push('aggregateRating present');
      if (j.telephone !== '+1-707-849-7077') out.push(`telephone is ${j.telephone}`);
      const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
      const spec = [].concat(j.openingHoursSpecification || []);
      const covered = new Set();
      for (const s of spec) {
        if (s['@type'] !== 'OpeningHoursSpecification') out.push(`hours entry type ${s['@type']}`);
        if (s.opens !== '08:00' || s.closes !== '22:00') out.push(`hours ${s.opens}-${s.closes}`);
        [].concat(s.dayOfWeek || []).forEach(x => covered.add(x));
      }
      for (const x of days) if (!covered.has(x)) out.push(`no opening hours for ${x}`);
      const area = [].concat(j.areaServed || []);
      if (!area.some(a => a && a['@type'] === 'AdministrativeArea' && a.name === 'Franklin County, Ohio')) out.push('areaServed lacks Franklin County, Ohio');
      if (!area.some(a => a && a['@type'] === 'City')) out.push('areaServed has no City entries');
      if (j.priceRange !== '$$') out.push(`priceRange is ${j.priceRange}`);
      if (j.paymentAccepted !== 'Cash, Credit Card, Check, PayPal, Venmo, Zelle') out.push(`paymentAccepted is ${j.paymentAccepted}`);
      const items = (j.hasOfferCatalog && j.hasOfferCatalog.itemListElement) || [];
      if (items.length < 4) out.push(`${items.length} offer catalog entries`);
      for (const o of items) if (o['@type'] !== 'Offer' || !o.itemOffered || o.itemOffered['@type'] !== 'Service' || !o.itemOffered.name) out.push(`bad offer: ${JSON.stringify(o)}`);
      for (const [k, v] of d.og) if (!v) out.push(`missing ${k}`);
      if (d.title !== 'Cabinet Installation & Furniture Assembly in Reynoldsburg & Columbus, OH | EZ Cabinet') out.push(`title is ${d.title}`);
      if (!d.desc || !d.desc.includes('Franklin County')) out.push(`meta description lacks Franklin County: ${d.desc}`);
      if (d.cdn.length !== 5) out.push(`${d.cdn.length} CDN scripts, expected 5`);
      for (const [u, i, c] of d.cdn) {
        if (!i || !i.startsWith('sha384-')) out.push(`no SRI on ${u}`);
        if (c !== 'anonymous') out.push(`crossorigin on ${u} is ${c}`);
      }
      return out;
    },
  },
  contrast: {
    viewports: ['1200x609', '1440x900', '390x844'],
    run: async ({ page }) => {
      const out = await contrastFailures(page, { step: 0.25 });
      out.push(...await barContrastFailures(page));
      await page.evaluate(() => scrollTo(0, 0)); await sleep(300);
      await page.evaluate(() => scrollTo(0, document.querySelector('#services').offsetTop)); await sleep(300); // one big jump
      out.push(...(await contrastFailures(page, { only: '.service__name' })).map(m => `after one jump: ${m}`));
      return out;
    },
  },
  contrastrm: {
    viewports: ['1440x900', '390x844'],
    reducedMotion: true,
    run: async ({ page }) => (await contrastFailures(page, { step: 0.25 })).concat(await barContrastFailures(page)),
  },
  seampin: {
    viewports: ['1440x900', '390x844'],
    run: async ({ page }) => {
      const out = [];
      const ids = await page.evaluate(() => ScrollTrigger.getAll().filter(t => t.pin && t.pin.hasAttribute('data-seam')).map(t => t.pin.id));
      if (!ids.length) out.push('no pinned section carries data-seam');
      for (const id of ids) {
        await scrollPin(page, '#' + id, 0.5);
        const r = await page.evaluate(i => {
          const el = document.getElementById(i), cs = getComputedStyle(el), b = getComputedStyle(el, '::before');
          const sx = new DOMMatrix(b.transform === 'none' ? undefined : b.transform).a;
          const shown = b.content !== 'none' && b.display !== 'none' && b.visibility !== 'hidden' && parseFloat(b.opacity) > 0 && sx > 0;
          return { pinned: cs.position === 'fixed', shown };
        }, id);
        if (!r.pinned) out.push(`#${id}: not pinned at the pin midpoint`);
        else if (r.shown) out.push(`#${id}: its brass seam is drawn at the top of the viewport while the section is pinned`);
      }
      return out;
    },
  },
  // phone carousel: the first card rests on the page margin, and a card photo is at least half in view on a short screen
  carousel: {
    viewports: ['390x844', '375x667', '844x390'],
    run: async ({ page, viewport }) => {
      const out = [];
      await page.evaluate(() => scrollTo(0, document.querySelector('.work').getBoundingClientRect().top + scrollY));
      await sleep(900);
      await page.evaluate(() => document.querySelector('.work-card').scrollIntoView({ inline: 'start', block: 'nearest', behavior: 'instant' }));
      await sleep(900);
      const m = await page.evaluate(() => {
        const margin = parseFloat(getComputedStyle(document.querySelector('.work__track')).paddingLeft); // the track pads by --margin
        const imgs = [...document.querySelectorAll('.work-card img')].map(i => {
          const r = i.getBoundingClientRect();
          const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)), h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
          return (w * h) / (r.width * r.height);
        });
        return { margin, left: document.querySelector('.work-card').getBoundingClientRect().left, best: Math.max(...imgs) };
      });
      if (m.left < m.margin - 0.5 || m.left > m.margin + 2) out.push(`first card at ${m.left.toFixed(1)}px, want ${m.margin}-${m.margin + 2}px`);
      if (viewport.name === '844x390' && m.best < 0.5) out.push(`best card photo is ${(m.best * 100).toFixed(0)}% in view, want 50%+`);
      return out;
    },
  },
  // the cursor: no label on buttons or service links, the ring shrinks over them, and the work track keeps its label
  cursorlabel: {
    viewports: ['1440x900'],
    run: async ({ page }) => {
      const out = [];
      const bad = await page.evaluate(() => [...document.querySelectorAll('.btn[data-cursor], .service__link[data-cursor]')].map(e => `data-cursor=${e.dataset.cursor} on .${e.classList[0]}`));
      out.push(...bad);
      const center = sel => page.evaluate(s => {
        const el = [...document.querySelectorAll(s)].find(e => { const r = e.getBoundingClientRect(); return r.width && r.height && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; });
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, sel);
      const read = () => page.evaluate(() => ({
        text: document.querySelector('.cursor__label').textContent,
        shown: document.querySelector('.cursor').classList.contains('is-label'),
        scale: gsap.getProperty(document.querySelector('.cursor__ring'), 'scale'),
      }));
      await page.mouse.move(5, 5);
      await sleep(200);
      const b = await center('.btn');
      if (!b) out.push('no .btn fully in view at the top of the page');
      else {
        await page.mouse.move(b.x, b.y, { steps: 5 });
        await sleep(900);
        const r = await read();
        if (r.shown && r.text) out.push(`label "${r.text}" shows over a .btn`);
        if (r.scale > 0.6 + 1e-6) out.push(`ring scale ${r.scale.toFixed(2)} over a .btn, want 0.6 or less`);
      }
      await page.evaluate(() => scrollTo(0, document.querySelector('.work').getBoundingClientRect().top + scrollY));
      await sleep(900);
      await page.evaluate(() => { const st = ScrollTrigger.getAll().find(t => t.pin && t.trigger === document.querySelector('.work')); if (st) scrollTo(0, st.start + (st.end - st.start) * 0.15); });
      await sleep(900);
      const w = await center('.work-card');
      if (!w) out.push('no .work-card fully in view');
      else {
        await page.mouse.move(w.x, w.y, { steps: 5 });
        await sleep(900);
        const r = await read();
        if (!r.shown || !r.text) out.push('no cursor label over a .work-card');
      }
      // the work track labels "Scroll", but a button inside it is still a small disc with no label
      await page.evaluate(() => { const st = ScrollTrigger.getAll().find(t => t.pin && t.trigger === document.querySelector('.work')); if (st) scrollTo(0, st.start + (st.end - st.start) * 0.99); }); // the pin has slid the outro into view
      await sleep(900);
      const o = await center('.work__outro .btn');
      if (!o) out.push('no .work__outro .btn fully in view');
      else {
        await page.mouse.move(o.x, o.y, { steps: 5 });
        await sleep(900);
        const r = await read();
        if (r.shown && r.text) out.push(`label "${r.text}" shows over the work outro .btn`);
        if (r.scale > 0.6 + 1e-6) out.push(`ring scale ${r.scale.toFixed(2)} over the work outro .btn, want 0.6 or less`);
      }
      return out;
    },
  },
  // the CTA brass panel wipes up from the bottom as the section arrives (inset clip, not a circle)
  ctawipe: {
    viewports: ['1440x900', '390x844'],
    run: async ({ page }) => {
      const out = [];
      const at = async f => {
        await page.evaluate(f0 => scrollTo(0, document.querySelector('#contact').getBoundingClientRect().top + scrollY - f0 * innerHeight), f);
        await sleep(1600); // scrub: 1 settles over a second
        return page.evaluate(() => {
          const el = document.querySelector('.cta__panel'), cp = getComputedStyle(el).clipPath;
          const m = /^inset\(([^)]*)\)/.exec(cp);
          const r = el.getBoundingClientRect();
          // CSS shorthand: 1 value = all sides, 2 = vertical/horizontal, 3 = top/horizontal/bottom, 4 = top/right/bottom/left
          const v = m ? m[1].trim().split(/\s+/) : [];
          const b = v.length ? v[v.length === 1 ? 0 : v.length === 2 ? 0 : 2] : null;
          const bottom = b === null ? NaN : b.endsWith('%') ? parseFloat(b) : (parseFloat(b) / r.height) * 100;
          const vis = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) * (1 - (isNaN(bottom) ? 0 : bottom) / 100);
          return { cp, bottom, vis, vh: innerHeight };
        });
      };
      await page.evaluate(() => scrollTo(0, 0));
      await sleep(400);
      const seq = [];
      for (const f of [1, 0.8, 0.6, 0.35]) {
        const r = await at(f);
        if (isNaN(r.bottom)) { out.push(`clip-path "${r.cp}" is not an inset at ${f * 100}%`); return out; }
        seq.push(r.bottom);
      }
      if (seq[0] < 99.5) out.push(`bottom inset ${seq[0].toFixed(1)}% at 100%, want 100%`);
      if (seq[3] > 0.5) out.push(`bottom inset ${seq[3].toFixed(1)}% at 35%, want 0%`);
      for (let i = 1; i < seq.length; i++) if (!(seq[i] < seq[i - 1])) out.push(`bottom inset does not decrease: ${seq.map(v => v.toFixed(1)).join(', ')}`);
      const r90 = await at(0.9);
      if (r90.vis < 0.05 * r90.vh) out.push(`brass visible height ${r90.vis.toFixed(0)}px at 90%, want ${(0.05 * r90.vh).toFixed(0)}px+`);
      return out;
    },
  },
  // the film grain is a desktop effect: off on touch screens
  grain: {
    viewports: ['1440x900', '390x844'],
    run: async ({ page, viewport }) => {
      const d = await page.evaluate(() => getComputedStyle(document.querySelector('.grain')).display);
      const want = viewport.mobile ? 'none' : 'block';
      return d === want ? [] : [`.grain is display:${d}, want ${want}`];
    },
  },
  reduced: {
    viewports: ['1440x900', '390x844'],
    reducedMotion: true,
    run: async ctx => {
      await scrollThrough(ctx.page);
      const faded = await ctx.page.evaluate(() => Array.from(document.querySelectorAll(
        '[data-reveal],[data-lines],[data-words],.step,.work-card,.review'))
        .filter(el => parseFloat(getComputedStyle(el).opacity) < 0.99)
        .map(el => `faded under reduced motion: ${el.tagName.toLowerCase()}.${el.className}`));
      const out = faded.concat(await imageFailures(ctx.page));
      // nothing slides: after hovering a service and scrolling down then up, the header, a service and a faq item sit at identity
      await ctx.page.evaluate(() => scrollTo(0, 0));
      await sleep(300);
      await ctx.page.locator('#services').scrollIntoViewIfNeeded();
      await ctx.page.locator('.service').first().hover().catch(() => {});
      await ctx.page.evaluate(() => scrollBy(0, 600));
      await sleep(500);
      await ctx.page.evaluate(() => scrollBy(0, -300));
      await sleep(1200);
      const moved = await ctx.page.evaluate(() => ['.header', '.service', '.faq__item'].map(sel => {
        const t = getComputedStyle(document.querySelector(sel)).transform;
        return /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/.test(t) ? '' : `${sel} has transform ${t} under reduced motion`;
      }).filter(Boolean));
      // the three motions the CSS owns, each on the element that carries it
      const page = ctx.page;
      await page.locator('#services').scrollIntoViewIfNeeded();
      const link = page.locator('.service__link').first();
      await link.scrollIntoViewIfNeeded();
      await link.hover().catch(() => {});
      await sleep(1500); // outlast the .8s hover transitions
      const ident = t => /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/.test(t);
      const hover = await page.evaluate(() => {
        const row = document.querySelector('.service__link');
        return ['.service__name', '.service__arrow'].map(sel => [sel, getComputedStyle(row.querySelector(sel)).transform]);
      });
      hover.forEach(([sel, t]) => { if (!ident(t)) out.push(`${sel} has transform ${t} while its row is hovered under reduced motion`); });
      await page.mouse.move(2, 2);
      await page.evaluate(() => {
        const d = document.querySelector('.faq__item');
        d.open = true;
        d.scrollIntoView({ block: 'center' });
      });
      await sleep(200);
      const faq = await page.evaluate(() => getComputedStyle(document.querySelector('.faq__item[open] .faq__a')).animationName);
      if (faq !== 'none') out.push(`an open .faq__a runs animation "${faq}" under reduced motion`);
      const hdr = await page.evaluate(async () => {
        const h = document.querySelector('.header');
        h.classList.add('is-hidden');
        await new Promise(r => setTimeout(r, 1300));
        const t = getComputedStyle(h).transform;
        h.classList.remove('is-hidden');
        return t;
      });
      if (!ident(hdr)) out.push(`.header has transform ${hdr} once hidden under reduced motion`);
      return out.concat(moved);
    },
  },
  // Without JS: every image a reader can see loads (a data-dup placeholder the copy script never filled must not show as a
  // 1px frame), the photos that matter are displayed, and the page still ends with a way back to the top.
  nojs: {
    viewports: ['1440x900', '390x844'],
    noJs: true,
    run: async ctx => {
      const { page, target } = ctx;
      const out = [];
      const vh = await page.evaluate(() => innerHeight);
      const bad = new Set();
      for (let y = 0; ; y += vh) {
        await page.evaluate(v => scrollTo(0, v), y);
        await sleep(250);
        const r = await page.evaluate(() => {
          const list = [];
          document.querySelectorAll('img:not(.bp)').forEach(img => {
            if (img.closest('[aria-hidden="true"]')) return;
            const b = img.getBoundingClientRect(), cs = getComputedStyle(img);
            if (cs.display === 'none' || cs.visibility === 'hidden' || !b.width || !b.height) return;
            if (b.bottom <= 0 || b.top >= innerHeight) return;
            let a = 1;
            for (let n = img; n && n.nodeType === 1; n = n.parentElement) a *= parseFloat(getComputedStyle(n).opacity);
            if (a <= 0) return;
            if (img.naturalWidth <= 1) list.push((img.getAttribute('alt') || img.className || img.src).slice(0, 50));
          });
          return list;
        });
        r.forEach(m => bad.add(m));
        if (await page.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 2)) break;
      }
      if (bad.size) out.push(`${bad.size} visible images are 1px wide without JS: ${[...bad].slice(0, 4).join('; ')}`);
      const photos = await page.evaluate(() => Array.from(document.querySelectorAll('.hero__img, .work-card img:not(.bp)')).map(img => ({
        what: img.className || img.getAttribute('alt').slice(0, 40), shown: getComputedStyle(img).display !== 'none', w: img.naturalWidth })));
      if (photos.length < 6) out.push(`only ${photos.length} hero and work-card photos found`);
      photos.forEach(p => { if (!p.shown || p.w <= 1) out.push(`photo "${p.what}" is ${p.shown ? 'a 1px placeholder' : 'not displayed'} without JS`); });
      if (target === 'dist') {
        const lost = await page.evaluate(() => {
          const names = new Set(Array.from(document.querySelectorAll('img[data-dup]')).map(i => i.getAttribute('data-dup')));
          // blueprint twins (.bp.webp) are JS-only and display:none without JS, like the .bp images the other assertions skip
          return [...names].filter(n => !n.endsWith('.bp.webp')).filter(n => { const c = document.querySelector(`img[data-img="${n}"]`); return !c || getComputedStyle(c).display === 'none'; });
        });
        if (lost.length) out.push(`no displayed carrier for: ${lost.join(', ')}`);
      }
      // (blueprint twins .bp are JS-only and sit beside a real photo in a kept frame, so they are not the subject.) An unfilled data-dup placeholder leaves no empty frame or caption behind: its figure, frame or shot renders no box
      const empties = await page.evaluate(() => Array.from(document.querySelectorAll('img[data-dup]:not(.bp)')).filter(i => i.naturalWidth <= 1).map(i => {
        const box = i.closest('figure, .frame, .assembly__shot');
        if (!box) return null;
        const b = box.getBoundingClientRect();
        return getComputedStyle(box).display !== 'none' && (b.width > 0 || b.height > 0) ? (box.className || box.tagName.toLowerCase()) : null;
      }).filter(Boolean));
      if (empties.length) out.push(`${empties.length} empty frames render without JS (unfilled data-dup): ${[...new Set(empties)].join(', ')}`);
      if (!(await page.locator('.footer a[href="#top"]').count())) out.push('no "back to top" link in the footer');
      out.push(...await headerBackdropFailures(page));
      return out;
    },
  },
  // C6: proof and trust. The installer block (no photo while PHOTOS.headshot is null), the guarantee in the hero foot and
  // the contact section, the credentials line, the landlords block, longer review excerpts with a job-detail line each,
  // and "as of December 2026" beside Top Pro, 46 and 29.
  trust: {
    viewports: ['1440x900', '390x844'],
    run: async ({ page }) => {
      const out = [];
      const r = await page.evaluate(() => {
        const norm = t => (t || '').replace(/’/g, "'").replace(/\s+/g, ' ').trim();
        const txt = el => norm(el && el.textContent);
        const inst = document.querySelector('#about .installer');
        const asOf = 'as of December 2026';
        const holders = Array.from(document.querySelectorAll('.hero__foot, .stat, .reviews__meta'));
        const rows = [['Top Pro', /Top Pro/], ['46', /\b46\b/], ['29', /\b29\b/]].map(([name, re]) => ({
          name,
          n: holders.filter(e => re.test(txt(e))).length,
          bad: holders.filter(e => re.test(txt(e)) && !txt(e).includes(asOf)).map(e => e.className),
        }));
        const who = n => Array.from(document.querySelectorAll('figure')).find(f => txt(f.querySelector('figcaption')).startsWith(n));
        const services = document.querySelector('#services'), land = document.querySelector('#landlords');
        return {
          inst: !!inst, instText: txt(inst), instImg: inst ? inst.querySelectorAll('img').length : -1,
          heroFoot: txt(document.querySelector('.hero__foot')), contact: txt(document.querySelector('#contact')),
          cred: txt(document.querySelector('.credentials')),
          land: !!land, landAfter: !!(services && land && (services.compareDocumentPosition(land) & Node.DOCUMENT_POSITION_FOLLOWING)),
          landText: txt(land),
          judy: txt(who('Judy C.')), cynthia: txt(who('Cynthia S.')),
          noJob: Array.from(document.querySelectorAll('.review')).filter(f => !txt(f.querySelector('.review__job'))).map(f => txt(f.querySelector('figcaption'))),
          nReviews: document.querySelectorAll('.review').length,
          judyJob: txt((who('Judy C.') || document.body).querySelector('.review__job')),
          rows,
        };
      });
      const g = await page.evaluate(() => window.EZ.GUARANTEE.replace(/’/g, "'"));
      if (!r.inst) out.push('no #about .installer block');
      else {
        if (!r.instText.includes('Elab')) out.push('.installer does not name Elab');
        if (r.instImg) out.push(`.installer holds ${r.instImg} img while PHOTOS.headshot is null`);
      }
      if (!r.heroFoot.includes(g)) out.push('the guarantee is not in .hero__foot');
      if (!r.contact.includes(g)) out.push('the guarantee is not in #contact');
      for (const c of ['Background-checked', 'Insured', 'Licensed for plumbing and electrical disconnects']) {
        if (!r.cred.includes(c)) out.push(`credentials line lacks "${c}" (has "${r.cred}")`);
      }
      if (!r.land) out.push('no #landlords block');
      else {
        if (!r.landAfter) out.push('#landlords does not come after #services');
        if (!/invoice/i.test(r.landText)) out.push('#landlords does not mention an invoice');
      }
      if (!r.judy.includes('[He] finished in less than an hour.')) out.push('Judy\'s review lacks the longer excerpt');
      if (!r.cynthia.includes("I'm a senior citizen")) out.push('Cynthia\'s review lacks the longer excerpt');
      if (r.nReviews < 6) out.push(`only ${r.nReviews} .review figures`);
      if (r.noJob.length) out.push(`reviews without a job-detail line: ${r.noJob.join('; ')}`);
      if (!r.judyJob) out.push('Judy\'s review has no job-detail line');
      for (const row of r.rows) {
        if (!row.n) out.push(`no element names ${row.name}`);
        if (row.bad.length) out.push(`${row.name} sits in .${row.bad.join(', .')} without "as of December 2026"`);
      }
      return out;
    },
  },
  // C7: "Their words, their room". Confirmed pairs of a work card and a review; the review is a blockquote in the card's caption.
  pairs: {
    viewports: ['1440x900', '390x844'],
    run: async ctx => {
      const { page, viewport } = ctx;
      const out = [];
      const PAIRS = [{ card: 'Fire-table sectional', reviewer: 'Lori R.', phrase: '5 piece outdoor furniture set' }];
      for (const pair of PAIRS) {
        const idx = await page.evaluate(name => Array.from(document.querySelectorAll('.work-card'))
          .findIndex(c => c.querySelector('.work-card__title').textContent.trim() === name), pair.card);
        if (idx < 0) { out.push(`no work card "${pair.card}"`); continue; }
        const q = await page.evaluate(([i, who]) => {
          const b = document.querySelectorAll('.work-card')[i].querySelector('figcaption blockquote');
          return b ? { text: b.textContent.replace(/\s+/g, ' '), cites: b.textContent.includes(who) } : null;
        }, [idx, pair.reviewer]);
        if (!q) { out.push(`"${pair.card}" has no blockquote in its figcaption`); continue; }
        if (!q.cites) out.push(`"${pair.card}" blockquote does not cite ${pair.reviewer}`);
        if (!q.text.includes(pair.phrase)) out.push(`"${pair.card}" blockquote lacks "${pair.phrase}"`);
        const opacity = () => page.evaluate(i => {
          const b = document.querySelectorAll('.work-card')[i].querySelector('figcaption blockquote');
          const r = b.getBoundingClientRect();
          let a = 1;
          for (let n = b; n && n.nodeType === 1; n = n.parentElement) a *= parseFloat(getComputedStyle(n).opacity);
          return { a, left: r.left, right: r.right, top: r.top, bottom: r.bottom, vis: getComputedStyle(b).visibility, w: innerWidth, h: innerHeight };
        }, idx);
        if (!viewport.mobile) {
          await scrollThrough(page);
          // the card's wipe runs from its left edge at 85% to 45% of the screen; the quote follows it
          const at = left => page.evaluate(([i, l]) => {
            const card = document.querySelectorAll('.work-card')[i], track = card.parentElement;
            const st = ScrollTrigger.getAll().find(t => t.pin && t.trigger === document.querySelector('.work'));
            const d = Math.max(1, track.scrollWidth - innerWidth);
            const need = card.offsetLeft - l * innerWidth; // track x at which the card's left edge sits at l of the width
            window.scrollTo(0, st.start + (st.end - st.start) * Math.min(1, Math.max(0, need / d)));
          }, [idx, left]);
          await at(0.95); await sleep(1200);
          const before = await opacity();
          if (before.a > 0.05) out.push(`${pair.reviewer}'s quote is already visible (${before.a.toFixed(2)}) before the card's wipe`);
          await at(0.3); await sleep(1500);
          const after = await opacity();
          if (after.a < 0.99) out.push(`${pair.reviewer}'s quote is only ${after.a.toFixed(2)} opaque after the wipe`);
          if (after.left < 0 || after.right > after.w || after.top < 0 || after.bottom > after.h) out.push(`${pair.reviewer}'s quote is outside the viewport after the wipe (${JSON.stringify(after)})`);
        } else {
          await page.evaluate(i => {
            const card = document.querySelectorAll('.work-card')[i];
            card.closest('.work').scrollIntoView({ block: 'center' });
            card.parentElement.scrollLeft = card.offsetLeft + card.offsetWidth / 2 - innerWidth / 2;
          }, idx);
          await sleep(1200);
          const m = await page.evaluate(i => ({ imgBottom: document.querySelectorAll('.work-card')[i].querySelector('.work-card__frame img:not(.bp)').getBoundingClientRect().bottom }), idx);
          const o = await opacity();
          if (o.top < m.imgBottom - 0.5) out.push(`${pair.reviewer}'s quote top ${Math.round(o.top)} is above the card image bottom ${Math.round(m.imgBottom)}`);
          if (o.a < 0.99 || o.vis === 'hidden') out.push(`${pair.reviewer}'s quote is not visible on a phone (opacity ${o.a})`);
        }
      }
      return out;
    },
  },
  // Screen readers: a heading's accessible name is its own visible text, no paragraph is labelled, the drawing's name is short.
  // C5: every FAQ question is a <summary> that opens on click to a non-empty answer, and no question promises
  // something the owner has not confirmed (V15: cancellation, being home, lead time, hauling away).
  faq: {
    viewports: ['1440x900', '390x844'],
    run: async ({ page }) => {
      const out = [];
      const wanted = [
        ['pricing', /how do you price/i], ['how it works', /how does it work/i], ['guarantee', /guarantee/i],
        ['hours', /hours/i], ['area', /where do you work/i], ['payment', /how can i pay/i],
        ['flat-pack cabinets', /flat-pack cabinets/i], ['damaged parts', /part arrived damaged/i],
        ['insured and disconnects', /insured.*disconnects/i],
      ];
      const qs = await page.evaluate(() => Array.from(document.querySelectorAll('#faq summary'))
        .map(s => s.querySelector('.faq__q').textContent.replace(/\s+/g, ' ').trim()));
      for (const [name, re] of wanted) if (!qs.some(q => re.test(q))) out.push(`no FAQ summary for ${name}`);
      const banned = /cancel|be home|at home|lead time|how far ahead|how soon|haul|take (?:away|out) (?:the )?old|lockbox/i;
      for (const q of qs) if (banned.test(q)) out.push(`FAQ question "${q}" asks about something the owner has not answered`);
      const n = qs.length;
      for (let i = 0; i < n; i++) {
        const sum = page.locator('#faq summary').nth(i);
        await sum.scrollIntoViewIfNeeded();
        const open = await sum.evaluate(el => el.parentElement.open);
        if (!open) await sum.click();
        const r = await sum.evaluate(el => ({
          open: el.parentElement.open,
          answer: (el.parentElement.querySelector('.faq__a') || { textContent: '' }).textContent.trim(),
        }));
        if (!r.open) out.push(`"${qs[i]}" did not open on click`);
        if (!r.answer) out.push(`"${qs[i]}" opened to an empty answer`);
      }
      return out;
    },
  },
  a11ynames: {
    viewports: ['1440x900', '390x844'],
    run: async ctx => {
      const { page } = ctx;
      const out = [];
      const hs = await page.evaluate(() => {
        let n = 0;
        return Array.from(document.querySelectorAll('h1, h2, h3')).filter(h => {
          const b = h.getBoundingClientRect(), cs = getComputedStyle(h);
          return cs.display !== 'none' && cs.visibility !== 'hidden' && (b.width > 0 || h.querySelector('.visually-hidden'));
        }).map(h => {
          // the heading's visible text as rendered (innerText, so lines split by <br> or SplitText read as separate words).
          // A heading with its own aria-label hides its pieces on purpose; otherwise aria-hidden pieces (counters) are left out.
          const hidden = h.hasAttribute('aria-label') ? [] : Array.from(h.querySelectorAll('[aria-hidden="true"]'));
          hidden.forEach(e => { e.dataset.d = e.style.display; e.style.display = 'none'; });
          const text = h.innerText.replace(/\s+/g, ' ').trim();
          hidden.forEach(e => { e.style.display = e.dataset.d; delete e.dataset.d; });
          h.setAttribute('data-a11y', String(n));
          return { id: String(n++), text };
        });
      });
      for (const h of hs) {
        const snap = await page.locator(`[data-a11y="${h.id}"]`).ariaSnapshot();
        const m = /^- '?heading "(.*)"/.exec(snap.trim()); // YAML single-quotes the line when the name holds a colon
        const name = m ? m[1].replace(/\\"/g, '"') : null;
        if (name === null || name.toLowerCase() !== h.text.toLowerCase()) out.push(`heading named "${name}", its text reads "${h.text}"`);
      }
      const labelled = await page.locator('p[aria-label]').count();
      if (labelled) out.push(`${labelled} <p> has aria-label`);
      const long = await page.evaluate(() => {
        const svg = document.querySelector('.assembly__svg');
        const ids = (svg.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
        return ids.map(i => document.getElementById(i).textContent.trim()).join(' ').length;
      });
      if (long >= 120) out.push(`the drawing's aria-labelledby text is ${long} characters, expected under 120`);
      return out;
    },
  },
  // The hero blueprint must be a distinct phase: sampled every frame from page start, the drawing is fully
  // visible, the photo still clipped away and the loader gone for a continuous stretch (>= 800 ms).
  blueprinthero: {
    viewports: ['1440x900', '390x844'],
    initScript: () => {
      window.__hold = { ms: 0, best: 0, last: 0, seen: false };
      const tick = t => {
        const h = window.__hold, bp = document.querySelector('.hero__bp'), ph = document.querySelector('.hero__img');
        if (bp && ph) {
          const clip = getComputedStyle(ph).clipPath, m = /inset\(([\d.]+)%? ([\d.]+)%? ([\d.]+)%?/.exec(clip);
          const hidden = !!m && parseFloat(m[3]) >= 99;
          const on = parseFloat(getComputedStyle(bp).opacity) >= 0.9 && hidden && !document.querySelector('.loader');
          if (on) { h.ms += h.last ? t - h.last : 0; h.best = Math.max(h.best, h.ms); } else if (h.ms) h.ms = 0;
          h.last = t;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    run: async ctx => {
      await ctx.page.waitForFunction(() => window.__hold.best >= 800, null, { timeout: 5000 }).catch(() => {});
      const best = await ctx.page.evaluate(() => window.__hold.best);
      return best >= 800 ? [] : [`hero blueprint is clearly visible alone for only ${Math.round(best)} ms, expected >= 800`];
    },
  },
  blueprint: {
    viewports: ['1440x900', '390x844'],
    run: async ctx => {
      const { page, viewport } = ctx;
      const out = [];
      const n = await page.evaluate(() => document.querySelectorAll('.has-bp').length);
      if (n !== 8) out.push(`${n} .has-bp wrappers, expected 8`);
      // before any scrolling the below-the-fold blueprints must still be showing and their photos clipped away
      const pre = await page.evaluate(mobile => Array.from(document.querySelectorAll('.has-bp')).slice(1)
        .filter(w => !mobile || !w.closest('.work-card'))
        .map(w => {
          const bp = w.querySelector(':scope > .bp'), ph = w.querySelector(':scope > img:not(.bp)');
          return { l: w.closest('figure').className.split(' ')[0], op: parseFloat(getComputedStyle(bp).opacity), clip: getComputedStyle(ph).clipPath };
        }), viewport.mobile);
      pre.forEach(r => {
        if (r.op < 0.95) out.push(`${r.l}: .bp opacity ${r.op} before its reveal, expected ~1`);
        if (r.clip === 'none' || /^inset\(0(%|px)?( 0(%|px)?){0,3}\)$/.test(r.clip)) out.push(`${r.l}: photo already unclipped (${r.clip}) before its reveal`);
      });
      if (!viewport.mobile) {
        // G4: a desktop work card with a blueprint reveals by the blueprint wipe alone, without a frame clip on top
        const clipped = await page.evaluate(() => Array.from(document.querySelectorAll('.work-card__frame.has-bp'))
          .map(f => getComputedStyle(f).clipPath).filter(c => c !== 'none'));
        if (clipped.length) out.push(`${clipped.length} work-card frames with a blueprint also carry a frame clip (${clipped[0]})`);
      }
      await scrollThrough(page);
      const bad = await page.evaluate(() => Array.from(document.querySelectorAll('.bp'))
        .filter(i => !(i.complete && i.naturalWidth > 1)).map(i => `bp not loaded: ${i.getAttribute('src')}`));
      out.push(...bad);
      for (let k = 0; k < n; k++) {
        const info = await page.evaluate(i => {
          const w = document.querySelectorAll('.has-bp')[i];
          const card = w.closest('.work-card');
          if (!card) {
            window.scrollTo(0, 0);
            const y = w.getBoundingClientRect().top + scrollY + w.getBoundingClientRect().height / 2 - innerHeight / 2;
            window.scrollTo(0, Math.max(0, y));
            return { work: false };
          }
          const track = card.parentElement;
          const dist = Math.max(1, track.scrollWidth - innerWidth);
          return { work: true, p: Math.min(1, Math.max(0, (card.offsetLeft + card.offsetWidth / 2 - innerWidth / 2) / dist)), name: card.querySelector('.work-card__title').textContent };
        }, k);
        if (info.work) {
          if (viewport.mobile) {
            await page.evaluate(i => {
              const w = document.querySelectorAll('.has-bp')[i], card = w.closest('.work-card');
              card.closest('.work').scrollIntoView({ block: 'center' });
              card.parentElement.scrollLeft = card.offsetLeft + card.offsetWidth / 2 - innerWidth / 2;
            }, k);
            await sleep(900);
          } else {
            await scrollPin(page, '.work', info.p);
          }
        } else {
          await sleep(900);
        }
        // the hero blueprint hands over on a timeline, so give every wrapper a few seconds to settle
        const settled = await page.waitForFunction(i => {
          const w = document.querySelectorAll('.has-bp')[i], bp = w.querySelector(':scope > .bp');
          const photo = w.querySelector(':scope > img:not(.bp)'), c = getComputedStyle(photo).clipPath;
          return parseFloat(getComputedStyle(bp).opacity) <= 0.05 && (c === 'none' || /^inset\(0(%|px)?( 0(%|px)?){0,3}\)$/.test(c));
        }, k, { timeout: 4000 }).then(() => true, () => false);
        const st = await page.evaluate(i => {
          const w = document.querySelectorAll('.has-bp')[i];
          const bp = w.querySelector(':scope > .bp'), photo = w.querySelector(':scope > img:not(.bp)');
          return {
            label: `${w.className.split(' ')[0]}#${i}`,
            op: parseFloat(getComputedStyle(bp).opacity), clip: getComputedStyle(photo).clipPath,
            pe: getComputedStyle(bp).pointerEvents, hasPhoto: !!photo,
          };
        }, k);
        if (!st.hasPhoto) out.push(`${st.label}: no photo img`);
        if (!settled || st.op > 0.05) out.push(`${st.label}: .bp opacity ${st.op} after reveal`);
        if (!(st.clip === 'none' || /^inset\(0(%|px)?( 0(%|px)?){0,3}\)$/.test(st.clip))) out.push(`${st.label}: photo clip-path ${st.clip}`);
        if (st.pe !== 'none') out.push(`${st.label}: .bp pointer-events ${st.pe}`);
      }
      return out;
    },
  },
  blueprintrm: {
    viewports: ['1440x900', '390x844'],
    reducedMotion: true,
    run: async ctx => {
      const { page } = ctx;
      await scrollThrough(page);
      const out = await page.evaluate(() => {
        const o = [];
        const ws = Array.from(document.querySelectorAll('.has-bp'));
        if (ws.length !== 8) o.push(`${ws.length} .has-bp wrappers, expected 8`);
        ws.forEach((w, i) => {
          const bp = w.querySelector(':scope > .bp'), photo = w.querySelector(':scope > img:not(.bp)');
          if (!bp || getComputedStyle(bp).display !== 'none') o.push(`wrapper ${i}: .bp not display:none under reduced motion`);
          if (!photo || getComputedStyle(photo).clipPath !== 'none') o.push(`wrapper ${i}: photo clipped under reduced motion`);
          if (photo && getComputedStyle(photo).opacity !== '1') o.push(`wrapper ${i}: photo not fully opaque`);
        });
        return o;
      });
      return out.concat(await imageFailures(page));
    },
  },
  process: {
    viewports: ALL,
    run: async ctx => {
      const { page, viewport } = ctx;
      const out = [];
      if (!(await hasPin(page, '.process'))) {
        // R2: no pin (short landscape phone / reduced motion) -> static list layout. At 500px tall or more with
        // motion allowed the pin is expected, so its absence is a failure rather than a pass on the list layout.
        const motion = await page.evaluate(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
        if (viewport.height >= 500 && motion) return ['no pinned ScrollTrigger for .process'];
        await page.evaluate(() => document.querySelector('.process').scrollIntoView());
        await sleep(600);
        const o = await overlaps(page, ['.process__head', '.step__title', '.step__body', '.step__fig', '.step__num']);
        return o.map(m => `list layout: ${m}`);
      }
      // D9: one counter (the big digit), one vocabulary (Send / Price / Build / Walkthrough) for titles and ticks
      const vocab = await page.evaluate(() => ({ no: document.querySelectorAll('.process__no').length,
        titles: [...document.querySelectorAll('.step__title')].map(e => e.textContent.trim()).join('/'), ticks: [...document.querySelectorAll('.process__tick')].map(e => e.textContent.trim()).join('/') }));
      if (vocab.no) out.push('.process__no is still in the page');
      if (vocab.titles !== 'Send/Price/Build/Walkthrough') out.push(`step titles read ${vocab.titles}`);
      if (vocab.ticks !== 'Send/Price/Build/Walkthrough') out.push(`ticks read ${vocab.ticks}`);
      for (let k = 0; k < processSteps; k++) {
        await scrollPin(page, '.process', (k + 0.5) / processSteps);
        // D9: the shots carry no captions; exactly one shot is the one on top of the frame, and it is this step's
        const caps = await page.evaluate(() => document.querySelectorAll('.process__frame figcaption').length);
        if (caps) out.push(`${caps} process captions in the page, expected none`);
        const shotsAll = await page.evaluate(() => document.querySelectorAll('.process__shot').length);
        const onTop = [];
        for (let c = 1; c <= shotsAll; c++) if (await visibleAt(page, `.process__shot:nth-child(${c})`)) onTop.push(c);
        if (onTop.length !== 1) out.push(`step ${k + 1}: ${onTop.length} shots on top, expected 1`);
        else if (onTop[0] !== k + 1) out.push(`step ${k + 1}: shot ${onTop[0]} is on top, expected shot ${k + 1}`);
        const shots = await page.evaluate(() => Array.from(document.querySelectorAll('.process__shot')).map((sh, i) => {
          const bg = getComputedStyle(sh).backgroundColor.match(/[\d.]+/g).map(Number);
          const a = bg.length > 3 ? bg[3] : 1;
          const s = sh.getBoundingClientRect(), im = sh.querySelector('img').getBoundingClientRect();
          const gap = Math.max(im.top - s.top, s.bottom - im.bottom, im.left - s.left, s.right - im.right);
          return { i: i + 1, a, gap };
        }));
        for (const sh of shots) {
          if (sh.a < 1) out.push(`step ${k + 1}: shot ${sh.i} background is not opaque (alpha ${sh.a})`);
          if (sh.gap > 1) out.push(`step ${k + 1}: shot ${sh.i} image leaves a ${sh.gap.toFixed(0)}px gap inside its frame`);
        }
        (await overlaps(page, PROCESS_SELS)).forEach(m => out.push(`step ${k + 1}: ${m}`));
      }
      return out;
    },
  },
  processsweep: { viewports: ['1440x900', '1200x609', '390x844', '375x667'], run: async ({ page }) => {
    await scrollPin(page, '.process', 0.01);
    return page.evaluate(() => {
      const tl = ScrollTrigger.getAll().find(t => t.pin && t.trigger.classList.contains('process')).animation, out = new Set();
      const bar = document.querySelector('.process__progress').getBoundingClientRect().top;
      const keep = ['.process__count', '.process__head'].map(s => document.querySelector(s)).filter(Boolean);
      for (let i = 0; i <= 400; i++) {
        tl.progress(i / 400);
        document.querySelectorAll('.step').forEach(step => {
          if (parseFloat(getComputedStyle(step).opacity) <= 0.05) return;
          step.querySelectorAll('.step__title, .step__body').forEach(el => {
            const r = el.getBoundingClientRect();
            if (r.bottom > bar + 2) out.add(`${el.className} reaches ${Math.round(r.bottom - bar)}px past the progress row`);
            keep.forEach(k => { const q = k.getBoundingClientRect();
              if (r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top) out.add(`${el.className} overlaps ${k.className}`); });
          });
        });
      }
      return [...out].slice(0, 10);
    });
  } },
  assembly: {
    viewports: ALL,
    run: async ctx => {
      const { page, viewport } = ctx;
      const out = [];
      if (await page.locator('.assembly__no').count()) out.push('.assembly__no is still in the page (the big count is the one counter)');
      const d = await page.evaluate(() => {
        const svg = document.querySelector('#assembly .assembly__svg');
        if (!svg) return null;
        const t = svg.querySelector(':scope > title#asm-t'), desc = svg.querySelector(':scope > desc#asm-d');
        const shapes = Array.from(svg.querySelectorAll('path, line, circle, rect, ellipse, polyline, polygon'));
        return {
          role: svg.getAttribute('role'), title: t ? t.textContent.trim() : '', desc: desc ? desc.textContent.trim() : '',
          labelled: svg.getAttribute('aria-labelledby'), describedby: svg.getAttribute('aria-describedby'),
          shapes: shapes.length,
          noLen: shapes.filter(s => s.getAttribute('pathLength') !== '1').length,
          filled: shapes.filter(s => getComputedStyle(s).fill !== 'none').length,
          parts: Array.from(svg.querySelectorAll('.part')).map(p => p.dataset.part),
          callouts: Array.from(svg.querySelectorAll('.callout[data-for]')).map(c => c.dataset.for),
          letters: Array.from(svg.querySelectorAll('.callout text')).map(t => t.textContent.trim()).sort().join(''),
          dims: Array.from(svg.querySelectorAll('.dim text')).map(t => t.textContent.trim()),
          steps: document.querySelectorAll('.assembly__step').length,
        };
      });
      if (!d) return ['no #assembly .assembly__svg'];
      if (d.role !== 'img') out.push(`svg role is ${d.role}`);
      if (!d.title || !d.desc || d.labelled !== 'asm-t' || d.describedby !== 'asm-d') out.push('svg needs <title id=asm-t>, <desc id=asm-d>, aria-labelledby="asm-t" and aria-describedby="asm-d"');
      if (!d.shapes || d.noLen) out.push(`${d.noLen} of ${d.shapes} stroked shapes lack pathLength="1"`);
      if (d.filled) out.push(`${d.filled} shapes have a fill`);
      const missing = ASSEMBLY_PARTS.filter(p => !d.parts.includes(p));
      if (missing.length) out.push(`missing parts: ${missing.join(', ')}`);
      if (d.letters !== 'ABCDEFGHIJKL') out.push(`callout letters ${d.letters}, expected A-L`);
      const orphan = d.callouts.filter(f => !d.parts.includes(f));
      if (orphan.length || d.callouts.length !== 12) out.push(`callouts: ${d.callouts.length}, orphans ${orphan.join(',')}`);
      for (const v of ['60"', '32"', '18"']) if (!d.dims.includes(v)) out.push(`no ${v} dimension (have ${d.dims.join(' ')})`);
      if (d.steps !== 4) out.push(`${d.steps} step captions`);

      // R2: no pin below 500px tall -> the static assembled layout. Above that a missing pin is a failure.
      if (viewport.height < 500) {
        if (await hasPin(page, '.assembly')) out.push('pinned although innerHeight < 500');
        await page.evaluate(() => document.querySelector('#assembly').scrollIntoView());
        await sleep(600);
        (await overlaps(page, ASSEMBLY_SELS)).forEach(m => out.push(`static layout: ${m}`));
        out.push(...await assemblyStatic(page, 'static layout'));
        out.push(...await assemblyLabels(page, 'static layout'));
        return out;
      }
      if (!(await hasPin(page, '.assembly'))) { out.push('no pinned ScrollTrigger for .assembly'); return out; }

      await scrollPin(page, '.assembly', 0.02);
      const exploded = (await partOffsets(page)).filter(o => o.d >= 40);
      if (exploded.length < 6) out.push(`p=0.02: only ${exploded.length} parts offset by >= 40 units`);
      // G1: legible tags in the Claude app viewer frame, at least 11px as on a 1440x900 screen
      out.push(...await assemblyLabels(page, 'p=0.02', viewport.width >= 900 ? 11 : 0));
      // B4: the reduced-motion static layout reads as well (a fresh context at this viewport)
      if (viewport.width >= 900) {
        const c = await page.context().browser().newContext({ viewport: { width: viewport.width, height: viewport.height }, reducedMotion: 'reduce' });
        try {
          const pg = await c.newPage();
          await pg.goto(page.url(), { waitUntil: 'load' });
          await pg.waitForFunction(() => !document.querySelector('.loader') || getComputedStyle(document.querySelector('.loader')).display === 'none', null, { timeout: 15000 }).catch(() => {});
          await pg.evaluate(() => document.querySelector('#assembly').scrollIntoView());
          await sleep(800);
          out.push(...await assemblyLabels(pg, 'reduced-motion static layout', 11));
        } finally { await c.close(); }
      }
      for (const p of [0.15, 0.5, 0.85]) out.push(...await assemblyMid(page, p));
      await scrollPin(page, '.assembly', 0.999);
      const off = notHome(await partOffsets(page));
      if (off.length) out.push(`p=0.999: parts not home: ${off.join(', ')}`);
      if (!(await visibleAt(page, '.assembly__photo img'))) out.push('p=0.999: photo not visible');
      const end = await page.evaluate(() => ({
        count: document.querySelector('.assembly__count').textContent.replace(/\s+/g, ' ').trim(),
        svgOp: parseFloat(getComputedStyle(document.querySelector('.assembly__svg')).opacity),
      }));
      if (end.count !== '04 / 04') out.push(`p=0.999: counter reads "${end.count}"`);
      if (end.svgOp > 0.2) out.push(`p=0.999: drawing opacity ${end.svgOp}, expected ~0.12`);

      // reduced motion and no-JS: assembled on load (once, at the largest desktop size)
      if (viewport.name === '1440x900') {
        const browser = page.context().browser();
        for (const [tag, opts] of [['reduced motion', { reducedMotion: 'reduce' }], ['no JS', { javaScriptEnabled: false }]]) {
          const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opts });
          try {
            const pg = await c.newPage();
            await pg.goto(page.url(), { waitUntil: 'load' });
            await pg.waitForFunction(() => !document.querySelector('.loader') || getComputedStyle(document.querySelector('.loader')).display === 'none', null, { timeout: 15000 }).catch(() => {});
            await sleep(800);
            const off2 = notHome(await partOffsets(pg));
            if (off2.length) out.push(`${tag}: parts not at identity on load: ${off2.join(', ')}`);
            out.push(...await assemblyStatic(pg, tag));
          } finally { await c.close(); }
        }
        out.push(...await assemblyResize(browser, page.url()));
      }
      return out;
    },
  },
  // D7: the drawing becomes the photo. As the wipe starts (t=8.3) the assembled drawing sits on the photo's two left
  // cabinets (data-box): IoU >= 0.8, its parts, callouts and dimensions moved as one, and not moved before 7.2. Again
  // after a resize; with the 3D on (forced) its projected hull lands there through the camera, the SVG groups unmoved;
  // Your turn shows the drawing unmoved and hands the move back with the pin; a teardown leaves no transform behind.
  matchcut: {
    viewports: ['1440x900', '390x844', '1200x609'],
    run: async ctx => {
      const { page, viewport } = ctx;
      if (!(await hasPin(page, '.assembly'))) return ['no pinned ScrollTrigger for .assembly'];
      const out = [], AT = 8.3, BEFORE = 7.15;
      const judge = async (doc, tag, threeD = false) => {
        await asmSettle(doc, AT);
        const before = await matchCut(doc, BEFORE), r = await matchCut(doc, AT);
        if (r.err) return out.push(`${tag}: ${r.err}`);
        const px = b => b.map(v => Math.round(v)).join(',');
        if (!(r.iou >= 0.8)) out.push(`${tag}, t=${r.t.toFixed(2)}: the ${r.threeD ? '3D hull' : 'drawing'} (${px(r.draw)}) and the photo's data-box (${px(r.box)}) overlap at IoU ${r.iou.toFixed(3)}, expected >= 0.8`);
        if (r.threeD !== threeD) out.push(`${tag}: 3D ${r.threeD ? 'on' : 'off'}, expected ${threeD ? 'on' : 'off'}`);
        if (threeD ? r.moved : !r.moved || r.apart) out.push(`${tag}, t=${AT}: the drawing's groups are ${r.moved ? '' : 'not '}moved${r.apart ? ', and not together' : ''}, expected ${threeD ? 'unmoved (the camera lands the 3D)' : 'moved as one'}`);
        if (before.moved) out.push(`${tag}: the drawing has moved by t=${BEFORE}, before the match-cut starts`);
        return r;
      };
      await judge(page, viewport.name);

      // Your turn: the drawing shows unmoved while the game holds it; back in the pin the move is the timeline's again
      await scrollPin(page, '.assembly', 1);
      await page.evaluate(() => window.scrollBy(0, innerHeight / 2));
      await sleep(900);
      await turnGo(page);
      await sleep(2200);
      const play = await page.evaluate(() => {
        const svg = document.querySelector('.assembly__svg');
        return ['.assembly__model', '.assembly__dims'].filter(s => { const k = svg.getScreenCTM().inverse().multiply(svg.querySelector(s).getScreenCTM()); return Math.abs(k.a - 1) + Math.abs(k.d - 1) + Math.abs(k.e) + Math.abs(k.f) > 1e-3; });
      });
      if (play.length) out.push(`Your turn playing: ${play.join(' and ')} still moved, expected the drawing where it was`);
      await judge(page, `${viewport.name}, back in the pin after Your turn`);

      if (viewport.name !== '1440x900') return out.concat(ctx.consoleErrors.map(e => `console: ${e}`));
      // a resize recomputes the target; below 500 px tall the teardown leaves the drawing untransformed
      await page.setViewportSize({ width: 1024, height: 768 });
      await sleep(1500);
      await judge(page, 'resized to 1024x768');
      await page.setViewportSize({ width: 1000, height: 450 });
      await sleep(1500);
      const left = await page.evaluate(() => ['.assembly__model', '.assembly__dims'].map(s => document.querySelector(`.assembly__svg ${s}`))
        .filter(g => g.getAttribute('transform') || getComputedStyle(g).transform !== 'none').map(g => g.getAttribute('class')));
      if (left.length) out.push(`resized to 1000x450 (no pin): ${left.join(' and ')} keep a transform`);

      // the 3D, forced: its hull lands on the cabinets through the camera
      const pg = await page.context().newPage(), errs = [];
      pg.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
      pg.on('pageerror', e => errs.push(`pageerror: ${e.message}`));
      try {
        await pg.setViewportSize({ width: 1440, height: 900 });
        await pg.goto(ctx.url + '?3d=force', { waitUntil: 'load' });
        const s = await ez3dSettled(pg, 30000);
        if (s.state !== 'on') out.push(`forced 3D: __ez3d.state is ${s.state} (${s.reason}), expected on`);
        else {
          await sleep(1000);
          await judge(pg, '1440x900 forced 3D', true);
        }
        errs.forEach(e => out.push(`forced 3D console: ${e}`));
      } finally { await pg.close(); }
      return out.concat(ctx.consoleErrors.map(e => `console: ${e}`));
    },
  },
  // B4: tags clear of each other, of the dimensions and of the model lines, at p=0.18 and at every flight's start
  asmcollide: {
    viewports: ['1440x900', '1200x800', '1024x768', '1280x620', '1200x609', '390x844'],
    run: async ({ page, viewport }) => {
      const out = [];
      await scrollPin(page, '.assembly', 0.18);
      const phone = viewport.width < 900, crossedAll = new Set();
      const judge = async tag => {
        const r = await assemblyCollisions(page, tag);
        out.push(...r.fails);
        r.crossed.forEach(l => crossedAll.add(l[0]));
        if (!phone && r.crossed.length) out.push(`${tag}: model lines cross the letters ${r.crossed.join(', ')}`);
      };
      await judge('p=0.18');
      // the first part of each flight, in flight order
      const firsts = ['bottom', 'cams', 'side-l', 'side-r', 'back', 'top', 'plinth', 'shelf', 'hinges', 'door-l', 'pulls'];
      for (const p of firsts) {
        await page.evaluate(q => { const tl = __asmTl(), svg = document.querySelector('.assembly__svg'); tl.seek(tl.getTweensOf(svg.querySelector(`.part[data-part="${q}"]`))[0].startTime(), false); }, p);
        await sleep(150);
        await judge(`flight ${p}`);
      }
      if (phone && crossedAll.size > 1) out.push(`phone: model lines cross ${crossedAll.size} letters (${[...crossedAll].sort().join('')}), at most one (E) is allowed`);
      return out;
    },
  },
  // B5: the 3D sideboard, forced (headless renders through SwiftShader, which the real gate rejects)
  assembly3d: {
    viewports: ['1440x900', '1024x768'],
    initScript: `window.EZ_FORCE_3D = true; (${slowFences})();`, // slow frames, which a watchdog would act on
    run: async ctx => {
      const { page } = ctx;
      const s = await ez3dSettled(page, 30000);
      if (s.state !== 'on') return [`__ez3d.state is ${s.state} (${s.reason}), expected on`].concat(ctx.consoleErrors.map(e => `console: ${e}`));
      const out = [];
      await sleep(1000); // the swap cross-fades over 0.6 s
      const d = await page.evaluate(() => {
        const svg = document.querySelector('.assembly__svg');
        return {
          canvas: !!document.querySelector('.assembly__frame > canvas.assembly__gl[aria-hidden="true"]'),
          parts: Array.from(svg.querySelectorAll('.part')).map(p => getComputedStyle(p).opacity),
          title: (svg.querySelector(':scope > title#asm-t') || {}).textContent || '',
          desc: (svg.querySelector(':scope > desc#asm-d') || {}).textContent || '',
          labelled: svg.getAttribute('aria-labelledby') === 'asm-t' && svg.getAttribute('aria-describedby') === 'asm-d',
        };
      });
      if (!d.canvas) out.push('no canvas.assembly__gl[aria-hidden="true"] in .assembly__frame');
      const hidden = d.parts.filter(o => o === '0').length;
      if (!d.parts.length || hidden !== d.parts.length) out.push(`${hidden} of ${d.parts.length} SVG .part groups at opacity 0`);
      if (!d.title.trim() || !d.desc.trim() || !d.labelled) out.push('the SVG lost its #asm-t title, #asm-d description or their aria references');

      // parity: each callout anchor through project() lands on the SVG's own anchor (its data-x dot on the exploded part)
      await scrollPin(page, '.assembly', 0.02);
      const par = await page.evaluate(m => {
        const svg = document.querySelector('.assembly__svg'), root = svg.getScreenCTM().inverse();
        return Array.from(svg.querySelectorAll('.callout[data-for]')).map(c => {
          const p = c.dataset.for, [x, y, tx, ty] = c.dataset.x.split(' ').map(Number);
          const want = new DOMPoint(x - tx, y - ty).matrixTransform(root.multiply(svg.querySelector(`.part[data-part="${p}"]`).getScreenCTM()));
          const a = m.anchors[p], e = m.explode[p], got = window.__ez3d.gl.project([a[0] + e[0], a[1] + e[1], a[2] + e[2]]);
          const dot = c.querySelector('.callout__dot');
          const at = new DOMPoint(+dot.getAttribute('cx'), +dot.getAttribute('cy')).matrixTransform(root.multiply(dot.getScreenCTM()));
          return { p, want: [want.x, want.y], got, at: [at.x, at.y] };
        });
      }, assemblyModel());
      if (par.length !== 12) out.push(`${par.length} callouts, expected 12`);
      for (const { p, want, got, at } of par) {
        const err = Math.hypot(got[0] - want[0], got[1] - want[1]), drift = Math.hypot(at[0] - want[0], at[1] - want[1]);
        if (!(err <= 1)) out.push(`p=0.02: project(${p} anchor) is ${got.map(v => v.toFixed(1))}, the SVG anchor ${want.map(v => v.toFixed(1))} (${err.toFixed(2)} units)`);
        if (!(drift <= 1)) out.push(`p=0.02: the ${p} callout dot sits ${drift.toFixed(2)} units from its anchor`);
      }
      // the labels stay SVG text over the canvas: shown while the parts wait (callouts fade as their flight starts)
      await scrollPin(page, '.assembly', 0.15);
      const faded = await page.evaluate(() => Array.from(document.querySelectorAll('.assembly__svg .callout')).filter(c => {
        let o = 1;
        for (let n = c; n && n.nodeType === 1; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
        return o < 0.5;
      }).map(c => c.dataset.for));
      if (faded.length) out.push(`p=0.15: callouts not shown over the canvas: ${faded.join(', ')}`);
      // the build with 3D on, as the assembly check sees it: the section's blocks clear of each other and one caption;
      // and every render inside the budgets (stats() reports the last render)
      const budget = [];
      const stats = async tag => budget.push([tag, await page.evaluate(() => __ez3d.gl.stats())]);
      for (const p of [0.15, 0.5, 0.85]) {
        out.push(...await assemblyMid(page, p));
        await stats(`p=${p}`);
      }
      // the render itself lands on the drawing: drawn in and still exploded, line pixels within 2 px both ways. The live
      // camera lifts from t=1.0 (p=0.1), so this state is rendered once through the parity camera to compare.
      await scrollPin(page, '.assembly', 0.18);
      for (let r0 = -1, r1 = 0, end = Date.now() + 8000; r1 !== r0 && Date.now() < end; await sleep(400)) { // the scrub has caught up
        r0 = r1;
        r1 = await page.evaluate(() => __ez3d.renders);
      }
      await page.evaluate(n => __ez3d.gl.render({ draw: 1, left: Array(n).fill(1), solid: 0, cam: 0, dims: 0, hinge: 0 }), assemblyModel().flights.length);
      const px = await assembly3dParity(page);
      for (const [a, b, r] of [['canvas', 'SVG', px.gl], ['SVG', 'canvas', px.svg]]) {
        if (!(r.n > 2000 && r.pct >= 99)) out.push(`p=0.18: ${r.pct.toFixed(2)}% of ${r.n} ${a} line pixels within 2 px of the ${b}'s, expected >= 99%`);
      }

      // render on demand: nothing while idle in the pin, nothing with the work section in view
      const idle = async tag => {
        await sleep(1500); // the scrub (1 s) settles
        const r0 = await page.evaluate(() => __ez3d.renders);
        await sleep(1000);
        const r1 = await page.evaluate(() => __ez3d.renders);
        if (r1 !== r0) out.push(`${tag}: ${r1 - r0} renders in 1 s idle`);
      };
      await idle('in the pin at p=0.18');

      // the finished model just before it fades under the photo reads on the ink at every corner of its outline
      const L = await page.evaluate(() => { const tl = __asmTl(); return { fade: tl.labels.fade, dur: tl.duration() }; });
      if (!(L.fade > 0)) out.push('the assembly timeline has no fade label');
      else {
        const at = L.fade - 0.05;
        await scrollPin(page, '.assembly', at / L.dur);
        await page.evaluate(t => { __asmTl().seek(t, false); }, at); // events on: the 3D renders this state
        await sleep(300);
        const c = await assembly3dCorners(page, `t=${at.toFixed(2)}`);
        out.push(...c.out);
        await stats(`t=${at.toFixed(2)}`);
      }
      // the end: the photo is fully wiped in, the canvas faded under it, and the counter at 04
      await scrollPin(page, '.assembly', 0.999);
      const end = await page.evaluate(() => ({
        clip: getComputedStyle(document.querySelector('.assembly__shot')).clipPath,
        canvas: parseFloat(getComputedStyle(document.querySelector('.assembly__gl')).opacity),
        count: document.querySelector('.assembly__count').textContent.replace(/\s+/g, ' ').trim(),
      }));
      await stats('p=0.999');
      const inset = (end.clip.match(/-?[\d.]+/g) || []).map(Number);
      if (!/^inset\(/.test(end.clip) || !inset.length || inset.some(v => v !== 0)) out.push(`p=0.999: the photo's clip-path is "${end.clip}", expected inset 0`);
      if (!(end.canvas <= 0.2)) out.push(`p=0.999: canvas opacity ${end.canvas}, expected at most 0.2`);
      if (end.count !== '04 / 04') out.push(`p=0.999: counter reads "${end.count}"`);
      for (const [tag, st] of budget) {
        if (!(st.calls > 0 && st.calls <= 60 && st.triangles <= 20000)) out.push(`${tag}: ${st.calls} draw calls and ${st.triangles} triangles, expected at most 60 and 20000`);
      }

      await page.evaluate(() => document.querySelector('#work').scrollIntoView());
      await idle('#work in view');
      // forced, the watchdog stays off: frames held past 30 ms (slowFences) have not turned the 3D off
      const fin = await page.evaluate(() => ({ state: __ez3d.state, reason: __ez3d.reason, renders: __ez3d.renders }));
      if (fin.state !== 'on' || fin.renders < 30) out.push(`after ${fin.renders} renders, __ez3d.state is ${fin.state} (${fin.reason}), expected on after at least 30`);

      // the Claude app's desktop window: the page in a 1200x609 iframe, forced by its query string, runs 3D too
      if (ctx.viewport.name === '1440x900') {
        const pg = await page.context().newPage(), errs = [];
        pg.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
        pg.on('pageerror', e => errs.push(`pageerror: ${e.message}`));
        try {
          const fr = await openInFrame(pg, ctx.url + '?3d=force', { width: 1200, height: 609 });
          await fr.waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 }).catch(() => {});
          const s2 = await ez3dSettled(fr, 30000);
          if (s2.state !== 'on') out.push(`in a 1200x609 frame with ?3d=force: __ez3d.state is ${s2.state} (${s2.reason}), expected on`);
          errs.forEach(e => out.push(`framed page console: ${e}`));
        } finally { await pg.close(); }
      }

      if (!ctx.requests.some(u => u.startsWith('https://cdn.jsdelivr.net/npm/three@0.187.0/'))) out.push('three@0.187.0 was not requested from cdn.jsdelivr.net');
      out.push(...await CHECKS.hosts.run(ctx));
      return out.concat(ctx.consoleErrors.map(e => `console: ${e}`));
    },
  },
  // B5: the watchdog. A GPU that passes the gate unforced (SwiftShader, its renderer string spoofed and 8 cores reported)
  // but whose first 30 frames take over 22 ms (median; slowFences makes sure of it) loses the 3D: one warning, and the
  // drawing comes back
  assembly3dwatchdog: {
    viewports: ['1440x900'],
    initScript: `(${slowFences})(); (${() => {
      const get = WebGL2RenderingContext.prototype.getParameter;
      WebGL2RenderingContext.prototype.getParameter = function (p) { return p === 0x9246 ? 'Watchdog Test GPU' : get.call(this, p); }; // UNMASKED_RENDERER_WEBGL
      Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { get: () => 8 });
    }})();`,
    run: async ctx => {
      const { page } = ctx;
      const s = await ez3dSettled(page, 30000);
      if (s.reason !== 'Watchdog Test GPU' && s.state !== 'failed') return [`the spoofed gate did not pass unforced: state ${s.state} (${s.reason})`];
      for (const p of [0.05, 0.2, 0.35, 0.5, 0.65, 0.8]) {
        if (await page.evaluate(() => __ez3d.state === 'failed')) break;
        await scrollPin(page, '.assembly', p);
      }
      await page.waitForFunction(() => __ez3d.state === 'failed', null, { timeout: 10000, polling: 100 }).catch(() => {});
      const d = await page.evaluate(() => {
        const svg = document.querySelector('.assembly__svg');
        return {
          state: __ez3d.state, reason: __ez3d.reason, renders: __ez3d.renders,
          canvas: !!document.querySelector('.assembly__gl'), cls: !!document.querySelector('.assembly--gl'),
          parts: Array.from(svg.querySelectorAll('.part')).map(p => getComputedStyle(p).opacity),
          homed: Array.from(svg.querySelectorAll('.callout')).filter(c => c.parentNode.matches(`.part[data-part="${c.dataset.for}"]`)).length,
        };
      });
      const out = [];
      if (d.state !== 'failed' || !/median/.test(d.reason)) out.push(`after ${d.renders} renders, __ez3d.state is ${d.state} (${d.reason}), expected failed on the frames' median`);
      if (d.canvas || d.cls || d.homed !== 12 || d.parts.some(o => o !== '1')) out.push(`3D left behind: canvas ${d.canvas}, .assembly--gl ${d.cls}, ${d.homed} of 12 callouts in their parts, part opacity ${[...new Set(d.parts)].join('/')}`);
      const off = ctx.consoleWarnings.filter(w => w.startsWith('3D off:'));
      if (off.length !== 1) out.push(`console warnings ${JSON.stringify(off)}, expected one starting "3D off:"`);
      return out.concat(ctx.consoleErrors.map(e => `console: ${e}`));
    },
  },
  // B5: a window resized below the 3D gate tears the 3D down and leaves the drawing as it was; back at full size the
  // rebuilt assembly passes the gate again and the 3D comes back on
  assembly3dresize: {
    viewports: ['1440x900'],
    initScript: () => { window.EZ_FORCE_3D = true; },
    run: async ctx => {
      const { page } = ctx;
      // console errors, and "3D off:" warnings (a teardown is not a failure), logged since mark `m`
      const mark = () => [ctx.consoleErrors.length, ctx.consoleWarnings.length];
      const errors = (m = [0, 0]) => ctx.consoleErrors.slice(m[0]).map(e => `console: ${e}`)
        .concat(ctx.consoleWarnings.slice(m[1]).filter(w => w.startsWith('3D off:')).map(w => `console warning: ${w}`));
      const s = await ez3dSettled(page, 30000);
      if (s.state !== 'on') return [`__ez3d.state is ${s.state} (${s.reason}), expected on`].concat(errors());
      await sleep(1000);
      const out = [];
      const look = () => page.evaluate(() => {
        const svg = document.querySelector('.assembly__svg');
        return {
          state: __ez3d.state, reason: __ez3d.reason, gl: !!__ez3d.gl,
          canvases: document.querySelectorAll('canvas.assembly__gl').length, cls: !!document.querySelector('.assembly--gl'),
          parts: Array.from(svg.querySelectorAll('.part')).map(p => getComputedStyle(p).opacity),
          homed: Array.from(svg.querySelectorAll('.callout')).filter(c => c.parentNode.matches(`.part[data-part="${c.dataset.for}"]`)).length,
          layers: svg.querySelectorAll('.assembly__tags').length, tagged: svg.querySelectorAll('.assembly__tags > .callout').length,
        };
      });
      await page.setViewportSize({ width: 800, height: 900 });
      const down = await page.waitForFunction(() => !document.querySelector('.assembly__gl') && window.__ez3d.state === 'off'
        && Array.from(document.querySelectorAll('.assembly__svg .part')).every(p => getComputedStyle(p).opacity === '1'), null, { timeout: 1000, polling: 50 })
        .then(() => true, () => false);
      const d = await look();
      if (!down) out.push(`800 px wide: after 1 s, state ${d.state}, ${d.canvases} canvas, part opacity ${[...new Set(d.parts)].join('/')}`);
      if (d.gl || d.cls || d.layers || d.homed !== 12) out.push(`800 px wide: __ez3d.gl ${d.gl}, .assembly--gl ${d.cls}, ${d.layers} tag layers, ${d.homed} of 12 callouts back in their parts`);
      await sleep(1500);
      out.push(...errors().map(e => `800 px wide: ${e}`));
      const m = mark();
      await page.setViewportSize({ width: 1440, height: 900 });
      const s2 = await ez3dSettled(page, 30000);
      await sleep(1000);
      const e = await look();
      if (s2.state !== 'on' || !e.gl || e.canvases !== 1 || !e.cls || e.tagged !== 12 || e.parts.some(o => o !== '0')) {
        out.push(`back at 1440: state ${e.state} (${e.reason}), ${e.canvases} canvas, .assembly--gl ${e.cls}, ${e.tagged} of 12 callouts in the tag layer, part opacity ${[...new Set(e.parts)].join('/')}`);
      }
      out.push(...errors(m).map(e => `back at 1440: ${e}`));
      return out;
    },
  },
  assembly3dfallback: { viewports: ['1440x900', '390x844'], run: ctx => assembly3dOff(ctx.page, ctx, ctx.viewport.width >= 1024 ? 'software renderer' : 'screen') },
  assembly3dfallbackrm: { viewports: ['1440x900'], reducedMotion: true, run: ctx => assembly3dOff(ctx.page, ctx, 'reduced motion') },
  // the Claude app's desktop window: the page in a 1200x609 iframe still rejects SwiftShader
  assembly3dfallbackframe: { viewports: ['1440x900'], frame: { width: 1200, height: 609 }, run: ctx => assembly3dOff(ctx.frame, ctx, 'software renderer') },
  // forced 3D with three unreachable: one warning, the SVG stays
  assembly3dblocked: {
    viewports: ['1440x900'],
    initScript: () => { window.EZ_FORCE_3D = true; },
    abort: ['**/npm/three@0.187.0/**'],
    run: async ctx => {
      const { page } = ctx;
      const out = [];
      const s = await ez3dSettled(page, 20000);
      if (s.state !== 'failed') out.push(`__ez3d.state is ${s.state} (${s.reason}), expected failed`);
      await scrollPin(page, '.assembly', 0.5).catch(e => out.push(e.message));
      const d = await page.evaluate(() => {
        const svg = document.querySelector('.assembly__svg');
        let o = 1;
        for (let n = svg; n && n.nodeType === 1; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
        const r = svg.getBoundingClientRect();
        return { canvas: !!document.querySelector('.assembly__gl'), gl: !!document.querySelector('.assembly--gl'), op: o, w: r.width, h: r.height,
          parts: Array.from(svg.querySelectorAll('.part')).map(p => getComputedStyle(p).opacity) };
      });
      if (d.canvas || d.gl) out.push(`3D left behind: canvas ${d.canvas}, .assembly--gl ${d.gl}`);
      if (!(d.op > 0.99 && d.w > 100 && d.h > 100)) out.push(`p=0.5: the SVG is not visible (opacity ${d.op.toFixed(2)}, ${Math.round(d.w)}x${Math.round(d.h)})`);
      const shown = d.parts.filter(o => o === '1').length;
      if (!d.parts.length || shown !== d.parts.length) out.push(`${shown} of ${d.parts.length} .part groups at opacity 1`);
      if (ctx.consoleWarnings.length !== 1 || !ctx.consoleWarnings[0].startsWith('3D off:')) out.push(`console warnings ${JSON.stringify(ctx.consoleWarnings)}, expected one starting "3D off:"`);
      // Chromium logs this line itself for each aborted request (as in nocdn); the page must log no error of its own
      const NET = 'Failed to load resource: net::ERR_FAILED', aborted = ctx.requests.filter(u => u.includes('/npm/three@0.187.0/')).length;
      const net = ctx.consoleErrors.filter(e => e === NET).length;
      if (net > aborted) out.push(`${net} "${NET}" lines for ${aborted} aborted three requests`);
      return out.concat(ctx.consoleErrors.filter(e => e !== NET).map(e => `console: ${e}`));
    },
  },
  keyboard: { viewports: ['1440x900', '390x844'], run: keyboardRun },
  keyboardrm: { viewports: ['1440x900', '390x844'], reducedMotion: true, run: keyboardRun },
  // every focused element wears an outline of at least 2 px that reads at 3:1 against what is behind it (main, then the open phone menu)
  focusrings: {
    viewports: ['1440x900', '390x844'],
    run: async ({ page, viewport }) => {
      const out = [];
      const judge = async () => {
        const f = await focusRing(page);
        if (!f) return false;
        const name = f.name;
        if (f.style === 'none') out.push(`${name}: outline-style none`);
        else if (f.width < 2) out.push(`${name}: outline ${f.width}px`);
        const hid = await page.evaluate(() => {
          const bar = document.querySelector('.callbar'), el = document.activeElement;
          if (!bar || !el || getComputedStyle(bar).display === 'none' || getComputedStyle(bar).visibility === 'hidden' || parseFloat(getComputedStyle(bar).opacity) < 0.5) return null;
          const b = bar.getBoundingClientRect(), r = el.getBoundingClientRect();
          return r.bottom > b.top && r.top < b.bottom && r.right > b.left && r.left < b.right ? Math.round(r.bottom - b.top) : null;
        });
        if (hid !== null) out.push(`${name}: ${hid}px of the focused element sits behind the sticky bar`);
        const ratio = f.bg ? contrastRatio(f.color, f.bg) : 21; // over a photo: not judgeable here, see the report
        if (ratio < 3) out.push(`${name}: outline ${ratio.toFixed(1)}:1 against its surroundings (box ${f.at}, bg ${f.bg && f.bg.map(Math.round)}, ring ${f.color})`);
        return true;
      };
      await page.evaluate(() => document.activeElement && document.activeElement.blur());
      for (let i = 0; i < 250; i++) {
        await page.keyboard.press('Tab');
        await sleep(300);
        if (!await judge()) break;
      }
      if (viewport.mobile) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await sleep(400);
        await page.click('.menu-btn');
        await sleep(1200);
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        let closed = false;
        for (let i = 0; i < 20 && !closed; i++) { // focus may leave the page once before it wraps round to the header
          await page.keyboard.press('Tab');
          await sleep(300);
          await judge();
          closed = await page.evaluate(() => document.activeElement.matches('.menu-btn'));
        }
        if (!closed) out.push('the Close button was never focused');
      }
      return out;
    },
  },
  // rotating a phone with the menu open to a wide width closes it and releases the page
  menurotate: {
    viewports: ['844x390'],
    run: async ({ page }) => {
      const out = [];
      await page.click('.menu-btn');
      await sleep(900);
      await page.setViewportSize({ width: 1024, height: 768 });
      await sleep(500);
      const r = await page.evaluate(() => ({
        hidden: document.querySelector('.menu').hidden || getComputedStyle(document.querySelector('.menu')).display === 'none',
        open: document.documentElement.classList.contains('menu-open'), stopped: document.documentElement.classList.contains('lenis-stopped'),
        inert: document.querySelector('#main').inert,
      }));
      if (!r.hidden) out.push('.menu is still shown after the rotation');
      if (r.open) out.push('html still has menu-open');
      if (r.stopped) out.push('html still has lenis-stopped');
      if (r.inert) out.push('#main is still inert');
      return out;
    },
  },
  // the header, menu and footer controls are 44 px targets (rect plus a pseudo-element hit area); the menu quote link is 56
  targets: {
    viewports: ['390x844', '375x667'],
    run: async ({ page }) => {
      const out = [];
      await page.click('.menu-btn');
      await sleep(1000);
      const r = await page.evaluate(() => {
        const bad = [], boxes = [];
        document.querySelectorAll('.header a, .header button, .header summary, .menu a, .menu button, .footer a, .footer button, .footer summary').forEach(el => {
          const rr = el.getBoundingClientRect();
          if (!el.getClientRects().length) return;
          let l = rr.left, t = rr.top, rt = rr.right, b = rr.bottom;
          for (const ps of ['::before', '::after']) {
            const cs = getComputedStyle(el, ps);
            if (cs.content === 'none' || cs.position !== 'absolute') continue;
            const pl = rr.left + parseFloat(cs.left), pt = rr.top + parseFloat(cs.top), w = parseFloat(cs.width), h = parseFloat(cs.height);
            if ([pl, pt, w, h].some(isNaN) || w < 2 || h < 2) continue; // a 1 px underline is no hit area
            l = Math.min(l, pl); t = Math.min(t, pt); rt = Math.max(rt, pl + w); b = Math.max(b, pt + h);
          }
          boxes.push({ el, label: `${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 24)}"`, own: rr, hit: { l, t, r: rt, b } });
          if (rt - l < 43.5 || b - t < 43.5) bad.push(`${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 24)}" is ${(rt - l).toFixed(0)}x${(b - t).toFixed(0)}`);
        });
        // a hit area may overlap a neighbour's empty gap, never its visible box: a tap on text must open that link
        boxes.forEach(x => boxes.forEach(y => {
          if (x === y || x.el.contains(y.el) || y.el.contains(x.el)) return;
          const w = Math.min(x.hit.r, y.own.right) - Math.max(x.hit.l, y.own.left), h = Math.min(x.hit.b, y.own.bottom) - Math.max(x.hit.t, y.own.top);
          if (w > 0.5 && h > 0.5) bad.push(`${x.label} hit area covers ${y.label}'s text by ${h.toFixed(0)}`);
        }));
        const foot = document.querySelector('.menu__foot a');
        const top = document.querySelector('.footer a[href="#top"]');
        const arrow = top && top.querySelector('.arrow');
        return { bad, foot: foot ? foot.getBoundingClientRect().height : 0, top: !!top, tf: arrow ? getComputedStyle(arrow).transform : '' };
      });
      r.bad.forEach(m => out.push(`${m} px`));
      if (r.foot < 56) out.push(`.menu__foot quote link is ${r.foot.toFixed(0)} px tall`);
      if (!r.top) out.push('no .footer a[href="#top"]');
      else if (r.tf !== 'matrix(0, -1, 1, 0, 0, 0)') out.push(`back-to-top arrow transform is ${r.tf}`);
      return out;
    },
  },
  // Header/menu anchors land with the target's label inside the viewport (pinned targets at their pin start),
  // clicked top to bottom and then back up, so pinned sections are also reached from below.
  anchors: {
    viewports: ['1440x900', '390x844'],
    run: async ctx => {
      const { page, viewport } = ctx;
      const out = [];
      const list = viewport.mobile ? '.menu__list' : '.nav';
      const hrefs = await page.$$eval(`${list} a[href^="#"]`, as => as.map(a => a.getAttribute('href')));
      if (!hrefs.includes('#assembly')) out.push(`${list} has no #assembly link`);
      if (viewport.mobile) {
        const nums = await page.$$eval('.menu__list a small', s => s.map(e => e.textContent.trim()).join(','));
        if (nums !== '02,03,04,05,06,08') out.push(`menu numbers ${nums}`); // D9: each link shows its section's number; menunumbers reads them live
      }
      const order = await page.evaluate(hs => hs.slice().sort((a, b) =>
        document.querySelector(a).compareDocumentPosition(document.querySelector(b)) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1), hrefs);
      if (order.join() !== hrefs.join()) out.push(`${list} links not in page order: ${hrefs.join(' ')}`);
      for (const href of [...hrefs, ...hrefs.slice(0, -1).reverse()]) {
        // a hidden header (scrolled down) comes back on a small scroll up, as for a visitor
        await page.evaluate(() => window.scrollBy(0, -2));
        await sleep(400);
        try {
          if (viewport.mobile) {
            await page.click('.menu-btn', { timeout: 5000 });
            await sleep(900);
          }
          await page.click(`${list} a[href="${href}"]`, { timeout: 5000 });
        } catch (e) { out.push(`${href}: could not click: ${e.message.split('\n')[0]}`); continue; }
        await sleep(1500);
        const r = await page.evaluate(h => {
          const t = document.querySelector(h);
          const el = t.querySelector('.label') || t.querySelector('h1, h2');
          const b = el.getBoundingClientRect();
          const st = window.ScrollTrigger && ScrollTrigger.getAll().find(s => s.pin && s.trigger === t);
          return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, vw: innerWidth, vh: innerHeight, y: scrollY, start: st ? st.start : null };
        }, href);
        if (!(r.top >= 0 && r.bottom <= r.vh && r.left >= 0 && r.right <= r.vw)) {
          out.push(`${href}: label at ${r.left.toFixed(0)},${r.top.toFixed(0)}-${r.right.toFixed(0)},${r.bottom.toFixed(0)} is outside the ${r.vw}x${r.vh} viewport`);
        }
        if (r.start !== null && Math.abs(r.y - r.start) > 4) out.push(`${href}: landed at ${Math.round(r.y)}, its pin starts at ${Math.round(r.start)}`);
      }
      if (!viewport.mobile) {
        // the longer nav must still fit on one line beside the brand and the CTA down to the 900 px breakpoint,
        // with a clear gap before the quote button
        for (const [w, h] of [[900, 700], [960, 700], [1000, 768], [1024, 768], [1100, 768], [1150, 768], [1200, 800], [1280, 800]]) {
          const at = `header @${w}x${h}`;
          await page.setViewportSize({ width: w, height: h });
          await page.evaluate(() => window.scrollTo(0, 0));
          await sleep(1200);
          (await overlaps(page, ['.brand', '.level', '.nav a', '.header__tel', '.header__cta'])).forEach(m => out.push(`${at}: ${m}`));
          const nav = await page.evaluate(() => {
            const as = Array.from(document.querySelectorAll('.nav a'));
            return {
              wrap: as.filter(a => a.getClientRects().length > 1 || a.getBoundingClientRect().height > parseFloat(getComputedStyle(a).fontSize) * 2).map(a => a.textContent),
              rows: new Set(as.map(a => Math.round(a.getBoundingClientRect().top))).size,
              gap: document.querySelector('.header__cta').getBoundingClientRect().left - as[as.length - 1].getBoundingClientRect().right
            };
          });
          if (nav.wrap.length) out.push(`${at}: nav links wrap: ${nav.wrap.join(', ')}`);
          if (nav.rows > 1) out.push(`${at}: nav links on ${nav.rows} rows`);
          if (!(nav.gap >= 16)) out.push(`${at}: last nav link ends ${nav.gap.toFixed(1)}px from the quote button, expected >= 16`);
        }
      }
      return out;
    },
  },
  reload: {
    viewports: ['1440x900', '1280x620', '390x844'],
    run: async ctx => {
      const { page } = ctx;
      await scrollPin(page, '.process', 0.6);
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 }).catch(() => {});
      await sleep(1500);
      const out = ctx.consoleErrors.map(e => `console: ${e}`);
      const y = await page.evaluate(() => scrollY);
      if (y !== 0) out.push(`reload landed at ${Math.round(y)}, not the top`);
      (await overlaps(page, PROCESS_SELS)).forEach(m => out.push(`after reload: ${m}`));
      return out;
    },
  },
  hash: {
    viewports: ['1440x900', '390x844'],
    run: async ({ page, url, consoleErrors }) => {
      const out = [];
      // hashes that are no usable selector or target must neither drop the page to its static fallback nor throw
      for (const h of ['#1', '#a.b:c', '#%E0%A4%A', '#nope']) {
        await page.goto('about:blank');
        const before = consoleErrors.length;
        await page.goto(url + h, { waitUntil: 'load' });
        await page.waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 }).catch(() => {});
        await sleep(800);
        const r = await page.evaluate(() => ({ js: document.documentElement.classList.contains('js'), y: scrollY }));
        if (!r.js) out.push(`${h}: html lost the js class (static fallback)`);
        if (h === '#nope' && r.y !== 0) out.push(`${h}: scrolled to ${Math.round(r.y)}`);
        consoleErrors.slice(before).forEach(e => out.push(`${h}: console: ${e}`));
      }
      for (const h of ['#faq', '#work']) {
        await page.goto(url + h, { waitUntil: 'load' });
        await page.waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 });
        await sleep(800);
        const off = await page.evaluate(h => {
          const el = document.querySelector(h), st = ScrollTrigger.getAll().find(t => t.pin && t.trigger === el);
          return st ? scrollY - st.start : el.getBoundingClientRect().top;
        }, h);
        if (Math.abs(off) > 4) out.push(`${h} landed ${Math.round(off)}px off`);
      }
      // a later change to an unusable hash must not throw either
      await page.goto(url + '#faq', { waitUntil: 'load' });
      await sleep(500);
      const before = consoleErrors.length;
      await page.evaluate(() => { location.hash = '#1'; });
      await sleep(500);
      consoleErrors.slice(before).forEach(e => out.push(`hashchange to #1: console: ${e}`));
      return out;
    },
  },
  longtask: {
    viewports: ['1440x900'],
    cpuThrottle: 6,
    initScript: () => {
      window.__lt = [];
      new PerformanceObserver(l => l.getEntries().forEach(e => __lt.push([e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true });
    },
    run: async ({ page }) => page.evaluate(([SETUP_MS, REFRESH_MS]) => {
      const mark = n => performance.getEntriesByName(n)[0];
      const s = mark('ez:build:start'), e = mark('ez:build:end'), r = mark('ez:build:refresh');
      if (!s || !e) return ['no ez:build marks'];
      if (!r) return ['no ez:build:refresh mark'];
      // the refresh phase: the task spanning the refresh mark and any task after it; everything else is setup
      const inBuild = __lt.filter(([t, d]) => t + d > s.startTime && t < e.startTime);
      const isRefresh = ([t, d]) => t + d > r.startTime;
      const worst = l => Math.max(0, ...l.map(([, d]) => d));
      const setup = worst(inBuild.filter(x => !isRefresh(x))), refresh = worst(inBuild.filter(isRefresh));
      window.__ltWorst = { setup: Math.round(setup), refresh: Math.round(refresh) };
      const out = [];
      if (setup > SETUP_MS) out.push(`longest setup task during the build: ${Math.round(setup)} ms at 6x CPU`);
      if (refresh > REFRESH_MS) out.push(`final refresh task: ${Math.round(refresh)} ms at 6x CPU`);
      return out;
    }, [SETUP_MS, REFRESH_MS]),
  },
  mmgap: {
    viewports: ['1440x900'],
    // a fractional width between 899 and 900px (browser zoom) matches neither breakpoint query
    initScript: () => {
      const orig = window.matchMedia.bind(window);
      window.matchMedia = q => orig(q === '(min-width: 900px)' || q === '(max-width: 899px)' ? '(min-width: 100000px)' : q);
    },
    run: async ({ page, consoleErrors }) => {
      const out = consoleErrors.map(e => `console: ${e}`);
      await page.waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 }).catch(() => {});
      await sleep(500);
      const r = await page.evaluate(() => ({ end: !!performance.getEntriesByName('ez:build:end')[0], js: document.documentElement.classList.contains('js') }));
      if (!r.end) out.push('no ez:build:end mark when no breakpoint query matches');
      if (!r.js) out.push('html lost the js class when no breakpoint query matches');
      return out;
    },
  },
  rmtoggle: {
    viewports: ['1440x900'],
    run: async ({ page, consoleErrors }) => {
      const nav = page.waitForNavigation({ timeout: 5000 }).then(() => true, () => false);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      if (!(await nav)) return ['changing prefers-reduced-motion did not reload the page'];
      await page.waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 }).catch(() => {});
      const pins = await page.evaluate(() => window.ScrollTrigger ? ScrollTrigger.getAll().filter(t => t.pin).length : 0);
      return (pins ? [`${pins} pins after switching to reduced motion`] : []).concat(consoleErrors.map(e => `console: ${e}`));
    },
  },
  nocdn: {
    viewports: ['1440x900'],
    blockCdn: true,
    run: async ctx => {
      const { page } = ctx;
      const gone = await page.waitForFunction(() => {
        const l = document.querySelector('.loader');
        return !l || getComputedStyle(l).display === 'none' || getComputedStyle(l).visibility === 'hidden';
      }, null, { timeout: 10000 }).then(() => true, () => false);
      const out = [];
      if (!gone) out.push('loader still visible 10s after the CDN was blocked');
      if (!(await page.locator('h1').first().isVisible())) out.push('h1 not visible with the CDN blocked');
      out.push(...await fallbackFailures(page));
      out.push(...await headerBackdropFailures(page));
      return out.concat(ctx.consoleErrors.filter(e => !/cdn\.jsdelivr\.net|ERR_FAILED/.test(e)).map(e => `console: ${e}`));
    },
  },
  // A slow CDN (its scripts held for 20s): 11s in, the page must look as it does with the CDN blocked. When the
  // scripts arrive it enhances where the visitor is reading: no jump back to the top, no scroll lock, no errors.
  slowcdn: {
    viewports: ['1440x900', '390x844'],
    slowCdn: 20000,
    run: async ctx => {
      const { page } = ctx;
      const out = [];
      const samples = await sampleLoader(page, 11000);
      out.push(...counterFailures(samples, 'slowcdn'));
      const gsapAt = samples.find(x => x.gsap);
      if (gsapAt) return ['the CDN scripts arrived within 11s: the delay did not hold'];
      const at15 = samples.find(x => x.t >= 1500);
      if (!at15 || at15.n < 20) out.push(`counter reads ${at15 ? String(at15.n).padStart(3, '0') : '?'} at 1.5 s, expected at least 020`);
      const top = Math.max(...samples.map(x => x.n));
      if (top > 60) out.push(`counter reached ${String(top).padStart(3, '0')} while the scripts were missing, expected at most 060`);
      const last = samples[samples.length - 1];
      if (last.loader) out.push('the loader is still showing 10.1 s in (expected hidden)');
      const hidden = samples.find(x => x.t >= 10100);
      if (hidden && hidden.loader) out.push(`the loader is showing at ${Math.round(hidden.t)} ms, expected hidden by 10.1 s`);
      out.push(...(await fallbackFailures(page)).map(m => `11s in: ${m}`));
      out.push(...ctx.consoleErrors.map(e => `11s in: console: ${e}`));
      // the visitor reads on: the services section is at the top of the viewport when the scripts arrive
      await page.evaluate(() => document.querySelector('#services').scrollIntoView());
      const enhanced = await page.waitForFunction(() => !!window.ScrollTrigger && ScrollTrigger.getAll().some(t => t.pin), null, { timeout: 30000, polling: 250 })
        .then(() => true, () => false);
      if (!enhanced) return out.concat('the page did not enhance (no pinned ScrollTrigger) after the scripts arrived');
      await sleep(2500);
      const r = await page.evaluate(() => {
        const b = document.querySelector('.services__head .label').getBoundingClientRect(), l = document.querySelector('.loader');
        return { y: scrollY, vh: innerHeight, top: b.top, bottom: b.bottom, loader: !!l && getComputedStyle(l).display !== 'none',
          stopped: document.documentElement.classList.contains('lenis-stopped') };
      });
      if (r.y < r.vh) out.push(`after the scripts arrived: back near the top (scrollY ${Math.round(r.y)})`);
      if (!(r.top >= 0 && r.bottom <= r.vh)) out.push(`after the scripts arrived: the services label is at ${Math.round(r.top)}-${Math.round(r.bottom)}, outside the ${r.vh}px viewport`);
      if (r.loader) out.push('after the scripts arrived: the loader is showing');
      if (r.stopped) out.push('after the scripts arrived: scrolling is stopped (lenis-stopped)');
      await page.mouse.move(200, 300);
      await page.mouse.wheel(0, 600);
      await sleep(1200);
      if ((await page.evaluate(() => scrollY)) <= r.y) out.push('after the scripts arrived: a wheel did not scroll the page');
      return out.concat(ctx.consoleErrors.map(e => `console: ${e}`));
    },
  },
  // reduced motion with the scripts held: the tape steps (calm), at most 8 distinct counter values before they arrive
  slowcdnrm: {
    viewports: ['1440x900', '390x844'],
    reducedMotion: true,
    slowCdn: 20000,
    run: async ctx => {
      const samples = (await sampleLoader(ctx.page, 9500)).filter(x => !x.gsap && x.loader);
      // steps(8,end) is 8 steps from the starting 000: count the values the tape steps to, not the 000 it starts on
      const distinct = new Set(samples.map(x => x.n).filter(n => n > 0));
      return distinct.size <= 8 ? ctx.consoleErrors.map(e => `console: ${e}`)
        : [`${distinct.size} distinct counter values before the scripts arrived (${[...distinct].join(', ')}), expected at most 8`];
    },
  },
  // The scripts arrive at 5.3 / 5.7 s with the font files and the hero photo held 20 s: the 10 s cap still holds.
  slowassets53: { viewports: ['1440x900', '390x844'], slowCdn: 5300, slowFonts: 20000, slowHero: 20000, run: slowAssetsRun },
  slowassets57: { viewports: ['1440x900', '390x844'], slowCdn: 5700, slowFonts: 20000, slowHero: 20000, run: slowAssetsRun },
  // The fast path is unchanged: the loader is gone by 4.6 s.
  loaderfast: {
    viewports: ['1440x900', '390x844'],
    run: async ({ page }) => {
      const gone = await page.evaluate(() => window.__loaderGone);
      if (gone === null) return ['the loader never went'];
      return gone <= 4600 ? [] : [`the loader was gone at ${Math.round(gone)} ms, expected at most 4600`];
    },
  },
  // Layout shift: fonts swapping in and the work section's pin must not move the page (sum of layout-shift values).
  cls: {
    viewports: ['1440x900', '1200x609', '390x844'],
    initScript: () => {
      window.__cls = 0;
      new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; })
        .observe({ type: 'layout-shift', buffered: true });
    },
    run: async ctx => {
      await scrollThrough(ctx.page);
      await sleep(500);
      const cls = await ctx.page.evaluate(() => window.__cls);
      return cls < 0.1 ? [] : [`cumulative layout shift ${cls.toFixed(3)}, over 0.1`];
    },
  },
  // Slow font stylesheet (8s): the page must not wait for it. First contentful paint under 1s.
  slowfonts: {
    viewports: ['1440x900'],
    slowFontsCss: 8000,
    run: async ctx => {
      const { page } = ctx;
      await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0, null, { timeout: 20000 }).catch(() => {});
      const fcp = await page.evaluate(() => (performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime);
      if (fcp === undefined) return ['no first-contentful-paint entry'];
      return fcp < 1000 ? [] : [`first contentful paint at ${Math.round(fcp)} ms, over 1000 ms`];
    },
  },
  // The first view: the hero foot (rating line) sits inside the first screen at every viewport.
  herofold: {
    viewports: ['1200x609', '375x667', '1280x620', '1440x900', '390x844'],
    run: async ctx => {
      const r = await ctx.page.evaluate(() => ({ b: document.querySelector('.hero__foot').getBoundingClientRect().bottom, h: innerHeight }));
      return r.b <= r.h + 0.5 ? [] : [`hero foot at ${Math.round(r.b)} > ${r.h}`];
    },
  },
  // D3, V13: the hero line and the Hours row say the time in Reynoldsburg whatever the browser's zone is
  ontools: {
    viewports: ['390x844', '375x667', '1440x900', '1200x609', '1024x768'],
    timezoneId: 'America/Los_Angeles',
    clockTime: '2026-12-06T21:00:00Z',
    run: async ctx => {
      const out = [];
      const want = "Sunday 4:00 pm in Reynoldsburg. I'm on the tools till 10 pm.";
      // the hero fades in with the intro: wait for it to land (a timeout is reported below as opacity)
      await ctx.page.waitForFunction(() => { const e = document.querySelector('.hero__foot .tools-line'); return e && getComputedStyle(e).opacity > 0.99; }, null, { timeout: 12000 }).catch(() => {});
      await sleep(1300);   // and for its 24px rise to settle
      const r = await ctx.page.evaluate(() => {
        const box = el => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, h: b.height, vw: innerWidth, sw: el.scrollWidth, cw: el.clientWidth, lh: parseFloat(getComputedStyle(el).lineHeight) || 0 }; };
        const lines = [...document.querySelectorAll('.tools-line')].map(el => ({ text: el.textContent.replace(/’/g, "'"), inHero: !!el.closest('.hero__foot'), live: !!el.closest('[aria-live]') || el.hasAttribute('aria-live'), hidden: el.hidden, box: box(el), op: getComputedStyle(el).opacity, disp: getComputedStyle(el).display }));
        const foot = document.querySelector('.hero__foot').getBoundingClientRect();
        const sib = [...document.querySelectorAll('.hero__foot > :not(.hero__guarantee):not(.tools-line)')].filter(e => e.getClientRects().length).map(e => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; });
        return { sib, lines, foot: { l: foot.left, r: foot.right, b: foot.bottom }, ih: innerHeight, free: /free today/i.test(document.body.textContent + document.body.innerText), cue: !!document.querySelector('.scroll-cue') };
      });
      if (r.lines.length !== 2) out.push(`expected a tools line in the hero and in the Hours row, found ${r.lines.length}`);
      for (const l of r.lines) {
        const where = l.inHero ? 'hero' : 'Hours row';
        if (l.text !== want) out.push(`${where} line is "${l.text}", expected "${want}"`);
        if (l.live) out.push(`${where} line is an aria-live region`);
        if (l.hidden || l.disp === 'none') out.push(`${where} line is not displayed`);
      }
      const hero = r.lines.find(l => l.inHero);
      if (hero) {
        if (+hero.op < 0.99) out.push(`hero line opacity ${hero.op} after the intro`);
        if (hero.box.l < r.foot.l - 0.5 || hero.box.r > r.foot.r + 0.5) out.push(`hero line spills out of the hero foot (${Math.round(hero.box.l)}-${Math.round(hero.box.r)} vs ${Math.round(r.foot.l)}-${Math.round(r.foot.r)})`);
        // on a desktop the line shares the row of the other foot items and clears them
        if (ctx.viewport.width >= 900) {
          for (const o of r.sib) {
            if (hero.box.b <= o.t || hero.box.t >= o.b) out.push(`hero line (${Math.round(hero.box.t)}-${Math.round(hero.box.b)}) is not in the row of a foot item (${Math.round(o.t)}-${Math.round(o.b)})`);
            if (hero.box.l < o.r && hero.box.r > o.l) out.push(`hero line (${Math.round(hero.box.l)}-${Math.round(hero.box.r)}) overlaps a foot item (${Math.round(o.l)}-${Math.round(o.r)})`);
          }
        }
        if (hero.box.sw > hero.box.cw + 1) out.push('hero line overflows its own box');
        if (hero.box.b > r.ih + 0.5) out.push(`hero line bottom ${Math.round(hero.box.b)} below the fold ${r.ih}`);
        if (hero.box.lh && hero.box.h > hero.box.lh * 2.5) out.push(`hero line wraps to more than two lines (${Math.round(hero.box.h)}px)`);
      }
      if (r.free) out.push('"free today" appears on the page');
      if (r.cue) out.push('the Scroll cue is still in the page');
      return out;
    },
  },
  // D3: with HOURS null every tools line is hidden, with no placeholder and no orphaned "Hours" label
  ontoolsnull: {
    viewports: ['390x844'],
    initScript: () => { window.EZ_OVERRIDES = { HOURS: null }; },
    run: async ctx => {
      const r = await ctx.page.evaluate(() => [...document.querySelectorAll('.tools-line')].map(el => ({ shown: !!el.offsetParent || el.getClientRects().length > 0, row: el.closest('.cta__info > div') ? el.closest('.cta__info > div').getClientRects().length > 0 : null })));
      const out = [];
      if (r.length !== 2) out.push(`expected 2 tools lines, found ${r.length}`);
      if (r.some(l => l.shown)) out.push('a tools line is visible with HOURS null');
      if (r.some(l => l.row)) out.push('the Hours row is still visible with HOURS null');
      return out;
    },
  },
  // C2: the sticky phone bar (phones only). Visible = opacity >= 0.99, pointer-events auto, inside the viewport.
  stickybar: { viewports: ['390x844', '375x667'], run: ctx => stickyBarRun(ctx, true) },
  stickybarrm: { viewports: ['390x844', '375x667'], reducedMotion: true, run: ctx => stickyBarRun(ctx, false) },
  // without the CDN there is no GSAP and no pins; the bar's show/hide logic lives in core.js
  stickybarnocdn: { viewports: ['390x844'], blockCdn: true, run: ctx => stickyBarRun(ctx, false, ['#services']) },
  // C3: Box Count. The keyboard-only pass (chips, steppers, ZIP) gives the range, the lettered parts, the label, the raises line and the message.
  boxcount: { viewports: ['390x844', '375x667', '1440x900'], run: ctx => boxCountRun(ctx) },
  boxcountrm: { viewports: ['390x844', '1440x900'], reducedMotion: true, run: ctx => boxCountRun(ctx) },
  // R4: with PRICES null there is no "$<digit>" anywhere (the static price lines hide, the result shows no figure)
  boxcountnoprice: { viewports: ['390x844'], initScript: () => { window.EZ_OVERRIDES = { PRICES: null }; }, run: ctx => boxCountRun(ctx, { price: false }) },
  boxcountnocdn: { viewports: ['390x844'], blockCdn: true, run: ctx => boxCountRun(ctx, { cdn: false }) },
  // C3 part 2 (V24): the send buttons, the "Didn't open?" panel, the clipboard, the desktop QR and the service rows
  boxsend: { viewports: ['390x844', '1440x900'], run: ctx => boxSendRun(ctx) },
  print: { viewports: ['1440x900'], run: ctx => printRun(ctx) },
  boxsendframe: {
    viewports: ['1440x900'],
    frame: { width: 1200, height: 609 },
    run: ctx => boxSendFrameRun({ ...ctx, frameName: 'desktop' }),
  },
  boxsendframephone: {
    viewports: ['1440x900'],
    frame: { width: 390, height: 844 },
    run: ctx => boxSendFrameRun({ ...ctx, frameName: 'phone' }),
  },
  // D1, V21: the dead-level vial replaces the rotating badge; the bubble follows scroll speed and settles; swallowtail tags
  level: {
    viewports: ['1440x900', '390x844'],
    run: async ({ page }) => {
      const out = [];
      await sleep(1500);
      const bx = () => page.evaluate(() => {
        const b = document.querySelector('.level__bubble');
        if (!b) return null;
        const t = getComputedStyle(b).transform;
        return t === 'none' ? 0 : new DOMMatrix(t).m41;
      });
      if (await page.locator('.badge').count()) out.push('.badge is still in the page');
      const lv = await page.evaluate(() => {
        const l = document.querySelector('.level'), h = document.querySelector('.header');
        return l ? { hidden: l.getAttribute('aria-hidden'), inHeader: !!h && h.contains(l), shown: l.getClientRects().length > 0 } : null;
      });
      if (!lv) return out.concat('no .level in the page');
      if (lv.hidden !== 'true') out.push('.level is not aria-hidden');
      if (!lv.inHeader) out.push('.level is not in the header');
      if (!lv.shown) out.push('.level is not displayed');
      const idle = await bx();
      if (idle === null) return out.concat('no .level__bubble');
      if (Math.abs(idle) >= 0.5) out.push(`at rest the bubble sits ${idle.toFixed(2)} px off centre`);
      await page.evaluate(() => window.scrollBy(0, 600));
      let peak = 0;
      for (let i = 0; i < 6; i++) { peak = Math.max(peak, Math.abs(await bx())); await sleep(15); }
      if (!(peak > 1)) out.push(`within 100 ms of a scroll the bubble moved only ${peak.toFixed(2)} px`);
      await sleep(1000);
      const after = await bx();
      if (Math.abs(after) >= 0.5) out.push(`1 s after scrolling stopped the bubble sits ${after.toFixed(2)} px off centre`);
      const clip = await page.evaluate(() => { const f = document.querySelector('.fig__no'); return f ? getComputedStyle(f).clipPath : ''; });
      if (!/polygon/.test(clip)) out.push(`.fig__no clip-path is "${clip}", expected a polygon`);
      const bc = await page.evaluate(() => { const f = document.querySelector('.bc-tag'); return f ? getComputedStyle(f).clipPath : ''; });
      if (!/polygon/.test(bc)) out.push(`.bc-tag clip-path is "${bc}", expected a polygon`);
      const ohio = await page.evaluate(() => { const f = document.querySelector('.footer .ohio-tag'); return f ? { t: f.textContent.trim(), c: getComputedStyle(f).clipPath } : null; });
      if (!ohio) out.push('no .ohio-tag in the footer');
      else {
        if (ohio.t !== 'Built in Ohio') out.push(`the footer tag reads "${ohio.t}"`);
        if (!/polygon/.test(ohio.c)) out.push(`.ohio-tag clip-path is "${ohio.c}", expected a polygon`);
      }
      // hovering the quote button centres the bubble even while the page moves
      if (await page.locator('.header__cta').isVisible()) {
        await page.evaluate(() => scrollTo(0, 0));
        await sleep(600);
        await page.hover('.header__cta');
        await page.evaluate(() => window.scrollBy(0, 400));
        let hp = 0;
        for (let i = 0; i < 6; i++) { hp = Math.max(hp, Math.abs(await bx())); await sleep(15); }
        if (hp >= 0.5) out.push(`hovering the quote button, the bubble still moved ${hp.toFixed(2)} px`);
      }
      return out;
    },
  },
  // D2: "zero leftover screws". The tag counts 12 down to 0 (8 flights, then 4 sections), never back up
  screws: {
    viewports: ['1440x900', '1200x609', '390x844'],
    run: async ({ page, viewport }) => {
      const out = [];
      const read = () => page.evaluate(() => {
        const t = document.querySelector('.screws');
        if (!t) return null;
        const cs = getComputedStyle(t), r = t.getBoundingClientRect();
        return { text: t.textContent.replace(/\s+/g, ' ').trim(), hidden: t.getAttribute('aria-hidden'), shown: cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.5 && r.width > 0 && r.height > 0, r: [r.left, r.top, r.right, r.bottom], vh: innerHeight, vw: innerWidth };
      });
      const waitFor = async (re, ms = 5000) => {
        let s = null;
        for (let t = 0; t < ms; t += 250) { s = await read(); if (s && re.test(s.text)) return s; await sleep(250); }
        return s;
      };
      const want = (s, re, what) => { if (!s) out.push(`${what}: no .screws`); else if (!re.test(s.text)) out.push(`${what}: the tag reads "${s.text}", expected ${re}`); };
      let s = await waitFor(/^left over: 12$/i, 3000);
      if (!s) return ['no .screws'];
      want(s, /^left over: 12$/i, 'at the top');
      if (s.hidden !== 'true') out.push('.screws is not aria-hidden');
      if (!s.shown) out.push('.screws is not shown at the top');
      else if (s.r[0] < 0 || s.r[2] > s.vw || s.r[1] < 0 || s.r[3] > s.vh) out.push(`.screws sits off screen at ${s.r.map(Math.round)}`);
      // part-way through the frame some, but not all, of the first eight are home
      await scrollPin(page, '.assembly', 0.35);
      s = await read();
      const mid = s && /(\d+)$/.exec(s.text);
      if (!mid || !(+mid[1] < 12 && +mid[1] > 4)) out.push(`35% through the assembly the tag reads "${s && s.text}", expected between 5 and 11`);
      await scrollPin(page, '.assembly', 1);
      s = await waitFor(/^left over: 4$/i);
      want(s, /^left over: 4$/i, 'after the assembly pin');
      // scrolling back never puts a screw back
      await page.evaluate(() => scrollTo(0, 0));
      await sleep(1500);
      want(await read(), /^left over: 4$/i, 'back at the top');
      // the overlaps: the tag clears every button, heading and paragraph wherever the page stops
      const stops = [['top', () => scrollTo(0, 0)], ['#services', () => document.querySelector('#services').scrollIntoView()], ['the marquee', () => scrollTo(0, scrollY + document.querySelector('.marquee').getBoundingClientRect().top - innerHeight * 0.3)], ['the marquee, lower', () => scrollTo(0, scrollY + document.querySelector('.marquee').getBoundingClientRect().top - innerHeight * 0.6)], ['#boxcount', () => document.querySelector('#boxcount').scrollIntoView()], ['#reviews', () => document.querySelector('#reviews').scrollIntoView()], ['#faq', () => document.querySelector('#faq').scrollIntoView()], ['#contact', () => document.querySelector('#contact').scrollIntoView()]];
      for (const [name, fn] of stops) {
        await page.evaluate(fn);
        await sleep(1100);
        const hits = (await overlaps(page, ['.screws', '.btn', 'h1', 'h2', 'h3', 'h4', 'p', '.marquee__item'])).filter(m => m.includes('.screws'));
        hits.forEach(m => out.push(`at ${name}: ${m}`));
      }
      for (const [sel, p, name] of [['.process', 0.5, 'the Process pin'], ['.work', 0.5, 'the Work track']]) {
        if (viewport.mobile && sel === '.work') continue;
        await scrollPin(page, sel, p);
        (await overlaps(page, ['.screws', '.btn', 'h1', 'h2', 'h3', 'h4', 'p', '.marquee__item'])).filter(m => m.includes('.screws')).forEach(m => out.push(`in ${name}: ${m}`));
        if (!viewport.mobile && sel === '.work') {
          const hit = await page.evaluate(() => {
            const el = document.querySelector('.screws'), cs = getComputedStyle(el);
            if (cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return 0; // stepping aside is the fix
            const t = el.getBoundingClientRect();
            return [...document.querySelectorAll('.work__track img, .work__track figure, canvas')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && Math.min(r.right, t.right) - Math.max(r.left, t.left) > 2 && Math.min(r.bottom, t.bottom) - Math.max(r.top, t.top) > 2; }).map(e => e.tagName.toLowerCase()).length;
          });
          if (hit) out.push(`the tag covers ${hit} Work track element(s)`);
        }
      }
      // #contact: all accounted for in the bag, one screw in the footer
      await page.evaluate(() => document.querySelector('#contact').scrollIntoView());
      s = await waitFor(/^0 left over$/i);
      want(s, /^0 left over$/i, 'at #contact');
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await sleep(1100);
      const btn = await page.evaluate(() => {
        const b = document.querySelector('.footer .screw-btn');
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { tag: b.tagName, name: (b.getAttribute('aria-label') || b.textContent).trim(), w: r.width, h: r.height, type: b.getAttribute('type') };
      });
      if (!btn) out.push('no .screw-btn in the footer');
      else {
        if (btn.tag !== 'BUTTON' || btn.type !== 'button') out.push(`the footer screw is a ${btn.tag} (type ${btn.type}), expected button type=button`);
        if (!/screw/i.test(btn.name)) out.push(`the footer screw is named "${btn.name}"`);
        if (btn.w < 43.5 || btn.h < 43.5) out.push(`the footer screw is ${btn.w.toFixed(0)}x${btn.h.toFixed(0)}`);
        if (viewport.mobile) await page.tap('.footer .screw-btn');
        else { await page.focus('.footer .screw-btn'); await page.keyboard.press('Enter'); } // keyboard-operable
        s = await waitFor(/^all accounted for$/i, 3000);
        want(s, /^all accounted for$/i, 'after the footer screw is tapped');
        await sleep(700);
        s = await read();
        if (s && !s.shown) out.push('the tag is not shown after the tap');
        if (!viewport.mobile) {
          const hits = (await overlaps(page, ['.screws', '.btn', 'h1', 'h2', 'h3', 'h4', 'p', 'a', 'button', 'span'])).filter(m => m.includes('.screws['));
          hits.forEach(m => out.push(`in the footer: ${m}`));
        }
      }
      if (viewport.mobile) {
        await page.evaluate(() => scrollTo(0, 0));
        await sleep(600);
        await page.click('.menu-btn');
        await sleep(1000);
        s = await read();
        if (s && s.shown) out.push('.screws is shown while the menu is open');
      }
      return out;
    },
  },
  // D2: the tag is hidden while the menu (phones) or the Box Count sheet is open, opened the real way
  screwsopen: {
    viewports: ['1440x900', '390x844'],
    run: async ({ page, viewport }) => {
      const out = [];
      await sleep(1200);
      const shown = () => page.evaluate(() => { const t = document.querySelector('.screws'), cs = getComputedStyle(t); return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05; });
      if (!await shown()) out.push('the tag is not shown before the sheet opens');
      await page.evaluate(() => window.EZ.openBox());
      await sleep(1200);
      if (!await page.evaluate(() => document.querySelector('#boxsheet').open)) out.push('EZ.openBox() did not open the sheet');
      else if (await shown()) out.push('the tag is shown while the Box Count sheet is open');
      await page.evaluate(() => document.querySelector('#boxsheet').close());
      await sleep(800);
      if (viewport.mobile) {
        await page.click('.menu-btn');
        await sleep(1000);
        if (await shown()) out.push('the tag is shown while the menu is open');
      }
      return out;
    },
  },
  // D2: a reload part-way down shows the count for that position, and no more screws are taken than were passed
  screwshash: {
    viewports: ['1440x900', '390x844'],
    path: '#process',
    run: async ({ page }) => {
      const out = [];
      await sleep(1500);
      const read = () => page.evaluate(() => { const t = document.querySelector('.screws'); return t ? t.textContent.replace(/\s+/g, ' ').trim() : null; });
      let s = null;
      for (let i = 0; i < 20; i++) { s = await read(); if (/^left over: 2$/i.test(s || '')) break; await sleep(250); }
      if (!/^left over: 2$/i.test(s || '')) out.push(`landing on #process the tag reads "${s}", expected "Left over: 2"`);
      await page.evaluate(() => scrollTo(0, 0));
      await sleep(1200);
      const after = await read();
      if (!/^left over: 2$/i.test(after || '')) out.push(`after scrolling back to the top the tag reads "${after}", expected it to stay at 2`);
      return out;
    },
  },
  screwscontact: {
    viewports: ['1440x900', '390x844'],
    path: '#contact',
    run: async ({ page }) => {
      await sleep(1500);
      let s = null;
      for (let i = 0; i < 20; i++) { s = await page.evaluate(() => { const t = document.querySelector('.screws'); return t ? t.textContent.replace(/\s+/g, ' ').trim() : null; }); if (/^0 left over$/i.test(s || '')) break; await sleep(250); }
      return /^0 left over$/i.test(s || '') ? [] : [`landing on #contact the tag reads "${s}", expected "0 left over"`];
    },
  },
  // D2 under reduced motion: no pins, so the count follows the sections; the numbers change at once
  screwsrm: {
    viewports: ['1440x900', '390x844'],
    reducedMotion: true,
    run: async ({ page }) => {
      const out = [];
      await sleep(1200);
      const read = () => page.evaluate(() => {
        const t = document.querySelector('.screws');
        if (!t) return null;
        const live = e => getComputedStyle(e).animationName !== 'none' || (parseFloat(getComputedStyle(e).transitionDuration) > 0 && /transform|opacity|all/.test(getComputedStyle(e).transitionProperty));
        return { text: t.textContent.replace(/\s+/g, ' ').trim(), anim: [...t.querySelectorAll('*'), t].some(live) };
      });
      let s = await read();
      if (!s) return ['no .screws'];
      if (!/^left over: 12$/i.test(s.text)) out.push(`at the top the tag reads "${s.text}"`);
      await page.evaluate(() => document.querySelector('#contact').scrollIntoView());
      await sleep(600);
      s = await read();
      if (!/^0 left over$/i.test(s.text)) out.push(`at #contact the tag reads "${s.text}"`);
      if (s.anim) out.push('the tag animates under reduced motion');
      return out;
    },
  },
  // D2: the tag is decorative and needs JS; without it (or without the CDN) it is not shown, never a broken count
  screwsstatic: {
    viewports: ['1440x900'],
    noJs: true,
    run: async ({ page }) => page.evaluate(() => [...document.querySelectorAll('.screws, .screw-btn')].filter(e => e.getClientRects().length).map(e => `${e.className} is shown without JS`)),
  },
  screwsnocdn: {
    viewports: ['1440x900'],
    blockCdn: true,
    run: async ({ page }) => { await sleep(3000); return page.evaluate(() => [...document.querySelectorAll('.screws, .screw-btn')].filter(e => e.getClientRects().length).map(e => `${e.className} is shown without the CDN`)); },
  },
  // D2: short screens get no tag
  screwsshort: {
    viewports: ['844x390'],
    run: async ({ page }) => { await sleep(1200); return page.evaluate(() => [...document.querySelectorAll('.screws')].filter(e => e.getClientRects().length).map(() => '.screws is shown on a screen under 500 px tall')); },
  },
  // under reduced motion the vial is a still picture
  levelrm: {
    viewports: ['1440x900', '390x844'],
    reducedMotion: true,
    run: async ({ page }) => {
      const out = [];
      await sleep(1500);
      const bx = () => page.evaluate(() => {
        const b = document.querySelector('.level__bubble');
        if (!b) return null;
        const t = getComputedStyle(b).transform;
        return t === 'none' ? 0 : new DOMMatrix(t).m41;
      });
      const a = await bx();
      if (a === null) return ['no .level__bubble'];
      let moved = 0;
      for (let i = 0; i < 3; i++) {
        await page.evaluate(() => window.scrollBy(0, 500));
        for (let k = 0; k < 4; k++) { moved = Math.max(moved, Math.abs((await bx()) - a)); await sleep(30); }
      }
      if (moved > 0) out.push(`the bubble moved ${moved.toFixed(2)} px under reduced motion`);
      return out;
    },
  },
  // D4: Your turn. Past the pin a button explodes the drawing again; chips A-L bring the parts home in build order (the
  // flattened ASSEMBLY_FLIGHTS, the doors either way round); a wrong part stays put and gets a hint; the end line opens
  // Box Count. Also the rulings: chip names and focus (1), the hints (2), the timer and the end link (3), ownership (4)
  // and the view (5)
  yourturn: {
    viewports: ['1440x900', '1200x609', '390x844'],
    run: async ctx => {
      const { page } = ctx;
      const out = [], EX = assemblyExplode();
      if (!(await hasPin(page, '.assembly'))) return ['no pinned ScrollTrigger for .assembly'];
      const tap = p => page.click(`.yourturn .yt-chip[data-part="${p}"]`);
      const say = async (want, what) => { const s = await turnRead(page); if (s.status !== want) out.push(`${what}: the line reads "${s.status}", expected "${want}"`); };
      const exploded = async what => {
        const off = (await partOffsets(page)).filter(o => Math.abs(o.d - Math.hypot(...EX[o.part])) > 1);
        if (off.length) out.push(`${what}: parts not at their exploded offsets: ${off.map(o => `${o.part} ${o.d.toFixed(1)}`).join(', ')}`);
      };
      await scrollPin(page, '.assembly', 1);
      await page.evaluate(() => window.scrollBy(0, innerHeight / 2));
      await sleep(900);
      let s = await turnRead(page);
      if (!s || !s.shown) return ['no visible .yourturn block past the pin'];
      if (s.go.join() !== 'Your turn') out.push(`the block's buttons read ${JSON.stringify(s.go)}, expected one "Your turn"`);
      if (s.chips.some(c => c.shown)) out.push('chips show before "Your turn" is pressed');
      if (s.status !== TURN_HELLO) out.push(`idle: the line reads "${s.status}", expected "${TURN_HELLO}"`);

      const t0 = Date.now();
      await turnGo(page);
      await sleep(2200); // the explode and the scroll that frames it
      s = await turnRead(page);
      if (s.chips.length !== 12) out.push(`${s.chips.length} chips, expected 12`);
      TURN_CHIPS.forEach(([L, p, name], i) => {
        const c = s.chips[i];
        if (!c || c.part !== p || c.name !== `${L}, ${name}`) out.push(`chip ${i + 1} is ${c && c.part} "${c && c.name}", expected ${p} "${L}, ${name}"`);
        else if (!c.shown || c.w < 43.5 || c.h < 43.5 || c.disabled || c.type !== 'button') out.push(`chip ${L}: shown ${c.shown}, ${c.w.toFixed(0)}x${c.h.toFixed(0)}, disabled ${c.disabled}, type ${c.type}`);
      });
      await exploded('after "Your turn"');
      out.push(...await turnInView(page, 'playing'));

      // a wrong part stays put: a door before the hinges, then any other part
      const before = (await partOffsets(page)).find(o => o.part === 'door-l');
      await tap('door-l');
      await sleep(400);
      await say(TURN_DOORS, 'H first');
      const after = (await partOffsets(page)).find(o => o.part === 'door-l');
      if (Math.abs(after.d - before.d) > 0.01) out.push(`H first: the left door moved from ${before.d.toFixed(1)} to ${after.d.toFixed(1)} units out`);
      await tap('top');
      await sleep(300);
      await say('Not yet. That one goes on after the bottom.', 'C first');
      // D from the keyboard: home, its chip placed (distinct, still 44 px, disabled) and focus on the next unplaced chip
      await page.focus('.yourturn .yt-chip[data-part="bottom"]');
      await page.keyboard.press('Enter');
      await sleep(1000);
      s = await turnRead(page);
      const D = s.chips.find(c => c.part === 'bottom'), A = s.chips.find(c => c.part === 'side-l');
      if (!D.disabled || D.w < 43.5 || D.h < 43.5 || D.bg === A.bg) out.push(`placed D: disabled ${D.disabled}, ${D.w.toFixed(0)}x${D.h.toFixed(0)}, background ${D.bg} (an unplaced chip's ${A.bg})`);
      if (s.focus !== 'back') out.push(`after D from the keyboard focus is on ${s.focus}, expected the next unplaced chip, E (back)`);
      const bottom = (await partOffsets(page)).find(o => o.part === 'bottom');
      if (bottom.d > 0.5) out.push(`D: the bottom is ${bottom.d.toFixed(1)} units from home 1 s on`);
      if (s.status !== TURN_HELLO) out.push(`after a right part the line reads "${s.status}", expected the instruction back`);
      await tap('top');
      await sleep(300);
      await say('Not yet. That one goes on after the cam locks.', 'C after D');
      for (const p of TURN_ORDER.slice(1, 9)) await tap(p);
      await tap('pulls');
      await sleep(300);
      await say('Not yet. That one goes on after the doors.', 'L before either door');
      await tap('door-r'); // either door first
      await tap('pulls');
      await sleep(300);
      await say('Not yet. That one goes on after the left door.', 'L after the right door');
      await tap('door-l');
      await tap('pulls');
      const t1 = Date.now();
      await sleep(1200);
      s = await turnRead(page);
      const m = TURN_END.exec(s.status || '');
      if (!m) out.push(`the end line reads "${s.status}", expected ${TURN_END}`);
      else if (Math.abs(+m[1] - Math.max(1, Math.round((t1 - t0) / 1000))) > 2) out.push(`the end line says ${m[1]} s; the game took about ${((t1 - t0) / 1000).toFixed(1)} s`);
      if (s.focus !== 'end link') out.push(`at the end focus is on ${s.focus}, expected the link to Box Count (rta)`);
      if (s.chips.some(c => !c.disabled)) out.push(`at the end ${s.chips.filter(c => !c.disabled).length} chips are still enabled`);
      const home = notHome(await partOffsets(page));
      if (home.length) out.push(`at the end parts not home: ${home.join(', ')}`);
      // the link opens the Box Count sheet on Cabinet assembly (RTA)
      await page.click('.yourturn [role="status"] a');
      await sleep(800);
      const box = await page.evaluate(() => ({ open: !!document.querySelector('#boxsheet[open]'), rta: !!document.querySelector('#boxsheet input[name="bc-service"][value="rta"]:checked') }));
      if (!box.open || !box.rta) out.push(`the end link: Box Count sheet open ${box.open}, RTA picked ${box.rta}`);
      await page.keyboard.press('Escape');
      await sleep(600);

      // "Your turn" again starts over; two parts in, the game is left and the visitor scrolls back up into the pin
      await turnGo(page);
      await sleep(2200);
      s = await turnRead(page);
      if (s.chips.some(c => c.disabled || !c.shown) || s.status !== TURN_HELLO) out.push(`restart: ${s.chips.filter(c => c.disabled).length} chips still placed, the line reads "${s.status}"`);
      await exploded('restart');
      await tap('bottom');
      await tap('cams');
      await sleep(900);
      out.push(...await turnHandedBack(page, EX, 'abandoned game'));
      // a whole game, then up through the pin and down again
      await scrollPin(page, '.assembly', 1);
      await turnGo(page);
      await sleep(1500);
      for (const p of TURN_ORDER) await tap(p);
      await sleep(1200);
      s = await turnRead(page);
      if (!TURN_END.test(s.status || '')) out.push(`second whole game: the end line reads "${s.status}"`);
      out.push(...await turnHandedBack(page, EX, 'finished game'));
      return out.concat(ctx.consoleErrors.map(e => `console: ${e}`));
    },
  },
  // D4 under reduced motion: the explode and a right part's flight home are instant (within one frame); the static
  // drawing plays the same game and is framed with the chips (ruling 5's thresholds)
  yourturnrm: {
    viewports: ['1440x900', '1200x609', '390x844'],
    reducedMotion: true,
    run: async ctx => {
      const { page } = ctx;
      const out = [], EX = assemblyExplode();
      if (await hasPin(page, '.assembly')) out.push('the assembly is pinned under reduced motion');
      await page.evaluate(() => { const g = document.querySelector('.yourturn__go'); if (g) window.scrollTo(0, scrollY + g.getBoundingClientRect().top - innerHeight / 2); });
      await sleep(600);
      const r = await page.evaluate(async () => {
        const go = document.querySelector('.yourturn__go');
        if (!go || !go.getClientRects().length) return null;
        const off = q => { const p = document.querySelector(`.assembly__svg .part[data-part="${q}"]`), m = p.parentNode.getCTM().inverse().multiply(p.getCTM()); return Math.hypot(m.e, m.f); };
        const names = Array.from(document.querySelectorAll('.assembly__svg .part')).map(p => p.dataset.part);
        const frame = () => new Promise(requestAnimationFrame);
        go.click();
        await frame();
        const out = Object.fromEntries(names.map(q => [q, off(q)]));
        document.querySelector('.yourturn .yt-chip[data-part="bottom"]').click();
        await frame();
        return { out, bottom: off('bottom'), cams: off('cams') };
      });
      if (!r) return out.concat('no visible "Your turn" button under reduced motion');
      const late = Object.entries(r.out).filter(([q, d]) => Math.abs(d - Math.hypot(...EX[q])) > 0.5).map(([q, d]) => `${q} ${d.toFixed(1)}`);
      if (late.length) out.push(`one frame after "Your turn" parts are not at their exploded offsets: ${late.join(', ')}`);
      if (!(r.bottom <= 0.5)) out.push(`one frame after D the bottom is ${r.bottom.toFixed(1)} units from home, expected (0, 0)`);
      if (Math.abs(r.cams - Math.hypot(...EX.cams)) > 0.5) out.push(`one frame after D the cam locks moved too (${r.cams.toFixed(1)} units out)`);
      await sleep(500);
      out.push(...await turnInView(page, 'reduced motion'));
      await page.click('.yourturn .yt-chip[data-part="door-r"]');
      await sleep(200);
      let s = await turnRead(page);
      if (s.status !== TURN_DOORS) out.push(`I before J: the line reads "${s.status}", expected "${TURN_DOORS}"`);
      for (const p of TURN_ORDER.slice(1)) await page.click(`.yourturn .yt-chip[data-part="${p}"]`);
      await sleep(300);
      s = await turnRead(page);
      if (!TURN_END.test(s.status || '')) out.push(`the end line reads "${s.status}", expected ${TURN_END}`);
      const home = notHome(await partOffsets(page));
      if (home.length) out.push(`at the end parts not home: ${home.join(', ')}`);
      // the static drawing gets its photo back at the end (a finished game is the usual way out of it), and the end line
      // stays on screen while it does: wholly inside the band between the header and the phone bar, the focus on its link
      const end = await page.evaluate(() => {
        const head = document.querySelector('.header'), hdr = head.getBoundingClientRect(), hs = getComputedStyle(head), bar = document.querySelector('.callbar'), bs = getComputedStyle(bar);
        const top = hs.visibility !== 'hidden' && parseFloat(hs.opacity) > 0.1 ? Math.max(0, hdr.bottom) : 0;
        const bottom = bs.display !== 'none' && bs.visibility !== 'hidden' && parseFloat(bs.opacity) > 0.1 ? bar.getBoundingClientRect().top : innerHeight;
        const b = document.querySelector('.yourturn [role="status"]').getBoundingClientRect();
        return { top, bottom, t: b.top, b: b.bottom };
      });
      if (end.t < end.top - 0.5 || end.b > end.bottom + 0.5) out.push(`at the end the end line (${Math.round(end.t)}-${Math.round(end.b)}) is outside the clear band ${Math.round(end.top)}-${Math.round(end.bottom)}`);
      if (s.focus !== 'end link') out.push(`at the end the focus is on ${s.focus}, expected the end link`);
      out.push(...await assemblyStatic(page, 'reduced motion, after the end'));
      return out.concat(ctx.consoleErrors.map(e => `console: ${e}`));
    },
  },
  // D4 with the 3D on (forced): the game's one state drives the 3D render too. Each frame's G carries the parts
  // (G.part, which js/gl.js reads before the flight's G.left, so one door lands alone), the dimensions go while playing
  // and come back at the end, the callouts hang from each part's own place, and back in the pin the timeline drives it
  yourturn3d: {
    viewports: ['1440x900'],
    initScript: () => { window.EZ_FORCE_3D = true; },
    run: async ctx => {
      const { page } = ctx;
      const s = await ez3dSettled(page, 30000);
      if (s.state !== 'on') return [`__ez3d.state is ${s.state} (${s.reason}), expected on`].concat(ctx.consoleErrors.map(e => `console: ${e}`));
      const out = [], model = assemblyModel(), P = TURN_ORDER;
      const tap = p => page.click(`.yourturn .yt-chip[data-part="${p}"]`);
      await scrollPin(page, '.assembly', 1);
      await sleep(1200);
      // every 3D frame's G, as rendered
      await page.evaluate(() => { // G's own fields (a tweened object also carries GSAP's cache)
        const gl = __ez3d.gl, render = gl.render;
        window.__G = null;
        gl.render = (G, t) => { window.__G = { ...['draw', 'solid', 'cam', 'dims', 'hinge'].reduce((o, k) => ({ ...o, [k]: G[k] }), {}), left: [...G.left], part: G.part && { ...G.part } }; return render(G, t); };
      });
      const look = () => page.evaluate(() => ({ G: window.__G, renders: __ez3d.renders, state: __ez3d.state, canvas: parseFloat(getComputedStyle(document.querySelector('.assembly__gl')).opacity) }));
      const r0 = (await look()).renders;
      await turnGo(page);
      await sleep(2200);
      let g = await look();
      if (!g.G || !g.G.part || !(g.renders > r0)) out.push(`playing: ${g.renders - r0} 3D renders since "Your turn", last G ${JSON.stringify(g.G)}`);
      else {
        if (P.some(p => g.G.part[p] !== 1)) out.push(`playing: G.part ${JSON.stringify(g.G.part)}, expected every part at 1`);
        if (g.G.dims !== 0) out.push(`playing: G.dims is ${g.G.dims}, expected 0 (the dimensions go while the parts are out)`);
      }
      if (!(g.canvas > 0.99)) out.push(`playing: the canvas opacity is ${g.canvas}`);
      for (const p of P.slice(0, 9)) await tap(p);
      await tap('door-r');
      await sleep(1200);
      g = await look();
      if (!g.G || !g.G.part || g.G.part['door-r'] !== 0 || g.G.part['door-l'] !== 1 || P.slice(0, 9).some(p => g.G.part[p] !== 0)) out.push(`the right door alone: G.part ${JSON.stringify(g.G && g.G.part)}`);
      // its callout hangs from its own place: H's dot on the exploded left door, I's on the landed right door
      const hang = await page.evaluate(m => {
        const svg = document.querySelector('.assembly__svg'), root = svg.getScreenCTM().inverse();
        return [['door-l', 1], ['door-r', 0]].map(([p, k]) => {
          const dot = svg.querySelector(`.callout[data-for="${p}"] .callout__dot`), a = m.anchors[p], e = m.explode[p];
          const at = new DOMPoint(+dot.getAttribute('cx'), +dot.getAttribute('cy')).matrixTransform(root.multiply(dot.getScreenCTM()));
          const want = __ez3d.gl.project([a[0] + e[0] * k, a[1] + e[1] * k, a[2] + e[2] * k]);
          return [p, Math.hypot(at.x - want[0], at.y - want[1])];
        });
      }, model);
      hang.filter(([, d]) => !(d <= 1)).forEach(([p, d]) => out.push(`the right door alone: the ${p} callout dot is ${d.toFixed(1)} units from its part's projected anchor`));
      await tap('door-l');
      await tap('pulls');
      await sleep(1500);
      g = await look();
      if (!g.G || !g.G.part || P.some(p => g.G.part[p] !== 0) || g.G.dims !== 1) out.push(`the end: G.part ${JSON.stringify(g.G && g.G.part)}, G.dims ${g.G && g.G.dims}, expected every part at 0 and the dimensions back (1)`);
      // js/gl.js: G.part moves one part on its own and wins over its flight's G.left
      const px = await page.evaluate(n => {
        const gl = __ez3d.gl, base = { draw: 1, left: Array(n).fill(0), solid: 1, cam: 1, dims: 0, hinge: 0 }, doors = base.left.map((v, i) => (i === n - 2 ? 1 : 0));
        const shot = G => { gl.render(G); return gl.canvas.toDataURL(); };
        const a = shot(base), b = shot({ ...base, part: { 'door-l': 1 } }), c = shot({ ...base, left: doors, part: { 'door-l': 0, 'door-r': 0 } });
        return { moved: a !== b, wins: a === c };
      }, model.flights.length);
      if (!px.moved) out.push('js/gl.js: G.part { door-l: 1 } renders the same as without it');
      if (!px.wins) out.push('js/gl.js: G.part does not win over its flight\'s G.left');
      // back in the pin the timeline drives the 3D again
      await scrollPin(page, '.assembly', 0.5);
      await sleep(1500);
      g = await look();
      if (!g.G || g.G.part || g.state !== 'on') out.push(`back in the pin: the last 3D frame's G ${g.G && g.G.part ? 'still carries the game\'s parts' : JSON.stringify(g.G)}, state ${g.state}`);
      return out.concat(ctx.consoleErrors.map(e => `console: ${e}`));
    },
  },
  // C4, V26: the one primary action in #contact and the vocabulary of every quote button
  cta: { viewports: ['1440x900', '390x844'], run: ctx => ctaRun(ctx) },
  ctarm: { viewports: ['390x844'], reducedMotion: true, run: ctx => ctaRun(ctx) },
  // the sheet needs nothing from the CDN: no GSAP, no Lenis, no pins
  ctanocdn: { viewports: ['390x844'], blockCdn: true, run: ctx => ctaRun(ctx) },
  // without JS: a short line with plain sms and tel links, and no builder
  boxcountnojs: {
    viewports: ['390x844'],
    noJs: true,
    run: async ({ page }) => {
      const out = [];
      const r = await page.evaluate(() => {
        const sec = document.querySelector('#boxcount');
        if (!sec) return null;
        const vis = a => a.getClientRects().length > 0 && getComputedStyle(a).visibility !== 'hidden';
        const app = sec.querySelector('.boxcount__app');
        return { sms: Array.from(sec.querySelectorAll('a[href^="sms:"]')).filter(vis).length, tel: Array.from(sec.querySelectorAll('a[href^="tel:"]')).filter(vis).length,
          app: !!app && app.getClientRects().length > 0 };
      });
      if (!r) return ['no #boxcount'];
      if (!r.sms) out.push('no visible sms: link in #boxcount without JS');
      if (!r.tel) out.push('no visible tel: link in #boxcount without JS');
      if (r.app) out.push('the builder shows without JS');
      return out;
    },
  },
  // C2: direct contact (a tel or sms link wherever a visitor decides), and never an email address
  contactlinks: {
    viewports: ['1440x900', '390x844'],
    run: async ({ page, viewport }) => {
      const out = [];
      const has = async (sel, what) => { if (!(await page.locator(sel).count())) out.push(`no ${what}`); };
      if (!viewport.mobile) {
        const tel = page.locator('.header a[href="tel:+17078497077"]');
        if (!(await tel.count())) out.push('no tel link in the header');
        else if (!(await tel.first().isVisible())) out.push('the header tel link is not visible');
        else if ((await tel.first().textContent()).trim() !== '(707) 849-7077') out.push(`header tel link reads "${(await tel.first().textContent()).trim()}"`);
      }
      for (const [box, name] of [['#contact', '#contact'], ['.footer', 'the footer']]) {
        await has(`${box} a[href^="tel:+17078497077"]`, `tel link in ${name}`);
        await has(`${box} a[href^="sms:+17078497077"]`, `sms link in ${name}`);
      }
      await has('.faq__aside a[href^="sms:+17078497077"]', 'sms link in the FAQ aside');
      await has('.step:first-child a[href^="sms:+17078497077"]', 'sms link in process step 01');
      const mail = await page.locator('a[href^="mailto:" i]').count();
      if (mail) out.push(`${mail} mailto: links`);
      return out;
    },
  },
  // D5: the Franklin County site plan in the FAQ aside. Drawn (static) when motion is reduced; the ZIP field finds the town.
  siteplan: { viewports: ['1440x900', '390x844', '375x667'], run: ctx => sitePlanRun(ctx, false) },
  siteplanrm: { viewports: ['1440x900', '390x844'], reducedMotion: true, run: ctx => sitePlanRun(ctx, true) },
  // without JS the field is not shown, and the plan is drawn
  siteplannojs: {
    viewports: ['390x844'],
    noJs: true,
    run: async ({ page }) => {
      const r = await page.evaluate(() => {
        const svg = document.querySelector('.faq__aside svg.siteplan'), zip = document.querySelector('.siteplan__zip');
        const shown = e => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
        return { svg: shown(svg), zip: shown(zip), input: shown(document.querySelector('#siteplan-zip')) };
      });
      const out = [];
      if (!r.svg) out.push('the site plan is not shown without JS');
      if (r.zip || r.input) out.push('the ZIP field shows without JS: a dead control');
      return out;
    },
  },
  // D9 mobile work layout: the intro above the track (no photo at section entry), 82vw cards with a 9vw peek, an "01 / 05" counter
  // that counts the real .work-card elements, and a progress hairline
  workmobile: { viewports: ['390x844', '375x667', '844x390'], run: ctx => workMobileRun(ctx) },
  // the same layout with the CDN blocked: nothing in it needs GSAP
  workmobilenocdn: { viewports: ['390x844'], blockCdn: true, run: ctx => workMobileRun(ctx) },
  // D9 type tiers: L (services, work, FAQ) is clamp(4rem,9vw,9.5rem); the pinned titles are 0.6 x L and never under 56 px
  typescale: {
    viewports: ['1440x900', '1200x609'],
    run: async ({ page }) => {
      const out = [];
      const s = await page.evaluate(() => {
        const px = sel => { const e = document.querySelector(sel); return e ? parseFloat(getComputedStyle(e).fontSize) : NaN; };
        return { L: px('.services__title'), work: px('.work__title'), faq: px('.faq__title'), asm: px('.assembly__title'), proc: px('.process__title') };
      });
      if (!(s.L >= 64 && s.L <= 152)) out.push(`L (.services__title) is ${s.L}px, expected 64-152`);
      for (const k of ['work', 'faq']) if (!(Math.abs(s[k] - s.L) <= 1)) out.push(`.${k}__title is ${s[k]}px, expected L (${s.L}px)`);
      for (const [k, n] of [['asm', 'assembly'], ['proc', 'process']]) {
        if (!(s[k] >= 56)) out.push(`.${n}__title is ${s[k]}px, expected 56px or more`);
        if (!(Math.abs(s[k] - 0.6 * s.L) <= 1)) out.push(`.${n}__title is ${s[k]}px, expected 0.6 x L (${(0.6 * s.L).toFixed(1)}px)`);
      }
      return out;
    },
  },
  // D9 hero hand-off: by hero progress 0.35 the aside and buttons are gone, so none shows through the header from 0.4 to 0.8 of a viewport
  heroheader: {
    viewports: ['1440x900', '1200x609'],
    run: async ({ page }) => {
      const out = [];
      for (const k of [0.4, 0.5, 0.6, 0.7, 0.8]) {
        await page.evaluate(f => scrollTo(0, innerHeight * f), k);
        await sleep(1800); // the scrub trails the scroll by 0.8s
        const bad = await page.evaluate(() => {
          const h = document.querySelector('.header').getBoundingClientRect(), res = [];
          document.querySelectorAll('.hero .btn, .hero__aside, .hero__aside *, .hero__top, .hero__top *, .hero__foot, .hero__foot *').forEach(el => {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height || r.right <= h.left || r.left >= h.right || r.bottom <= h.top || r.top >= h.bottom) return;
            let op = 1, hidden = false;
            for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const cs = getComputedStyle(n); op *= parseFloat(cs.opacity); if (cs.visibility === 'hidden') hidden = true; }
            if (!hidden && op > 0.1) res.push(`${el.getAttribute('class') || el.tagName} opacity ${op.toFixed(2)}`);
          });
          return res;
        });
        bad.slice(0, 4).forEach(b => out.push(`at ${k} vh: ${b} under the header`));
      }
      return out;
    },
  },
  // D9 services hover: the preview keeps clear of the name you hover, tilts at most 4 degrees, and the cursor shows no label
  serviceshover: {
    viewports: ['1440x900'],
    run: async ({ page }) => {
      const out = [];
      const n = await page.evaluate(() => document.querySelectorAll('.service__name').length);
      for (let i = 0; i < n; i++) {
        await page.mouse.move(5, 5);
        await sleep(500);
        const c = await page.evaluate(k => {
          const el = document.querySelectorAll('.service__name')[k];
          el.scrollIntoView({ block: 'center', behavior: 'instant' });
          const r = el.getBoundingClientRect(), t = document.createRange();
          t.selectNodeContents(el);
          const q = t.getBoundingClientRect();
          return { x: q.left + Math.min(q.width, r.width) / 2, y: q.top + q.height / 2 };
        }, i);
        await sleep(900);
        await page.mouse.move(c.x, c.y, { steps: 6 });
        await sleep(1700);
        const r = await page.evaluate(k => {
          const name = document.querySelectorAll('.service__name')[k].getBoundingClientRect(), pv = document.querySelector('.svc-preview'), p = pv.getBoundingClientRect();
          return { name: [name.left, name.top, name.right, name.bottom], pv: [p.left, p.top, p.right, p.bottom], op: parseFloat(getComputedStyle(pv).opacity), rot: gsap.getProperty(pv, 'rotation'), vw: innerWidth,
            label: document.querySelector('.cursor').classList.contains('is-label') };
        }, i);
        const [a, b] = [r.name, r.pv], w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
        if (!(r.op > 0.9)) out.push(`service ${i + 1}: the preview is not showing (opacity ${r.op})`);
        if (w > 0 && h > 0) out.push(`service ${i + 1}: the preview covers the hovered name by ${w.toFixed(0)}x${h.toFixed(0)}px`);
        if (Math.abs(r.rot) > 4 + 1e-6) out.push(`service ${i + 1}: the preview is rotated ${r.rot.toFixed(1)} degrees, at most 4`);
        if (r.pv[2] > r.vw + 0.5) out.push(`service ${i + 1}: the preview runs off the right edge (${r.pv[2].toFixed(0)} of ${r.vw})`);
        if (r.label) out.push(`service ${i + 1}: the cursor shows a label`);
      }
      return out;
    },
  },
  // D9 assembly step text: the steps cross-fade, so some step is always at half opacity or more (no empty gap at the doors)
  stepgap: {
    viewports: ['1440x900'],
    run: async ({ page }) => page.evaluate(() => {
      const tl = __asmTl(), steps = [...document.querySelectorAll('.assembly__step')], out = [];
      for (let t = 5.6; t <= 6.3 + 1e-9; t += 0.02) {
        tl.seek(t, false);
        const ops = steps.map(s => parseFloat(getComputedStyle(s).opacity) * (getComputedStyle(s).visibility === 'hidden' ? 0 : 1));
        if (Math.max(...ops) < 0.5) out.push(`at t=${t.toFixed(2)} the best step is at ${Math.max(...ops).toFixed(2)} opacity`);
      }
      return out.slice(0, 5);
    }),
  },
  // D9 menu numbers: each link carries its section's number, read live from that section's label
  menunumbers: {
    viewports: ['390x844'],
    run: async ({ page }) => {
      const r = await page.evaluate(() => [...document.querySelectorAll('.menu__list a')].map(a => {
        const sec = document.querySelector(a.getAttribute('href')), lab = sec && sec.querySelector('.label'), m = lab && lab.textContent.match(/\((\d\d)\)/);
        return { name: a.textContent, small: a.querySelector('small') && a.querySelector('small').textContent.trim(), want: m && m[1] };
      }));
      const out = [];
      if (r.length !== 6) out.push(`${r.length} menu links, expected 6`);
      for (const l of r) {
        if (!l.want) out.push(`${l.name}: no (NN) in its section label`);
        else if (l.small !== l.want) out.push(`${l.name}: shows "${l.small}", its section is (${l.want})`);
      }
      return out;
    },
  },

  size: {
    viewports: ['1440x900'],
    distOnly: true,
    run: async ctx => {
      const n = fs.statSync(path.join(ROOT, 'index.html')).size;
      return n > 2500000 ? [`index.html is ${n} bytes, over 2500000`] : [];
    },
  },
};

/** D5 site plan checks; `rm` is the reduced-motion variant (drawn at once, no waiting for the draw-in). */
async function sitePlanRun({ page, viewport }, rm) {
  const out = [];
  const info = await page.evaluate(() => {
    const svg = document.querySelector('.faq__aside svg.siteplan');
    if (!svg) return null;
    svg.scrollIntoView({ block: 'center' });
    return { towns: window.EZ.TOWNS, outside: window.EZ.OUTSIDE };
  });
  if (!info) return ['no .faq__aside svg.siteplan'];
  await sleep(rm ? 400 : 3500);
  const r = await page.evaluate(towns => {
    const svg = document.querySelector('.faq__aside svg.siteplan');
    const desc = (svg.querySelector('desc') || {}).textContent || '';
    const cap = document.querySelector('.siteplan__cap');
    const lab = document.querySelector('label[for="siteplan-zip"]'), inp = document.querySelector('#siteplan-zip');
    const st = document.querySelector('.siteplan__status');
    const k = svg.getScreenCTM().a;
    const texts = Array.from(svg.querySelectorAll('text'));
    const small = texts.filter(t => parseFloat(getComputedStyle(t).fontSize) * k < 10.95).map(t => `${t.textContent} ${(parseFloat(getComputedStyle(t).fontSize) * k).toFixed(1)}px`);
    const rects = texts.map(t => ({ n: t.textContent, b: t.getBoundingClientRect() }));
    const hits = [];
    rects.forEach((a, i) => rects.slice(i + 1).forEach(b => {
      const w = Math.min(a.b.right, b.b.right) - Math.max(a.b.left, b.b.left), h = Math.min(a.b.bottom, b.b.bottom) - Math.max(a.b.top, b.b.top);
      if (w > 1 && h > 1) hits.push(`${a.n} / ${b.n}`);
    }));
    const callouts = Array.from(svg.querySelectorAll('.sp-c'));
    const undrawn = Array.from(svg.querySelectorAll('.sp-c path, .sp-c line')).filter(p => {
      const cs = getComputedStyle(p), da = cs.strokeDasharray;
      return da !== 'none' && parseFloat(cs.strokeDashoffset) > 0.5;
    }).length;
    const faded = callouts.filter(c => parseFloat(getComputedStyle(c).opacity) < 0.99).length;
    const sb = svg.getBoundingClientRect();
    return {
      role: svg.getAttribute('role'), desc, miss: towns.filter(t => !desc.includes(t)),
      cap: cap ? cap.textContent.trim() : null, capVis: !!cap && cap.getClientRects().length > 0,
      label: lab ? lab.textContent.trim() : null, labVis: !!lab && lab.getClientRects().length > 0,
      inp: inp && { mode: inp.getAttribute('inputmode'), ac: inp.getAttribute('autocomplete'), max: inp.getAttribute('maxlength') },
      status: st && st.getAttribute('role'),
      names: callouts.map(c => (c.querySelector('text') || {}).textContent),
      small, hits, undrawn, faded, k, right: sb.right, left: sb.left, iw: innerWidth, anim: document.documentElement.classList.contains('motion-ok'),
      counts: /\b(projects?|jobs?)\b/i.test(svg.textContent + desc),
    };
  }, info.towns);
  if (r.role !== 'img') out.push(`svg role is ${r.role}, expected img`);
  if (r.miss.length) out.push(`desc does not list ${r.miss.join(', ')}`);
  if (r.counts) out.push('the plan mentions projects or jobs (no counts per area)');
  if (r.cap !== 'Site plan · Franklin County · not to scale') out.push(`caption is ${JSON.stringify(r.cap)}`);
  if (!r.capVis) out.push('the caption is not visible');
  const gone = info.towns.filter(t => !r.names.includes(t));
  if (gone.length) out.push(`no callout for ${gone.join(', ')}`);
  if (r.names.length !== info.towns.length) out.push(`${r.names.length} callouts, expected ${info.towns.length}`);
  if (!r.labVis || r.label !== 'Your ZIP?') out.push(`ZIP label is ${JSON.stringify(r.label)}`);
  if (!r.inp) out.push('no #siteplan-zip');
  else {
    if (r.inp.mode !== 'numeric') out.push(`inputmode is ${r.inp.mode}`);
    if (r.inp.ac !== 'postal-code') out.push(`autocomplete is ${r.inp.ac}`);
    if (r.inp.max !== '5') out.push(`maxlength is ${r.inp.max}`);
  }
  if (r.status !== 'status') out.push(`status line role is ${r.status}`);
  if (r.small.length) out.push(`text under 11 px rendered: ${r.small.join(', ')}`);
  if (r.hits.length) out.push(`labels overlap: ${r.hits.slice(0, 4).join('; ')}`);
  if (r.undrawn) out.push(`${r.undrawn} leader lines are not drawn${rm ? ' under reduced motion' : ' after the draw-in'}`);
  if (r.faded) out.push(`${r.faded} callouts are faded out`);
  if (rm && r.anim) out.push('motion-ok is set under reduced motion');
  if (r.left < -0.5 || r.right > r.iw + 0.5) out.push(`the plan spills out of the viewport (${r.left.toFixed(0)}..${r.right.toFixed(0)} of ${r.iw})`);
  // the ZIP field: type, read the line and the match
  const type = async v => {
    await page.fill('#siteplan-zip', v);
    await sleep(80);
    return page.evaluate(() => ({
      status: document.querySelector('.siteplan__status').textContent.trim(),
      match: Array.from(document.querySelectorAll('.faq__aside svg.siteplan .sp-c.is-match')).map(c => c.querySelector('text').textContent),
    }));
  };
  const expect = async (v, status, match) => {
    const g = await type(v);
    if (g.status !== status || g.match.join() !== match.join()) out.push(`ZIP ${JSON.stringify(v)} gave ${JSON.stringify(g.status)} with ${JSON.stringify(g.match)}, expected ${JSON.stringify(status)} with ${JSON.stringify(match)}`);
  };
  await expect('43209', 'In my area.', ['Bexley']);
  // colours: every fill and stroke is a palette token, and the lettering (town, road, matched town) reads at 4.5:1 on the aside
  const col = await page.evaluate(() => {
    const PAL = ['#0D0C0A', '#1C1611', '#EEE7DB', '#C9A24D', '#7A5C1E', '#A49D91', '#5C554A'].map(h => `rgb(${[1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(', ')})`);
    const svg = document.querySelector('.faq__aside svg.siteplan');
    let bg = null;
    for (let n = svg; n && !bg; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (!/rgba\(.*, 0\)|transparent/.test(c)) bg = c; }
    const rgb = c => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const lum = c => c.map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = c => { const a = lum(rgb(c)), b = lum(rgb(bg)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
    const bad = [], low = [];
    svg.querySelectorAll('path, circle, text').forEach(e => {
      const cs = getComputedStyle(e);
      for (const [k, v] of [['fill', cs.fill], ['stroke', cs.stroke]]) if (v !== 'none' && !PAL.includes(v)) bad.push(`${e.tagName} ${k} ${v}`);
      if (e.tagName === 'text' && ratio(cs.fill) < 4.5) low.push(`${e.textContent} ${ratio(cs.fill).toFixed(2)}:1`);
    });
    return { bad: [...new Set(bad)], low, bg, n: svg.querySelectorAll('text').length };
  });
  if (col.bad.length) out.push(`colours outside the palette: ${col.bad.slice(0, 4).join('; ')}`);
  if (col.low.length) out.push(`lettering under 4.5:1 on ${col.bg}: ${col.low.slice(0, 4).join('; ')}`);
  await expect('43201', 'In my area.', ['Columbus']);       // a new ZIP clears the old match
  await expect('43064', 'In my area.', []);                 // in the county, no town of mine
  await expect('43209', 'In my area.', ['Bexley']);
  await expect('43015', info.outside, []);
  await expect('43209', 'In my area.', ['Bexley']);
  await expect('', '', []);                                 // clearing clears
  await expect('4320', '', []);                             // not a ZIP yet
  if (r.inp) {
    await page.fill('#siteplan-zip', '4320999');
    const v = await page.inputValue('#siteplan-zip');
    if (v.length > 5) out.push(`the field takes ${v.length} characters`);
  }
  return out;
}

/* ------------------------------------------------------------- server */

function serve() {
  const types = { '.html': 'text/html', '.webp': 'image/webp', '.js': 'text/javascript', '.css': 'text/css' };
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    const file = path.join(ROOT, p === '/' ? 'index.html' : p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

/* --------------------------------------------------------------- main */

async function runCheck(browser, base, target, name, check, vpName) {
  const vp = VIEWPORTS[vpName];
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    isMobile: !!vp.isMobile,
    hasTouch: !!vp.hasTouch,
    reducedMotion: check.reducedMotion ? 'reduce' : 'no-preference',
    javaScriptEnabled: !check.noJs,
    ...(check.timezoneId ? { timezoneId: check.timezoneId } : {}),
  });
  const page = await context.newPage();
  // Date starts at this instant and keeps running (setFixedTime freezes GSAP's ticker, so the intro never plays)
  if (check.clockTime) await page.clock.install({ time: new Date(check.clockTime) });
  const requests = [], consoleErrors = [], consoleWarnings = [];
  page.on('request', r => requests.push(r.url()));
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('console', m => { if (m.type() === 'warning') consoleWarnings.push(m.text()); });
  page.on('pageerror', e => consoleErrors.push(`pageerror: ${e.message}`));
  // the assembly timeline, for checks that seek it (lazy: init scripts run before the CDN scripts load)
  await page.addInitScript(() => {
    window.__asmTl = () => {
      const st = window.ScrollTrigger && ScrollTrigger.getAll().find(t => t.trigger && t.trigger.id === 'assembly');
      return st && st.animation;
    };
  });
  // when the loader is gone (removed, or hidden by the js class coming off), in ms since navigation start
  await page.addInitScript(() => {
    window.__loaderGone = null;
    let seen = false;
    const look = () => {
      const l = document.querySelector('.loader');
      const shown = !!l && getComputedStyle(l).display !== 'none' && getComputedStyle(l).visibility !== 'hidden';
      if (shown) seen = true;
      else if (seen && window.__loaderGone === null) { window.__loaderGone = performance.now(); mo.disconnect(); }
    };
    const mo = new MutationObserver(look);
    mo.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  });
  if (check.initScript) await page.addInitScript(check.initScript);
  if (check.cpuThrottle) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: check.cpuThrottle });
  if (check.blockCdn) await page.route('**/cdn.jsdelivr.net/**', route => route.abort());
  // abort: URL globs whose requests fail, as a network failure would
  for (const glob of check.abort || []) await page.route(glob, route => route.abort());
  // a slow CDN: hold each request to it, then let it through (the load event waits for the scripts, so only commit)
  if (check.slowCdn) await page.route('**/cdn.jsdelivr.net/**', route => setTimeout(() => route.continue().catch(() => {}), check.slowCdn));
  // a slow font stylesheet: hold each request to the Google Fonts CSS, then let it through
  if (check.slowFontsCss) await page.route('**/fonts.googleapis.com/**', route => setTimeout(() => route.continue().catch(() => {}), check.slowFontsCss));
  // slow font files (a different host from the stylesheet above) and, in src only, a slow hero photo
  if (check.slowFonts) await page.route('**/fonts.gstatic.com/**', route => setTimeout(() => route.continue().catch(() => {}), check.slowFonts));
  if (check.slowHero && target === 'src') await page.route('**/img/un-1622372738946-62e02505feb3.webp', route => setTimeout(() => route.continue().catch(() => {}), check.slowHero));
  const held = check.slowCdn || check.slowFontsCss || check.slowFonts || check.slowHero;
  try {
    const url = base + (target === 'src' ? '/src/index.html' : '/index.html');
    let frame = null;
    if (check.frame) {
      // the page inside an iframe of frame.width x frame.height, as the Claude app's desktop window shows it
      frame = await openInFrame(page, url + (check.path || ''), check.frame, held ? 'commit' : 'load');
    } else {
      await page.goto(url + (check.path || ''), { waitUntil: held ? 'commit' : 'load' });
    }
    if (!check.blockCdn && !held) {
      // wait for the intro loader to clear (page failsafe is 9s) before measuring anything
      await (frame || page).waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 }).catch(() => {});
      await sleep(500);
    }
    return await check.run({ page, frame, url, viewport: { name: vpName, ...vp, mobile: !!vp.isMobile, landscape: vp.width > vp.height }, target, requests, consoleErrors, consoleWarnings });
  } catch (e) {
    return [`threw: ${e.message.split('\n')[0]}`];
  } finally {
    await context.close();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const arg = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const target = arg('--target');
  if (target !== 'src' && target !== 'dist') { console.error('usage: check.js --target src|dist [--only a,b] [--viewport WxH]'); process.exit(2); }
  const only = arg('--only') ? arg('--only').split(',') : null;
  const onlyVp = arg('--viewport');
  if (only) for (const n of only) if (!CHECKS[n]) { console.error(`unknown check: ${n}`); process.exit(2); }
  if (onlyVp && !VIEWPORTS[onlyVp]) { console.error(`unknown viewport: ${onlyVp}`); process.exit(2); }

  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const opts = process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' } } : {};
  const browser = await chromium.launch(opts);
  let pass = 0, fail = 0;
  for (const [name, check] of Object.entries(CHECKS)) {
    if (only && !only.includes(name)) continue;
    if (check.distOnly && target !== 'dist') continue;
    for (const vpName of check.viewports) {
      if (onlyVp && vpName !== onlyVp) continue;
      const failures = await runCheck(browser, base, target, name, check, vpName);
      if (failures.length) {
        fail++;
        for (const f of failures) console.log(`  FAIL ${name} @ ${vpName}: ${f}`);
      } else {
        pass++;
        console.log(`  ok   ${name} @ ${vpName}`);
      }
    }
  }
  await browser.close();
  server.close();
  console.log(`PASS ${pass}`);
  console.log(`FAIL ${fail}`);
  process.exit(fail ? 1 : 0);
}

module.exports = { processSteps, CHECKS, VIEWPORTS, scrollPin, scrollThrough, overlaps, visibleAt };
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
