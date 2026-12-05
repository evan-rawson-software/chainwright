## Files in the user data folder, written safely: the new text goes to a temporary file next to the
## old one, which is then replaced in one step. A write that fails at any point leaves the previous
## file as it was.
extends RefCounted

## Tests set this to make every write fail (a full disk, a read-only folder).
static var fail_writes := false


## Write `text` to `path` (user://...). True when it was written and read back the same.
static func write_text(path: String, text: String) -> bool:
	if fail_writes:
		return false
	var tmp := path + ".tmp"
	var f := FileAccess.open(tmp, FileAccess.WRITE)
	if f == null:
		return false
	f.store_string(text)
	f.flush()
	var ok := f.get_error() == OK
	f.close()
	if not ok or FileAccess.get_file_as_bytes(tmp) != text.to_utf8_buffer():
		DirAccess.remove_absolute(tmp)
		return false
	if DirAccess.rename_absolute(tmp, path) != OK:
		DirAccess.remove_absolute(tmp)
		return false
	return true


## The file's text, "" when there is none, or null when it exists but cannot be read.
static func read_text(path: String):
	if not FileAccess.file_exists(path):
		return ""
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return null
	var bytes := f.get_buffer(f.get_length())
	var text := bytes.get_string_from_utf8()
	# Godot's UTF-8 reading drops a leading byte-order mark; JSON.parse in the web version refuses a
	# text that starts with one, so it is kept here and the strict parser refuses it the same way.
	if bytes.size() >= 3 and bytes[0] == 0xEF and bytes[1] == 0xBB and bytes[2] == 0xBF and not text.begins_with(String.chr(0xFEFF)):
		text = String.chr(0xFEFF) + text
	return text


static func remove(path: String) -> bool:
	if not FileAccess.file_exists(path):
		return true
	return DirAccess.remove_absolute(path) == OK
