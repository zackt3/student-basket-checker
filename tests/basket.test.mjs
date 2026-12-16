// Run: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { compute, pyRound, toCents, formatEuro } from "../docs/basket.js";

const data = JSON.parse(fs.readFileSync(new URL("../docs/data.json", import.meta.url), "utf8"));
const ALL = data.stores;
const allQty = Object.fromEntries(data.items.map((i) => [i.no, 1]));
const allBrand = Object.fromEntries(data.items.map((i) => [i.no, true]));

function run(over = {}) {
  return compute(data, { qty: allQty, brand: {}, stores: ALL, mode: "till", regular: false, maxStores: 1, ...over });
}
const row = (r, s) => r.stores.find((x) => x.store === s);
const line = (r, s, n) => row(r, s).lines.find((l) => l.item_no === n);
const totals = (r) => Object.fromEntries(r.stores.map((s) => [s.store, s.total]));

// mix total == sum of per-store subtotals minus the vouchers it reports (and those are right)
function assertMixConsistent(mix, regular, d = data) {
  let c = 0, vt = 0;
  for (const s of mix.stores) {
    const mine = mix.lines.filter((l) => l.store === s);
    assert.ok(mine.length > 0, `${s} listed but unused`);
    const sub = mine.reduce((a, l) => a + toCents(l.cost), 0);
    const till = mine.reduce((a, l) => a + toCents(l.till_cost), 0); // voucher judged at the till
    const v = d.vouchers[s];
    const off = regular && v && till >= Math.round(v.min_spend * 100) ? Math.round(v.off * 100) : 0;
    assert.equal(Math.round((mix.vouchers[s] || 0) * 100), off);
    c += sub - off; vt += off;
  }
  assert.equal(c, Math.round(mix.total * 100));
  assert.equal(Math.round(mix.voucher_total * 100), vt);
}

// Synthetic dataset helper: one store "S" unless given; items [{no,target_qty}], offers partial.
function synth({ items, offers, stores = ["S"], vouchers = {} }) {
  return {
    stores,
    items: items.map((i) => ({ name: "Item " + i.no, spec: "", unit: "g", ...i })),
    offers: offers.map((o) => ({ store: "S", tier: "own-label", product: `${o.tier || "own-label"} ${o.item_no}`, promo_price: null, promo_text: "", source_url: "https://example.test/", notes: "", ...o })),
    missing: [], vouchers, notes: { aldi_branded: "x" },
  };
}

// ---------- 1. acceptance numbers ----------
const ACCEPT = [
  ["till, shelf, store brand", { mode: "till" }, { Aldi: 28.34, Tesco: 28.78, SuperValu: 29.74, Dunnes: 33.87 }],
  ["unit, shelf, store brand", { mode: "unit" }, { Aldi: 25.16, Tesco: 28.81, SuperValu: 30.06, Dunnes: 31.94 }],
  ["unit, regular, store brand", { mode: "unit", regular: true }, { Aldi: 25.16, Tesco: 28.53, SuperValu: 30.06, Dunnes: 26.94 }],
  ["unit, shelf, branded", { mode: "unit", brand: allBrand }, { Aldi: null, Tesco: 47.01, SuperValu: 46.09, Dunnes: 45.15 }],
  ["till, shelf, branded", { mode: "till", brand: allBrand }, { Aldi: null, Tesco: 46.95, SuperValu: 45.71, Dunnes: 44.67 }],
];
for (const [name, over, want] of ACCEPT) {
  test(`acceptance: ${name}`, () => {
    const r = run(over);
    assert.deepEqual(totals(r), want);
    // ranked cheapest first among non-excluded
    const inc = r.stores.filter((s) => !s.excluded).map((s) => s.total);
    assert.deepEqual(inc, [...inc].sort((a, b) => a - b));
    assert.equal(r.best.total, Math.min(...inc));
  });
}

// ---------- rounding helpers ----------
test("pyRound matches Python round() incl. binary ties and banker's rounding", () => {
  // Python: round(2.675,2)=2.67, round(1.005,2)=1.0, round(0.125,2)=0.12, round(0.375,2)=0.38,
  // round(6.49/1000*500,2)=3.25, round(0.5)=0, round(1.5)=2, round(2.5)=2
  assert.equal(pyRound(2.675, 2), 2.67);
  assert.equal(pyRound(1.005, 2), 1.0);
  assert.equal(pyRound(0.125, 2), 0.12);
  assert.equal(pyRound(0.375, 2), 0.38);
  assert.equal(pyRound((6.49 / 1000) * 500, 2), 3.25);
  assert.equal(pyRound(0.5), 0);
  assert.equal(pyRound(1.5), 2);
  assert.equal(pyRound(2.5), 2);
  assert.equal(toCents(0.1 + 0.2), 30);
  assert.equal(formatEuro(3.5), "€3.50");
  assert.equal(formatEuro(null), "—");
});

// ---------- 2. Aldi brand exclusion ----------
test("Aldi excluded with reason when any wanted item has brand=true", () => {
  const r = run({ brand: { 13: true } });
  const a = row(r, "Aldi");
  assert.equal(a.excluded, data.notes.aldi_branded);
  assert.equal(a.total, null);
  assert.equal(r.stores.at(-1).store, "Aldi"); // excluded last
  assert.notEqual(r.best.store, "Aldi");
});
test("Aldi included when no brand toggles (and brand=true on an unwanted item does not count)", () => {
  assert.equal(row(run(), "Aldi").excluded, false);
  const r = run({ qty: { 1: 1 }, brand: { 13: true } });
  assert.equal(row(r, "Aldi").excluded, false);
});

// ---------- 3. brand fallback ----------
test("brand=true where store lacks the brand falls back to store brand, flagged", () => {
  const r = run({ brand: { 11: true, 8: true } });
  const oats = line(r, "Tesco", 11);
  assert.notEqual(oats.tier, "branded");
  assert.equal(oats.brand_unavailable, true);
  const rice = line(r, "Dunnes", 8);
  assert.notEqual(rice.tier, "branded");
  assert.equal(rice.brand_unavailable, true);
  // where the brand exists it is used, not flagged
  const tescoRice = line(r, "Tesco", 8);
  assert.equal(tescoRice.tier, "branded");
  assert.equal(tescoRice.brand_unavailable, false);
});

// ---------- 4. till vs unit pick (also a mutation check on the two formulas) ----------
test("Aldi chicken: unit mode picks 1 kg Everyday Essentials, till mode picks 500 g", () => {
  const u = line(run({ mode: "unit" }), "Aldi", 9);
  assert.match(u.product, /Everyday Essentials/);
  assert.equal(u.cost, 3.25);
  assert.equal(u.unit_cost, 3.25);
  assert.equal(u.till_cost, 6.49);
  assert.equal(u.packs, 1); // max(1, round(0.5)); half-even and half-up agree here - real ties are tested below
  assert.equal(u.oversize, true);
  const t = line(run({ mode: "till" }), "Aldi", 9);
  assert.match(t.product, /Butchers Selection/);
  assert.equal(t.cost, 5.89);
  assert.equal(t.oversize, false);
});
test("mutation guard: till and unit formulas are not interchangeable", () => {
  // Tesco oats 1.5 kg @1.45 for a 1 kg target: till = 1 pack = 1.45, unit = 0.97
  const l = line(run({ mode: "till" }), "Tesco", 11);
  assert.equal(l.till_cost, 1.45);
  assert.equal(l.unit_cost, 0.97);
  assert.equal(l.cost, l.till_cost);
  assert.equal(line(run({ mode: "unit" }), "Tesco", 11).cost, 0.97);
});

// ---------- 5. qty > 1 ----------
test("qty 2 of mince scales in both modes with packs recalculated", () => {
  const q = { qty: { 10: 2 } };
  const t = line(run({ ...q, mode: "till" }), "Tesco", 10); // 450 g @5.50, want 1000 g
  assert.equal(t.packs, 2);
  assert.equal(t.cost, 11.0);
  assert.equal(t.qty, 2);
  const u = line(run({ ...q, mode: "unit" }), "Tesco", 10);
  assert.equal(u.cost, 12.22); // 5.50/450*500*2
  const sv = line(run({ ...q, mode: "till" }), "SuperValu", 10); // 454 g @4.49 -> round(2.2)=2
  assert.equal(sv.packs, 2);
  assert.equal(sv.cost, 8.98);
  // qty 1 for comparison
  assert.equal(line(run({ qty: { 10: 1 }, mode: "unit" }), "Tesco", 10).cost, 6.11);
  // a 1 kg pack wanted twice (qty 2 of 500 g) is no longer oversize
  const ch = line(run({ qty: { 9: 2 }, mode: "unit" }), "Aldi", 9);
  assert.equal(ch.packs, 1);
  assert.equal(ch.oversize, false);
  assert.equal(ch.cost, 6.49);
});

// ---------- 6. voucher ----------
test("Dunnes voucher only for regular shoppers with subtotal >= 25", () => {
  const shelf = row(run({ mode: "unit" }), "Dunnes");
  assert.equal(shelf.voucher, 0);
  assert.equal(shelf.total, 31.94);
  const reg = row(run({ mode: "unit", regular: true }), "Dunnes");
  assert.equal(reg.subtotal, 31.94);
  assert.equal(reg.voucher, 5);
  assert.equal(reg.total, 26.94);
  const small = row(run({ qty: { 1: 1, 2: 1 }, stores: ["Dunnes"], regular: true }), "Dunnes");
  assert.ok(small.subtotal < 25);
  assert.equal(small.voucher, 0);
  assert.equal(small.total, small.subtotal);
  // no voucher for stores without one
  assert.equal(row(run({ regular: true }), "Tesco").voucher, 0);
});

// ---------- 7. mix ----------
test("mix with maxStores 1 equals best single store", () => {
  for (const over of [{}, { mode: "unit" }, { mode: "unit", regular: true }, { brand: allBrand }]) {
    const r = run({ ...over, maxStores: 1 });
    assert.deepEqual(r.mix.stores, [r.best.store]);
    assert.equal(r.mix.total, r.best.total);
    assert.equal(r.mix.saving_vs_best, 0);
  }
});
test("mix with maxStores 2 is never worse than best single and uses <= 2 stores", () => {
  for (const over of [{}, { mode: "unit" }, { mode: "unit", regular: true }, { regular: true }, { brand: allBrand }]) {
    const r = run({ ...over, maxStores: 2 });
    assert.ok(r.mix.total <= r.best.total);
    assert.ok(r.mix.stores.length <= 2);
    assert.equal(r.mix.saving_vs_best, Math.round((r.best.total - r.mix.total) * 100) / 100);
    assertMixConsistent(r.mix, !!over.regular);
  }
  const r4 = run({ maxStores: 4, mode: "unit" });
  assert.ok(r4.mix.total <= run({ maxStores: 2, mode: "unit" }).mix.total);
});
test("mix is optimal under the Dunnes voucher (reviewer example: till, regular, maxStores 2)", () => {
  const r = run({ mode: "till", regular: true, maxStores: 2 });
  // Per-item-cheapest would give Tesco+SuperValu 26.58; moving >= EUR 25 of items to Dunnes wins.
  assert.deepEqual(r.mix.stores, ["Tesco", "Dunnes"]);
  assert.equal(r.mix.total, 24.77);
  assert.deepEqual(r.mix.vouchers, { Dunnes: 5 });
  assert.equal(r.mix.voucher_total, 5);
  assertMixConsistent(r.mix, true);
  const dunnesSub = r.mix.lines.filter((l) => l.store === "Dunnes").reduce((a, l) => a + toCents(l.cost), 0);
  assert.ok(dunnesSub >= 2500);
  assert.equal(run({ mode: "till", regular: true, maxStores: 2, stores: ["Aldi", "Dunnes"] }).mix.total, 24.78);
  assert.equal(run({ mode: "till", regular: true, maxStores: 2, stores: ["Tesco", "SuperValu"] }).mix.total, 26.58);
  // without the voucher there is nothing to gain at Dunnes
  const shelf = run({ mode: "till", regular: false, maxStores: 2 });
  assert.deepEqual(shelf.mix.vouchers, {});
  assert.equal(shelf.mix.voucher_total, 0);
});
test("mix vouchers: Dunnes-only mix below EUR 25 gets none", () => {
  const r = run({ qty: { 1: 1, 2: 1 }, stores: ["Dunnes"], regular: true, maxStores: 1 });
  assert.deepEqual(r.mix.vouchers, {});
  assert.equal(r.mix.total, 3.1);
});

// ---------- independent pricing for the brute-force property (reads data only) ----------
const SB_TIERS = ["value own-label", "own-label", "premium own-label"];
const halfEven = (r) => { const f = Math.floor(r), d = r - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 ? f + 1 : f; };
function priceItem(d, store, item, qty, mode, regular, keepBrand) {
  const offers = d.offers.filter((o) => o.store === store && o.item_no === item.no);
  const price = (o) => {
    const p = regular && o.promo_price != null ? o.promo_price : o.price;
    const packs = Math.max(1, halfEven((item.target_qty * qty) / o.pack_qty));
    const unit = toCents((p / o.pack_qty) * item.target_qty * qty);
    const till = toCents(packs * p);
    return { c: mode === "unit" ? unit : till, t: till };
  };
  const br = keepBrand && offers.find((o) => o.tier === "branded");
  if (br) return price(br);
  let best = null;
  for (const tier of SB_TIERS) {
    const o = offers.find((x) => x.tier === tier);
    if (!o) continue;
    const p = price(o);
    if (!best || p.c < best.c) best = p;
  }
  return best;
}
const lexLess = (a, b) => { for (let q = 0; q < a.length; q++) if (a[q] !== b[q]) return a[q] < b[q]; return false; };
// Brute force: every item -> every eligible store; key = total, then fewer stores, then data.stores order.
function bruteMix(sel, d = data) {
  const brandable = new Set(d.offers.filter((o) => o.tier === "branded").map((o) => o.item_no));
  const items = d.items.filter((i) => (sel.qty[i.no] || 0) >= 1);
  const anyBrand = items.some((i) => sel.brand[i.no] && brandable.has(i.no));
  const elig = d.stores.filter((s) => sel.stores.includes(s) && !(s === "Aldi" && anyBrand));
  const cost = elig.map((s) => items.map((i) => priceItem(d, s, i, sel.qty[i.no], sel.mode, sel.regular, !!sel.brand[i.no])));
  let best = null;
  const n = items.length, k = elig.length;
  if (!n || !k) return null;
  for (let a = 0; a < k ** n; a++) {
    let x = a, ok = true;
    const sub = new Array(k).fill(0), till = new Array(k).fill(0), cnt = new Array(k).fill(0);
    for (let i = 0; i < n; i++) {
      const j = x % k; x = Math.floor(x / k);
      const c = cost[j][i];
      if (!c) { ok = false; break; }
      sub[j] += c.c; till[j] += c.t; cnt[j]++;
    }
    const used = elig.filter((_, j) => cnt[j]);
    if (!ok || used.length > sel.maxStores) continue;
    let t = 0;
    elig.forEach((s, j) => {
      const v = d.vouchers[s];
      t += sub[j] - (sel.regular && v && cnt[j] && till[j] >= Math.round(v.min_spend * 100) ? Math.round(v.off * 100) : 0);
    });
    const ord = used.map((s) => d.stores.indexOf(s));
    const better = !best || t < best.t || (t === best.t && (used.length < best.used.length ||
      (used.length === best.used.length && lexLess(ord, best.ord))));
    if (better) best = { t, used, ord };
  }
  return best && { total: best.t, stores: best.used, elig };
}
test("property: mix equals brute-force optimum incl. stores and tie-break (random selections)", () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  let withVoucher = 0, compared = 0, ties = 0;
  for (let c = 0; c < 400; c++) {
    const nos = data.items.map((i) => i.no).sort(() => rnd() - 0.5).slice(0, 2 + Math.floor(rnd() * 5));
    const qty = {}, brand = {};
    for (const n of nos) { qty[n] = 1 + Math.floor(rnd() * 3); if (rnd() < 0.3) brand[n] = true; }
    const stores = data.stores.filter(() => rnd() < 0.8);
    const sel = { qty, brand, stores, mode: rnd() < 0.5 ? "till" : "unit", regular: rnd() < 0.6, maxStores: 1 + Math.floor(rnd() * 4) };
    const r = compute(data, sel);
    const want = bruteMix(sel);
    if (!want) { assert.equal(r.mix, null); continue; }
    compared++;
    assert.equal(Math.round(r.mix.total * 100), want.total, JSON.stringify(sel));
    assert.deepEqual(r.mix.stores, want.stores, JSON.stringify(sel));
    assertMixConsistent(r.mix, sel.regular);
    if (r.mix.voucher_total > 0) withVoucher++;
    // a tie that only the "fewer stores" rule settles: some larger set reaches the same total
    if (sel.maxStores > want.stores.length) {
      const bigger = bruteMix({ ...sel, maxStores: want.stores.length + 1 });
      if (bigger.total === want.total) ties++;
    }
  }
  assert.ok(compared > 250, `compared ${compared}`);
  assert.ok(withVoucher > 10, `voucher cases ${withVoucher}`);
  assert.ok(ties > 50, `tie cases ${ties}`);
});
test("tie-break: fewer stores wins (reviewer example: pasta x2 brand + rice, unit, maxStores 3)", () => {
  const sel = { qty: { 6: 2, 8: 1 }, brand: { 6: true }, stores: ALL, mode: "unit", regular: false, maxStores: 3 };
  const r = compute(data, sel);
  assert.deepEqual(r.mix.stores, ["Tesco"]);
  assert.equal(r.mix.total, 6.19);
  assert.deepEqual(bruteMix(sel).stores, ["Tesco"]);
  // the same total is reachable with two stores, so this really is a tie
  const two = compute(data, { ...sel, stores: ["Tesco", "Dunnes"] });
  assert.equal(two.mix.total, 6.19);
});
test("tie-break: equal total and size -> earlier stores in data.stores order (synthetic)", () => {
  const d = synth({
    stores: ["A", "B", "C"],
    items: [{ no: 1, target_qty: 1 }, { no: 2, target_qty: 1 }],
    offers: [
      { store: "A", item_no: 1, pack_qty: 1, price: 1 }, { store: "B", item_no: 1, pack_qty: 1, price: 1 },
      { store: "C", item_no: 1, pack_qty: 1, price: 1 },
      { store: "B", item_no: 2, pack_qty: 1, price: 1 }, { store: "C", item_no: 2, pack_qty: 1, price: 1 },
    ],
  });
  const r = compute(d, { qty: { 1: 1, 2: 1 }, brand: {}, stores: ["C", "B", "A"], mode: "till", regular: false, maxStores: 3 });
  assert.deepEqual(r.mix.stores, ["B"]); // B alone (1 store) beats A+B; B beats C by order
});
test("mix uses only sel.stores and never excluded stores", () => {
  const r = run({ stores: ["Tesco", "Dunnes"], maxStores: 4 });
  assert.ok(r.mix.stores.every((s) => ["Tesco", "Dunnes"].includes(s)));
  assert.ok(r.mix.lines.every((l) => ["Tesco", "Dunnes"].includes(l.store)));
  const b = run({ brand: allBrand, maxStores: 4 });
  assert.ok(!b.mix.stores.includes("Aldi"));
  assert.ok(b.mix.lines.every((l) => l.store !== "Aldi"));
  assert.equal(b.mix.lines.length, data.items.length);
});

// ---------- 8. swap ----------
test("swap excludes Aldi, saving = branded - store brand, unstocked brands contribute 0", () => {
  const r = run({ mode: "unit" });
  assert.deepEqual(r.swap.map((s) => s.store), ["Tesco", "SuperValu", "Dunnes"]);
  const t = r.swap.find((s) => s.store === "Tesco");
  assert.equal(t.branded_total, 47.01);
  assert.equal(t.store_brand_total, 28.81);
  assert.equal(t.saving, 18.2);
  const oats = t.lines.find((l) => l.item_no === 11);
  assert.equal(oats.branded, null);
  assert.equal(oats.saving, 0);
  for (const s of r.swap) {
    assert.equal(Math.round((s.branded_total - s.store_brand_total) * 100), Math.round(s.saving * 100));
    const sum = s.lines.reduce((a, l) => a + Math.round(l.saving * 100), 0);
    assert.equal(sum + Math.round((s.branded_voucher - s.store_brand_voucher) * 100), Math.round(s.saving * 100));
  }
  // swap ignores the brand toggles and still lists only non-Aldi shops the user picked
  assert.deepEqual(run({ mode: "unit", brand: allBrand, stores: ["Aldi", "Dunnes"] }).swap.map((s) => s.store), ["Dunnes"]);
});

// ---------- 9. edge cases ----------
test("no items selected -> empty result, no crash", () => {
  const r = run({ qty: {} });
  assert.equal(r.best, null);
  assert.equal(r.mix, null);
  assert.deepEqual(r.swap, []);
  assert.equal(r.empty, true);
  assert.equal(r.stores.length, ALL.length);
  assert.ok(r.stores.every((s) => s.lines.length === 0));
  // qty 0 counts as not wanted
  assert.equal(run({ qty: { 1: 0 } }).best, null);
});
test("stores = [] -> no best, no mix, everything excluded", () => {
  const r = run({ stores: [] });
  assert.equal(r.best, null);
  assert.equal(r.mix, null);
  assert.deepEqual(r.swap, []);
  assert.ok(r.stores.every((s) => s.excluded));
});
test("unknown item_no in sel is ignored", () => {
  const a = run({ qty: { 1: 1, 999: 3 }, brand: { 999: true } });
  const b = run({ qty: { 1: 1 } });
  assert.deepEqual(a, b);
  assert.equal(row(a, "Aldi").excluded, false);
});
test("deterministic tie-break: equal totals ranked by data.stores order", () => {
  // milk only: Aldi, Tesco, SuperValu, Dunnes own-label all 2.25
  const r = run({ qty: { 1: 1 }, maxStores: 4 });
  assert.deepEqual(r.stores.map((s) => s.store), ALL);
  assert.equal(r.best.store, "Aldi");
  assert.deepEqual(r.mix.stores, ["Aldi"]);
});

// ---------- v2: effective brand rule ----------
test("brand toggle on items with no branded offer anywhere is ignored", () => {
  const noBrandAnywhere = { 3: true, 9: true, 10: true, 14: true }; // eggs, chicken, mince, bananas
  for (const n of Object.keys(noBrandAnywhere)) {
    assert.ok(!data.offers.some((o) => o.item_no === Number(n) && o.tier === "branded"));
  }
  const r = run({ brand: noBrandAnywhere });
  assert.equal(row(r, "Aldi").excluded, false);
  assert.deepEqual(totals(r), totals(run()));
  assert.ok(r.stores.every((s) => s.lines.every((l) => l.brand_unavailable === false)));
  assert.equal(r.best.store, "Aldi");
  assert.ok(r.mix.stores.includes("Aldi"));
  // ...but one brandable item is enough to exclude Aldi
  assert.equal(row(run({ brand: { ...noBrandAnywhere, 12: true } }), "Aldi").excluded, data.notes.aldi_branded);
});

// ---------- v2: voucher threshold exactly at EUR 25.00 ----------
test("voucher applies at exactly EUR 25.00 and not at 24.99 (synthetic)", () => {
  const mk = (price) => synth({
    stores: ["V"], vouchers: { V: { min_spend: 25, off: 5, text: "" } },
    items: [{ no: 1, target_qty: 1 }], offers: [{ store: "V", item_no: 1, pack_qty: 1, price }],
  });
  const sel = { qty: { 1: 1 }, brand: {}, stores: ["V"], mode: "till", regular: true, maxStores: 1 };
  const at = compute(mk(25.0), sel);
  assert.equal(at.stores[0].subtotal, 25);
  assert.equal(at.stores[0].voucher, 5);
  assert.equal(at.stores[0].total, 20);
  assert.deepEqual(at.mix.vouchers, { V: 5 });
  assert.equal(at.mix.total, 20);
  const below = compute(mk(24.99), sel);
  assert.equal(below.stores[0].voucher, 0);
  assert.equal(below.stores[0].total, 24.99);
  // shelf mode never applies it
  assert.equal(compute(mk(25.0), { ...sel, regular: false }).stores[0].voucher, 0);
  // 12.50 x qty 2 = 25.00 exactly via two lines' worth of packs
  const two = compute(mk(12.5), { ...sel, qty: { 1: 2 } });
  assert.equal(two.stores[0].subtotal, 25);
  assert.equal(two.stores[0].total, 20);
});

// ---------- v2: swap in regular mode ----------
test("swap applies vouchers in regular mode (Dunnes, unit)", () => {
  const d = run({ mode: "unit", regular: true }).swap.find((s) => s.store === "Dunnes");
  // branded: 45.15 shelf - Barilla 0.63 - Dolmio 0.50 - Heinz 0.38 = 43.64, minus EUR 5 voucher
  assert.equal(d.branded_voucher, 5);
  assert.equal(d.store_brand_voucher, 5);
  assert.equal(d.branded_total, 38.64);
  assert.equal(d.store_brand_total, 26.94);
  assert.equal(d.saving, 11.7);
  const t = run({ mode: "unit", regular: true }).swap.find((s) => s.store === "Tesco");
  assert.equal(t.branded_voucher, 0);
  // small basket: branded over EUR 25 but store brand under -> voucher only on the branded side
  const sw = compute(synth({
    stores: ["V"], vouchers: { V: { min_spend: 25, off: 5, text: "" } },
    items: [{ no: 1, target_qty: 1 }],
    offers: [{ store: "V", item_no: 1, tier: "branded", pack_qty: 1, price: 26 }, { store: "V", item_no: 1, pack_qty: 1, price: 20 }],
  }), { qty: { 1: 1 }, brand: {}, stores: ["V"], mode: "till", regular: true, maxStores: 1 }).swap[0];
  assert.equal(sw.branded_total, 21);
  assert.equal(sw.store_brand_total, 20);
  assert.equal(sw.saving, 1);
});

// ---------- v2: pack rounding ties at qty > 1 (banker's rounding matters) ----------
test("pack count uses half-to-even on real .5 ties at qty > 1 (synthetic)", () => {
  const d = synth({
    items: [{ no: 1, target_qty: 500 }, { no: 2, target_qty: 900 }],
    offers: [{ item_no: 1, pack_qty: 400, price: 1.0 }, { item_no: 2, pack_qty: 400, price: 1.0 }],
  });
  const sel = { qty: { 1: 2, 2: 2 }, brand: {}, stores: ["S"], mode: "till", regular: false, maxStores: 1 };
  const r = compute(d, sel);
  const l1 = r.stores[0].lines.find((l) => l.item_no === 1); // 1000/400 = 2.5 -> 2 (Math.round: 3)
  const l2 = r.stores[0].lines.find((l) => l.item_no === 2); // 1800/400 = 4.5 -> 4 (Math.round: 5)
  assert.equal(l1.packs, 2);
  assert.equal(l1.till_cost, 2);
  assert.equal(l2.packs, 4);
  assert.equal(l2.till_cost, 4);
  assert.equal(r.stores[0].total, 6);
  // 2*400 = 800 < 0.9*1000 -> undersize; 4*400=1600 < 1620 -> undersize
  assert.equal(l1.undersize, true);
  assert.equal(l2.undersize, true);
  assert.equal(l1.oversize, false);
  // unit mode is unaffected by packs
  assert.equal(compute(d, { ...sel, mode: "unit" }).stores[0].lines[0].cost, 2.5);
});

// ---------- v2: oversize / undersize boundaries ----------
test("oversize is strictly > 1.25x wanted; undersize strictly < 0.9x (synthetic boundaries)", () => {
  const d = synth({
    items: [{ no: 1, target_qty: 400 }, { no: 2, target_qty: 400 }, { no: 3, target_qty: 1000 }, { no: 4, target_qty: 1000 }],
    offers: [
      { item_no: 1, pack_qty: 500, price: 1 }, // exactly 1.25x -> not oversize
      { item_no: 2, pack_qty: 520, price: 1 }, // 1.3x -> oversize
      { item_no: 3, pack_qty: 900, price: 1 }, // exactly 0.9x -> not undersize
      { item_no: 4, pack_qty: 880, price: 1 }, // 0.88x -> undersize
    ],
  });
  const r = compute(d, { qty: { 1: 1, 2: 1, 3: 1, 4: 1 }, brand: {}, stores: ["S"], mode: "unit", regular: false, maxStores: 1 });
  const f = (n) => r.stores[0].lines.find((l) => l.item_no === n);
  assert.deepEqual([1, 2, 3, 4].map((n) => [f(n).oversize, f(n).undersize]), [
    [false, false], [true, false], [false, false], [false, true],
  ]);
  // real data: Tesco bananas (1 each, packs 5) is exact
  const real = run({ mode: "unit" });
  assert.equal(line(real, "Tesco", 14).undersize, false);
  assert.equal(line(real, "Tesco", 14).packs, 5);
});

// ---------- v2: store-brand tie-break ----------
test("store-brand ties go value -> own-label -> premium (synthetic)", () => {
  const d = synth({
    items: [{ no: 1, target_qty: 1 }, { no: 2, target_qty: 1 }],
    offers: [
      { item_no: 1, tier: "premium own-label", pack_qty: 1, price: 1 },
      { item_no: 1, tier: "own-label", pack_qty: 1, price: 1 },
      { item_no: 1, tier: "value own-label", pack_qty: 1, price: 1 },
      { item_no: 2, tier: "premium own-label", pack_qty: 1, price: 1 },
      { item_no: 2, tier: "own-label", pack_qty: 1, price: 1 },
    ],
  });
  const r = compute(d, { qty: { 1: 1, 2: 1 }, brand: {}, stores: ["S"], mode: "till", regular: false, maxStores: 1 });
  assert.equal(r.stores[0].lines.find((l) => l.item_no === 1).tier, "value own-label");
  assert.equal(r.stores[0].lines.find((l) => l.item_no === 2).tier, "own-label");
});

// ---------- v3: voucher eligibility judged on the till subtotal, in both modes ----------
test("voucher eligibility uses the till subtotal even in unit mode (real Dunnes baskets)", () => {
  const sel = { brand: {}, stores: ["Dunnes"], mode: "unit", regular: true, maxStores: 1 };
  // unit subtotal >= 25 but till only 24.88 -> NO voucher (the old rule would give one)
  const a = compute(data, { ...sel, qty: { 1: 2, 3: 2, 5: 2, 9: 2 } });
  const da = a.stores[0];
  assert.equal(da.subtotal, 26.05);
  assert.equal(da.lines.reduce((x, l) => x + toCents(l.till_cost), 0), 2488);
  assert.equal(da.voucher, 0);
  assert.equal(da.total, 26.05);
  assert.deepEqual(a.mix.vouchers, {});
  // unit subtotal < 25 but till 25.28 -> voucher applies, taken off the unit-mode total
  const b = compute(data, { ...sel, qty: { 1: 2, 3: 2, 5: 2, 10: 2 } });
  const db = b.stores[0];
  assert.equal(db.subtotal, 24.73);
  assert.equal(db.lines.reduce((x, l) => x + toCents(l.till_cost), 0), 2528);
  assert.equal(db.voucher, 5);
  assert.equal(db.total, 19.73);
  assert.deepEqual(b.mix.vouchers, { Dunnes: 5 });
  assert.equal(b.mix.total, 19.73);
  // swap uses the same rule on each side
  const sw = b.swap[0];
  assert.equal(sw.store_brand_voucher, 5);
  assert.equal(sw.store_brand_total, 19.73);
  const swA = a.swap[0];
  assert.equal(swA.store_brand_voucher, 0);
});
