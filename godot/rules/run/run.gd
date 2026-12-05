## The run as plain state and pure transitions (port of src/run/run.ts).
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Content = preload("res://rules/sim/content.gd")
const Deck = preload("res://rules/sim/deck.gd")
const Draft = preload("res://rules/sim/draft.gd")
const Forecast = preload("res://rules/sim/forecast.gd")
const EventEngine = preload("res://rules/run/event_engine.gd")
const Events = preload("res://rules/run/events.gd")
const Fights = preload("res://rules/run/fights.gd")
const Map = preload("res://rules/run/map.gd")
const Rivals = preload("res://rules/run/rivals.gd")
const Seeded = preload("res://rules/run/seeded.gd")
const Shop = preload("res://rules/run/shop.gd")

const REORDER_PHASES := ["draft", "map", "encounter", "reward", "rest", "shop", "event", "floorCleared"]


# ---------------------------------------------------------------------------
# Starting a run
# ---------------------------------------------------------------------------

## createRun(seed, characterId, pools?, content?). pools: {collected?, bundled?}.
static func create_run(seed, character_id, pools: Dictionary, content: Dictionary):
	_check_start(seed, character_id, content)
	if Err.failed():
		return null
	var slots = Rivals.plan_rivals(seed, pools, content)
	if Err.failed():
		return null
	return _start_run(seed, character_id, slots, content)


static func _check_start(seed, character_id, content: Dictionary) -> void:
	if not JS.is_int(seed) or seed < 0 or seed > 0xFFFFFFFF:
		Err.run_error("createRun", "seed must be an unsigned 32-bit integer")
		return
	if not (character_id is String) or not content["character_by_id"].has(character_id):
		Err.run_error("createRun", "unknown character \"%s\"" % JS.js_str(character_id))


static func create_run_with_slots(seed, character_id, slots, content: Dictionary):
	_check_start(seed, character_id, content)
	if Err.failed():
		return null
	var checked = Rivals.check_rival_slots(int(seed), slots, content)
	if Err.failed():
		return null
	return _start_run(seed, character_id, checked, content)


static func _start_run(seed, character_id: String, rivals: Array, content: Dictionary):
	seed = int(seed)
	Events.events_of(content)
	if Err.failed():
		return null
	var character = Content.get_character(character_id, content)
	if Err.failed():
		return null
	var floors: int = content["rules"]["run"]["floors"]
	var boss_ids := []
	for i in floors:
		var boss = Seeded.choose_boss(seed, content, i + 1)
		if Err.failed():
			return null
		boss_ids.append(boss["id"])
	var map = Map.generate_map(seed, content, 1)
	if Err.failed():
		return null
	var offers = Draft.draft_offers(seed, character_id, null, content)
	if Err.failed():
		return null
	return {
		"seed": seed,
		"characterId": character_id,
		"maxHealth": character["startingHealth"],
		"health": character["startingHealth"],
		"gold": content["rules"]["run"]["startingGold"],
		"bonus": {},
		"reloadMs": content["rules"]["reloadMs"],
		"deck": [],
		"phase": "draft",
		"floor": 1,
		"map": map,
		"bossId": boss_ids[0],
		"bossIds": boss_ids,
		"draftOffers": offers,
		"path": [],
		"history": [],
		"reward": null,
		"shop": null,
		"event": null,
		"seenEvents": [],
		"removalsBought": 0,
		"outcome": null,
		"rivals": rivals,
		"actions": [],
	}


# ---------------------------------------------------------------------------
# Queries
# ---------------------------------------------------------------------------

static func get_node(state: Dictionary, id) :
	var n = Map.find_node(state["map"], id) if id is String else null
	if n == null:
		return Err.run_error("getNode", "no node \"%s\"" % JS.js_str(id))
	return n


static func current_node(state: Dictionary):
	var path: Array = state["path"]
	if path.is_empty():
		return null
	return get_node(state, path[path.size() - 1])


static func current_row(state: Dictionary):
	var n = current_node(state)
	if Err.failed():
		return null
	return 0 if n == null else n["row"]


static func selectable_nodes(state: Dictionary):
	if state["phase"] != "map":
		return []
	var cur = current_node(state)
	if Err.failed():
		return null
	if cur == null:
		var out := []
		for n in state["map"]["nodes"]:
			if n["row"] == 1:
				out.append(n["id"])
		return out
	return cur["next"].duplicate()


static func current_draft_offer(state: Dictionary):
	if state["phase"] != "draft":
		return null
	var i: int = state["deck"].size()
	return state["draftOffers"][i] if i < state["draftOffers"].size() else null


static func boss_of(state: Dictionary, content: Dictionary):
	return Content.get_enemy(state["bossId"], content)


static func floor_count(content: Dictionary) -> int:
	return content["rules"]["run"]["floors"]


static func boss_for_floor(state: Dictionary, floor, content: Dictionary):
	var i = int(floor) - 1 if JS.is_int(floor) else -1
	if i < 0 or i >= state["bossIds"].size():
		return Err.run_error("bossForFloor", "no floor %s" % JS.js_str(floor))
	return Content.get_enemy(state["bossIds"][i], content)


static func next_floor_info(state: Dictionary, content: Dictionary):
	if state["phase"] != "floorCleared":
		return null
	var boss = boss_for_floor(state, state["floor"] + 1, content)
	if Err.failed():
		return null
	return {"floor": state["floor"] + 1, "boss": boss}


static func current_fight(state: Dictionary):
	var phase: String = state["phase"]
	if phase != "fight" and phase != "reward" and phase != "over":
		return null
	var history: Array = state["history"]
	if history.is_empty():
		return null
	var last: Dictionary = history[history.size() - 1]
	if phase == "over":
		var path: Array = state["path"]
		var cur = path[path.size() - 1] if path.size() > 0 else null
		if last["nodeId"] != cur or last["floor"] != state["floor"]:
			return null
	return last


static func current_enemy(state: Dictionary, content: Dictionary):
	var f = current_fight(state)
	if f != null and f["rival"] == null:
		return Content.get_enemy(f["enemyId"], content)
	return null


static func current_rival(state: Dictionary, content: Dictionary):
	var f = current_fight(state)
	return Fights.rival_of_fight(f, content) if f != null else null


static func current_opponent(state: Dictionary, content: Dictionary):
	var f = current_fight(state)
	return Fights.fight_opponent(f, content) if f != null else null


static func rival_node_counts(state: Dictionary) -> Dictionary:
	var nodes := 0
	var with_deck := 0
	for s in state["rivals"]:
		if s["floor"] == state["floor"]:
			nodes += 1
			if s["snapshot"] != null:
				with_deck += 1
	return {"nodes": nodes, "withDeck": with_deck}


static func current_battle(state: Dictionary, content: Dictionary):
	var f = current_fight(state)
	return Fights.battle_of(f, content) if f != null else null


static func rest_heal_amount(state: Dictionary, content: Dictionary) -> int:
	var want := JS.fdiv(state["maxHealth"] * content["rules"]["run"]["restHealPercent"], 100)
	return maxi(0, mini(want, state["maxHealth"] - state["health"]))


static func upgradeable_slots(state: Dictionary) -> Array:
	var out := []
	for i in state["deck"].size():
		if not Deck.is_upgraded(state["deck"][i]):
			out.append(i)
	return out


static func can_upgrade_card(state: Dictionary) -> bool:
	return upgradeable_slots(state).size() > 0


static func upgrade_preview(entry, content: Dictionary):
	var before = Deck.resolve_card(entry, content)
	if Err.failed():
		return null
	var up = Deck.upgrade_instance(entry, content)
	if Err.failed():
		return null
	var after = Deck.resolve_card(up, content)
	if Err.failed():
		return null
	return {"before": before, "after": after}


static func first_pass_fizzles(deck: Array, extras: Dictionary, content: Dictionary):
	if deck.is_empty():
		return []
	var fc = Forecast.forecast_pass(deck, extras, content)
	if Err.failed():
		return null
	var out := []
	for c in fc["cards"]:
		if c["fizzles"]:
			out.append(c["slot"])
	return out


static func deck_fizzles(state: Dictionary, content: Dictionary):
	var extras := JS.merged(Fights.player_extras(state, content), {"health": maxi(1, state["health"]), "maxHealth": state["maxHealth"]})
	return first_pass_fizzles(state["deck"], extras, content)


static func fights_won(state: Dictionary) -> int:
	var n := 0
	for f in state["history"]:
		if f["winner"] == "a":
			n += 1
	return n


static func move_card(deck: Array, from, to):
	var out := deck.duplicate()
	if not JS.is_int(from) or not JS.is_int(to) or from < 0 or to < 0 or from >= out.size() or to >= out.size():
		return Err.run_error("moveCard", "slots must be in 0..%d" % (out.size() - 1))
	var card = out[int(from)]
	out.remove_at(int(from))
	out.insert(int(to), card)
	return out


# ---------------------------------------------------------------------------
# Transitions
# ---------------------------------------------------------------------------

static func _type_of(action: Dictionary) -> String:
	return JS.js_str(action["type"] if action.has("type") else JS.UNDEFINED)


static func _field(action: Dictionary, k: String):
	return action[k] if action.has(k) else JS.UNDEFINED


static func _need(state: Dictionary, action: Dictionary, phase: String) -> bool:
	if state["phase"] != phase:
		Err.run_error(_type_of(action), "only allowed in the \"%s\" phase (the run is in \"%s\")" % [phase, state["phase"]])
		return false
	return true


static func _need_index(action: Dictionary, index, length: int, what: String):
	if not JS.is_int(index) or index < 0 or index >= length:
		return Err.run_error(_type_of(action), "%s must be an integer in 0..%d" % [what, length - 1])
	return int(index)


## applyAction: the new state, or null with Err set (RunError for an illegal action).
static func apply_action(state: Dictionary, action: Dictionary, content: Dictionary):
	var next = _transition(state, action, content)
	if Err.failed():
		return null
	var logged := _copy_action(action, next)
	var actions: Array = state["actions"]
	var last = actions[actions.size() - 1] if actions.size() > 0 else null
	var out: Array
	if logged["type"] == "reorderDeck" and last != null and last["type"] == "reorderDeck":
		out = actions.slice(0, actions.size() - 1)
		out.append(logged)
	else:
		out = actions.duplicate()
		out.append(logged)
	return JS.merged(next, {"actions": out})


static func _copy_action(a: Dictionary, next: Dictionary) -> Dictionary:
	match a["type"]:
		"draftPick", "takeReward", "restUpgrade", "buyCard", "buyRemoval", "buyUpgrade", "chooseEventOption", "pickEventCard", "takeEventCard":
			return {"type": a["type"], "index": a["index"]}
		"chooseNode":
			return {"type": a["type"], "nodeId": a["nodeId"]}
		"reorderDeck":
			var deck := []
			for e in next["deck"]:
				deck.append(e if e is String else e.duplicate())
			return {"type": a["type"], "deck": deck}
	return {"type": a["type"]}


static func _appended(arr: Array, x) -> Array:
	var out := arr.duplicate()
	out.append(x)
	return out


static func _start_fight(state: Dictionary, action: Dictionary, content: Dictionary):
	var node = current_node(state)
	if Err.failed():
		return null
	var history: Array = state["history"]
	var prev = history[history.size() - 1]["enemyId"] if history.size() > 0 else null
	if state["phase"] == "encounter" and node["type"] == "rival":
		var slot = null
		for s in state["rivals"]:
			if s["floor"] == state["floor"] and s["nodeId"] == node["id"]:
				slot = s
				break
		if slot != null and slot["snapshot"] != null and slot["source"] != null:
			var hp = Rivals.rival_health_for(node["floor"], node["row"], content)
			if Err.failed():
				return null
			var rival := {"snapshot": slot["snapshot"], "source": slot["source"], "health": hp}
			var record = Fights.record_fight(state, node, {"kind": "rival", "enemy": null, "rival": rival, "enemyBonus": null, "eventId": null, "gold": Seeded.fight_gold_for(state["seed"], node, "rival", content), "cardReward": true}, content)
			if Err.failed():
				return null
			return JS.merged(state, {"history": _appended(history, record), "phase": "fight"})
		var enemy = Seeded.choose_enemy(state["seed"], node, state["bossId"], prev, content)
		if Err.failed():
			return null
		var record = Fights.record_fight(state, node, {"kind": "elite", "enemy": enemy, "rival": null, "enemyBonus": null, "eventId": null, "gold": Seeded.fight_gold_for(state["seed"], node, "elite", content), "cardReward": true}, content)
		if Err.failed():
			return null
		return JS.merged(state, {"history": _appended(history, record), "phase": "fight"})
	if state["phase"] == "encounter":
		var kind: String = Seeded.fight_kind_of(node)
		var enemy = Seeded.choose_enemy(state["seed"], node, state["bossId"], prev, content)
		if Err.failed():
			return null
		var record = Fights.record_fight(state, node, {"kind": kind, "enemy": enemy, "rival": null, "enemyBonus": null, "eventId": null, "gold": Seeded.fight_gold_for(state["seed"], node, kind, content), "cardReward": true}, content)
		if Err.failed():
			return null
		return JS.merged(state, {"history": _appended(history, record), "phase": "fight"})
	var ev = state["event"]
	if state["phase"] == "event" and ev != null and ev["step"] != null and ev["step"]["kind"] == "fight":
		var f: Dictionary = ev["step"]["effect"]
		var kind := "combat" if f["kind"] == "normal" else "elite"
		var enemy = Seeded.choose_event_enemy(state["seed"], node, f["kind"], prev, content)
		if Err.failed():
			return null
		var gold: int = Seeded.fight_gold_for(state["seed"], node, kind, content) if f["standardRewards"] else 0
		var record = Fights.record_fight(state, node, {"kind": kind, "enemy": enemy, "rival": null, "enemyBonus": f.get("enemyBonus"), "eventId": ev["eventId"], "gold": gold, "cardReward": f["standardRewards"]}, content)
		if Err.failed():
			return null
		var queue: Array = f.get("onWin", []).duplicate()
		queue.append_array(ev["queue"])
		return JS.merged(state, {"history": _appended(history, record), "phase": "fight", "event": JS.merged(ev, {"step": null, "queue": queue})})
	return Err.run_error(_type_of(action), "the event has no fight waiting" if state["phase"] == "event" else "only allowed in the \"encounter\" phase or at an event's fight (the run is in \"%s\")" % state["phase"])


static func _after_win(state: Dictionary, node_id: String, content: Dictionary):
	if state["event"] != null and state["event"]["nodeId"] == node_id:
		return EventEngine.continue_event(state, content)
	var node = get_node(state, node_id)
	if Err.failed():
		return null
	if node["type"] != "boss":
		return JS.merged(state, {"phase": "map"})
	if state["floor"] >= content["rules"]["run"]["floors"]:
		return JS.merged(state, {"phase": "over", "outcome": "victory"})
	return JS.merged(state, {"health": state["maxHealth"], "phase": "floorCleared"})


static func _transition(state: Dictionary, action: Dictionary, content: Dictionary):
	var type = action.get("type")
	match type:
		"draftPick":
			if not _need(state, action, "draft"):
				return null
			var offer: Array = state["draftOffers"][state["deck"].size()]
			var i = _need_index(action, _field(action, "index"), offer.size(), "index")
			if Err.failed():
				return null
			var deck := _appended(state["deck"], offer[i])
			return JS.merged(state, {"deck": deck, "phase": "map" if deck.size() >= state["draftOffers"].size() else "draft"})
		"chooseNode":
			if not _need(state, action, "map"):
				return null
			var node_id = _field(action, "nodeId")
			var sel = selectable_nodes(state)
			if Err.failed():
				return null
			if not (node_id is String and sel.has(node_id)):
				return Err.run_error("chooseNode", "node \"%s\" is not selectable now (selectable: %s)" % [JS.js_str(node_id), ", ".join(PackedStringArray(sel))])
			var node = get_node(state, node_id)
			if Err.failed():
				return null
			var moved := JS.merged(state, {"path": _appended(state["path"], node["id"])})
			match node["type"]:
				"rest":
					return JS.merged(moved, {"phase": "rest"})
				"shop":
					var items = Seeded.shop_stock_for(state["seed"], state["characterId"], node, content)
					if Err.failed():
						return null
					return JS.merged(moved, {"phase": "shop", "shop": {"nodeId": node["id"], "items": items, "removalBought": false, "upgradeBought": false}})
				"event":
					return EventEngine.enter_event(moved, node, content)
			return JS.merged(moved, {"phase": "encounter"})
		"startFight":
			return _start_fight(state, action, content)
		"finishFight":
			if not _need(state, action, "fight"):
				return null
			var history: Array = state["history"]
			var f: Dictionary = history[history.size() - 1]
			var won: bool = f["winner"] == "a"
			var s := JS.merged(state, {"health": f["healthAfter"]})
			if s["event"] != null and f["eventId"] != null:
				s = JS.merged(s, {"event": JS.merged(s["event"], {"log": _appended(s["event"]["log"], {"kind": "fight", "won": won, "enemyId": f["enemyId"]})})})
			if not won:
				return JS.merged(s, {"phase": "over", "outcome": "defeat"})
			s = JS.merged(s, {"gold": s["gold"] + f["gold"]})
			if f["cardReward"]:
				var node = get_node(state, f["nodeId"])
				if Err.failed():
					return null
				var offer = Seeded.reward_offer_for_kind(state["seed"], state["characterId"], node, f["nodeType"], content)
				if Err.failed():
					return null
				return JS.merged(s, {"phase": "reward", "reward": {"nodeId": node["id"], "offer": offer, "gold": f["gold"]}})
			return _after_win(s, f["nodeId"], content)
		"takeReward", "skipReward":
			if not _need(state, action, "reward"):
				return null
			var reward: Dictionary = state["reward"]
			var deck: Array = state["deck"]
			if type == "takeReward":
				var i = _need_index(action, _field(action, "index"), reward["offer"].size(), "index")
				if Err.failed():
					return null
				deck = _appended(deck, reward["offer"][i])
			return _after_win(JS.merged(state, {"deck": deck, "reward": null}), reward["nodeId"], content)
		"restHeal":
			if not _need(state, action, "rest"):
				return null
			return JS.merged(state, {"health": state["health"] + rest_heal_amount(state, content), "phase": "map"})
		"restUpgrade":
			if not _need(state, action, "rest"):
				return null
			var i = _need_index(action, _field(action, "index"), state["deck"].size(), "index")
			if Err.failed():
				return null
			if Deck.is_upgraded(state["deck"][i]):
				return Err.run_error("restUpgrade", "the card at slot %d is already upgraded" % i)
			var deck: Array = state["deck"].duplicate()
			deck[i] = Deck.upgrade_instance(deck[i], content)
			if Err.failed():
				return null
			return JS.merged(state, {"deck": deck, "phase": "map"})
		"buyCard":
			return Shop.buy_card(state, _field(action, "index"), content)
		"buyRemoval":
			return Shop.buy_removal(state, _field(action, "index"), content)
		"buyUpgrade":
			return Shop.buy_upgrade(state, _field(action, "index"), content)
		"leaveShop":
			return Shop.leave_shop(state)
		"chooseEventOption":
			return EventEngine.choose_event_option(state, _field(action, "index"), content)
		"pickEventCard":
			return EventEngine.pick_event_card(state, _field(action, "index"), content)
		"takeEventCard":
			return EventEngine.take_event_card(state, _field(action, "index"), content)
		"leaveEvent":
			return EventEngine.leave_event(state)
		"nextFloor":
			if not _need(state, action, "floorCleared"):
				return null
			var fl: int = state["floor"] + 1
			var map = Map.generate_map(state["seed"], content, fl)
			if Err.failed():
				return null
			return JS.merged(state, {"floor": fl, "map": map, "bossId": state["bossIds"][fl - 1], "path": [], "phase": "map"})
		"reorderDeck":
			if not REORDER_PHASES.has(state["phase"]):
				return Err.run_error("reorderDeck", "the deck can only be reordered between fights (the run is in \"%s\")" % state["phase"])
			var nxt = _field(action, "deck")
			var bad: bool = not (nxt is Array)
			if not bad:
				for e in nxt:
					if Deck.instance_errors(e, "card", content).size() > 0:
						bad = true
						break
			if bad:
				return Err.run_error("reorderDeck", "the new order must contain exactly the same cards as the deck")
			var deck := []
			for e in nxt:
				deck.append(Deck.normalize_instance(e, content))
			var cur := []
			for e in state["deck"]:
				cur.append(Deck.normalize_instance(e, content))
			if not _same_cards(deck, cur):
				return Err.run_error("reorderDeck", "the new order must contain exactly the same cards as the deck")
			var event = EventEngine.remap_event_targets(state, deck, func(e): return Deck.instance_key(e)) if state["event"] != null else null
			return JS.merged(state, {"deck": deck, "event": event})
	return Err.run_error(JS.js_str(type if action.has("type") else JS.UNDEFINED), "unknown action")


## tryApplyAction: {ok: true, state} or {ok: false, error} for a RunError; other errors stay set.
static func try_apply_action(state: Dictionary, action: Dictionary, content: Dictionary):
	var s = apply_action(state, action, content)
	if Err.failed():
		if Err.current["kind"] == "RunError":
			return {"ok": false, "error": Err.take()["message"]}
		return null
	return {"ok": true, "state": s}


static func _same_cards(a: Array, b: Array) -> bool:
	if a.size() != b.size():
		return false
	var count := {}
	for x in b:
		var k := Deck.instance_key(x)
		count[k] = count.get(k, 0) + 1
	for x in a:
		var k := Deck.instance_key(x)
		var c: int = count.get(k, 0)
		if c == 0:
			return false
		count[k] = c - 1
	return true
