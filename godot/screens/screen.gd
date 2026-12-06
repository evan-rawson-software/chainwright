## What every screen is: a full-size Control the app shows, built in code from the run it reads
## through `app`. A screen never changes the run itself; it asks the app (app.act), which applies
## the action through the rules and saves.
extends MarginContainer

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")
const Motion = preload("res://app/motion.gd")

## The app (res://app/app.gd).
var app: Node
## The page body inside the screen's scroll box (null for a screen that does not scroll).
var body: VBoxContainer
var scroller: ScrollContainer


func _init() -> void:
	set_anchors_preset(Control.PRESET_FULL_RECT)
	for side in ["left", "right"]:
		add_theme_constant_override("margin_" + side, T.S5)
	add_theme_constant_override("margin_top", T.S3)
	add_theme_constant_override("margin_bottom", T.S2)


## Build the screen (the app calls it once, after setting `app`).
func build() -> void:
	pass


## The control focus starts on (the screen's main action), or null for the first one.
func first_focus() -> Control:
	return null


## Back / cancel (Escape, the gamepad's B). True when the screen used it.
func cancel() -> bool:
	return false


## A scrolling page: the header (fixed) over a scrolling body. Returns the body.
func page(header: Control) -> VBoxContainer:
	var outer := UI.vbox([], T.S3)
	if header != null:
		outer.add_child(header)
	scroller = ScrollContainer.new()
	scroller.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroller.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroller.follow_focus = true
	body = UI.vbox([], T.S4)
	body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var pad := MarginContainer.new()
	pad.add_theme_constant_override("margin_right", T.S3)
	pad.add_theme_constant_override("margin_left", 4)
	pad.add_theme_constant_override("margin_top", 4)
	pad.add_theme_constant_override("margin_bottom", T.S4)
	pad.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	pad.add_child(body)
	scroller.add_child(pad)
	outer.add_child(scroller)
	add_child(outer)
	return body


## The first enabled, visible, focusable control under `n` (depth first), or null.
static func first_focusable(n: Node) -> Control:
	for c in n.get_children():
		if c is Control and (c as Control).is_visible_in_tree():
			var ctl := c as Control
			if ctl.focus_mode == Control.FOCUS_ALL and not (ctl is BaseButton and (ctl as BaseButton).disabled):
				return ctl
			var inner := first_focusable(c)
			if inner != null:
				return inner
	return null


## Every button under `n` that would send this action (screens tag them with set_meta("act", ...)).
static func buttons_for(n: Node, out: Array = []) -> Array:
	for c in n.get_children():
		if c is Control and c.has_meta("act"):
			out.append(c)
		buttons_for(c, out)
	return out
