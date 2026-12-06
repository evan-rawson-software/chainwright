## Port of src/ui/rivalView.ts: the words and numbers of the rival screens (DESIGN.md 6.1): the share
## panel, opening a run link, the collected rivals, the Rival nodes on a floor and a rival once it has
## been fought. Every rule (legality, the link, merging, names) is the run module's.
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Deck = preload("res://rules/sim/deck.gd")
const Rivals = preload("res://rules/run/rivals.gd")
const RunLink = preload("res://rules/run/run_link.gd")
const Format = preload("res://view/format.gd")
const RunView = preload("res://view/run_view.gd")
const RunLinkUrl = preload("res://view/run_link_url.gd")

const NO_DROPS := {"invalid": 0, "duplicates": 0, "overCap": 0, "unreadable": false}


static func _plural(n: int, one: String, many: String = "") -> String:
	return "%d %s" % [n, one if n == 1 else (many if many != "" else one + "s")]


static func _sorted_unique(xs: Array) -> Array:
	var seen := {}
	var out := []
	for x in xs:
		if not seen.has(x):
			seen[x] = true
			out.append(x)
	out.sort()
	return out


## typed.replace(/\s+/g, ' ').trim(): every run of JavaScript white space as one space, trimmed.
static func collapse_spaces(typed: String) -> String:
	var out := ""
	var in_space := false
	for i in typed.length():
		var c := typed.unicode_at(i)
		if JS.is_js_space(c):
			if not in_space:
				out += " "
			in_space = true
		else:
			out += String.chr(c)
			in_space = false
	return JS.trim(out)


## "a, b and c".
static func list_words(items: Array) -> String:
	if items.size() <= 1:
		return "".join(PackedStringArray(items))
	return "%s and %s" % [", ".join(PackedStringArray(items.slice(0, items.size() - 1))), items[items.size() - 1]]


## Rows in words: "row 4", "rows 4 and 6", "rows 4 to 8" (three or more in a run), "rows 4, 6 and 8".
static func rows_words(rows: Array) -> String:
	var r := _sorted_unique(rows)
	if r.is_empty():
		return "no rows"
	if r.size() == 1:
		return "row %d" % r[0]
	var contiguous := true
	for i in range(1, r.size()):
		if r[i] != r[i - 1] + 1:
			contiguous = false
	if contiguous and r.size() >= 3:
		return "rows %d to %d" % [r[0], r[r.size() - 1]]
	var words := []
	for x in r:
		words.append(str(x))
	return "rows " + list_words(words)


## Decks grouped by floor, then character: [{floor, count, rows, characters: [{id, name, count}], line}].
static func group_by_floor(snapshots: Array, content: Dictionary) -> Array:
	var floors := []
	for s in snapshots:
		floors.append(s["floor"])
	var out := []
	for floor in _sorted_unique(floors):
		var here := []
		for s in snapshots:
			if s["floor"] == floor:
				here.append(s)
		var characters := []
		for ch in content["characters"]:
			var n := 0
			for s in here:
				if s["characterId"] == ch["id"]:
					n += 1
			if n > 0:
				characters.append({"id": ch["id"], "name": ch["name"], "count": n})
		var who := ""
		if characters.size() == 1:
			who = characters[0]["name"] if here.size() == 1 else "all " + characters[0]["name"]
		else:
			var parts := PackedStringArray()
			for c in characters:
				parts.append("%s %d" % [c["name"], c["count"]])
			who = ", ".join(parts)
		var rows_all := []
		for s in here:
			rows_all.append(s["row"])
		var rows := _sorted_unique(rows_all)
		out.append({
			"floor": floor,
			"count": here.size(),
			"rows": rows,
			"characters": characters,
			"line": "Floor %d: %s, %s%s" % [floor, _plural(here.size(), "deck"), rows_words(rows), (", " + who) if characters.size() == 1 else (": " + who)],
		})
	return out


# ---------------------------------------------------------------------------
# Sharing (the run summary's share panel)
# ---------------------------------------------------------------------------

## The share panel for a finished run, a name as typed, and the address to build the link on (the
## web version's GAME_URL in this game): {name, nameNote, count, floors, carries, url, payload, empty}.
static func share_view(run: Dictionary, typed_name: String, href: String, content: Dictionary) -> Dictionary:
	var name := Rivals.sanitize_rival_name(typed_name)
	var trimmed := collapse_spaces(typed_name)
	var name_note = null
	if trimmed == "":
		name_note = "With no name, you are shown as \"%s\"." % Rivals.RIVAL_NAME_FALLBACK
	elif name == Rivals.RIVAL_NAME_FALLBACK and trimmed != Rivals.RIVAL_NAME_FALLBACK:
		name_note = "Nothing visible is left of that name, so you are shown as \"%s\"." % Rivals.RIVAL_NAME_FALLBACK
	elif name != trimmed:
		name_note = "Names are plain text of at most %d characters, without hidden or control characters." % Rivals.MAX_RIVAL_NAME_LENGTH
	Err.clear()
	var snaps := Rivals.shareable_snapshots(run, name, content)
	var floors := group_by_floor(snaps, content)
	var carries := ""
	if snaps.size() > 0:
		var parts := PackedStringArray()
		for f in floors:
			parts.append("floor %d, %s" % [f["floor"], rows_words(f["rows"])])
		carries = "%s: %s." % [_plural(snaps.size(), "deck"), "; ".join(parts)]
	var url = null
	var payload = null
	var empty = null
	if snaps.size() == 0:
		var rows: Dictionary = content["rules"]["run"]["rivals"]["rows"]
		var fought := false
		for f in run["history"]:
			if f["row"] >= rows["from"] and f["row"] <= rows["to"]:
				fought = true
		var size: Dictionary = content["rules"]["run"]["rivals"]["deckSize"]
		if fought:
			empty = "This run has no decks to share: the decks it recorded cannot be shared (a shared deck holds %d to %d cards)." % [size["min"], size["max"]]
		else:
			empty = "This run ended before row %d of floor 1, so it has no decks to share. A run records a deck to share at its first fight in each of rows %d to %d on every floor." % [rows["from"], rows["from"], rows["to"]]
	else:
		payload = RunLink.run_link_payload(run, name, content)
		if Err.failed():
			var e = Err.take()
			payload = null
			empty = "A link could not be made for this run (%s)." % e["message"]
		elif payload != null:
			url = RunLinkUrl.share_url(href, payload)
	var ok := url != null
	return {
		"name": name, "nameNote": name_note, "count": snaps.size() if ok else 0, "floors": floors if ok else [],
		"carries": carries if ok else "", "url": url, "payload": payload if ok else null, "empty": null if ok else empty,
	}


# ---------------------------------------------------------------------------
# Opening a run link
# ---------------------------------------------------------------------------

## The run link screen for a decoded link and the rivals collected now (null: they cannot be read):
## {kind: "refused", reason} or {kind: "offer", from, named, count, floors, lead, preview, canAdd,
## snapshots, entries}.
static func import_view(result: Dictionary, collected, content: Dictionary) -> Dictionary:
	if not result["ok"]:
		return {"kind": "refused", "reason": result["reason"]}
	var snaps: Array = result["snapshots"]
	var floors := group_by_floor(snaps, content)
	var chars := []
	for s in snaps:
		var n: String = content["character_by_id"][s["characterId"]]["name"]
		if not (n in chars):
			chars.append(n)
	var lead := "It carries %s recorded by %s, from %s of a run." % [_plural(snaps.size(), "deck"), list_words(chars), _plural(floors.size(), "floor")]
	var preview = null
	if collected != null:
		var dry := Rivals.merge_collected_rivals(collected, snaps, Rivals.MAX_COLLECTED_RIVALS, content)
		var parts := PackedStringArray()
		if dry["added"] == 0:
			parts.append("You already have %s, so adding would change nothing." % ("this deck" if snaps.size() == 1 else "all %d of these decks" % snaps.size()))
		elif dry["duplicates"] > 0:
			parts.append("You already have %d of them; %d would be new." % [dry["duplicates"], dry["added"]])
		if dry["dropped"] > 0:
			parts.append("You can keep at most %d rivals, so %s would be dropped." % [Rivals.MAX_COLLECTED_RIVALS, "the oldest one" if dry["dropped"] == 1 else "the %d oldest" % dry["dropped"]])
		preview = " ".join(parts) if parts.size() > 0 else null
	var entries := []
	for s in snaps:
		entries.append(rival_entry(s, content))
	return {
		"kind": "offer", "from": result["name"], "named": result["name"] != Rivals.RIVAL_NAME_FALLBACK, "count": snaps.size(), "floors": floors,
		"lead": lead, "preview": preview, "canAdd": collected != null, "snapshots": snaps, "entries": entries,
	}


## What adding a link's decks did, in a sentence. `cleaned`: the StoredDrops, or null.
static func merge_message(m: Dictionary, from: String, cleaned = null) -> String:
	var parts := PackedStringArray()
	if m["added"] > 0:
		parts.append("Added %s from %s." % [_plural(m["added"], "rival"), from])
	if m["duplicates"] > 0:
		parts.append(("%d you already had." % m["duplicates"]) if m["added"] > 0 else ("You already had %s, so nothing was added." % ("this deck" if m["duplicates"] == 1 else "all %d of these decks" % m["duplicates"])))
	if m["invalid"] > 0:
		parts.append("%s could not be used." % _plural(m["invalid"], "deck"))
	if m["dropped"] > 0:
		parts.append("The %s dropped to stay within %d." % ["oldest rival was" if m["dropped"] == 1 else "%d oldest rivals were" % m["dropped"], Rivals.MAX_COLLECTED_RIVALS])
	if parts.is_empty():
		parts.append("Nothing was added.")
	if m["added"] > 0:
		parts.append("New runs meet them at Rival nodes on the same floor.")
	var old = drops_words(cleaned, "removed") if cleaned != null else null
	if old != null:
		parts.append(old)
	return " ".join(parts)


static func _verb(n: int, now: String) -> String:
	if now == "ignored":
		return ("is" if n == 1 else "are") + " ignored"
	return ("was" if n == 1 else "were") + " removed"


## Stored entries a read left out, in sentences; `now`: "ignored" or "removed". Null when none.
static func drops_words(d: Dictionary, now: String):
	if d["unreadable"]:
		return "The stored list of rivals could not be read, so it is ignored. Adding rivals replaces it." if now == "ignored" else "The stored list of rivals could not be read, so it was replaced."
	var parts := PackedStringArray()
	if d["invalid"] > 0:
		parts.append("%s %s not valid in this version of the game and %s." % [_plural(d["invalid"], "stored rival"), "is" if d["invalid"] == 1 else "are", _verb(d["invalid"], now)])
	if d["duplicates"] > 0:
		parts.append("%s %s another one and %s." % [_plural(d["duplicates"], "stored rival"), "repeats" if d["duplicates"] == 1 else "repeat", _verb(d["duplicates"], now)])
	if d["overCap"] > 0:
		var n: int = d["overCap"]
		parts.append("Only the newest %d rivals are kept, so %s %s." % [Rivals.MAX_COLLECTED_RIVALS, "the oldest one" if n == 1 else "the %d oldest" % n, _verb(n, now)])
	return " ".join(parts) if parts.size() > 0 else null


# ---------------------------------------------------------------------------
# Collected rivals
# ---------------------------------------------------------------------------

## One recorded deck as the rival lists show it: {key, name, character, where, deckLine, extras, extrasFull, deck}.
static func rival_entry(s: Dictionary, content: Dictionary) -> Dictionary:
	var ch: Dictionary = content["character_by_id"][s["characterId"]]
	var b := RunView.bonus_words(s.get("bonus"))
	var usual: int = content["rules"]["reloadMs"]
	var reload := Format.format_seconds(Deck.reload_ms_of({"reloadMs": s["reloadMs"]}, content))
	return {
		"key": Rivals.rival_key(s),
		"name": s["name"],
		"character": "%s, %s" % [ch["name"], ch["title"]],
		"where": "Floor %d, row %d" % [s["floor"], s["row"]],
		"deckLine": RunView.deck_makeup(s["deck"]),
		"extras": snapshot_extras(s, content),
		"extrasFull": "%s · reload %s %s" % ["Starts with " + b if b != "" else "No starting bonus", reload, "(the usual)" if s["reloadMs"] == usual else "(usually %s)" % Format.format_seconds(usual)],
		"deck": s["deck"].duplicate(),
	}


## The collected rivals screen and the title's count: {count, headline, floors, entries (newest first), ignored}.
static func collected_view(rivals: Array, content: Dictionary, drops: Dictionary = NO_DROPS) -> Dictionary:
	var entries := []
	for i in range(rivals.size() - 1, -1, -1):
		entries.append(rival_entry(rivals[i], content))
	return {
		"count": rivals.size(),
		"headline": "No rivals collected" if rivals.is_empty() else "%s collected" % _plural(rivals.size(), "rival"),
		"floors": group_by_floor(rivals, content),
		"entries": entries,
		"ignored": drops_words(drops, "ignored"),
	}


# ---------------------------------------------------------------------------
# The map and the fight
# ---------------------------------------------------------------------------

static func rival_nodes_note(counts: Dictionary):
	var nodes: int = counts["nodes"]
	if nodes == 0:
		return null
	return "This floor has 1 Rival node." if nodes == 1 else "This floor has %d Rival nodes." % nodes


## "Enemy", or "Rival · Orrin, the Warden".
static func opponent_role(o: Dictionary) -> String:
	if o.get("rival") != null:
		return "Rival · %s, %s" % [o["rival"]["characterName"], o["rival"]["characterTitle"]]
	return "Enemy"


## Starting bonus and a non-default reload, in words, or null.
static func snapshot_extras(s: Dictionary, content: Dictionary):
	var parts := []
	var b := RunView.bonus_words(s.get("bonus"))
	if b != "":
		parts.append("Starts with " + b)
	if s["reloadMs"] != content["rules"]["reloadMs"]:
		parts.append("reload " + Format.format_seconds(Deck.reload_ms_of({"reloadMs": s["reloadMs"]}, content)))
	if parts.is_empty():
		return null
	return " · ".join(PackedStringArray(parts))


## A rival once fought: {name, character, recorded, source, extras, deckLine}.
static func rival_fight_view(r: Dictionary, content: Dictionary) -> Dictionary:
	return {
		"name": r["name"],
		"character": "%s, %s" % [r["characterName"], r["characterTitle"]],
		"recorded": "Their deck was recorded on floor %d, row %d of their run." % [r["recordedFloor"], r["recordedRow"]],
		"source": "One of the rivals you collected from a run link." if r["source"] == "collected" else "One of the game's bundled rivals.",
		"extras": snapshot_extras(r, content),
		"deckLine": RunView.deck_makeup(r["deck"]),
	}
