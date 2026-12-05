## Where a player opens a run link another player shared (DESIGN.md 6.1). The web version opens one
## from the page address; here it is pasted or typed: the whole address, or just its "cw…" part.
## Opening shows the run link screen, which says who it is from and asks before adding anything.
extends RefCounted

const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")
const RunLinkUrl = preload("res://view/run_link_url.gd")

const TEXT := {
	"title": "Open a run link",
	"text": "Paste a run link another player shared with you: the whole address, or the part after \"rivals=\". You see who it is from and its decks before anything is added.",
	"placeholder": "https://…#rivals=cw1.…",
	"paste": "Paste",
	"open": "Open link",
	"emptyClipboard": "There is no text to paste.",
}


static func make(app: Node, with_title: bool = true) -> Control:
	var field := LineEdit.new()
	field.name = "RunLinkField"
	field.placeholder_text = TEXT["placeholder"]
	field.custom_minimum_size = Vector2(320, 40)
	field.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	field.max_length = 20000
	var note := UI.label("", "Muted")
	note.hide()
	var open := UI.button(TEXT["open"], Callable())
	open.name = "OpenLink"
	open.disabled = true
	var go := func() -> void:
		var p := RunLinkUrl.link_from_text(field.text)
		if p != "":
			app.show_run_link(p)
	open.pressed.connect(go)
	field.text_changed.connect(func(t: String) -> void:
		open.disabled = t.strip_edges() == ""
		note.hide())
	field.text_submitted.connect(func(_t: String) -> void:
		if not open.disabled:
			go.call())
	var paste := UI.button(TEXT["paste"], func() -> void:
		var t := DisplayServer.clipboard_get() if DisplayServer.has_feature(DisplayServer.FEATURE_CLIPBOARD) else ""
		if t.strip_edges() == "":
			note.text = TEXT["emptyClipboard"]
			note.show()
			return
		field.text = t
		field.text_changed.emit(t)
		open.grab_focus())
	paste.name = "PasteLink"
	var box := UI.vbox([], T.S2)
	if with_title:
		box.add_child(UI.label(TEXT["title"].to_upper(), "Eyebrow", false))
	box.add_child(UI.label(TEXT["text"], "Small"))
	box.add_child(UI.hbox([field, paste, open], T.S2))
	box.add_child(note)
	box.name = "LinkPaste"
	return box
