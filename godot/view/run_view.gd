## Port of src/ui/runView.ts: the words and numbers the run screens show (top bar, title, node
## strip, fight recap, run summary). Every number comes from the rules; nothing here is a rule.
extends RefCounted

const JS = preload("res://rules/core/js.gd")
const Content = preload("res://rules/sim/content.gd")
const Deck = preload("res://rules/sim/deck.gd")
const Run = preload("res://rules/run/run.gd")
const Fights = preload("res://rules/run/fights.gd")
const Events = preload("res://rules/run/events.gd")
const Shop = preload("res://rules/run/shop.gd")
const MapGen = preload("res://rules/run/map.gd")
const Format = preload("res://view/format.gd")
const CardView = preload("res://view/card_view.gd")

const NUMBER_WORDS := ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"]


static func row_label(row: int, rows: int) -> String:
	if row <= 0:
		return "Not started"
	if row > rows:
		return "The boss"
	return "Row %d of %d" % [row, rows]


static func _place_of(run: Dictionary, content: Dictionary) -> Dictionary:
	return {
		"floor": run["floor"],
		"floors": Run.floor_count(content),
		"row": Run.current_row(run),
		"rows": run["map"]["rows"],
		"cleared": run["phase"] == "floorCleared" or (run["phase"] == "over" and run["outcome"] == "victory"),
		"drafting": run["phase"] == "draft",
	}


static func _cap(s: String) -> String:
	return s.substr(0, 1).to_upper() + s.substr(1)


## {label, value} for the top bar.
static func place_bar(run: Dictionary, content: Dictionary) -> Dictionary:
	var p := _place_of(run, content)
	var where := ""
	if p["cleared"]:
		where = "cleared"
	elif p["drafting"]:
		where = "opening draft"
	elif p["row"] <= 0:
		where = "choosing a first stop"
	elif p["row"] > p["rows"]:
		where = "the boss"
	else:
		where = "row %d of %d" % [p["row"], p["rows"]]
	if p["floors"] > 1:
		return {"label": "Floor", "value": "%d of %d · %s" % [p["floor"], p["floors"], where]}
	var one := where.substr(4) if where.begins_with("row ") else where
	return {"label": "Row", "value": _cap(one)}


static func place_words(run: Dictionary, content: Dictionary) -> String:
	var p := _place_of(run, content)
	if p["drafting"]:
		return "Not on the map yet"
	var won: bool = run["phase"] == "over" and run["outcome"] == "victory"
	if p["floors"] > 1:
		if won:
			return "All %d floors cleared" % p["floors"]
		var f := "Floor %d of %d" % [p["floor"], p["floors"]]
		if p["cleared"]:
			return f + " cleared"
		if p["row"] <= 0:
			return f + ", choosing a first stop"
		return "%s, %s" % [f, "the boss" if p["row"] > p["rows"] else "row %d of %d" % [p["row"], p["rows"]]]
	if won:
		return "The floor cleared"
	if p["row"] <= 0:
		return "Choosing a first stop"
	return row_label(p["row"], p["rows"])


static func map_title(floor: int, floors: int, boss_name: String) -> String:
	return "%s · Boss: %s" % ["Floor %d of %d" % [floor, floors] if floors > 1 else "The floor", boss_name]


static func fizzle_flag(fizzles: int):
	if fizzles <= 0:
		return null
	return "%d card%s will fizzle" % [fizzles, "" if fizzles == 1 else "s"]


static func deck_line(deck: Array, content: Dictionary, extras: Dictionary = {}) -> String:
	if deck.is_empty():
		return "No cards yet"
	return "%d card%s · %s per pass" % [deck.size(), "" if deck.size() == 1 else "s", Format.format_seconds(Deck.pass_length_ms(deck, extras, content))]


## "3 Block, 1 Might and 1 extra energy" ("" when there is none).
static func bonus_words(bonus) -> String:
	if bonus == null or not (bonus is Dictionary):
		return ""
	var parts := []
	if JS.truthy(bonus.get("block")):
		parts.append("%d Block" % bonus["block"])
	if JS.truthy(bonus.get("might")):
		parts.append("%d Might" % bonus["might"])
	if JS.truthy(bonus.get("thorns")):
		parts.append("%d Thorns" % bonus["thorns"])
	if JS.truthy(bonus.get("energy")):
		parts.append("%d extra energy" % bonus["energy"])
	if parts.size() <= 1:
		return "".join(PackedStringArray(parts))
	return "%s and %s" % [", ".join(PackedStringArray(parts.slice(0, parts.size() - 1))), parts[parts.size() - 1]]


## {bonus, reload}: the player's permanent extras in words (null when none).
static func extras_summary(run: Dictionary, content: Dictionary) -> Dictionary:
	var extras := Fights.player_extras(run, content)
	var bonus := bonus_words(extras.get("bonus"))
	var reload = null
	if extras.has("reloadMs"):
		reload = "%s (usually %s)" % [Format.format_seconds(Deck.reload_ms_of(extras, content)), Format.format_seconds(Deck.reload_ms_of({}, content))]
	return {"bonus": bonus if bonus != "" else null, "reload": reload}


static func shown_fight(run: Dictionary) -> Variant:
	var f = Run.current_fight(run)
	if f != null:
		return f
	if run["phase"] != "event" or run["event"] == null:
		return null
	var history: Array = run["history"]
	if history.is_empty():
		return null
	var last: Dictionary = history[history.size() - 1]
	var ev: Dictionary = run["event"]
	if not JS.same(last["eventId"], ev["eventId"]) or last["nodeId"] != ev["nodeId"] or last["floor"] != run["floor"]:
		return null
	for l: Dictionary in ev["log"]:
		if l["kind"] == "fight":
			return last
	return null


static func recap_fight(run: Dictionary) -> Variant:
	match run["phase"]:
		"reward":
			return shown_fight(run)
		"event":
			var f = shown_fight(run)
			return f if f != null and not f["cardReward"] else null
		"over":
			return null if run["outcome"] == "victory" else Run.current_fight(run)
	return null


static func after_fight_label(record: Dictionary) -> String:
	if record["winner"] != "a":
		return "See the run summary"
	if record["cardReward"]:
		return "Claim the boss's reward" if record["nodeType"] == "boss" else "Choose a reward"
	return "Back to the event" if record["eventId"] != null else "Continue"


static func health_line(health: int, max_health: int) -> String:
	return "%d / %d" % [maxi(0, health), max_health]


static func health_percent(health: int, max_health: int) -> float:
	if max_health <= 0:
		return 0.0
	return maxf(0.0, minf(100.0, (100.0 * health) / max_health))


## {character, where, health, doing, over}.
static func run_brief(run: Dictionary, content: Dictionary) -> Dictionary:
	var doing := ""
	match run["phase"]:
		"draft":
			doing = "Opening draft, pick %d of %d" % [run["deck"].size() + 1, run["draftOffers"].size()]
		"map":
			doing = "Choosing a first stop" if Run.current_row(run) == 0 else "Choosing a path"
		"encounter":
			doing = "About to fight"
		"fight":
			doing = "In a fight"
		"reward":
			doing = "Choosing a reward"
		"rest":
			doing = "At a rest site"
		"shop":
			doing = "At a shop"
		"event":
			doing = "At an event"
		"floorCleared":
			doing = "Floor %d cleared, about to climb to floor %d" % [run["floor"], run["floor"] + 1]
		"over":
			doing = "Victory" if run["outcome"] == "victory" else "Defeated"
	return {
		"character": Content.get_character(run["characterId"], content)["name"],
		"where": place_words(run, content),
		"health": health_line(run["health"], run["maxHealth"]),
		"doing": doing,
		"over": run["phase"] == "over",
	}


## {title, text, go}: what the strip under the map says about a selected node.
static func describe_node(run: Dictionary, node: Dictionary, content: Dictionary) -> Dictionary:
	match node["type"]:
		"combat":
			return {"title": "Fight, row %d" % node["row"], "text": "A normal fight. You find out who you face when it starts. Win to choose a card.", "go": "Go to the fight"}
		"elite":
			return {"title": "Elite fight, row %d" % node["row"], "text": "A tougher enemy, which may start with a bonus. Its reward offers rarer cards.", "go": "Go to the elite"}
		"rival":
			return {"title": "Rival, row %d" % node["row"], "text": MapGen.NODE_TYPE_INFO["rival"]["description"], "go": "Go to the rival"}
		"boss":
			var floors := Run.floor_count(content)
			var text := ""
			if run["floor"] < floors:
				text = "Beat the boss to clear floor %d of %d and climb to floor %d." % [run["floor"], floors, run["floor"] + 1]
			elif floors > 1:
				text = "The last boss: beat it to win the run."
			else:
				text = "Beat the boss to win the run."
			return {"title": "Boss: " + Run.boss_of(run, content)["name"], "text": text, "go": "Face the boss"}
		"rest":
			var heal := Run.rest_heal_amount(run, content)
			var heal_text := ("Heal %d health (%s to %s)" % [heal, health_line(run["health"], run["maxHealth"]), health_line(run["health"] + heal, run["maxHealth"])]) if heal > 0 else "You are at full health, so resting would heal nothing"
			var can := Run.can_upgrade_card(run)
			var upgrade_text := "or upgrade one card in your deck." if can else "Every card in your deck is already upgraded."
			return {"title": "Rest site, row %d" % node["row"], "text": ("%s, %s" % [heal_text, upgrade_text]) if can else ("%s. %s" % [heal_text, upgrade_text]), "go": "Go to the rest site"}
		"shop":
			var text := ""
			if Run.can_upgrade_card(run):
				text = "Five cards for sale, one card upgrade for %d gold, and card removal for %d gold. You have %d gold." % [Shop.upgrade_price(content), Shop.removal_price(run, content), run["gold"]]
			else:
				text = "Five cards for sale, one card upgrade for %d gold (every card you hold now is already upgraded, but a card bought here can be), and card removal for %d gold. You have %d gold." % [Shop.upgrade_price(content), Shop.removal_price(run, content), run["gold"]]
			return {"title": "Shop, row %d" % node["row"], "text": text, "go": "Go to the shop"}
		"event":
			return {"title": "Event, row %d" % node["row"], "text": "Something happens here: a short scene with a choice to make. You see every choice, and what it does, when you arrive.", "go": "Go to the event"}
	return {}


## The fight recap's verdict and numbers for a recorded fight.
static func fight_outcome(record: Dictionary, rows: int, content: Dictionary) -> Dictionary:
	var enemy: Dictionary = Fights.fight_opponent(record, content)
	var won: bool = record["winner"] == "a"
	var verdict := "Victory" if won else ("Draw" if record["winner"] == "draw" else "Defeat")
	var floors := Run.floor_count(content)
	var recap := ""
	if won:
		recap = "You beat %s." % enemy["name"]
	elif record["winner"] == "draw":
		recap = "A draw with %s: it counts as a loss, so the run ends." % enemy["name"]
	else:
		recap = "%s beat you. The run ends." % enemy["name"]
	var nt: String = record["nodeType"]
	var kind := "Boss" if nt == "boss" else ("Elite fight" if nt == "elite" else ("Rival fight" if nt == "rival" else "Fight"))
	var event_name = Events.get_event(record["eventId"], content)["name"] if record["eventId"] != null else null
	var row := row_label(record["row"], rows).to_lower()
	var at := ""
	if event_name != null:
		at = "%s, %s" % [event_name, row]
	elif nt == "boss":
		at = kind
	else:
		at = "%s, %s" % [kind, row]
	var enemy_deck := []
	for e in enemy["deck"]:
		enemy_deck.append(CardView.name_with_marks(CardView.card_view(e, content)))
	return {
		"verdict": verdict,
		"won": won,
		"recap": recap,
		"length": Format.format_clock(record["endMs"]),
		"enemyName": enemy["name"],
		"healthAfter": record["healthAfter"],
		"maxHealth": record["maxHealth"],
		"lost": maxi(0, record["healthBefore"] - record["healthAfter"]),
		"where": ("Floor %d · %s" % [record["floor"], at]) if floors > 1 else at,
		"gold": record["gold"] if won else 0,
		"eventName": event_name,
		"enemyDeck": enemy_deck,
	}


static func deck_makeup(deck: Array) -> String:
	var up := 0
	var dur := 0
	for e in deck:
		if Deck.is_upgraded(e):
			up += 1
		if Deck.instance_duration_delta_ms(e) != 0:
			dur += 1
	var parts := ["%d card%s" % [deck.size(), "" if deck.size() == 1 else "s"]]
	if up > 0:
		parts.append("%d upgraded" % up)
	if dur > 0:
		parts.append("%d with a changed duration" % dur)
	return ", ".join(PackedStringArray(parts))


static func run_summary(run: Dictionary, content: Dictionary) -> Dictionary:
	var victory: bool = run["outcome"] == "victory"
	var fight = Run.current_fight(run)
	var enemy = Fights.fight_opponent(fight, content) if not victory and fight != null else null
	var floors := Run.floor_count(content)
	var per_floor := []
	for f in range(1, floors + 1):
		var won := 0
		var fought := 0
		for r: Dictionary in run["history"]:
			if r["floor"] == f:
				fought += 1
				if r["winner"] == "a":
					won += 1
		per_floor.append({
			"floor": f,
			"boss": Run.boss_for_floor(run, f, content)["name"],
			"reached": f <= run["floor"],
			"cleared": f < run["floor"] or (f == run["floor"] and victory),
			"fightsWon": won,
			"fightsFought": fought,
		})
	var ended_by_rival = null
	if enemy != null and enemy["rival"] != null:
		ended_by_rival = "a rival playing %s, %s" % [enemy["rival"]["characterName"], enemy["rival"]["characterTitle"]]
	return {
		"victory": victory,
		"verdict": "Victory" if victory else "Defeat",
		"character": Content.get_character(run["characterId"], content)["name"],
		"reached": place_words(run, content),
		"fightsWon": Run.fights_won(run),
		"fightsFought": run["history"].size(),
		"endedBy": enemy["name"] if enemy != null else null,
		"endedByRival": ended_by_rival,
		"endedAt": fight_outcome(fight, run["map"]["rows"], content)["where"] if enemy != null and fight != null else null,
		"draw": not victory and fight != null and fight["winner"] == "draw",
		"health": health_line(run["health"], run["maxHealth"]),
		"gold": run["gold"],
		"floor": ("Floor %d of %d" % [run["floor"], floors]) if floors > 1 else null,
		"floors": per_floor,
		"lastBoss": Run.boss_for_floor(run, floors, content)["name"] if victory else null,
		"deck": run["deck"].duplicate(),
		"deckLine": deck_makeup(run["deck"]),
		"seed": run["seed"],
	}


static func floor_cleared_view(run: Dictionary, content: Dictionary):
	var next = Run.next_floor_info(run, content)
	if next == null:
		return null
	var floors := Run.floor_count(content)
	var boss_fight = null
	var history: Array = run["history"]
	for i in range(history.size() - 1, -1, -1):
		if history[i]["floor"] == run["floor"] and history[i]["nodeType"] == "boss":
			boss_fight = history[i]
			break
	var before: int = boss_fight["healthAfter"] if boss_fight != null else run["health"]
	var extras := extras_summary(run, content)
	var carries := ["Your deck: %s, in the order you set" % deck_makeup(run["deck"]), "%d gold" % run["gold"], "Maximum health %d" % run["maxHealth"]]
	if extras["bonus"] != null:
		carries.append("Every fight starts with " + extras["bonus"])
	if extras["reload"] != null:
		carries.append("Your reload: " + extras["reload"])
	var won := 0
	for r: Dictionary in history:
		if r["floor"] == run["floor"] and r["winner"] == "a":
			won += 1
	return {
		"floor": run["floor"],
		"floors": floors,
		"boss": Run.boss_for_floor(run, run["floor"], content)["name"],
		"healthBefore": before,
		"health": run["health"],
		"maxHealth": run["maxHealth"],
		"healthText": ("%s (already full)" % health_line(run["health"], run["maxHealth"])) if before >= run["health"] else ("%s → %s" % [health_line(before, run["maxHealth"]), health_line(run["health"], run["maxHealth"])]),
		"fightsWon": won,
		"nextFloor": next["floor"],
		"nextBoss": next["boss"]["name"],
		"nextIsLast": next["floor"] >= floors,
		"carries": carries,
	}


static func draft_progress(run: Dictionary):
	if Run.current_draft_offer(run) == null:
		return null
	return "Pick %d of %d" % [run["deck"].size() + 1, run["draftOffers"].size()]


static func elite_stood_in_for_rival(run: Dictionary, record: Dictionary) -> bool:
	if record["nodeType"] == "rival" or record["eventId"] != null or record["floor"] != run["floor"]:
		return false
	for n: Dictionary in run["map"]["nodes"]:
		if n["id"] == record["nodeId"] and n["type"] == "rival":
			return true
	return false


static func climb_words(floors: int) -> String:
	if floors <= 1:
		return "climb a floor of fights to its boss."
	var word: String = NUMBER_WORDS[floors - 1] if floors - 1 < NUMBER_WORDS.size() else str(floors)
	return "climb %s floors of fights, each with a boss at the top; beat the last boss to win." % word
