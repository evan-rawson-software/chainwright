## One side's status in the fight (src/ui/screens/combat.ts makeStatus): name and line under it,
## health (with the lost trail and heal glow from the effects), Block, energy and the statuses.
extends PanelContainer

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")
const Art = preload("res://app/art.gd")
const Format = preload("res://view/format.gd")

const CHIPS := ["might", "thorns", "poison", "primed", "chain"]

var side := "a"
var sub_fn: Callable
var words: Dictionary
var bar: Control
var hnum: Label
var block: Label
var energy: Label
var sub: Label
var chips := {}
var none: Label
var _chip_key := ""
## Where the effects layer finds things (global rectangles).
var health_box: Control
var block_box: Control
var energy_box: Control
var shake := Vector2.ZERO


func setup(s: String, name: String, sub_line: Callable, start, w: Dictionary, portrait: Control) -> void:
	side = s
	sub_fn = sub_line
	words = w
	var nm := UI.label(name, "Title", false)
	nm.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	nm.clip_text = true
	nm.custom_minimum_size.x = 120
	sub = UI.label("", "Small", false)
	var who := UI.vbox([nm, sub], 0)
	if start != null:
		who.add_child(UI.label(start, "Small", false))
	who.custom_minimum_size.x = 260
	who.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	bar = UI.HealthBar.make(1, 1, 14)
	bar.custom_minimum_size.x = 200
	hnum = UI.label("", "Strong", false)
	hnum.custom_minimum_size.x = 64
	health_box = UI.hbox([UI.label(words["health"], "Small", false), bar, hnum], T.S2)
	block = UI.label("", "Strong", false)
	block.add_theme_color_override("font_color", P.BLOCK)
	# Room around the number for the effects' Block ring (fx_layer.gd), clear of the label.
	block.custom_minimum_size.x = 28
	block.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	block_box = UI.hbox([UI.label(words["block"], "Small", false), block], T.S3)
	energy = UI.label("", "Strong", false)
	energy.add_theme_color_override("font_color", P.ENERGY)
	energy_box = UI.hbox([UI.label(words["energy"], "Small", false), energy], T.S1)
	var chip_row := UI.hbox([UI.label(words["statuses"], "Small", false)], T.S1)
	for k: String in CHIPS:
		var l := UI.label("", "Small", false)
		l.add_theme_color_override("font_color", P.BONE)
		var p := UI.panel(l)
		p.add_theme_stylebox_override("panel", T.box(P.SLATE_2, P.LINE, 1, 10, 6))
		p.hide()
		chips[k] = p
		chip_row.add_child(p)
	none = UI.label(words["none"], "Small", false)
	chip_row.add_child(none)
	var row := UI.hbox([portrait, who, health_box, block_box, energy_box, chip_row], T.S4)
	for c in row.get_children():
		(c as Control).size_flags_vertical = Control.SIZE_SHRINK_CENTER
	add_child(row)
	theme_type_variation = "Panel2"


func update(v: Dictionary, trail: float = -1.0, glow = null) -> void:
	sub.text = sub_fn.call(v)
	var hp := maxi(0, v["health"])
	bar.set_values(hp, v["maxHealth"], trail, glow)
	hnum.text = "%d / %d" % [hp, v["maxHealth"]]
	block.text = str(v["block"])
	energy.text = Format.format_energy(v["energy"])
	var text := {
		"might": (words["might"] % v["might"]) if v["might"] else "",
		"thorns": (words["thorns"] % v["thorns"]) if v["thorns"] else "",
		"poison": (words["poison"] % v["poison"]) if v["poison"] else "",
		"primed": words["primed"] if v["primed"] else "",
		"chain": (words["chain"] % v["chain"]) if v["chain"] else "",
	}
	var key := "|".join(PackedStringArray([text["might"], text["thorns"], text["poison"], text["primed"], text["chain"]]))
	if key == _chip_key:
		return
	_chip_key = key
	var any := false
	for k: String in CHIPS:
		var p: PanelContainer = chips[k]
		p.visible = text[k] != ""
		(p.get_child(0) as Label).text = text[k]
		any = any or text[k] != ""
	none.visible = not any
