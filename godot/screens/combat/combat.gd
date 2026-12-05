## Combat (src/ui/screens/combat.ts): the run's fight was simulated when it started; this replays it
## with a clock and state_at. Pause, 1x / 2x, Skip; the log of what just happened; the card detail
## panel (any card in either row: point at it, focus it, click it, or press I / the gamepad's Y to
## hold it open); health, Block, energy and statuses; the effects at the Effects setting. Once the
## fight has played out it moves on by itself after a short beat (result_move.gd), unless paused or
## a card is held open; Skip moves on at once.
extends "res://screens/screen.gd"

const Run = preload("res://rules/run/run.gd")
const Fights = preload("res://rules/run/fights.gd")
const Battle = preload("res://rules/sim/battle.gd")
const Deck = preload("res://rules/sim/deck.gd")
const CardView = preload("res://view/card_view.gd")
const Format = preload("res://view/format.gd")
const RunView = preload("res://view/run_view.gd")
const RivalView = preload("res://view/rival_view.gd")
const BattleLog = preload("res://view/battle_log.gd")
const CombatFx = preload("res://view/combat_fx.gd")
const ResultMove = preload("res://view/result_move.gd")
const ValueReads = preload("res://view/value_reads.gd")
const Layout = preload("res://view/layout.gd")
const Art = preload("res://app/art.gd")
const Lane = preload("res://screens/combat/lane.gd")
const StatusBar = preload("res://screens/combat/status_bar.gd")
const FxLayer = preload("res://screens/combat/fx_layer.gd")

const TEXT := {
	"title": "%s vs %s%s",
	"rivalMark": " (rival)",
	"you": "You",
	"pause": "Pause",
	"resume": "Resume",
	"speed1": "1×",
	"speed2": "2×",
	"skip": "Skip",
	"effects": "Effects",
	"fx": {"full": "Full", "reduced": "Reduced", "off": "Off"},
	"overtime": "Overtime · %d damage a second",
	"victory": "Victory",
	"defeat": "Defeat",
	"draw": "Draw",
	"log": "What just happened",
	"detail": "Card detail",
	"detailHint": "Point at, focus or click any card in either row to read it here. Click it again, press I (the gamepad's Y) to hold it open, or Escape to let it go.",
	"yourDeck": "Your deck",
	"theirDeck": "%s's deck",
	"enemySub": "%s · pass %d",
	"youSub": "%d cards · %s per pass · pass %d",
	"startedWith": "Started with %s",
	"reloadPart": "reload %s",
	"yourCard": "Your card",
	"theirCard": "%s's card",
	"where": "%s, position %d",
	"upcoming": "%s. Upcoming on pass %d%s.%s",
	"with": ", with %s",
	"bloodiedNow": " Bloodied now.",
	"notBloodiedNow": " Not Bloodied now.",
	"missingNow": " %s now.",
	"fizzledAt": "%s. Fizzled at %s on pass %d: needed %d energy, had %s.",
	"repeated": " Repeated %s.",
	"condition": " %s %s.",
	"triggeredWord": "triggered",
	"notTriggered": "did not trigger",
	"did": " It did: %s.",
	"triggeredAt": "%s. Triggered at %s on pass %d%s.%s%s",
	"lane": {
		"health": "Health", "block": "Block", "energy": "Energy", "statuses": "Statuses", "none": "None",
		"might": "Might %d", "thorns": "Thorns %d", "poison": "Poison %d", "primed": "Primed", "chain": "Chain %d",
		"reload": "Reload", "reloadNote": "%s, then back to the first card", "passAt": "Pass %d · %s",
		"fizzled": "Fizzled", "fizzledNeeded": "Fizzled · needed %d, had %s", "upcoming": "upcoming", "fizzledWord": "fizzled", "triggered": "triggered",
	},
}

const LOG_LINES := 9
const MAX_FRAME_MS := 100.0
const MAX_FLOAT_EVENTS := 40
const MIN_CARD_PX := 24.0

var result: Dictionary
var record: Dictionary
var opp: Dictionary
var log_entries: Array
var play_lines := {}
var t := 0.0
var ft := 0.0
var speed := 1
var paused := false
var ended := false
var mode := "full"
var plan: Dictionary = {}
var lanes := {}
var statuses := {}
var fx: Control
var point: Dictionary
var mover: Dictionary
var moved_on := false
var _last_event_count := -1
var _detail_key := ""
var _last_view: Dictionary = {}
var _clock: Label
var _ot: Label
var _pill: Label
var _pause: Button
var _speed1: Button
var _speed2: Button
var _skip: Button
var _result_btn: Button
var _fx_select: OptionButton
var _log_box: VBoxContainer
var _detail_body: VBoxContainer
var _detail_status: Label
var _overtime := []
var _ot_shown := -1
var _shortest_ms := 1
## Microseconds of script time the last frame took (playback, state_at, rendering calls).
var last_frame_us := 0


func build() -> void:
	var run: Dictionary = app.run
	var c: Dictionary = app.content
	var character: Dictionary = c["character_by_id"][run["characterId"]]
	record = RunView.shown_fight(run)
	opp = Fights.fight_opponent(record, c)
	result = Fights.battle_of(record, c)
	var events: Array = result["events"]
	log_entries = BattleLog.build_log(events, {
		"names": {"a": TEXT["you"], "b": opp["name"]},
		"plays": {"a": result["schedule"]["a"]["plays"], "b": result["schedule"]["b"]["plays"]},
		"content": c,
		"decks": {"a": result["input"]["a"]["deck"], "b": result["input"]["b"]["deck"]},
		"maxHealth": {"a": result["input"]["a"]["maxHealth"], "b": result["input"]["b"]["maxHealth"]},
	})
	for l: Dictionary in log_entries:
		if l["playIndex"] != null and l["side"] != null:
			play_lines["%s:%d" % [l["side"], l["playIndex"]]] = l
	for i in events.size():
		if events[i]["kind"] == "overtime":
			_overtime.append({"i": i, "t": events[i]["t"], "damage": events[i]["damage"]})
	point = ResultMove.no_point()
	mover = ResultMove.new_result_move()
	mode = app.settings.get("effects", "full")
	# Controls.
	_clock = UI.label("0:00.0", "BigNum", false)
	_clock.add_theme_font_size_override("font_size", 24)
	_ot = UI.label("", "Bad", false)
	_ot.hide()
	_pill = UI.label("", "Strong", false)
	_pill.hide()
	_pause = UI.button(TEXT["pause"], func() -> void: _set_paused(not paused))
	_pause.name = "Pause"
	_speed1 = UI.button(TEXT["speed1"], _set_speed.bind(1), "ToggleButton")
	_speed2 = UI.button(TEXT["speed2"], _set_speed.bind(2), "ToggleButton")
	for b: Button in [_speed1, _speed2]:
		b.toggle_mode = true
	_speed1.button_pressed = true
	_skip = UI.button(TEXT["skip"], _skip_now)
	_skip.name = "Skip"
	_result_btn = UI.button(RunView.after_fight_label(record), _move_on, "PrimaryButton")
	_result_btn.name = "Result"
	_result_btn.set_meta("act", {"type": "finishFight"})
	_result_btn.hide()
	_fx_select = OptionButton.new()
	for m in CombatFx.FX_MODES:
		_fx_select.add_item(TEXT["fx"][m])
	_fx_select.select(CombatFx.FX_MODES.find(mode))
	_fx_select.item_selected.connect(func(i: int) -> void: _set_fx(CombatFx.FX_MODES[i]))
	_fx_select.custom_minimum_size.y = 38
	var controls := UI.hbox([_pause, _speed1, _speed2, _skip, _result_btn, UI.label(TEXT["effects"], "Small", false), _fx_select], T.S2)
	var title: String = TEXT["title"] % [character["name"], opp["name"], TEXT["rivalMark"] if opp.get("rival") != null else ""]
	var head: Control = app.header(title, UI.hbox([_clock, _ot, _pill], T.S3), controls)
	var col := UI.vbox([head], T.S2)
	add_child(col)
	# Status bars and lanes.
	var w: Dictionary = TEXT["lane"]
	var role := RivalView.opponent_role(opp)
	var sb: Control = StatusBar.new()
	sb.setup("b", opp["name"], func(v: Dictionary) -> String: return TEXT["enemySub"] % [role, v["position"]["pass"]], _start_line("b"), w,
		Art.make("character", opp["rival"]["characterId"], Vector2(40, 40), "rival") if opp.get("rival") != null else Art.make("enemy", opp["enemy"]["id"] if opp.get("enemy") != null else opp["name"], Vector2(40, 40), str(opp.get("kind", ""))))
	var sa: Control = StatusBar.new()
	var pass_a: int = result["schedule"]["a"]["passLengthMs"]
	sa.setup("a", TEXT["you"], func(v: Dictionary) -> String: return TEXT["youSub"] % [result["input"]["a"]["deck"].size(), Format.format_seconds(pass_a), v["position"]["pass"]], _start_line("a"), w,
		Art.make("character", run["characterId"], Vector2(40, 40)))
	statuses = {"a": sa, "b": sb}
	var lb: Control = Lane.new()
	lb.setup("b", result, c, w)
	var la: Control = Lane.new()
	la.setup("a", result, c, w)
	lanes = {"a": la, "b": lb}
	for l: Control in [la, lb]:
		l.pointed.connect(_on_point)
	# The middle: the log and the card detail.
	_log_box = UI.vbox([], 2)
	var log_panel := UI.panel(UI.vbox([UI.label(TEXT["log"].to_upper(), "Eyebrow", false), _log_box], T.S2))
	log_panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	log_panel.size_flags_stretch_ratio = 1.4
	log_panel.clip_contents = true
	_detail_body = UI.vbox()
	_detail_status = UI.label("", "")
	var detail_panel := UI.panel(UI.vbox([UI.label(TEXT["detail"].to_upper(), "Eyebrow", false), _detail_body, _detail_status, UI.label(TEXT["detailHint"], "Small")], T.S2))
	detail_panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	detail_panel.clip_contents = true
	var middle := UI.hbox([log_panel, detail_panel], T.S3)
	middle.size_flags_vertical = Control.SIZE_EXPAND_FILL
	for x: Control in [sb, lb, middle, la, sa]:
		col.add_child(x)
	# Effects.
	fx = FxLayer.new()
	fx.lanes = lanes
	fx.statuses = statuses
	add_child(fx)
	_plan()
	var shortest := 1 << 30
	for s in ["a", "b"]:
		for e in result["input"][s]["deck"]:
			shortest = mini(shortest, Deck.resolve_card(e, c)["durationMs"])
	_shortest_ms = shortest
	la.resized.connect(_relayout)
	_relayout.call_deferred()
	_render(true)


func _start_line(s: String):
	var parts := PackedStringArray()
	var bonus := RunView.bonus_words(result["input"][s].get("bonus"))
	if bonus != "":
		parts.append(TEXT["startedWith"] % bonus)
	var reload := Deck.reload_ms_of(result["input"][s], app.content)
	if reload != app.content["rules"]["reloadMs"]:
		parts.append(TEXT["reloadPart"] % Format.format_seconds(reload))
	return " · ".join(parts) if parts.size() > 0 else null


func _plan() -> void:
	plan = CombatFx.plan_effects(result, app.content, mode) if mode != "off" else {}
	fx.plan = plan
	fx.mode = mode
	var downs := 0
	for e: Dictionary in result["events"]:
		if e["kind"] == "defeated":
			downs += 1
	fx.banner = CombatFx.banner_text(result["winner"], result["endReason"], downs > 1)
	fx.visible = mode != "off"


func _stop_at() -> float:
	return float(plan["finaleEnd"]) if mode != "off" and not plan.is_empty() else float(result["endMs"])


func _relayout() -> void:
	var w: float = lanes["a"].size.x
	if w <= 0:
		return
	var px := Layout.px_per_ms_with_minimum(w, maxi(result["schedule"]["a"]["passLengthMs"], result["schedule"]["b"]["passLengthMs"]), _shortest_ms, MIN_CARD_PX)
	lanes["a"].layout(px)
	lanes["b"].layout(px)
	_render(true)


func first_focus() -> Control:
	return _pause


# ----- playback -------------------------------------------------------------------------------

func _process(delta: float) -> void:
	var t0 := Time.get_ticks_usec()
	var dt := minf(delta * 1000.0, MAX_FRAME_MS)
	if dt > 0 and not paused and ft < _stop_at():
		_advance(dt)
		_render()
	elif not _last_view.is_empty():
		fx.render(ft, _last_view["eventCount"])
	var now := float(Time.get_ticks_msec())
	for s in ["a", "b"]:
		lanes[s].tick_floats(now)
	if not moved_on:
		var held := ResultMove.move_held({"paused": paused, "point": point, "parked": false, "hidden": _hidden()})
		var r := ResultMove.tick_result_move(mover, _played_out(), held, dt)
		mover = r["state"]
		if r["open"]:
			_finish()
	position = fx.screen_offset if mode == "full" else Vector2.ZERO
	last_frame_us = Time.get_ticks_usec() - t0


## The window is minimised (the web's document.hidden). A headless run has no window to show, and
## reports itself minimised, so it never counts there.
func _hidden() -> bool:
	return DisplayServer.get_name() != "headless" and get_window().mode == Window.MODE_MINIMIZED


func _advance(dt: float) -> void:
	var plain := minf(result["endMs"], ft + dt * speed)
	if mode == "off" or plan.is_empty():
		ft = plain
	else:
		ft = minf(_stop_at(), CombatFx.advance_clock(plan, result["endMs"], ft, dt, speed, mode))
	t = minf(ft, result["endMs"])


func _played_out() -> bool:
	return ended and ft >= _stop_at()


func _render(force: bool = false) -> void:
	var v: Dictionary = Battle.state_at(result, int(t), app.content)
	_clock.text = Format.format_clock(v["t"])
	var calm := mode != "full"
	for s in ["a", "b"]:
		lanes[s].update(v[s])
		var trail := -1.0
		var glow = null
		if not plan.is_empty():
			trail = CombatFx.health_trail(plan["drops"][s], ft, maxi(0, v[s]["health"]), calm)
			glow = CombatFx.heal_glow(plan["gains"][s], ft)
		statuses[s].update(v[s], trail, glow)
	var count: int = v["eventCount"]
	if count != _last_event_count or force:
		if _last_event_count >= 0 and mode == "off" and count > _last_event_count and count - _last_event_count <= MAX_FLOAT_EVENTS:
			var fl := BattleLog.floats_for(result["events"], _last_event_count, count)
			var now := float(Time.get_ticks_msec())
			for s in ["a", "b"]:
				var mine := []
				for f: Dictionary in fl:
					if f["side"] == s:
						mine.append(f)
				lanes[s].add_floats(mine, now)
		_last_event_count = count
		_render_log(count)
	_render_detail(v)
	_render_overtime(count)
	if v["winner"] != null and not ended:
		_end(v["winner"])
	_last_view = v
	fx.render(ft, count)


func _render_log(count: int) -> void:
	for x in _log_box.get_children():
		_log_box.remove_child(x)
		x.queue_free()
	var tones := {"fizzle": P.BAD_TEXT, "damage": P.BAD_TEXT, "block": P.BLOCK, "heal": P.GOOD, "end": P.ENERGY}
	var lines := BattleLog.visible_log(log_entries, count, LOG_LINES)
	for i in lines.size():
		var l: Dictionary = lines[i]
		var who := UI.label(l["who"], "Strong", false)
		who.custom_minimum_size.x = 90
		who.clip_text = true
		who.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		if l["side"] == "b":
			who.add_theme_color_override("font_color", P.BAD_TEXT.lerp(P.SOFT, 0.4))
		var text := UI.label(l["text"], "Small" if i > 0 else "", false)
		text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		text.clip_text = true
		text.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		if tones.has(l["tone"]):
			text.add_theme_color_override("font_color", tones[l["tone"]])
		var tl := UI.label(Format.format_seconds(l["t"]), "Small", false)
		tl.custom_minimum_size.x = 44
		_log_box.add_child(UI.hbox([tl, who, text], T.S2))


func _render_overtime(count: int) -> void:
	var k := -1
	while k + 1 < _overtime.size() and _overtime[k + 1]["i"] < count:
		k += 1
	if k == _ot_shown:
		return
	_ot_shown = k
	_ot.visible = k >= 0
	if k >= 0:
		_ot.text = TEXT["overtime"] % _overtime[k]["damage"]


func _end(winner: String) -> void:
	ended = true
	_skip.hide()
	_result_btn.show()
	_pill.text = TEXT["victory"] if winner == "a" else (TEXT["defeat"] if winner == "b" else TEXT["draw"])
	_pill.add_theme_color_override("font_color", P.GOOD if winner == "a" else (P.BAD_TEXT if winner == "b" else P.SOFT))
	_pill.show()
	var f := get_viewport().gui_get_focus_owner()
	if f == null or f == _skip:
		_result_btn.grab_focus()


# ----- the card detail ------------------------------------------------------------------------

func _on_point(side: String, slot, how: String) -> void:
	var p = {"side": side, "slot": slot} if slot != null else null
	point = ResultMove.point_at(point, p, how)
	if not _last_view.is_empty():
		_render_detail(_last_view)


func _describe_pick(p: Dictionary, v: Dictionary) -> String:
	var c: Dictionary = app.content
	var side: String = p["side"]
	var slot: int = p["slot"]
	var sv: Dictionary = v[side]
	var pass_n: int = sv["position"]["pass"]
	var play = lanes[side].play_at(pass_n, slot)
	var whose: String = TEXT["yourCard"] if side == "a" else TEXT["theirCard"] % opp["name"]
	var where: String = TEXT["where"] % [whose, slot + 1]
	if play == null or play["index"] >= sv["playsTriggered"]:
		var entry = result["input"][side]["deck"][slot]
		var upcoming: Dictionary = Deck.resolve_card(entry, c)
		var refs := []
		for r in ValueReads.read_refs_of_card(upcoming):
			if r != "thorns" and r != "missingHealth":
				refs.append(r)
		var reads: Array = ValueReads.read_words(refs, {"pass": pass_n, "slot": slot, "deck": result["input"][side]["deck"], "thorns": null, "content": c}, c)
		var now := ""
		var cond = upcoming.get("conditional")
		if cond != null and cond["condition"]["kind"] == "bloodied":
			now = TEXT["bloodiedNow"] if sv["health"] * 2 <= sv["maxHealth"] else TEXT["notBloodiedNow"]
		if "missingHealth" in ValueReads.read_refs_of_card(upcoming):
			var words: String = ValueReads.missing_health_words(maxi(0, sv["maxHealth"] - sv["health"]))
			now += TEXT["missingNow"] % (words.substr(0, 1).to_upper() + words.substr(1))
		return TEXT["upcoming"] % [where, pass_n, TEXT["with"] % ", ".join(PackedStringArray(reads)) if reads.size() > 0 else "", now]
	var at := Format.format_seconds(play["startMs"])
	var card: Dictionary = Deck.resolve_card(Deck.played_entry(play), c)
	if play["fizzled"]:
		var need: int = 1 if card["cost"] is String else card["cost"]
		return TEXT["fizzledAt"] % [where, at, pass_n, need, Format.format_energy(play["energyBefore"])]
	var extra := ""
	if play.get("echo") != null:
		extra = TEXT["repeated"] % Deck.resolve_card(Deck.played_entry(play["echo"]), c)["name"]
	elif card.get("conditional") != null and play.get("conditionMet") != null:
		extra = TEXT["condition"] % [Format.condition_name(card["conditional"]["condition"]), TEXT["triggeredWord"] if play["conditionMet"] else TEXT["notTriggered"]]
	var line = play_lines.get("%s:%d" % [side, play["index"]])
	var reads := (TEXT["with"] % ", ".join(PackedStringArray(line["reads"]))) if line != null and line["reads"].size() > 0 else ""
	var did := (TEXT["did"] % line["effect"]) if line != null and line["effect"] != null else ""
	return TEXT["triggeredAt"] % [where, at, pass_n, reads, extra, did]


func _render_detail(v: Dictionary) -> void:
	var p = point["hover"] if point["hover"] != null else point["pinned"]
	if p == null:
		p = {"side": "a", "slot": v["a"]["position"]["slot"]}
	var key := "%s:%d" % [p["side"], p["slot"]]
	if key != _detail_key:
		_detail_key = key
		for x in _detail_body.get_children():
			_detail_body.remove_child(x)
			x.queue_free()
		_detail_body.add_child(UI.card_detail(CardView.card_view(result["input"][p["side"]]["deck"][p["slot"]], app.content)))
	_detail_status.text = _describe_pick(p, v)


# ----- controls -------------------------------------------------------------------------------

func _set_paused(p: bool) -> void:
	paused = p
	_pause.text = TEXT["resume"] if p else TEXT["pause"]


func _set_speed(s: int) -> void:
	speed = s
	_speed1.set_pressed_no_signal(s == 1)
	_speed2.set_pressed_no_signal(s == 2)


func _set_fx(m: String) -> void:
	mode = m
	app.set_setting("effects", m)
	_plan()
	if ended:
		ft = _stop_at()
	_render(true)


func _skip_now() -> void:
	ft = _stop_at()
	t = result["endMs"]
	_render()
	_move_on()


func _move_on() -> void:
	mover = ResultMove.opened_by_hand(mover)
	_finish()


## Leave the fight: the run's next screen opens with the fight's recap.
func _finish() -> void:
	if moved_on:
		return
	moved_on = true
	set_process(false)
	if app.run != null and app.run["phase"] == "fight":
		if app.act({"type": "finishFight"}):
			app.go(true)
			return
	app.go()


func cancel() -> bool:
	if point["pinned"] != null:
		point = ResultMove.let_go(point)
		_render_detail(_last_view)
		return true
	return false


func _unhandled_input(e: InputEvent) -> void:
	var vp := get_viewport()
	if e.is_action_pressed("pause") and not e.is_echo():
		vp.set_input_as_handled()
		_set_paused(not paused)
	elif e.is_action_pressed("speed") and not e.is_echo():
		vp.set_input_as_handled()
		_set_speed(2 if speed == 1 else 1)
	elif e.is_action_pressed("skip") and not e.is_echo() and not ended:
		# Skipping leaves the screen: mark the input handled first.
		vp.set_input_as_handled()
		_skip_now()
	elif e.is_action_pressed("card_detail") and not e.is_echo():
		vp.set_input_as_handled()
		var f := vp.gui_get_focus_owner()
		if f != null and f.has_meta("slot"):
			for s in ["a", "b"]:
				if f in lanes[s].tiles:
					_on_point(s, f.get_meta("slot"), "pin")
		elif point["pinned"] != null:
			point = ResultMove.let_go(point)
			_render_detail(_last_view)
