## One recorded deck in a list (src/ui/screens/rivalDeck.ts: collected rivals, a run link's decks):
## name, character, floor and row, deck size, starting bonus and reload, and the deck in play order
## on request. Names are untrusted: plain text only (a Label never reads markup).
extends RefCounted

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")
const CardView = preload("res://view/card_view.gd")

const TEXT := {
	"tag": "Rival",
	"show": "Show deck",
	"hide": "Hide deck",
	"inOrder": "%s's deck, in play order",
	"fromInOrder": "Deck from %s, in play order",
}


## e: rival_view.gd rival_entry. opts: {showName (default true), actions: [Control]}.
static func make(app: Node, e: Dictionary, opts: Dictionary = {}) -> PanelContainer:
	var show_name: bool = opts.get("showName", true)
	var tag := UI.label(TEXT["tag"].to_upper(), "Eyebrow", false)
	tag.add_theme_color_override("font_color", P.ENERGY)
	var name := UI.label(e["name"] if show_name else e["where"], "Title", false)
	name.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	name.clip_text = true
	name.custom_minimum_size.x = 80
	var who := UI.label(e["character"], "Muted", false)
	var head := UI.hbox([tag, name, who], T.S3)
	for c in head.get_children():
		(c as Control).size_flags_vertical = Control.SIZE_SHRINK_CENTER
	var facts := PackedStringArray()
	if show_name:
		facts.append(e["where"])
	facts.append(e["deckLine"])
	facts.append(e["extrasFull"])
	var deck_box := UI.vbox([], T.S2)
	deck_box.visible = false
	var toggle := UI.button(TEXT["show"], Callable(), "GhostButton")
	toggle.name = "ShowDeck"
	toggle.pressed.connect(func() -> void:
		var open := not deck_box.visible
		if open and deck_box.get_child_count() == 0:
			var where_low: String = e["where"].to_lower()
			deck_box.add_child(UI.label(TEXT["inOrder"] % e["name"] if show_name else TEXT["fromInOrder"] % where_low, "Small"))
			deck_box.add_child(UI.deck_row(e["deck"], app.content))
			var names := PackedStringArray()
			for d in e["deck"]:
				names.append(CardView.name_with_marks(CardView.card_view(d, app.content)))
			deck_box.add_child(UI.label(", ".join(names), "Small"))
		deck_box.visible = open
		toggle.text = TEXT["hide"] if open else TEXT["show"])
	var actions := UI.hbox([toggle], T.S2)
	for a in opts.get("actions", []):
		actions.add_child(a)
	var box := UI.vbox([head, UI.label("   ·   ".join(facts), "Small"), actions, deck_box], T.S2)
	var p := UI.panel(box, "Panel2")
	return p
