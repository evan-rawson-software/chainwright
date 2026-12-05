## A first-time tip at the top of a run screen (src/ui/tips.ts; DESIGN.md 9.2). It never takes focus,
## never blocks the screen and never changes what the screen does: a note under the top bar with
## "Got it" and "Turn off tips". The app decides whether a screen gets one (app.tip).
extends PanelContainer

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")

const TEXT := {"tip": "Tip", "gotIt": "Got it", "turnOff": "Turn off tips"}

var id := ""
## Called with "gotIt" or "turnOff", then whether focus was on the note.
var on_done: Callable


func setup(tip_id: String, text: String, done: Callable) -> void:
	id = tip_id
	on_done = done
	name = "Tip_" + tip_id
	add_to_group("tip")
	add_theme_stylebox_override("panel", T.box(P.SLATE_2, P.ENERGY.darkened(0.35), 1, 8, T.S3))
	var k := UI.label(TEXT["tip"].to_upper(), "Eyebrow", false)
	k.add_theme_color_override("font_color", P.ENERGY)
	k.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	var words := UI.label(text, "")
	words.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var got := UI.button(TEXT["gotIt"], _done.bind("gotIt"))
	got.name = "GotIt"
	var off := UI.button(TEXT["turnOff"], _done.bind("turnOff"), "GhostButton")
	off.name = "TurnOff"
	var actions := UI.hbox([got, off], T.S2)
	actions.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	add_child(UI.hbox([k, words, actions], T.S3))


func _done(how: String) -> void:
	var owner_now := get_viewport().gui_get_focus_owner() if is_inside_tree() else null
	var had_focus := owner_now != null and is_ancestor_of(owner_now)
	var parent := get_parent()
	if parent != null:
		parent.remove_child(self)
	on_done.call(how, had_focus)
	queue_free()
