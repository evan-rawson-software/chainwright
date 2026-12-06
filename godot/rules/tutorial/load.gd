## Reading and validating content/tutorial.json (port of src/tutorial/load.ts).
extends RefCounted

const JS = preload("res://rules/core/js.gd")
const Text = preload("res://rules/tutorial/text.gd")

const ID_RE := "^[a-z][a-z0-9-]*\\z"
const SIDES := ["a", "b"]
const LESSON_DECK_SIZE := {"min": 3, "max": 5}
const TIP_IDS := ["draft", "arrange", "map", "encounter", "fight", "rivalFight", "afterFight", "reward", "rest", "shop", "event", "floorCleared"]


static func _is_str(x) -> bool:
	return x is String and JS.trim(x).length() > 0


static func _field(o, k: String):
	if o is Dictionary and o.has(k):
		return o[k]
	return JS.UNDEFINED


static func _undef(x) -> bool:
	return x is StringName and x == JS.UNDEFINED


## JSON.stringify(x) as a template prints it ("undefined" for undefined).
static func _json(x) -> String:
	return "undefined" if _undef(x) else JS.stringify(x)


static func _check_keys(o: Dictionary, allowed: Array, p: String, errors: Array) -> void:
	for k in o:
		if not allowed.has(k):
			errors.append("%s: unknown field \"%s\"" % [p, k])


class Ctx:
	var content: Dictionary
	var errors: Array = []

	func text(x, p: String) -> String:
		if not (x is String and JS.trim(x).length() > 0):
			errors.append(p + ": must be a non-empty string")
			return ""
		for e in Text.placeholder_problems(x, content):
			errors.append(p + ": " + e)
		return x

	func texts(x, p: String, mn: int = 1) -> Array:
		if not (x is Array) or x.size() < mn:
			errors.append("%s: must be a list of at least %d string%s" % [p, mn, "" if mn == 1 else "s"])
			return []
		var out := []
		for i in x.size():
			out.append(text(x[i], "%s[%d]" % [p, i]))
		return out

	func neutral_deck(x, p: String, size: Dictionary) -> Array:
		if not (x is Array) or x.size() < size["min"] or x.size() > size["max"]:
			errors.append("%s: must be a list of %d to %d card ids" % [p, size["min"], size["max"]])
			return []
		var out := []
		for i in x.size():
			var id = x[i]
			var card = content["card_by_id"].get(id) if id is String else null
			if card == null:
				errors.append("%s[%d]: unknown card %s (a plain card id: lesson cards are never upgraded)" % [p, i, JS.stringify(id)])
			elif card["owner"] != "neutral":
				errors.append("%s[%d]: %s is not a neutral card" % [p, i, card["id"]])
			out.append(JS.js_str(id))
		return out


## {ok: true, value} or {ok: false, errors}.
static func load_tutorial(raw, content: Dictionary) -> Dictionary:
	var c := Ctx.new()
	c.content = content
	var errors: Array = c.errors
	if not (raw is Dictionary):
		return {"ok": false, "errors": ["tutorial: must be an object"]}
	_check_keys(raw, ["lessons", "tips", "offer", "howToPlay"], "tutorial", errors)

	var lessons := []
	var rl = raw.get("lessons")
	if not (rl is Array) or rl.size() == 0:
		errors.append("lessons: must be a non-empty list")
	else:
		var ids := {}
		for i in rl.size():
			var l = rl[i]
			var p := "lessons[%d]" % i
			if not (l is Dictionary):
				errors.append(p + ": must be an object")
				continue
			_check_keys(l, ["id", "title", "intro", "deck", "health", "opponent", "task", "fightBeforeTask", "beforeStopMs", "stopMs", "steps", "outro"], p, errors)
			var lid = l.get("id")
			if not _is_str(lid) or JS.re(ID_RE).search(lid) == null:
				errors.append(p + ".id: must be kebab-case")
			elif ids.has(lid):
				errors.append("%s.id: \"%s\" is used twice" % [p, lid])
			else:
				ids[lid] = true
			var deck := c.neutral_deck(_field(l, "deck"), p + ".deck", LESSON_DECK_SIZE)
			var health = _field(l, "health")
			if not JS.is_int(health) or health < 1:
				errors.append(p + ".health: must be a whole number of at least 1")
			var opp = l["opponent"] if l.get("opponent") is Dictionary else null
			if opp == null:
				errors.append(p + ".opponent: must be an object")
			else:
				_check_keys(opp, ["name", "role", "health", "deck"], p + ".opponent", errors)
			var opp_deck: Array = c.neutral_deck(_field(opp, "deck"), p + ".opponent.deck", {"min": 1, "max": 40}) if opp != null else []
			if opp != null and (not JS.is_int(opp.get("health")) or opp["health"] < 1):
				errors.append(p + ".opponent.health: must be a whole number of at least 1")
			var task = null
			var lt = _field(l, "task")
			if not (lt == null or _undef(lt)):
				task = _check_task(lt, p + ".task", deck, c)
			var fbt = _field(l, "fightBeforeTask")
			var fight_before_task: bool = fbt is bool and fbt == true
			if not _undef(fbt) and not (fbt is bool):
				errors.append(p + ".fightBeforeTask: must be true or false")
			if fight_before_task and task == null:
				errors.append(p + ".fightBeforeTask: only a lesson with a task shows a fight before it")
			var stop_ms = _field(l, "stopMs")
			var max_stop: int = content["rules"]["safetyStopMs"]
			if not JS.is_int(stop_ms) or stop_ms < 1 or stop_ms > max_stop:
				errors.append("%s.stopMs: must be a whole number of ms from 1 to %d" % [p, max_stop])
			var bsm = _field(l, "beforeStopMs")
			var before_stop_ms = null if (_undef(bsm) or bsm == null) else bsm
			if before_stop_ms != null and (not fight_before_task or not JS.is_int(before_stop_ms) or before_stop_ms < 1 or before_stop_ms > max_stop):
				errors.append("%s.beforeStopMs: only with fightBeforeTask, a whole number of ms from 1 to %d" % [p, max_stop])
			if fight_before_task and before_stop_ms == null:
				errors.append(p + ".beforeStopMs: required with fightBeforeTask")
			var decks := {"a": deck, "b": opp_deck}
			var steps := []
			var ls = _field(l, "steps")
			if not (ls is Array) or ls.size() == 0:
				errors.append(p + ".steps: must be a non-empty list")
			else:
				for j in ls.size():
					var step = _check_step(ls[j], "%s.steps[%d]" % [p, j], decks, fight_before_task, c)
					if step != null:
						steps.append(step)
				for f in (["before", "main"] if fight_before_task else ["main"]):
					var any := false
					for s in steps:
						if s["fight"] == f:
							any = true
							break
					if not any:
						errors.append("%s.steps: the \"%s\" fight has no steps" % [p, f])
			var lesson := {}
			lesson["id"] = JS.js_str(_field(l, "id"))
			lesson["title"] = c.text(_field(l, "title"), p + ".title")
			lesson["intro"] = c.texts(_field(l, "intro"), p + ".intro")
			lesson["deck"] = deck
			lesson["health"] = int(health) if JS.is_int(health) else 1
			var opponent := {}
			opponent["name"] = c.text(_field(opp, "name"), p + ".opponent.name")
			opponent["role"] = c.text(_field(opp, "role"), p + ".opponent.role")
			opponent["health"] = int(opp["health"]) if (opp != null and JS.is_int(opp.get("health"))) else 1
			opponent["deck"] = opp_deck
			lesson["opponent"] = opponent
			lesson["task"] = task
			lesson["fightBeforeTask"] = fight_before_task
			lesson["beforeStopMs"] = int(before_stop_ms) if JS.is_int(before_stop_ms) else null
			lesson["stopMs"] = int(stop_ms) if JS.is_int(stop_ms) else 1
			lesson["steps"] = steps
			lesson["outro"] = c.texts(_field(l, "outro"), p + ".outro")
			lessons.append(lesson)

	var tips := []
	var rt = raw.get("tips")
	if not (rt is Array):
		errors.append("tips: must be a list")
	else:
		for i in rt.size():
			var t = rt[i]
			var p := "tips[%d]" % i
			if not (t is Dictionary):
				errors.append(p + ": must be an object")
				continue
			_check_keys(t, ["id", "text"], p, errors)
			var tid = _field(t, "id")
			if not (tid is String and TIP_IDS.has(tid)):
				errors.append(p + ".id: must be one of " + ", ".join(PackedStringArray(TIP_IDS)))
			else:
				var dup := false
				for x in tips:
					if x["id"] is String and x["id"] == tid:
						dup = true
				if dup:
					errors.append("%s.id: \"%s\" is used twice" % [p, tid])
			tips.append({"id": tid, "text": c.text(_field(t, "text"), p + ".text")})
		for id in TIP_IDS:
			var found := false
			for t in tips:
				if t["id"] is String and t["id"] == id:
					found = true
			if not found:
				errors.append("tips: no tip for \"%s\"" % id)

	var offer = raw["offer"] if raw.get("offer") is Dictionary else null
	if offer == null:
		errors.append("offer: must be an object")
	else:
		_check_keys(offer, ["title", "text"], "offer", errors)

	var how_to_play := []
	var rh = raw.get("howToPlay")
	if not (rh is Array) or rh.size() == 0:
		errors.append("howToPlay: must be a non-empty list")
	else:
		for i in rh.size():
			var s = rh[i]
			var p := "howToPlay[%d]" % i
			if not (s is Dictionary):
				errors.append(p + ": must be an object")
				continue
			_check_keys(s, ["id", "title", "paragraphs", "terms"], p, errors)
			var sid = _field(s, "id")
			if not _is_str(sid) or JS.re(ID_RE).search(sid) == null:
				errors.append(p + ".id: must be kebab-case")
			var terms := []
			var st = _field(s, "terms")
			if not _undef(st) and not (st is Array):
				errors.append(p + ".terms: must be a list")
			else:
				var list: Array = [] if (_undef(st) or st == null) else st
				for j in list.size():
					var t = list[j]
					if not (t is Dictionary):
						errors.append("%s.terms[%d]: must be an object" % [p, j])
						continue
					_check_keys(t, ["term", "text"], "%s.terms[%d]" % [p, j], errors)
					var term := {}
					term["term"] = c.text(_field(t, "term"), "%s.terms[%d].term" % [p, j])
					term["text"] = c.text(_field(t, "text"), "%s.terms[%d].text" % [p, j])
					terms.append(term)
			var section := {}
			section["id"] = JS.js_str(sid)
			section["title"] = c.text(_field(s, "title"), p + ".title")
			var paras = _field(s, "paragraphs")
			section["paragraphs"] = c.texts([] if (_undef(paras) or paras == null) else paras, p + ".paragraphs", 0)
			section["terms"] = terms
			how_to_play.append(section)

	if errors.size() > 0:
		return {"ok": false, "errors": errors}
	var offer_out := {}
	offer_out["title"] = c.text(_field(offer, "title"), "offer.title")
	offer_out["text"] = c.text(_field(offer, "text"), "offer.text")
	return {"ok": true, "value": {"lessons": lessons, "tips": tips, "offer": offer_out, "howToPlay": how_to_play}}


static func _check_task(x, p: String, deck: Array, c: Ctx):
	var errors: Array = c.errors
	if not (x is Dictionary):
		errors.append(p + ": must be an object or null")
		return null
	_check_keys(x, ["goal", "text", "hint", "answer"], p, errors)
	var goal = null
	var g = _field(x, "goal")
	if g is Dictionary and g.get("kind") is String and g["kind"] == "noFizzle":
		_check_keys(g, ["kind"], p + ".goal", errors)
		goal = {"kind": "noFizzle"}
	elif g is Dictionary and g.get("kind") is String and g["kind"] == "conditionsMet":
		_check_keys(g, ["kind", "cards"], p + ".goal", errors)
		var gc = _field(g, "cards")
		if not (gc is Array) or gc.size() == 0:
			errors.append(p + ".goal.cards: must be a non-empty list")
		else:
			var cards := []
			for v in gc:
				cards.append(JS.js_str(v))
			for i in cards.size():
				if not deck.has(cards[i]):
					errors.append("%s.goal.cards[%d]: %s is not in the lesson's deck" % [p, i, cards[i]])
			goal = {"kind": "conditionsMet", "cards": cards}
	else:
		errors.append(p + ".goal: must be { \"kind\": \"noFizzle\" } or { \"kind\": \"conditionsMet\", \"cards\": [...] }")
	var a = x["answer"] if x.get("answer") is Dictionary else null
	var order := []
	if a == null:
		errors.append(p + ".answer: must be an object")
	else:
		_check_keys(a, ["order", "text"], p + ".answer", errors)
		if a.get("order") is Array:
			for v in a["order"]:
				order.append(JS.js_str(v))
		if ",".join(PackedStringArray(JS.sort_strings(order))) != ",".join(PackedStringArray(JS.sort_strings(deck))):
			errors.append(p + ".answer.order: must be the lesson's deck in another order")
	var t := c.text(_field(x, "text"), p + ".text")
	var hint := c.text(_field(x, "hint"), p + ".hint")
	var answer_text := c.text(_field(a, "text"), p + ".answer.text")
	if goal == null:
		return null
	return {"goal": goal, "text": t, "hint": hint, "answer": {"order": order, "text": answer_text}}


static func _check_step(x, p: String, decks: Dictionary, fight_before_task: bool, c: Ctx):
	var errors: Array = c.errors
	if not (x is Dictionary):
		errors.append(p + ": must be an object")
		return null
	_check_keys(x, ["fight", "trigger", "target", "text"], p, errors)
	var fight = x.get("fight")
	if fight == null:
		fight = "main"
	var fight_ok: bool = fight is String and (fight == "before" or fight == "main")
	if not fight_ok:
		errors.append(p + ".fight: must be \"before\" or \"main\"")
	elif fight == "before" and not fight_before_task:
		errors.append(p + ".fight: \"before\" needs a lesson with fightBeforeTask")
	var trigger = _check_trigger(_field(x, "trigger"), p + ".trigger", decks, errors)
	var target = _check_target(_field(x, "target"), p + ".target", decks, errors)
	var t := c.text(_field(x, "text"), p + ".text")
	if trigger == null or target == null or not fight_ok:
		return null
	return {"fight": fight, "trigger": trigger, "target": target, "text": t}


static func _side(x, p: String, errors: Array):
	if not (x is String and SIDES.has(x)):
		errors.append(p + ": must be \"a\" (the player) or \"b\" (the opponent)")
	return x


static func _in_deck(card, s, p: String, decks: Dictionary, errors: Array) -> String:
	var list: Array = decks[s] if (s is String and decks.has(s)) else []
	if not (card is String) or not list.has(card):
		errors.append("%s: %s is not in side %s's deck" % [p, _json(card), JS.js_str(s)])
	return JS.js_str(card)


static func _check_trigger(x, p: String, decks: Dictionary, errors: Array):
	if not (x is Dictionary):
		errors.append(p + ": must be an object")
		return null
	var before := errors.size()
	var out = null
	var on = x.get("on")
	match on:
		"start", "pulse", "end":
			_check_keys(x, ["on"], p, errors)
			out = {"on": on}
		"play", "condition":
			_check_keys(x, ["on", "side", "card", "pass"], p, errors)
			var s = _side(_field(x, "side"), p + ".side", errors)
			var card := _in_deck(_field(x, "card"), s, p + ".card", decks, errors)
			var ps = JS.UNDEFINED
			if x.has("pass"):
				if not JS.is_int(x["pass"]) or x["pass"] < 1:
					errors.append(p + ".pass: must be a whole number of at least 1")
				ps = x["pass"]
			out = {"on": on, "side": s, "card": card}
			if not _undef(ps):
				out["pass"] = ps
		"fizzle":
			_check_keys(x, ["on", "side", "card"], p, errors)
			var s = _side(_field(x, "side"), p + ".side", errors)
			out = {"on": "fizzle", "side": s}
			if x.has("card"):
				out["card"] = _in_deck(x["card"], s, p + ".card", decks, errors)
		"reload", "blockDecay", "blocked":
			_check_keys(x, ["on", "side"], p, errors)
			out = {"on": on, "side": _side(_field(x, "side"), p + ".side", errors)}
		_:
			errors.append(p + ".on: must be one of start, play, fizzle, reload, condition, pulse, blockDecay, blocked, end")
	return out if errors.size() == before else null


static func _check_target(x, p: String, decks: Dictionary, errors: Array):
	if not (x is Dictionary):
		errors.append(p + ": must be an object")
		return null
	var before := errors.size()
	var out = null
	var kind = x.get("kind")
	match kind:
		"card":
			_check_keys(x, ["kind", "side", "card"], p, errors)
			var s = _side(_field(x, "side"), p + ".side", errors)
			out = {"kind": "card", "side": s, "card": _in_deck(_field(x, "card"), s, p + ".card", decks, errors)}
		"energy", "health", "block", "reload":
			_check_keys(x, ["kind", "side"], p, errors)
			out = {"kind": kind, "side": _side(_field(x, "side"), p + ".side", errors)}
		"controls", "log":
			_check_keys(x, ["kind"], p, errors)
			out = {"kind": kind}
		_:
			errors.append(p + ".kind: must be one of card, energy, health, block, reload, controls, log")
	return out if errors.size() == before else null


static func tutorial_texts(t: Dictionary) -> Array:
	var out := []
	for i in t["lessons"].size():
		var l: Dictionary = t["lessons"][i]
		var p := "lessons[%d]" % i
		out.append({"path": p + ".title", "text": l["title"]})
		for j in l["intro"].size():
			out.append({"path": "%s.intro[%d]" % [p, j], "text": l["intro"][j]})
		out.append({"path": p + ".opponent.name", "text": l["opponent"]["name"]})
		out.append({"path": p + ".opponent.role", "text": l["opponent"]["role"]})
		if l["task"] != null:
			out.append({"path": p + ".task.text", "text": l["task"]["text"]})
			out.append({"path": p + ".task.hint", "text": l["task"]["hint"]})
			out.append({"path": p + ".task.answer.text", "text": l["task"]["answer"]["text"]})
		for j in l["steps"].size():
			out.append({"path": "%s.steps[%d].text" % [p, j], "text": l["steps"][j]["text"]})
		for j in l["outro"].size():
			out.append({"path": "%s.outro[%d]" % [p, j], "text": l["outro"][j]})
	for i in t["tips"].size():
		out.append({"path": "tips[%d] (%s)" % [i, t["tips"][i]["id"]], "text": t["tips"][i]["text"]})
	out.append({"path": "offer.title", "text": t["offer"]["title"]})
	out.append({"path": "offer.text", "text": t["offer"]["text"]})
	for i in t["howToPlay"].size():
		var s: Dictionary = t["howToPlay"][i]
		out.append({"path": "howToPlay[%d].title" % i, "text": s["title"]})
		for j in s["paragraphs"].size():
			out.append({"path": "howToPlay[%d].paragraphs[%d]" % [i, j], "text": s["paragraphs"][j]})
		for j in s["terms"].size():
			out.append({"path": "howToPlay[%d].terms[%d].term" % [i, j], "text": s["terms"][j]["term"]})
			out.append({"path": "howToPlay[%d].terms[%d].text" % [i, j], "text": s["terms"][j]["text"]})
	return out
