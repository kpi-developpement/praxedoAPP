from app.template import render, unresolved


def test_simple_and_nested_values():
    scope = {"user": "ouail", "item": {"Client": "Lydec"}, "loop": {"number": 3}, "rows": [1, 2]}
    assert render("Bonjour {{user}}", scope) == "Bonjour ouail"
    assert render("{{ item.Client }} #{{loop.number}}", scope) == "Lydec #3"
    assert render("{{rows.1}}", scope) == "2"


def test_filters():
    scope = {"datasets": {"t": [{}, {}, {}]}, "name": "  Ab "}
    assert render("{{datasets.t|count}} lignes", scope) == "3 lignes"
    assert render("{{name|trim}}", scope) == "Ab"
    assert render("{{name|upper}}", scope) == "  AB "


def test_unknown_variable_is_kept_visible():
    text = render("#row-{{missing}}", {})
    assert text == "#row-{{missing}}"
    assert unresolved(text) == ["{{missing}}"]


def test_none_and_plain_text():
    assert render(None, {}) is None
    assert render("sans variable", {"a": 1}) == "sans variable"
