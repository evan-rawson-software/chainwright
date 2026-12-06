## Decks and card instances (port of src/sim/deck.ts, DESIGN.md 2.10): resolving a deck entry to its
## effective card, the helpers the run module uses to change instances, and the deck-level checks.
## A deck entry is a String (plain card id) or a Dictionary {cardId, upgraded?, durationDeltaMs?}.
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Content = preload("res://rules/sim/content.gd")

const INSTANCE_KEYS := ["cardId", "upgraded", "durationDeltaMs"]


## Problems with a deck entry; empty when it is valid. Never fails.
static func instance_errors(entry, path: String, content: Dictionary) -> Array:
	if entry is String:
		return [] if content["card_by_id"].has(entry) else ["%s: unknown card id \"%s\"" % [path, entry]]
	if not (entry is Dictionary):
		return [path + ": expected a card id or {cardId, upgraded?, durationDeltaMs?}"]
	var errors := []
	for k in entry:
		if not INSTANCE_KEYS.has(k):
			errors.append("%s: unknown field \"%s\"" % [path, k])
	var cid = entry.get("cardId")
	if not (cid is String):
		errors.append(path + ".cardId: required (a card id)")
	elif not content["card_by_id"].has(cid):
		errors.append("%s: unknown card id \"%s\"" % [path, cid])
	if entry.has("upgraded") and not (entry["upgraded"] is bool):
		errors.append(path + ".upgraded: must be true or false")
	var step: int = content["rules"]["durationStepMs"]
	if entry.has("durationDeltaMs"):
		var d = entry["durationDeltaMs"]
		if not (JS.is_safe_int(d) and int(d) % step == 0):
			errors.append("%s.durationDeltaMs: must be an integer multiple of %d" % [path, step])
	return errors


## Sets a ContentError when the entry is malformed. Returns true when it is fine.
static func _checked(entry, content: Dictionary) -> bool:
	if entry is String and content["card_by_id"].has(entry):
		return true
	var errors := instance_errors(entry, "card", content)
	if errors.size() > 0:
		Err.content_error(errors)
		return false
	return true


## The base card id of an entry (no validation).
static func instance_card_id(entry) -> String:
	return entry if entry is String else entry["cardId"]


## Whether an entry is upgraded (no validation).
static func is_upgraded(entry) -> bool:
	return entry is Dictionary and entry.get("upgraded") is bool and entry["upgraded"] == true


## An entry's stored duration change in ms, 0 if none.
static func instance_duration_delta_ms(entry) -> int:
	if entry is String:
		return 0
	var d = entry.get("durationDeltaMs")
	return 0 if d == null else int(d)


## The entry a play record, event, forecast card or Echo info refers to: `x.instance ?? x.cardId`.
static func played_entry(ref: Dictionary):
	var i = ref.get("instance")
	return i if i != null else ref["cardId"]


static func _canonical(card_id: String, upgraded: bool, delta: int):
	if not upgraded and delta == 0:
		return card_id
	var out := {"cardId": card_id}
	if upgraded:
		out["upgraded"] = true
	if delta != 0:
		out["durationDeltaMs"] = delta
	return out


static func _unchanged_duration_ms(card: Dictionary, upgraded: bool) -> int:
	if upgraded:
		var up = card.get("upgrade")
		if up != null and up.has("durationMs"):
			return up["durationMs"]
	return card["durationMs"]


static func _effective_delta(card: Dictionary, upgraded: bool, delta: int, content: Dictionary) -> int:
	return maxi(delta, content["rules"]["minDurationMs"] - _unchanged_duration_ms(card, upgraded))


## The canonical stored form of an entry. ContentError on a malformed entry or unknown card.
static func normalize_instance(entry, content: Dictionary):
	if not _checked(entry, content):
		return null
	var card: Dictionary = content["card_by_id"][instance_card_id(entry)]
	var upgraded := is_upgraded(entry)
	return _canonical(card["id"], upgraded, _effective_delta(card, upgraded, instance_duration_delta_ms(entry), content))


## "strike", "strike+", "strike~-200", "strike+~300". No validation.
static func instance_key(entry) -> String:
	if entry is String:
		return entry
	var d := instance_duration_delta_ms(entry)
	var k: String = entry["cardId"]
	if is_upgraded(entry):
		k += "+"
	if d != 0:
		k += "~" + str(d)
	return k


static func same_instance(a, b) -> bool:
	return instance_key(a) == instance_key(b)


## The upgraded version of an entry. ContentError if already upgraded or malformed.
static func upgrade_instance(entry, content: Dictionary):
	if not _checked(entry, content):
		return null
	if is_upgraded(entry):
		return Err.content_error(["card \"%s\" is already upgraded" % instance_card_id(entry)])
	var card: Dictionary = content["card_by_id"][instance_card_id(entry)]
	return _canonical(card["id"], true, _effective_delta(card, true, instance_duration_delta_ms(entry), content))


## Add a permanent duration change of delta_ms to an entry (normalised result).
static func change_instance_duration(entry, delta_ms, content: Dictionary):
	if not _checked(entry, content):
		return null
	var step: int = content["rules"]["durationStepMs"]
	if not JS.is_safe_int(delta_ms) or int(delta_ms) % step != 0:
		return Err.content_error(["duration change: must be an integer multiple of %d, got %s" % [step, JS.js_str(delta_ms)]])
	var upgraded := is_upgraded(entry)
	var card: Dictionary = content["card_by_id"][instance_card_id(entry)]
	var now := _effective_delta(card, upgraded, instance_duration_delta_ms(entry), content)
	return _canonical(card["id"], upgraded, _effective_delta(card, upgraded, now + int(delta_ms), content))


## THE resolver: a deck entry's effective card (a fresh Dictionary with the same keys, in the same
## order, as the TypeScript ResolvedCard). ContentError on a malformed entry or unknown card.
static func resolve_card(entry, content: Dictionary):
	if not _checked(entry, content):
		return null
	return _resolve(entry, content).duplicate()


## resolve_card without the defensive copy, cached per instance key: for callers that only read it
## (the engine, validation). Expects an entry that passed _checked.
static func _resolve(entry, content: Dictionary) -> Dictionary:
	var cache: Dictionary = content["_cache"].get_or_add("resolved", {})
	var key := instance_key(entry)
	var hit = cache.get(key)
	if hit != null:
		return hit
	var base: Dictionary = content["card_by_id"][instance_card_id(entry)]
	var upgraded := is_upgraded(entry)
	var delta := _effective_delta(base, upgraded, instance_duration_delta_ms(entry), content)
	var out := {}
	for k in base:
		if k != "upgrade":
			out[k] = base[k]
	out["upgraded"] = upgraded
	out["durationDeltaMs"] = delta
	out["entry"] = _canonical(base["id"], upgraded, delta)
	if upgraded:
		var up = base.get("upgrade")
		if up == null:
			Err.content_error(["card \"%s\" has no upgrade" % base["id"]])
			return {}
		out["name"] = base["name"] + "+"
		out["text"] = up["text"]
		if up.has("cost"):
			out["cost"] = up["cost"]
		if up.has("spendLimit"):
			out["spendLimit"] = up["spendLimit"]
		if up.has("effect"):
			out["effect"] = up["effect"]
		if up.has("conditional"):
			out["conditional"] = up["conditional"]
	out["durationMs"] = _unchanged_duration_ms(base, upgraded) + delta
	cache[key] = out
	return out


## Check a deck. {ok: true, value: resolved cards} or {ok: false, errors}. Never fails.
## character_id null means any character. `copy` false returns the shared cached cards (read only).
static func validate_deck(deck, character_id, content: Dictionary, copy: bool = true) -> Dictionary:
	var errors := []
	if not (deck is Array) or deck.size() == 0:
		errors.append("deck: needs at least one card")
	var out := []
	if deck is Array:
		for i in deck.size():
			var entry = deck[i]
			var errs := [] if (entry is String and content["card_by_id"].has(entry)) else instance_errors(entry, "deck[%d]" % i, content)
			if errs.size() > 0:
				errors.append_array(errs)
				continue
			var c: Dictionary = _resolve(entry, content)
			if character_id != null and c["owner"] != "neutral" and c["owner"] != character_id:
				errors.append("deck[%d]: \"%s\" belongs to %s, not %s" % [i, c["id"], c["owner"], character_id])
			out.append(c.duplicate() if copy else c)
	if character_id != null and not content["character_by_id"].has(character_id):
		errors.append("unknown character id \"%s\"" % character_id)
	if errors.size() > 0:
		return {"ok": false, "errors": errors}
	return {"ok": true, "value": out}


## Problems with a combatant's extras (starting bonus and reload); empty when valid.
static func extras_errors(extras: Dictionary, path: String, content: Dictionary) -> Array:
	var errors := []
	if extras.has("bonus"):
		errors.append_array(Content.bonus_errors(extras["bonus"], path + ".bonus"))
	if extras.has("reloadMs"):
		var r = extras["reloadMs"]
		if not (JS.is_safe_int(r) and r >= content["rules"]["minReloadMs"]):
			errors.append("%s.reloadMs: must be an integer of at least %d" % [path, content["rules"]["minReloadMs"]])
	return errors


## A combatant's reload length: its own reloadMs, or rules.reloadMs.
static func reload_ms_of(extras, content: Dictionary) -> int:
	if extras is Dictionary and extras.get("reloadMs") != null:
		return extras["reloadMs"]
	return content["rules"]["reloadMs"]


## The length of one pass in ms: effective durations plus the reload. Errors as ContentError.
static func pass_length_ms(deck: Array, extras: Dictionary, content: Dictionary):
	var errors := extras_errors(extras, "extras", content)
	if errors.size() > 0:
		return Err.content_error(errors)
	var total := reload_ms_of(extras, content)
	for entry in deck:
		var c = resolve_card(entry, content)
		if Err.failed():
			return null
		total += c["durationMs"]
	return total
