import asyncio

from app.engine import Engine, RunContext
from app.models import FlowDef

from .fakes import FakeDemoDriver


def run_flow(definition: dict, driver=None, stop_after_events: int | None = None):
    driver = driver or FakeDemoDriver()
    events: list[dict] = []
    stop = asyncio.Event()

    async def emit(event):
        events.append(event)
        if stop_after_events is not None and len(events) >= stop_after_events:
            stop.set()

    definition.setdefault("settings", {})
    definition["settings"].setdefault("defaultDelayMs", 0)
    flow = FlowDef.model_validate(definition)
    ctx = RunContext(run_id=7, flow=flow, driver=driver, emit=emit, stop_event=stop)
    status = asyncio.run(Engine(ctx).run())
    return status, events, driver, ctx


def statuses(events):
    return [e["status"] for e in events if e["type"] == "status"]


def notifications(events):
    return [e for e in events if e["type"] == "notify"]


LOGIN = [
    {"id": "u", "type": "type", "selector": "#username", "value": "{{user}}"},
    {"id": "p", "type": "type", "selector": "#password", "value": "{{password}}"},
    {"id": "b", "type": "click", "selector": "#login-btn"},
]

PAGINATE = [
    {"id": "w", "type": "waitFor", "selector": "#interventions"},
    {"id": "x1", "type": "extractTable", "selector": "#interventions", "dataset": "rows"},
    {
        "id": "loop", "type": "loop", "mode": "while", "maxIterations": 10,
        "condition": {"kind": "selectorExists", "selector": "#next:not([disabled])"},
        "steps": [
            {"id": "n", "type": "click", "selector": "#next"},
            {"id": "x", "type": "extractTable", "selector": "#interventions", "dataset": "rows"},
        ],
    },
    {"id": "done", "type": "notify", "level": "success", "message": "{{datasets.rows|count}} lignes"},
]


def test_login_uses_variables_and_succeeds():
    status, events, driver, _ = run_flow({
        "startUrl": "{{base}}/login.html",
        "variables": {"base": "http://demo", "user": "demo", "password": "pw"},
        "steps": LOGIN,
    })
    assert status == "succeeded"
    assert ("goto", "http://demo/login.html") in driver.calls
    assert ("fill", "#username", "demo") in driver.calls
    assert ("fill", "#password", "pw") in driver.calls
    assert statuses(events) == ["running", "succeeded"]


def test_while_loop_extracts_every_page():
    status, events, _, ctx = run_flow({
        "startUrl": "http://demo/login.html",
        "variables": {"user": "demo", "password": "pw"},
        "steps": LOGIN + PAGINATE,
    })
    assert status == "succeeded"
    assert len(ctx.datasets["rows"]) == 23
    assert notifications(events)[-1]["message"] == "23 lignes"
    data = [e for e in events if e["type"] == "data"][-1]
    assert len(data["datasets"]["rows"]) == 23


def test_watch_rule_refreshes_and_notifies_then_continues():
    rule = {
        "name": "Erreur serveur", "watch": True, "textOnPage": "Erreur serveur",
        "notify": True, "message": "refresh", "refresh": True, "then": "skip", "maxAttempts": 3,
    }
    status, events, driver, ctx = run_flow({
        "startUrl": "http://demo/login.html?flaky=1",
        "variables": {"user": "demo", "password": "pw"},
        "steps": LOGIN + PAGINATE,
        "errorRules": [rule],
    }, driver=FakeDemoDriver(flaky_times=1))
    assert status == "succeeded"
    assert driver.reloads == 1
    assert len(ctx.datasets["rows"]) == 23
    assert any(n["title"].endswith("Erreur serveur") for n in notifications(events))


def test_watch_rule_stops_after_max_attempts():
    rule = {"name": "Erreur serveur", "watch": True, "textOnPage": "Erreur serveur",
            "refresh": True, "then": "skip", "maxAttempts": 2, "notify": True}
    status, events, driver, _ = run_flow({
        "startUrl": "http://demo/login.html",
        "variables": {"user": "demo", "password": "pw"},
        "steps": LOGIN + PAGINATE,
        "errorRules": [rule],
    }, driver=FakeDemoDriver(flaky_times=10))
    assert status == "failed"
    assert "limite de 2" in [e for e in events if e["type"] == "status"][-1]["error"]
    assert notifications(events)[-1]["level"] == "error"


def test_not_found_rule_refreshes_and_retries_the_step():
    rule = {"name": "Introuvable", "kinds": ["not_found"], "refresh": True, "then": "retry", "maxAttempts": 2}
    status, events, driver, _ = run_flow({
        "startUrl": "http://demo/login.html",
        "variables": {"user": "demo", "password": "pw"},
        "steps": LOGIN,
        "errorRules": [rule],
    }, driver=FakeDemoDriver(fail_clicks={"#login-btn": 1}))
    assert status == "succeeded"
    assert driver.calls.count(("click", "#login-btn")) == 2
    assert driver.reloads == 1
    error_logs = [e for e in events if e["type"] == "log" and e["level"] == "error"]
    assert error_logs and error_logs[0]["screenshot"]


def test_without_rule_the_run_fails_with_a_clear_reason():
    status, events, _, _ = run_flow({
        "startUrl": "http://demo/login.html",
        "steps": [{"id": "c", "type": "click", "selector": "#does-not-exist", "label": "Bouton"}],
    })
    assert status == "failed"
    assert "#does-not-exist" in [e for e in events if e["type"] == "status"][-1]["error"]


def test_step_retries_and_on_error_skip():
    status, _, driver, _ = run_flow({
        "startUrl": "http://demo/login.html",
        "steps": [
            {"id": "c1", "type": "click", "selector": "#login-btn", "retries": 2},
            {"id": "c2", "type": "click", "selector": "#nope", "onError": "skip"},
            {"id": "w", "type": "waitFor", "selector": "#interventions"},
        ],
    }, driver=FakeDemoDriver(fail_clicks={"#login-btn": 2}))
    assert status == "succeeded"
    assert driver.calls.count(("click", "#login-btn")) == 3


def test_navigation_error_kind_matches_rule():
    rule = {"name": "Réseau", "kinds": ["navigation"], "then": "skip", "notify": True}
    status, events, _, _ = run_flow({
        "steps": [{"id": "g", "type": "navigate", "url": "http://unreachable"}],
        "errorRules": [rule],
    })
    assert status == "succeeded"
    assert notifications(events)


def test_if_else_count_loop_data_loop_and_break():
    status, _, driver, ctx = run_flow({
        "startUrl": "http://demo/login.html",
        "variables": {"mode": "rapide", "items": [{"c": "A"}, {"c": "B"}, {"c": "C"}]},
        "steps": [
            {"id": "if", "type": "if",
             "condition": {"kind": "variableEquals", "variable": "mode", "value": "rapide"},
             "then": [{"id": "t", "type": "setVariable", "saveAs": "branch", "value": "then"}],
             "else": [{"id": "e", "type": "setVariable", "saveAs": "branch", "value": "else"}]},
            {"id": "lc", "type": "loop", "mode": "count", "times": 3, "steps": [
                {"id": "f", "type": "type", "selector": "#username", "value": "tour {{loop.number}}"},
            ]},
            {"id": "ld", "type": "loop", "mode": "data", "source": "items", "steps": [
                {"id": "brk", "type": "if", "condition": {"kind": "variableEquals", "variable": "item.c", "value": "C"},
                 "then": [{"id": "b", "type": "break"}]},
                {"id": "f2", "type": "type", "selector": "#password", "value": "{{item.c}}"},
            ]},
        ],
    })
    assert status == "succeeded"
    assert ctx.variables["branch"] == "then"
    fills = [c for c in driver.calls if c[0] == "fill"]
    assert [c[2] for c in fills] == ["tour 1", "tour 2", "tour 3", "A", "B"]


def test_extract_and_assert():
    status, events, _, ctx = run_flow({
        "startUrl": "http://demo/login.html",
        "steps": [
            {"id": "u", "type": "type", "selector": "#username", "value": "abc"},
            {"id": "ex", "type": "extract", "selector": "#username", "saveAs": "who", "dataset": "people"},
            {"id": "as", "type": "assert", "condition": {"kind": "variableContains", "variable": "who", "value": "zzz"}},
        ],
    })
    assert ctx.variables["who"] == "abc"
    assert ctx.datasets["people"] == [{"who": "abc"}]
    assert status == "failed"
    assert "assertion" in " ".join(e.get("message", "") for e in events if e["type"] == "log")


def test_stop_request_ends_run_as_stopped():
    status, events, _, _ = run_flow({
        "startUrl": "http://demo/login.html",
        "steps": [{"id": "w", "type": "wait", "ms": 5000}],
    }, stop_after_events=2)
    assert status == "stopped"
    assert statuses(events)[-1] == "stopped"


def test_disabled_steps_are_skipped():
    status, _, driver, _ = run_flow({
        "startUrl": "http://demo/login.html",
        "steps": [{"id": "c", "type": "click", "selector": "#nope", "enabled": False}],
    })
    assert status == "succeeded"
    assert ("click", "#nope") not in driver.calls


class HtmlPageDriver(FakeDemoDriver):
    """Page de login où seul input[name="identifier"] existe vraiment."""

    async def count(self, selector):
        if selector in {'input[name="identifier"]', 'input[type="submit"][value="Suivant"]'}:
            return 1
        return 0

    def _exists(self, sel):
        return sel in {'input[name="identifier"]', 'input[type="submit"][value="Suivant"]'}


def test_pasted_html_is_converted_at_run_time():
    status, events, driver, _ = run_flow({
        "steps": [
            {"id": "u", "type": "type", "value": "hachem",
             "selector": '<input type="text" placeholder="" name="identifier" id="input27" autocomplete="username">'},
            {"id": "n", "type": "click",
             "selector": '<input class="button button-primary" type="submit" value="Suivant" data-type="save">'},
        ],
    }, driver=HtmlPageDriver())
    assert status == "succeeded", [e.get("message") for e in events]
    assert ("fill", 'input[name="identifier"]', "hachem") in driver.calls
    assert ("click", 'input[type="submit"][value="Suivant"]') in driver.calls
    assert any("HTML collé →" in e.get("message", "") for e in events)


def test_progress_events_and_pause():
    driver = FakeDemoDriver()
    events: list[dict] = []
    resume = asyncio.Event()

    async def go():
        async def emit(e):
            events.append(e)
            # met en pause juste après le premier step, puis reprend
            if e.get("type") == "progress" and e.get("state") == "done" and e.get("stepId") == "u":
                resume.clear()
                asyncio.get_running_loop().call_later(0.2, resume.set)

        resume.set()
        flow = FlowDef.model_validate({"startUrl": "http://demo/login.html", "settings": {"defaultDelayMs": 0},
                                       "steps": LOGIN})
        ctx = RunContext(run_id=1, flow=flow, driver=driver, emit=emit, resume_event=resume)
        return await Engine(ctx).run()

    assert asyncio.run(go()) == "succeeded"
    progress = [(e.get("stepId"), e["state"]) for e in events if e["type"] == "progress"]
    assert ("u", "running") in progress and ("u", "done") in progress
    assert (None, "paused") in progress and (None, "resumed") in progress
    assert progress.index((None, "paused")) < progress.index(("p", "running"))
