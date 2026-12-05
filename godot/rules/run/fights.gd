## Running and recording a fight (port of src/run/fights.ts).
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Content = preload("res://rules/sim/content.gd")
const Battle = preload("res://rules/sim/battle.gd")
const Seeded = preload("res://rules/run/seeded.gd")

const BONUS_KEYS := ["block", "might", "thorns", "energy"]
const RIVAL_ENEMY_PREFIX := "rival:"


static func _field(b, k: String) -> int:
	if b == null:
		return 0
	var v = b.get(k)
	return 0 if v == null else v


## Two starting bonuses added together, each field capped at rules.statCap; only positive fields kept.
static func add_bonus(a, b, content: Dictionary) -> Dictionary:
	var out := {}
	for k in BONUS_KEYS:
		var v: int = mini(content["rules"]["statCap"], _field(a, k) + _field(b, k))
		if v > 0:
			out[k] = v
	return out


static func is_empty_bonus(b) -> bool:
	if b == null:
		return true
	for k in BONUS_KEYS:
		var v = b.get(k)
		if v != null and v != 0:
			return false
	return true


static func _extras_of(bonus, reload_ms: int, content: Dictionary) -> Dictionary:
	var out := {}
	if not is_empty_bonus(bonus):
		out["bonus"] = bonus.duplicate()
	if reload_ms != content["rules"]["reloadMs"]:
		out["reloadMs"] = reload_ms
	return out


static func player_extras(state: Dictionary, content: Dictionary) -> Dictionary:
	return _extras_of(state["bonus"], state["reloadMs"], content)


## opponent: {"enemy": EnemyDef, "enemyBonus": bonus|null} or {"rival": RivalFight}.
static func _opponent_combatant(o: Dictionary, content: Dictionary) -> Dictionary:
	if o.has("rival"):
		var snapshot: Dictionary = o["rival"]["snapshot"]
		var health: int = o["rival"]["health"]
		return JS.merged({"deck": snapshot["deck"].duplicate(), "health": health, "maxHealth": health}, _extras_of(snapshot["bonus"], snapshot["reloadMs"], content))
	var b := Battle.enemy_combatant(o["enemy"])
	if o["enemyBonus"] != null and not is_empty_bonus(o["enemyBonus"]):
		b["bonus"] = add_bonus(o["enemy"].get("bonus"), o["enemyBonus"], content)
	return b


static func _simulate(deck: Array, health: int, max_health: int, extras: Dictionary, opponent: Dictionary, battle_seed: int, content: Dictionary):
	var b := _opponent_combatant(opponent, content)
	return Battle.simulate_battle({"seed": battle_seed, "a": JS.merged({"deck": deck.duplicate(), "health": health, "maxHealth": max_health}, extras), "b": b}, content)


## The full BattleResult of a recorded fight (re-run from the record; cached per record content).
static func battle_of(record: Dictionary, content: Dictionary):
	var cache: Dictionary = content["_cache"].get_or_add("battles", {})
	var key := JS.stringify(record)
	var hit = cache.get(key)
	if hit != null:
		return hit
	var opponent: Dictionary
	if record["rival"] != null:
		opponent = {"rival": record["rival"]}
	else:
		var enemy = Content.get_enemy(record["enemyId"], content)
		if Err.failed():
			return null
		opponent = {"enemy": enemy, "enemyBonus": record["enemyBonus"]}
	var r = _simulate(record["deck"], record["healthBefore"], record["maxHealth"], _extras_of(record["bonus"], record["reloadMs"], content), opponent, record["battleSeed"], content)
	if Err.failed():
		return null
	if cache.size() > 200:
		cache.clear()
	cache[key] = r
	return r


## setup: {kind, enemy, rival, enemyBonus, eventId, gold, cardReward}.
static func record_fight(state: Dictionary, node: Dictionary, setup: Dictionary, content: Dictionary):
	var battle_seed := Seeded.battle_seed_for(state["seed"], node)
	var enemy_bonus = null
	if setup["enemyBonus"] != null and not is_empty_bonus(setup["enemyBonus"]):
		enemy_bonus = add_bonus(setup["enemyBonus"], null, content)
	var opponent: Dictionary = {"rival": setup["rival"]} if setup["rival"] != null else {"enemy": setup["enemy"], "enemyBonus": enemy_bonus}
	var result = _simulate(state["deck"], state["health"], state["maxHealth"], player_extras(state, content), opponent, battle_seed, content)
	if Err.failed():
		return null
	var final_health: int = Battle.state_at(result, result["endMs"], content)["a"]["health"]
	var record := {
		"floor": state["floor"],
		"nodeId": node["id"],
		"row": node["row"],
		"nodeType": setup["kind"],
		"eventId": setup["eventId"],
		"enemyId": (RIVAL_ENEMY_PREFIX + setup["rival"]["snapshot"]["characterId"]) if setup["rival"] != null else setup["enemy"]["id"],
		"rival": setup["rival"],
		"enemyBonus": null if setup["rival"] != null else enemy_bonus,
		"deck": state["deck"].duplicate(),
		"bonus": state["bonus"].duplicate(),
		"reloadMs": state["reloadMs"],
		"battleSeed": battle_seed,
		"healthBefore": state["health"],
		"maxHealth": state["maxHealth"],
		"healthAfter": maxi(1, final_health) if result["winner"] == "a" else maxi(0, final_health),
		"winner": result["winner"],
		"endMs": result["endMs"],
		"gold": setup["gold"],
		"cardReward": setup["cardReward"],
	}
	var cache: Dictionary = content["_cache"].get_or_add("battles", {})
	if cache.size() > 200:
		cache.clear()
	cache[JS.stringify(record)] = result
	return record


## The rival of a recorded rival fight, or null for any other fight.
static func rival_of_fight(record: Dictionary, content: Dictionary):
	var r = record["rival"]
	if r == null:
		return null
	var ch = Content.get_character(r["snapshot"]["characterId"], content)
	if Err.failed():
		return null
	return {
		"name": r["snapshot"]["name"],
		"characterId": r["snapshot"]["characterId"],
		"characterName": ch["name"],
		"characterTitle": ch["title"],
		"recordedFloor": r["snapshot"]["floor"],
		"recordedRow": r["snapshot"]["row"],
		"deck": r["snapshot"]["deck"].duplicate(),
		"bonus": r["snapshot"]["bonus"].duplicate(),
		"reloadMs": r["snapshot"]["reloadMs"],
		"health": r["health"],
		"source": r["source"],
	}


static func fight_opponent(record: Dictionary, content: Dictionary):
	var rival = rival_of_fight(record, content)
	if Err.failed():
		return null
	if rival != null:
		return {
			"kind": "rival",
			"name": rival["name"],
			"plan": "A rival: %s, %s, with a deck recorded on floor %d, row %d of another run." % [rival["characterName"], rival["characterTitle"], rival["recordedFloor"], rival["recordedRow"]],
			"health": rival["health"],
			"deck": rival["deck"].duplicate(),
			"bonus": rival["bonus"].duplicate(),
			"reloadMs": rival["reloadMs"],
			"enemy": null,
			"rival": rival,
		}
	var enemy = Content.get_enemy(record["enemyId"], content)
	if Err.failed():
		return null
	return {
		"kind": "enemy",
		"name": enemy["name"],
		"plan": enemy["plan"],
		"health": enemy["health"],
		"deck": enemy["deck"].duplicate(),
		"bonus": add_bonus(enemy.get("bonus"), record["enemyBonus"], content),
		"reloadMs": content["rules"]["reloadMs"],
		"enemy": enemy,
		"rival": null,
	}
