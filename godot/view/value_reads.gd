## Port of src/ui/valueReads.ts: the words for what a card's amounts read when it plays.
extends RefCounted

const Deck = preload("res://rules/sim/deck.gd")

const READ_REFS := ["reloads", "cardsBefore", "nextCost", "thorns", "missingHealth"]


static func read_refs_of_ops(ops: Array) -> Array:
	var found := {}
	for op: Dictionary in ops:
		var amount = op.get("amount")
		if amount != null and amount is Dictionary:
			found[amount["ref"]] = true
	var out := []
	for r in READ_REFS:
		if found.has(r):
			out.append(r)
	return out


static func read_refs_of_card(card: Dictionary) -> Array:
	var ops: Array = card["effect"].duplicate()
	var cond = card.get("conditional")
	if cond != null:
		ops.append_array(cond["effect"])
	return read_refs_of_ops(ops)


static func _count(n: int, one: String, many: String) -> String:
	return "%d %s" % [n, one if n == 1 else many]


static func reloads_words(reloads: int) -> String:
	return "no Reloads yet" if reloads <= 0 else _count(reloads, "Reload", "Reloads")


static func cards_before_words(n: int) -> String:
	return "no cards before it" if n <= 0 else _count(n, "card", "cards") + " before it"


static func next_cost_words(deck: Array, slot: int, content: Dictionary) -> String:
	if slot + 1 >= deck.size():
		return "no next card (counts as 0)"
	var cost = Deck.resolve_card(deck[slot + 1], content)["cost"]
	if cost is String:
		return "next card costs All (counts as 0)"
	return "next card costs %d" % cost


static func thorns_words(thorns: int) -> String:
	return "no Thorns" if thorns <= 0 else "%d Thorns" % thorns


static func missing_health_words(missing: int) -> String:
	return "no health missing" if missing <= 0 else "%d health missing" % missing


## facts: {pass, slot, deck, thorns (null when unknown), missingHealth (optional, null when unknown)}.
static func read_words(refs: Array, facts: Dictionary, content: Dictionary) -> Array:
	var out := []
	for ref in refs:
		match ref:
			"reloads":
				out.append(reloads_words(facts["pass"] - 1))
			"cardsBefore":
				out.append(cards_before_words(facts["slot"]))
			"nextCost":
				out.append(next_cost_words(facts["deck"], facts["slot"], content))
			"thorns":
				if facts["thorns"] != null:
					out.append(thorns_words(facts["thorns"]))
			"missingHealth":
				if facts.get("missingHealth") != null:
					out.append(missing_health_words(facts["missingHealth"]))
	return out
