## What a lesson does, without drawing it (port of src/tutorial/lesson.ts).
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Battle = preload("res://rules/sim/battle.gd")
const Forecast = preload("res://rules/sim/forecast.gd")

const LESSON_SEED := 1


static func lesson_battle(lesson: Dictionary, deck: Array, content: Dictionary):
	return Battle.simulate_battle({
		"seed": LESSON_SEED,
		"a": {"deck": deck, "health": lesson["health"], "maxHealth": lesson["health"]},
		"b": {"deck": lesson["opponent"]["deck"], "health": lesson["opponent"]["health"], "maxHealth": lesson["opponent"]["health"]},
	}, content)


static func lesson_end_ms(lesson: Dictionary, fight: String, result: Dictionary) -> int:
	var stop: int
	if fight == "before":
		stop = lesson["beforeStopMs"] if lesson["beforeStopMs"] != null else lesson["stopMs"]
	else:
		stop = lesson["stopMs"]
	return mini(stop, result["endMs"])


static func lesson_fights(lesson: Dictionary) -> Array:
	return ["before", "main"] if (lesson["task"] != null and lesson["fightBeforeTask"]) else ["main"]


static func judge_task(task: Dictionary, forecast: Dictionary) -> Dictionary:
	var goal: Dictionary = task["goal"]
	if goal["kind"] == "noFizzle":
		var failing := []
		for c in forecast["cards"]:
			if c["fizzles"]:
				failing.append(c["slot"])
		var total: int = forecast["cards"].size()
		return {"met": failing.size() == 0, "done": total - failing.size(), "total": total, "failing": failing}
	var named := []
	for c in forecast["cards"]:
		if goal["cards"].has(c["cardId"]):
			named.append(c)
	var failing := []
	for c in named:
		if not (c["conditionMet"] is bool and c["conditionMet"] == true):
			failing.append(c["slot"])
	return {"met": named.size() > 0 and failing.size() == 0, "done": named.size() - failing.size(), "total": named.size(), "failing": failing}


static func judge_order(task: Dictionary, deck: Array, content: Dictionary):
	var fc = Forecast.forecast_pass(deck, {}, content)
	if Err.failed():
		return null
	return judge_task(task, fc)


static func all_orders(deck: Array) -> Array:
	if deck.size() <= 1:
		return [deck.duplicate()]
	var seen := {}
	var out := []
	for i in deck.size():
		var card = deck[i]
		if seen.has(card):
			continue
		seen[card] = true
		var rest := deck.slice(0, i) + deck.slice(i + 1)
		for tail in all_orders(rest):
			out.append([card] + tail)
	return out


static func satisfying_orders(lesson: Dictionary, content: Dictionary):
	var task = lesson["task"]
	var orders := all_orders(lesson["deck"])
	if task == null:
		return orders
	var out := []
	for o in orders:
		var j = judge_order(task, o, content)
		if Err.failed():
			return null
		if j["met"]:
			out.append(o)
	return out


static func trigger_time(trigger: Dictionary, result: Dictionary, end_ms: int, content: Dictionary):
	var t = null
	var on: String = trigger["on"]
	match on:
		"start":
			t = 0
		"end":
			t = end_ms
		"pulse":
			t = content["rules"]["pulseMs"]
		"play", "condition":
			for e in result["events"]:
				if e["kind"] == "play" and e["side"] == trigger["side"] and e["cardId"] == trigger["card"] \
						and (not trigger.has("pass") or e["pass"] == trigger["pass"]) \
						and (on == "play" or (e["conditionMet"] is bool and e["conditionMet"] == true)):
					t = e["t"]
					break
		"fizzle":
			for e in result["events"]:
				if e["kind"] == "play" and e["side"] == trigger["side"] and e["fizzled"] and (not trigger.has("card") or e["cardId"] == trigger["card"]):
					t = e["t"]
					break
		"reload":
			for e in result["events"]:
				if e["kind"] == "reload" and e["side"] == trigger["side"]:
					t = e["t"]
					break
		"blockDecay":
			for e in result["events"]:
				if e["kind"] == "blockDecay" and e["side"] == trigger["side"] and e["amount"] > 0:
					t = e["t"]
					break
		"blocked":
			for e in result["events"]:
				if e["kind"] == "hit" and e["side"] == trigger["side"] and e["blocked"] > 0:
					t = e["t"]
					break
	return t if (t != null and t <= end_ms) else null


static func resolve_target(target: Dictionary, decks: Dictionary):
	if target["kind"] != "card":
		return target
	var slot: int = decks[target["side"]].find(target["card"])
	return null if slot < 0 else {"kind": "card", "side": target["side"], "slot": slot, "card": target["card"]}


static func plan_lesson_fight(lesson: Dictionary, fight: String, deck: Array, content: Dictionary):
	var result = lesson_battle(lesson, deck, content)
	if Err.failed():
		return null
	var end_ms := lesson_end_ms(lesson, fight, result)
	var decks := {"a": deck.duplicate(), "b": lesson["opponent"]["deck"]}
	var moments := []
	var missing := []
	for i in lesson["steps"].size():
		var s: Dictionary = lesson["steps"][i]
		if s["fight"] != fight:
			continue
		var t = trigger_time(s["trigger"], result, end_ms, content)
		var target = resolve_target(s["target"], decks)
		if t == null or target == null:
			missing.append(i)
		else:
			moments.append({"step": i, "t": t, "target": target, "text": s["text"]})
	moments = JS.stable_sort(moments, func(x, y):
		var d: int = x["t"] - y["t"]
		return d if d != 0 else x["step"] - y["step"])
	return {"fight": fight, "deck": deck.duplicate(), "result": result, "endMs": end_ms, "moments": moments, "missing": missing}
