import { compute } from './basket.js';

const $ = (id) => document.getElementById(id);
const eur = (n) => { const r = Math.round(Math.abs(n) * 100) / 100; return (n < 0 && r > 0 ? '\u2212' : '') + '\u20AC' + r.toFixed(2); };
const MODE_LABEL = { unit: 'fair comparison', till: 'at the till' };

function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v; else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}

function amount(q, unit) {
  if (unit === 'g' && q >= 1000) return (q / 1000) + ' kg';
  if (unit === 'bags') return q + ' bags';
  if (unit === 'each') return q + (q === 1 ? ' item' : ' items');
  return q + ' ' + unit;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function niceDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
  return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : String(iso);
}
const ICONS = { 1: '\uD83E\uDD5B', 2: '\uD83C\uDF5E', 3: '\uD83E\uDD5A', 4: '\uD83E\uDDC8', 5: '\uD83E\uDDC0', 6: '\uD83C\uDF5D', 7: '\uD83E\uDD6B', 8: '\uD83C\uDF5A', 9: '\uD83C\uDF57', 10: '\uD83E\uDD69', 11: '\uD83C\uDF3E', 12: '\uD83E\uDED8', 13: '\uD83C\uDF75', 14: '\uD83C\uDF4C' };
const CHECK_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M3 8.5l3.2 3L13 4.5" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

let data = null;
const sel = { qty: {}, brand: {}, stores: [], mode: 'till', regular: false, maxStores: 2 };
let showSponsored = false;
let swapStore = null;
let swapChosen = false;
let brandItems = new Set();
const itemRows = {};
const storeBoxes = [];

async function init() {
  try {
    const res = await fetch('data.json');
    if (!res.ok) throw new Error('bad status');
    data = await res.json();
  } catch (e) {
    $('load-error').hidden = false;
    return;
  }
  const nice = niceDate(data.accessed);
  $('accessed').textContent = 'Prices checked ' + nice;
  $('footer-accessed').textContent = 'Prices checked ' + nice;
  $('footer-lidl').textContent = data.notes.lidl;
  brandItems = new Set(data.offers.filter((o) => o.tier === 'branded').map((o) => o.item_no));
  setStandard();
  buildItems();
  buildStores();
  buildHow();
  $('app').hidden = false;
  $('bottombar').hidden = false;
  readOptions();
  syncItems();
  bind();
  heroStat();
  render();
}

// Read the form as the browser shows it (it can restore old values on reload).
function readOptions() {
  const m = document.querySelector('input[name="mode"]:checked');
  sel.mode = m ? m.value : 'till';
  sel.regular = $('regular').checked;
  sel.maxStores = Number($('max-stores').value) || 2;
  showSponsored = $('sponsored').checked;
  sel.stores = storeBoxes.filter((b) => b.cb.checked).map((b) => b.store);
}

function setStandard() {
  sel.qty = {};
  for (const it of data.items) { sel.qty[it.no] = 1; if (!(it.no in sel.brand)) sel.brand[it.no] = false; }
}

function buildItems() {
  const ul = $('items');
  for (const it of data.items) {
    const id = 'item-' + it.no;
    const cb = el('input', { type: 'checkbox', id, autocomplete: 'off', class: 'tile-cb' });
    const spec = el('span', { class: 'spec' }, it.spec + ' · ' + amount(it.target_qty, it.unit));
    const badge = el('span', { class: 'badge' });
    badge.innerHTML = CHECK_SVG;
    const body = el('label', { class: 'tile-body', for: id }, cb, badge,
      el('span', { class: 'icon', 'aria-hidden': 'true' }, ICONS[it.no] || '🛒'),
      el('span', { class: 't-name' }, it.name), spec);
    const out = el('output', { 'aria-live': 'polite' });
    const minus = el('button', { type: 'button', 'aria-label': 'Fewer ' + it.name }, '−');
    const plus = el('button', { type: 'button', 'aria-label': 'More ' + it.name }, '+');
    const stepper = el('span', { class: 'stepper', role: 'group', 'aria-label': 'Quantity of ' + it.name }, minus, out, plus);
    const ctrl = el('div', { class: 'tile-ctrl' }, stepper);
    let bcb = null;
    if (brandItems.has(it.no)) {
      bcb = el('input', { type: 'checkbox', id: 'brand-' + it.no, autocomplete: 'off', 'aria-label': 'Keep big brand: ' + it.name });
      ctrl.append(el('label', { class: 'pill', for: 'brand-' + it.no }, bcb, el('span', {}, 'Keep big brand')));
    }
    const li = el('li', { class: 'tile' }, body, ctrl);
    ul.append(li);
    itemRows[it.no] = { li, cb, out, minus, plus, bcb };
    cb.addEventListener('change', () => {
      if (cb.checked) sel.qty[it.no] = 1; else delete sel.qty[it.no];
      syncItems(); render();
    });
    minus.addEventListener('click', () => { if (minus.getAttribute('aria-disabled') === 'true') return; sel.qty[it.no] = Math.max(1, sel.qty[it.no] - 1); syncItems(); render(); });
    plus.addEventListener('click', () => { if (plus.getAttribute('aria-disabled') === 'true') return; sel.qty[it.no] = Math.min(9, sel.qty[it.no] + 1); syncItems(); render(); });
    if (bcb) bcb.addEventListener('change', () => { sel.brand[it.no] = bcb.checked; render(); });
  }
}

function syncItems() {
  for (const it of data.items) {
    const r = itemRows[it.no];
    const on = !!sel.qty[it.no];
    r.cb.checked = on;
    r.li.classList.toggle('on', on);
    r.out.textContent = on ? sel.qty[it.no] : '0';
    const q = sel.qty[it.no] || 0;
    r.minus.setAttribute('aria-disabled', String(!on || q <= 1));
    r.plus.setAttribute('aria-disabled', String(!on || q >= 9));
    r.minus.setAttribute('aria-label', 'Fewer ' + it.name + (on ? ' (now ' + q + ')' : ' (not on your list)'));
    r.plus.setAttribute('aria-label', 'More ' + it.name + (on ? ' (now ' + q + ')' : ' (not on your list)'));
    if (r.bcb) { r.bcb.disabled = !on; r.bcb.checked = !!sel.brand[it.no]; }
  }
}

function buildStores() {
  const box = $('store-checks');
  for (const s of data.stores) {
    const cb = el('input', { type: 'checkbox', autocomplete: 'off' });
    cb.checked = true;
    storeBoxes.push({ store: s, cb });
    cb.addEventListener('change', () => {
      sel.stores = storeBoxes.filter((b) => b.cb.checked).map((b) => b.store);
      render();
    });
    box.append(el('label', {}, cb, el('span', {}, s)));
  }
}

function bind() {
  $('std-basket').addEventListener('click', () => { setStandard(); syncItems(); render(); });
  for (const r of document.querySelectorAll('input[name="mode"]')) {
    r.addEventListener('change', () => { if (r.checked) { sel.mode = r.value; render(); } });
  }
  $('regular').addEventListener('change', (e) => { sel.regular = e.target.checked; render(); });
  $('max-stores').addEventListener('change', (e) => { sel.maxStores = Number(e.target.value); render(); });
  $('sponsored').addEventListener('change', (e) => { showSponsored = e.target.checked; render(); });
  $('see-results').addEventListener('click', () => {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('results-col').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    $('results').focus({ preventScroll: true });
  });
  $('nav-prices').addEventListener('click', () => { $('price-details').open = true; });
}

// Big number in the hero: Tesco store-brand saving, shelf prices, at the till, full default basket.
function heroStat() {
  let n = null;
  try {
    const qty = {};
    for (const it of data.items) qty[it.no] = 1;
    const r = compute(data, { qty, brand: {}, stores: data.stores.slice(), mode: 'till', regular: false, maxStores: 2 });
    const t = (r.swap || []).find((x) => x.store === 'Tesco');
    if (t && Number.isFinite(t.saving) && t.saving > 0.5) n = Math.round(t.saving);
  } catch (e) { n = null; }
  const p = $('hero-stat-text');
  p.replaceChildren();
  $('hero-stat-small').hidden = n == null;
  if (n != null) p.append('Store brands save about ', el('span', { class: 'stat-num' }, '\u20AC' + n), ' on a typical student basket');
  else p.append('Store brands save money on a typical student basket');
  $('hero-stat').hidden = false;
}

function other(mode) { return mode === 'unit' ? 'till' : 'unit'; }
function storeTotal(res, name) {
  const s = res.stores.find((x) => x.store === name);
  return s && !s.excluded ? s.total : null;
}
function second(text) { return el('div', { class: 'second' }, text); }
function caption() {
  return (sel.regular ? 'Loyalty-card & sale prices' : 'Shelf prices') + ' · ' + MODE_LABEL[sel.mode];
}
function capEl() { return el('div', { class: 'second cap' }, caption()); }
function voucherNote(store, off) { return el('div', { class: 'note' }, 'Includes ' + eur(off) + ' ' + store + ' voucher'); }
function sumVouchers(v) { return Object.values(v || {}).reduce((a, b) => a + (b > 0 ? b : 0), 0); }
// Suffix for the other-mode figure, built from that result's own voucher fields.
function otherSuffix(mainOff, otherOff) {
  if (otherOff > 0) return ' (incl. ' + eur(otherOff) + ' voucher)';
  return mainOff > 0 ? ' (no voucher)' : '';
}
function itemTarget(no) { return data.items.find((i) => i.no === no).target_qty; }

function flags(l) {
  const f = [];
  const got = amount(l.packs * l.pack_qty, l.unit) + (l.packs > 1 ? ' (' + l.packs + ' \u00D7 ' + amount(l.pack_qty, l.unit) + ')' : '');
  const want = amount(l.qty * itemTarget(l.item_no), l.unit);
  if (l.oversize) f.push('Bigger than you need: you get ' + got + '; you wanted ' + want);
  if (l.undersize) f.push('Smaller than you wanted: you get ' + got + '; you wanted ' + want);
  if (l.brand_unavailable) f.push('Big brand not stocked here — store brand used');
  if (l.promo_used) f.push('Loyalty/sale price');
  return f;
}

// True when Aldi is the only ticked shop and it was left out because of "Keep big brand".
function aldiOnlyBlocked(res) {
  if (sel.stores.length !== 1 || sel.stores[0] !== 'Aldi') return false;
  const a = res.stores.find((s) => s.store === 'Aldi');
  return !!(a && a.excluded) && data.items.some((i) => sel.qty[i.no] && sel.brand[i.no] && brandItems.has(i.no));
}
const ALDI_MSG = "Aldi is only compared on store brands. Untick 'Keep big brand' or add another shop.";

function setSummary(t, label, val) { $('summary').textContent = t; $('bar-label').textContent = label || ''; $('bar-val').textContent = val || t; }

function render() {
  const box = $('results');
  box.replaceChildren();
  const wanted = data.items.filter((i) => sel.qty[i.no]);
  if (!wanted.length) { box.append(el('p', {}, 'Tick at least one item in your basket to see prices.')); setSummary('Tick at least one item to see prices.', '', 'Tick an item'); renderPrices(null); return; }
  if (!sel.stores.length) { box.append(el('p', {}, 'Choose at least one shop under Your options.')); setSummary('Choose at least one shop to see prices.', '', 'Choose a shop'); renderPrices(null); return; }

  let res, resOther;
  try {
    res = compute(data, sel);
    resOther = compute(data, { ...sel, mode: other(sel.mode) });
  } catch (e) {
    box.append(el('div', { class: 'error' }, 'Sorry, something went wrong working out the prices. Please refresh the page.'));
    setSummary('Something went wrong working out the prices.', '', 'Something went wrong');
    renderPrices(null);
    return;
  }

  if (res.best) {
    const bs = res.stores.find((x) => x.store === res.best.store);
    setSummary('Cheapest single shop: ' + res.best.store + ' ' + eur(res.best.total) + ' \u00B7 ' + caption().toLowerCase().replace('loyalty-card & sale', 'loyalty-card and sale')
      + (bs && bs.voucher > 0 ? ' (includes ' + eur(bs.voucher) + ' ' + res.best.store + ' voucher)' : '')
      + (res.mix && res.mix.total < res.best.total - 0.004 ? ' \u00B7 a mix of shops can be cheaper' : ''),
      (sel.regular ? 'Cheapest single shop \u00B7 loyalty prices \u00B7 ' : 'Cheapest single shop \u00B7 shelf prices \u00B7 ') + MODE_LABEL[sel.mode], res.best.store + ' ' + eur(res.best.total));
  }
  else if (aldiOnlyBlocked(res)) setSummary(ALDI_MSG, '', 'Aldi: store brands only');
  else setSummary('No single shop stocks everything on your list.', '', 'No single shop has it all');

  const cards = el('div', { class: 'cards' });
  cards.append(bestCard(res, resOther), mixCard(res, resOther), swapCard(res));
  box.append(cards);
  if (showSponsored) box.append(sponsoredCard());
  box.append(rankList(res));
  renderPrices(res);
}

function bestCard(res, resOther) {
  const c = el('div', { class: 'card' }, el('h3', { class: 'label' }, 'Cheapest single shop'));
  if (!res.best) {
    c.append(el('p', {}, aldiOnlyBlocked(res) ? ALDI_MSG : 'No single shop stocks everything on your list. Try a mix of shops, or untick an item.'));
    return c;
  }
  const st = res.stores.find((s) => s.store === res.best.store);
  c.classList.add('hero-card');
  c.append(el('div', { class: 'store' }, res.best.store), el('div', { class: 'big' }, eur(res.best.total)), capEl());
  if (st && st.voucher > 0) c.append(voucherNote(st.store, st.voucher));
  const o = storeTotal(resOther, res.best.store);
  if (o != null) {
    const os = resOther.stores.find((x) => x.store === res.best.store);
    c.append(second(eur(o) + ' ' + MODE_LABEL[other(sel.mode)] + otherSuffix(st ? st.voucher : 0, os ? os.voucher : 0)));
  }
  return c;
}

function mixCard(res, resOther) {
  const c = el('div', { class: 'card' }, el('h3', { class: 'label' }, 'Cheapest mix of shops'));
  const m = res.mix;
  if (!m) { c.append(el('p', {}, aldiOnlyBlocked(res) ? ALDI_MSG : 'No mix available for these choices.')); return c; }
  c.append(el('div', { class: 'store' }, m.stores.join(' + ')), el('div', { class: 'big' }, eur(m.total)), capEl());
  for (const [store, off] of Object.entries(m.vouchers || {})) if (off > 0) c.append(voucherNote(store, off));
  if (resOther.mix) {
    const same = resOther.mix.stores.join(' + ') === m.stores.join(' + ');
    c.append(second(eur(resOther.mix.total) + ' ' + MODE_LABEL[other(sel.mode)] + otherSuffix(sumVouchers(m.vouchers), sumVouchers(resOther.mix.vouchers)) + (same ? '' : ' (best mix there: ' + resOther.mix.stores.join(' + ') + ')')));
  }
  if (!res.best) c.append(second('No single shop has everything; this mix covers your list.'));
  else if (m.saving_vs_best > 0.004) c.append(el('div', { class: 'note' }, 'Saves ' + eur(m.saving_vs_best) + ' compared with one shop.'));
  else c.append(second('No saving compared with one shop.'));
  const ul = el('ul');
  for (const s of m.stores) {
    const names = m.lines.filter((l) => l.store === s).map((l) => l.item);
    if (names.length) ul.append(el('li', {}, el('strong', {}, s + ': '), names.join(', ')));
  }
  c.append(ul);
  return c;
}

function swapCard(res) {
  const c = el('div', { class: 'card' }, el('h3', { class: 'label' }, 'Store brand vs big brand'));
  const sw = res.swap || [];
  if (!sw.length) { c.append(el('p', {}, 'Choose a shop other than Aldi to compare big brands with store brands.')); return c; }
  const order = res.stores.map((s) => s.store);
  const sorted = sw.slice().sort((a, b) => order.indexOf(a.store) - order.indexOf(b.store));
  if (!swapChosen || !sw.some((s) => s.store === swapStore)) { swapChosen = false; swapStore = sorted[0].store; }
  const sid = 'swap-store';
  const select = el('select', { id: sid, autocomplete: 'off' });
  for (const s of sorted) { const o = el('option', { value: s.store }, s.store); if (s.store === swapStore) o.selected = true; select.append(o); }
  select.addEventListener('change', () => { swapStore = select.value; swapChosen = true; render(); const n = $(sid); if (n) n.focus(); });
  c.append(el('div', {}, el('label', { for: sid }, 'Shop: '), select));
  const cur = sw.find((s) => s.store === swapStore);
  const hasV = (cur.branded_voucher || 0) > 0 || (cur.store_brand_voucher || 0) > 0;
  if (cur.saving > 0.004) {
    const pct = cur.branded_total > 0 ? Math.round((cur.saving / cur.branded_total) * 100) : 0;
    c.append(el('div', { class: 'big' }, 'Save ' + eur(cur.saving)), second(pct + '% less with store brands'));
  } else {
    c.append(el('div', { class: 'big small-big' }, 'Big brands are no dearer here for this list'));
    if (hasV) c.append(second(cur.branded_voucher > 0 && cur.store_brand_voucher > 0
      ? 'A ' + cur.store + ' voucher is included in both totals.'
      : 'A ' + cur.store + ' voucher applies to only one of the two totals, which can cancel out the saving.'));
  }
  c.append(second('Big brands: ' + eur(cur.branded_total) + (cur.branded_voucher > 0 ? ' (includes ' + eur(cur.branded_voucher) + ' ' + cur.store + ' voucher)' : '')));
  c.append(second('Store brands: ' + eur(cur.store_brand_total) + (cur.store_brand_voucher > 0 ? ' (includes ' + eur(cur.store_brand_voucher) + ' ' + cur.store + ' voucher)' : '')));
  c.append(second('Big brands total uses the store brand where no big brand is sold.'));
  c.append(capEl());
  return c;
}

function sponsoredCard() {
  const o = data.offers.find((x) => x.store === 'Tesco' && x.item_no === 13 && x.tier === 'branded');
  const c = el('div', { class: 'card sponsored' }, el('div', { class: 'tag' }, 'Sponsored · demo, not a real ad'));
  if (o) c.append(el('div', { class: 'store' }, "Barry's Tea Gold Blend 80 bags — " + eur(o.price) + ' at Tesco (shelf price)'));
  c.append(second('This is only a demo. It does not change any price or ranking on this page.'));
  return c;
}

function rankList(res) {
  const wrap = el('div', { class: 'rank-wrap' }, el('h3', { class: 'rank-h' }, 'All shops, cheapest first'), capEl());
  const ol = el('ol', { class: 'rank' });
  const shown = res.stores.filter((s) => sel.stores.includes(s.store));
  const max = Math.max(0, ...shown.filter((s) => !s.excluded).map((s) => s.total));
  let n = 0;
  for (const s of shown) {
    if (s.excluded) {
      ol.append(el('li', { class: 'ex' }, el('span', {}, el('strong', {}, s.store), ' — not shown: ' + s.excluded)));
    } else {
      n++;
      const extra = s.voucher ? ' (includes ' + eur(s.voucher) + ' ' + s.store + ' voucher)' : '';
      const pct = max > 0 ? Math.max(8, Math.round((s.total / max) * 100)) : 100;
      const bar = el('div', { class: 'bar', style: 'width:' + pct + '%' }, eur(s.total));
      ol.append(el('li', { class: n === 1 ? 'best' : '' },
        el('div', { class: 'rank-top' }, el('span', { class: 'pos' }, n + '.'), s.store + extra),
        el('div', { class: 'bar-track' }, bar)));
    }
  }
  wrap.append(ol);
  return wrap;
}

function unitPrice(l) {
  const per = l.price_used / l.pack_qty;
  if (l.unit === 'g') return eur(per * 1000) + ' per kg';
  if (l.unit === 'L') return eur(per) + ' per L';
  if (l.unit === 'bags') return eur(per * 100) + ' per 100 bags';
  return eur(per) + ' each';
}

function renderPrices(res) {
  const box = $('price-tables');
  box.replaceChildren();
  if (!res) { box.append(el('p', { class: 'hint' }, 'Nothing to show yet.')); return; }
  const viewName = (sel.regular ? 'loyalty-card & sale prices' : 'shelf prices') + ', ' + MODE_LABEL[sel.mode];
  box.append(el('p', { class: 'hint' }, 'Products are the ones picked for the current view (' + viewName + '); in the other view a different pack may be cheaper.'));
  for (const s of res.stores) {
    if (s.excluded || !sel.stores.includes(s.store) || !s.lines || !s.lines.length) continue;
    box.append(el('h3', {}, s.store));
    const tb = el('tbody');
    for (const l of s.lines) {
      const f = flags(l);
      const src = typeof l.source_url === 'string' && l.source_url.startsWith('https://')
        ? el('a', { href: l.source_url, target: '_blank', rel: 'noopener' }, 'source', el('span', { class: 'sr-only' }, ' (opens in new tab)')) : el('span', {}, '—');
      tb.append(el('tr', {},
        el('td', {}, l.item), el('td', {}, l.product),
        el('td', {}, l.packs + ' × ' + amount(l.pack_qty, l.unit)),
        el('td', { class: 'n' }, eur(l.price_used)),
        el('td', { class: 'n' }, unitPrice(l)),
        el('td', { class: 'n' }, eur(l.till_cost)),
        el('td', { class: 'n' }, eur(l.unit_cost)),
        el('td', {}, f.join('; ')), el('td', {}, src)));
    }
    const cols = ['Item', 'Product', 'Pack', 'Price', 'Unit price', 'At the till', 'Fair comparison', 'Notes', 'Link'];
    const col = sel.mode === 'unit' ? 6 : 5;
    const sum = s.lines.reduce((a, l) => a + Math.round(l.cost * 100), 0) / 100;
    const foot = el('tfoot');
    const mk = (label, val) => {
      const tr = el('tr');
      tr.append(el('th', { scope: 'row', colspan: '5' }, label));
      for (let i = 5; i < 7; i++) tr.append(el('td', { class: 'n' }, i === col ? val : ''));
      tr.append(el('td', { colspan: '2' }));
      return tr;
    };
    foot.append(mk('Subtotal (' + MODE_LABEL[sel.mode] + ')', eur(sum)));
    if (s.voucher > 0) { foot.append(mk(s.store + ' voucher', '\u2212' + eur(s.voucher))); foot.append(mk('Total', eur(s.total))); }
    const head = el('thead', {}, el('tr', {}, ...cols.map((h, i) => el('th', i >= 3 && i <= 6 ? { class: 'n' } : {}, h))));
    box.append(el('div', { class: 'tbl' }, el('table', {}, el('caption', { class: 'sr-only' }, s.store + ' prices'), head, tb, foot)));
  }
  if (!box.firstChild) box.append(el('p', { class: 'hint' }, 'No shops to show for these choices.'));
}

function buildHow() {
  const h = $('how-body');
  const specs = el('ul');
  for (const it of data.items) specs.append(el('li', {}, el('strong', {}, it.name + ': '), it.spec + ' (' + amount(it.target_qty, it.unit) + ')'));
  const v = data.vouchers && data.vouchers.Dunnes;
  h.append(
    el('p', {}, 'Prices were checked on ' + niceDate(data.accessed) + ' and may have changed since.'),
    el('p', {}, 'The standard basket:'), specs,
    el('p', {}, '"At the till" counts the nearest whole number of packs, which can be slightly under what you wanted (we flag it). "Fair comparison" only counts the amount you need, so shops with big packs are not unfairly punished.'),
    el('p', {}, 'If you tick the loyalty box we use Clubcard, Real Rewards and sale prices' + (v ? ', and it assumes you get the €' + v.off + ' Dunnes voucher every time you shop at Dunnes (spend €' + v.min_spend + '+)' : '') + '. Multibuy deals are never used.'),
    el('p', {}, data.notes.lidl),
    el('p', {}, data.notes.aldi_branded),
    el('p', {}, 'No shop pays to appear here. The sponsored card is a labelled demo.'));
}

init();
