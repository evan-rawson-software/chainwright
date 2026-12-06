## Shop (src/ui/screens/shop.ts): the cards with their prices, card removal and a card upgrade with
## their prices, the player's gold, and a way to leave. Every price, availability and reason comes
## from the rules' shop_view; nothing here is a rule. Buying redraws in place, with the double-click
## guard armed again each time; what was bought is said in the notice line (the web's live region).
extends "res://screens/screen.gd"

const Run = preload("res://rules/run/run.gd")
const Shop = preload("res://rules/run/shop.gd")
const CardView = preload("res://view/card_view.gd")
const ShopWords = preload("res://view/shop_words.gd")
const PickerView = preload("res://view/picker_view.gd")
const PickGuard = preload("res://app/pick_guard.gd")
const RunBar = preload("res://app/run_bar.gd")
const DeckPicker = preload("res://app/deck_picker.gd")

const TEXT := {
	"title": "Floor %d · Shop, row %d",
	"leave": "Leave the shop",
	"lede": "A trader has set out a stall by the road.",
	"yourGold": "Your gold",
	"forSale": "Cards for sale",
	"gold": "%d gold",
	"bought": "Bought %s for %d gold. It goes at the end of your deck. You have %d gold.",
	"removal": "Card removal",
	"removalBlurb": "Take one card out of your deck for good.",
	"removalOpen": "Choose a card to remove",
	"upgrade": "Card upgrade",
	"upgradeBlurb": "Upgrade one card that is not yet upgraded. It keeps its place in your order.",
	"upgradeOpen": "Choose a card to upgrade",
	"hide": "Hide the deck",
	"removeEmpty": "Choose the card to remove. You confirm before paying.",
	"removeAction": "Remove %s for %d gold",
	"removeTitle": "Remove %s?",
	"removeText": "%s (position %d) leaves your deck for the rest of the run. You pay %d gold (you have %d). Card removal can be bought once per visit.",
	"removeConfirm": "Remove for %d gold",
	"keep": "Keep it",
	"removed": "Removed %s for %d gold. You have %d gold.",
	"upEmpty": "Choose a card to see it before and after the upgrade. You confirm before paying.",
	"upAction": "Upgrade to %s for %d gold",
	"itsUpgrade": "its upgrade",
	"upTitle": "Upgrade %s?",
	"upText": "%s (position %d) becomes %s for the rest of the run, in the same place in your order. You pay %d gold (you have %d). One card upgrade can be bought per visit.",
	"upConfirm": "Upgrade for %d gold",
	"notNow": "Not now",
	"upgraded": "Upgraded %s to %s for %d gold. You have %d gold.",
}

var _guard: PickGuard
var _bar_wrap: VBoxContainer
var _body: VBoxContainer
var _open := {"removal": false, "upgrade": false}
var _pickers := {}
var _items: HFlowContainer


func build() -> void:
	var run: Dictionary = app.run
	var node: Dictionary = Run.current_node(run)
	_guard = PickGuard.new(app)
	var leave := UI.button(TEXT["leave"], _leave)
	leave.set_meta("act", {"type": "leaveShop"})
	var b := page(app.header(TEXT["title"] % [run["floor"], node["row"]], null, leave))
	var tip = app.tip("shop")
	if tip != null:
		b.add_child(tip)
	_bar_wrap = UI.vbox()
	b.add_child(_bar_wrap)
	b.add_child(UI.label(TEXT["lede"], "Lead"))
	_body = UI.vbox([], T.S4)
	b.add_child(_body)
	_render()


func first_focus() -> Control:
	return first_focusable(_items) if _items != null and first_focusable(_items) != null else first_focusable(_body)


func _leave() -> void:
	if app.act({"type": "leaveShop"}):
		app.go()


func _after(ok: bool, focus: String, said: String) -> void:
	if not ok:
		return
	if app.run == null or app.run["phase"] != "shop":
		app.go()
		return
	_render()
	app.notify(said)
	var el := _body.find_child(focus, true, false) as Control
	if el != null:
		var f := el if el.focus_mode == Control.FOCUS_ALL else first_focusable(el)
		if f != null:
			f.grab_focus()


func _buy(index: int) -> void:
	if not _guard.ready():
		return
	var v: Dictionary = Shop.shop_view(app.run, app.content)
	var it: Dictionary = v["items"][index]
	var ok: bool = app.act({"type": "buyCard", "index": index})
	_after(ok, "Item%d" % index, TEXT["bought"] % [it["card"]["name"], it["price"], app.run["gold"] if app.run != null else 0])


func _price(view: Dictionary, status: Dictionary, show_amount: bool) -> HBoxContainer:
	var row := UI.hbox([], T.S2)
	if show_amount:
		var amt := UI.label(TEXT["gold"] % view["price"], "Strong", false)
		amt.add_theme_color_override("font_color", P.ENERGY if view["canBuy"] else P.MUTED)
		row.add_child(amt)
	if status.get("tag") != null:
		var tag := UI.label(status["tag"], "Small", false)
		tag.add_theme_color_override("font_color", P.GOOD if status["tone"] == "done" else P.MUTED)
		var p := UI.panel(tag)
		p.add_theme_stylebox_override("panel", T.box(P.SLATE_2, P.LINE, 1, 10, 6))
		row.add_child(p)
	return row


func _render() -> void:
	var run: Dictionary = app.run
	var c: Dictionary = app.content
	var v: Dictionary = Shop.shop_view(run, c)
	for x in _bar_wrap.get_children():
		_bar_wrap.remove_child(x)
		x.queue_free()
	_bar_wrap.add_child(RunBar.make(app))
	for x in _body.get_children():
		_body.remove_child(x)
		x.queue_free()
	var gold := UI.label(str(v["gold"]), "BigNum", false)
	gold.add_theme_color_override("font_color", P.ENERGY)
	var intro := UI.panel(UI.hbox([UI.vbox([UI.label(TEXT["yourGold"], "Small", false), gold], 0), UI.expand(UI.label(ShopWords.shop_rules_line(v), "Muted"))], T.S5))
	_body.add_child(intro)
	_body.add_child(UI.label(TEXT["forSale"].to_upper(), "Eyebrow", false))
	_items = HFlowContainer.new()
	_items.add_theme_constant_override("h_separation", T.S3)
	_items.add_theme_constant_override("v_separation", T.S3)
	for it: Dictionary in v["items"]:
		var s := ShopWords.shop_item_status(it)
		var note := UI.vbox([_price(it, s, true)], T.S1)
		if s["reason"] != null:
			note.add_child(UI.label(s["reason"], "Bad"))
		var card := UI.full_card(CardView.card_view(it["cardId"], c), {"size": "small", "note": note, "action": {"label": s["button"], "disabled": not it["canBuy"], "cb": _buy.bind(it["index"]), "act": {"type": "buyCard", "index": it["index"]}}})
		card.name = "Item%d" % it["index"]
		card.custom_minimum_size.x = 214
		card.size_flags_horizontal = Control.SIZE_FILL
		if not it["canBuy"]:
			card.modulate = Color(1, 1, 1, 0.7)
		_items.add_child(card)
	_body.add_child(_items)
	_pickers.clear()
	var upgradeable: Array = Run.upgradeable_slots(run)
	if v["removal"]["canBuy"]:
		var price: int = v["removal"]["price"]
		_pickers["removal"] = DeckPicker.make({
			"app": app, "guard": _guard,
			"rows": PickerView.removal_rows(run["deck"], v["removal"], c),
			"empty_text": TEXT["removeEmpty"],
			"action_label": func(r: Dictionary) -> String: return TEXT["removeAction"] % [r["card"]["name"], price],
			"act": func(r: Dictionary) -> Dictionary: return {"type": "buyRemoval", "index": r["slot"]},
			"confirm": func(r: Dictionary) -> Dictionary: return {
				"title": TEXT["removeTitle"] % r["card"]["name"],
				"text": TEXT["removeText"] % [r["card"]["name"], r["slot"] + 1, price, v["gold"]],
				"confirm": TEXT["removeConfirm"] % price, "cancel": TEXT["keep"], "danger": true},
			"on_pick": func(r: Dictionary) -> void:
				_open["removal"] = false
				var ok: bool = app.act({"type": "buyRemoval", "index": r["slot"]})
				_after(ok, "removal", TEXT["removed"] % [r["card"]["name"], price, app.run["gold"] if app.run != null else 0]),
		})
	if v["upgrade"]["canBuy"]:
		var price: int = v["upgrade"]["price"]
		var after_name := func(r: Dictionary) -> String: return r["after"]["name"] if r["after"] != null else TEXT["itsUpgrade"]
		_pickers["upgrade"] = DeckPicker.make({
			"app": app, "guard": _guard,
			"rows": PickerView.upgrade_rows(run["deck"], upgradeable, c),
			"empty_text": TEXT["upEmpty"],
			"action_label": func(r: Dictionary) -> String: return TEXT["upAction"] % [after_name.call(r), price],
			"act": func(r: Dictionary) -> Dictionary: return {"type": "buyUpgrade", "index": r["slot"]},
			"confirm": func(r: Dictionary) -> Dictionary: return {
				"title": TEXT["upTitle"] % r["card"]["name"],
				"text": TEXT["upText"] % [r["card"]["name"], r["slot"] + 1, after_name.call(r), price, v["gold"]],
				"confirm": TEXT["upConfirm"] % price, "cancel": TEXT["notNow"]},
			"on_pick": func(r: Dictionary) -> void:
				_open["upgrade"] = false
				var ok: bool = app.act({"type": "buyUpgrade", "index": r["slot"]})
				_after(ok, "upgrade", TEXT["upgraded"] % [r["card"]["name"], after_name.call(r), price, app.run["gold"] if app.run != null else 0]),
		})
	_body.add_child(_service("removal", TEXT["removal"], TEXT["removalBlurb"], TEXT["removalOpen"], v["removal"]))
	_body.add_child(_service("upgrade", TEXT["upgrade"], TEXT["upgradeBlurb"], TEXT["upgradeOpen"], v["upgrade"]))
	var leave := UI.button(TEXT["leave"], _leave, "PrimaryButton", true)
	leave.set_meta("act", {"type": "leaveShop"})
	leave.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	_body.add_child(leave)
	_guard.arm()


func _service(key: String, title: String, blurb: String, open_text: String, view: Dictionary) -> Control:
	var status := ShopWords.service_status(view)
	var head := UI.hbox([UI.expand(UI.vbox([UI.label(title, "Heading"), UI.label(blurb, "Muted")], T.S1)), _price(view, status, not view["bought"])], T.S4)
	var box := UI.vbox([head], T.S3)
	if status["reason"] != null:
		box.add_child(UI.label(status["reason"], "Bad"))
	var picker: Control = _pickers.get(key)
	if picker != null:
		var toggle := UI.button(TEXT["hide"] if _open[key] else open_text, func() -> void: pass, "", true)
		toggle.name = "Toggle"
		toggle.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
		toggle.pressed.connect(func() -> void:
			_open[key] = not _open[key]
			picker.visible = _open[key]
			toggle.text = TEXT["hide"] if _open[key] else open_text
			if _open[key]:
				var f: Control = picker.first_button()
				if f != null:
					f.grab_focus())
		picker.visible = _open[key]
		box.add_child(toggle)
		box.add_child(picker)
	var p := UI.panel(box)
	p.name = key
	return p


func cancel() -> bool:
	for key in ["removal", "upgrade"]:
		if _open[key] and _pickers.has(key):
			if _pickers[key].cancel():
				return true
			_open[key] = false
			_pickers[key].hide()
			var panel := _body.find_child(key, true, false)
			var t: Button = panel.find_child("Toggle", true, false) if panel != null else null
			if t != null:
				t.text = TEXT[key + "Open"]
				t.grab_focus()
			return true
	return false
