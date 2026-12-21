from app.htmlsel import convert, is_dynamic, looks_like_html

OKTA_USER = '<input type="text" placeholder="" name="identifier" id="input27" value="" aria-label="" autocomplete="username">'
OKTA_NEXT = '<input class="button button-primary" type="submit" value="Suivant" data-type="save">'


def test_detects_html():
    assert looks_like_html(OKTA_USER)
    assert not looks_like_html("#login")
    assert not looks_like_html("input[name='a']")


def test_text_input_uses_name_and_skips_generated_id():
    conv = convert(OKTA_USER)
    assert conv.ok
    assert conv.selector == 'input[name="identifier"]'
    assert conv.action == "type"
    selectors = [c["selector"] for c in conv.candidates]
    assert 'input[autocomplete="username"]' in selectors
    # l'id généré n'arrive qu'en fin de liste, avec un avertissement
    assert selectors.index("#input27") > selectors.index('input[autocomplete="username"]')
    assert "généré" in conv.candidates[selectors.index("#input27")]["reason"]
    # attributs vides ignorés
    assert not any("aria-label" in s or "placeholder" in s for s in selectors)


def test_submit_button_uses_type_and_value():
    conv = convert(OKTA_NEXT)
    assert conv.selector == 'input[type="submit"][value="Suivant"]'
    assert conv.action == "click"


def test_test_attributes_come_first():
    conv = convert('<button data-se="save" class="btn" id="b12345">Vérifier</button>')
    assert conv.selector == '[data-se="save"]'
    assert 'button:has-text("Vérifier")' in [c["selector"] for c in conv.candidates]


def test_password_select_and_link():
    pwd = convert('<input type="password" name="credentials.passcode" id="input59" autocomplete="current-password">')
    assert pwd.selector == 'input[name="credentials.passcode"]'
    assert pwd.action == "type"
    assert convert('<select name="statut"><option>A</option></select>').action == "select"
    link = convert('<a href="/eTech/AdvancedSearchWorkOrder.do" class="menu-link">Interventions</a>')
    assert link.selector == 'a:has-text("Interventions")'
    assert link.action == "click"


def test_container_with_one_interactive_element():
    html = '<div class="o-form-button-bar"><input class="button button-primary" type="submit" value="Vérifier"></div>'
    conv = convert(html)
    assert conv.selector == 'input[type="submit"][value="Vérifier"]'


def test_container_with_many_elements_asks_to_choose():
    html = ('<div class="auth-content-inner"><form><input name="identifier"><input type="password" name="pwd">'
            '<input type="submit" value="Vérifier"></form></div>')
    conv = convert(html)
    assert not conv.ok
    assert len(conv.options) == 3
    assert [o["action"] for o in conv.options] == ["type", "type", "click"]


def test_non_interactive_element_and_table():
    assert convert('<table id="results"><tr><td>1</td></tr></table>').action == "extractTable"
    assert convert('<div id="error-banner">Erreur</div>').selector == "#error-banner"


def test_quotes_are_escaped_and_ids_classified():
    conv = convert('<button aria-label=\'Dire "oui"\'>X</button>')
    assert conv.selector == 'button[aria-label="Dire \\"oui\\""]'
    assert is_dynamic("input27") and is_dynamic("ember1234") and not is_dynamic("okta-sign-in")
