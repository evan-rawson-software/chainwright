## The run summary's share panel (src/ui/screens/share.ts; DESIGN.md 6.1): a display name (the
## Settings name, kept in settings.json), what the link carries, the link itself in a selectable
## field, and Copy. The name shown and sent is always the rules' sanitised form; the link is built
## from run_link_payload on the web version's address, so it opens in the web version too, and
## pasting it on this game's title opens it here. Nothing is uploaded.
##
## Not here: the web version's "Submit my run on GitHub" part (it opens a GitHub form in a browser).
extends RefCounted

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")
const RivalView = preload("res://view/rival_view.gd")
const RunLinkUrl = preload("res://view/run_link_url.gd")

const COPIED_MS := 2500

const TEXT := {
	"title": "Share this run as rivals",
	"noDecks": "This run has no decks to share.",
	"lead": "Other players can meet your decks as rivals: send them this link. Opening it asks them before anything is added to their game.",
	"name": "Your name in the link",
	"shown": "Shown to others as: %s",
	"carries": "The link carries %s",
	"link": "Run link",
	"copy": "Copy link",
	"copied": "Copied",
	"copiedText": "Link copied, with your name shown as \"%s\". Paste it anywhere to share it.",
	# Godot's wording for the web version's "This browser did not let the game copy. …".
	"copyFailed": "The game could not copy to the clipboard. The link above is selected: copy it with Ctrl+C.",
	"privacy": "Everything is inside the link itself: your decks with their order, upgrades and duration changes, your starting bonuses and reload, and the name above. Nothing is uploaded anywhere.",
}


## {el: Control, focus: Callable (null when there is nothing to share), name_field, link_field, copy}.
static func make(app: Node) -> Dictionary:
	var run: Dictionary = app.run
	var c: Dictionary = app.content
	var state := {"typed": str(app.settings.get("displayName", "")), "timer": null}
	var view := RivalView.share_view(run, state["typed"], RunLinkUrl.GAME_URL, c)
	var title := UI.label(TEXT["title"].to_upper(), "Eyebrow", false)
	if view["url"] == null:
		var empty := UI.panel(UI.vbox([title, UI.label(view["empty"] if view["empty"] != null else TEXT["noDecks"], "Muted")], T.S2))
		empty.name = "Share"
		return {"el": empty, "focus": null}
	var input := LineEdit.new()
	input.name = "ShareName"
	input.max_length = 200
	input.text = state["typed"]
	input.custom_minimum_size = Vector2(360, 40)
	input.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	var shown := UI.label("", "Strong", false)
	shown.name = "Shown"
	var note := UI.label("", "Small")
	var carries := UI.label("", "")
	carries.name = "Carries"
	var link := TextEdit.new()
	link.name = "ShareLink"
	link.editable = false
	link.wrap_mode = TextEdit.LINE_WRAPPING_BOUNDARY
	link.custom_minimum_size = Vector2(0, 96)
	link.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	link.context_menu_enabled = true
	link.focus_entered.connect(func() -> void: link.select_all())
	var status := UI.label("", "")
	status.name = "ShareStatus"
	status.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var copy := UI.button(TEXT["copy"], Callable(), "PrimaryButton")
	copy.name = "CopyLink"
	var update := func() -> void:
		var v := RivalView.share_view(run, state["typed"], RunLinkUrl.GAME_URL, c)
		state["view"] = v
		shown.text = TEXT["shown"] % v["name"]
		note.text = v["nameNote"] if v["nameNote"] != null else ""
		note.visible = v["nameNote"] != null
		carries.text = TEXT["carries"] % v["carries"]
		link.text = v["url"] if v["url"] != null else ""
		copy.text = TEXT["copy"]
	var save_name := func() -> void:
		if str(app.settings.get("displayName", "")) != state["typed"]:
			app.set_setting("displayName", state["typed"])
	input.text_changed.connect(func(t: String) -> void:
		state["typed"] = t
		status.text = ""
		update.call())
	input.text_submitted.connect(func(_t: String) -> void: save_name.call())
	input.focus_exited.connect(save_name)
	copy.pressed.connect(func() -> void:
		save_name.call()
		var url: String = state["view"]["url"]
		var copied := false
		if DisplayServer.has_feature(DisplayServer.FEATURE_CLIPBOARD):
			DisplayServer.clipboard_set(url)
			copied = DisplayServer.clipboard_get() == url
		if copied:
			status.text = TEXT["copiedText"] % state["view"]["name"]
			status.add_theme_color_override("font_color", P.GOOD)
			copy.text = TEXT["copied"]
			var at: int = Time.get_ticks_msec()
			state["timer"] = at
			var copy_id := copy.get_instance_id()
			copy.get_tree().create_timer(COPIED_MS / 1000.0).timeout.connect(func() -> void:
				var b := instance_from_id(copy_id) as Button
				if b != null and state["timer"] == at:
					b.text = TEXT["copy"])
		else:
			status.text = TEXT["copyFailed"]
			status.add_theme_color_override("font_color", P.BAD_TEXT)
			link.grab_focus()
			link.select_all())
	update.call()
	var el := UI.panel(UI.vbox([
		title,
		UI.label(TEXT["lead"], "Lead"),
		UI.label(TEXT["name"], "Strong", false),
		input,
		shown,
		note,
		carries,
		UI.label(TEXT["link"], "Strong", false),
		link,
		UI.hbox([copy, status], T.S3),
		UI.label(TEXT["privacy"], "Small"),
	], T.S2))
	el.name = "Share"
	return {"el": el, "focus": func() -> void: input.grab_focus(), "copy": copy, "link": link, "input": input}
