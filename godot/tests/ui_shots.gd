## Screenshots of every screen, rendered for real (not headless):
##   xvfb-run -a godot --rendering-driver opengl3 --path godot --script res://tests/ui_shots.gd -- \
##       --out <folder> --size 1280x720 [--effects full|reduced|off]
## Recorded runs (the golden "runs" suite) are stepped through the rules to reach each phase; each
## screen is drawn by the app as a player would see it, then saved as <folder>/<size>-<name>.png.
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
const EventView = preload("res://view/event_view.gd")
const Shop = preload("res://rules/run/shop.gd")

var out := "user://shots"
var size := Vector2i(1280, 720)
var effects := "full"
var content: Dictionary
var drv: Driver
var tag := ""
var taken := 0


func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	var i := 0
	while i < args.size():
		match args[i]:
			"--out":
				out = args[i + 1]
				i += 1
			"--size":
				var p := args[i + 1].split("x")
				size = Vector2i(int(p[0]), int(p[1]))
				i += 1
			"--effects":
				effects = args[i + 1]
				i += 1
		i += 1
	tag = "%dx%d" % [size.x, size.y]
	_main.call_deferred()


func _main() -> void:
	DisplayServer.window_set_size(size)
	root.size = size
	DirAccess.make_dir_recursive_absolute(out)
	Err.clear()
	content = Content.default_content()
	Rivals.default_rivals()
	var folder := OS.get_user_data_dir().path_join("ui-shots-%d" % OS.get_process_id())
	DirAccess.make_dir_recursive_absolute(folder)
	for f in DirAccess.get_files_at(folder):
		DirAccess.remove_absolute(folder.path_join(f))
	drv = Driver.new(self, content, folder)
	drv.window = size
	Files.write_text(folder.path_join("settings.json"), JSON.stringify({"effects": effects, "fullscreen": false, "displayName": ""}))
	var runs := _runs()
	# A fresh start: character select.
	await drv.boot()
	await shot("select")
	# A run that wins (every phase), then one that loses.
	var win = null
	var loss = null
	for r: Dictionary in runs:
		if win == null and r["outcome"] == "victory" and r["acts"].has("pickEventCard") and r["acts"].has("buyRemoval"):
			win = r
		if loss == null and r["outcome"] == "defeat" and r["steps"].size() > 60:
			loss = r
	await _walk(win, "")
	await _walk(loss, "loss-")
	# A damaged save.
	Files.write_text(folder.path_join("run.json"), "{\"format\":\"chainwright-run\",\"vers")
	await drv.boot()
	await shot("damaged-save")
	for f in DirAccess.get_files_at(folder):
		DirAccess.remove_absolute(folder.path_join(f))
	DirAccess.remove_absolute(folder)
	print("ui_shots: %d screenshots at %s in %s" % [taken, tag, ProjectSettings.globalize_path(out)])
	quit(0)


func shot(name: String) -> void:
	await drv.frames(4)
	await RenderingServer.frame_post_draw
	var img := root.get_texture().get_image()
	img.save_png(out.path_join("%s-%s.png" % [tag, name]))
	taken += 1


func _runs() -> Array:
	var outv := []
	for name in DirAccess.get_files_at("res://golden"):
		if not name.contains("-runs-"):
			continue
		var lines := FileAccess.get_file_as_bytes("res://golden".path_join(name)).decompress_dynamic(-1, FileAccess.COMPRESSION_GZIP).get_string_from_utf8().split("\n", false)
		var i := 0
		while i < lines.size():
			var h = JS.ints(JSON.parse_string(lines[i].split("\t")[0]))
			var n: int = h.get("n", 0)
			if h["a"].has("create"):
				var steps := lines.slice(i + 1, i + 1 + n)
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
				outv.append({"id": h["id"], "create": h["a"]["create"], "steps": steps, "acts": acts, "outcome": outcome})
			i += n + 1
	return outv


## Step a recorded run through the rules; the first time each phase (and some in-between states)
## comes up, show it in the app and take a picture.
func _walk(r, prefix: String) -> void:
	if r == null:
		return
	var cr: Dictionary = r["create"]
	await drv.boot()
	var app := drv.app
	app.pending_seed = cr["seed"]
	app.rival_pools = Probes.pools_of(cr["pools"])
	app.new_run(cr["characterId"])
	var seen := {}
	var deck_shot := false
	var fight_n := 0
	for line: String in r["steps"]:
		var sh = JS.ints(JSON.parse_string(line.split("\t")[0]))
		if sh["a"] == null or line.contains("\t@err\t"):
			continue
		var phase: String = app.run["phase"]
		var key := phase
		if phase == "event":
			key = "event-" + str(EventView.event_screen(app.run, content)["stage"]["kind"])
		if phase == "shop" and Shop.shop_view(app.run, content)["removal"]["canBuy"]:
			key = "shop-buy"
		if phase == "fight" and app.run["history"].size() > 0 and Run.current_fight(app.run) != null and Run.current_fight(app.run)["nodeType"] == "rival":
			key = "fight-rival"
		if not seen.has(key) and prefix == "":
			seen[key] = true
			await drv.frames(1)
			await _phase_shots(key)
		if phase == "fight":
			fight_n += 1
			if fight_n == 2 or (prefix != "" and r["steps"].size() > 0 and not seen.has("loss-fight")):
				pass
		if not deck_shot and phase == "map" and app.run["deck"].size() >= 8 and prefix == "":
			deck_shot = true
			app.show_deck()
			await shot("arrange")
			var s: Control = app.screen
			s._select(s._items[2]["key"], true)
			await shot("arrange-selected")
			app.go()
		Err.clear()
		var ns = Run.apply_action(app.run, sh["a"], content)
		Err.clear()
		if ns == null:
			continue
		app.run = ns
		app.go(sh["a"]["type"] == "finishFight")
	await drv.frames(2)
	await shot(prefix + "summary")
	if prefix == "":
		app.show_title()
		await shot("title-over")


func _phase_shots(key: String) -> void:
	var app := drv.app
	match key:
		"draft":
			await shot("draft")
		"map":
			await shot("map")
			var sel: Array = Run.selectable_nodes(app.run)
			if sel.size() > 0:
				app.screen._select(sel[0])
				await shot("map-selected")
			# The title with a saved run, and the settings screen.
			app.show_title()
			await shot("title")
			app.show_settings()
			await shot("settings")
			app.go()
		"encounter":
			await shot("encounter")
		"fight":
			var s: Control = app.screen
			s._set_paused(true)
			s.ft = minf(s._stop_at(), 3200.0)
			s.t = minf(s.ft, s.result["endMs"])
			s._render(true)
			await shot("fight-early")
			s.ft = minf(s._stop_at(), s.result["endMs"] * 0.6)
			s.t = minf(s.ft, s.result["endMs"])
			s._render(true)
			var tile: Control = s.lanes["b"].tiles[0]
			s._on_point("b", 0, "pin")
			await shot("fight-mid")
			s._on_point("b", 0, "pin")
			s.ft = s._stop_at() - 400.0
			s.t = minf(s.ft, s.result["endMs"])
			s._render(true)
			await shot("fight-end")
		"reward":
			await shot("reward")
		"rest":
			await shot("rest")
			var t := Driver.find_named(app.screen, "Toggle")
			if t != null and not (t as Button).disabled:
				(t as Button).pressed.emit()
				var p: Control = app.screen._picker
				var b: Control = p.first_button()
				if b != null:
					app.clock_offset_ms += 1000
					(b as Button).pressed.emit()
				await shot("rest-upgrade")
			app.go()
		"fight-rival":
			var s: Control = app.screen
			s._set_paused(true)
			s.ft = minf(s._stop_at(), s.result["endMs"] * 0.4)
			s.t = minf(s.ft, s.result["endMs"])
			s._render(true)
			await shot("fight-rival")
		"shop":
			await shot("shop")
		"shop-buy":
			var panel := Driver.find_named(app.screen, "removal")
			var t := Driver.find_named(panel, "Toggle") if panel != null else null
			if t != null:
				(t as Button).pressed.emit()
				app.screen.scroller.ensure_control_visible(t)
				await shot("shop-removal")
				var p: Control = app.screen._pickers["removal"]
				var b: Control = p.first_button()
				if b != null:
					app.clock_offset_ms += 1000
					(b as Button).pressed.emit()
					app.clock_offset_ms += 1000
					var go: Button = p.go_button()
					go.pressed.emit()
					await shot("shop-confirm")
					app._close_dialog(false)
			app.go()
		"floorCleared":
			await shot("floor-cleared")
		_:
			if key.begins_with("event"):
				await shot(key)
