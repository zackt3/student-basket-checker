"""Export data/prices.csv -> docs/data.json for the static website.

Only basket picks (basket_pick == Y) become offers. Run after data/build_dataset.py:
    python3 -I data/build_dataset.py && python3 -I scripts/export_site_data.py
"""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "prices.csv"
OUT = ROOT / "docs" / "data.json"

STORES = ["Aldi", "Tesco", "SuperValu", "Dunnes"]  # display order; Lidl has no online prices
VOUCHERS = {"Dunnes": {"min_spend": 25.00, "off": 5.00,
                       "text": "Spend €25+ and get €5 off your next shop of €25+ (Dunnes VALUEclub)"}}


def num(s):
    return None if s in ("", None) else float(s)


def main():
    with open(SRC, encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    items, offers, missing, seen = {}, [], [], set()
    accessed = rows[0]["accessed"]
    for r in rows:
        if not r["item_no"] or r["item_no"] == "0":
            continue
        n = int(r["item_no"])
        if r["basket_pick"] == "Y":
            key = (r["store"], n, r["tier"])
            if key in seen:
                raise SystemExit(f"duplicate basket pick for {key}")
            seen.add(key)
            items.setdefault(n, {"no": n, "name": r["item"], "spec": r["spec"],
                                 "target_qty": num(r["target_qty"]), "unit": r["pack_unit"]})
            offers.append({
                "store": r["store"], "item_no": n, "tier": r["tier"], "product": r["product"],
                "pack_qty": num(r["pack_qty"]), "price": num(r["price_eur"]),
                "promo_price": num(r["promo_price_eur"]), "promo_text": r["promo"],
                "source_url": r["source_url"], "notes": r["notes"],
            })
        elif r["status"] in ("not stocked", "not found"):
            missing.append({"store": r["store"], "item_no": n, "tier": r["tier"], "product": r["product"]})
    expected = {int(r["item_no"]) for r in rows if r["item_no"] not in ("", "0")}
    lost = expected - set(items)
    if lost:
        raise SystemExit(f"items with no basket pick at any store: {sorted(lost)}")
    data = {
        "accessed": accessed,
        "stores": STORES,
        "items": [items[k] for k in sorted(items)],
        "offers": offers,
        "missing": missing,
        "vouchers": VOUCHERS,
        "notes": {
            "lidl": "Lidl is not included: it does not publish regular shelf prices online, only weekly offers.",
            "aldi_branded": "Aldi stocks very few big brands, so it is only compared on store-brand items.",
        },
    }
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}: {len(data['items'])} items, {len(offers)} offers, {len(missing)} missing")


if __name__ == "__main__":
    main()
