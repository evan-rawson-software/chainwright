## The app shell (src/ui/app.ts): one run, driven by the run state and the rules' actions. It keeps
## the current state, saves it after every action, and shows the screen for the run's phase. No rule
## lives here. The window is designed at 1280x720 and scales (project.godot: canvas_items, expand).
extends Control

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")
const Store = preload("res://app/store.gd")
const Files = preload("res://app/files.gd")
const Inputs = preload("res://app/inputs.gd")
const Confirm = preload("res://app/confirm.gd")
const Err = preload("res://rules/core/err.gd")
const Content = preload("res://rules/sim/content.gd")
const Rivals = preload("res://rules/run/rivals.gd")
const Run = preload("res://rules/run/run.gd")

const SCREENS := {
	"title": "res://screens/title/title.gd",
	"select": "res://screens/select/select.gd",
	"draft": "res://screens/draft/draft.gd",
	"map": "res://screens/map/map.gd",
	"encounter": "res://screens/encounter/encounter.gd",
	"arrange": "res://screens/arrange/arrange.gd",
	"fight": "res://screens/combat/combat.gd",
	"reward": "res://screens/reward/reward.gd",
	"rest": "res://screens/rest/rest.gd",
	"shop": "res://screens/shop/shop.gd",
	"event": "res://screens/event/event.gd",
	"floorCleared": "res://screens/floor_cleared/floor_cleared.gd",
	"over": "res://screens/summary/summary.gd",
	"settings": "res://screens/settings/settings.gd",
}

## The app's own words (src/ui/app.ts), in one place.
const TEXT := {
	"brand": "CHAINWRIGHT",
	"dismiss": "Dismiss",
	"settings": "Settings",
	"refused": "That did not work: %s",
	"corrupt": "Your saved run could not be loaded, so a new run starts. (%s)",
	"unavailable": "The game cannot read its save, so a run will be lost when you quit.",
	"saveFailed": "Progress cannot be saved right now, so this run will be lost if you quit the game.",
	"seed": "Seed %d",
	"abandonTitle": "Abandon this run?",
	"abandonText": "The run ends here and its save is deleted. This cannot be undone.",
	"abandonConfirm": "Abandon run",
	"abandonCancel": "Keep playing",
}

signal screen_shown(name: String)

var content: Dictionary
var store: Store
var settings: Dictionary
## The current run, or null.
var run = null
## A seed for the next new run (the command line's --seed, like the web's ?seed=), else null.
var pending_seed = null
## The screen on show and its name.
var screen: Control = null
var screen_name := ""
## True while drawing a screen reached straight from a fight (its recap's outcome takes focus).
var arrived_from_fight := false
## An open confirm dialog, or null.
var dialog: Control = null
## Added to the clock the pick guards read (tests stand in for a player who waits).
var clock_offset_ms := 0
## The rival pools for new runs ({collected, bundled}), or null for the player's collected rivals
## and the bundled ones. Tests replaying a recorded run set the pools it was created with.
var rival_pools = null

var _warned_save := false
var _pending_notice := ""
var _notice: PanelContainer
var _notice_text: Label
var _holder: Control
var _seed_line: Label
var _settings_back := ""


func _ready() -> void:
	theme = T.theme()
	Inputs.ensure()
	set_anchors_preset(Control.PRESET_FULL_RECT)
	var bg := ColorRect.new()
	bg.color = P.INK
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	bg.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(bg)
	var col := UI.vbox([], 0)
	col.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(col)
	_notice_text = UI.label("", "Strong")
	_notice_text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var dismiss := UI.button(TEXT["dismiss"], func() -> void: _notice.hide(), "GhostButton")
	_notice = UI.panel(UI.hbox([_notice_text, dismiss]), "NoticePanel")
	var nm := MarginContainer.new()
	for side in ["left", "right", "top"]:
		nm.add_theme_constant_override("margin_" + side, T.S5 if side != "top" else T.S2)
	nm.add_child(_notice)
	col.add_child(nm)
	_notice.hide()
	_holder = Control.new()
	_holder.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_holder.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	col.add_child(_holder)
	_seed_line = UI.label("", "Small", false)
	var fm := MarginContainer.new()
	fm.add_theme_constant_override("margin_left", T.S5)
	fm.add_theme_constant_override("margin_bottom", T.S1)
	fm.add_child(_seed_line)
	col.add_child(fm)
	if content.is_empty():
		Err.clear()
		content = Content.default_content()
		Rivals.default_rivals()
	if store == null:
		store = Store.new(content)
	settings = store.load_settings()
	apply_fullscreen()
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--seed="):
			pending_seed = int(a.substr(7))
	if not get_meta("no_start", false):
		start()


# ---------------------------------------------------------------------------
# The run
# ---------------------------------------------------------------------------

## Load the saved run (if any) and show the first screen.
func start() -> void:
	var loaded := store.load_run()
	match loaded["kind"]:
		"ok":
			run = loaded["state"]
			show_title()
			return
		"corrupt":
			_pending_notice = TEXT["corrupt"] % loaded["error"]
		"unavailable":
			_warned_save = true
			_pending_notice = TEXT["unavailable"]
	run = null
	show_select()


## Apply an action to the run and save it. False (with a notice) if the run refused it.
func act(action: Dictionary) -> bool:
	if run == null:
		return false
	Err.clear()
	var r: Dictionary = Run.try_apply_action(run, action, content)
	Err.clear()
	if not r["ok"]:
		notify(TEXT["refused"] % r["error"])
		return false
	_commit(r["state"])
	return true


func _commit(next) -> void:
	run = next
	if next != null:
		if not store.save_run(next):
			_warn_save_failed()
	else:
		store.clear_run()


func _warn_save_failed() -> void:
	if _warned_save:
		return
	_warned_save = true
	notify(TEXT["saveFailed"])


## Start a new run as this character (replacing any saved run).
func new_run(character_id: String) -> void:
	var seed: int = pending_seed if pending_seed != null else randi()
	pending_seed = null
	Err.clear()
	var pools = rival_pools if rival_pools != null else {"collected": store.load_rivals(), "bundled": Rivals.default_rivals()}
	var state = Run.create_run(seed, character_id, pools, content)
	if Err.failed() or state == null:
		notify(TEXT["refused"] % str(Err.take().get("message", "")))
		return
	_commit(state)
	go()


## Ask, then delete the run and go back to character select.
func abandon() -> void:
	if run == null:
		return
	var ok: bool = await confirm({"title": TEXT["abandonTitle"], "text": TEXT["abandonText"], "confirm": TEXT["abandonConfirm"], "cancel": TEXT["abandonCancel"], "danger": true})
	if not ok:
		return
	_commit(null)
	show_select()


# ---------------------------------------------------------------------------
# Screens
# ---------------------------------------------------------------------------

## Show the screen for the run's current phase. from_fight: the run has just left its fight.
func go(from_fight: bool = false) -> void:
	if run == null:
		show_select()
		return
	arrived_from_fight = from_fight
	_show(run["phase"])
	arrived_from_fight = false


func show_title() -> void:
	if run == null:
		show_select()
		return
	_show("title")


func show_select() -> void:
	_show("select")


func show_deck() -> void:
	_show("arrange")


func show_settings() -> void:
	_settings_back = screen_name
	_show("settings")


## Leave the settings screen: back to where it was opened from.
func leave_settings() -> void:
	match _settings_back:
		"title":
			show_title()
		"select", "":
			if run == null or _settings_back == "select":
				show_select()
			else:
				go()
		_:
			go()


## Seams for Stage 10B (DESIGN.md 9, 6.1): How to play, Training, tips, the collected rivals, run
## links and watching a fight again are not in this build; the screens ask through these.
func tip(_id: String) -> Control:
	return null


func can_watch_again() -> bool:
	return false


func watch_again() -> void:
	pass


## The run summary's share panel (run links, DESIGN.md 6.1), or null.
func share_panel() -> Control:
	return null


func _show(name: String) -> void:
	_close_dialog(false)
	if screen != null:
		screen.queue_free()
		_holder.remove_child(screen)
	var s: Control = load(SCREENS[name]).new()
	s.app = self
	screen = s
	screen_name = name
	_holder.add_child(s)
	s.build()
	if _pending_notice != "":
		_notice_text.text = _pending_notice
		_notice.show()
		_pending_notice = ""
	else:
		_notice.hide()
	_seed_line.text = TEXT["seed"] % run["seed"] if run != null and name not in ["select", "settings"] else ""
	_focus_start.call_deferred(s)
	screen_shown.emit(name)


func _focus_start(s: Control) -> void:
	if s != screen or not is_instance_valid(s):
		return
	var f: Control = s.first_focus()
	if f == null:
		f = s.first_focusable(s)
	if f != null:
		f.grab_focus()


## A brief message above the screen.
func notify(text: String) -> void:
	_pending_notice = text
	_notice_text.text = text
	_notice.show()


## The top bar every screen shares: the wordmark, the screen's title, then its own controls.
func header(subtitle: String, middle: Control = null, right: Control = null) -> Control:
	var brand := UI.label(TEXT["brand"], "Brand", false)
	brand.add_theme_constant_override("outline_size", 0)
	var title := UI.label(subtitle, "Heading", false)
	title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.clip_text = true
	var left := UI.vbox([brand, title], 0)
	left.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var row := UI.hbox([left], T.S4)
	if middle != null:
		middle.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(middle)
	if right != null:
		right.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(right)
	if screen_name != "settings" and screen_name != "fight":
		var b := UI.button(TEXT["settings"], show_settings, "GhostButton")
		b.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		b.name = "SettingsButton"
		row.add_child(b)
	return row


# ---------------------------------------------------------------------------
# Confirm dialogs
# ---------------------------------------------------------------------------

## A modal question. Resolves true when confirmed; false on cancel, Escape or a screen change.
## Usage: `if await app.confirm({...}):`.
func confirm(opts: Dictionary) -> bool:
	_close_dialog(false)
	var for_run = run
	var d: Control = Confirm.new()
	d.setup(opts)
	dialog = d
	_holder.focus_behavior_recursive = Control.FOCUS_BEHAVIOR_DISABLED
	_holder.mouse_behavior_recursive = Control.MOUSE_BEHAVIOR_DISABLED
	add_child(d)
	d.open()
	var ok: bool = await d.closed
	if dialog == d:
		dialog = null
	_holder.focus_behavior_recursive = Control.FOCUS_BEHAVIOR_INHERITED
	_holder.mouse_behavior_recursive = Control.MOUSE_BEHAVIOR_INHERITED
	d.queue_free()
	if screen != null and is_instance_valid(screen):
		_focus_start.call_deferred(screen)
	return ok and is_same(for_run, run)


func _close_dialog(ok: bool) -> void:
	if dialog != null and is_instance_valid(dialog):
		var d := dialog
		dialog = null
		d.finish(ok)


# ---------------------------------------------------------------------------
# Input that works on every screen
# ---------------------------------------------------------------------------

func _unhandled_input(e: InputEvent) -> void:
	if e.is_action_pressed("toggle_fullscreen"):
		settings["fullscreen"] = not settings["fullscreen"]
		store.save_settings(settings)
		apply_fullscreen()
		get_viewport().set_input_as_handled()
		return
	if e.is_action_pressed("ui_cancel") and not e.is_echo():
		if dialog != null:
			_close_dialog(false)
			get_viewport().set_input_as_handled()
		elif screen != null and screen.cancel():
			get_viewport().set_input_as_handled()
		return
	# Focus lost (a control that had it went away): the first arrow or button press finds the screen's start.
	if get_viewport().gui_get_focus_owner() == null and screen != null and dialog == null:
		for a in ["ui_up", "ui_down", "ui_left", "ui_right", "ui_focus_next", "ui_focus_prev", "ui_accept"]:
			if e.is_action_pressed(a):
				_focus_start(screen)
				get_viewport().set_input_as_handled()
				return


func apply_fullscreen() -> void:
	if DisplayServer.get_name() == "headless":
		return
	var want := DisplayServer.WINDOW_MODE_FULLSCREEN if settings.get("fullscreen", false) else DisplayServer.WINDOW_MODE_WINDOWED
	if DisplayServer.window_get_mode() != want:
		DisplayServer.window_set_mode(want)


func set_setting(key: String, value) -> void:
	settings[key] = value
	store.save_settings(settings)
	if key == "fullscreen":
		apply_fullscreen()


## Milliseconds for the pick guards (src/ui/pickGuard.ts).
func now_ms() -> int:
	return Time.get_ticks_msec() + clock_offset_ms
