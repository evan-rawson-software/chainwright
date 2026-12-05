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
const Learn = preload("res://app/learn.gd")
const RivalStore = preload("res://app/rival_store.gd")
const TipNote = preload("res://app/tip_note.gd")
const Tutorial = preload("res://rules/tutorial/tutorial.gd")
const Text = preload("res://rules/tutorial/text.gd")
const RunView = preload("res://view/run_view.gd")
const RunLinkUrl = preload("res://view/run_link_url.gd")
const Motion = preload("res://app/motion.gd")

## Screens shown "aside" (DESIGN.md 9: the learning screens, and Settings): opening one sets the
## screen it was opened from aside whole and stopped; leaving shows that screen again as it was.
const ASIDE := ["help", "training", "lessonTask", "lessonFight", "settings"]
## Screens with no How to play button in their top bar (src/ui/app.ts helpInHeader).
const NO_HELP := ["runLink"]
## Screens set aside that are drawn again on return (they list collected rivals or the Training offer).
const REDRAW_ON_RETURN := ["title", "select", "rivals"]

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
	"help": "res://screens/help/help.gd",
	"rivals": "res://screens/rivals/rivals.gd",
	"runLink": "res://screens/run_link/run_link.gd",
	"training": "res://screens/training/training.gd",
	"lessonTask": "res://screens/arrange/arrange.gd",
	"lessonFight": "res://screens/combat/combat.gd",
	"replay": "res://screens/combat/combat.gd",
}

## The app's own words (src/ui/app.ts), in one place.
const TEXT := {
	"brand": "CHAINWRIGHT",
	"dismiss": "Dismiss",
	"settings": "Settings",
	"help": "How to play",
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
## Training progress, tips and the played flag (learn.gd); the collected rivals (rival_store.gd).
var learn: Learn
var rivals: RivalStore
## Training's lessons, the tips and the How to play text (content/tutorial.json).
var tutorial: Dictionary
## True while an aside screen (a learning screen, or Settings) is shown.
var on_aside := false
## The screen an aside screen was opened from, set aside whole: {screen, name, focus, run, seed}.
var _parked := {}
## Tips shown on the current screen: seen once the player leaves it.
var _shown_tips: Array = []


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
	if learn == null:
		learn = Learn.new(store.dir)
	if rivals == null:
		rivals = RivalStore.new(content, store.dir)
	if tutorial.is_empty():
		Err.clear()
		tutorial = Tutorial.default_tutorial()
		Err.clear()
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
	# A save of any kind means a run was started here (the Training offer's "never started").
	if loaded["kind"] == "ok" or loaded["kind"] == "corrupt":
		learn.mark_played()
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
	# An aside screen never acts, and the screen set aside behind one must not change the run.
	if run == null or on_aside:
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
	if on_aside:
		return
	var seed: int = pending_seed if pending_seed != null else randi()
	pending_seed = null
	Err.clear()
	# Rivals (DESIGN.md 6.1): those collected from run links, then the bundled pool. The run stores
	# the opponents it was given, so later changes to either never affect it.
	var pools = rival_pools if rival_pools != null else {"collected": rivals.rivals(), "bundled": Rivals.default_rivals()}
	learn.mark_played()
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


## Settings: shown aside, so it opens from any screen (a fight included) and Back returns to it as it was.
func show_settings() -> void:
	show_aside("settings")


func leave_settings() -> void:
	leave_aside()


## How to play (DESIGN.md 9.3), shown aside.
func show_help() -> void:
	show_aside("help")


## The collected rivals (DESIGN.md 6.1).
func show_rivals() -> void:
	_show("rivals")


## A run link to look at before adding its decks (DESIGN.md 6.1). payload: the link's "cw…" text.
func show_run_link(payload: String) -> void:
	_show("runLink", func(s: Control) -> void: s.payload = payload)


## Leave the run link screen: the title (or character select with no run).
func leave_run_link() -> void:
	show_title()


## This screen's first-time tip (DESIGN.md 9.2), to put under its top bar; null when tips are off or
## it has been seen. A tip shown is recorded as seen when the player leaves the screen.
func tip(id: String) -> Control:
	var state := learn.tips()
	if state["off"] or id in state["seen"]:
		return null
	var entry = null
	for t: Dictionary in tutorial.get("tips", []):
		if t["id"] == id:
			entry = t
	if entry == null:
		return null
	if not (id in _shown_tips):
		_shown_tips.append(id)
	Err.clear()
	var text = Text.fill_text(entry["text"], content)
	Err.clear()
	var note: Control = TipNote.new()
	note.setup(id, str(text), func(how: String, had_focus: bool) -> void:
		_shown_tips.erase(id)
		if how == "gotIt":
			learn.see_tip(id)
		else:
			learn.set_tips_off(true)
		# The button that was focused has gone: start again from the screen's start.
		if had_focus and screen != null:
			_focus_start.call_deferred(screen))
	return note


## A screen's own tip, else (with a fight recap on it) the after-fight tip (fightRecap.ts tipWithRecap).
func tip_with_recap(own: String, recap: bool) -> Control:
	var t := tip(own) if own != "" else null
	if t == null and recap:
		t = tip("afterFight")
	return t


func _tips_seen() -> void:
	for id: String in _shown_tips:
		learn.see_tip(id)
	_shown_tips.clear()


func can_watch_again() -> bool:
	return run != null


## Watch the run's last fight again from its recap: it never moves on by itself, shows no tip, and
## Back returns to the screen the run is on.
func watch_again() -> void:
	_show("replay", func(s: Control) -> void: s.review = true)


## Training (DESIGN.md 9.1): the lesson's intro (training.gd drives the stages).
func start_training(lesson_id: String) -> void:
	show_aside("training", func(s: Control) -> void: s.lesson_id = lesson_id)


## What leave_aside shows now: a screen of the run ("run"), character select ("select"), or another
## screen ("other": the title, the collected rivals, a run link).
func leaving_to() -> String:
	if not _parked.is_empty() and is_same(_parked["run"], run):
		match _parked["name"]:
			"select":
				return "select"
			"title", "rivals", "runLink":
				return "other"
		return "run"
	return "run" if run != null else "select"


## Show an aside screen. prep(screen) runs before it is built.
func show_aside(name: String, prep: Callable = Callable()) -> void:
	_show(name, prep)


## Leave an aside screen: the screen it was opened from, exactly as it was left.
func leave_aside() -> void:
	var p := _parked
	if p.is_empty() or not is_same(p["run"], run) or not is_instance_valid(p["screen"]):
		_discard_parked()
		on_aside = false
		if run != null:
			go()
		else:
			show_select()
		return
	if p["name"] in REDRAW_ON_RETURN:
		# These list collected rivals or the Training offer: drawn again, now.
		_discard_parked()
		on_aside = false
		if p["name"] == "title":
			show_title()
		elif p["name"] == "rivals":
			show_rivals()
		else:
			show_select()
		return
	_parked = {}
	_close_dialog(false)
	if screen != null:
		_holder.remove_child(screen)
		screen.queue_free()
	var s: Control = p["screen"]
	screen = s
	screen_name = p["name"]
	on_aside = false
	_holder.add_child(s)
	# Tips turned off meanwhile (How to play): the screen's tip goes too, as "Turn off tips" would.
	if learn.tips()["off"]:
		for n in get_tree().get_nodes_in_group("tip"):
			if s.is_ancestor_of(n):
				n.get_parent().remove_child(n)
				n.queue_free()
		_shown_tips.clear()
	_seed_line.text = p["seed"]
	_show_pending_notice()
	if s.has_method("on_unpark"):
		s.on_unpark()
	var f = p["focus"]
	if f != null and is_instance_valid(f) and (f as Control).is_visible_in_tree() and not (f is BaseButton and (f as BaseButton).disabled):
		(f as Control).grab_focus.call_deferred()
	else:
		_focus_start.call_deferred(s)
	screen_shown.emit(screen_name)


func _discard_parked() -> void:
	var p := _parked
	_parked = {}
	if not p.is_empty() and is_instance_valid(p["screen"]):
		(p["screen"] as Node).queue_free()


func _show_pending_notice() -> void:
	if _pending_notice != "":
		_notice_text.text = _pending_notice
		_notice.show()
		_pending_notice = ""
	else:
		_notice.hide()


func _show(name: String, prep: Callable = Callable()) -> void:
	_close_dialog(false)
	var aside: bool = name in ASIDE
	# An aside screen opened from a run (or any other) screen: set that screen aside as it is.
	var parking := aside and not on_aside and screen != null and _parked.is_empty()
	# Leaving a screen (not setting it aside) records its tip as seen (DESIGN.md 9.2).
	if not (aside and (parking or not _parked.is_empty())):
		_tips_seen()
	if not aside:
		_discard_parked()
	if parking:
		var fo := get_viewport().gui_get_focus_owner()
		_parked = {
			"screen": screen,
			"name": screen_name,
			"focus": fo if fo != null and screen.is_ancestor_of(fo) else null,
			"run": run,
			"seed": _seed_line.text,
		}
		# Out of the tree: its clock and frames stop until it comes back.
		_holder.remove_child(screen)
	elif screen != null:
		screen.queue_free()
		_holder.remove_child(screen)
	on_aside = aside
	var s: Control = load(SCREENS[name]).new()
	s.app = self
	if prep.is_valid():
		prep.call(s)
	screen = s
	screen_name = name
	_holder.add_child(s)
	s.build()
	_show_pending_notice()
	_seed_line.text = TEXT["seed"] % run["seed"] if run != null and not aside and name not in ["select", "rivals", "runLink"] else ""
	Motion.enter(s, self)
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
	var top: Control = brand
	# DESIGN.md 9.3: How to play from the top bar of every screen (not from the aside screens, nor
	# the run link screen), beside the wordmark as on the web's top bar.
	if not on_aside and screen_name not in NO_HELP:
		var help := UI.button(TEXT["help"], show_help, "GhostButton")
		help.name = "HelpButton"
		help.add_theme_font_size_override("font_size", T.SIZE_SMALL)
		help.custom_minimum_size.y = 26
		top = UI.hbox([brand, help], T.S3)
	var left := UI.vbox([top, title], 0)
	left.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var row := UI.hbox([left], T.S4)
	if middle != null:
		middle.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(middle)
	if right != null:
		right.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(right)
	if not on_aside:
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


## Quitting the game leaves its screen: a tip shown there is seen (the web's pagehide).
func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST and learn != null:
		_tips_seen()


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
