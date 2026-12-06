## Content loading and validation (port of src/sim/content.ts). Content is plain JSON
## (godot/content/*.json, a copy of content/*.json).
##
## A loaded content is a Dictionary: cards, characters, enemies, rules (the JSON data) plus
## card_by_id, character_by_id, enemy_by_id and a private _cache used by later modules (the
## TypeScript WeakMap caches keyed by content).
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")

const CHARACTER_IDS := ["kessa", "orrin", "nettle", "vex", "brakka", "odalys"]
const OWNERS := ["kessa", "orrin", "nettle", "vex", "brakka", "odalys", "neutral"]
const RARITIES := ["common", "uncommon", "rare"]
const CARD_TYPES := ["attack", "guard", "skill"]
const ENEMY_KINDS := ["normal", "elite", "boss"]
const ENEMY_TIERS := ["early", "middle", "late"]
const BONUS_KEYS := ["block", "might", "thorns", "energy"]
const VALUE_REFS := ["chain", "block", "enemyPoison", "energySpent", "thorns", "reloads", "cardsBefore", "nextCost", "missingHealth"]
const AMOUNT_OPS := ["damage", "damageBonus", "block", "energy", "might", "thorns", "heal", "loseHealth", "poison", "drainEnergy", "removeBlock"]
const BARE_OPS := ["prime", "repeatPrevious"]
const ID_RE := "^[a-z0-9]+(-[a-z0-9]+)*\\z"
const UPGRADE_FIELDS := ["cost", "durationMs", "spendLimit", "effect", "conditional"]
const NODE_WEIGHT_KEYS := ["combat", "event", "elite", "rest", "shop", "rival"]
## The most floors a run may have (keeps per-node seed streams apart; see run/streams.gd).
const MAX_FLOORS := 4

static var _default = null


static func _is_non_neg_int(v) -> bool:
	return JS.is_int(v) and v >= 0


static func _is_pos_int(v) -> bool:
	return JS.is_int(v) and v > 0


static func _is_one_of(list: Array, v) -> bool:
	return v is String and list.has(v)


static func _id_ok(v) -> bool:
	return JS.is_str(v) and JS.re(ID_RE).search(v) != null


static func check_keys(o: Dictionary, allowed: Array, path: String, errors: Array) -> void:
	for k in o:
		if not allowed.has(k):
			errors.append("%s: unknown field \"%s\"" % [path, k])


static func _check_value(v, path: String, errors: Array) -> void:
	if _is_non_neg_int(v):
		return
	if not (v is Dictionary):
		errors.append(path + ": expected a non-negative integer or {ref, mul?, div?, add?}")
		return
	check_keys(v, ["ref", "mul", "div", "add"], path, errors)
	if not _is_one_of(VALUE_REFS, v.get("ref")):
		errors.append(path + ".ref: must be one of " + ", ".join(PackedStringArray(VALUE_REFS)))
	if v.has("mul") and not _is_non_neg_int(v["mul"]):
		errors.append(path + ".mul: must be a non-negative integer")
	if v.has("div") and not _is_pos_int(v["div"]):
		errors.append(path + ".div: must be a positive integer")
	if v.has("add") and not _is_non_neg_int(v["add"]):
		errors.append(path + ".add: must be a non-negative integer")


static func _check_ops(ops, path: String, errors: Array) -> void:
	if not (ops is Array) or ops.size() == 0:
		errors.append(path + ": expected a non-empty array of ops")
		return
	for i in ops.size():
		var op = ops[i]
		var p := "%s[%d]" % [path, i]
		if not (op is Dictionary):
			errors.append(p + ": expected an object")
			continue
		var name = op.get("op")
		if _is_one_of(BARE_OPS, name):
			check_keys(op, ["op"], p, errors)
		elif _is_one_of(AMOUNT_OPS, name):
			check_keys(op, ["op", "amount", "hits"] if name == "damage" else ["op", "amount"], p, errors)
			_check_value(op.get("amount"), p + ".amount", errors)
			if name == "damage" and op.has("hits") and not _is_pos_int(op["hits"]):
				errors.append(p + ".hits: must be a positive integer")
		else:
			errors.append("%s.op: unknown op \"%s\"" % [p, JS.js_str(name) if op.has("op") else "undefined"])


static func _check_condition(c, path: String, errors: Array) -> void:
	if not (c is Dictionary):
		errors.append(path + ": expected an object")
		return
	var kind = c.get("kind")
	match kind:
		"link":
			check_keys(c, ["kind", "after"], path, errors)
			if not _is_one_of(CARD_TYPES, c.get("after")):
				errors.append(path + ".after: must be a card type")
			return
		"energyAtLeast":
			check_keys(c, ["kind", "amount"], path, errors)
			if not _is_pos_int(c.get("amount")):
				errors.append(path + ".amount: must be a positive integer")
			return
		"opener", "closer", "hasBlock", "enemyPoisoned", "bloodied":
			check_keys(c, ["kind"], path, errors)
			return
	errors.append("%s.kind: unknown condition \"%s\"" % [path, JS.js_str(kind) if c.has("kind") else "undefined"])


static func _check_card(c, i: int, rules, errors: Array) -> void:
	var path := "cards[%d]" % i
	if not (c is Dictionary):
		errors.append(path + ": expected an object")
		return
	var p: String = ("card \"%s\"" % c["id"]) if JS.is_str(c.get("id")) else path
	var before := errors.size()
	_check_card_body(c, p, rules, errors, true)
	if errors.size() == before:
		_check_upgrade(c, p, rules, errors)


static func _check_upgrade(c: Dictionary, p: String, rules, errors: Array) -> void:
	var u := p + ".upgrade"
	if not c.has("upgrade"):
		errors.append(u + ": required (every card has exactly one upgrade)")
		return
	var up = c["upgrade"]
	if not (up is Dictionary):
		errors.append(u + ": expected an object")
		return
	var before := errors.size()
	check_keys(up, UPGRADE_FIELDS + ["text"], u, errors)
	if not JS.is_str(up.get("text")):
		errors.append(u + ".text: required (the full upgraded text)")
	for k in UPGRADE_FIELDS:
		if up.has(k) and c.has(k) and JS.stringify(up[k]) == JS.stringify(c[k]):
			errors.append("%s.%s: same as the base card (list only what changes)" % [u, k])
	var any := false
	for k in UPGRADE_FIELDS:
		if up.has(k):
			any = true
	if not any:
		errors.append(u + ": changes nothing (needs at least one of " + ", ".join(PackedStringArray(UPGRADE_FIELDS)) + ")")
	if up.has("cost") and ((up["cost"] is String and up["cost"] == "all") != (c.get("cost") is String and c.get("cost") == "all")):
		errors.append(u + ".cost: cannot change to or from \"all\"")
	if up.has("conditional"):
		var base = c.get("conditional")
		var cond = up["conditional"].get("condition") if up["conditional"] is Dictionary else null
		if not (base is Dictionary):
			errors.append(u + ".conditional: the base card has no conditional line (an upgrade never adds a keyword)")
		elif cond is Dictionary and base.get("condition") is Dictionary:
			if _key_of_condition(cond) != _key_of_condition(base["condition"]):
				errors.append(u + ".conditional.condition: must keep the base card's keyword")
	if errors.size() != before:
		return
	var merged: Dictionary = c.duplicate()
	for k in up:
		merged[k] = up[k]
	merged.erase("upgrade")
	_check_card_body(merged, u, rules, errors, false)


## JSON.stringify({ ...x, amount: x.kind === 'energyAtLeast' ? 0 : x.amount })
static func _key_of_condition(x: Dictionary) -> String:
	var y: Dictionary = x.duplicate()
	if x.get("kind") is String and x.get("kind") == "energyAtLeast":
		y["amount"] = 0
	return JS.stringify(y)


static func _check_card_body(c: Dictionary, p: String, rules, errors: Array, allow_upgrade: bool) -> void:
	var keys := ["id", "name", "owner", "rarity", "type", "cost", "durationMs", "text", "spendLimit", "effect", "conditional"]
	check_keys(c, keys + ["upgrade"] if allow_upgrade else keys, p, errors)
	if not _id_ok(c.get("id")):
		errors.append(p + ".id: must be kebab-case")
	if not JS.is_str(c.get("name")):
		errors.append(p + ".name: required")
	if not _is_one_of(OWNERS, c.get("owner")):
		errors.append(p + ".owner: must be one of " + ", ".join(PackedStringArray(OWNERS)))
	if not _is_one_of(RARITIES, c.get("rarity")):
		errors.append(p + ".rarity: must be one of " + ", ".join(PackedStringArray(RARITIES)))
	if not _is_one_of(CARD_TYPES, c.get("type")):
		errors.append(p + ".type: must be one of " + ", ".join(PackedStringArray(CARD_TYPES)))
	var cost = c.get("cost")
	if not (_is_non_neg_int(cost) or (cost is String and cost == "all")):
		errors.append(p + ".cost: must be a non-negative integer or \"all\"")
	var min_d: int = rules["minDurationMs"] if rules != null else 100
	var step_d: int = rules["durationStepMs"] if rules != null else 100
	var d = c.get("durationMs")
	if not JS.is_int(d) or d < min_d or int(d) % step_d != 0:
		errors.append("%s.durationMs: must be an integer >= %d in steps of %d" % [p, min_d, step_d])
	if not JS.is_str(c.get("text")):
		errors.append(p + ".text: required")
	if c.has("spendLimit"):
		if not _is_pos_int(c["spendLimit"]):
			errors.append(p + ".spendLimit: must be a positive integer")
		if not (cost is String and cost == "all"):
			errors.append(p + ".spendLimit: only allowed with cost \"all\"")
	_check_ops(c.get("effect"), p + ".effect", errors)
	if c.has("conditional"):
		var cond = c["conditional"]
		if not (cond is Dictionary):
			errors.append(p + ".conditional: expected an object")
		else:
			check_keys(cond, ["condition", "mode", "effect"], p + ".conditional", errors)
			_check_condition(cond.get("condition"), p + ".conditional.condition", errors)
			var mode = cond.get("mode")
			if not (mode is String and (mode == "instead" or mode == "also")):
				errors.append(p + ".conditional.mode: must be \"instead\" or \"also\"")
			_check_ops(cond.get("effect"), p + ".conditional.effect", errors)
	# Cross-field checks.
	var all_ops := []
	if c.get("effect") is Array:
		all_ops.append_array(c["effect"])
	if c.get("conditional") is Dictionary and c["conditional"].get("effect") is Array:
		all_ops.append_array(c["conditional"]["effect"])
	var uses_spent := JS.stringify(all_ops).contains("\"energySpent\"")
	if uses_spent and not (cost is String and cost == "all"):
		errors.append(p + ": energySpent is only meaningful with cost \"all\"")
	var has_damage := false
	var has_bonus := false
	var has_echo := false
	for o in all_ops:
		if o is Dictionary:
			var n = o.get("op")
			if n is String:
				if n == "damage":
					has_damage = true
				elif n == "damageBonus":
					has_bonus = true
				elif n == "repeatPrevious":
					has_echo = true
	if has_bonus and not has_damage:
		errors.append(p + ": damageBonus needs a damage op")
	if has_echo and (all_ops.size() != 1 or c.has("conditional")):
		errors.append(p + ": repeatPrevious must be the card's only op")


## Problems with a starting bonus (DESIGN.md 2.9); empty when it is valid.
static func bonus_errors(b, path: String) -> Array:
	var errors := []
	if not (b is Dictionary):
		return [path + ": expected an object"]
	check_keys(b, BONUS_KEYS, path, errors)
	for k in BONUS_KEYS:
		if b.has(k) and not _is_non_neg_int(b[k]):
			errors.append("%s.%s: must be a non-negative integer" % [path, k])
	return errors


static func _check_rarity_weights(w, path: String, errors: Array) -> bool:
	if not (w is Dictionary) or not _is_non_neg_int(w.get("common")) or not _is_non_neg_int(w.get("uncommon")) or not _is_non_neg_int(w.get("rare")) or w["common"] + w["uncommon"] + w["rare"] <= 0:
		errors.append(path + ": invalid (non-negative integers common, uncommon, rare; at least one positive)")
		return false
	check_keys(w, ["common", "uncommon", "rare"], path, errors)
	return true


static func _check_row_range(v, path: String, rows: int, errors: Array) -> bool:
	if not (v is Dictionary) or not _is_pos_int(v.get("from")) or not _is_pos_int(v.get("to")) or v["from"] > v["to"] or v["to"] > rows:
		errors.append(path + ": expected {from, to} with 1 <= from <= to <= rows")
		return false
	check_keys(v, ["from", "to"], path, errors)
	return true


static func _check_int_range(v, path: String, errors: Array) -> void:
	if not (v is Dictionary) or not _is_non_neg_int(v.get("min")) or not _is_non_neg_int(v.get("max")) or v["min"] > v["max"]:
		errors.append(path + ": expected {min, max} with 0 <= min <= max")
		return
	check_keys(v, ["min", "max"], path, errors)


static func _check_run_rules(r, errors: Array) -> void:
	var p := "rules.run"
	if not (r is Dictionary):
		errors.append(p + ": expected an object")
		return
	check_keys(r, ["floors", "rows", "lanes", "minNodesPerRow", "maxNodesPerRow", "nodeWeights", "eliteRows", "restRows", "shopRows",
		"eventRows", "minElites", "minRests", "minEvents", "minShops", "tierRows", "restHealPercent", "rewardRarityWeights",
		"startingGold", "gold", "shop", "rivals"], p, errors)
	if not _is_pos_int(r.get("floors")) or r["floors"] > MAX_FLOORS:
		errors.append("%s.floors: must be an integer 1..%d" % [p, MAX_FLOORS])
	var rows: int = int(r["rows"]) if JS.is_int(r.get("rows")) and r["rows"] >= 4 and r["rows"] <= 100 else 0
	if rows == 0:
		errors.append(p + ".rows: must be an integer 4..100")
	if not _is_pos_int(r.get("lanes")) or r["lanes"] > 100:
		errors.append(p + ".lanes: must be an integer 1..100")
	if not _is_pos_int(r.get("minNodesPerRow")):
		errors.append(p + ".minNodesPerRow: must be a positive integer")
	if not _is_pos_int(r.get("maxNodesPerRow")):
		errors.append(p + ".maxNodesPerRow: must be a positive integer")
	if _is_pos_int(r.get("minNodesPerRow")) and _is_pos_int(r.get("maxNodesPerRow")) and _is_pos_int(r.get("lanes")):
		if r["minNodesPerRow"] > r["maxNodesPerRow"] or r["maxNodesPerRow"] > r["lanes"]:
			errors.append(p + ": need minNodesPerRow <= maxNodesPerRow <= lanes")
	var nw = r.get("nodeWeights")
	var nw_ok: bool = nw is Dictionary
	if nw_ok:
		for k in NODE_WEIGHT_KEYS:
			if not _is_non_neg_int(nw.get(k)):
				nw_ok = false
		if nw_ok and not _is_pos_int(nw.get("combat")):
			nw_ok = false
	if not nw_ok:
		errors.append(p + ".nodeWeights: need non-negative integers " + ", ".join(PackedStringArray(NODE_WEIGHT_KEYS)) + " (combat positive)")
	else:
		check_keys(nw, NODE_WEIGHT_KEYS, p + ".nodeWeights", errors)
	if rows != 0:
		for k in ["eliteRows", "shopRows", "eventRows"]:
			if _check_row_range(r.get(k), "%s.%s" % [p, k], rows - 1, errors) and r[k]["from"] < 2:
				errors.append("%s.%s: must be within rows 2..rows-1" % [p, k])
		if _check_row_range(r.get("restRows"), p + ".restRows", rows - 2, errors) and r["restRows"]["from"] < 2:
			errors.append(p + ".restRows: must be within rows 2..rows-2")
		var tr = r.get("tierRows")
		if not (tr is Dictionary):
			errors.append(p + ".tierRows: expected an object")
		else:
			check_keys(tr, ENEMY_TIERS, p + ".tierRows", errors)
			var covered := []
			for t in ENEMY_TIERS:
				if _check_row_range(tr.get(t), "%s.tierRows.%s" % [p, t], rows, errors):
					for row in range(tr[t]["from"], tr[t]["to"] + 1):
						covered.append(row)
			for row in range(1, rows):
				if covered.count(row) != 1:
					errors.append("%s.tierRows: row %d must be in exactly one tier" % [p, row])
	for k in ["minElites", "minRests", "minEvents", "minShops"]:
		if not _is_non_neg_int(r.get(k)):
			errors.append("%s.%s: must be a non-negative integer" % [p, k])
	var rh = r.get("restHealPercent")
	if not JS.is_int(rh) or rh < 0 or rh > 100:
		errors.append(p + ".restHealPercent: must be an integer 0..100")
	var rw = r.get("rewardRarityWeights")
	if not (rw is Dictionary):
		errors.append(p + ".rewardRarityWeights: expected an object")
	else:
		check_keys(rw, ["combat", "elite", "boss"], p + ".rewardRarityWeights", errors)
		for k in ["combat", "elite", "boss"]:
			_check_rarity_weights(rw.get(k), "%s.rewardRarityWeights.%s" % [p, k], errors)
	if not _is_non_neg_int(r.get("startingGold")):
		errors.append(p + ".startingGold: must be a non-negative integer")
	var g = r.get("gold")
	if not (g is Dictionary):
		errors.append(p + ".gold: expected an object")
	else:
		check_keys(g, ["combat", "elite", "boss"], p + ".gold", errors)
		for k in ["combat", "elite", "boss"]:
			_check_int_range(g.get(k), "%s.gold.%s" % [p, k], errors)
	var sh = r.get("shop")
	if not (sh is Dictionary):
		errors.append(p + ".shop: expected an object")
	else:
		check_keys(sh, ["characterCards", "neutralCards", "rarityWeights", "prices", "removalPrice", "removalPriceStep", "upgradePrice"], p + ".shop", errors)
		for k in ["characterCards", "neutralCards", "removalPrice", "removalPriceStep", "upgradePrice"]:
			if not _is_non_neg_int(sh.get(k)):
				errors.append("%s.shop.%s: must be a non-negative integer" % [p, k])
		_check_rarity_weights(sh.get("rarityWeights"), p + ".shop.rarityWeights", errors)
		var pr = sh.get("prices")
		var pr_ok: bool = pr is Dictionary
		if pr_ok:
			for k in RARITIES:
				if not _is_non_neg_int(pr.get(k)):
					pr_ok = false
		if not pr_ok:
			errors.append(p + ".shop.prices: need non-negative integers common, uncommon, rare")
		else:
			check_keys(pr, RARITIES, p + ".shop.prices", errors)
	_check_rival_rules(r.get("rivals"), rows, int(r["floors"]) if _is_pos_int(r.get("floors")) else 0, errors)


static func _check_rival_rules(v, rows: int, floors: int, errors: Array) -> void:
	var p := "rules.run.rivals"
	if not (v is Dictionary):
		errors.append(p + ": expected an object")
		return
	check_keys(v, ["rows", "minPerFloor", "deckSize", "maxCopies", "health"], p, errors)
	var span := 0
	if rows != 0 and _check_row_range(v.get("rows"), p + ".rows", rows - 1, errors):
		if v["rows"]["from"] < 2:
			errors.append(p + ".rows: must be within rows 2..rows-1")
		else:
			span = v["rows"]["to"] - v["rows"]["from"] + 1
	if not _is_non_neg_int(v.get("minPerFloor")):
		errors.append(p + ".minPerFloor: must be a non-negative integer")
	var d = v.get("deckSize")
	if not (d is Dictionary) or not _is_pos_int(d.get("min")) or not _is_pos_int(d.get("max")) or d["min"] > d["max"] or d["max"] > 255:
		errors.append(p + ".deckSize: expected {min, max} with 1 <= min <= max <= 255")
	else:
		check_keys(d, ["min", "max"], p + ".deckSize", errors)
	if not _is_pos_int(v.get("maxCopies")) or v["maxCopies"] > 255:
		errors.append(p + ".maxCopies: must be an integer 1..255")
	var hp = v.get("health")
	if not (hp is Array) or (floors != 0 and hp.size() < floors):
		errors.append(p + ".health: expected one list of health values per floor")
		return
	for i in hp.size():
		var list = hp[i]
		var ok: bool = list is Array and not (span != 0 and list.size() != span)
		if ok:
			for x in list:
				if not (_is_pos_int(x) and x <= 9999):
					ok = false
		if not ok:
			errors.append("%s.health[%d]: expected %s health value(s) (integers 1..9999), one per row of %s.rows" % [p, i, str(span) if span != 0 else "one", p])


static func _check_rules(r, errors: Array) -> bool:
	var before := errors.size()
	if not (r is Dictionary):
		errors.append("rules: expected an object")
		return false
	var ints := [
		["energyUnitsPerEnergy", true], ["startingEnergy", false], ["energyRegenPerMs", false], ["reloadMs", false],
		["pulseMs", true], ["blockDecay", false], ["poisonDecay", true], ["overtimeStartMs", false], ["safetyStopMs", true],
		["minDurationMs", true], ["durationStepMs", true], ["minReloadMs", true], ["statCap", true],
	]
	var allowed := []
	for x in ints:
		allowed.append(x[0])
	allowed.append("draft")
	allowed.append("run")
	check_keys(r, allowed, "rules", errors)
	_check_run_rules(r.get("run"), errors)
	for x in ints:
		var ok: bool = _is_pos_int(r.get(x[0])) if x[1] else _is_non_neg_int(r.get(x[0]))
		if not ok:
			errors.append("rules.%s: invalid" % x[0])
	if _is_pos_int(r.get("minReloadMs")) and _is_non_neg_int(r.get("reloadMs")) and r["reloadMs"] < r["minReloadMs"]:
		errors.append("rules.reloadMs: must be at least rules.minReloadMs")
	if _is_pos_int(r.get("statCap")) and _is_pos_int(r.get("energyUnitsPerEnergy")) and r["statCap"] * r["energyUnitsPerEnergy"] > 0x7fffffff:
		errors.append("rules.statCap: statCap * energyUnitsPerEnergy must fit a 32-bit integer")
	var d = r.get("draft")
	if not (d is Dictionary):
		errors.append("rules.draft: expected an object")
	else:
		if not _is_pos_int(d.get("offerSize")):
			errors.append("rules.draft.offerSize: invalid")
		if not _is_pos_int(d.get("openingPicks")):
			errors.append("rules.draft.openingPicks: invalid")
		var pw = d.get("poolWeights")
		if not (pw is Dictionary) or not _is_non_neg_int(pw.get("character")) or not _is_non_neg_int(pw.get("neutral")) or pw["character"] + pw["neutral"] <= 0:
			errors.append("rules.draft.poolWeights: invalid")
		_check_rarity_weights(d.get("rarityWeights"), "rules.draft.rarityWeights", errors)
	return errors.size() == before


## Validate raw JSON content {cards, characters, enemies, rules}. Never fails hard:
## {ok: true, value: content} or {ok: false, errors}.
static func validate_content(raw: Dictionary) -> Dictionary:
	var errors := []
	var rules_ok := _check_rules(raw.get("rules"), errors)
	var rules = raw["rules"] if rules_ok else null

	if not (raw.get("cards") is Array):
		errors.append("cards: expected an array")
	var cards: Array = raw["cards"] if raw.get("cards") is Array else []
	for i in cards.size():
		_check_card(cards[i], i, rules, errors)
	var card_ids := {}
	for c in cards:
		if c is Dictionary and JS.is_str(c.get("id")):
			if card_ids.has(c["id"]):
				errors.append("card \"%s\": duplicate id" % c["id"])
			card_ids[c["id"]] = true

	if not (raw.get("characters") is Array):
		errors.append("characters: expected an array")
	var characters: Array = raw["characters"] if raw.get("characters") is Array else []
	var char_ids := {}
	for i in characters.size():
		var ch = characters[i]
		var p := "characters[%d]" % i
		if not (ch is Dictionary):
			errors.append(p + ": expected an object")
			continue
		check_keys(ch, ["id", "name", "title", "identity", "startingHealth"], p, errors)
		if not _is_one_of(CHARACTER_IDS, ch.get("id")):
			errors.append(p + ".id: must be one of " + ", ".join(PackedStringArray(CHARACTER_IDS)))
		elif char_ids.has(ch["id"]):
			errors.append(p + ".id: duplicate")
		else:
			char_ids[ch["id"]] = true
		if not JS.is_str(ch.get("name")):
			errors.append(p + ".name: required")
		if not JS.is_str(ch.get("title")):
			errors.append(p + ".title: required")
		if not JS.is_str(ch.get("identity")):
			errors.append(p + ".identity: required")
		if not _is_pos_int(ch.get("startingHealth")):
			errors.append(p + ".startingHealth: must be a positive integer")

	if not (raw.get("enemies") is Array):
		errors.append("enemies: expected an array")
	var enemies: Array = raw["enemies"] if raw.get("enemies") is Array else []
	var enemy_ids := {}
	for i in enemies.size():
		var e = enemies[i]
		var p := "enemies[%d]" % i
		if not (e is Dictionary):
			errors.append(p + ": expected an object")
			continue
		check_keys(e, ["id", "name", "kind", "tier", "health", "plan", "deck", "bonus", "floor"], p, errors)
		if e.has("floor") and not (_is_pos_int(e["floor"]) and e["floor"] <= MAX_FLOORS):
			errors.append("%s.floor: must be an integer 1..%d" % [p, MAX_FLOORS])
		if not _is_one_of(ENEMY_KINDS, e.get("kind")):
			errors.append(p + ".kind: must be one of " + ", ".join(PackedStringArray(ENEMY_KINDS)))
		elif e["kind"] == "normal" and not _is_one_of(ENEMY_TIERS, e.get("tier")):
			errors.append(p + ".tier: a normal enemy needs a tier (" + ", ".join(PackedStringArray(ENEMY_TIERS)) + ")")
		elif e["kind"] != "normal" and e.has("tier"):
			errors.append(p + ".tier: only normal enemies have a tier")
		if e.has("bonus"):
			errors.append_array(bonus_errors(e["bonus"], p + ".bonus"))
		if not _id_ok(e.get("id")):
			errors.append(p + ".id: must be kebab-case")
		elif enemy_ids.has(e["id"]):
			errors.append(p + ".id: duplicate")
		else:
			enemy_ids[e["id"]] = true
		if not JS.is_str(e.get("name")):
			errors.append(p + ".name: required")
		if not JS.is_str(e.get("plan")):
			errors.append(p + ".plan: required")
		if not _is_pos_int(e.get("health")):
			errors.append(p + ".health: must be a positive integer")
		var deck = e.get("deck")
		if not (deck is Array) or deck.size() == 0:
			errors.append(p + ".deck: expected a non-empty array of card ids or card instances")
		else:
			for j in deck.size():
				errors.append_array(_enemy_deck_entry_errors(deck[j], "%s.deck[%d]" % [p, j], card_ids, rules))

	var floors: int = rules["run"]["floors"] if rules != null else 1
	for f in range(1, floors + 1):
		var where := (" on floor %d" % f) if floors > 1 or f > 1 else ""
		for t in ENEMY_TIERS:
			if _count_enemies(enemies, f, "normal", t) < 2:
				errors.append("enemies: need at least 2 normal enemies in tier \"%s\"%s" % [t, where])
		if _count_enemies(enemies, f, "elite", null) < 2:
			errors.append("enemies: need at least 2 elites" + where)
		if _count_enemies(enemies, f, "boss", null) < 1:
			errors.append("enemies: need at least 1 boss" + where)

	if errors.size() > 0:
		return {"ok": false, "errors": errors}

	var by_card := {}
	for c in cards:
		by_card[c["id"]] = c
	var by_char := {}
	for c in characters:
		by_char[c["id"]] = c
	var by_enemy := {}
	for e in enemies:
		by_enemy[e["id"]] = e
	return {"ok": true, "value": {
		"cards": cards,
		"characters": characters,
		"enemies": enemies,
		"rules": raw["rules"],
		"card_by_id": by_card,
		"character_by_id": by_char,
		"enemy_by_id": by_enemy,
		"_cache": {},
	}}


static func _count_enemies(enemies: Array, f: int, kind: String, tier) -> int:
	var n := 0
	for e in enemies:
		if not (e is Dictionary):
			continue
		var fl = e.get("floor")
		if fl == null:
			fl = 1
		if not (JS.is_num(fl) and fl == f):
			continue
		if not (e.get("kind") is String and e["kind"] == kind):
			continue
		if tier != null and not (e.get("tier") is String and e["tier"] == tier):
			continue
		n += 1
	return n


static func _enemy_deck_entry_errors(entry, p: String, card_ids: Dictionary, rules) -> Array:
	if entry is String:
		return [] if card_ids.has(entry) else ["%s: unknown card id \"%s\"" % [p, entry]]
	if not (entry is Dictionary):
		return [p + ": expected a card id or {cardId, upgraded?, durationDeltaMs?}"]
	var errors := []
	check_keys(entry, ["cardId", "upgraded", "durationDeltaMs"], p, errors)
	if not JS.is_str(entry.get("cardId")):
		errors.append(p + ".cardId: required (a card id)")
	elif not card_ids.has(entry["cardId"]):
		errors.append("%s: unknown card id \"%s\"" % [p, entry["cardId"]])
	if entry.has("upgraded") and not (entry["upgraded"] is bool):
		errors.append(p + ".upgraded: must be true or false")
	var step: int = rules["durationStepMs"] if rules != null else 100
	if entry.has("durationDeltaMs"):
		var d = entry["durationDeltaMs"]
		if not (JS.is_safe_int(d) and int(d) % step == 0):
			errors.append("%s.durationDeltaMs: must be an integer multiple of %d" % [p, step])
	return errors


## Validate raw content and return it; on failure set a ContentError and return null.
static func load_content(raw: Dictionary):
	var r := validate_content(raw)
	if not r["ok"]:
		return Err.content_error(r["errors"])
	return r["value"]


## The text of a bundled content file (godot/content/<name>.json).
static func read_text(name: String) -> String:
	var f := FileAccess.open("res://content/%s.json" % name, FileAccess.READ)
	if f == null:
		push_error("cannot read content/%s.json" % name)
		return ""
	return f.get_as_text()


## A bundled content file, parsed (integers kept as integers).
static func read_json(name: String):
	return JS.parse_trusted(read_text(name))


## The game's bundled content (godot/content/*.json), validated once.
static func default_content() -> Dictionary:
	if _default == null:
		var c = load_content({
			"cards": read_json("cards"),
			"characters": read_json("characters"),
			"enemies": read_json("enemies"),
			"rules": read_json("rules"),
		})
		if c == null:
			push_error("bundled content is invalid: " + str(Err.take()))
			return {}
		_default = c
	return _default


static func get_card(id: String, content: Dictionary):
	var c = content["card_by_id"].get(id)
	if c == null:
		return Err.content_error(["unknown card id \"%s\"" % id])
	return c


static func get_character(id: String, content: Dictionary):
	var c = content["character_by_id"].get(id)
	if c == null:
		return Err.content_error(["unknown character id \"%s\"" % id])
	return c


static func get_enemy(id: String, content: Dictionary):
	var e = content["enemy_by_id"].get(id)
	if e == null:
		return Err.content_error(["unknown enemy id \"%s\"" % id])
	return e


## The cards a character can draft: their own cards, then the neutral cards, in content order.
static func card_pool(character_id: String, content: Dictionary) -> Array:
	var out := []
	for c in content["cards"]:
		if c["owner"] == character_id or c["owner"] == "neutral":
			out.append(c)
	return out
