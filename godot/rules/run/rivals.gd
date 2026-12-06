## Rivals (port of src/run/rivals.ts): display names, snapshot legality, collected lists, the
## bundled pool, shareable snapshots and planning a new run's Rival nodes.
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Content = preload("res://rules/sim/content.gd")
const Deck = preload("res://rules/sim/deck.gd")
const Rng = preload("res://rules/sim/rng.gd")
const Legality = preload("res://rules/run/legality.gd")
const Map = preload("res://rules/run/map.gd")
const Streams = preload("res://rules/run/streams.gd")
const Uni = preload("res://rules/core/uni.gd")

const MAX_RIVAL_NAME_LENGTH := 20
const RIVAL_NAME_FALLBACK := "A rival"
const MAX_RAW_RIVAL_NAME_LENGTH := 200
const MAX_RIVAL_NAME_BYTES := 200
const MAX_MARKS_PER_CHARACTER := 2
const MAX_JOINED := 7
const ZWJ := 0x200D

const BONUS_KEYS := ["block", "might", "thorns", "energy"]
const BONUS_WORD := {"block": "Block", "might": "Might", "thorns": "Thorns", "energy": "extra energy"}
const RIVAL_CHARACTERS := ["kessa", "orrin", "nettle", "vex", "brakka", "odalys"]
const SNAPSHOT_KEYS := ["characterId", "floor", "row", "deck", "bonus", "reloadMs", "name"]
const MAX_COLLECTED_RIVALS := 300
const BUNDLED_PER_SLOT := 3

static var _default_rivals = null
static var _contributed_read = null
static var _generated = null


# ---------------------------------------------------------------------------
# Display names
# ---------------------------------------------------------------------------

static func in_class(name: String, c: int) -> bool:
	return Uni.in_class(name, c)


static func _utf8_length(cps: PackedInt32Array) -> int:
	var n := 0
	for c in cps:
		n += 1 if c < 0x80 else (2 if c < 0x800 else (3 if c < 0x10000 else 4))
	return n


static func _fresh(c: int, space: bool) -> Dictionary:
	var text := PackedInt32Array([c])
	return {
		"text": text,
		"space": space,
		"marks": 0,
		"vs": false,
		"skin": false,
		"joinable": false if space else in_class("picto", c),
		"joins": 0,
		"ri": 1 if in_class("ri", c) else 0,
		"hangul": in_class("hangulLead", c),
	}


## A display name as plain text (see the reference). Never fails.
static func sanitize_rival_name(raw) -> String:
	if not (raw is String):
		return RIVAL_NAME_FALLBACK
	# raw.slice(0, 800) in UTF-16 units, then Array.from (code points).
	var s := JS.utf16_slice(raw, MAX_RAW_RIVAL_NAME_LENGTH * 4)
	var cps := PackedInt32Array()
	for i in s.length():
		cps.append(s.unicode_at(i))
	var out := []
	var i := 0
	while i < cps.size():
		var ch: int = cps[i]
		var cur = out[out.size() - 1] if out.size() > 0 else null
		var live = cur if (cur != null and not cur["space"]) else null
		if in_class("space", ch):
			if cur != null and not cur["space"]:
				out.append(_fresh(0x20, true))
			i += 1
			continue
		if in_class("drop", ch) or in_class("invisible", ch):
			i += 1
			continue
		if ch == ZWJ:
			var has_next := i + 1 < cps.size()
			if live != null and live["joinable"] and live["joins"] < MAX_JOINED - 1 and has_next and in_class("picto", cps[i + 1]):
				live["text"].append(ZWJ)
				live["text"].append(cps[i + 1])
				live["joins"] += 1
				live["vs"] = false
				live["skin"] = false
				live["joinable"] = true
				i += 1
			i += 1
			continue
		if in_class("format", ch):
			i += 1
			continue
		if in_class("vs", ch):
			if live != null and not live["vs"]:
				live["text"].append(ch)
				live["vs"] = true
			i += 1
			continue
		if in_class("skin", ch) and live != null and live["joinable"] and not live["skin"]:
			live["text"].append(ch)
			live["skin"] = true
			i += 1
			continue
		if in_class("mark", ch):
			if live != null and live["marks"] < MAX_MARKS_PER_CHARACTER:
				live["text"].append(ch)
				live["marks"] += 1
			i += 1
			continue
		if in_class("hangulTail", ch):
			if live != null and live["hangul"]:
				live["text"].append(ch)
			i += 1
			continue
		if in_class("ri", ch) and live != null and live["ri"] == 1:
			live["text"].append(ch)
			live["ri"] = 2
			i += 1
			continue
		out.append(_fresh(ch, false))
		i += 1
	var kept := []
	var bytes := 0
	for c in out:
		if kept.size() >= MAX_RIVAL_NAME_LENGTH:
			break
		var n := _utf8_length(c["text"])
		if bytes + n > MAX_RIVAL_NAME_BYTES:
			break
		kept.append(c)
		bytes += n
	while kept.size() > 0 and kept[kept.size() - 1]["space"]:
		kept.pop_back()
	var any := false
	for c in kept:
		if not c["space"]:
			any = true
	if not any:
		return RIVAL_NAME_FALLBACK
	var parts := PackedStringArray()
	for c in kept:
		for cp in c["text"]:
			parts.append(String.chr(cp))
	return "".join(parts)


# ---------------------------------------------------------------------------
# Legality
# ---------------------------------------------------------------------------

static func rival_bounds(content: Dictionary) -> Dictionary:
	var r: Dictionary = content["rules"]
	var rise := Legality.max_reload_rise(content)
	var visits: int = r["run"]["floors"] * (r["run"]["eventRows"]["to"] - r["run"]["eventRows"]["from"] + 1)
	return {
		"floors": r["run"]["floors"],
		"rows": r["run"]["rivals"]["rows"].duplicate(),
		"deckSize": r["run"]["rivals"]["deckSize"].duplicate(),
		"maxCopies": r["run"]["rivals"]["maxCopies"],
		"reloadMs": {"min": r["minReloadMs"], "max": r["reloadMs"] + visits * rise},
	}


static func _seconds(ms: int) -> String:
	return "%d.%d" % [JS.fdiv(ms, 1000), JS.fdiv(ms % 1000, 100)] + "s"


static func _char_display(c: String, content: Dictionary) -> String:
	var ch = content["character_by_id"].get(c)
	return ch["name"] if ch != null else c


## {problems, value}: every reason a value is not a legal snapshot, or the snapshot.
static func rival_snapshot_problems(raw, content: Dictionary) -> Dictionary:
	if not JS.is_rec(raw):
		return {"problems": ["it is not a recorded deck"], "value": null}
	var problems := []
	var b := rival_bounds(content)
	for k in raw:
		if not SNAPSHOT_KEYS.has(k):
			problems.append("it has an unknown field \"%s\"" % JS.utf16_slice(k, 40))
	for k in SNAPSHOT_KEYS:
		if not raw.has(k):
			problems.append("it has no " + ("character" if k == "characterId" else ("reload" if k == "reloadMs" else k)))
	if problems.size() > 0:
		return {"problems": problems, "value": null}

	var character_id = raw["characterId"]
	var char_ok: bool = character_id is String and RIVAL_CHARACTERS.has(character_id) and content["character_by_id"].has(character_id)
	var who: String = content["character_by_id"][character_id]["name"] if char_ok else ""
	if not char_ok:
		var names := PackedStringArray()
		for c in RIVAL_CHARACTERS:
			names.append(_char_display(c, content))
		problems.append("its character is not one of " + ", ".join(names))
	var fl = raw["floor"]
	if not JS.is_safe_int(fl) or fl < 1 or fl > b["floors"]:
		problems.append("its floor is not a floor from 1 to %d" % b["floors"])
	var rw = raw["row"]
	if not JS.is_safe_int(rw) or rw < b["rows"]["from"] or rw > b["rows"]["to"]:
		problems.append("its row is not a row from %d to %d" % [b["rows"]["from"], b["rows"]["to"]])

	var step: int = content["rules"]["durationStepMs"]
	var reload = raw["reloadMs"]
	if not JS.is_safe_int(reload) or reload < b["reloadMs"]["min"] or reload > b["reloadMs"]["max"]:
		problems.append("its reload is not between %s and %s" % [_seconds(b["reloadMs"]["min"]), _seconds(b["reloadMs"]["max"])])
	elif (int(reload) - int(content["rules"]["reloadMs"])) % step != 0 and reload != content["rules"]["minReloadMs"]:
		problems.append("its reload is not a whole number of %dms steps" % step)

	var bonus := {}
	if not JS.is_rec(raw["bonus"]):
		problems.append("its starting bonus cannot be read")
	else:
		for k in raw["bonus"]:
			if not BONUS_KEYS.has(k):
				problems.append("its starting bonus has an unknown kind \"%s\"" % JS.utf16_slice(k, 40))
		for k in BONUS_KEYS:
			if not raw["bonus"].has(k):
				continue
			var v = raw["bonus"][k]
			if not JS.is_safe_int(v) or v < 1:
				problems.append("its starting %s is not a whole number above 0" % BONUS_WORD[k])
			elif v > content["rules"]["statCap"]:
				problems.append("its starting %s is %d, more than the most any stat can be (%d)" % [BONUS_WORD[k], v, content["rules"]["statCap"]])
			else:
				bonus[k] = int(v)

	if not (raw["name"] is String):
		problems.append("its name is not text")
	elif JS.utf16_longer_than(raw["name"], MAX_RAW_RIVAL_NAME_LENGTH):
		problems.append("its name is far too long")

	var deck := []
	var rdeck = raw["deck"]
	if not (rdeck is Array):
		problems.append("its deck is not a list of cards")
	elif rdeck.size() < b["deckSize"]["min"] or rdeck.size() > b["deckSize"]["max"]:
		problems.append("its deck has %d card%s; a deck must have %d to %d" % [rdeck.size(), "" if rdeck.size() == 1 else "s", b["deckSize"]["min"], b["deckSize"]["max"]])
	else:
		for i in rdeck.size():
			var e = rdeck[i]
			var n := "card %d" % (i + 1)
			if Deck.instance_errors(e, n, content).size() > 0:
				var id = null
				if e is String:
					id = e
				elif JS.is_rec(e) and e.get("cardId") is String:
					id = e["cardId"]
				if id != null and not content["card_by_id"].has(id):
					problems.append("%s is not a card this game knows (\"%s\")" % [n, JS.utf16_slice(id, 40)])
				else:
					problems.append(n + " is not written correctly")
				continue
			var card: Dictionary = content["card_by_id"][Deck.instance_card_id(e)]
			if char_ok and card["owner"] != character_id and card["owner"] != "neutral":
				problems.append("%s, %s, is not one of %s's cards or a neutral card" % [n, card["name"], who])
				continue
			var norm = Deck.normalize_instance(e, content)
			var non_canonical: bool = (not (e is String) and e.has("upgraded") and e["upgraded"] is bool and e["upgraded"] == false) \
				or Deck.instance_key(norm) != Deck.instance_key(e) \
				or ((norm is String) != (e is String))
			if non_canonical:
				problems.append("%s, %s, is not written in its standard form" % [n, card["name"]])
				continue
			deck.append(norm)
		if deck.size() == rdeck.size():
			var copies := {}
			for e in deck:
				var id := Deck.instance_card_id(e)
				copies[id] = copies.get(id, 0) + 1
			for id in copies:
				if copies[id] > b["maxCopies"]:
					problems.append("it has %d copies of %s; a deck may have at most %d copies of one card" % [copies[id], content["card_by_id"][id]["name"], b["maxCopies"]])
	if problems.size() > 0:
		return {"problems": problems, "value": null}
	var value := {
		"characterId": character_id,
		"floor": int(fl),
		"row": int(rw),
		"deck": deck,
		"bonus": bonus,
		"reloadMs": int(reload),
		"name": sanitize_rival_name(raw["name"]),
	}
	var depth = Legality.depth_problem(value, content)
	if Err.failed():
		return {"problems": [], "value": null}
	if depth != null:
		return {"problems": [depth], "value": null}
	return {"problems": [], "value": value}


static func validate_rival_snapshot(raw, content: Dictionary, path: String = "rival") -> Dictionary:
	var r := rival_snapshot_problems(raw, content)
	if r["value"] != null:
		return {"ok": true, "value": r["value"]}
	var errors := []
	for p in r["problems"]:
		errors.append(path + ": " + p)
	return {"ok": false, "errors": errors}


static func is_legal_rival_snapshot(raw, content: Dictionary) -> bool:
	return validate_rival_snapshot(raw, content)["ok"]


static func rival_key(s: Dictionary) -> String:
	var bonus := PackedStringArray()
	for k in BONUS_KEYS:
		var v = s["bonus"].get(k)
		bonus.append(str(0 if v == null else v))
	var keys := PackedStringArray()
	for e in s["deck"]:
		keys.append(Deck.instance_key(e))
	return "%s|%d|%d|%d|%s|%s" % [s["characterId"], s["floor"], s["row"], s["reloadMs"], "/".join(bonus), ",".join(keys)]


# ---------------------------------------------------------------------------
# Collected rivals
# ---------------------------------------------------------------------------

static func _limit_of(cap) -> int:
	return maxi(0, int(floor(cap)))


static func validate_rival_list(raw, content: Dictionary, cap = MAX_COLLECTED_RIVALS) -> Dictionary:
	var limit := _limit_of(cap)
	if raw == null or (raw is StringName and raw == JS.UNDEFINED):
		return {"rivals": [], "invalid": 0, "duplicates": 0, "overCap": 0, "rejected": []}
	if not (raw is Array):
		return {"rivals": [], "invalid": 1, "duplicates": 0, "overCap": 0, "rejected": ["expected a list of rivals"]}
	var read_max := limit * 10 + 10
	var start := maxi(0, raw.size() - read_max)
	var rivals := []
	var rejected := []
	var seen := {}
	var invalid := 0
	var duplicates := 0
	for i in range(start, raw.size()):
		var r := validate_rival_snapshot(raw[i], content, "rivals[%d]" % i)
		if not r["ok"]:
			invalid += 1
			if rejected.size() < 20:
				rejected.append(r["errors"][0])
		elif seen.has(rival_key(r["value"])):
			duplicates += 1
		else:
			seen[rival_key(r["value"])] = true
			rivals.append(r["value"])
	var over_cap := start + maxi(0, rivals.size() - limit)
	return {"rivals": rivals.slice(maxi(0, rivals.size() - limit)), "invalid": invalid, "duplicates": duplicates, "overCap": over_cap, "rejected": rejected}


static func merge_collected_rivals(existing: Array, incoming: Array, cap, content: Dictionary) -> Dictionary:
	var limit := _limit_of(cap)
	var base: Array = validate_rival_list(existing.duplicate(), content, limit)["rivals"]
	var seen := {}
	for s in base:
		seen[rival_key(s)] = true
	var added := 0
	var duplicates := 0
	var invalid := 0
	var out := base.duplicate()
	for x in incoming.slice(0, limit * 10 + 10):
		var r := validate_rival_snapshot(x, content)
		if not r["ok"]:
			invalid += 1
		elif seen.has(rival_key(r["value"])):
			duplicates += 1
		else:
			seen[rival_key(r["value"])] = true
			out.append(r["value"])
			added += 1
	var dropped := maxi(0, out.size() - limit)
	return {"rivals": out.slice(dropped), "added": added, "duplicates": duplicates, "invalid": invalid, "dropped": dropped}


# ---------------------------------------------------------------------------
# The bundled pool
# ---------------------------------------------------------------------------

static func validate_rival_pool(raw, content: Dictionary) -> Dictionary:
	if not JS.is_rec(raw):
		return {"ok": false, "errors": ["rivals file: expected an object { about?, rivals }"]}
	var errors := []
	for k in raw:
		if k != "about" and k != "rivals":
			errors.append("rivals file: unknown field \"%s\"" % k)
	if raw.has("about") and not (raw["about"] is String):
		errors.append("rivals file: \"about\" must be text")
	if not (raw.get("rivals") is Array):
		return {"ok": false, "errors": errors + ["rivals: expected an array"]}
	var out := []
	var seen := {}
	for i in raw["rivals"].size():
		var x = raw["rivals"][i]
		var r := validate_rival_snapshot(x, content, "rivals[%d]" % i)
		if not r["ok"]:
			errors.append_array(r["errors"])
			continue
		if x.get("name") != r["value"]["name"]:
			errors.append("rivals[%d]: its name is not sanitised (expected %s)" % [i, JS.quote(r["value"]["name"])])
		var key := rival_key(r["value"])
		if seen.has(key):
			errors.append("rivals[%d]: duplicate of an earlier snapshot" % i)
		seen[key] = true
		out.append(r["value"])
	if errors.size() > 0:
		return {"ok": false, "errors": errors}
	return {"ok": true, "value": out}


static func load_rival_pool(raw, content: Dictionary):
	var r := validate_rival_pool(raw, content)
	if not r["ok"]:
		return Err.content_error(r["errors"])
	return r["value"]


static func rival_slot_key(s: Dictionary) -> String:
	return "%s|%s|%s" % [JS.js_str(s.get("characterId")), JS.js_str(s.get("floor")), JS.js_str(s.get("row"))]


static func validate_contributed_pool(raw, content: Dictionary) -> Dictionary:
	if not JS.is_rec(raw):
		return {"ok": false, "errors": ["contributed rivals file: expected an object { about?, rivals }"]}
	var errors := []
	for k in raw:
		if k != "about" and k != "rivals":
			errors.append("contributed rivals file: unknown field \"%s\"" % JS.utf16_slice(k, 40))
	if raw.has("about") and not (raw["about"] is String):
		errors.append("contributed rivals file: \"about\" must be text")
	if not (raw.get("rivals") is Array):
		return {"ok": false, "errors": errors + ["contributed rivals: expected an array"]}
	var out := []
	var seen := {}
	var per_slot := {}
	for i in raw["rivals"].size():
		var x = raw["rivals"][i]
		var p := "contributed[%d]" % i
		if not JS.is_rec(x):
			errors.append(p + ": expected an object { issue, rival }")
			continue
		var unknown := []
		for k in x:
			if k != "issue" and k != "rival":
				unknown.append(k)
		if unknown.size() > 0:
			errors.append("%s: unknown field \"%s\"" % [p, JS.utf16_slice(unknown[0], 40)])
		var issue_ok: bool = JS.is_safe_int(x.get("issue")) and x["issue"] >= 1
		if not issue_ok:
			errors.append(p + ".issue: expected a positive whole number")
		var r := validate_rival_snapshot(x.get("rival", JS.UNDEFINED) if x.has("rival") else JS.UNDEFINED, content, p + ".rival")
		if not r["ok"]:
			errors.append_array(r["errors"])
			continue
		if x["rival"].get("name") != r["value"]["name"]:
			errors.append("%s.rival: its name is not sanitised (expected %s)" % [p, JS.quote(r["value"]["name"])])
		var key := rival_key(r["value"])
		if seen.has(key):
			errors.append(p + ": duplicate of an earlier snapshot")
		seen[key] = true
		var slot := rival_slot_key(r["value"])
		var n: int = per_slot.get(slot, 0) + 1
		per_slot[slot] = n
		if n > BUNDLED_PER_SLOT:
			errors.append("%s: more than %d contributed snapshots for one character, floor and row" % [p, BUNDLED_PER_SLOT])
		if issue_ok:
			out.append({"issue": int(x["issue"]), "rival": r["value"]})
	if errors.size() > 0:
		return {"ok": false, "errors": errors}
	return {"ok": true, "value": out}


static func read_contributed_pool(raw, content: Dictionary) -> Dictionary:
	if not JS.is_rec(raw) or not (raw.get("rivals") is Array):
		return {"entries": [], "dropped": [{"index": -1, "issue": null, "name": null, "reason": "contributed rivals file: expected an object { about?, rivals: [...] }"}]}
	var dropped := []
	var legal := []
	var seen := {}
	for i in raw["rivals"].size():
		var x = raw["rivals"][i]
		var p := "contributed[%d]" % i
		var rival = (x["rival"] if x.has("rival") else JS.UNDEFINED) if JS.is_rec(x) else JS.UNDEFINED
		var name = sanitize_rival_name(rival["name"]) if (JS.is_rec(rival) and rival.get("name") is String) else null
		var issue = int(x["issue"]) if (JS.is_rec(x) and JS.is_safe_int(x.get("issue")) and x["issue"] >= 1) else null
		if not JS.is_rec(x):
			dropped.append({"index": i, "issue": issue, "name": name, "reason": p + ": expected an object { issue, rival }"})
			continue
		var unknown := []
		for k in x:
			if k != "issue" and k != "rival":
				unknown.append(k)
		if unknown.size() > 0:
			dropped.append({"index": i, "issue": issue, "name": name, "reason": "%s: unknown field \"%s\"" % [p, JS.utf16_slice(unknown[0], 40)]})
			continue
		if issue == null:
			dropped.append({"index": i, "issue": issue, "name": name, "reason": p + ".issue: expected a positive whole number"})
			continue
		var r := validate_rival_snapshot(rival, content, p + ".rival")
		if not r["ok"]:
			dropped.append({"index": i, "issue": issue, "name": name, "reason": r["errors"][0]})
			continue
		var key := rival_key(r["value"])
		if seen.has(key):
			dropped.append({"index": i, "issue": issue, "name": name, "reason": p + ": duplicate of an earlier snapshot"})
			continue
		seen[key] = true
		legal.append({"index": i, "entry": {"issue": issue, "rival": r["value"]}})
	var count := {}
	var over := {}
	var k := legal.size() - 1
	while k >= 0:
		var slot := rival_slot_key(legal[k]["entry"]["rival"])
		var n: int = count.get(slot, 0) + 1
		count[slot] = n
		if n > BUNDLED_PER_SLOT:
			over[k] = true
		k -= 1
	for j in legal.size():
		if over.has(j):
			var l: Dictionary = legal[j]
			dropped.append({"index": l["index"], "issue": l["entry"]["issue"], "name": l["entry"]["rival"]["name"], "reason": "contributed[%d]: more than %d contributed snapshots for one character, floor and row" % [l["index"], BUNDLED_PER_SLOT]})
	dropped = JS.stable_sort(dropped, func(a, b): return a["index"] - b["index"])
	var entries := []
	for j in legal.size():
		if not over.has(j):
			entries.append(legal[j]["entry"])
	return {"entries": entries, "dropped": dropped}


static func load_contributed_pool(raw, content: Dictionary):
	var r := validate_contributed_pool(raw, content)
	if not r["ok"]:
		return Err.content_error(r["errors"])
	return r["value"]


static func combine_rival_pools(generated: Array, contributed: Array, per_slot = BUNDLED_PER_SLOT) -> Array:
	var limit := _limit_of(per_slot)
	var taken := {}
	var keys := {}
	var kept_contributed := []
	var i := contributed.size() - 1
	while i >= 0:
		var s: Dictionary = contributed[i]
		i -= 1
		var slot := rival_slot_key(s)
		var key := rival_key(s)
		if keys.has(key) or taken.get(slot, 0) >= limit:
			continue
		keys[key] = true
		taken[slot] = taken.get(slot, 0) + 1
		kept_contributed.append(s)
	kept_contributed.reverse()
	var kept_generated := []
	for s in generated:
		var slot := rival_slot_key(s)
		var key := rival_key(s)
		if keys.has(key) or taken.get(slot, 0) >= limit:
			continue
		keys[key] = true
		taken[slot] = taken.get(slot, 0) + 1
		kept_generated.append(s)
	return kept_generated + kept_contributed


## The generated pool (content/rivals.json), validated against the default content (as at module load).
static func generated_rivals():
	if _generated == null:
		var c := Content.default_content()
		var g = load_rival_pool(Content.read_json("rivals"), c)
		if Err.failed():
			return null
		_generated = g
	return _generated


static func contributed_read() -> Dictionary:
	if _contributed_read == null:
		generated_rivals()
		_contributed_read = read_contributed_pool(Content.read_json("rivals-contributed"), Content.default_content())
	return _contributed_read


## The bundled pool a run meets (generated and contributed combined). Loads in the reference's
## module order: the generated pool, then the contributed one.
static func default_rivals():
	if _default_rivals == null:
		var g = generated_rivals()
		if Err.failed():
			return null
		var contributed := []
		for c in contributed_read()["entries"]:
			contributed.append(c["rival"])
		_default_rivals = combine_rival_pools(g, contributed)
	return _default_rivals


# ---------------------------------------------------------------------------
# Recording and planning
# ---------------------------------------------------------------------------

static func rival_health_for(floor: int, row: int, content: Dictionary):
	var r: Dictionary = content["rules"]["run"]["rivals"]
	var hp = null
	var fi := floor - 1
	var ri: int = row - r["rows"]["from"]
	if fi >= 0 and fi < r["health"].size():
		var list: Array = r["health"][fi]
		if ri >= 0 and ri < list.size():
			hp = list[ri]
	if hp == null:
		return Err.run_error("rivalHealthFor", "no rival health for floor %d, row %d" % [floor, row])
	return hp


static func shareable_snapshots(state: Dictionary, name, content: Dictionary) -> Array:
	var rows: Dictionary = content["rules"]["run"]["rivals"]["rows"]
	var seen := {}
	var out := []
	for f in state["history"]:
		if f["row"] < rows["from"] or f["row"] > rows["to"]:
			continue
		var at := "%d:%d" % [f["floor"], f["row"]]
		if seen.has(at):
			continue
		seen[at] = true
		var r := validate_rival_snapshot({"characterId": state["characterId"], "floor": f["floor"], "row": f["row"], "deck": f["deck"], "bonus": f["bonus"], "reloadMs": f["reloadMs"], "name": sanitize_rival_name(name)}, content)
		if r["ok"]:
			out.append(r["value"])
	return JS.stable_sort(out, func(a, b):
		var d: int = a["floor"] - b["floor"]
		return d if d != 0 else a["row"] - b["row"])


static func rival_nodes_of(seed: int, content: Dictionary):
	var out := []
	for f in range(1, content["rules"]["run"]["floors"] + 1):
		var map = Map.generate_map(seed, content, f)
		if Err.failed():
			return null
		for n in map["nodes"]:
			if n["type"] == "rival":
				out.append(n)
	return out


## pools: {collected?, bundled?} (absent: none).
static func plan_rivals(seed: int, pools: Dictionary, content: Dictionary):
	var used := {}
	var clean := func(list, source: String) -> Array:
		var res := []
		var v := validate_rival_list(list.duplicate() if list is Array else ([] if list == null else list), content, MAX_COLLECTED_RIVALS if source == "collected" else 1000000)
		for snapshot in v["rivals"]:
			res.append({"snapshot": snapshot, "source": source, "key": rival_key(snapshot)})
		return res
	var collected: Array = clean.call(pools.get("collected"), "collected")
	var ckeys := {}
	for c in collected:
		ckeys[c["key"]] = true
	var bundled := []
	for c in clean.call(pools.get("bundled"), "bundled"):
		if not ckeys.has(c["key"]):
			bundled.append(c)
	var nodes = rival_nodes_of(seed, content)
	if Err.failed():
		return null
	var out := []
	for node in nodes:
		var chosen = _pick(collected, node, used, seed)
		if chosen == null:
			chosen = _pick(bundled, node, used, seed)
		if chosen != null:
			used[chosen["key"]] = true
		out.append({"floor": node["floor"], "nodeId": node["id"], "snapshot": chosen["snapshot"] if chosen != null else null, "source": chosen["source"] if chosen != null else null})
	return out


static func _pick(list: Array, node: Dictionary, used: Dictionary, seed: int):
	var cands := []
	for c in list:
		if c["snapshot"]["floor"] == node["floor"] and not used.has(c["key"]):
			cands.append(c)
	if cands.size() == 0:
		return null
	var best := -1
	for c in cands:
		var d: int = absi(c["snapshot"]["row"] - node["row"])
		if best < 0 or d < best:
			best = d
	var nearest := []
	for c in cands:
		if absi(c["snapshot"]["row"] - node["row"]) == best:
			nearest.append(c)
	return nearest[Rng.next_int(Rng.create_rng(seed, Streams.RUN_STREAM["rival"] + Streams.node_key(node)), nearest.size())]


## Check stored slots against the run's maps; fresh slots, or a RunError.
static func check_rival_slots(seed: int, raw, content: Dictionary):
	var nodes = rival_nodes_of(seed, content)
	if Err.failed():
		return null
	if not (raw is Array) or raw.size() != nodes.size():
		return Err.run_error("rivals", "expected one entry per Rival node (%d)" % nodes.size())
	var used := {}
	var out := []
	for i in nodes.size():
		var node: Dictionary = nodes[i]
		var s = raw[i]
		var p := "rivals[%d]" % i
		if not JS.is_rec(s):
			return Err.run_error("rivals", p + " is not an object")
		for k in s:
			if not ["floor", "nodeId", "snapshot", "source"].has(k):
				return Err.run_error("rivals", "%s has an unknown field \"%s\"" % [p, k])
		if not _same(s, "floor", node["floor"]) or not _same(s, "nodeId", node["id"]):
			return Err.run_error("rivals", "%s is not floor %d's node %s" % [p, node["floor"], node["id"]])
		if s.has("snapshot") and s["snapshot"] == null:
			if not (s.has("source") and s["source"] == null):
				return Err.run_error("rivals", p + " has a source but no snapshot")
			out.append({"floor": node["floor"], "nodeId": node["id"], "snapshot": null, "source": null})
			continue
		var source = s.get("source")
		if not (source is String and (source == "collected" or source == "bundled")):
			return Err.run_error("rivals", p + " has an invalid source")
		var r := validate_rival_snapshot(s["snapshot"] if s.has("snapshot") else JS.UNDEFINED, content, p + ".snapshot")
		if not r["ok"]:
			return Err.run_error("rivals", r["errors"][0])
		if s["snapshot"].get("name") != r["value"]["name"]:
			return Err.run_error("rivals", p + ".snapshot.name is not sanitised")
		if r["value"]["floor"] != node["floor"]:
			return Err.run_error("rivals", p + ".snapshot was recorded on another floor")
		var key := rival_key(r["value"])
		if used.has(key):
			return Err.run_error("rivals", p + ".snapshot is used twice")
		used[key] = true
		out.append({"floor": node["floor"], "nodeId": node["id"], "snapshot": r["value"], "source": source})
	return out


## s[k] === v (strict: a missing key, or another type, is not equal).
static func _same(s: Dictionary, k: String, v) -> bool:
	if not s.has(k):
		return false
	var x = s[k]
	if typeof(x) != typeof(v):
		if JS.is_num(x) and JS.is_num(v):
			return x == v
		return false
	return x == v
