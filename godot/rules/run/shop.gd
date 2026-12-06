## Shops (port of src/run/shop.ts).
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Deck = preload("res://rules/sim/deck.gd")


static func removal_price(state: Dictionary, content: Dictionary) -> int:
	var s: Dictionary = content["rules"]["run"]["shop"]
	return s["removalPrice"] + s["removalPriceStep"] * state["removalsBought"]


static func upgrade_price(content: Dictionary) -> int:
	return content["rules"]["run"]["shop"]["upgradePrice"]


static func shop_view(state: Dictionary, content: Dictionary):
	var shop = state["shop"] if state["phase"] == "shop" else null
	if shop == null:
		return null
	var items := []
	var index := 0
	for it in shop["items"]:
		var reason = null
		if it["bought"]:
			reason = "Already bought"
		elif state["gold"] < it["price"]:
			reason = "Needs %d gold (you have %d)" % [it["price"], state["gold"]]
		var card = Deck.resolve_card(it["cardId"], content)
		if Err.failed():
			return null
		items.append({"index": index, "cardId": it["cardId"], "card": card, "price": it["price"], "bought": it["bought"], "canBuy": reason == null, "reason": reason})
		index += 1
	var price := removal_price(state, content)
	var reason = null
	if shop["removalBought"]:
		reason = "Already bought on this visit"
	elif state["deck"].size() <= 1:
		reason = "Your deck has only one card, and a deck can never be empty"
	elif state["gold"] < price:
		reason = "Needs %d gold (you have %d)" % [price, state["gold"]]
	var up_price := upgrade_price(content)
	var up_reason = null
	var all_up := true
	for e in state["deck"]:
		if not Deck.is_upgraded(e):
			all_up = false
			break
	if shop["upgradeBought"]:
		up_reason = "Already bought on this visit"
	elif all_up:
		up_reason = "Every card in your deck is already upgraded"
	elif state["gold"] < up_price:
		up_reason = "Needs %d gold (you have %d)" % [up_price, state["gold"]]
	return {
		"nodeId": shop["nodeId"],
		"gold": state["gold"],
		"items": items,
		"removal": {"price": price, "bought": shop["removalBought"], "canBuy": reason == null, "reason": reason},
		"upgrade": {"price": up_price, "bought": shop["upgradeBought"], "canBuy": up_reason == null, "reason": up_reason},
	}


static func _need_shop(state: Dictionary, action: String):
	if state["phase"] != "shop" or state["shop"] == null:
		return Err.run_error(action, "only allowed in the \"shop\" phase (the run is in \"%s\")" % state["phase"])
	return state["shop"]


static func _bad_index(index, length: int) -> bool:
	return not JS.is_int(index) or index < 0 or index >= length


static func buy_card(state: Dictionary, index, content: Dictionary):
	var shop = _need_shop(state, "buyCard")
	if Err.failed():
		return null
	if _bad_index(index, shop["items"].size()):
		return Err.run_error("buyCard", "index must be an integer in 0..%d" % (shop["items"].size() - 1))
	var sv = shop_view(state, content)
	if Err.failed():
		return null
	var view: Dictionary = sv["items"][index]
	if not view["canBuy"]:
		return Err.run_error("buyCard", "cannot buy %s (%s)" % [view["card"]["name"], view["reason"]])
	var items := []
	for i in shop["items"].size():
		var it: Dictionary = shop["items"][i]
		items.append(JS.merged(it, {"bought": true}) if i == index else it)
	var deck: Array = state["deck"].duplicate()
	deck.append(view["cardId"])
	return JS.merged(state, {"gold": state["gold"] - view["price"], "deck": deck, "shop": JS.merged(shop, {"items": items})})


static func buy_removal(state: Dictionary, index, content: Dictionary):
	var shop = _need_shop(state, "buyRemoval")
	if Err.failed():
		return null
	var sv = shop_view(state, content)
	if Err.failed():
		return null
	var removal: Dictionary = sv["removal"]
	if not removal["canBuy"]:
		return Err.run_error("buyRemoval", "card removal is not available (%s)" % removal["reason"])
	if _bad_index(index, state["deck"].size()):
		return Err.run_error("buyRemoval", "index must be an integer in 0..%d" % (state["deck"].size() - 1))
	var deck := []
	for i in state["deck"].size():
		if i != index:
			deck.append(state["deck"][i])
	return JS.merged(state, {"gold": state["gold"] - removal["price"], "deck": deck, "removalsBought": state["removalsBought"] + 1, "shop": JS.merged(shop, {"removalBought": true})})


static func buy_upgrade(state: Dictionary, index, content: Dictionary):
	var shop = _need_shop(state, "buyUpgrade")
	if Err.failed():
		return null
	var sv = shop_view(state, content)
	if Err.failed():
		return null
	var upgrade: Dictionary = sv["upgrade"]
	if not upgrade["canBuy"]:
		return Err.run_error("buyUpgrade", "a card upgrade is not available (%s)" % upgrade["reason"])
	if _bad_index(index, state["deck"].size()):
		return Err.run_error("buyUpgrade", "index must be an integer in 0..%d" % (state["deck"].size() - 1))
	if Deck.is_upgraded(state["deck"][index]):
		return Err.run_error("buyUpgrade", "the card at slot %d is already upgraded" % index)
	var deck: Array = state["deck"].duplicate()
	deck[index] = Deck.upgrade_instance(deck[index], content)
	if Err.failed():
		return null
	return JS.merged(state, {"gold": state["gold"] - upgrade["price"], "deck": deck, "shop": JS.merged(shop, {"upgradeBought": true})})


static func leave_shop(state: Dictionary):
	_need_shop(state, "leaveShop")
	if Err.failed():
		return null
	return JS.merged(state, {"shop": null, "phase": "map"})
