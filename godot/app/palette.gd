## The game's colours (DESIGN.md 10.1): one muted dark base (ink, slate, parchment, bone) with the
## card types (Attack orange, Guard blue, Skill green) and one accent per character as the only
## strong colours. The values follow the web version's stylesheet (src/ui/style.css).
extends RefCounted

const INK := Color("#12141a")
const SLATE := Color("#1b1f28")
const SLATE_2 := Color("#232836")
const LINE := Color("#343b4b")
const GRID := Color("#2b3140")
const BONE := Color("#e9ecf2")
const PARCHMENT := Color("#d9cfb8")
const TEXT_2 := Color("#d5dae4")
const SOFT := Color("#c9cfdb")
const MUTED := Color("#a9b2c3")
const ENERGY := Color("#ffd34d")
const HEALTH := Color("#e5484d")
const HEALTH_TRACK := Color("#2a2f3c")
const BLOCK := Color("#9cc0ff")
const BAD := Color("#ff8a8a")
const BAD_TEXT := Color("#ff9a9a")
const BAD_BG := Color("#2a1b1e")
const GOOD := Color("#6fdcc0")
const FOCUS := Color("#ffd34d")
const GOLD := Color("#e8c65a")

## Card types: [background, edge, label].
const TYPES := {
	"attack": [Color("#33261b"), Color("#f2994a"), Color("#f6b273")],
	"guard": [Color("#1b2740"), Color("#5b9bff"), Color("#9cc0ff")],
	"skill": [Color("#17332e"), Color("#6fdcc0"), Color("#9febd3")],
}

## Map nodes: [background, edge, text].
const NODES := {
	"combat": [Color("#232836"), Color("#7c879b"), Color("#e9ecf2")],
	"elite": [Color("#33261b"), Color("#f2994a"), Color("#f6b273")],
	"rival": [Color("#331b2c"), Color("#f27ac4"), Color("#f8b5dd")],
	"rest": [Color("#17332e"), Color("#6fdcc0"), Color("#9febd3")],
	"event": [Color("#2a2140"), Color("#b89cff"), Color("#d9ccff")],
	"shop": [Color("#2e2a14"), Color("#e8c65a"), Color("#f3dd8f")],
	"boss": [Color("#2a1b1e"), Color("#ff8a8a"), Color("#ffd0d0")],
}

## One accent per character. A character added to the content later gets one from its id.
const CHARACTERS := {
	"kessa": Color("#e0805a"),
	"brakka": Color("#c9a44c"),
	"nettle": Color("#7fc77a"),
	"odalys": Color("#8fa8ff"),
	"orrin": Color("#d08ad6"),
	"vex": Color("#5fc6d0"),
}


static func type_colors(type: String) -> Array:
	return TYPES.get(type, [SLATE_2, LINE, SOFT])


static func node_colors(type: String) -> Array:
	return NODES.get(type, NODES["combat"])


static func character(id: String) -> Color:
	if CHARACTERS.has(id):
		return CHARACTERS[id]
	return Color.from_hsv(float(absi(hash(id)) % 360) / 360.0, 0.45, 0.85)
