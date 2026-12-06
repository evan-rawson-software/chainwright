## The UI play-through test: recorded runs (the golden "runs" suite, written by
## scripts/godot/make-golden.ts from the TypeScript bots) are played again through the real screens
## with real input events (tests/ui_driver.gd), and the run state must equal TypeScript's after every
## step. Along the way: save, quit and continue at several points; one fight per run is watched to
## the end (it moves on by itself); a damaged save, an outdated save, a refused save and a failed
## write. Any engine error or warning fails the test.
##
##   godot --headless --path godot --script res://tests/ui_play.gd [-- options]
##   options: --only <id>     just this recorded run (mouse input)
##            --kinds a,b     only these parts: mouse, keyboard, gamepad, saves (default all)
##
## Prints a line per run and a summary; exits 0 when everything matched, 1 otherwise.
extends SceneTree

const Driver = preload("res://tests/ui_driver.gd")
const Probes = preload("res://tests/probes.gd")
const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Content = preload("res://rules/sim/content.gd")
const Rivals = preload("res://rules/run/rivals.gd")
const Run = preload("res://rules/run/run.gd")
const Save = preload("res://rules/run/save.gd")
const Files = preload("res://app/files.gd")

const GOLDEN := "res://golden"
## Save, quit and start the game again after this many steps (and at the first reward and shop).
const RELAUNCH_EVERY := 29
## Fights are watched at this speed (the clock still never moves more than 100 ms a frame).
const WATCH_TIME_SCALE := 25.0


class Catch extends Logger:
	var lines: PackedStringArray = []
	var mutex := Mutex.new()

	func _log_error(function: String, file: String, line: int, code: String, rationale: String, _editor_notify: bool, error_type: int, _backtraces: Array[ScriptBacktrace]) -> void:
		mutex.lock()
		lines.append("%s: %s (%s:%d %s)" % ["WARNING" if error_type == 1 else "ERROR", rationale if rationale != "" else code, file, line, function])
		mutex.unlock()

	func _log_message(message: String, error: bool) -> void:
		if error:
			mutex.lock()
			lines.append("ERROR: " + message.strip_edges())
			mutex.unlock()


var catch := Catch.new()
var content: Dictionary
var drv: Driver
var only := ""
var kinds := PackedStringArray(["mouse", "keyboard", "gamepad", "saves"])
var failures := 0
var started := false
var stats := {"direct": 0, "steps": 0, "relaunches": 0, "relaunchPhases": {}, "watched": 0, "rivalFights": 0, "wins": 0, "losses": 0, "characters": {}, "actions": {}}
var forecast_us := PackedInt64Array()
var frame_us := PackedInt64Array()
var start_to_fight_us := PackedInt64Array()


func _initialize() -> void:
	OS.add_logger(catch)
	var args := OS.get_cmdline_user_args()
	var i := 0
	while i < args.size():
		match args[i]:
			"--only":
				only = args[i + 1]
				i += 1
			"--kinds":
				kinds = args[i + 1].split(",")
				i += 1
		i += 1
	_main.call_deferred()


func _process(_delta: float) -> bool:
	return false


func _main() -> void:
	started = true
	var t0 := Time.get_ticks_msec()
	Err.clear()
	content = Content.default_content()
	Rivals.default_rivals()
	var folder := OS.get_user_data_dir().path_join("ui-play-%d" % OS.get_process_id())
	DirAccess.make_dir_recursive_absolute(folder)
	drv = Driver.new(self, content, folder)
	var runs := _load_runs()
	if runs.is_empty():
		print("ui_play: cannot read the golden runs (run npm run godot:golden)")
		quit(2)
		return
	var plan := _plan(runs)
	for p: Dictionary in plan:
		if not kinds.has(p["kind"]):
			continue
		_clear(folder)
		var ok: bool = await _play(p["run"], p["kind"], p["watch"])
		if not ok:
			failures += 1
	if kinds.has("saves") and only == "":
		_clear(folder)
		if not await _save_cases(runs, folder):
			failures += 1
	_clear(folder)
	DirAccess.remove_absolute(folder)
	if catch.lines.size() > 0:
		failures += 1
		print("ui_play: %d engine error(s) or warning(s); the first ones:" % catch.lines.size())
		for l in catch.lines.slice(0, 8):
			print("    " + l)
	print("ui_play: %d steps; %d save/quit/continue (%s); %d fights watched to the end; %d rival fights; %d wins, %d losses; characters %s" % [
		stats["steps"], stats["relaunches"], ", ".join(PackedStringArray(stats["relaunchPhases"].keys())), stats["watched"], stats["rivalFights"], stats["wins"], stats["losses"], ", ".join(PackedStringArray(stats["characters"].keys()))])
	print("ui_play: inputs sent: %d mouse, %d keyboard, %d gamepad; %d one-card reorders sent as actions" % [drv.sent["mouse"], drv.sent["keyboard"], drv.sent["gamepad"], stats["direct"]])
	print("ui_play: timings: forecast after a reorder %s; start pressed to first fight frame %s; fight frame (script) %s" % [_ms(forecast_us), _ms(start_to_fight_us), _ms(frame_us)])
	print("ui_play: %s in %.1f s" % ["OK" if failures == 0 else "FAILED (%d)" % failures, (Time.get_ticks_msec() - t0) / 1000.0])
	quit(0 if failures == 0 else 1)


func _ms(us: PackedInt64Array) -> String:
	if us.is_empty():
		return "(none)"
	var a := Array(us)
	a.sort()
	@warning_ignore("integer_division")
	return "median %.2f ms, worst %.2f ms (n=%d)" % [a[a.size() / 2] / 1000.0, a[a.size() - 1] / 1000.0, a.size()]


func _clear(folder: String) -> void:
	for f in DirAccess.get_files_at(folder):
		DirAccess.remove_absolute(folder.path_join(f))


# ----- the recorded runs ----------------------------------------------------------------------

func _load_runs() -> Array:
	var out := []
	var manifest = JSON.parse_string(FileAccess.get_file_as_string(GOLDEN.path_join("manifest.json")))
	if manifest == null:
		return out
	for name in DirAccess.get_files_at(GOLDEN):
		if not name.contains("-runs-") or not name.ends_with(".jsonl.gz"):
			continue
		var bytes := FileAccess.get_file_as_bytes(GOLDEN.path_join(name))
		var lines := bytes.decompress_dynamic(-1, FileAccess.COMPRESSION_GZIP).get_string_from_utf8().split("\n", false)
		var i := 0
		while i < lines.size():
			var f := lines[i].split("\t")
			var h = JS.ints(JSON.parse_string(f[0]))
			var n: int = h.get("n", 0)
			if h["p"] == "replay" and h["a"].has("create"):
				var steps := lines.slice(i + 1, i + 1 + n)
				out.append(_summarise(h, f, steps))
			i += n + 1
	return out


func _summarise(h: Dictionary, f: PackedStringArray, steps: PackedStringArray) -> Dictionary:
	var acts := {}
	var outcome = null
	for s in steps:
		var g := s.split("\t")
		var sh = JSON.parse_string(g[0])
		if sh["a"] != null:
			acts[sh["a"]["type"]] = true
		for k in range(1, g.size() - 1, 2):
			if g[k] == "outcome":
				outcome = JSON.parse_string(g[k + 1])
	return {"id": h["id"], "create": h["a"]["create"], "head": f, "steps": steps, "acts": acts, "outcome": outcome}


## Which runs to play, with which input: for each character the shortest recorded win (else its
## shortest run with a shop, a rest and an event), with the mouse; one run with no rival pools
## (an elite stands in at Rival nodes); then one whole run with the keyboard only and one with the
## gamepad only.
func _plan(runs: Array) -> Array:
	if only != "":
		for r: Dictionary in runs:
			if r["id"] == only:
				return [{"run": r, "kind": "mouse", "watch": true}]
		return []
	var full := func(r: Dictionary) -> bool:
		for a in ["buyCard", "restHeal", "chooseEventOption", "reorderDeck", "finishFight"]:
			if not r["acts"].has(a):
				return false
		return true
	var by_len := runs.duplicate()
	by_len.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a["steps"].size() < b["steps"].size())
	var plan := []
	var used := {}
	var chars := []
	for r: Dictionary in by_len:
		if not chars.has(r["create"]["characterId"]):
			chars.append(r["create"]["characterId"])
	chars.sort()
	for ch in chars:
		var pick = null
		for r: Dictionary in by_len:
			if r["create"]["characterId"] == ch and r["outcome"] == "victory":
				pick = r
				break
		if pick == null:
			for r: Dictionary in by_len:
				if r["create"]["characterId"] == ch and full.call(r):
					pick = r
					break
		if pick != null:
			plan.append({"run": pick, "kind": "mouse", "watch": plan.is_empty()})
			used[pick["id"]] = true
	for r: Dictionary in by_len:
		if not used.has(r["id"]) and r["create"]["pools"] is Dictionary and r["create"]["pools"].is_empty() and full.call(r):
			plan.append({"run": r, "kind": "mouse", "watch": false})
			used[r["id"]] = true
			break
	var others := []
	for r: Dictionary in by_len:
		if not used.has(r["id"]) and full.call(r) and r["outcome"] != "victory" and r["acts"].has("buyRemoval") and r["acts"].has("pickEventCard") and r["steps"].size() >= 60:
			others.append(r)
	if others.size() > 0:
		plan.append({"run": others[0], "kind": "keyboard", "watch": true})
		for r: Dictionary in others:
			if r["create"]["characterId"] != others[0]["create"]["characterId"]:
				plan.append({"run": r, "kind": "gamepad", "watch": true})
				break
	return plan


func _pairs(fields: PackedStringArray, from: int) -> Dictionary:
	var p := {}
	var i := from
	while i + 1 < fields.size():
		p[fields[i]] = fields[i + 1]
		i += 2
	return p


## The state equals TypeScript's (every key, the same JSON text).
func _same(id: String, where: String, s, exp: Dictionary, keys_text: String) -> bool:
	if s == null:
		return _fail(id, where, "there is no run")
	var keys := []
	for k in s:
		var v = s[k]
		if v is StringName and v == JS.UNDEFINED:
			continue
		keys.append(k)
		var t := JS.stringify(v)
		if t != exp.get(k, "<absent>"):
			return _fail(id, where, "key %s differs:\n      want %s\n      got  %s" % [k, str(exp.get(k)).left(300), t.left(300)])
	if JS.stringify(keys) != keys_text:
		return _fail(id, where, "state keys differ: want %s got %s" % [keys_text, JS.stringify(keys)])
	return true


func _fail(id: String, where: String, why: String) -> bool:
	print("FAIL ui | %s | %s\n    %s" % [id, where, why])
	if drv.failure != "":
		print("    driver: " + drv.failure)
		drv.failure = ""
	if drv.app != null and is_instance_valid(drv.app):
		print("    on screen: %s, phase %s, notice: %s" % [drv.app.screen_name, drv.app.run["phase"] if drv.app.run != null else "-", drv.app._notice_text.text if drv.app._notice.visible else "-"])
	return false


# ----- one run --------------------------------------------------------------------------------

func _play(r: Dictionary, kind: String, watch: bool) -> bool:
	var id: String = r["id"]
	var t0 := Time.get_ticks_msec()
	var cr: Dictionary = r["create"]
	stats["characters"][cr["characterId"]] = true
	var exp := _pairs(r["head"], 1)
	var keys_text: String = exp["@keys"]
	await drv.boot()
	var app := drv.app
	if app.screen_name != "select":
		return _fail(id, "start", "the game did not open on character select (%s)" % app.screen_name)
	app.pending_seed = cr["seed"]
	app.rival_pools = Probes.pools_of(cr["pools"])
	var play := _find(app.screen, "act", {"newRun": cr["characterId"]})
	if play == null or not await drv.press(play, kind):
		return _fail(id, "start", "no Play button for " + cr["characterId"])
	await drv.frames(1)
	if not _same(id, "start", app.run, exp, keys_text):
		return false
	var watched := not watch
	var n := 0
	var since := 0
	var seen_phase := {}
	for line: String in r["steps"]:
		var f := line.split("\t")
		var sh = JS.ints(JSON.parse_string(f[0]))
		var p := _pairs(f, 1)
		if sh["a"] == null or p.has("@err"):
			continue
		var a: Dictionary = sh["a"]
		var where := "step %d %s (%s)" % [sh["step"], a["type"], kind]
		var before = drv.app.run
		var ok: bool
		if a["type"] == "finishFight" and not watched:
			watched = true
			ok = await _watch_fight()
		else:
			ok = await _do(a, kind)
		if not ok:
			return _fail(id, where, "the screen could not do it")
		if is_same(before, drv.app.run):
			return _fail(id, where, "the run did not change")
		stats["actions"][a["type"]] = stats["actions"].get(a["type"], 0) + 1
		n += 1
		since += 1
		for k in p:
			exp[k] = p[k]
		if p.has("@keys"):
			keys_text = p["@keys"]
		if not _same(id, where, drv.app.run, exp, keys_text):
			return false
		# Save, quit and continue: every so often, and the first time at a reward, a shop or an event.
		var phase: String = drv.app.run["phase"]
		var first: bool = phase in ["reward", "shop", "event", "fight", "floorCleared"] and not seen_phase.has(phase)
		seen_phase[phase] = true
		if since >= RELAUNCH_EVERY or first:
			since = 0
			if not await _relaunch(id, where, kind):
				return false
	stats["steps"] += n
	var run: Dictionary = drv.app.run
	for h: Dictionary in run["history"]:
		if h["nodeType"] == "rival":
			stats["rivalFights"] += 1
	if run["outcome"] == "victory":
		stats["wins"] += 1
	elif run["outcome"] != null:
		stats["losses"] += 1
	if drv.app.screen_name != "over" and run["phase"] == "over":
		return _fail(id, "end", "the run is over but the screen is " + drv.app.screen_name)
	print("ok   ui | %s | %s | %d steps | %.1f s" % [id, kind, n, (Time.get_ticks_msec() - t0) / 1000.0])
	return true


func _find(root: Node, k: String, v) -> Control:
	var found := Driver.find_meta(root, k, v)
	return found[0] if found.size() > 0 else null


## Quit (the app goes away) and start the game again: the title offers Continue, which must bring
## back exactly the same run on the same screen.
func _relaunch(id: String, where: String, kind: String) -> bool:
	var before := JS.stringify(drv.app.run)
	var phase: String = drv.app.run["phase"]
	await drv.boot()
	if drv.app.screen_name != "title":
		return _fail(id, where + " relaunch", "the game did not open on the title (%s)" % drv.app.screen_name)
	var cont := Driver.find_named(drv.app.screen, "Continue")
	if not await drv.press(cont, kind):
		return _fail(id, where + " relaunch", "cannot press Continue")
	if JS.stringify(drv.app.run) != before:
		return _fail(id, where + " relaunch", "the run came back different")
	if drv.app.screen_name != phase:
		return _fail(id, where + " relaunch", "continued on %s, not %s" % [drv.app.screen_name, phase])
	stats["relaunches"] += 1
	stats["relaunchPhases"][phase] = true
	return true


# ----- actions --------------------------------------------------------------------------------

## Do one run action the way a player would on the screen showing now.
func _do(a: Dictionary, kind: String) -> bool:
	var app := drv.app
	app.clock_offset_ms += 1000
	var t: String = a["type"]
	match t:
		"chooseNode":
			var node := _find(app.screen, "act", {"type": "selectNode", "nodeId": a["nodeId"]})
			if node == null:
				drv.failure = "no map node %s on %s" % [a["nodeId"], app.screen_name]
				return false
			if not await drv.press(node, kind):
				return false
			var go := _find(app.screen, "act", a)
			if go == null:
				drv.failure = "no Go button for %s after pressing its node (selected: %s)" % [a["nodeId"], app.screen._selected]
				return false
			return await drv.press(go, kind)
		"startFight":
			var b := _find(app.screen, "act", a)
			var t0 := Time.get_ticks_usec()
			if not await drv.press(b, kind):
				return false
			if app.screen_name == "fight":
				start_to_fight_us.append(Time.get_ticks_usec() - t0)
			return true
		"finishFight":
			if app.screen_name != "fight":
				drv.failure = "not on the fight screen"
				return false
			if app.screen.ended:
				# Played out already: its result button moves on.
				return await drv.press(Driver.find_named(app.screen, "Result"), kind)
			match kind:
				"mouse":
					return await drv.press(Driver.find_named(app.screen, "Skip"), kind)
				"keyboard":
					await drv.key(KEY_K)
				"gamepad":
					await drv.pad(JOY_BUTTON_BACK)
			return true
		"restUpgrade":
			return await _pick_from(Driver.find_named(app.screen, "Toggle"), app.screen, a, kind)
		"buyRemoval", "buyUpgrade":
			var panel := Driver.find_named(app.screen, "removal" if t == "buyRemoval" else "upgrade")
			if panel == null:
				drv.failure = "no shop panel"
				return false
			return await _pick_from(Driver.find_named(panel, "Toggle"), panel, a, kind)
		"pickEventCard":
			return await _pick_from(null, app.screen, a, kind)
		"reorderDeck":
			return await _reorder(a["deck"], kind)
	var b := _find(app.screen, "act", a)
	if b == null:
		drv.failure = "no button for %s on %s" % [JSON.stringify(a), app.screen_name]
		return false
	return await drv.press(b, kind)


## A card from the deck picker: open it (if it has a toggle), choose the card, press the action,
## and confirm when asked.
func _pick_from(toggle: Control, where: Control, a: Dictionary, kind: String) -> bool:
	var app := drv.app
	if toggle != null and not await drv.press(toggle, kind):
		return false
	var row := _find(where, "pick", a["index"])
	if not await drv.press(row, kind):
		return false
	app.clock_offset_ms += 1000
	var go := _find(where, "act", a)
	var before = app.run
	if not await drv.press(go, kind):
		return false
	if is_same(before, app.run) and app.dialog != null:
		var ok := Driver.find_named(app.dialog, "Confirm")
		if not await drv.press(ok, kind):
			return false
	return true


## Put the deck in this order on the deck screen: pick up a card, move it, drop it (keyboard or
## gamepad), or drag it (mouse); then go back.
func _reorder(target: Array, kind: String) -> bool:
	var app := drv.app
	if target.size() < 2:
		# The bots "reorder" a one-card deck; no screen can (in the web version either), since only a
		# move saves the order. Sent to the app as the action itself, and counted.
		stats["direct"] += 1
		return app.act({"type": "reorderDeck", "deck": target})
	var open := Driver.find_named(app.screen, "OpenDeck")
	if open == null:
		drv.failure = "no Open deck button on " + app.screen_name
		return false
	if not await drv.press(open, kind):
		return false
	if app.screen_name != "arrange":
		drv.failure = "Open deck did not open the deck"
		return false
	var cur: Array = app.run["deck"].duplicate()
	var moves := []
	for i in target.size():
		if JS.stringify(cur[i]) == JS.stringify(target[i]):
			continue
		var j := i + 1
		while j < cur.size() and JS.stringify(cur[j]) != JS.stringify(target[i]):
			j += 1
		if j >= cur.size():
			drv.failure = "the order asked for is not a reordering of the deck"
			return false
		moves.append([j, i])
		var e = cur[j]
		cur.remove_at(j)
		cur.insert(i, e)
	if moves.is_empty():
		# The same order again (the bots do this): move a card one place and back.
		moves = [[1, 0], [1, 0]]
	for m: Array in moves:
		if not await _move(m[0], m[1], kind):
			return false
		forecast_us.append(app.screen.last_forecast_us)
	if kind == "mouse":
		return await drv.press(Driver.find_named(app.screen, "Back"), kind)
	await drv.cancel(kind)
	return app.screen_name != "arrange"


func _move(from: int, to: int, kind: String) -> bool:
	var s: Control = drv.app.screen
	var tile: Control = s._items[from]["tile"]
	var want := []
	for it in s._items:
		want.append(it["key"])
	var k = want[from]
	want.remove_at(from)
	want.insert(to, k)
	if kind == "mouse":
		await drv.bring_into_view(tile)
		var centers := []
		for bx: Dictionary in s._layout["cards"]:
			centers.append(bx["left"] + bx["width"] / 2.0)
		var start := tile.get_screen_transform() * (tile.size / 2)
		var dx: float = (centers[to] - 3.0) - centers[from]
		await drv.mouse_move(start)
		await drv.mouse_button(start, true)
		for step in range(1, 7):
			await drv.mouse_move(start + Vector2(dx * step / 6.0, 0), true)
		await drv.mouse_button(start + Vector2(dx, 0), false)
		drv.sent["mouse"] += 1
	else:
		if not await drv.focus_to(tile, kind):
			return false
		await drv.accept(kind)
		for i in from - to:
			if kind == "gamepad":
				await drv.pad(JOY_BUTTON_DPAD_LEFT)
			else:
				await drv.key(KEY_LEFT)
		await drv.accept(kind)
	var got := []
	for it in s._items:
		got.append(it["key"])
	if got != want:
		drv.failure = "the card did not land where it was put (%s, want %s)" % [str(got), str(want)]
		return false
	return true


## Watch the fight to the end: no input; it moves on by itself (result_move.gd).
func _watch_fight() -> bool:
	var app := drv.app
	if app.screen_name != "fight":
		drv.failure = "not on the fight screen"
		return false
	var s: Control = app.screen
	Engine.time_scale = WATCH_TIME_SCALE
	var frames := 0
	while app.screen == s and frames < 20000:
		await drv.frames(1)
		frames += 1
		if is_instance_valid(s) and app.screen == s:
			frame_us.append(s.last_frame_us)
	Engine.time_scale = 1.0
	if app.screen == s:
		drv.failure = "the fight never moved on (clock %.0f of %.0f, ended %s, paused %s, point %s, mover %s, window mode %d)" % [s.ft, s._stop_at(), s.ended, s.paused, s.point, s.mover, s.get_window().mode]
		return false
	stats["watched"] += 1
	return true


# ----- saves ----------------------------------------------------------------------------------

## A damaged save, an outdated save, a refused save (a card this game does not have) and a write
## that fails: the web version's words, the old save kept, and no crash.
func _save_cases(runs: Array, folder: String) -> bool:
	var ok := true
	var run_file := folder.path_join("run.json")
	var cr: Dictionary = runs[0]["create"]
	Err.clear()
	var state = Run.create_run(cr["seed"], cr["characterId"], Probes.pools_of(cr["pools"]), content)
	var good := Save.serialize_run(state)
	var cases := {
		"damaged": "{\"format\":\"chainwright-run\",\"vers",
		"outdated": good.replace("\"version\":%d" % Save.RUN_SAVE_VERSION, "\"version\":0"),
		"refused": good.replace("\"actions\":[]", "\"actions\":[{\"type\":\"draftPick\",\"index\":99}]"),
		"not json": "nothing like a save",
		# The Stage 9 review: a byte-order mark (refused, as JSON.parse refuses it) and deep nesting
		# (refused cleanly, never a stack overflow).
		"byte-order mark": String.chr(0xFEFF) + good,
		"deep nesting": "[".repeat(100000) + "]".repeat(100000),
	}
	for name in cases:
		_clear(folder)
		Files.write_text(run_file, cases[name])
		await drv.boot()
		var app := drv.app
		var notice: String = app._notice_text.text if app._notice.visible else ""
		var prefix := "Your saved run could not be loaded, so a new run starts. ("
		if app.screen_name != "select" or not notice.begins_with(prefix):
			ok = _fail("saves", name, "expected character select with the notice, got %s: \"%s\"" % [app.screen_name, notice])
			continue
		if Files.read_text(folder.path_join("run-unreadable.json")) != cases[name]:
			ok = _fail("saves", name, "the unreadable save was not kept aside")
			continue
		print("ok   ui | save %s | %s" % [name, notice])
	# A write that fails: the notice, and the previous save still there.
	_clear(folder)
	Files.write_text(run_file, good)
	await drv.boot()
	var app := drv.app
	await drv.press(Driver.find_named(app.screen, "Continue"), "mouse")
	Files.fail_writes = true
	var b := Driver.find_meta(app.screen, "act", {"type": "draftPick", "index": 0})
	app.clock_offset_ms += 1000
	await drv.press(b[0] if b.size() > 0 else null, "mouse")
	Files.fail_writes = false
	var notice: String = app._notice_text.text if app._notice.visible else ""
	if notice != app.TEXT["saveFailed"]:
		ok = _fail("saves", "failed write", "expected the save warning, got \"%s\"" % notice)
	elif FileAccess.get_file_as_string(run_file) != good:
		ok = _fail("saves", "failed write", "the previous save was changed")
	elif app.run["deck"].size() != 1:
		ok = _fail("saves", "failed write", "the pick was not kept in the running game")
	else:
		print("ok   ui | save failed write | %s" % notice)
	return ok
