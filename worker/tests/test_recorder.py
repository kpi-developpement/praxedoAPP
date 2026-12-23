import asyncio

from app.recorder import Recorder, variable_name

USER = {"html": '<input type="text" name="identifier" id="input27" autocomplete="username">', "tag": "input",
        "type": "text", "isPassword": False, "isTextField": True, "isSelect": False, "isFrame": False, "text": "",
        "label": "Nom d'utilisateur", "value": "", "options": None, "pathSelector": "form > input:nth-of-type(1)",
        "table": None}
PWD = {**USER, "html": '<input type="password" name="credentials.passcode" id="input59">', "type": "password",
       "isPassword": True, "label": "Mot de passe", "pathSelector": "form > input:nth-of-type(2)"}
NEXT = {**USER, "html": '<input class="button button-primary" type="submit" value="Suivant">', "type": "submit",
        "isTextField": False, "label": "", "text": "", "pathSelector": "form > input:nth-of-type(3)"}
STATUS = {**USER, "html": '<select name="statut"></select>', "tag": "select", "type": "", "isTextField": False,
          "isSelect": True, "label": "Statut", "options": [{"value": "1", "label": "Planifiée"}],
          "pathSelector": "select"}

LAYOUT = {(10, 10): USER, (10, 50): PWD, (10, 90): NEXT, (10, 130): STATUS}
UNIQUE = {'input[name="identifier"]', 'input[name="credentials.passcode"]',
          'input[type="submit"][value="Suivant"]', 'select[name="statut"]'}


class Locator:
    def __init__(self, page, selector):
        self.page, self.selector = page, selector

    @property
    def first(self):
        return self

    async def count(self):
        return 1 if self.selector in UNIQUE else 0

    async def input_value(self, timeout=None):
        return self.page.values.get(self.selector, "")

    async def evaluate(self, script):
        return len(self.page.values.get(self.selector, ""))

    async def select_option(self, value=None):
        self.page.calls.append(("select", self.selector, value))


class Mouse:
    def __init__(self, page):
        self.page = page

    async def click(self, x, y):
        self.page.calls.append(("click", x, y))
        info = LAYOUT.get((x, y))
        self.page.active = info if info and info["isTextField"] else None

    async def move(self, x, y):
        self.page.calls.append(("move", x, y))
        self.pos = (x, y)

    async def down(self, button="left", click_count=1):
        self.page.calls.append(("down", *self.pos))

    async def up(self, button="left", click_count=1):
        # un appui + relâchement au même endroit = un clic, comme dans le vrai Chromium
        await self.click(*self.pos)

    async def wheel(self, dx, dy):
        self.page.calls.append(("wheel", dx, dy))


class Keyboard:
    def __init__(self, page):
        self.page = page

    async def press(self, key):
        self.page.calls.append(("press", key))
        if key == "Tab":
            self.page.active = PWD if self.page.active is USER else None
        if len(key) == 1 and self.page.active:
            sel = 'input[name="identifier"]' if self.page.active is USER else 'input[name="credentials.passcode"]'
            self.page.values[sel] = self.page.values.get(sel, "") + key

    async def type(self, text):
        await self.press(text)

    async def insert_text(self, text):
        self.page.calls.append(("insert", text))


class FakePage:
    def __init__(self):
        self.calls, self.values, self.active = [], {}, None
        self.mouse, self.keyboard = Mouse(self), Keyboard(self)

    def locator(self, selector):
        return Locator(self, selector)

    async def evaluate(self, script, arg):
        if arg.get("active"):
            if not self.active:
                return None
            sel = 'input[name="identifier"]' if self.active is USER else 'input[name="credentials.passcode"]'
            return {**self.active, "value": "" if self.active["isPassword"] else self.values.get(sel, "")}
        info = LAYOUT.get((arg["x"], arg["y"]))
        return dict(info) if info else None


def run(coro_fn):
    sent: list[dict] = []
    page = FakePage()

    async def send(m):
        sent.append(m)

    rec = Recorder(page, send)
    asyncio.run(coro_fn(rec))
    return [m["step"] for m in sent if m["type"] == "step"], sent, page


def test_pick_mode_describes_without_clicking():
    async def go(rec):
        await rec.handle({"type": "click", "x": 10, "y": 90})

    steps, sent, page = run(go)
    assert steps == []
    assert ("click", 10, 90) not in page.calls
    picked = [m for m in sent if m["type"] == "picked"][0]["element"]
    assert picked["selector"] == 'input[type="submit"][value="Suivant"]'
    assert picked["action"] == "click"


def test_record_login_typing_password_and_submit():
    async def go(rec):
        await rec.handle({"type": "mode", "mode": "navigate", "record": True})
        await rec.handle({"type": "click", "x": 10, "y": 10})
        for ch in "hachém":
            await rec.handle({"type": "key", "key": ch})
        await rec.handle({"type": "key", "key": "Tab"})
        await rec.handle({"type": "click", "x": 10, "y": 50})
        for ch in "secret":
            await rec.handle({"type": "key", "key": ch})
        await rec.handle({"type": "click", "x": 10, "y": 90})

    steps, sent, page = run(go)
    assert [s["type"] for s in steps] == ["type", "type", "click"]
    assert steps[0] == {**steps[0], "selector": 'input[name="identifier"]', "value": "hachém"}
    # le mot de passe n'est jamais lu : variable
    assert steps[1]["selector"] == 'input[name="credentials.passcode"]'
    assert steps[1]["value"] == "{{motDePasse}}"
    assert "secret" not in str(sent)
    assert {"type": "variable", "name": "motDePasse"} in sent
    assert steps[2]["selector"] == 'input[type="submit"][value="Suivant"]'
    assert all(0 <= s["delayBeforeMs"] <= 5000 for s in steps)


def test_enter_records_type_then_press():
    async def go(rec):
        await rec.handle({"type": "mode", "mode": "navigate", "record": True})
        await rec.handle({"type": "click", "x": 10, "y": 10})
        await rec.handle({"type": "key", "key": "a"})
        await rec.handle({"type": "key", "key": "Enter"})

    steps, _, _ = run(go)
    assert [s["type"] for s in steps] == ["type", "press"]
    assert steps[1]["key"] == "Enter" and steps[1]["selector"] == 'input[name="identifier"]'


def test_select_shows_options_then_records_choice():
    async def go(rec):
        await rec.handle({"type": "mode", "mode": "navigate", "record": True})
        await rec.handle({"type": "click", "x": 10, "y": 130})
        await rec.handle({"type": "select", "selector": 'select[name="statut"]', "value": "1", "label": "Planifiée"})

    steps, sent, page = run(go)
    assert any(m["type"] == "selectOptions" for m in sent)
    assert ("click", 10, 130) not in page.calls
    assert steps == [{**steps[0], "type": "select", "selector": 'select[name="statut"]', "value": "Planifiée"}]


def test_navigate_without_record_creates_no_steps():
    async def go(rec):
        await rec.handle({"type": "mode", "mode": "navigate", "record": False})
        await rec.handle({"type": "click", "x": 10, "y": 90})

    steps, _, page = run(go)
    assert steps == []
    assert ("click", 10, 90) in page.calls


def test_fallback_to_path_selector_when_nothing_unique():
    odd = {**NEXT, "html": '<div class="x">Ok</div>', "tag": "div", "pathSelector": "#main > div:nth-of-type(4)"}
    LAYOUT[(99, 99)] = odd

    async def go(rec):
        await rec.handle({"type": "click", "x": 99, "y": 99})

    _, sent, _ = run(go)
    picked = [m for m in sent if m["type"] == "picked"][0]["element"]
    assert picked["selector"] == "#main > div:nth-of-type(4)"


def test_variable_names():
    assert variable_name({"isPassword": True}) == "motDePasse"
    assert variable_name({"label": "Adresse e-mail"}) == "adresseEMail"
    assert variable_name({"label": ""}) == "valeur"


def test_mouse_down_up_like_chrome_keeps_click_number_for_the_picture():
    """L'app envoie appui + relâchement (comme une vraie souris) avec un numéro : le step le garde,
    pour que l'app y accroche l'image de l'endroit cliqué. Un glisser (sélection de texte) n'est pas un clic."""
    async def go(rec):
        await rec.handle({"type": "mode", "mode": "navigate", "record": True})
        await rec.handle({"type": "down", "x": 10, "y": 10, "seq": 1})
        await rec.handle({"type": "up", "x": 10, "y": 10, "click": True, "seq": 1})
        for ch in "ok":
            await rec.handle({"type": "key", "key": ch})
        await rec.handle({"type": "down", "x": 10, "y": 90, "seq": 2})
        await rec.handle({"type": "up", "x": 10, "y": 90, "click": True, "seq": 2})
        await rec.handle({"type": "down", "x": 10, "y": 90, "seq": 3})
        await rec.handle({"type": "up", "x": 10, "y": 90, "click": False, "seq": 3})  # glisser

    steps, sent, page = run(go)
    assert [(s["type"], s.get("seq")) for s in steps] == [("type", 1), ("click", 2)]


def test_pick_tool_describes_on_release_without_pressing():
    async def go(rec):
        await rec.handle({"type": "mode", "mode": "pick", "record": False})
        await rec.handle({"type": "down", "x": 10, "y": 90, "seq": 1})
        await rec.handle({"type": "up", "x": 10, "y": 90, "click": True, "seq": 1})

    steps, sent, page = run(go)
    assert steps == []
    assert [m for m in sent if m["type"] == "picked"][0]["element"]["selector"] == 'input[type="submit"][value="Suivant"]'
    assert not [c for c in page.calls if c[0] in ("down", "click")]
