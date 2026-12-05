## A small modal confirmation (src/ui/confirm.ts): a title, a sentence, Cancel and Confirm. The safe
## choice has focus first; Escape or the gamepad's B cancels. The app keeps the screen behind it
## from taking focus or clicks while it is open.
extends Control

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")

signal closed(ok: bool)

var _cancel: Button
var _ok: Button
var _done := false


func setup(opts: Dictionary) -> void:
	set_anchors_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_STOP
	var shade := ColorRect.new()
	shade.color = Color(0, 0, 0, 0.6)
	shade.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(shade)
	var center := CenterContainer.new()
	center.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(center)
	var title := UI.label(opts["title"], "Title")
	var text := UI.label(opts["text"], "Lead")
	_cancel = UI.button(opts.get("cancel", "Cancel"), finish.bind(false))
	_cancel.name = "Cancel"
	_ok = UI.button(opts["confirm"], finish.bind(true), "DangerButton" if opts.get("danger", false) else "PrimaryButton")
	_ok.name = "Confirm"
	var actions := UI.hbox([UI.spacer(), _cancel, _ok])
	var box := UI.vbox([title, text, actions], T.S4)
	box.custom_minimum_size.x = 460
	var p := UI.panel(box)
	p.add_theme_stylebox_override("panel", T.box(P.SLATE, P.LINE, 1, 12, T.S5))
	center.add_child(p)
	# Focus stays in the dialog: the two buttons lead to each other.
	for b: Button in [_cancel, _ok]:
		var other := _ok if b == _cancel else _cancel
		for side in ["focus_neighbor_left", "focus_neighbor_right", "focus_neighbor_top", "focus_neighbor_bottom", "focus_next", "focus_previous"]:
			b.set(side, b.get_path_to(other) if b.is_inside_tree() else NodePath())


func open() -> void:
	for b: Button in [_cancel, _ok]:
		var other := _ok if b == _cancel else _cancel
		for side in ["focus_neighbor_left", "focus_neighbor_right", "focus_next", "focus_previous"]:
			b.set(side, b.get_path_to(other))
		for side in ["focus_neighbor_top", "focus_neighbor_bottom"]:
			b.set(side, b.get_path_to(b))
	_cancel.grab_focus()


func finish(ok: bool) -> void:
	if _done:
		return
	_done = true
	closed.emit(ok)
