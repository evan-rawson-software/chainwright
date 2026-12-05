extends SceneTree
const A = preload("res://rules/run/run.gd")
const B = preload("res://rules/run/save.gd")
const C = preload("res://rules/run/run_link.gd")
const D = preload("res://rules/tutorial/lesson.gd")
const E = preload("res://rules/tutorial/tutorial.gd")
const F = preload("res://rules/tutorial/text.gd")
const Content = preload("res://rules/sim/content.gd")
const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Rivals = preload("res://rules/run/rivals.gd")


func _init():
	var t := Time.get_ticks_msec()
	var c = Content.default_content()
	var d = Rivals.default_rivals()
	printerr("rivals ", d.size() if d != null else -1, " err ", Err.take(), " ms ", Time.get_ticks_msec() - t)
	var tut = E.default_tutorial()
	printerr("tutorial err ", Err.take(), " lessons ", tut["lessons"].size() if tut != null else -1)
	var s = A.create_run(5, "kessa", {"bundled": d}, c)
	printerr("run err ", Err.take(), " ms ", Time.get_ticks_msec() - t)
	if s != null:
		printerr(B.serialize_run(s).substr(0, 300))
	quit(0)
