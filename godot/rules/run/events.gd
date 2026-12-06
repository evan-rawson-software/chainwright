## Event content (port of src/run/events.ts): loading, validation, card filters, requirements and
## choice availability.
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Content = preload("res://rules/sim/content.gd")
const Deck = preload("res://rules/sim/deck.gd")
const Seeded = preload("res://rules/run/seeded.gd")

const ID_RE := "^[a-z0-9]+(-[a-z0-9]+)*\\z"
const CHARACTER_IDS := ["kessa", "orrin", "nettle", "vex", "brakka", "odalys"]
const OWNERS := ["kessa", "orrin", "nettle", "vex", "brakka", "odalys", "neutral"]
const RARITIES := ["common", "uncommon", "rare"]
const CARD_TYPES := ["attack", "guard", "skill"]
const MODES := ["choose", "random", "same"]
const BONUS_KEYS := ["block", "might", "thorns", "energy"]

const EVENT_EFFECT_OPS := ["heal", "loseHealth", "changeMaxHealth", "gainGold", "loseGold", "addCard", "addRandomCard", "removeCard",
	"upgradeCard", "duplicateCard", "transformCard", "fight", "chance", "startingBonus", "changeReload", "changeDuration"]
const EVENT_REQUIREMENT_KINDS := ["character", "floor", "goldAtLeast", "healthAbove", "deckHasCards"]
const CARD_OPS := ["removeCard", "upgradeCard", "duplicateCard", "transformCard", "changeDuration"]
const MAX_CHANCES_PER_CHOICE := 8


static func _is_pos_int(v) -> bool:
	return JS.is_int(v) and v > 0


static func _is_non_neg_int(v) -> bool:
	return JS.is_int(v) and v >= 0


static func _in(list: Array, v) -> bool:
	return v is String and list.has(v)


static func _check_filter(f, path: String, errors: Array) -> void:
	if not (f is Dictionary):
		errors.append(path + ": expected an object")
		return
	Content.check_keys(f, ["type", "owner", "rarity", "minDurationMs", "maxDurationMs", "upgraded"], path, errors)
	if f.has("type") and not _in(CARD_TYPES, f["type"]):
		errors.append(path + ".type: must be one of " + ", ".join(PackedStringArray(CARD_TYPES)))
	if f.has("owner") and not _in(OWNERS, f["owner"]):
		errors.append(path + ".owner: must be one of " + ", ".join(PackedStringArray(OWNERS)))
	if f.has("rarity") and not _in(RARITIES, f["rarity"]):
		errors.append(path + ".rarity: must be one of " + ", ".join(PackedStringArray(RARITIES)))
	for k in ["minDurationMs", "maxDurationMs"]:
		if f.has(k) and not _is_pos_int(f[k]):
			errors.append("%s.%s: must be a positive integer" % [path, k])
	if _is_pos_int(f.get("minDurationMs")) and _is_pos_int(f.get("maxDurationMs")) and f["minDurationMs"] > f["maxDurationMs"]:
		errors.append(path + ": minDurationMs is above maxDurationMs")
	if f.has("upgraded") and not (f["upgraded"] is bool):
		errors.append(path + ".upgraded: must be true or false")


static func _check_requirements(reqs, has_reqs: bool, path: String, errors: Array) -> void:
	if not has_reqs:
		return
	if not (reqs is Array):
		errors.append(path + ": expected an array")
		return
	for i in reqs.size():
		var r = reqs[i]
		var p := "%s[%d]" % [path, i]
		if not (r is Dictionary):
			errors.append(p + ": expected an object")
			continue
		var kind = r.get("kind")
		match kind:
			"character":
				Content.check_keys(r, ["kind", "ids"], p, errors)
				var ok: bool = r.get("ids") is Array and r["ids"].size() > 0
				if ok:
					for id in r["ids"]:
						if not _in(CHARACTER_IDS, id):
							ok = false
				if not ok:
					errors.append(p + ".ids: expected a non-empty list of character ids (" + ", ".join(PackedStringArray(CHARACTER_IDS)) + ")")
				continue
			"floor":
				Content.check_keys(r, ["kind", "floors"], p, errors)
				var ok: bool = r.get("floors") is Array and r["floors"].size() > 0
				if ok:
					for f in r["floors"]:
						if not (_is_pos_int(f) and f <= Content.MAX_FLOORS):
							ok = false
				if not ok:
					errors.append("%s.floors: expected a non-empty list of floor numbers 1..%d" % [p, Content.MAX_FLOORS])
				continue
			"goldAtLeast":
				Content.check_keys(r, ["kind", "amount"], p, errors)
				if not _is_pos_int(r.get("amount")):
					errors.append(p + ".amount: must be a positive integer")
				continue
			"healthAbove":
				Content.check_keys(r, ["kind", "amount"], p, errors)
				if not _is_non_neg_int(r.get("amount")):
					errors.append(p + ".amount: must be a non-negative integer")
				continue
			"deckHasCards":
				Content.check_keys(r, ["kind", "atLeast", "filter"], p, errors)
				if not _is_pos_int(r.get("atLeast")):
					errors.append(p + ".atLeast: must be a positive integer")
				if r.has("filter"):
					_check_filter(r["filter"], p + ".filter", errors)
				continue
		errors.append("%s.kind: unknown requirement \"%s\"" % [p, JS.js_str(kind) if r.has("kind") else "undefined"])


## ctx: {content, characters, inOnWin, chances: {n}}. Returns whether a card-targeting effect exists after the list.
static func _check_effects(effects, path: String, ctx: Dictionary, targeted: bool, errors: Array) -> bool:
	if not (effects is Array):
		errors.append(path + ": expected an array of effects")
		return targeted
	var content: Dictionary = ctx["content"]
	var step: int = content["rules"]["durationStepMs"]
	for i in effects.size():
		var e = effects[i]
		var p := "%s[%d]" % [path, i]
		if not (e is Dictionary):
			errors.append(p + ": expected an object")
			continue
		var op = e.get("op")
		match op:
			"heal", "loseHealth", "gainGold", "loseGold":
				Content.check_keys(e, ["op", "amount"], p, errors)
				_amount(e, p, false, errors)
				continue
			"changeMaxHealth":
				Content.check_keys(e, ["op", "amount"], p, errors)
				_amount(e, p, true, errors)
				continue
			"addCard":
				Content.check_keys(e, ["op", "card"], p, errors)
				if not (e.get("card") is String) or not content["card_by_id"].has(e["card"]):
					errors.append("%s.card: unknown card id \"%s\"" % [p, JS.js_str(e["card"]) if e.has("card") else "undefined"])
				continue
			"addRandomCard":
				Content.check_keys(e, ["op", "count", "choiceOf", "rarity", "pool", "type"], p, errors)
				if e.has("count") and not _is_pos_int(e["count"]):
					errors.append(p + ".count: must be a positive integer")
				if e.has("choiceOf") and not _is_pos_int(e["choiceOf"]):
					errors.append(p + ".choiceOf: must be a positive integer")
				if e.has("rarity") and not _in(RARITIES, e["rarity"]):
					errors.append(p + ".rarity: must be one of " + ", ".join(PackedStringArray(RARITIES)))
				if e.has("pool") and not (e["pool"] is String and (e["pool"] == "character" or e["pool"] == "neutral")):
					errors.append(p + ".pool: must be character or neutral")
				if e.has("type") and not _in(CARD_TYPES, e["type"]):
					errors.append(p + ".type: must be one of " + ", ".join(PackedStringArray(CARD_TYPES)))
				var need: int = e["choiceOf"] if _is_pos_int(e.get("choiceOf")) else 1
				for ch in ctx["characters"]:
					var n := Seeded.draw_candidates(ch, e, {}, content).size()
					if n < need:
						errors.append("%s: only %d card(s) can be drawn for %s; needs %d" % [p, n, ch, need])
				continue
			"removeCard", "upgradeCard":
				targeted = _card_target(e, p, ["count"], targeted, errors)
				if e.has("count") and not _is_pos_int(e["count"]):
					errors.append(p + ".count: must be a positive integer")
				continue
			"duplicateCard", "transformCard":
				targeted = _card_target(e, p, [], targeted, errors)
				continue
			"changeDuration":
				targeted = _card_target(e, p, ["amountMs"], targeted, errors)
				_amount_ms(e, p, step, errors)
				continue
			"fight":
				Content.check_keys(e, ["op", "kind", "enemyBonus", "standardRewards", "onWin"], p, errors)
				if ctx["inOnWin"]:
					errors.append(p + ": a fight cannot start another fight")
				if not (e.get("kind") is String and (e["kind"] == "normal" or e["kind"] == "elite")):
					errors.append(p + ".kind: must be normal or elite")
				if e.has("enemyBonus"):
					errors.append_array(Content.bonus_errors(e["enemyBonus"], p + ".enemyBonus"))
				if not (e.get("standardRewards") is bool):
					errors.append(p + ".standardRewards: must be true or false")
				if e.has("onWin"):
					var sub: Dictionary = ctx.duplicate()
					sub["inOnWin"] = true
					targeted = _check_effects(e["onWin"], p + ".onWin", sub, targeted, errors)
				continue
			"chance":
				Content.check_keys(e, ["op", "outcomes"], p, errors)
				ctx["chances"]["n"] += 1
				if not (e.get("outcomes") is Array) or e["outcomes"].size() == 0:
					errors.append(p + ".outcomes: expected a non-empty array")
					continue
				var total := 0
				var all_targeted := true
				for j in e["outcomes"].size():
					var o = e["outcomes"][j]
					var q := "%s.outcomes[%d]" % [p, j]
					if not (o is Dictionary):
						errors.append(q + ": expected an object")
						continue
					Content.check_keys(o, ["weight", "effects", "outcome"], q, errors)
					if not _is_pos_int(o.get("weight")):
						errors.append(q + ".weight: must be a positive integer")
					else:
						total += o["weight"]
					if not JS.is_str(o.get("outcome")):
						errors.append(q + ".outcome: required")
					all_targeted = _check_effects(o.get("effects"), q + ".effects", ctx, targeted, errors) and all_targeted
				if total != 100:
					errors.append("%s.outcomes: weights must sum to 100 (they sum to %d)" % [p, total])
				targeted = targeted or all_targeted
				continue
			"startingBonus":
				Content.check_keys(e, ["op"] + BONUS_KEYS, p, errors)
				var bonus: Dictionary = e.duplicate()
				bonus.erase("op")
				errors.append_array(Content.bonus_errors(bonus, p))
				var any := false
				for k in BONUS_KEYS:
					if _is_pos_int(e.get(k)):
						any = true
				if not any:
					errors.append(p + ": needs at least one positive bonus (" + ", ".join(PackedStringArray(BONUS_KEYS)) + ")")
				continue
			"changeReload":
				Content.check_keys(e, ["op", "amountMs"], p, errors)
				_amount_ms(e, p, step, errors)
				continue
		errors.append("%s.op: unknown effect \"%s\"" % [p, JS.js_str(op) if e.has("op") else "undefined"])
	return targeted


static func _amount(e: Dictionary, p: String, allow_negative: bool, errors: Array) -> void:
	var a = e.get("amount")
	var ok: bool = (JS.is_int(a) and a != 0) if allow_negative else _is_pos_int(a)
	if not ok:
		errors.append(p + ".amount: must be " + ("a non-zero integer" if allow_negative else "a positive integer"))


static func _amount_ms(e: Dictionary, p: String, step: int, errors: Array) -> void:
	var a = e.get("amountMs")
	if not (JS.is_int(a) and a != 0 and int(a) % step == 0):
		errors.append("%s.amountMs: must be a non-zero multiple of %d" % [p, step])


static func _card_target(e: Dictionary, p: String, keys: Array, targeted: bool, errors: Array) -> bool:
	Content.check_keys(e, ["op", "mode", "filter"] + keys, p, errors)
	if not _in(MODES, e.get("mode")):
		errors.append(p + ".mode: must be one of " + ", ".join(PackedStringArray(MODES)))
	if e.get("mode") is String and e["mode"] == "same" and not targeted:
		errors.append(p + ".mode: \"same\" needs an earlier card-targeting effect in the choice")
	if e.has("filter"):
		_check_filter(e["filter"], p + ".filter", errors)
	return true


static func _check_choice(c, path: String, content: Dictionary, characters: Array, errors: Array) -> void:
	if not (c is Dictionary):
		errors.append(path + ": expected an object")
		return
	Content.check_keys(c, ["label", "summary", "requires", "effects", "outcome"], path, errors)
	if not JS.is_str(c.get("label")):
		errors.append(path + ".label: required")
	if not JS.is_str(c.get("summary")):
		errors.append(path + ".summary: required")
	if not JS.is_str(c.get("outcome")):
		errors.append(path + ".outcome: required")
	_check_requirements(c.get("requires"), c.has("requires"), path + ".requires", errors)
	var chances := {"n": 0}
	_check_effects(c.get("effects"), path + ".effects", {"content": content, "characters": characters, "chances": chances, "inOnWin": false}, false, errors)
	if chances["n"] > MAX_CHANCES_PER_CHOICE:
		errors.append("%s: at most %d chance effects per choice" % [path, MAX_CHANCES_PER_CHOICE])


static func _no_requirements(x) -> bool:
	return x is Dictionary and (not x.has("requires") or (x["requires"] is Array and x["requires"].size() == 0))


## Validate the events file ({vocabulary?, events}). {ok, value | errors}.
static func validate_events(raw, content: Dictionary) -> Dictionary:
	var errors := []
	if not (raw is Dictionary):
		return {"ok": false, "errors": ["events file: expected an object { vocabulary?, events }"]}
	Content.check_keys(raw, ["vocabulary", "events"], "events file", errors)
	if raw.has("vocabulary"):
		var v = raw["vocabulary"]
		if not (v is Dictionary) or not (v.get("effects") is Dictionary) or not (v.get("requirements") is Dictionary):
			errors.append("vocabulary: expected { effects, requirements, … }")
		else:
			var doc_effects: Array = v["effects"].keys()
			var doc_reqs: Array = v["requirements"].keys()
			for k in doc_effects:
				if not EVENT_EFFECT_OPS.has(k):
					errors.append("vocabulary.effects: \"%s\" is not implemented" % k)
			for k in EVENT_EFFECT_OPS:
				if not doc_effects.has(k):
					errors.append("vocabulary.effects: \"%s\" is not documented" % k)
			for k in doc_reqs:
				if not EVENT_REQUIREMENT_KINDS.has(k):
					errors.append("vocabulary.requirements: \"%s\" is not implemented" % k)
			for k in EVENT_REQUIREMENT_KINDS:
				if not doc_reqs.has(k):
					errors.append("vocabulary.requirements: \"%s\" is not documented" % k)
	if not (raw.get("events") is Array):
		errors.append("events: expected an array")
		return {"ok": false, "errors": errors}
	var ids := {}
	var events: Array = raw["events"]
	for i in events.size():
		var ev = events[i]
		var p: String = ("event \"%s\"" % ev["id"]) if (ev is Dictionary and JS.is_str(ev.get("id"))) else "events[%d]" % i
		if not (ev is Dictionary):
			errors.append(p + ": expected an object")
			continue
		Content.check_keys(ev, ["id", "name", "text", "requires", "choices"], p, errors)
		if not JS.is_str(ev.get("id")) or JS.re(ID_RE).search(ev["id"]) == null:
			errors.append(p + ".id: must be kebab-case")
		elif ids.has(ev["id"]):
			errors.append(p + ".id: duplicate")
		else:
			ids[ev["id"]] = true
		if not JS.is_str(ev.get("name")):
			errors.append(p + ".name: required")
		if not JS.is_str(ev.get("text")):
			errors.append(p + ".text: required")
		_check_requirements(ev.get("requires"), ev.has("requires"), p + ".requires", errors)
		var char_req = null
		if ev.get("requires") is Array:
			for r in ev["requires"]:
				if r is Dictionary and r.get("kind") == "character" and r.get("ids") is Array:
					char_req = r
					break
		var characters := []
		if char_req != null:
			for id in char_req["ids"]:
				if _in(CHARACTER_IDS, id):
					characters.append(id)
		else:
			characters = CHARACTER_IDS.duplicate()
		if not (ev.get("choices") is Array) or ev["choices"].size() == 0:
			errors.append(p + ".choices: expected a non-empty array")
			continue
		for j in ev["choices"].size():
			_check_choice(ev["choices"][j], "%s.choices[%d]" % [p, j], content, characters, errors)
		var any_free := false
		for c in ev["choices"]:
			if _no_requirements(c):
				any_free = true
		if not any_free:
			errors.append(p + ": needs at least one choice with no requirements")
	var any_free_event := false
	for ev in events:
		if _no_requirements(ev):
			any_free_event = true
	if not any_free_event:
		errors.append("events: need at least one event with no requirements (so an event node always has an event)")
	if errors.size() > 0:
		return {"ok": false, "errors": errors}
	return {"ok": true, "value": events}


static func load_events(raw, content: Dictionary):
	var r := validate_events(raw, content)
	if not r["ok"]:
		return Err.content_error(r["errors"])
	return r["value"]


## The events a run with this content uses: its own "events", or the bundled file validated against it.
static func events_of(content: Dictionary):
	if content.has("events"):
		return content["events"]
	var cache: Dictionary = content["_cache"]
	if cache.has("events"):
		return cache["events"]
	var ev = load_events(Content.read_json("events"), content)
	if Err.failed():
		return null
	cache["events"] = ev
	return ev


static func get_event(id: String, content: Dictionary):
	var all = events_of(content)
	if Err.failed():
		return null
	for e in all:
		if e["id"] == id:
			return e
	return Err.content_error(["unknown event id \"%s\"" % id])


# ---------------------------------------------------------------------------
# Filters, requirements and availability
# ---------------------------------------------------------------------------

static func matches_filter(entry, filter, content: Dictionary):
	if filter == null:
		return true
	var c = Deck.resolve_card(entry, content)
	if Err.failed():
		return null
	if filter.has("type") and c["type"] != filter["type"]:
		return false
	if filter.has("owner") and c["owner"] != filter["owner"]:
		return false
	if filter.has("rarity") and c["rarity"] != filter["rarity"]:
		return false
	if filter.has("minDurationMs") and c["durationMs"] < filter["minDurationMs"]:
		return false
	if filter.has("maxDurationMs") and c["durationMs"] > filter["maxDurationMs"]:
		return false
	if filter.has("upgraded") and c["upgraded"] != filter["upgraded"]:
		return false
	return true


static func seconds(ms: int) -> String:
	return "%d.%d" % [JS.fdiv(ms, 1000), JS.fdiv(ms % 1000, 100)] + "s"


## A filter in words: "Nettle cards that are not upgraded and take 1.0s or less".
static func describe_filter(filter, plural: bool = true) -> String:
	var f: Dictionary = filter if filter != null else {}
	var owner := ""
	if f.has("owner"):
		var o: String = f["owner"]
		owner = "neutral " if o == "neutral" else o.substr(0, 1).to_upper() + o.substr(1) + " "
	var words_list := []
	if f.get("rarity"):
		words_list.append(f["rarity"])
	if f.get("type"):
		words_list.append(f["type"])
	var words := " ".join(PackedStringArray(words_list))
	var noun := owner + (words + " " if words != "" else "") + "card" + ("s" if plural else "")
	var parts := []
	if f.has("upgraded") and f["upgraded"] == false:
		parts.append("are not upgraded" if plural else "is not upgraded")
	if f.has("upgraded") and f["upgraded"] == true:
		parts.append("are upgraded" if plural else "is upgraded")
	if f.has("minDurationMs"):
		parts.append("take%s %s or longer" % ["" if plural else "s", seconds(f["minDurationMs"])])
	if f.has("maxDurationMs"):
		parts.append("take%s %s or less" % ["" if plural else "s", seconds(f["maxDurationMs"])])
	if parts.size() > 0:
		return noun + " that " + " and ".join(PackedStringArray(parts))
	return noun


## Why a requirement is not met now, or null when it is.
static func requirement_problem(state: Dictionary, req: Dictionary, content: Dictionary):
	match req["kind"]:
		"character":
			return null if req["ids"].has(state["characterId"]) else "Only for " + " or ".join(PackedStringArray(req["ids"]))
		"floor":
			if req["floors"].has(state["floor"]):
				return null
			var fl := PackedStringArray()
			for f in req["floors"]:
				fl.append(str(f))
			return "Only on floor " + " or ".join(fl)
		"goldAtLeast":
			return null if state["gold"] >= req["amount"] else "Needs %d gold (you have %d)" % [req["amount"], state["gold"]]
		"healthAbove":
			return null if state["health"] > req["amount"] else "Needs more than %d health (you have %d)" % [req["amount"], state["health"]]
		"deckHasCards":
			var n := 0
			for e in state["deck"]:
				var m = matches_filter(e, req.get("filter"), content)
				if Err.failed():
					return null
				if m:
					n += 1
			if n >= req["atLeast"]:
				return null
			var what: String
			if req.get("filter") != null:
				what = describe_filter(req["filter"], req["atLeast"] != 1)
			else:
				what = "card" if req["atLeast"] == 1 else "cards"
			return "Needs at least %d %s in your deck (you have %d)" % [req["atLeast"], what, n]
	return null


static func requirements_problem(state: Dictionary, reqs, content: Dictionary):
	if reqs == null:
		return null
	for r in reqs:
		var p = requirement_problem(state, r, content)
		if Err.failed():
			return null
		if p != null:
			return p
	return null


static func _worst_case(effects: Array, h: int, m: int, gold: int) -> Dictionary:
	var fatal := false
	var short := 0
	for e in effects:
		match e["op"]:
			"loseHealth":
				h -= e["amount"]
				if h <= 0:
					fatal = true
			"heal":
				h = mini(m, h + e["amount"])
			"changeMaxHealth":
				m += e["amount"]
				if e["amount"] > 0:
					h += e["amount"]
				if m <= 0:
					fatal = true
				h = mini(h, m)
			"gainGold":
				gold += e["amount"]
			"loseGold":
				gold -= e["amount"]
				short = maxi(short, -gold)
			"chance":
				var ws := []
				for o in e["outcomes"]:
					ws.append(_worst_case(o["effects"], h, m, gold))
				for w in ws:
					fatal = fatal or w["fatal"]
					short = maxi(short, w["short"])
				var hh = null
				var mm = null
				var gg = null
				for w in ws:
					hh = w["h"] if hh == null else mini(hh, w["h"])
					mm = w["m"] if mm == null else mini(mm, w["m"])
					gg = w["gold"] if gg == null else mini(gg, w["gold"])
				h = hh
				m = mm
				gold = gg
			"fight":
				var w := _worst_case(e.get("onWin", []), 1, m, gold)
				fatal = fatal or w["fatal"]
				short = maxi(short, w["short"])
				h = 1
	return {"fatal": fatal, "h": h, "m": m, "gold": gold, "short": short}


## Whether a choice can be taken now: {available, reason}.
static func choice_status(state: Dictionary, choice: Dictionary, content: Dictionary):
	var req = requirements_problem(state, choice.get("requires"), content)
	if Err.failed():
		return null
	if req != null:
		return {"available": false, "reason": req}
	var w := _worst_case(choice["effects"], state["health"], state["maxHealth"], state["gold"])
	if w["short"] > 0:
		return {"available": false, "reason": "Needs %d gold (you have %d)" % [state["gold"] + w["short"], state["gold"]]}
	if w["fatal"]:
		return {"available": false, "reason": "Would cost all of your health (you have %d)" % state["health"]}
	return {"available": true, "reason": null}
