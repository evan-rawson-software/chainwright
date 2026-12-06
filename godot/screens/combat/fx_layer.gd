## The fight's effects (src/ui/combatFxStage.ts, simplified): draws the cues of combat_fx.gd's plan
## over the screen at the effects clock. Nothing here changes what happens or when: every cue is an
## event the simulation already resolved. "reduced" plans have no travel and no shakes, and "off"
## has no layer at all (the screen shows the plain state and floating labels instead).
extends Control

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const CombatFx = preload("res://view/combat_fx.gd")

var plan: Dictionary
var mode := "full"
var ft := 0.0
var lanes: Dictionary  # side -> lane
var statuses: Dictionary  # side -> status bar
var banner := {}  # banner_text
var event_count := 0
## Holding (a coach step, or paused): the layer draws the instant it is at, which a held clock keeps.
var paused := false

const TONES := {
	"attack": Color("#f2994a"), "guard": Color("#5b9bff"), "skill": Color("#6fdcc0"), "block": Color("#9cc0ff"),
	"health": Color("#e5484d"), "heal": Color("#7dffb0"), "poison": Color("#9be36b"), "energy": Color("#ffd34d"),
	"might": Color("#f2994a"), "thorns": Color("#d6a96b"), "primed": Color("#ffd34d"), "chain": Color("#b89cff"),
	"overtime": Color("#ff8a8a"), "neutral": Color("#c9cfdb"),
}


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	set_anchors_preset(Control.PRESET_FULL_RECT)


func render(at: float, count: int) -> void:
	ft = at
	event_count = count
	_apply_shakes()
	queue_redraw()


func _tone(c: Dictionary) -> Color:
	return TONES.get(c.get("tone", "neutral"), P.SOFT)


func _local(r: Rect2) -> Rect2:
	return Rect2(r.position - global_position, r.size)


func _box(c: Control) -> Rect2:
	return Rect2(c.global_position - global_position, c.size)


## The screen shake now (full effects only): an offset for the whole screen.
var screen_offset := Vector2.ZERO


func _apply_shakes() -> void:
	var off := Vector2.ZERO
	if mode == "full":
		for c: Dictionary in CombatFx.live_cues(plan, ft):
			if c["kind"] != "shake" or c["label"] != "screen":
				continue
			var p := CombatFx.progress(c, ft)
			var mag: float = (c["mag"] if c["mag"] != null else 0.5) * (1.0 - p)
			off += Vector2(sin(p * 40.0 + float(c["seed"] % 7)), cos(p * 33.0)) * 6.0 * mag
	screen_offset = off


func _draw() -> void:
	if plan.is_empty():
		return
	var font := T.sans_bold()
	# Persistent marks: linked cards and a primed card.
	for side in ["a", "b"]:
		var lane: Node = lanes[side]
		for l: Dictionary in CombatFx.linked_slots_at(plan, side, event_count):
			var r := _local(lane.tile_rect(l["slot"]))
			if r.size.x > 0:
				draw_rect(Rect2(r.position + Vector2(2, r.size.y - 5), Vector2(r.size.x - 4, 3)), Color(TONES["chain"], 0.9))
		var charged = CombatFx.charged_slot_at(plan, side, event_count)
		if charged != null:
			var r := _local(lane.tile_rect(charged))
			draw_rect(r.grow(2), Color(TONES["primed"], 0.8), false, 2.0)
	for c: Dictionary in CombatFx.live_cues(plan, ft):
		_cue(c, font)


func _cue(c: Dictionary, font: Font) -> void:
	var p := CombatFx.progress(c, ft)
	var col := _tone(c)
	var fade := 1.0 - p
	var side: String = c["side"]
	var lane: Node = lanes[side]
	var st: Node = statuses[side]
	match c["kind"]:
		"fire", "cost", "badge", "fizzle", "link", "chainBreak":
			var slot = c["slot"]
			if slot == null:
				return
			var r := _local(lane.tile_rect(slot))
			if r.size.x <= 0:
				return
			match c["kind"]:
				"fire":
					draw_rect(r.grow(3.0 * fade), Color(col, 0.7 * fade), false, 3.0)
					if c["flash"] and mode == "full":
						draw_rect(Rect2(Vector2.ZERO, size), Color(1, 1, 1, 0.06 * fade))
				"fizzle":
					draw_line(r.position + Vector2(6, 6), r.end - Vector2(6, 6), Color(P.BAD, fade), 3.0)
					draw_line(Vector2(r.end.x - 6, r.position.y + 6), Vector2(r.position.x + 6, r.end.y - 6), Color(P.BAD, fade), 3.0)
				"cost":
					_text(font, "−%d" % c["amount"], _box(st.energy_box).position + Vector2(40, -8 - 14 * p), col, fade)
				"badge":
					_text(font, str(c["label"]), r.position + Vector2(4, -6 - 10 * p), col, fade)
				"link":
					draw_rect(r.grow(2), Color(TONES["chain"], 0.8 * fade), false, 2.0)
				"chainBreak":
					draw_rect(r.grow(2), Color(P.BAD, 0.8 * fade), false, 2.0)
		"strike", "thornsJab", "poisonSplash":
			var to := _box(st.health_box)
			var target := to.get_center()
			var impact: float = c["impact"] if c["impact"] != null else c["start"]
			if ft < impact and c["from"] != null:
				var from_lane: Node = lanes[c["from"]]
				var src := to.get_center()
				if c.get("slot") != null:
					src = _local(from_lane.tile_rect(c["slot"])).get_center()
				else:
					src = _box(statuses[c["from"]].health_box).get_center()
				var k := clampf((ft - c["start"]) / maxf(1.0, impact - c["start"]), 0.0, 1.0)
				draw_circle(src.lerp(target, k), 6.0, col)
				draw_line(src.lerp(target, maxf(0, k - 0.15)), src.lerp(target, k), Color(col, 0.6), 3.0)
			else:
				var after := clampf((ft - impact) / maxf(1.0, c["start"] + c["dur"] - impact), 0.0, 1.0)
				draw_arc(target, 10 + 24 * after, 0, TAU, 24, Color(col, 1.0 - after), 3.0)
				if c["amount"] != null and c["amount"] > 0:
					_text(font, "−%d" % c["amount"], target + Vector2(30, -10 - 18 * after), P.BAD_TEXT, 1.0 - after, 18)
		"shieldUp", "shieldBreak", "blockDecay":
			# The ring is around the Block number only, so it never crosses its "Block" label.
			var b := _box(st.block)
			var r := maxf(b.size.x, b.size.y) * 0.5 + 3.0 + 7.0 * p
			draw_arc(b.get_center(), r, 0, TAU, 24, Color(TONES["block"], fade), 2.5)
			if c["kind"] == "shieldUp" and c["amount"] != null:
				_text(font, "+%d" % c["amount"], b.position + Vector2(b.size.x + 14, -4 - 12 * p), TONES["block"], fade)
		"heal", "selfHarm", "poisonTick", "overtimeTick":
			var h := _box(st.health_box)
			var sign := "+" if c["kind"] == "heal" else "−"
			if c["amount"] != null:
				_text(font, "%s%d" % [sign, c["amount"]], h.position + Vector2(h.size.x + 6, 8 - 16 * p), col, fade, 17)
		"energyGain", "energyDrain":
			var e := _box(st.energy_box)
			if c["amount"] != null:
				var amount := float(c["amount"]) / 1000.0
				_text(font, ("+" if c["kind"] == "energyGain" else "−") + str(snappedf(amount, 0.1)), e.position + Vector2(e.size.x + 4, -2 - 12 * p), col, fade)
		"might", "thorns", "primed":
			var e := _box(st.energy_box)
			_text(font, str(c["kind"]).capitalize(), e.position + Vector2(e.size.x + 40, -2 - 12 * p), col, fade)
		"reloadSweep":
			var r := _local(lane.reload_rect())
			draw_rect(Rect2(r.position, Vector2(r.size.x * p, r.size.y)), Color(P.ENERGY, 0.12))
		"rowReset":
			var r := _local(lane.reload_rect())
			draw_rect(Rect2(Vector2(r.position.x - lane.lay["reload"]["left"], r.position.y), Vector2(lane.lay["width"], r.size.y)), Color(P.BONE, 0.05 * fade))
		"shake":
			if c["label"] != "screen":
				var r := _box(st)
				var mag: float = c["mag"] if c["mag"] != null else 0.5
				draw_rect(r, Color(P.BAD, 0.16 * mag * fade))
		"overtimeStart":
			draw_rect(Rect2(Vector2.ZERO, size), Color(TONES["overtime"], 0.08 * fade))
		"knockout":
			var r := _box(st)
			draw_rect(r, Color(0, 0, 0, 0.35 * minf(1.0, p * 3.0)))
			if c["flash"] and mode == "full":
				draw_rect(Rect2(Vector2.ZERO, size), Color(1, 1, 1, 0.12 * fade))
		"banner":
			var a := minf(1.0, p * 4.0) * minf(1.0, (1.0 - p) * 4.0 + 0.4)
			var word: String = banner.get("word", "")
			var sub: String = banner.get("sub", "")
			var big := T.serif()
			var ws := big.get_string_size(word, HORIZONTAL_ALIGNMENT_LEFT, -1, 56)
			var center := size / 2
			var band := Rect2(Vector2(0, center.y - 60), Vector2(size.x, 110))
			draw_rect(band, Color(P.INK, 0.72 * a))
			var tone := {"win": P.GOOD, "loss": P.BAD, "draw": P.SOFT}.get(banner.get("tone", "draw"), P.SOFT)
			draw_string(big, Vector2(center.x - ws.x / 2, center.y + 8), word, HORIZONTAL_ALIGNMENT_LEFT, -1, 56, Color(tone, a))
			var ss := font.get_string_size(sub, HORIZONTAL_ALIGNMENT_LEFT, -1, 16)
			draw_string(font, Vector2(center.x - ss.x / 2, center.y + 36), sub, HORIZONTAL_ALIGNMENT_LEFT, -1, 16, Color(P.BONE, a))


func _text(font: Font, s: String, at: Vector2, c: Color, alpha: float, fs: int = 15) -> void:
	draw_string_outline(font, at, s, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, 4, Color(P.INK, alpha))
	draw_string(font, at, s, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, Color(c, alpha))
