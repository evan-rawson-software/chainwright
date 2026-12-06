## Ignore picks for a short moment after new choices appear (src/ui/pickGuard.ts), so the second
## press of a double-click or a key repeat cannot land on a choice the player has not seen yet.
extends RefCounted

const PICK_GUARD_MS := 300

var _app: Node
var _shown_at := -1000000


func _init(app: Node) -> void:
	_app = app


func arm() -> void:
	_shown_at = _app.now_ms()


func ready() -> bool:
	return _app.now_ms() - _shown_at >= PICK_GUARD_MS
