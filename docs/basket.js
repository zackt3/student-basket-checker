// basket.js — pure price-comparison logic for the Student Basket Checker.
// No DOM, no fetch, no globals, no dependencies. Reproduces data/build_dataset.py to the cent.
// Tests: node --test   (from the repo root)
//
// Exports
//   compute(data, sel) -> Result            the whole comparison (see dev/SITE_CONTRACT.md)
//   pyRound(x, ndigits = 0) -> number       Python's round(): correctly rounded, exact ties go half-to-even
//   toCents(x) -> integer                   pyRound(x, 2) as integer cents
//   formatEuro(x) -> string                 "€12.34" (negative: "−€1.20"); null/undefined -> "—"
//   STORE_BRAND_TIERS                       ["value own-label", "own-label", "premium own-label"]
//
// Money handling (the contract lets us choose; this is the choice):
//   every line cost is rounded to 2 dp (Python round) and held as integer cents; totals are sums of
//   line cents, vouchers are applied on those cents, and all comparisons use integer cents.
//   Euro values in the Result are cents / 100 (safe to display with toFixed(2) / formatEuro).
//
// Result (beyond the contract, documented here):
//   stores[]: one entry per data.stores store (all of them, so the UI can list every shop).
//     excluded reasons, in priority order:
//       "Not one of your shops"           store not in sel.stores
//       data.notes.aldi_branded           Aldi, when any wanted item has brand=true
//       "No price here for: A, B"         store has no usable offer for some wanted item
//     total/subtotal are null when the store is incomplete or is Aldi excluded for brands
//     (a store-brand-only Aldi total next to branded baskets would mislead); otherwise they are
//     computed even if excluded (e.g. "Not one of your shops").
//     Extra field: missing: [item_no] (wanted items the store cannot supply).
//   swap[]: stores in sel.stores except Aldi that can supply every wanted item. Ignores sel.brand
//     (it is always "all big brands" vs "all store brand"). Vouchers (regular mode) are applied to
//     both totals, as build_dataset.py does; extra fields branded_voucher, store_brand_voucher.
//   No wanted items -> every store total 0, best null, mix null, swap [] and empty: true.
//   Vouchers (contract v3): eligibility is judged on the till subtotal (packs x price used) of
//     the lines actually chosen, in both modes; the euros taken off are applied to the
//     current-mode total. (build_dataset.py judges on its own cheapest-at-till picks; identical
//     on the acceptance data.)
//   mix also has vouchers: {store: euros off} ({} when none) and voucher_total (euros).
//   Line also has undersize: packs*pack_qty < 0.9*target_qty*qty (till pack count).
//   Effective brand rule: sel.brand[item] is ignored for items with no "branded" offer in data
//     (does not exclude Aldi, lines not flagged brand_unavailable).

export const STORE_BRAND_TIERS = ["value own-label", "own-label", "premium own-label"];
const BRANDED = "branded";
const ALDI = "Aldi";
const NOT_SELECTED = "Not one of your shops";

// ---------- rounding helpers ----------

function roundHalfEven(v) {
  const f = Math.floor(v);
  const d = v - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** Python round(x, n). For n = 2 an exact binary tie only happens when x*8 is an odd integer. */
export function pyRound(x, ndigits = 0) {
  if (!Number.isFinite(x)) return x;
  if (ndigits === 0) return roundHalfEven(x);
  // toFixed rounds the exact binary value correctly (as Python does) except on an exact tie,
  // where it rounds away from zero. Detect an exact tie from the long exact expansion.
  const s = Math.abs(x).toFixed(ndigits + 20);
  const tail = s.slice(s.indexOf(".") + 1 + ndigits);
  if (/^50*$/.test(tail)) {
    const scale = 10 ** ndigits;
    return roundHalfEven(x * scale) / scale; // x*scale is exact here (x = k + 0.5 at that scale)
  }
  return Number(x.toFixed(ndigits));
}

export function toCents(x) {
  return Math.round(pyRound(x, 2) * 100);
}

export function formatEuro(x) {
  if (x === null || x === undefined || Number.isNaN(x)) return "—";
  const c = Math.round(x * 100);
  const s = "€" + (Math.abs(c) / 100).toFixed(2);
  return c < 0 ? "−" + s : s;
}

// ---------- core ----------

function priceUsed(offer, regular) {
  const promo = regular && offer.promo_price !== null && offer.promo_price !== undefined;
  return { price: promo ? offer.promo_price : offer.price, promo };
}

function makeLine(offer, item, qty, mode, regular, brandUnavailable) {
  const { price, promo } = priceUsed(offer, regular);
  const packs = Math.max(1, roundHalfEven((item.target_qty * qty) / offer.pack_qty));
  // Same float operation order as build_dataset.py norm(): price / qty * target (then * n).
  const unitC = toCents(price / offer.pack_qty * item.target_qty * qty);
  const tillC = toCents(packs * price);
  const costC = mode === "unit" ? unitC : tillC;
  return {
    item_no: item.no,
    item: item.name,
    product: offer.product,
    tier: offer.tier,
    store: offer.store,
    qty,
    packs,
    pack_qty: offer.pack_qty,
    unit: item.unit,
    price_used: price,
    promo_used: promo,
    till_cost: tillC / 100,
    unit_cost: unitC / 100,
    cost: costC / 100,
    oversize: packs * offer.pack_qty > 1.25 * item.target_qty * qty,
    undersize: packs * offer.pack_qty < 0.9 * item.target_qty * qty,
    brand_unavailable: brandUnavailable,
    source_url: offer.source_url,
    _c: costC,
    _t: tillC,
  };
}

function strip(line) {
  if (!line) return line;
  const { _c, _t, ...rest } = line;
  return rest;
}

export function compute(data, sel = {}) {
  const mode = sel.mode === "unit" ? "unit" : "till";
  const regular = !!sel.regular;
  const allStores = data.stores || [];
  const storeOrder = new Map(allStores.map((s, i) => [s, i]));
  const allowed = new Set((sel.stores || []).filter((s) => storeOrder.has(s)));
  const maxStores = Math.max(1, Math.min(4, Math.floor(Number(sel.maxStores) || 1)));
  const qtyMap = sel.qty || {};
  const brandMap = sel.brand || {};

  // Offer index: store -> item_no -> tier -> offer
  const idx = new Map();
  const brandable = new Set(); // items with a branded offer at some store
  for (const o of data.offers || []) {
    if (!(o.pack_qty > 0) || typeof o.price !== "number") continue;
    if (!idx.has(o.store)) idx.set(o.store, new Map());
    const byItem = idx.get(o.store);
    if (!byItem.has(o.item_no)) byItem.set(o.item_no, new Map());
    byItem.get(o.item_no).set(o.tier, o);
    if (o.tier === BRANDED) brandable.add(o.item_no);
  }

  // Wanted items, in data.items order; unknown item numbers in sel are ignored.
  // Effective brand rule: the toggle only counts for items sold as a big brand somewhere.
  const wanted = [];
  for (const item of data.items || []) {
    const q = Math.floor(Number(qtyMap[item.no]));
    if (Number.isFinite(q) && q >= 1) {
      wanted.push({ item, qty: q, brand: !!brandMap[item.no] && brandable.has(item.no) });
    }
  }
  const anyBrand = wanted.some((w) => w.brand);
  const offerFor = (store, itemNo, tier) => idx.get(store)?.get(itemNo)?.get(tier) || null;

  // Cheapest store-brand line in the current mode (ties -> value, own-label, premium).
  function storeBrandLine(store, w, brandUnavailable) {
    let best = null;
    for (const tier of STORE_BRAND_TIERS) {
      const o = offerFor(store, w.item.no, tier);
      if (!o) continue;
      const line = makeLine(o, w.item, w.qty, mode, regular, brandUnavailable);
      if (!best || line._c < best._c) best = line;
    }
    return best;
  }
  function brandedLine(store, w) {
    const o = offerFor(store, w.item.no, BRANDED);
    return o ? makeLine(o, w.item, w.qty, mode, regular, false) : null;
  }
  // The line the user's choices produce for this item at this store (null = not available).
  function chosenLine(store, w) {
    if (w.brand) return brandedLine(store, w) || storeBrandLine(store, w, true);
    return storeBrandLine(store, w, false);
  }

  const vouchers = data.vouchers || {};
  const voucherC = new Map(
    Object.entries(vouchers).map(([st, v]) => [st, { min: toCents(v.min_spend), off: toCents(v.off) }]),
  );
  // Eligibility is judged on the TILL subtotal (real money spent) in both modes (contract v3).
  function voucherCents(store, tillSubtotalC) {
    const v = voucherC.get(store);
    if (!regular || !v) return 0;
    return tillSubtotalC >= v.min ? v.off : 0;
  }

  // Per-store lines (shared by single-store ranking and the mix).
  const linesByStore = new Map();
  for (const s of allStores) linesByStore.set(s, wanted.map((w) => chosenLine(s, w)));

  // ---- single stores ----
  const storeRows = allStores.map((store) => {
    const lines = linesByStore.get(store);
    const missing = wanted.filter((w, i) => !lines[i]).map((w) => w.item.no);
    const brandExcluded = store === ALDI && anyBrand;
    let excluded = false;
    if (!allowed.has(store)) excluded = NOT_SELECTED;
    else if (brandExcluded) excluded = (data.notes && data.notes.aldi_branded) || "Aldi stocks few big brands.";
    else if (missing.length) {
      const names = wanted.filter((w) => missing.includes(w.item.no)).map((w) => w.item.name);
      excluded = "No price here for: " + names.join(", ");
    }
    let subtotalC = null, vC = 0, totalC = null;
    if (!missing.length && !brandExcluded) {
      subtotalC = lines.reduce((a, l) => a + l._c, 0);
      vC = voucherCents(store, lines.reduce((a, l) => a + l._t, 0));
      totalC = subtotalC - vC;
    }
    return {
      store,
      total: totalC === null ? null : totalC / 100,
      subtotal: subtotalC === null ? null : subtotalC / 100,
      voucher: vC / 100,
      lines: lines.filter(Boolean).map(strip),
      excluded,
      missing,
      _t: totalC,
    };
  });
  storeRows.sort((a, b) => {
    const ea = a.excluded ? 1 : 0, eb = b.excluded ? 1 : 0;
    if (ea !== eb) return ea - eb;
    if (!ea && a._t !== b._t) return a._t - b._t;
    return storeOrder.get(a.store) - storeOrder.get(b.store);
  });
  const empty = wanted.length === 0;
  const firstIn = storeRows.find((r) => !r.excluded);
  const best = !empty && firstIn ? { store: firstIn.store, total: firstIn.total } : null;

  // ---- mix ----
  // Exact search: every subset of eligible stores (size <= maxStores). Without a voucher store
  // (or not regular) the per-item cheapest assignment is optimal for that subset. With voucher
  // store(s) every item is tried at each voucher store and at its cheapest other member,
  // i.e. 2^n assignments for one voucher store (n <= 14).
  // Ranking key: total, then fewer stores used, then used stores in data.stores order; within
  // a subset the per-item cheapest assignment is evaluated first and only replaced by a
  // strictly better key.
  let mix = null;
  const mixStores = allStores.filter((s) => allowed.has(s) && !(s === ALDI && anyBrand));
  const n = wanted.length;
  const keyLess = (a, b) => {
    if (a.totalC !== b.totalC) return a.totalC < b.totalC;
    if (a.used.length !== b.used.length) return a.used.length < b.used.length;
    for (let i = 0; i < a.used.length; i++) {
      const d = storeOrder.get(a.used[i]) - storeOrder.get(b.used[i]);
      if (d !== 0) return d < 0;
    }
    return false;
  };
  function scoreAssignment(lines) {
    const sub = new Map();
    const till = new Map();
    for (const l of lines) {
      sub.set(l.store, (sub.get(l.store) || 0) + l._c);
      till.set(l.store, (till.get(l.store) || 0) + l._t);
    }
    const used = allStores.filter((s) => sub.has(s));
    let totalC = 0;
    const vmap = {};
    for (const s of used) {
      const v = voucherCents(s, till.get(s));
      if (v) vmap[s] = v;
      totalC += sub.get(s) - v;
    }
    return { totalC, used, vmap, lines };
  }
  const cheapestAmong = (stores, i) => {
    let pick = null;
    for (const s of stores) {
      const l = linesByStore.get(s)[i];
      if (l && (!pick || l._c < pick._c)) pick = l; // stores in data.stores order -> earlier wins ties
    }
    return pick;
  };
  if (n && mixStores.length) {
    let bestMix = null;
    const masks = [];
    for (let m = 1; m < 1 << mixStores.length; m++) masks.push(m);
    const pop = (m) => m.toString(2).replace(/0/g, "").length;
    masks.sort((x, y) => pop(x) - pop(y) || x - y);
    for (const mask of masks) {
      const members = mixStores.filter((_, i) => mask & (1 << i));
      if (members.length > maxStores) continue;
      const greedy = [];
      for (let i = 0; i < n; i++) greedy.push(cheapestAmong(members, i));
      if (greedy.some((l) => !l)) continue;
      let cand = scoreAssignment(greedy);
      const vStores = regular ? members.filter((s) => vouchers[s]) : [];
      if (vStores.length) {
        const others = members.filter((s) => !vouchers[s]);
        // options[i] = candidate lines for item i: cheapest other member, then each voucher store
        const options = [];
        for (let i = 0; i < n; i++) {
          const opts = [];
          const a = cheapestAmong(others, i);
          if (a) opts.push(a);
          for (const v of vStores) {
            const d = linesByStore.get(v)[i];
            if (d) opts.push(d);
          }
          options.push(opts);
        }
        const vIdx = new Map(vStores.map((v, k) => [v, k]));
        const vSum = new Array(vStores.length).fill(0);
        const vCnt = new Array(vStores.length).fill(0);
        const vTill = new Array(vStores.length).fill(0); // till cents at each voucher store (threshold)
        const cnt = new Array(allStores.length).fill(0); // lines per store (by data.stores index)
        const ordIdx = new Map(allStores.map((s2, k) => [s2, k]));
        const choice = new Array(n);
        let otherSum = 0;
        const leaf = () => {
          let totalC = otherSum;
          for (let k = 0; k < vStores.length; k++) {
            totalC += vSum[k] - (vCnt[k] ? voucherCents(vStores[k], vTill[k]) : 0);
          }
          if (totalC > cand.totalC) return;
          const used = [];
          for (let k = 0; k < cnt.length; k++) if (cnt[k]) used.push(allStores[k]);
          if (keyLess({ totalC, used }, cand)) cand = scoreAssignment(choice.slice());
        };
        const dfs = (i) => {
          if (i === n) return leaf();
          for (const l of options[i]) {
            choice[i] = l;
            const k = vIdx.get(l.store);
            const o = ordIdx.get(l.store);
            cnt[o]++;
            if (k !== undefined) { vSum[k] += l._c; vTill[k] += l._t; vCnt[k]++; } else otherSum += l._c;
            dfs(i + 1);
            cnt[o]--;
            if (k !== undefined) { vSum[k] -= l._c; vTill[k] -= l._t; vCnt[k]--; } else otherSum -= l._c;
          }
        };
        dfs(0);
      }
      if (!bestMix || keyLess(cand, bestMix)) bestMix = cand;
    }
    if (bestMix) {
      const vouchersOut = {};
      let vTotal = 0;
      for (const [s, c] of Object.entries(bestMix.vmap)) { vouchersOut[s] = c / 100; vTotal += c; }
      mix = {
        stores: bestMix.used,
        total: bestMix.totalC / 100,
        saving_vs_best: best ? Math.round(best.total * 100 - bestMix.totalC) / 100 : null,
        lines: bestMix.lines.map(strip),
        vouchers: vouchersOut,
        voucher_total: vTotal / 100,
      };
    }
  }

  // ---- swap: all big brands vs all store brand, per store ----
  const swap = [];
  if (!empty) {
    for (const store of allStores) {
      if (store === ALDI || !allowed.has(store)) continue;
      const rows = [];
      let ok = true;
      let bC = 0, sC = 0, bT = 0, sT = 0; // current-mode cents; till cents (voucher threshold)
      for (const w of wanted) {
        const sb = storeBrandLine(store, w, false);
        if (!sb) { ok = false; break; }
        const br = brandedLine(store, w);
        const brC = br ? br._c : sb._c;
        bC += brC;
        sC += sb._c;
        bT += br ? br._t : sb._t;
        sT += sb._t;
        rows.push({ item_no: w.item.no, branded: strip(br), store_brand: strip(sb), saving: (brC - sb._c) / 100 });
      }
      if (!ok) continue;
      const bv = voucherCents(store, bT), sv = voucherCents(store, sT);
      swap.push({
        store,
        branded_total: (bC - bv) / 100,
        store_brand_total: (sC - sv) / 100,
        saving: (bC - bv - (sC - sv)) / 100,
        branded_voucher: bv / 100,
        store_brand_voucher: sv / 100,
        lines: rows,
      });
    }
  }

  return {
    stores: storeRows.map(({ _t, ...r }) => r),
    best,
    mix,
    swap,
    empty,
  };
}
