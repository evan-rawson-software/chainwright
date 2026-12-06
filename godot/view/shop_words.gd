## Port of src/ui/shopView.ts: the words on the shop's price tags and buttons. Prices, availability
## and reasons come from the rules' shop_view.
extends RefCounted


## {button, tag, tone, reason} for a card for sale.
static func shop_item_status(it: Dictionary) -> Dictionary:
	if it["bought"]:
		return {"button": "Bought", "tag": "Bought", "tone": "done", "reason": null}
	if not it["canBuy"]:
		return {"button": "Not enough gold", "tag": "Unavailable", "tone": "off", "reason": it["reason"]}
	return {"button": "Buy for %d gold" % it["price"], "tag": null, "tone": "off", "reason": null}


## {tag, tone, reason} for card removal or a card upgrade.
static func service_status(r: Dictionary) -> Dictionary:
	if r["bought"]:
		return {"tag": "Bought this visit", "tone": "done", "reason": r["reason"]}
	if not r["canBuy"]:
		return {"tag": "Unavailable", "tone": "off", "reason": r["reason"]}
	return {"tag": null, "tone": "off", "reason": null}


static func shop_rules_line(v: Dictionary) -> String:
	return "Each card can be bought once, and a bought card goes at the end of your deck. Card removal can be bought once per visit, " + \
		"and its price rises each time you buy it. One card upgrade can be bought per visit, for %d gold." % v["upgrade"]["price"]
