## Seeded choices (port of src/run/seeded.ts): bosses, enemies, rewards, battle seeds, gold, shop
## stock, and drawing random cards. Each a pure function of the seed and the node.
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Content = preload("res://rules/sim/content.gd")
const Rng = preload("res://rules/sim/rng.gd")
const Draft = preload("res://rules/sim/draft.gd")
const Streams = preload("res://rules/run/streams.gd")

const RARITIES := ["common", "uncommon", "rare"]


## The enemies of a floor's pools (an enemy without a floor is on floor 1).
static func enemies_on_floor(floor: int, content: Dictionary) -> Array:
	var out := []
	for e in content["enemies"]:
		if int(e.get("floor", 1)) == floor:
			out.append(e)
	return out


static func choose_boss(seed: int, content: Dictionary, floor: int = 1):
	var bosses := []
	for e in enemies_on_floor(floor, content):
		if e["kind"] == "boss":
			bosses.append(e)
	if bosses.size() == 0:
		return Err.run_error("chooseBoss", "floor %d has no boss" % floor)
	return bosses[Rng.next_int(Rng.create_rng(seed, Streams.RUN_STREAM["boss"] + Streams.FLOOR_STREAM_STEP * (floor - 1)), bosses.size())]


static func tier_for_row(row: int, content: Dictionary):
	var tr: Dictionary = content["rules"]["run"]["tierRows"]
	for t in ["early", "middle", "late"]:
		if row >= tr[t]["from"] and row <= tr[t]["to"]:
			return t
	return Err.run_error("tierForRow", "row %d is in no tier" % row)


static func _draw_enemy(seed: int, node: Dictionary, kind: String, previous_enemy_id, content: Dictionary):
	var tier = null
	if kind == "combat":
		tier = tier_for_row(node["row"], content)
		if Err.failed():
			return null
	var candidates := []
	for e in enemies_on_floor(node["floor"], content):
		var in_pool: bool = e["kind"] == "elite" if kind == "elite" else (e["kind"] == "normal" and e.get("tier") == tier)
		if in_pool and not (previous_enemy_id != null and e["id"] == previous_enemy_id):
			candidates.append(e)
	if candidates.size() == 0:
		return Err.run_error("chooseEnemy", "no %s enemy for node %s on floor %d" % [kind, node["id"], node["floor"]])
	return candidates[Rng.next_int(Rng.create_rng(seed, Streams.RUN_STREAM["enemy"] + Streams.node_key(node)), candidates.size())]


static func choose_enemy(seed: int, node: Dictionary, boss_id: String, previous_enemy_id, content: Dictionary):
	var t: String = node["type"]
	if t == "boss":
		return Content.get_enemy(boss_id, content)
	if t == "rival":
		return _draw_enemy(seed, node, "elite", previous_enemy_id, content)
	if t != "combat" and t != "elite":
		return Err.run_error("chooseEnemy", "node %s is not a fight node (%s)" % [node["id"], t])
	return _draw_enemy(seed, node, t, previous_enemy_id, content)


static func choose_event_enemy(seed: int, node: Dictionary, kind: String, previous_enemy_id, content: Dictionary):
	return _draw_enemy(seed, node, "combat" if kind == "normal" else "elite", previous_enemy_id, content)


static func fight_kind_of(node: Dictionary):
	var t: String = node["type"]
	if t == "combat" or t == "elite" or t == "rival" or t == "boss":
		return t
	return null


static func reward_kind_of(kind: String) -> String:
	return "elite" if kind == "rival" else kind


static func reward_offer_for_kind(seed: int, character_id: String, node: Dictionary, kind: String, content: Dictionary):
	var weights: Dictionary = content["rules"]["run"]["rewardRarityWeights"][reward_kind_of(kind)]
	return Draft.generate_offer_with(Rng.create_rng(seed, Streams.RUN_STREAM["reward"] + Streams.node_key(node)), character_id, weights, content)


static func reward_offer_for(seed: int, character_id: String, node: Dictionary, content: Dictionary):
	var kind = fight_kind_of(node)
	if kind == null:
		return Err.run_error("rewardOfferFor", "node %s is not a fight node (%s)" % [node["id"], node["type"]])
	return reward_offer_for_kind(seed, character_id, node, kind, content)


static func battle_seed_for(seed: int, node: Dictionary) -> int:
	return Rng.next_u32(Rng.create_rng(seed, Streams.RUN_STREAM["battle"] + Streams.node_key(node)))


static func fight_gold_for(seed: int, node: Dictionary, kind: String, content: Dictionary) -> int:
	var g: Dictionary = content["rules"]["run"]["gold"][reward_kind_of(kind)]
	return int(g["min"]) + Rng.next_int(Rng.create_rng(seed, Streams.RUN_STREAM["gold"] + Streams.node_key(node)), int(g["max"]) - int(g["min"]) + 1)


## The cards a draw could give (spec: {pool?, rarity?, rarityWeights?, type?}), before odds.
static func draw_candidates(character_id: String, spec: Dictionary, exclude: Dictionary, content: Dictionary) -> Array:
	var pool = spec.get("pool")
	var owners: Array
	if JS.same(pool, "character"):
		owners = [character_id]
	elif JS.same(pool, "neutral"):
		owners = ["neutral"]
	else:
		owners = [character_id, "neutral"]
	# spec.rarity === undefined (absent) is "any"; any other value must equal the card's (a null never does).
	var any_rarity := not spec.has("rarity")
	var any_type := not spec.has("type")
	var rarity = spec.get("rarity")
	var type = spec.get("type")
	var out := []
	for c in content["cards"]:
		if owners.has(c["owner"]) and (any_rarity or JS.same(c["rarity"], rarity)) and (any_type or JS.same(c["type"], type)) and not exclude.has(c["id"]):
			out.append(c)
	return out


## One random card id, drawn as a draft offer would be. Advances rng. null if no card is allowed.
static func draw_card(rng: Dictionary, character_id: String, spec: Dictionary, exclude: Dictionary, content: Dictionary):
	var cands := draw_candidates(character_id, spec, exclude, content)
	var pw: Dictionary = content["rules"]["draft"]["poolWeights"]
	var rw: Dictionary = spec["rarityWeights"] if spec.get("rarityWeights") != null else content["rules"]["draft"]["rarityWeights"]
	var owners: Array
	var pool = spec.get("pool")
	if JS.same(pool, "character"):
		owners = [{"owner": character_id, "weight": 1}]
	elif JS.same(pool, "neutral"):
		owners = [{"owner": "neutral", "weight": 1}]
	else:
		owners = [{"owner": character_id, "weight": pw["character"]}, {"owner": "neutral", "weight": pw["neutral"]}]
	var spec_rarity = spec.get("rarity")
	var rarities := func(owner: String) -> Array:
		var res := []
		for r in RARITIES:
			var weight: int
			if JS.truthy(spec_rarity):
				weight = 1 if JS.same(spec_rarity, r) else 0
			else:
				weight = rw[r]
			if weight <= 0:
				continue
			var any := false
			for c in cands:
				if c["owner"] == owner and c["rarity"] == r:
					any = true
					break
			if any:
				res.append({"r": r, "weight": weight})
		return res
	var owner_options := []
	for o in owners:
		if o["weight"] > 0 and rarities.call(o["owner"]).size() > 0:
			owner_options.append(o)
	if owner_options.size() == 0:
		return null
	var ow := []
	for o in owner_options:
		ow.append(o["weight"])
	var owner: String = owner_options[Rng.pick_weighted(rng, ow)]["owner"]
	var r_options: Array = rarities.call(owner)
	var rws := []
	for x in r_options:
		rws.append(x["weight"])
	var rarity: String = r_options[Rng.pick_weighted(rng, rws)]["r"]
	var bucket := []
	for c in cands:
		if c["owner"] == owner and c["rarity"] == rarity:
			bucket.append(c)
	return bucket[Rng.next_int(rng, bucket.size())]["id"]


## `n` distinct random card ids (fewer if the pool runs out). Advances rng.
static func draw_distinct_cards(rng: Dictionary, character_id: String, spec: Dictionary, n: int, content: Dictionary) -> Array:
	var out := []
	for i in n:
		var ex := {}
		for x in out:
			ex[x] = true
		var id = draw_card(rng, character_id, spec, ex, content)
		if id == null:
			break
		out.append(id)
	return out


static func card_price(card_id: String, content: Dictionary):
	var card = content["card_by_id"].get(card_id)
	if card == null:
		return Err.run_error("cardPrice", "unknown card \"%s\"" % card_id)
	return content["rules"]["run"]["shop"]["prices"][card["rarity"]]


static func shop_stock_for(seed: int, character_id: String, node: Dictionary, content: Dictionary):
	if node["type"] != "shop":
		return Err.run_error("shopStockFor", "node %s is not a shop" % node["id"])
	var s: Dictionary = content["rules"]["run"]["shop"]
	var rng := Rng.create_rng(seed, Streams.RUN_STREAM["shop"] + Streams.node_key(node))
	var ids := draw_distinct_cards(rng, character_id, {"pool": "character", "rarityWeights": s["rarityWeights"]}, s["characterCards"], content)
	ids.append_array(draw_distinct_cards(rng, character_id, {"pool": "neutral", "rarityWeights": s["rarityWeights"]}, s["neutralCards"], content))
	var out := []
	for id in ids:
		out.append({"cardId": id, "price": card_price(id, content), "bought": false})
	return out
