## Parity runner: replays the golden values written by scripts/godot/make-golden.ts through the
## GDScript rules and compares every value with what TypeScript returned.
##
##   godot --headless --path godot --script res://tests/parity.gd [-- options]
##   options: --golden <dir>     golden folder (default: res://golden, i.e. godot/golden)
##            --suite a,b        only these suites (the legality cache then sees fewer calls)
##            --max-reports <n>  differences reported in full per suite (default 3)
##
## Prints one summary line per suite and exits 0 when every value matches, 1 on any difference,
## 2 when the goldens are missing or unreadable, 3 when the runner itself failed. A difference is
## reported with its case, step, the path of the first differing value, and both values; the whole
## expected and actual values are written next to the goldens (report/).
extends SceneTree

const Probes = preload("res://tests/probes.gd")
const ViewProbes = preload("res://tests/view_probes.gd")
const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Content = preload("res://rules/sim/content.gd")
const Rivals = preload("res://rules/run/rivals.gd")
const Run = preload("res://rules/run/run.gd")
const Save = preload("res://rules/run/save.gd")
const RunLink = preload("res://rules/run/run_link.gd")
const Tutorial = preload("res://rules/tutorial/tutorial.gd")

## Counts the engine's errors (a script error in the rules is a failure even when the values match).
class ErrorCounter extends Logger:
	var count := 0
	var first := ""

	func _log_error(function: String, file: String, line: int, code: String, rationale: String, _editor_notify: bool, _error_type: int, _backtraces: Array[ScriptBacktrace]) -> void:
		count += 1
		if first == "":
			first = "%s (%s:%d %s)" % [rationale if rationale != "" else code, file, line, function]

	func _log_message(_message: String, _error: bool) -> void:
		pass


var errors := ErrorCounter.new()
var golden_dir := "res://golden"
var only := PackedStringArray()
var max_reports := 3
var content: Dictionary
var started := false

# Per suite.
var suite := ""
var cases := 0
var failed := 0
var reports := 0
var report_n := 0
var case_us := PackedInt64Array()


func _process(_delta: float) -> bool:
	if started:
		# _main stopped on a script error in the runner itself (the error is printed above).
		printerr("parity: the runner stopped on a script error")
		quit(3)
		return true
	started = true
	var code = _main()
	quit(3 if code == null else code)
	return true


func _args() -> void:
	var a := OS.get_cmdline_user_args()
	var i := 0
	while i < a.size():
		match a[i]:
			"--golden":
				golden_dir = a[i + 1]
				i += 1
			"--suite":
				only = a[i + 1].split(",", false)
				i += 1
			"--max-reports":
				max_reports = int(a[i + 1])
				i += 1
		i += 1


func _main() -> int:
	_args()
	OS.add_logger(errors)
	var t0 := Time.get_ticks_msec()
	var dir := golden_dir if golden_dir.begins_with("res://") or golden_dir.begins_with("/") else ProjectSettings.globalize_path("res://").path_join(golden_dir)
	var manifest_text := FileAccess.get_file_as_string(dir.path_join("manifest.json"))
	if manifest_text == "":
		printerr("parity: no goldens in %s (run `npm run godot:golden` first)" % dir)
		return 2
	var manifest = JSON.parse_string(manifest_text)
	var rdir := (ProjectSettings.globalize_path(dir) if dir.begins_with("res://") else dir).path_join("report")
	# Reports from an earlier run (the folder does not exist on a fresh checkout).
	if DirAccess.dir_exists_absolute(rdir):
		for f in DirAccess.get_files_at(rdir):
			DirAccess.remove_absolute(rdir.path_join(f))
	var files := DirAccess.get_files_at(dir)
	var names := []
	for f in files:
		if f.ends_with(".jsonl.gz"):
			names.append(f)
	names.sort()

	# As the TypeScript modules do when they load: content, the bundled rival pools, the tutorial.
	content = Content.default_content()
	Rivals.default_rivals()
	Tutorial.default_tutorial()
	if Err.failed():
		printerr("parity: the bundled content does not load: ", Err.take())
		return 3
	print("parity: golden set \"%s\" from %s" % [manifest["set"], dir])
	# An unknown suite name, or nothing to run, is an error (never "0 cases, 0 failed").
	var known := []
	for entry in manifest["suites"]:
		known.append(entry["name"])
	for name in only:
		if not known.has(name):
			printerr("parity: unknown suite \"%s\" (the goldens have: %s)" % [name, ", ".join(PackedStringArray(known))])
			return 2
	if known.is_empty():
		printerr("parity: the golden manifest lists no suites")
		return 2

	var total := 0
	var total_failed := 0
	for entry in manifest["suites"]:
		var name: String = entry["name"]
		if only.size() > 0 and not only.has(name):
			continue
		suite = name
		cases = 0
		failed = 0
		reports = 0
		case_us = PackedInt64Array()
		var ts := Time.get_ticks_msec()
		for f in names:
			if f.get_slice("-", 1) != name:
				continue
			if not _file(dir.path_join(f)):
				return 2
		var ms := Time.get_ticks_msec() - ts
		var line := "  %-10s %6d cases  %6d failed  %7.1fs" % [name, cases, failed, ms / 1000.0]
		if cases != int(entry["cases"]):
			line += "  (expected %d cases)" % int(entry["cases"])
			failed += 1
		if name == "battles" or name == "runs":
			line += "  " + _timing()
		if name == "battles":
			line += "; simulateBattle alone: " + _timing_of(Probes.battle_us)
		print(line)
		total += cases
		total_failed += failed
	if errors.count > 0:
		print("parity: %d engine or script errors while replaying; the first: %s" % [errors.count, errors.first])
		total_failed += 1
	if total == 0:
		printerr("parity: no cases were run")
		return 2
	print("parity: %d cases, %d failed, %.1fs" % [total, total_failed, (Time.get_ticks_msec() - t0) / 1000.0])
	return 0 if total_failed == 0 else 1


func _timing() -> String:
	return "per case: " + _timing_of(case_us)


func _timing_of(us: PackedInt64Array) -> String:
	if us.is_empty():
		return ""
	var a := Array(us)
	a.sort()
	@warning_ignore("integer_division")
	return "median %.1f ms, worst %.1f ms" % [a[a.size() / 2] / 1000.0, a[a.size() - 1] / 1000.0]


## One golden file: every case in it. False when the file cannot be read.
func _file(path: String) -> bool:
	var bytes := FileAccess.get_file_as_bytes(path)
	if bytes.is_empty():
		printerr("parity: cannot read ", path)
		return false
	var text := bytes.decompress_dynamic(-1, FileAccess.COMPRESSION_GZIP).get_string_from_utf8()
	var lines := text.split("\n", false)
	var i := 0
	while i < lines.size():
		var fields := lines[i].split("\t")
		var h = JSON.parse_string(fields[0])
		if h == null or not (h is Dictionary):
			printerr("parity: unreadable line in ", path)
			return false
		h = JS.ints(h)
		cases += 1
		var t := Time.get_ticks_usec()
		var ok
		if h["p"] == "replay" or h["p"] == "viewreplay":
			var n: int = h["n"]
			var steps := lines.slice(i + 1, i + 1 + n)
			ok = _replay(h, fields, steps) if h["p"] == "replay" else _view_replay(h, fields, steps)
			i += n + 1
		else:
			ok = _case(h, fields)
			i += 1
		case_us.append(Time.get_ticks_usec() - t)
		if ok == null:
			Err.clear()
			failed += 1
			_fail(h["id"], "", "the case stopped on a script error (see above)", null, null)
		elif not ok:
			failed += 1
	return true


## One case: run the probe, compare its outcome's JSON text with TypeScript's.
func _case(h: Dictionary, fields: PackedStringArray) -> bool:
	Err.clear()
	var p: String = h["p"]
	var got := ViewProbes.run(p, h["a"], content) if p.begins_with("v.") else Probes.run(p, h["a"], content)
	if got.has("unknown"):
		return _fail(h["id"], "", "unknown probe " + h["p"], null, null)
	var text := JS.stringify(got)
	if text == fields[2]:
		return true
	return _fail(h["id"], "", "", fields[2], text)


# ---------------------------------------------------------------------------
# Replays: a run state after every call to the run module
# ---------------------------------------------------------------------------

## Pairs (name, JSON text) of a line from field `from`.
func _pairs(fields: PackedStringArray, from: int) -> Dictionary:
	var p := {}
	var i := from
	while i + 1 < fields.size():
		p[fields[i]] = fields[i + 1]
		i += 2
	return p


## Every container in `v`, at any depth, made read-only. Rules functions return new states and never
## change the one they were given (as in the TypeScript rules); a replayed state is frozen before each
## action, so a change in place cannot write (Godot prints an error and leaves the value as it was),
## and the resulting state differs from the golden.
static func freeze(v) -> void:
	if v is Dictionary:
		var d: Dictionary = v
		if d.is_read_only():
			return
		for k in d:
			freeze(d[k])
		d.make_read_only()
	elif v is Array:
		var a: Array = v
		if a.is_read_only():
			return
		for x in a:
			freeze(x)
		a.make_read_only()


func _replay(h: Dictionary, fields: PackedStringArray, steps: PackedStringArray):
	var id: String = h["id"]
	var c := content
	var exp := _pairs(fields, 1)
	var keys_text: String = exp["@keys"]
	var views_text: String = exp["@views"]
	Err.clear()
	var s
	if h["a"].has("create"):
		var cr: Dictionary = h["a"]["create"]
		s = Run.create_run(cr["seed"], cr["characterId"], Probes.pools_of(cr["pools"]), c)
		if Err.failed():
			return _fail(id, "createRun", "refused: " + str(Err.take()["message"]), null, null)
	else:
		s = {}
		for k in JSON.parse_string(keys_text):
			s[k] = JS.parse_trusted(exp[k])
	var prev := {}
	if not _same_state(id, "start", s, exp, keys_text, views_text, prev, true):
		return false
	for line in steps:
		var f := line.split("\t")
		var sh = JS.ints(JSON.parse_string(f[0]))
		var p := _pairs(f, 1)
		var where := "step %d %s" % [sh["step"], JSON.stringify(sh["a"])]
		if sh["a"] == null:
			# The end of a run: what it shares, its save and its run link.
			var x := {
				"shareable": Probes.call_(func(): return Rivals.shareable_snapshots(s, "", c)),
				"save": Probes.call_(func(): return Save.serialize_run(s)),
				"link": Probes.call_(func(): return RunLink.run_link_payload(s, sh["x"]["name"], c)),
			}
			for k in p:
				var t := JS.stringify(x[k])
				if t != p[k]:
					return _fail(id, where + " " + k, "", p[k], t)
			continue
		Err.clear()
		freeze(s)
		var ns = Run.apply_action(s, sh["a"], c)
		if p.has("@err"):
			var want = JSON.parse_string(p["@err"])
			if not Err.failed():
				return _fail(id, where, "TypeScript refused the action (%s) but the port accepted it" % want["message"], null, null)
			var e = Err.take()
			if e["kind"] != want["kind"] or e["message"] != want["message"]:
				return _fail(id, where, "refused differently", p["@err"], JS.stringify({"kind": e["kind"], "message": e["message"]}))
			continue
		if Err.failed():
			return _fail(id, where, "the port refused the action: " + str(Err.take()["message"]), null, null)
		s = ns
		for k in p:
			exp[k] = p[k]
		if p.has("@keys"):
			keys_text = p["@keys"]
		if p.has("@views"):
			views_text = p["@views"]
		if not _same_state(id, where, s, exp, keys_text, views_text, prev, false):
			return false
	return true


## A recorded run replayed through the rules, with what the screens say (godot/view) compared after
## every step (Stage 10: scripts/godot/view-golden.ts).
func _view_replay(h: Dictionary, fields: PackedStringArray, steps: PackedStringArray):
	var id: String = h["id"]
	var cr: Dictionary = h["a"]["create"]
	Err.clear()
	var s = Run.create_run_with_slots(cr["seed"], cr["characterId"], cr["rivals"], content)
	if Err.failed():
		return _fail(id, "createRunWithSlots", "refused: " + str(Err.take()["message"]), null, null)
	var exp := _pairs(fields, 1)
	if not _same_ui(id, "start", s, exp):
		return false
	for line in steps:
		var f := line.split("\t")
		var sh = JS.ints(JSON.parse_string(f[0]))
		var where := "step %d %s" % [sh["step"], JSON.stringify(sh["a"])]
		Err.clear()
		freeze(s)
		var ns = Run.apply_action(s, sh["a"], content)
		if Err.failed():
			return _fail(id, where, "the port refused the action: " + str(Err.take()["message"]), null, null)
		s = ns
		var p := _pairs(f, 1)
		for k in p:
			exp[k] = p[k]
		if not _same_ui(id, where, s, exp):
			return false
	return true


func _same_ui(id: String, where: String, s: Dictionary, exp: Dictionary) -> bool:
	Err.clear()
	var names := []
	for kv in ViewProbes.ui_texts(s, content):
		names.append(kv[0])
		if kv[1] != exp.get(kv[0], "<absent>"):
			return _fail(id, where + " " + kv[0], "", exp.get(kv[0]), kv[1])
	if names.size() != exp.size():
		return _fail(id, where, "screen parts differ", JS.stringify(exp.keys()), JS.stringify(names))
	return true


## Compare a state with the expected key texts. A key whose value is the very same object as at the
## previous step (and unchanged in TypeScript) is not printed again.
func _same_state(id: String, where: String, s: Dictionary, exp: Dictionary, keys_text: String, views_text: String, prev: Dictionary, full: bool) -> bool:
	var keys := []
	for k in s:
		var v = s[k]
		if v is StringName and v == JS.UNDEFINED:
			continue
		keys.append(k)
		if not full and prev.has(k) and is_same(prev[k], v) and prev.get("@text:" + k) == exp.get(k):
			continue
		var t := JS.stringify(v)
		if t != exp.get(k, "<absent>"):
			return _fail(id, where + " key " + k, "", exp.get(k), t)
		prev[k] = v
		prev["@text:" + k] = t
	var kt := JS.stringify(keys)
	if kt != keys_text:
		return _fail(id, where, "state keys differ", keys_text, kt)
	var vt := JS.stringify(Probes.views(s, content))
	if vt != views_text:
		return _fail(id, where + " views", "", views_text, vt)
	return true


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------

## Report a difference (in full for the first few of a suite). Always returns false.
func _fail(id: String, where: String, note: String, want, got) -> bool:
	if reports >= max_reports:
		return false
	reports += 1
	var head := "FAIL %s | %s" % [suite, id]
	if where != "":
		head += " | " + where
	print(head)
	if note != "":
		print("    " + note)
	if want == null or got == null:
		return false
	var e = JS.parse_strict(want)
	var g = JS.parse_strict(got)
	if e[0] and g[0]:
		var d := _diff(e[1], g[1], "")
		if d.size() > 0:
			print("    first difference at %s" % (d[0] if d[0] != "" else "(top)"))
			print("      expected: " + _short("(absent)" if _undef(d[1]) else JS.stringify(d[1])))
			print("      got:      " + _short("(absent)" if _undef(d[2]) else JS.stringify(d[2])))
	else:
		print("      expected: " + _short(want))
		print("      got:      " + _short(got))
	var rdir := ProjectSettings.globalize_path(golden_dir) if golden_dir.begins_with("res://") else golden_dir
	rdir = rdir.path_join("report")
	DirAccess.make_dir_recursive_absolute(rdir)
	report_n += 1
	var base := rdir.path_join("%s-%d" % [suite, report_n])
	_write(base + "-expected.json", want)
	_write(base + "-got.json", got)
	print("    full values: %s-{expected,got}.json" % base)
	return false


func _undef(v) -> bool:
	return v is StringName and v == JS.UNDEFINED


func _write(path: String, text: String) -> void:
	var f := FileAccess.open(path, FileAccess.WRITE)
	if f != null:
		f.store_string(text)


func _short(t: String) -> String:
	return t if t.length() <= 400 else t.substr(0, 400) + " ..."


## The first difference between two JSON values: [path, expected, got], or [] when equal.
func _diff(e, g, path: String) -> Array:
	if e is Dictionary and g is Dictionary:
		var ek: Array = e.keys()
		var gk: Array = g.keys()
		for k in ek:
			if not g.has(k):
				return [path + "." + str(k), e[k], JS.UNDEFINED]
			var d := _diff(e[k], g[k], path + "." + str(k))
			if d.size() > 0:
				return d
		for k in gk:
			if not e.has(k):
				return [path + "." + str(k), JS.UNDEFINED, g[k]]
		if ek != gk:
			return [path + " (key order)", ek, gk]
		return []
	if e is Array and g is Array:
		for i in mini(e.size(), g.size()):
			var d := _diff(e[i], g[i], "%s[%d]" % [path, i])
			if d.size() > 0:
				return d
		if e.size() != g.size():
			return [path + " (length %d vs %d)" % [e.size(), g.size()], e.slice(g.size()) if e.size() > g.size() else [], g.slice(e.size()) if g.size() > e.size() else []]
		return []
	if JS.stringify(e) != JS.stringify(g):
		return [path, e, g]
	return []
