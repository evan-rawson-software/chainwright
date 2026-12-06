## The input map: Godot's ui_* actions (arrows, Tab, Enter, Escape; the gamepad's d-pad, A and B),
## plus the gamepad's shoulder buttons for Tab and Shift+Tab and the game's own actions, so that
## everything can be done with a keyboard alone or a gamepad alone.
##   card_detail   I / gamepad Y     hold a card open in the fight's detail panel (or let it go)
##   pause         P / gamepad Start pause or resume a fight
##   speed         S / gamepad X     a fight at 1x or 2x
##   skip          K / gamepad Back  skip to the end of a fight
##   toggle_fullscreen  F11, Alt+Enter
extends RefCounted


static func _key(code: Key, alt: bool = false, shift: bool = false) -> InputEventKey:
	var e := InputEventKey.new()
	e.physical_keycode = code
	e.alt_pressed = alt
	e.shift_pressed = shift
	return e


static func _pad(button: JoyButton) -> InputEventJoypadButton:
	var e := InputEventJoypadButton.new()
	e.button_index = button
	e.device = -1
	return e


static func _add(action: String, events: Array) -> void:
	if not InputMap.has_action(action):
		InputMap.add_action(action, 0.5)
	for e: InputEvent in events:
		var have := false
		for x in InputMap.action_get_events(action):
			if x.is_match(e, true):
				have = true
		if not have:
			InputMap.action_add_event(action, e)


static func ensure() -> void:
	_add("ui_accept", [_pad(JOY_BUTTON_A)])
	_add("ui_cancel", [_pad(JOY_BUTTON_B)])
	_add("ui_focus_next", [_pad(JOY_BUTTON_RIGHT_SHOULDER)])
	_add("ui_focus_prev", [_pad(JOY_BUTTON_LEFT_SHOULDER)])
	_add("ui_up", [_pad(JOY_BUTTON_DPAD_UP)])
	_add("ui_down", [_pad(JOY_BUTTON_DPAD_DOWN)])
	_add("ui_left", [_pad(JOY_BUTTON_DPAD_LEFT)])
	_add("ui_right", [_pad(JOY_BUTTON_DPAD_RIGHT)])
	_add("card_detail", [_key(KEY_I), _pad(JOY_BUTTON_Y)])
	_add("pause", [_key(KEY_P), _pad(JOY_BUTTON_START)])
	_add("speed", [_key(KEY_S), _pad(JOY_BUTTON_X)])
	_add("skip", [_key(KEY_K), _pad(JOY_BUTTON_BACK)])
	_add("toggle_fullscreen", [_key(KEY_F11), _key(KEY_ENTER, true)])
