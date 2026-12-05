## Port of src/ui/format.ts: pure formatting helpers for the screens. No nodes.
extends RefCounted

const JS = preload("res://rules/core/js.gd")

const UNITS_PER_ENERGY := 1000


## "1.0" style: n tenths as one decimal (n >= 0).
static func tenths_str(tenths: int) -> String:
	@warning_ignore("integer_division")
	return "%d.%d" % [tenths / 10, tenths % 10]


## Energy units (1000 = 1 energy) as one decimal, rounded DOWN.
static func format_energy(units: int) -> String:
	@warning_ignore("integer_division")
	return tenths_str(JS.fdiv(maxi(0, units), UNITS_PER_ENERGY / 10))


## Whole energy amounts without a decimal ("3"), otherwise one decimal ("0.5").
static func energy_amount(units: int) -> String:
	if units % 1000 == 0:
		@warning_ignore("integer_division")
		return str(units / 1000)
	return format_energy(units)


## Milliseconds as seconds with one decimal, rounded down: 4150 -> "4.1s".
static func format_seconds(ms: int) -> String:
	return tenths_str(JS.fdiv(maxi(0, ms), 100)) + "s"


## Fight clock: 4150 -> "0:04.1", 75300 -> "1:15.3".
static func format_clock(ms: int) -> String:
	var tenths := JS.fdiv(maxi(0, ms), 100)
	@warning_ignore("integer_division")
	var minutes := tenths / 600
	var sec_tenths := tenths - minutes * 600
	@warning_ignore("integer_division")
	return "%d:%02d.%d" % [minutes, sec_tenths / 10, sec_tenths % 10]


static func format_cost(cost) -> String:
	return "All" if JS.same(cost, "all") else str(cost)


static func cost_words(cost) -> String:
	if JS.same(cost, "all"):
		return "costs all your energy"
	return "costs %s energy" % str(cost)


static func type_label(type: String) -> String:
	return "Attack" if type == "attack" else ("Guard" if type == "guard" else "Skill")


static func rarity_label(rarity: String) -> String:
	return rarity.substr(0, 1).to_upper() + rarity.substr(1)


## "Attack · Common · 1.0s".
static func card_meta_line(card: Dictionary) -> String:
	return "%s · %s · %s" % [type_label(card["type"]), rarity_label(card["rarity"]), format_seconds(card["durationMs"])]


## Minimum energy (units) a card needs to avoid fizzling.
static func cost_units(cost) -> int:
	return (1 if JS.same(cost, "all") else int(cost)) * UNITS_PER_ENERGY


static func condition_name(c: Dictionary) -> String:
	match c["kind"]:
		"link":
			return "Link"
		"opener":
			return "Opener"
		"closer":
			return "Closer"
		"hasBlock":
			return "Block bonus"
		"enemyPoisoned":
			return "Poison bonus"
		"energyAtLeast":
			return "%s+ energy bonus" % str(c["amount"])
		"bloodied":
			return "Bloodied"
	return ""


static func condition_off_label(c: Dictionary) -> String:
	match c["kind"]:
		"link":
			return "Link off"
		"opener":
			return "Opener off"
		"closer":
			return "Closer off"
		"hasBlock":
			return "No Block"
		"enemyPoisoned":
			return "No Poison"
		"energyAtLeast":
			return "Under %s energy" % str(c["amount"])
		"bloodied":
			return "Not Bloodied"
	return ""


static func condition_on_label(c: Dictionary) -> String:
	match c["kind"]:
		"link":
			return "Link on"
		"opener":
			return "Opener on"
		"closer":
			return "Closer on"
		"hasBlock":
			return "Has Block"
		"enemyPoisoned":
			return "Poisoned"
		"energyAtLeast":
			return "%s+ energy" % str(c["amount"])
		"bloodied":
			return "Bloodied"
	return ""


## A card's text as lines (base, then conditional), each a list of parts {text, keyword?}.
static func split_card_text(text: String) -> Array:
	var m := JS.re("\\s(?=(?:Link \\(|Opener:|Closer:|Bloodied:|If ))").search(text)
	var lines := [text] if m == null else [text.substr(0, m.get_start()), text.substr(m.get_start() + 1)]
	var out := []
	for line: String in lines:
		var k := JS.re("^(Link|Opener|Closer|Bloodied)\\b").search(line)
		if k == null:
			out.append([{"text": line}])
		else:
			var word := k.get_string(1)
			out.append([{"text": word, "keyword": word}, {"text": line.substr(word.length())}])
	return out
