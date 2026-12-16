"""Build the student-basket price dataset (prices.csv) and print basket summaries.

Every price below was read from the store's own website on 2026-12-16. Nothing is estimated.
Tesco and Dunnes block automated fetches (HTTP 403), so all stores were read in a normal
browser session.

Comparison rules
- Each item has ONE standard spec (see ITEMS). A product that does not meet it is not a pick.
- Pack size: the pack closest to the target size; if two are equally close, the cheaper per unit.
  Price is normalised to the target size: price / pack_qty * target_qty ("fair" per-unit view).
- Checkout cost is what you actually pay at the till: packs = max(1, round(target / pack_qty)),
  checkout = packs * pack price. Big packs are NOT discounted to the target size here.
- Tiers: branded, and up to three store-brand tiers per store:
    value own-label   (Tesco: Stockwell & Co / Grower Harvest / Hearty Food Co;
                       Dunnes: My Family Favourites; Aldi: Everyday Essentials)
    own-label         (the store's standard own brand; Aldi's exclusive brands such as Clonbawn, Cucina)
    premium own-label (Tesco Finest, SuperValu Signature Tastes, Dunnes Simply Better,
                       Aldi Specially Selected)
- Shelf price is the headline. promo_price_eur holds the lowest single-unit price a free loyalty
  member pays today (Tesco Clubcard Price, SuperValu Real Rewards Price, or an open-to-all
  temporary price cut). Multibuys ("2 for €5", "3 for 2") are never used.
"""
import csv
from pathlib import Path

ACCESSED = "2026-12-16"
OUT = Path(__file__).parent

ITEMS = {  # item_no: (name, standard spec, target_qty, unit)
    1: ("Milk", "Fresh whole milk", 2, "L"),
    2: ("White sliced pan", "White sliced pan", 800, "g"),
    3: ("Free range eggs", "Free range eggs, medium", 6, "each"),
    4: ("Butter", "Salted Irish creamery butter", 227, "g"),
    5: ("Cheddar", "Mature (or stronger) white cheddar block", 200, "g"),
    6: ("Pasta", "Dried short pasta, e.g. penne (not wholewheat/fresh/gluten-free)", 500, "g"),
    7: ("Pasta sauce", "Bolognese pasta sauce, jar", 450, "g"),
    8: ("Rice", "Long grain white rice (easy cook ok)", 1000, "g"),
    9: ("Chicken fillets", "Fresh chicken breast fillets", 500, "g"),
    10: ("Beef mince", "Lean beef mince, 10% fat or less", 500, "g"),
    11: ("Porridge oats", "Plain porridge oats", 1000, "g"),
    12: ("Baked beans", "Baked beans in tomato sauce", 400, "g"),
    13: ("Tea bags", "Black tea bags", 80, "bags"),
    14: ("Bananas", "Bananas, non-organic", 5, "each"),
}

STORE_BRAND_TIERS = ("value own-label", "own-label", "premium own-label")
VOUCHERS = {"Dunnes": (25.00, 5.00)}  # store: (min spend, € off next shop) — see HANDOFF.md for terms

SV = "https://shop.supervalu.ie/sm/delivery/rsid/5550/results?q="
A = "https://www.aldi.ie/results?q="
T = "https://www.tesco.ie/shop/en-IE/search?query="
D = "https://www.dunnesstoresgrocery.com/sm/delivery/rsid/258/results?q="

V, O, P, B = "value own-label", "own-label", "premium own-label", "branded"
Y = "Y"

# store, item, tier, product, pack_qty, shelf_price, promo_price, promo_text, url, status, pick, note
ROWS = [
    # ---------------- SuperValu (standard + Signature Tastes; no value range found) ----------------
    ("SuperValu", 1, B, "Avonmore Fresh Milk 2 L", 2, 2.69, None, "", SV + "avonmore%20milk", "found", Y, ""),
    ("SuperValu", 1, O, "SuperValu Fresh Irish Whole Milk 2 L", 2, 2.25, None, "", SV + "supervalu%20milk", "found", Y, ""),
    ("SuperValu", 2, B, "Brennans Sliced White Pan 800 g", 800, 2.19, None, "", SV + "white%20bread", "found", Y, ""),
    ("SuperValu", 2, O, "SuperValu White Sliced Pan 800 g", 800, 0.85, None, "", SV + "white%20bread", "found", Y, ""),
    ("SuperValu", 3, O, "SuperValu Free Range Medium Eggs 6", 6, 2.25, None, "", SV + "free%20range%20eggs", "found", Y, "No branded eggs; branded basket uses store brand"),
    ("SuperValu", 3, P, "SuperValu Signature Tastes Free Range Corn Fed Eggs 6", 6, 2.45, None, "", SV + "free%20range%20eggs", "found", Y, ""),
    ("SuperValu", 4, B, "Kerrygold Creamery Butter 227 g", 227, 2.99, None, "", SV + "butter", "found", Y, ""),
    ("SuperValu", 4, O, "SuperValu Irish Creamery Butter 227 g", 227, 1.99, None, "", SV + "butter", "found", Y, ""),
    ("SuperValu", 4, P, "Signature Tastes butter", None, None, None, "", SV + "signature%20tastes%20butter", "not stocked", "", ""),
    ("SuperValu", 5, B, "Kerrygold Dubliner Signature White Cheddar 200 g", 200, 3.99, None, "", SV + "dubliner", "found", Y, ""),
    ("SuperValu", 5, O, "SuperValu Mature White Cheddar 200 g", 200, 1.69, None, "", SV + "mature%20white%20cheddar", "found", Y, ""),
    ("SuperValu", 5, P, "SuperValu Signature Tastes Vintage Irish White Cheddar 200 g", 200, 2.40, None, "", SV + "signature%20tastes%20cheddar", "found", Y, ""),
    ("SuperValu", 6, B, "Barilla Penne Rigate 500 g", 500, 2.50, None, "", SV + "barilla%20penne", "found", Y, ""),
    ("SuperValu", 6, O, "SuperValu Penne 1 kg", 1000, 1.45, None, "", SV + "penne", "found", Y, "Only standard dried penne; 500 g packs are wholewheat/organic/free-from"),
    ("SuperValu", 6, P, "SuperValu Signature Tastes Penne Rigate Pasta 500 g", 500, 1.65, None, "", SV + "penne", "found", Y, ""),
    ("SuperValu", 7, B, "Dolmio Original Bolognese Sauce 450 g", 450, 3.50, None, "2 for €5 multibuy (not used)", SV + "dolmio", "found", Y, ""),
    ("SuperValu", 7, O, "SuperValu bolognese sauce", None, None, None, "", SV + "bolognese", "not stocked", "", "No standard own-label bolognese jar"),
    ("SuperValu", 7, P, "SuperValu Signature Tastes Traditional Bolognese Pasta Sauce 350 g", 350, 2.19, None, "", SV + "bolognese", "found", Y, ""),
    ("SuperValu", 8, B, "Tilda Everyday Long Grain 1 kg", 1000, 4.50, None, "", SV + "tilda", "found", Y, ""),
    ("SuperValu", 8, O, "SuperValu Easy Cook Long Grain Rice 1 kg", 1000, 1.50, None, "", SV + "long%20grain%20rice", "found", Y, ""),
    ("SuperValu", 9, O, "SuperValu Fresh Irish Chicken Fillets 500 g", 500, 5.89, None, "", SV + "chicken%20fillets", "found", Y, "No branded option"),
    ("SuperValu", 9, P, "SuperValu Signature Tastes Irish Corn Fed Chicken Breast Fillets 375 g", 375, 7.39, None, "", SV + "chicken%20fillets", "found", Y, ""),
    ("SuperValu", 10, O, "SuperValu Irish Round Beef Steak Mince 454 g (<10% fat)", 454, 4.49, None, "", SV + "round%20steak%20mince", "found", Y, "Fat <10% confirmed on product page"),
    ("SuperValu", 10, P, "SuperValu Signature Taste Hereford Round Steak Mince 400 g (<10% fat)", 400, 5.35, None, "", SV + "round%20steak%20mince", "found", Y, ""),
    ("SuperValu", 11, B, "Flahavan's Porridge Oats 1 kg", 1000, 2.75, None, "", SV + "porridge%20oats", "found", Y, ""),
    ("SuperValu", 11, O, "SuperValu Porridge Oats 1 kg", 1000, 0.86, None, "", SV + "porridge%20oats", "found", Y, ""),
    ("SuperValu", 12, B, "Heinz Baked Beans 415 g", 415, 1.89, None, "", SV + "baked%20beans", "found", Y, ""),
    ("SuperValu", 12, O, "SuperValu Baked Beans 420 g", 420, 0.55, None, "", SV + "baked%20beans", "found", Y, ""),
    ("SuperValu", 13, B, "Barry's Gold Blend Tea 80 Bags", 80, 4.09, None, "", SV + "tea%2080", "found", Y, ""),
    ("SuperValu", 13, O, "SuperValu Gold Blend Tea 80 Bags", 80, 1.79, None, "", SV + "tea%2080", "found", Y, ""),
    ("SuperValu", 14, O, "Fyffes Premium Bananas 5 pack", 5, 1.99, None, "", SV + "bananas", "found", Y, "Only non-organic 5-pack; treated as store-brand"),
    # ---------------- Aldi (Everyday Essentials / exclusive brands / Specially Selected) ----------------
    ("Aldi", 1, O, "Clonbawn Fresh Milk 2 L", 2, 2.25, None, "", A + "milk%202l", "found", Y, ""),
    ("Aldi", 1, B, "Avonmore milk", None, None, None, "", A + "milk%202l", "not stocked", "", ""),
    ("Aldi", 2, O, "Ballymore Crust Fresh White Sliced Bread 800 g", 800, 0.85, None, "", A + "white%20bread", "found", Y, ""),
    ("Aldi", 2, B, "Brennans Premium White Family Pan 800 g", 800, 2.19, None, "", A + "white%20bread", "found", "", "Aldi branded basket not computed (too few brands)"),
    ("Aldi", 3, O, "Healy's Farm Medium Free Range Eggs 6", 6, 2.25, None, "", A + "free%20range%20eggs", "found", Y, ""),
    ("Aldi", 3, P, "Specially Selected Irish Free Range Corn Fed Hen Eggs 6", 6, 2.45, None, "", A + "free%20range%20eggs", "found", Y, ""),
    ("Aldi", 4, O, "Kilkeely Gold Creamery Butter 227 g", 227, 1.99, None, "", A + "butter", "found", Y, ""),
    ("Aldi", 4, B, "Kerrygold Irish Creamery Butter 454 g", 454, 4.99, None, "", A + "butter", "found", "", "Only 454 g"),
    ("Aldi", 5, O, "Ardagh Mature Cheddar Block 200 g", 200, 1.55, None, "", A + "mature%20white%20cheddar", "found", Y, "White (red version listed separately)"),
    ("Aldi", 5, P, "Specially Selected Irish Vintage White Cheddar 250 g", 250, 2.39, None, "", A + "specially%20selected%20cheddar", "found", Y, ""),
    ("Aldi", 6, V, "Everyday Essentials Penne Pasta 500 g", 500, 0.59, None, "", A + "penne", "found", Y, ""),
    ("Aldi", 6, O, "Cucina Penne Pasta 500 g", 500, 1.35, None, "", A + "penne", "found", Y, ""),
    ("Aldi", 6, P, "Specially Selected Rigatoni Gragnano 500 g", 500, 1.39, None, "", A + "specially%20selected%20pasta", "found", Y, "Rigatoni (no Specially Selected penne)"),
    ("Aldi", 7, O, "Cucina Bolognese Pasta Sauce 500 g", 500, 0.95, None, "", A + "bolognese%20sauce", "found", Y, ""),
    ("Aldi", 7, P, "Specially Selected Classic Bolognese Pasta Sauce 350 g", 350, 1.99, None, "", A + "bolognese%20sauce", "found", Y, ""),
    ("Aldi", 7, B, "Dolmio Bolognese Smooth", None, 2.49, None, "", A + "bolognese%20sauce", "found", "", "Pack size not shown"),
    ("Aldi", 8, O, "Worldwide Foods Easy Cook Long Grain Rice 1 kg", 1000, 1.19, None, "", A + "long%20grain%20rice", "found", Y, ""),
    ("Aldi", 9, V, "Everyday Essentials Chicken Breast Fillets 1 kg", 1000, 6.49, None, "", A + "chicken%20breast%20fillets", "found", Y, "Only size in this tier"),
    ("Aldi", 9, O, "Butchers Selection Irish Chicken Breast Fillets 500 g", 500, 5.89, None, "", A + "chicken%20breast%20fillets", "found", Y, ""),
    ("Aldi", 10, O, "Butchers Selection Irish Lean Steak Mince 5% Fat 500 g", 500, 5.49, None, "", A + "beef%20mince", "found", Y, ""),
    ("Aldi", 10, P, "Specially Selected Irish Black Angus 5% Fat Lean Beef Steak Mince 454 g", 454, 5.79, None, "", A + "beef%20mince", "found", Y, ""),
    ("Aldi", 11, V, "Everyday Essentials Porridge Oats 1 kg", 1000, 0.85, None, "", A + "porridge%20oats", "found", Y, ""),
    ("Aldi", 11, O, "Kavanagh's Original Irish Porridge Oats 1.5 kg", 1500, 1.39, None, "", A + "porridge%20oats", "found", Y, ""),
    ("Aldi", 11, B, "Flahavan's Porridge Oats", None, None, None, "", A + "porridge%20oats", "not stocked", "", "No Flahavan's in porridge oats search"),
    ("Aldi", 12, O, "Bramwells No Added Sugar Baked Beans 420 g", 420, 0.55, None, "", A + "baked%20beans", "found", Y, "Only own-label beans listed"),
    ("Aldi", 12, B, "Heinz Baked Beans", None, None, None, "", A + "baked%20beans", "not stocked", "", ""),
    ("Aldi", 13, O, "Diplomat Gold Label Tea Bags 80", 80, 1.45, None, "", A + "tea%20bags", "found", Y, ""),
    ("Aldi", 13, B, "Barry's Gold Tea 80", 80, 4.09, None, "", A + "tea%20bags", "found", "", ""),
    ("Aldi", 14, O, "Nature's Pick Bananas 6 pack", 6, 2.49, None, "", A + "bananas", "found", Y, ""),
    # ---------------- Tesco (Stockwell/Grower Harvest/Hearty Food Co / Tesco / Finest) ----------------
    ("Tesco", 1, B, "Avonmore Fresh Whole Milk 2 L", 2, 2.69, None, "", T + "avonmore%20milk%202l", "found", Y, ""),
    ("Tesco", 1, O, "Tesco Fresh Milk 2 L", 2, 2.25, None, "", T + "tesco%20whole%20milk%202%20litre", "found", Y, ""),
    ("Tesco", 2, B, "Brennans Family Pan Premium White Sliced Bread 800 g", 800, 2.19, None, "", T + "brennans%20white%20pan%20800g", "found", Y, ""),
    ("Tesco", 2, O, "Tesco Medium Sliced White Bread 800 g", 800, 0.85, None, "", T + "tesco%20sliced%20white%20bread", "found", Y, ""),
    ("Tesco", 3, O, "Tesco Free Range Eggs Medium 6", 6, 2.25, None, "", T + "free%20range%20eggs%206", "found", Y, "Branded basket uses store brand (as SuperValu)"),
    ("Tesco", 3, P, "Tesco Finest 6 Corn Fed Eggs Mixed Weight", 6, 2.79, None, "3 for €6 Clubcard multibuy (not used)", T + "tesco%20finest%20eggs", "found", Y, ""),
    ("Tesco", 4, B, "Kerrygold Butter 227 g", 227, 2.99, None, "", T + "kerrygold%20butter%20227g", "found", Y, ""),
    ("Tesco", 4, O, "Tesco Irish Creamery Butter 227 g", 227, 1.99, None, "", T + "tesco%20irish%20butter%20227g", "found", Y, ""),
    ("Tesco", 5, B, "Kerrygold Dubliner Vintage Block 200 g", 200, 4.25, 3.00, "Clubcard Price", T + "dubliner%20cheddar%20200g", "found", Y, "Dubliner Signature not listed"),
    ("Tesco", 5, O, "Tesco Cheddar Mature White 200 g", 200, 1.60, None, "", T + "tesco%20mature%20white%20cheddar%20200g", "found", Y, ""),
    ("Tesco", 5, P, "Tesco Finest Vintage Irish White Cheddar 200 g", 200, 2.99, None, "3 for 2 (not used)", T + "tesco%20mature%20white%20cheddar%20200g", "found", Y, ""),
    ("Tesco", 6, B, "Barilla Penne Rigate 500 g", 500, 2.50, 1.85, "Clubcard Price", T + "barilla%20penne%20500g", "found", Y, ""),
    ("Tesco", 6, V, "Hearty Food Co. Penne Pasta 500 g", 500, 0.59, None, "", T + "hearty%20food%20co", "found", Y, ""),
    ("Tesco", 6, O, "Tesco Penne Pasta Quills 500 g", 500, 0.75, None, "", T + "tesco%20penne%20pasta", "found", Y, ""),
    ("Tesco", 6, P, "Tesco Finest Penne Rigate 500 g", 500, 2.30, None, "3 for 2 (not used)", T + "tesco%20penne%20pasta", "found", Y, ""),
    ("Tesco", 7, B, "Dolmio Bolognese Original Red Pasta Sauce 450 g", 450, 3.50, None, "2 for €5 Clubcard multibuy (not used)", T + "dolmio%20bolognese%20450g", "found", Y, ""),
    ("Tesco", 7, O, "Tesco Bolognese Pasta Sauce Jar 500 g", 500, 0.89, None, "", T + "tesco%20bolognese%20pasta%20sauce", "found", Y, ""),
    ("Tesco", 7, P, "Tesco Finest Bolognese Pasta Sauce 340 g", 340, 2.30, None, "3 for 2 (not used)", T + "tesco%20bolognese%20pasta%20sauce", "found", Y, ""),
    ("Tesco", 8, B, "Ben's Original Long Grain Rice 1 kg", 1000, 5.50, None, "", T + "long%20grain%20rice%201kg", "found", Y, "Tilda long grain not stocked"),
    ("Tesco", 8, V, "Grower Harvest Long Grain Rice 1 kg", 1000, 1.19, None, "", T + "long%20grain%20rice%201kg", "found", Y, ""),
    ("Tesco", 8, O, "Tesco Easy Cook Long Grain Rice 1 kg", 1000, 1.35, None, "", T + "long%20grain%20rice%201kg", "found", Y, ""),
    ("Tesco", 9, O, "Tesco Irish Chicken Breast Fillets 500 g", 500, 6.49, None, "", T + "tesco%20chicken%20fillets%20500g", "found", Y, "No branded or Finest fillets found"),
    ("Tesco", 10, O, "Tesco Irish Beef Steak Mince 10% Fat 450 g", 450, 5.50, None, "", T + "irish%20beef%20mince", "found", Y, ""),
    ("Tesco", 10, P, "Tesco Finest Certified Irish Angus Lean Beef Steak Mince 450 g", 450, 6.25, 5.25, "Clubcard Price", T + "irish%20beef%20mince", "found", Y, "'Lean'; exact fat % not shown"),
    ("Tesco", 11, O, "Tesco Porridge Oats 1.5 kg", 1500, 1.45, None, "", T + "tesco%20porridge%20oats", "found", Y, "500 g and 1.5 kg equally close; cheaper per kg used"),
    ("Tesco", 11, B, "Flahavan's Porridge Oats 1 kg", None, None, None, "", T + "flahavans%20porridge%20oats", "not stocked", "", "Branded basket falls back to store brand"),
    ("Tesco", 12, B, "Heinz Beans in Tomato Sauce 415 g", 415, 1.90, None, "2 for €3 Clubcard multibuy (not used)", T + "baked%20beans", "found", Y, ""),
    ("Tesco", 12, V, "Stockwell & Co Baked Beans In Tomato Sauce 420 g", 420, 0.29, None, "", T + "baked%20beans", "found", Y, ""),
    ("Tesco", 12, O, "Tesco Baked Beans In Tomato Sauce 420 g", 420, 0.55, None, "", T + "baked%20beans", "found", Y, ""),
    ("Tesco", 13, B, "Barry's Tea Gold Blend 80 Teabags", 80, 4.09, None, "", T + "barrys%20gold%20blend%2080", "found", Y, ""),
    ("Tesco", 13, O, "Tesco Gold Blend 80 Teabags", 80, 1.79, None, "", T + "tesco%20tea%20bags%2080", "found", Y, ""),
    ("Tesco", 13, P, "Tesco Finest Tea Bags 40 Pack", 40, 2.05, None, "3 for 2 (not used)", T + "tesco%20finest%20tea", "found", Y, "40 pack closest to 80 (160 pack €5.80)"),
    ("Tesco", 14, O, "Tesco Bananas Loose (each)", 1, 0.33, None, "", T + "bananas", "found", Y, "Per banana x 5"),
    # ---------------- Dunnes (My Family Favourites / Dunnes Stores / Simply Better) ----------------
    ("Dunnes", 1, B, "Avonmore Fresh Milk 2 L", 2, 2.69, None, "", D + "avonmore%20milk%202l", "found", Y, ""),
    ("Dunnes", 1, O, "Dunnes Stores Irish Whole Milk 2 L", 2, 2.25, None, "", D + "dunnes%20stores%20milk", "found", Y, ""),
    ("Dunnes", 1, P, "Dunnes Stores Simply Better Organic Irish A2A2 Whole Milk 1 L", 1, 2.39, None, "", D + "simply%20better%20milk", "found", Y, "Organic A2"),
    ("Dunnes", 2, B, "Brennans Family Pan Premium White Bread 800 g", 800, 2.19, None, "", D + "white%20sliced%20pan%20800g", "found", Y, ""),
    ("Dunnes", 2, O, "Dunnes Stores White Sliced Pan 800 g", 800, 0.85, None, "", D + "white%20sliced%20pan%20800g", "found", Y, ""),
    ("Dunnes", 2, P, "Dunnes Stores Simply Better Handmade White Sliced Bread 400 g", 400, 1.29, None, "", D + "simply%20better%20bread", "found", Y, ""),
    ("Dunnes", 3, O, "Dunnes Stores 6 Irish Free Range Eggs Medium", 6, 2.25, None, "", D + "free%20range%20eggs%206", "found", Y, "Branded basket uses store brand (as SuperValu)"),
    ("Dunnes", 3, P, "Dunnes Stores Simply Better 6 Irish Free Range Corn Fed Large Eggs", 6, 2.79, None, "Buy 2 for €5 (not used)", D + "simply%20better%20eggs", "found", Y, ""),
    ("Dunnes", 4, B, "Kerrygold Irish Creamery Butter 227 g", 227, 2.99, None, "", D + "butter%20227g", "found", Y, ""),
    ("Dunnes", 4, V, "Dunnes Stores My Family Favourites Irish Creamery Butter 227 g", 227, 1.99, None, "", D + "my%20family%20favourites", "found", Y, ""),
    ("Dunnes", 4, P, "Dunnes Stores Simply Better Abernethy Sea Salted Butter 125 g", 125, 3.99, None, "", D + "simply%20better%20butter", "found", Y, "Artisan butter"),
    ("Dunnes", 5, B, "Kerrygold Dubliner Signature 200 g", 200, 3.99, None, "", D + "dubliner", "found", Y, ""),
    ("Dunnes", 5, V, "Dunnes Stores My Family Favourites Irish Mature White Cheddar 480 g", 480, 3.30, None, "", D + "dunnes%20stores%20mature%20white%20cheddar", "found", Y, "Only block size"),
    ("Dunnes", 5, P, "Dunnes Stores Simply Better Extra Mature Drinagh Cheddar 200 g", 200, 3.49, None, "Buy 2 for €6 (not used)", D + "simply%20better%20cheddar", "found", Y, ""),
    ("Dunnes", 6, B, "Barilla Pasta Penne Rigate 500 g", 500, 2.50, 1.87, "Sale to 28 Dec", D + "barilla%20penne", "found", Y, ""),
    ("Dunnes", 6, O, "Dunnes Stores Penne 500 g", 500, 1.49, None, "", D + "penne", "found", Y, ""),
    ("Dunnes", 6, P, "Dunnes Stores Simply Better Bronze Die Penne Rigate 500 g", 500, 2.79, None, "Buy 2 for €5 (not used)", D + "simply%20better%20rice", "found", Y, ""),
    ("Dunnes", 7, B, "Dolmio Bolognese Original Pasta Sauce 450 g", 450, 3.50, 3.00, "Sale to 28 Dec", D + "bolognese%20sauce", "found", Y, ""),
    ("Dunnes", 7, O, "Dunnes Stores Bolognese Pasta Sauce 460 g", 460, 1.79, None, "", D + "dunnes%20stores%20pasta%20sauce", "found", Y, ""),
    ("Dunnes", 7, P, "Simply Better bolognese sauce", None, None, None, "", D + "simply%20better%20pasta", "not stocked", "", "Only tomato & basil / arrabbiata"),
    ("Dunnes", 8, B, "Tilda / Ben's Original long grain rice 1 kg", None, None, None, "", D + "rice%201kg", "not stocked", "", "Branded basket falls back to store brand"),
    ("Dunnes", 8, V, "Dunnes Stores My Family Favourites Long Grain Rice 1 kg", 1000, 1.19, None, "", D + "long%20grain%20rice", "found", Y, ""),
    ("Dunnes", 8, O, "Dunnes Easy Cook Rice 1 kg", 1000, 1.75, None, "", D + "rice%201kg", "found", Y, ""),
    ("Dunnes", 9, O, "Dunnes Stores Irish Chicken Breast Fillets 440 g", 440, 6.29, None, "Buy 2 for €10 (not used)", D + "chicken%20fillets", "found", Y, "No branded option"),
    ("Dunnes", 9, P, "Dunnes Stores Simply Better Irish Corn Fed Chicken Breast Fillets 450 g", 450, 7.79, None, "", D + "simply%20better%20chicken%20fillets", "found", Y, ""),
    ("Dunnes", 10, O, "Dunnes Stores Lean Irish Beef Mince Typically 5% Fat 500 g", 500, 6.49, None, "", D + "steak%20mince", "found", Y, ""),
    ("Dunnes", 10, P, "Dunnes Stores Simply Better Irish Angus Lean Beef Steak Mince 500 g", 500, 7.25, None, "", D + "steak%20mince", "found", Y, "'Lean'; exact fat % not shown"),
    ("Dunnes", 11, B, "Flahavan's Progress Oatlets Porridge Oats 1 kg", 1000, 2.75, None, "", D + "porridge%20oats", "found", Y, "Flahavan's standard porridge oats"),
    ("Dunnes", 11, O, "Dunnes Stores Irish Porridge Oats 1.5 kg", 1500, 1.45, None, "", D + "dunnes%20stores%20porridge%20oats", "found", Y, "500 g and 1.5 kg equally close; cheaper per kg used"),
    ("Dunnes", 12, B, "Heinz Baked Beans 415 g", 415, 1.90, 1.50, "Sale to 28 Dec", D + "baked%20beans", "found", Y, ""),
    ("Dunnes", 12, O, "Dunnes Stores Baked Beans 420 g", 420, 0.89, None, "", D + "baked%20beans", "found", Y, ""),
    ("Dunnes", 13, B, "Barry's Tea Gold Blend 80 Tea Bags", 80, 4.09, None, "", D + "tea%2080", "found", Y, ""),
    ("Dunnes", 13, O, "Dunnes Stores Gold Blend Tea 80 Tea Bags", 80, 1.79, None, "", D + "tea%2080", "found", Y, ""),
    ("Dunnes", 14, O, "Dunnes Stores Bananas 6pk", 6, 1.85, None, "", "https://www.dunnesstoresgrocery.com/sm/delivery/rsid/258/categories/fresh-fruit/bananas-id-50069", "found", Y, ""),
    ("Dunnes", 0, P, "Simply Better rice, oats, beans, black tea bags, bananas", None, None, None, "", D + "simply%20better%20oats", "not stocked", "", ""),
    # ---------------- Unpublished ----------------
    ("Lidl", 0, "", "(all items)", None, None, None, "", "https://www.lidl.ie/c/food-drink/s10068374", "not published", "", "No regular shelf prices online, only weekly offers"),
]


def norm(price, qty, target):
    return round(price / qty * target, 2)


def packs(qty, target):
    return max(1, round(target / qty))


def main():
    out = []
    for (store, n, tier, product, qty, price, promo, promo_text, url, status, pick, note) in ROWS:
        name, spec, target, unit = ITEMS.get(n, ("", "", "", ""))
        is_pick = pick == Y and qty and price is not None
        out.append({
            "store": store, "item_no": n or "", "item": name, "spec": spec, "tier": tier,
            "product": product, "pack_qty": qty if qty is not None else "", "pack_unit": unit if qty else "",
            "price_eur": "" if price is None else f"{price:.2f}",
            "promo_price_eur": "" if promo is None else f"{promo:.2f}", "promo": promo_text,
            "status": status, "basket_pick": pick, "target_qty": target if is_pick else "",
            "normalised_eur": norm(price, qty, target) if is_pick else "",
            "normalised_promo_eur": norm(promo if promo is not None else price, qty, target) if is_pick else "",
            "packs_needed": packs(qty, target) if is_pick else "",
            "checkout_eur": round(packs(qty, target) * price, 2) if is_pick else "",
            "checkout_promo_eur": round(packs(qty, target) * (promo if promo is not None else price), 2) if is_pick else "",
            "source_url": url, "accessed": ACCESSED, "notes": note,
        })
    with open(OUT / "prices.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(out[0].keys()))
        w.writeheader()
        w.writerows(out)

    picks = [r for r in out if r["basket_pick"] == Y]

    def pick(store, n, tier, col):
        r = [x[col] for x in picks if x["store"] == store and x["item_no"] == n and x["tier"] == tier]
        return r[0] if r else None

    def cheapest_store_brand(store, n, col):
        c = [pick(store, n, t, col) for t in STORE_BRAND_TIERS]
        c = [x for x in c if x is not None]
        return min(c) if c else None

    def basket(store, tier, col="normalised_eur"):
        """tier=None -> cheapest store brand per item; else that tier, falling back to cheapest store brand."""
        total = 0.0
        for n in ITEMS:
            v = pick(store, n, tier, col) if tier else None
            if v is None:
                v = cheapest_store_brand(store, n, col)
            if v is None:
                return None
            total += v
        return round(total, 2)

    def has_tier(store, tier):
        return any(x["store"] == store and x["tier"] == tier for x in picks)

    stores = ["Tesco", "Aldi", "SuperValu", "Dunnes"]
    print("A) SHELF PRICES — 14 items, standard specs, normalised pack sizes")
    sb = {}
    for s in stores:
        sb[s] = basket(s, None)
        line = f"  {s:<10} store brand €{sb[s]:.2f}"
        if s != "Aldi":
            b = basket(s, B)
            line += f" | branded €{b:.2f} | swap saves €{b - sb[s]:.2f} ({100 * (b - sb[s]) / b:.0f}%)"
        print(line)
        tiers = [f"{t} €{basket(s, t):.2f}" for t in STORE_BRAND_TIERS if has_tier(s, t)]
        print(f"  {'':<10}   by tier (gaps filled with cheapest store brand): " + "; ".join(tiers))
    lo, hi = min(sb, key=sb.get), max(sb, key=sb.get)
    print(f"  Store switch saves at most €{sb[hi] - sb[lo]:.2f} ({hi} -> {lo})")
    mix = sum(min(cheapest_store_brand(s, n, "normalised_eur") for s in stores) for n in ITEMS)
    print(f"  Cheapest store-brand mix across all stores: €{mix:.2f}")

    print("\nA2) CHECKOUT COST — full pack prices at the till (cheapest store-brand pack per item)")
    co = {s: basket(s, None, "checkout_eur") for s in stores}
    for s in stores:
        line = f"  {s:<10} store brand €{co[s]:.2f}  (fair per-unit view €{sb[s]:.2f}, difference €{co[s] - sb[s]:+.2f})"
        if s != "Aldi":
            line += f" | branded €{basket(s, B, 'checkout_eur'):.2f}"
        print(line)
    lo, hi = min(co, key=co.get), max(co, key=co.get)
    print(f"  Store switch saves at most €{co[hi] - co[lo]:.2f} ({hi} -> {lo})")
    print("  Aldi branded basket: not computed — Aldi stocks too few big brands (would just be its own-label basket)")

    print("\nB) REGULAR SHOPPER — member/sale single-unit prices + Dunnes €5-off-€25 voucher (steady state)")
    rb = {}
    for s in stores:
        sb_p = basket(s, None, "normalised_promo_eur")
        line_b = ""
        if s != "Aldi":
            br_p = basket(s, B, "normalised_promo_eur")
        if s in VOUCHERS:  # eligibility is judged on real spend at the till, in every view
            thr, off = VOUCHERS[s]
            sb_p = round(sb_p - off, 2) if basket(s, None, "checkout_promo_eur") >= thr else sb_p
            if s != "Aldi":
                br_p = round(br_p - off, 2) if basket(s, B, "checkout_promo_eur") >= thr else br_p
        rb[s] = sb_p
        if s != "Aldi":
            line_b = f" | branded €{br_p:.2f}"
        print(f"  {s:<10} store brand €{sb_p:.2f}{line_b}")
    lo, hi = min(rb, key=rb.get), max(rb, key=rb.get)
    print(f"  Store switch saves at most €{rb[hi] - rb[lo]:.2f} ({hi} -> {lo})")


if __name__ == "__main__":
    main()
