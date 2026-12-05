## Placeholders in tutorial text, and written numbers (port of src/tutorial/text.ts).
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Uni = preload("res://rules/core/uni.gd")

const CARD_KEYS := ["cost", "duration"]
const PLACEHOLDER_RE := "\\{([^{}]*)\\}"
const CARD_NAME_RE := "^([a-z]+):([a-z0-9-]+)\\z"

const NUMBER_WORDS := [
	"two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
	"thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty",
	"thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand",
	"dozen", "score", "twice", "thrice", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
	"half", "halves", "single", "pair", "couple", "double", "triple",
]
const GAME_TERMS := "energy|block|poison|might|thorns|chain|health|damage|hits?|points?"
const AMOUNT_VERBS := "by|gains?|gaining|lose|loses|losing|deals?|takes?|heals?|costs?|adds?|drops?|spends?"
## JavaScript's \s (PCRE's \s leaves out several Unicode spaces).
const JS_SPACE := "[\\t\\n\\x{0B}\\f\\r \\x{A0}\\x{1680}\\x{2000}-\\x{200A}\\x{2028}\\x{2029}\\x{202F}\\x{205F}\\x{3000}\\x{FEFF}]"
const ROMAN_RE := "\\b[IVXLCDM]{2,}\\b"


## n / div written with as few decimals as it needs ("3", "2.5", "0.25"). Integer arithmetic only.
static func decimal(n: int, div: int) -> String:
	var sign := "-" if n < 0 else ""
	var a := absi(n)
	var whole := JS.fdiv(a, div)
	var rest := a % div
	if rest == 0:
		return sign + str(whole)
	var digits := ""
	var i := 0
	while i < 3 and rest != 0:
		rest *= 10
		digits += str(JS.fdiv(rest, div))
		rest %= div
		i += 1
	return "%s%d.%s" % [sign, whole, digits]


static func seconds_words(ms: int) -> String:
	var s := decimal(ms, 1000)
	return "%s second%s" % [s, "" if s == "1" else "s"]


static func _plural(n: int, one: String, many: String) -> String:
	return "%d %s" % [n, one if n == 1 else many]


## a / b as JavaScript computes it: an integer when it divides, else a float.
static func _ratio(a: int, b: int):
	if a % b == 0:
		@warning_ignore("integer_division")
		return a / b
	return float(a) / float(b)


static func rules_placeholders(content: Dictionary) -> Dictionary:
	var r: Dictionary = content["rules"]
	var unit: int = r["energyUnitsPerEnergy"]
	var healths := []
	for c in content["characters"]:
		if not healths.has(c["startingHealth"]):
			healths.append(c["startingHealth"])
	var table := {
		"reload": {"text": seconds_words(r["reloadMs"]), "value": _ratio(r["reloadMs"], 1000), "about": "the reload, with its unit (rules.reloadMs)"},
		"startingEnergy": {"text": decimal(r["startingEnergy"], unit), "value": _ratio(r["startingEnergy"], unit), "about": "energy at the start of a fight (rules.startingEnergy)"},
		"energyPerSecond": {
			"text": decimal(r["energyRegenPerMs"] * 1000, unit),
			"value": _ratio(r["energyRegenPerMs"] * 1000, unit),
			"about": "energy gained each second (rules.energyRegenPerMs)",
		},
		"pulseInterval": {
			"text": "second" if r["pulseMs"] == 1000 else seconds_words(r["pulseMs"]),
			"value": _ratio(r["pulseMs"], 1000),
			"about": "how often a pulse happens: \"second\", else \"N seconds\" (rules.pulseMs)",
		},
		"blockDecay": {"text": str(r["blockDecay"]), "value": r["blockDecay"], "about": "Block lost at each pulse (rules.blockDecay)"},
		"poisonDecay": {"text": str(r["poisonDecay"]), "value": r["poisonDecay"], "about": "Poison lost at each pulse (rules.poisonDecay)"},
		"overtimeStart": {"text": seconds_words(r["overtimeStartMs"]), "value": _ratio(r["overtimeStartMs"], 1000), "about": "when Overtime starts, with its unit (rules.overtimeStartMs)"},
		"safetyStop": {"text": seconds_words(r["safetyStopMs"]), "value": _ratio(r["safetyStopMs"], 1000), "about": "the safety stop, with its unit (rules.safetyStopMs)"},
		"openingPicks": {"text": _plural(r["draft"]["openingPicks"], "card", "cards"), "value": r["draft"]["openingPicks"], "about": "the opening draft, as \"6 cards\" (rules.draft.openingPicks)"},
		"offerSize": {"text": str(r["draft"]["offerSize"]), "value": r["draft"]["offerSize"], "about": "cards in an offer (rules.draft.offerSize)"},
		"floors": {"text": _plural(r["run"]["floors"], "floor", "floors"), "value": r["run"]["floors"], "about": "floors in a run, as \"3 floors\" (rules.run.floors)"},
		"restHealPercent": {"text": str(r["run"]["restHealPercent"]), "value": r["run"]["restHealPercent"], "about": "the rest site heal, percent of maximum health (rules.run.restHealPercent)"},
	}
	if healths.size() == 1:
		table["startingHealth"] = {"text": str(healths[0]), "value": healths[0], "about": "a character's starting health (characters.json)"}
	return table


static func placeholder_names(text: String) -> Array:
	var out := []
	for m in JS.re(PLACEHOLDER_RE).search_all(text):
		out.append(m.get_string(1))
	return out


## The filled text of one placeholder name, or null when the name is unknown.
static func placeholder_text(name: String, content: Dictionary, table = null):
	if table == null:
		table = rules_placeholders(content)
	if table.has(name):
		return table[name]["text"]
	var m := JS.re(CARD_NAME_RE).search(name)
	if m == null or not CARD_KEYS.has(m.get_string(1)):
		return null
	var card = content["card_by_id"].get(m.get_string(2))
	if card == null:
		return null
	if m.get_string(1) == "cost":
		return JS.js_str(card["cost"])
	return seconds_words(card["durationMs"])


static func placeholder_problems(text: String, content: Dictionary) -> Array:
	var out := []
	var table := rules_placeholders(content)
	for name in placeholder_names(text):
		if placeholder_text(name, content, table) == null:
			out.append("unknown placeholder {%s}" % name)
	var stripped := JS.re(PLACEHOLDER_RE).sub(text, "", true)
	if stripped.contains("{") or stripped.contains("}"):
		out.append("a brace that is not part of a placeholder")
	return out


## The text with every placeholder filled. Sets a TutorialTextError on an unknown placeholder.
static func fill_text(text: String, content: Dictionary):
	var table := rules_placeholders(content)
	var parts := PackedStringArray()
	var last := 0
	for m in JS.re(PLACEHOLDER_RE).search_all(text):
		var filled = placeholder_text(m.get_string(1), content, table)
		if filled == null:
			return Err.raise("TutorialTextError", "unknown placeholder {%s} in \"%s\"" % [m.get_string(1), text])
		parts.append(text.substr(last, m.get_start() - last))
		parts.append(filled)
		last = m.get_end()
	parts.append(text.substr(last))
	return "".join(parts)


## A word matched case-insensitively for ASCII letters only (JavaScript's /i without /u).
static func _ci(word: String) -> String:
	var out := ""
	for i in word.length():
		var c := word.substr(i, 1)
		if c.to_lower() != c.to_upper() and word.unicode_at(i) < 0x80:
			out += "[" + c.to_lower() + c.to_upper() + "]"
		else:
			out += c
	return out


static func _ci_alternatives(list: String) -> String:
	# Alternatives may end in "?" ("gains?"): only letters are expanded.
	return _ci(list)


static func _number_word_re() -> String:
	var words := PackedStringArray()
	for w in NUMBER_WORDS:
		words.append(_ci(w))
	return "\\b(?:" + "|".join(words) + ")(?:" + _ci("s") + "|" + _ci("fold") + ")?\\b"


static func _one_quantity_re() -> String:
	var s := JS_SPACE
	return "\\b(?:%s)%s+(%s)\\b|\\b(%s)%s+(?:%s%s+)?(?:%s)\\b" % [_ci_alternatives(AMOUNT_VERBS), s, _ci("one"), _ci("one"), s, _ci("more"), s, _ci_alternatives(GAME_TERMS)]


## Digit runs: \p{N}+(?:[.,]\p{N}+)* (code point indexes of [start, end)).
static func _digit_runs(plain: String) -> Array:
	var out := []
	var n := plain.length()
	var i := 0
	while i < n:
		if not Uni.in_class("number", plain.unicode_at(i)):
			i += 1
			continue
		var start := i
		while i < n and Uni.in_class("number", plain.unicode_at(i)):
			i += 1
		while i + 1 < n and (plain.unicode_at(i) == 0x2E or plain.unicode_at(i) == 0x2C) and Uni.in_class("number", plain.unicode_at(i + 1)):
			i += 1
			while i < n and Uni.in_class("number", plain.unicode_at(i)):
				i += 1
		out.append([start, i])
	return out


## Every number written out in a text outside its placeholders: [{text, index}] (index in UTF-16 units).
static func written_numbers(text: String) -> Array:
	var parts := PackedStringArray()
	var last := 0
	for m in JS.re(PLACEHOLDER_RE).search_all(text):
		parts.append(text.substr(last, m.get_start() - last))
		parts.append(" ".repeat(JS.utf16_len(m.get_string())))
		last = m.get_end()
	parts.append(text.substr(last))
	var plain := "".join(parts)
	var out := []
	for run in _digit_runs(plain):
		out.append({"text": plain.substr(run[0], run[1] - run[0]), "index": Uni.utf16_index(plain, run[0])})
	for pattern in [_number_word_re(), ROMAN_RE]:
		for m in JS.re(pattern).search_all(plain):
			out.append({"text": m.get_string(), "index": Uni.utf16_index(plain, m.get_start())})
	for m in JS.re(_one_quantity_re()).search_all(plain):
		var g := 1 if m.get_start(1) >= 0 else 2
		out.append({"text": m.get_string(g), "index": Uni.utf16_index(plain, m.get_start(g))})
	return JS.stable_sort(out, func(a, b): return a["index"] - b["index"])
