## The rules' error slot: GDScript has no exceptions, so a function that would throw in the
## TypeScript reference sets this slot and returns null, and every caller checks it right after the
## call (`if Err.failed(): return null`). A "catch" takes the error (Err.take) and clears the slot.
##
## kind is the TypeScript error class: "RunError", "ContentError", "Error" (a plain Error),
## "TutorialTextError", or an internal marker ("TooComplex", "Refused", "Corrupt").
## message is exactly the TypeScript `error.message`.
extends RefCounted

static var current = null


## Set the error (the first one wins until it is taken) and return null for `return Err.raise(...)`.
static func raise(kind: String, message: String, extra: Dictionary = {}) -> Variant:
	if current == null:
		var e := {"kind": kind, "message": message}
		for k in extra:
			e[k] = extra[k]
		current = e
	return null


## new RunError(action, message): message "<action>: <message>".
static func run_error(action: String, message: String) -> Variant:
	return raise("RunError", action + ": " + message, {"action": action})


## new ContentError(errors): message "Invalid content:\n  <errors joined>".
static func content_error(errors: Array) -> Variant:
	return raise("ContentError", "Invalid content:\n  " + "\n  ".join(PackedStringArray(errors)), {"errors": errors.duplicate()})


## new Error(message).
static func error(message: String) -> Variant:
	return raise("Error", message)


static func failed() -> bool:
	return current != null


## Take (and clear) the current error; null when there is none.
static func take() -> Variant:
	var e = current
	current = null
	return e


static func clear() -> void:
	current = null
