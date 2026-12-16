# Student Basket Checker

A small student prototype: tick a 14-item grocery list and see the cheapest single shop, the cheapest mix of shops, and how much store brands save, across Aldi, Tesco, SuperValu and Dunnes in Ireland.

- Prices were read from each shop's own website on 16 Dec 2026 (shelf prices, plus loyalty-card and sale prices as an option). Lidl is not included because it does not publish regular prices online.
- No store pays to appear. The "sponsored" card is a labelled demo, off by default.
- Plain HTML/CSS/JavaScript, no tracking, no external requests.

Rebuild the data: `python3 -I data/build_dataset.py && python3 -I scripts/export_site_data.py`
Run the tests: `node --test`
Run locally: `python3 -m http.server -d docs 8765`

Not affiliated with any retailer.
