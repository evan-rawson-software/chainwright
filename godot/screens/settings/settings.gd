## Settings (new in the Godot version; the web keeps these in the fight screen and the share panel):
## the fight Effects, fullscreen, and the display name used when sharing (the run links come in 10B).
## Each change is saved at once (settings.json).
extends "res://screens/screen.gd"

const Rivals = preload("res://rules/run/rivals.gd")
const CombatFx = preload("res://view/combat_fx.gd")

const TEXT := {
	"title": "Settings",
	"back": "Back",
	"effects": "Effects in fights",
	"effectsNote": "Full shows every hit travel and land, with shakes and flashes. Reduced keeps the cues but drops the travel and the shaking. Off shows the plain state with short floating labels. What happens in a fight is the same either way.",
	"fx": {"full": "Full", "reduced": "Reduced", "off": "Off"},
	"fullscreen": "Fullscreen",
	"fullscreenNote": "F11 or Alt+Enter switches at any time.",
	"on": "On",
	"off": "Off",
	"name": "Your name in the link",
	"nameNote": "Shown to others as: %s",
	"nameEmpty": "With no name, you are shown as \"%s\".",
	"nameRules": "Names are plain text of at most %d characters, without hidden or control characters.",
	"tips": "Tips",
	"tipsText": "The first time you reach each run screen, a short tip at its top says what the screen is for.",
	"tipsOn": "Show tips on run screens",
	"tipsAgain": "Show the tips again",
	"noteOn": "Tips are on.",
	"noteOff": "Tips are off.",
	"noteAgain": "Tips are on, and every tip will show again.",
}

var _tips: CheckButton
var _tips_note: Label

var _back: Button
var _fx := {}
var _full: Button
var _name: LineEdit
var _shown: Label


func build() -> void:
	_back = UI.button(TEXT["back"], func() -> void: app.leave_settings(), "", false)
	_back.name = "Back"
	var b := page(app.header(TEXT["title"], null, _back))
	var row := UI.hbox([], T.S2)
	for m in CombatFx.FX_MODES:
		var x := UI.button(TEXT["fx"][m], _set_fx.bind(m), "ToggleButton")
		x.toggle_mode = true
		x.custom_minimum_size.x = 120
		x.name = "Fx_" + m
		_fx[m] = x
		row.add_child(x)
	b.add_child(_section(TEXT["effects"], row, TEXT["effectsNote"]))
	_full = UI.button("", _toggle_full, "ToggleButton")
	_full.toggle_mode = true
	_full.custom_minimum_size.x = 120
	_full.name = "Fullscreen"
	b.add_child(_section(TEXT["fullscreen"], _full, TEXT["fullscreenNote"]))
	_name = LineEdit.new()
	_name.custom_minimum_size = Vector2(360, 40)
	_name.max_length = 80
	_name.text = str(app.settings.get("displayName", ""))
	_name.name = "DisplayName"
	_name.text_changed.connect(func(_t: String) -> void: _show_name())
	_name.text_submitted.connect(func(_t: String) -> void: _save_name())
	_name.focus_exited.connect(_save_name)
	_shown = UI.label("", "Muted")
	b.add_child(_section(TEXT["name"], _name, "", _shown))
	# Tips (DESIGN.md 9.2 and 11.3): on or off, and show them again (as on How to play).
	_tips = CheckButton.new()
	_tips.text = TEXT["tipsOn"]
	_tips.name = "TipsOn"
	_tips.toggled.connect(func(on: bool) -> void:
		app.learn.set_tips_off(not on)
		_tips_note.text = TEXT["noteOn"] if on else TEXT["noteOff"]
		_refresh())
	var again := UI.button(TEXT["tipsAgain"], func() -> void:
		app.learn.reset_tips()
		_refresh()
		_tips_note.text = TEXT["noteAgain"])
	again.name = "TipsAgain"
	again.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	_tips_note = UI.label("", "Muted")
	b.add_child(_section(TEXT["tips"], _tips, TEXT["tipsText"], UI.vbox([again, _tips_note], T.S2)))
	_refresh()
	_show_name()


func _section(title: String, control: Control, note: String, extra: Control = null) -> Control:
	var box := UI.vbox([UI.label(title, "Heading"), control], T.S2)
	if note != "":
		box.add_child(UI.label(note, "Muted"))
	if extra != null:
		box.add_child(extra)
	control.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	return UI.panel(box)


func _refresh() -> void:
	var mode: String = app.settings.get("effects", "full")
	for m in _fx:
		(_fx[m] as Button).set_pressed_no_signal(m == mode)
	var on: bool = app.settings.get("fullscreen", false)
	_full.set_pressed_no_signal(on)
	_full.text = TEXT["on"] if on else TEXT["off"]
	_tips.set_pressed_no_signal(not app.learn.tips()["off"])


func _set_fx(m: String) -> void:
	app.set_setting("effects", m)
	_refresh()


func _toggle_full() -> void:
	app.set_setting("fullscreen", not app.settings.get("fullscreen", false))
	_refresh()


func _show_name() -> void:
	var typed := _name.text
	var name := Rivals.sanitize_rival_name(typed)
	var trimmed := " ".join(typed.split(" ", false)).strip_edges()
	var note := ""
	if trimmed == "":
		note = TEXT["nameEmpty"] % Rivals.RIVAL_NAME_FALLBACK
	elif name != trimmed:
		note = TEXT["nameRules"] % Rivals.MAX_RIVAL_NAME_LENGTH
	_shown.text = (TEXT["nameNote"] % name) + (("\n" + note) if note != "" else "")


func _save_name() -> void:
	if str(app.settings.get("displayName", "")) != _name.text:
		app.set_setting("displayName", _name.text)


func first_focus() -> Control:
	return _fx.get(app.settings.get("effects", "full"))


func cancel() -> bool:
	_save_name()
	app.leave_settings()
	return true
