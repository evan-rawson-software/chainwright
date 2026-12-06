## The event engine (port of src/run/eventEngine.ts): draws an event for a node, applies a choice's
## effects in order (pausing for card choices and the event's fight), and answers screen queries.
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Deck = preload("res://rules/sim/deck.gd")
const Rng = preload("res://rules/sim/rng.gd")
const Events = preload("res://rules/run/events.gd")
const Fights = preload("res://rules/run/fights.gd")
const Map = preload("res://rules/run/map.gd")
const Seeded = preload("res://rules/run/seeded.gd")
const Streams = preload("res://rules/run/streams.gd")


static func choose_event(state: Dictionary, node: Dictionary, content: Dictionary):
	var all = Events.events_of(content)
	if Err.failed():
		return null
	var eligible := []
	for e in all:
		var p = Events.requirements_problem(state, e.get("requires"), content)
		if Err.failed():
			return null
		if p == null:
			eligible.append(e)
	var unseen := []
	for e in eligible:
		if not state["seenEvents"].has(e["id"]):
			unseen.append(e)
	var pool: Array
	if unseen.size() > 0:
		pool = unseen
	elif eligible.size() > 0:
		pool = eligible
	else:
		pool = []
		for e in all:
			if not (e.get("requires") is Array and e["requires"].size() > 0):
				pool.append(e)
	if pool.size() == 0:
		return Err.run_error("chooseEvent", "no event can be drawn")
	return pool[Rng.next_int(Rng.create_rng(state["seed"], Streams.RUN_STREAM["event"] + Streams.node_key(node)), pool.size())]


static func enter_event(state: Dictionary, node: Dictionary, content: Dictionary):
	var def = choose_event(state, node, content)
	if Err.failed():
		return null
	var event := {
		"nodeId": node["id"],
		"eventId": def["id"],
		"choice": null,
		"outcomes": [],
		"step": null,
		"queue": [],
		"lastTargets": [],
		"rng": Rng.create_rng(state["seed"], Streams.RUN_STREAM["eventRandom"] + Streams.node_key(node)),
		"chances": 0,
		"log": [],
		"done": false,
	}
	var seen: Array = state["seenEvents"].duplicate()
	seen.append(def["id"])
	return JS.merged(state, {"event": event, "seenEvents": seen, "phase": "event"})


# ---------------------------------------------------------------------------
# Card-targeting effects
# ---------------------------------------------------------------------------

static func eligible_slots(deck: Array, op: String, filter, exclude: Array, content: Dictionary):
	if op == "removeCard" and deck.size() <= 1:
		return []
	var out := []
	for slot in deck.size():
		if exclude.has(slot):
			continue
		var entry = deck[slot]
		if op == "upgradeCard" and Deck.is_upgraded(entry):
			continue
		var m = Events.matches_filter(entry, filter, content)
		if Err.failed():
			return null
		if not m:
			continue
		out.append(slot)
	return out


static func _canonical_order(deck: Array, slots: Array) -> Array:
	return JS.stable_sort(slots, func(a, b):
		var ka := Deck.instance_key(deck[a])
		var kb := Deck.instance_key(deck[b])
		var c := JS.utf16_cmp(ka, kb)
		return c if c != 0 else a - b)


static func _with_log(state: Dictionary, entry: Dictionary) -> Dictionary:
	var log: Array = state["event"]["log"].duplicate()
	log.append(entry)
	return JS.merged(state["event"], {"log": log})


## Apply a card op to one slot: {state, target (int|null), shift (Callable: slot -> int|null)}.
static func _apply_card_op(state: Dictionary, op: String, slot: int, amount_ms, content: Dictionary) -> Variant:
	var ev: Dictionary = state["event"]
	var deck: Array = state["deck"].duplicate()
	var entry = deck[slot]
	var same := func(s): return s
	match op:
		"removeCard":
			deck.remove_at(slot)
			return {
				"state": JS.merged(state, {"deck": deck, "event": _with_log(state, {"kind": "cardRemoved", "entry": entry, "slot": slot})}),
				"target": null,
				"shift": func(s): return null if s == slot else (s - 1 if s > slot else s),
			}
		"upgradeCard":
			var after = Deck.upgrade_instance(entry, content)
			if Err.failed():
				return null
			deck[slot] = after
			return {"state": JS.merged(state, {"deck": deck, "event": _with_log(state, {"kind": "cardUpgraded", "before": entry, "after": after, "slot": slot})}), "target": slot, "shift": same}
		"duplicateCard":
			var copy = entry if entry is String else entry.duplicate()
			deck.insert(slot + 1, copy)
			return {
				"state": JS.merged(state, {"deck": deck, "event": _with_log(state, {"kind": "cardDuplicated", "entry": entry, "slot": slot + 1})}),
				"target": slot,
				"shift": func(s): return s + 1 if s > slot else s,
			}
		"transformCard":
			var rng: Dictionary = ev["rng"].duplicate()
			var id: String = entry if entry is String else entry["cardId"]
			var after = Seeded.draw_card(rng, state["characterId"], {}, {id: true}, content)
			if after == null:
				after = id
			deck[slot] = after
			var event := JS.merged(_with_log(state, {"kind": "cardTransformed", "before": entry, "after": after, "slot": slot}), {"rng": rng})
			return {"state": JS.merged(state, {"deck": deck, "event": event}), "target": slot, "shift": same}
		"changeDuration":
			var after = Deck.change_instance_duration(entry, amount_ms if amount_ms != null else 0, content)
			if Err.failed():
				return null
			deck[slot] = after
			return {"state": JS.merged(state, {"deck": deck, "event": _with_log(state, {"kind": "durationChanged", "before": entry, "after": after, "slot": slot})}), "target": slot, "shift": same}
	return null


static func _apply_tracked(state: Dictionary, op: String, slot: int, amount_ms, tracked: Array, content: Dictionary):
	var r = _apply_card_op(state, op, slot, amount_ms, content)
	if Err.failed():
		return null
	var moved := []
	for s in tracked:
		var m = r["shift"].call(s)
		if m != null:
			moved.append(m)
	if r["target"] != null:
		moved.append(r["target"])
	return {"state": r["state"], "tracked": moved}


# ---------------------------------------------------------------------------
# Applying effects
# ---------------------------------------------------------------------------

static func _with_event(state: Dictionary, patch: Dictionary) -> Dictionary:
	return JS.merged(state, {"event": JS.merged(state["event"], patch)})


static func _logged(state: Dictionary, entry: Dictionary) -> Dictionary:
	var log: Array = state["event"]["log"].duplicate()
	log.append(entry)
	return _with_event(state, {"log": log})


static func _appended(arr: Array, x) -> Array:
	var out := arr.duplicate()
	out.append(x)
	return out


static func _apply_effect(state: Dictionary, e: Dictionary, content: Dictionary):
	var rules: Dictionary = content["rules"]
	match e["op"]:
		"heal":
			var health: int = mini(state["maxHealth"], state["health"] + e["amount"])
			return _logged(JS.merged(state, {"health": health}), {"kind": "health", "amount": health - state["health"]})
		"loseHealth":
			var health: int = maxi(1, state["health"] - e["amount"])
			return _logged(JS.merged(state, {"health": health}), {"kind": "health", "amount": health - state["health"]})
		"changeMaxHealth":
			var max_health: int = maxi(1, state["maxHealth"] + e["amount"])
			var change: int = max_health - state["maxHealth"]
			var health: int = state["health"] + change if change > 0 else mini(state["health"], max_health)
			var s := _logged(JS.merged(state, {"maxHealth": max_health, "health": health}), {"kind": "maxHealth", "amount": change})
			if health != state["health"]:
				s = _logged(s, {"kind": "health", "amount": health - state["health"]})
			return s
		"gainGold":
			return _logged(JS.merged(state, {"gold": state["gold"] + e["amount"]}), {"kind": "gold", "amount": e["amount"]})
		"loseGold":
			var gold: int = maxi(0, state["gold"] - e["amount"])
			return _logged(JS.merged(state, {"gold": gold}), {"kind": "gold", "amount": gold - state["gold"]})
		"addCard":
			return _logged(JS.merged(state, {"deck": _appended(state["deck"], e["card"])}), {"kind": "cardAdded", "entry": e["card"], "slot": state["deck"].size()})
		"addRandomCard":
			var count: int = e.get("count", 1)
			var choice_of: int = e.get("choiceOf", 1)
			var rng: Dictionary = state["event"]["rng"].duplicate()
			if choice_of > 1:
				var offer := Seeded.draw_distinct_cards(rng, state["characterId"], e, choice_of, content)
				return _with_event(state, {"rng": rng, "step": {"kind": "takeCard", "offer": offer, "remaining": count, "effect": e}})
			var s := _with_event(state, {"rng": rng})
			for i in count:
				var id = Seeded.draw_card(rng, state["characterId"], e, {}, content)
				if id == null:
					break
				s = _logged(JS.merged(s, {"deck": _appended(s["deck"], id)}), {"kind": "cardAdded", "entry": id, "slot": s["deck"].size()})
			return _with_event(s, {"rng": rng})
		"removeCard", "upgradeCard", "duplicateCard", "transformCard", "changeDuration":
			var op: String = e["op"]
			var count: int = e.get("count", 1) if (op == "removeCard" or op == "upgradeCard") else 1
			var amount_ms = e["amountMs"] if op == "changeDuration" else null
			var filter = e.get("filter")
			if e["mode"] == "choose":
				var el = eligible_slots(state["deck"], op, filter, [], content)
				if Err.failed():
					return null
				if el.size() == 0:
					return _with_event(state, {"lastTargets": []})
				return _with_event(state, {"step": {"kind": "chooseCard", "op": op, "remaining": count, "filter": filter, "amountMs": amount_ms, "targets": []}})
			if e["mode"] == "same":
				var s := state
				var el = eligible_slots(s["deck"], op, filter, [], content)
				if Err.failed():
					return null
				var pending := []
				for x in el:
					if state["event"]["lastTargets"].has(x):
						pending.append(x)
				var done := []
				while pending.size() > 0:
					var slot: int = pending[0]
					var rest := pending.slice(1)
					var r = _apply_card_op(s, op, slot, amount_ms, content)
					if Err.failed():
						return null
					s = r["state"]
					var nd := []
					for x in done:
						nd.append(r["shift"].call(x))
					done = nd
					if r["target"] != null:
						done.append(r["target"])
					var np := []
					for x in rest:
						np.append(r["shift"].call(x))
					pending = np
				return _with_event(s, {"lastTargets": done})
			# random
			var s := state
			var targets := []
			for i in count:
				var el = eligible_slots(s["deck"], op, filter, targets, content)
				if Err.failed():
					return null
				var slots := _canonical_order(s["deck"], el)
				if slots.size() == 0:
					break
				var rng: Dictionary = s["event"]["rng"].duplicate()
				var slot: int = slots[Rng.next_int(rng, slots.size())]
				s = _with_event(s, {"rng": rng})
				var r = _apply_tracked(s, op, slot, amount_ms, targets, content)
				if Err.failed():
					return null
				s = r["state"]
				targets = r["tracked"]
			return _with_event(s, {"lastTargets": targets})
		"fight":
			return _with_event(state, {"step": {"kind": "fight", "effect": e}})
		"chance":
			var ev: Dictionary = state["event"]
			var node = Map.find_node(state["map"], ev["nodeId"])
			var rng := Rng.create_rng(state["seed"], Streams.RUN_STREAM["eventChance"] + Streams.node_key(node) * 8 + ev["chances"])
			var ws := []
			for o in e["outcomes"]:
				ws.append(o["weight"])
			var index := Rng.pick_weighted(rng, ws)
			var o: Dictionary = e["outcomes"][index]
			var queue: Array = o["effects"].duplicate()
			queue.append_array(ev["queue"])
			return _with_event(state, {
				"chances": ev["chances"] + 1,
				"outcomes": _appended(ev["outcomes"], o["outcome"]),
				"queue": queue,
				"log": _appended(ev["log"], {"kind": "chance", "index": index, "outcome": o["outcome"]}),
			})
		"startingBonus":
			var given: Dictionary = e.duplicate()
			given.erase("op")
			return _logged(JS.merged(state, {"bonus": Fights.add_bonus(state["bonus"], given, content)}), {"kind": "startingBonus", "bonus": Fights.add_bonus(given, null, content)})
		"changeReload":
			var reload_ms: int = maxi(rules["minReloadMs"], state["reloadMs"] + e["amountMs"])
			return _logged(JS.merged(state, {"reloadMs": reload_ms}), {"kind": "reload", "before": state["reloadMs"], "after": reload_ms})
	return state


## Apply queued effects until one waits for the player (a step) or none remain (done).
static func continue_event(state: Dictionary, content: Dictionary):
	var s := JS.merged(state, {"phase": "event"})
	while s["event"]["step"] == null and s["event"]["queue"].size() > 0:
		var q: Array = s["event"]["queue"]
		var effect: Dictionary = q[0]
		s = _with_event(s, {"queue": q.slice(1)})
		var n = _apply_effect(s, effect, content)
		if Err.failed():
			return null
		s = n
	if s["event"]["step"] == null and s["event"]["queue"].size() == 0:
		s = _with_event(s, {"done": true})
	return s


# ---------------------------------------------------------------------------
# Actions
# ---------------------------------------------------------------------------

static func _need_event(state: Dictionary, action: String):
	if state["phase"] != "event" or state["event"] == null:
		return Err.run_error(action, "only allowed in the \"event\" phase (the run is in \"%s\")" % state["phase"])
	return state["event"]


static func _need_index(action: String, index, length: int, what: String):
	if not JS.is_int(index) or index < 0 or index >= length:
		return Err.run_error(action, ("there is no %s to choose" % what) if length == 0 else "%s must be an integer in 0..%d" % [what, length - 1])
	return int(index)


static func choose_event_option(state: Dictionary, index, content: Dictionary):
	var ev = _need_event(state, "chooseEventOption")
	if Err.failed():
		return null
	if ev["choice"] != null:
		return Err.run_error("chooseEventOption", "a choice has already been made")
	var def = Events.get_event(ev["eventId"], content)
	if Err.failed():
		return null
	var i = _need_index("chooseEventOption", index, def["choices"].size(), "index")
	if Err.failed():
		return null
	var choice: Dictionary = def["choices"][i]
	var status = Events.choice_status(state, choice, content)
	if Err.failed():
		return null
	if not status["available"]:
		return Err.run_error("chooseEventOption", "choice %d is not available (%s)" % [i, status["reason"]])
	var s := _with_event(state, {"choice": i, "outcomes": [choice["outcome"]], "queue": choice["effects"].duplicate(), "lastTargets": []})
	return continue_event(s, content)


static func pick_event_card(state: Dictionary, index, content: Dictionary):
	var ev = _need_event(state, "pickEventCard")
	if Err.failed():
		return null
	var step = ev["step"]
	if step == null or step["kind"] != "chooseCard":
		return Err.run_error("pickEventCard", "the event is not waiting for a card choice")
	var slots = eligible_slots(state["deck"], step["op"], step["filter"], step["targets"], content)
	if Err.failed():
		return null
	if not JS.is_num(index) or not slots.has(index):
		var listed := PackedStringArray()
		for x in slots:
			listed.append(str(x))
		var joined := ", ".join(listed)
		return Err.run_error("pickEventCard", "slot %s cannot be chosen (eligible: %s)" % [JS.js_str(index), joined if joined != "" else "none"])
	var r = _apply_tracked(state, step["op"], int(index), step["amountMs"], step["targets"], content)
	if Err.failed():
		return null
	var s: Dictionary = r["state"]
	var remaining: int = step["remaining"] - 1
	var more := false
	if remaining > 0:
		var el = eligible_slots(s["deck"], step["op"], step["filter"], r["tracked"], content)
		if Err.failed():
			return null
		more = el.size() > 0
	if more:
		s = _with_event(s, {"step": JS.merged(step, {"remaining": remaining, "targets": r["tracked"]})})
	else:
		s = _with_event(s, {"step": null, "lastTargets": r["tracked"]})
	return continue_event(s, content)


static func take_event_card(state: Dictionary, index, content: Dictionary):
	var ev = _need_event(state, "takeEventCard")
	if Err.failed():
		return null
	var step = ev["step"]
	if step == null or step["kind"] != "takeCard":
		return Err.run_error("takeEventCard", "the event is not offering cards")
	var i = _need_index("takeEventCard", index, step["offer"].size(), "index")
	if Err.failed():
		return null
	var id: String = step["offer"][i]
	var s := _logged(JS.merged(state, {"deck": _appended(state["deck"], id)}), {"kind": "cardAdded", "entry": id, "slot": state["deck"].size()})
	if step["remaining"] > 1:
		var rng: Dictionary = s["event"]["rng"].duplicate()
		var offer := Seeded.draw_distinct_cards(rng, state["characterId"], step["effect"], step["effect"].get("choiceOf", 1), content)
		s = _with_event(s, {"rng": rng, "step": JS.merged(step, {"offer": offer, "remaining": step["remaining"] - 1})})
	else:
		s = _with_event(s, {"step": null})
	return continue_event(s, content)


static func leave_event(state: Dictionary):
	var ev = _need_event(state, "leaveEvent")
	if Err.failed():
		return null
	if not ev["done"]:
		return Err.run_error("leaveEvent", "make a choice first" if ev["choice"] == null else "the event is waiting for you (answer its step first)")
	return JS.merged(state, {"event": null, "phase": "map"})


## Carry the event's tracked slots through a reorder. key: Callable(entry) -> String.
static func remap_event_targets(state: Dictionary, new_deck: Array, key: Callable):
	var ev = state["event"]
	if ev == null:
		return null
	var used := {}
	var remap := func(slots: Array) -> Array:
		var out := []
		for s in slots:
			var k: String = key.call(state["deck"][s])
			var to := -1
			for i in new_deck.size():
				if not used.has(i) and key.call(new_deck[i]) == k:
					to = i
					break
			used[to] = true
			out.append(to)
		return out
	var last_targets: Array = remap.call(ev["lastTargets"])
	var step = ev["step"]
	if step != null and step["kind"] == "chooseCard":
		step = JS.merged(step, {"targets": remap.call(step["targets"])})
	return JS.merged(ev, {"lastTargets": last_targets, "step": step})


# ---------------------------------------------------------------------------
# Queries
# ---------------------------------------------------------------------------

static func current_event(state: Dictionary, content: Dictionary):
	var ev = state["event"]
	if ev == null:
		return null
	var def = Events.get_event(ev["eventId"], content)
	if Err.failed():
		return null
	var choices := []
	for index in def["choices"].size():
		var c: Dictionary = def["choices"][index]
		var st = Events.choice_status(state, c, content)
		if Err.failed():
			return null
		choices.append(JS.merged({"index": index, "label": c["label"], "summary": c["summary"]}, st))
	return {
		"event": def,
		"choices": choices,
		"chosen": ev["choice"],
		"outcomes": ev["outcomes"].duplicate(),
		"step": ev["step"],
		"log": ev["log"].duplicate(),
		"done": ev["done"],
	}


static func pending_card_choice(state: Dictionary, content: Dictionary):
	var step = state["event"]["step"] if (state["phase"] == "event" and state["event"] != null) else null
	if step == null or step["kind"] != "chooseCard":
		return null
	var eligible = eligible_slots(state["deck"], step["op"], step["filter"], step["targets"], content)
	if Err.failed():
		return null
	var previews := []
	for slot in eligible:
		var entry = state["deck"][slot]
		var before = Deck.resolve_card(entry, content)
		var after = null
		if step["op"] == "upgradeCard":
			after = Deck.resolve_card(Deck.upgrade_instance(entry, content), content)
		elif step["op"] == "changeDuration":
			after = Deck.resolve_card(Deck.change_instance_duration(entry, step["amountMs"] if step["amountMs"] != null else 0, content), content)
		if Err.failed():
			return null
		previews.append({"slot": slot, "before": before, "after": after})
	return {
		"op": step["op"],
		"remaining": step["remaining"],
		"eligible": eligible,
		"filter": step["filter"],
		"amountMs": step["amountMs"],
		"previews": previews,
	}


static func pending_card_offer(state: Dictionary):
	var step = state["event"]["step"] if (state["phase"] == "event" and state["event"] != null) else null
	if step != null and step["kind"] == "takeCard":
		return {"offer": step["offer"].duplicate(), "remaining": step["remaining"]}
	return null
