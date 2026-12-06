## The draft and scripted enemy choice (port of src/sim/draft.ts).
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const Content = preload("res://rules/sim/content.gd")
const Rng = preload("res://rules/sim/rng.gd")

const RNG_STREAM := {"draft": 1, "enemy": 2}
const RARITIES := ["common", "uncommon", "rare"]


static func generate_offer(rng: Dictionary, character_id: String, content: Dictionary):
	return generate_offer_with(rng, character_id, content["rules"]["draft"]["rarityWeights"], content)


## One offer of offerSize distinct card ids with the given rarity odds. Advances rng.
static func generate_offer_with(rng: Dictionary, character_id: String, rarity_weights: Dictionary, content: Dictionary):
	Content.get_character(character_id, content)
	if Err.failed():
		return null
	var d: Dictionary = content["rules"]["draft"]
	var rw := rarity_weights
	var offer := []
	var guard := 0
	var buckets: Dictionary = content["_cache"].get_or_add("buckets", {})
	while offer.size() < d["offerSize"]:
		guard += 1
		if guard > 10000:
			return Err.error("generateOffer: card pool too small for a distinct offer")
		var owner: String = character_id if Rng.pick_weighted(rng, [d["poolWeights"]["character"], d["poolWeights"]["neutral"]]) == 0 else "neutral"
		var rarity: String = RARITIES[Rng.pick_weighted(rng, [rw["common"], rw["uncommon"], rw["rare"]])]
		var bk := owner + "|" + rarity
		var bucket = buckets.get(bk)
		if bucket == null:
			bucket = []
			for c in content["cards"]:
				if c["owner"] == owner and c["rarity"] == rarity:
					bucket.append(c)
			buckets[bk] = bucket
		if bucket.size() == 0:
			continue
		var id: String = bucket[Rng.next_int(rng, bucket.size())]["id"]
		if not offer.has(id):
			offer.append(id)
	return offer


## The opening draft: `picks` offers (default rules.draft.openingPicks) for a seed and character.
static func draft_offers(seed: int, character_id: String, picks, content: Dictionary):
	var rng := Rng.create_rng(seed, RNG_STREAM["draft"])
	var n: int = picks if picks != null else content["rules"]["draft"]["openingPicks"]
	var out := []
	for i in n:
		var o = generate_offer(rng, character_id, content)
		if Err.failed():
			return null
		out.append(o)
	return out


## A normal enemy chosen uniformly from a seed (Stage 1's single battle).
static func pick_enemy(seed: int, content: Dictionary) -> Dictionary:
	var rng := Rng.create_rng(seed, RNG_STREAM["enemy"])
	var normal := []
	for e in content["enemies"]:
		if e["kind"] == "normal":
			normal.append(e)
	return normal[Rng.next_int(rng, normal.size())]
