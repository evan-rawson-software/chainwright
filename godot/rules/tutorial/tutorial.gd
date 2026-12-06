## The bundled tutorial (port of src/tutorial/index.ts's defaultTutorial): content/tutorial.json
## validated against the bundled content.
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const Content = preload("res://rules/sim/content.gd")
const Load = preload("res://rules/tutorial/load.gd")

static var _default = null


## The bundled tutorial; sets an Error when content/tutorial.json is not valid.
static func default_tutorial():
	if _default == null:
		var r := Load.load_tutorial(Content.read_json("tutorial"), Content.default_content())
		if not r["ok"]:
			return Err.error("content/tutorial.json is not valid:\n" + "\n".join(PackedStringArray(r["errors"])))
		_default = r["value"]
	return _default
