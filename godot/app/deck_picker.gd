## "Choose a card from your deck" (src/ui/deckPicker.ts): the deck as a list (cards that cannot be
## picked are disabled, with the reason in words), and for the chosen card a preview (before and
## after, for an upgrade or a duration change) with the action button. Used by the rest site, the
## shop's removal and upgrade, and an event's card choice. The rows come from picker_view.gd.
##
## opts: app, rows, action_label (Callable row -> String), on_pick (Callable row), confirm (Callable
## row -> Dictionary or null, optional), guard (PickGuard, optional), empty_text, act (Callable row ->
## the run action, for the test driver's meta "act" on the action button).
extends HBoxContainer

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")
const Format = preload("res://view/format.gd")

const TEXT := {
	"empty": "Choose a card from the list to see it here.",
	"now": "Now",
	"after": "After",
	"title": "Position %d: %s%s",
	"arrow": " → %s",
	"unavailable": "Unavailable: %s",
}

var opts: Dictionary
var rows: Array
var chosen := -1
var busy := false
var buttons := {}
var list: VBoxContainer
var preview: VBoxContainer


static func make(o: Dictionary) -> Control:
	var p = new()
	p._build(o)
	return p


func _build(o: Dictionary) -> void:
	opts = o
	rows = o["rows"]
	add_theme_constant_override("separation", T.S4)
	list = UI.vbox([], T.S1)
	list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	for row: Dictionary in rows:
		var b := RowButton.make(row)
		b.pressed.connect(_choose.bind(row["slot"]))
		b.set_meta("pick", row["slot"])
		buttons[row["slot"]] = b
		list.add_child(b)
	add_child(list)
	preview = UI.vbox([], T.S3)
	preview.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	preview.custom_minimum_size.x = 420
	add_child(preview)
	_render_preview()


func first_button() -> Control:
	for b: Button in buttons.values():
		if not b.disabled:
			return b
	return null


func _row(slot: int) -> Variant:
	for r: Dictionary in rows:
		if r["slot"] == slot:
			return r
	return null


func _render_preview() -> void:
	for x in preview.get_children():
		preview.remove_child(x)
		x.queue_free()
	var row = _row(chosen)
	if row == null:
		preview.add_child(UI.label(opts.get("empty_text", TEXT["empty"]), "Muted"))
		return
	preview.add_child(UI.label(TEXT["title"] % [row["slot"] + 1, row["card"]["name"], TEXT["arrow"] % row["after"]["name"] if row["after"] != null else ""], "Title"))
	if row["after"] != null:
		var now := UI.vbox([UI.label(TEXT["now"].to_upper(), "Eyebrow", false), UI.full_card(row["card"], {"size": "small"})], T.S1)
		var after := UI.vbox([UI.label(TEXT["after"].to_upper(), "Eyebrow", false), UI.full_card(row["after"], {"size": "small"})], T.S1)
		now.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		after.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var arrow := UI.label("→", "Huge", false)
		arrow.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		preview.add_child(UI.hbox([now, arrow, after], T.S3))
	else:
		var one := UI.full_card(row["card"], {"size": "small"})
		one.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
		one.custom_minimum_size.x = 260
		preview.add_child(one)
	var go := UI.button(opts["action_label"].call(row), _go.bind(row), "PrimaryButton", true)
	go.name = "Go"
	if opts.has("act"):
		go.set_meta("act", opts["act"].call(row))
	go.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	go.focus_neighbor_left = buttons[row["slot"]].get_path()
	preview.add_child(go)


func go_button() -> Button:
	return preview.get_node_or_null("Go")


func _choose(slot: int) -> void:
	var guard = opts.get("guard")
	if guard != null and not guard.ready():
		return
	chosen = slot
	for s in buttons:
		var b: Button = buttons[s]
		if not b.disabled:
			b.set_pressed_no_signal(s == slot)
	_render_preview()
	var go := go_button()
	if go != null:
		go.grab_focus()


func _go(row: Dictionary) -> void:
	if busy:
		return
	var guard = opts.get("guard")
	if guard != null and not guard.ready():
		return
	var ask = opts["confirm"].call(row) if opts.has("confirm") else null
	if ask != null:
		busy = true
		var ok: bool = await opts["app"].confirm(ask)
		busy = false
		if not ok:
			return
	busy = true
	opts["on_pick"].call(row)
	busy = false


func cancel() -> bool:
	if chosen >= 0:
		var b: Button = buttons[chosen]
		chosen = -1
		b.set_pressed_no_signal(false)
		_render_preview()
		b.grab_focus()
		return true
	return false


## One card of the list: position, name and marks, type and duration, text, the reason it cannot be
## chosen, and the cost. A Button whose size follows its content.
class RowButton extends Button:
	const P = preload("res://app/palette.gd")
	const T = preload("res://app/theme.gd")
	const UI = preload("res://app/ui.gd")
	const Format = preload("res://view/format.gd")
	var inner: Control

	static func make(row: Dictionary) -> Button:
		var b := RowButton.new()
		var card: Dictionary = row["card"]
		b.toggle_mode = true
		b.disabled = not row["eligible"]
		b.focus_mode = Control.FOCUS_ALL
		b.theme_type_variation = "ToggleButton"
		var pos := UI.label(str(row["slot"] + 1), "Muted", false)
		pos.custom_minimum_size.x = 24
		var name_row := UI.hbox([UI.label(card["name"], "Strong", false)], T.S1)
		var mk := UI.marks(card)
		if mk != null:
			name_row.add_child(mk)
		var meta := UI.label("%s · %s" % [Format.type_label(card["type"]), Format.format_seconds(card["durationMs"])], "Small", false)
		meta.add_theme_color_override("font_color", P.type_colors(card["type"])[2])
		var main := UI.vbox([name_row, meta, UI.label(card["text"], "Small")], 2)
		if row["reason"] != null:
			main.add_child(UI.label(row["reason"], "Bad"))
		main.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var box := UI.hbox([pos, main, UI.cost_badge(card["cost"], 15)], T.S3)
		var m := MarginContainer.new()
		for s in ["left", "right", "top", "bottom"]:
			m.add_theme_constant_override("margin_" + s, T.S2)
		m.add_child(box)
		m.set_anchors_preset(Control.PRESET_FULL_RECT)
		b.inner = m
		b.add_child(m)
		m.minimum_size_changed.connect(b.update_minimum_size)
		_ignore_mouse(m)
		if b.disabled:
			m.modulate = Color(1, 1, 1, 0.55)
		return b

	static func _ignore_mouse(n: Node) -> void:
		if n is Control:
			(n as Control).mouse_filter = Control.MOUSE_FILTER_IGNORE
		for c in n.get_children():
			_ignore_mouse(c)

	func _get_minimum_size() -> Vector2:
		return inner.get_combined_minimum_size() if inner != null else Vector2.ZERO
