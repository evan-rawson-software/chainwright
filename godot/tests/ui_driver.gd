## Drives the real app (res://app/app.tscn) the way a player does: through Godot's input pipeline
## (Input.parse_input_event), never by calling the screens' handlers. Three kinds of input:
##   "mouse"    a left click at the control's centre on screen (after scrolling it into view, as a
##              player would with the wheel); deck order by dragging tiles with the button held.
##   "keyboard" Tab / Shift+Tab to move focus, Enter to press, arrows and Enter to pick up, move and
##              drop a card, K to skip a fight, Escape to cancel.
##   "gamepad"  RB to move focus, A to press, the d-pad and A for cards, Back to skip, B to cancel.
## Used by tests/ui_play.gd (the play-through test) and tests/ui_shots.gd (screenshots).
extends RefCounted

const Store = preload("res://app/store.gd")

const MAX_FOCUS_STEPS := 600

var tree: SceneTree
var content: Dictionary
var app: Control
var dir := ""
var window := Vector2i(1280, 720)
## Inputs sent, by kind.
var sent := {"mouse": 0, "keyboard": 0, "gamepad": 0}
## A short description of the last failure.
var failure := ""


func _init(t: SceneTree, c: Dictionary, folder: String) -> void:
	tree = t
	content = c
	dir = folder


## Start the app on the save folder (as launching the game does). Returns the app.
func boot() -> Control:
	if app != null and is_instance_valid(app):
		app.get_parent().remove_child(app)
		app.free()
	# Headless, the window is tiny: give it the size the game is designed for.
	if tree.root.size != window:
		tree.root.size = window
	var a: Control = load("res://app/app.tscn").instantiate()
	a.content = content
	a.store = Store.new(content, dir)
	tree.root.add_child(a)
	app = a
	await frames(2)
	return a


func frames(n: int = 1) -> void:
	for i in n:
		await tree.process_frame


func screen() -> Control:
	return app.screen


func focus_owner() -> Control:
	return tree.root.gui_get_focus_owner()


# ----- raw input ------------------------------------------------------------------------------

func key(code: Key, shift := false, alt := false) -> void:
	for down in [true, false]:
		var e := InputEventKey.new()
		e.keycode = code
		e.physical_keycode = code
		e.pressed = down
		e.shift_pressed = shift
		e.alt_pressed = alt
		Input.parse_input_event(e)
		Input.flush_buffered_events()
	sent["keyboard"] += 1
	await frames(1)


func pad(button: JoyButton) -> void:
	for down in [true, false]:
		var e := InputEventJoypadButton.new()
		e.device = 0
		e.button_index = button
		e.pressed = down
		e.pressure = 1.0 if down else 0.0
		Input.parse_input_event(e)
		Input.flush_buffered_events()
	sent["gamepad"] += 1
	await frames(1)


func _screen_point(c: Control, local: Vector2) -> Vector2:
	return c.get_screen_transform() * local


func mouse_move(at: Vector2, held := false) -> void:
	var e := InputEventMouseMotion.new()
	e.position = at
	e.global_position = at
	e.button_mask = MOUSE_BUTTON_MASK_LEFT if held else 0
	Input.parse_input_event(e)
	Input.flush_buffered_events()
	await frames(1)


func mouse_button(at: Vector2, down: bool) -> void:
	var e := InputEventMouseButton.new()
	e.position = at
	e.global_position = at
	e.button_index = MOUSE_BUTTON_LEFT
	e.pressed = down
	e.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
	Input.parse_input_event(e)
	Input.flush_buffered_events()
	await frames(1)


## Scroll every scroll box around `c` so it is in view (what a player does with the wheel first).
func bring_into_view(c: Control) -> void:
	var p := c.get_parent()
	while p != null:
		if p is ScrollContainer:
			(p as ScrollContainer).ensure_control_visible(c)
		p = p.get_parent()
	await frames(1)


func click(c: Control) -> void:
	await bring_into_view(c)
	var at := _screen_point(c, c.size / 2)
	await mouse_move(at)
	await mouse_button(at, true)
	await mouse_button(at, false)
	sent["mouse"] += 1


# ----- focus and pressing ---------------------------------------------------------------------

## Move focus to `c` with Tab (keyboard) or RB (gamepad). False if it never got there.
func focus_to(c: Control, kind: String) -> bool:
	if focus_owner() == c:
		return true
	var seen := 0
	while seen < MAX_FOCUS_STEPS:
		if kind == "gamepad":
			await pad(JOY_BUTTON_RIGHT_SHOULDER)
		else:
			await key(KEY_TAB)
		seen += 1
		if focus_owner() == c:
			return true
	failure = "focus never reached %s (%s); it is on %s" % [_describe(c), kind, _describe(focus_owner())]
	return false


func accept(kind: String) -> void:
	if kind == "gamepad":
		await pad(JOY_BUTTON_A)
	else:
		await key(KEY_ENTER)


func cancel(kind: String) -> void:
	if kind == "gamepad":
		await pad(JOY_BUTTON_B)
	else:
		await key(KEY_ESCAPE)


## Press a button (or any focusable control) with this kind of input.
func press(c: Control, kind: String) -> bool:
	if c == null:
		failure = "nothing to press"
		return false
	# A player looks before pressing: the pick guards' short wait has passed.
	app.clock_offset_ms += 1000
	if kind == "mouse":
		await click(c)
		return true
	if not await focus_to(c, kind):
		return false
	await accept(kind)
	return true


static func _describe(c) -> String:
	if c == null or not is_instance_valid(c):
		return "nothing"
	var t := ""
	if c is Button:
		t = " \"%s\"" % (c as Button).text
	return "%s%s%s" % [c.name, t, (" act=" + JSON.stringify(c.get_meta("act"))) if c.has_meta("act") else ""]


# ----- finding things on screen ---------------------------------------------------------------

## Every visible control under `n` whose meta `key` equals `value`.
static func find_meta(n: Node, k: String, value, out: Array = []) -> Array:
	for c in n.get_children():
		if c is Control and c.is_visible_in_tree() and c.has_meta(k) and c.get_meta(k) == value:
			out.append(c)
		find_meta(c, k, value, out)
	return out


static func find_named(n: Node, name: String) -> Control:
	for c in n.get_children():
		if c is Control and c.name == name and (c as Control).is_visible_in_tree():
			return c
		var x := find_named(c, name)
		if x != null:
			return x
	return null


func button_for(action: Dictionary) -> Control:
	var found := find_meta(screen(), "act", action)
	return found[0] if found.size() > 0 else null
