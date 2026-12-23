"""Moteur d'exécution d'un flow.

Pour chaque step "simple" (click, type, extract...) :
  1. attente delayBeforeMs
  2. action (avec timeout)
  3. attente delayAfterMs (ou settings.defaultDelayMs)
  4. surveillance : les règles "watch" regardent la page (texte d'erreur, popup...)

Si une erreur arrive (ou une règle watch se déclenche), le moniteur d'erreurs choisit quoi faire :
  step.onError  >  step.retries  >  première règle du flow qui correspond  >  arrêt du run.
Une règle peut notifier, rafraîchir la page, attendre, puis : retry (refaire le step),
skip (passer au step suivant) ou stop (arrêter le run).
"""
from __future__ import annotations

import asyncio
import os
import base64
import time
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

from .driver import Driver, StepError
from .htmlsel import convert, looks_like_html
from .models import Condition, ErrorRule, FlowDef, Step
from .template import render, unresolved

EmitFn = Callable[[dict[str, Any]], Awaitable[None]]

CONTAINER_TYPES = {"loop", "if"}


class StopRequested(Exception):
    pass


class RunFailed(Exception):
    pass


class BreakLoop(Exception):
    pass


@dataclass
class Decision:
    action: str  # retry | skip | stop
    reason: str


@dataclass
class RunContext:
    run_id: int
    flow: FlowDef
    driver: Driver
    emit: EmitFn
    stop_event: asyncio.Event = field(default_factory=asyncio.Event)
    resume_event: asyncio.Event | None = None  # effacé = en pause
    # Fichiers choisis au lancement : téléchargés au moment de leur tour puis effacés (voir main.fetch_item_file)
    fetch_item: Any = None
    drop_item: Any = None
    variables: dict[str, Any] = field(default_factory=dict)
    datasets: dict[str, list[dict]] = field(default_factory=dict)
    loop: dict[str, Any] | None = None
    item: Any = None
    steps_done: int = 0
    watch_hits: dict[str, int] = field(default_factory=dict)
    html_selectors: dict[str, str] = field(default_factory=dict)
    items: list[dict] = field(default_factory=list)          # résultat de chaque élément (fichier...) d'une boucle
    item_check: Any = None                                   # None / True (prouvé) / "missing" (pas de signe défini)
    item_sent: bool = False                                  # un fichier a été donné au site pendant ce tour
    item_label: str = ""
    upload_verdict: Any = None                               # (statut, détail, message du site, code HTTP)
    healed: dict[str, str] = field(default_factory=dict)     # step.id -> sélecteur réparé pendant ce run
    heals: list[dict] = field(default_factory=list)          # réparations, proposées ensuite pour mettre le flow à jour

    def scope(self) -> dict[str, Any]:
        scope = dict(self.variables)
        scope["datasets"] = self.datasets
        scope["run"] = {"id": self.run_id}
        if self.loop is not None:
            scope["loop"] = self.loop
        if self.item is not None:
            scope["item"] = self.item
        return scope

    def r(self, text: str | None) -> str | None:
        return render(text, self.scope())


ERROR_WORDS = ("erreur", "error", "échec", "echec", "refus", "invalide", "invalid", "impossible", "failed",
               "rejet", "non autoris", "interdit", "forbidden", "exception")
SUCCESS_WORDS = ("succès", "succes", "success", "importé", "importe ", "réussi", "reussi", "enregistré",
                 "terminé", "chargé", "uploaded", "ajouté", "traité", "intégré")


def judge_upload(res: dict | None) -> tuple[str, str, str, int] | None:
    """Ce que le site a répondu à l'envoi d'un fichier : accepted / refused / unknown, avec la preuve.
    Rien n'est compté comme reçu sans un signe : réponse 2xx du serveur ou message de réussite."""
    if res is None:
        return None
    message = (res.get("message") or "").strip()
    low = message.lower()
    reqs = res.get("requests") or []
    for r in reqs:
        if r.get("failed"):
            return ("refused", f"L'envoi a échoué côté réseau ({r['failed']})", message, 0)
        if r.get("status", 0) >= 400:
            body = " ".join((r.get("body") or "").split())[:200]
            text = f"Refusé par le serveur (réponse {r['status']})" + (f" : {body}" if body else "")
            if message:
                text += f" · message du site : « {message[:200]} »"
            return ("refused", text, message, r["status"])
    if message and any(w in low for w in ERROR_WORDS):
        return ("refused", f"Le site affiche : « {message[:250]} »", message, (reqs[-1].get("status", 0) if reqs else 0))
    ok = [r for r in reqs if 200 <= r.get("status", 0) < 300]
    for r in ok:
        body = (r.get("body") or "").lower()
        if '"success":false' in body.replace(" ", "") or '"error"' in body:
            return ("refused", f"Le serveur a répondu {r['status']} mais signale une erreur : "
                               f"{' '.join((r.get('body') or '').split())[:200]}", message, r["status"])
    if res.get("timedOut"):
        return ("unknown", f"Le site n'a pas fini de répondre après {res.get('waitedMs', 0) // 1000} s : à vérifier sur le site",
                message, 0)
    if ok:
        text = f"Reçu par le site (réponse {ok[-1]['status']} du serveur)"
        if message:
            text += f" · « {message[:200]} »"
        return ("accepted", text, message, ok[-1]["status"])
    if message and any(w in low for w in SUCCESS_WORDS):
        return ("accepted", f"Le site affiche : « {message[:200]} »", message, 0)
    return ("unknown", "Aucune réponse du site ni message après l'envoi : à vérifier sur le site", message, 0)


def _public(value: Any) -> Any:
    """Variables montrées dans l'app : sans les champs internes (« _url » des fichiers...)."""
    if isinstance(value, list):
        return [{k: v for k, v in x.items() if not str(k).startswith("_")} if isinstance(x, dict) else x for x in value]
    return value


class Engine:
    def __init__(self, ctx: RunContext):
        self.ctx = ctx
        self.flow = ctx.flow
        self.settings = ctx.flow.settings

    # ------------------------------------------------------------------ helpers

    async def log(self, level: str, message: str, step: Step | None = None, screenshot: bytes | None = None):
        event: dict[str, Any] = {
            "type": "log",
            "level": level,
            "message": message,
            "stepsDone": self.ctx.steps_done,
        }
        if step is not None:
            event["stepId"] = step.id
            event["stepType"] = step.type
        if screenshot:
            event["screenshot"] = base64.b64encode(screenshot).decode("ascii")
        await self.ctx.emit(event)

    async def notify(self, level: str, title: str, message: str):
        await self.ctx.emit({"type": "notify", "level": level, "title": title, "message": message})

    async def send_data(self):
        # Les mots de passe ne quittent jamais le worker (ni dans les données du run, ni dans l'app).
        visible = {k: _public(v) for k, v in self.ctx.variables.items() if not self.flow.is_secret(k)}
        await self.ctx.emit({"type": "data", "datasets": self.ctx.datasets, "variables": visible,
                             "heals": self.ctx.heals, "items": self.ctx.items})

    async def sleep(self, ms: int | None):
        if not ms or ms <= 0:
            self.check_stop()
            return
        try:
            await asyncio.wait_for(self.ctx.stop_event.wait(), timeout=ms / 1000)
        except asyncio.TimeoutError:
            return
        raise StopRequested()

    def check_stop(self):
        if self.ctx.stop_event.is_set():
            raise StopRequested()

    async def checkpoint(self):
        """Point d'arrêt entre deux steps : gère l'arrêt et la pause."""
        self.check_stop()
        resume = self.ctx.resume_event
        if resume is not None and not resume.is_set():
            await self.log("warn", "En pause")
            await self.progress(None, "paused")
            while not resume.is_set():
                self.check_stop()
                try:
                    await asyncio.wait_for(resume.wait(), timeout=0.5)
                except asyncio.TimeoutError:
                    pass
            self.check_stop()
            await self.log("info", "Reprise")
            await self.progress(None, "resumed")

    async def progress(self, step: Step | None, state: str, ms: int | None = None):
        """Avancement pour la vue en direct (step en cours, terminé, en échec...)."""
        event: dict[str, Any] = {"type": "progress", "state": state, "stepsDone": self.ctx.steps_done}
        if step is not None:
            event["stepId"] = step.id
        if ms is not None:
            event["ms"] = ms
        await self.ctx.emit(event)

    def timeout_of(self, step: Step) -> int:
        return step.timeoutMs or self.settings.stepTimeoutMs

    def describe(self, step: Step) -> str:
        label = f"« {step.label} » " if step.label else ""
        target = step.selector or step.url or step.key or ""
        return f"{label}{step.type} {target}".strip()

    # ------------------------------------------------------------------ run

    async def run(self) -> str:
        """Exécute le flow. Renvoie le statut final: succeeded | failed | stopped."""
        ctx = self.ctx
        ctx.variables = dict(self.flow.variables)
        await ctx.emit({"type": "status", "status": "running", "stepsDone": 0})
        status, error = "succeeded", None
        try:
            if self.flow.startUrl:
                url = ctx.r(self.flow.startUrl)
                start = Step(id="start", type="navigate", url=url, label="Page de départ")
                await self.exec_step(start)
            await self.exec_steps(self.flow.steps)
            await self.log("info", f"Flow terminé ({ctx.steps_done} steps)", screenshot=await ctx.driver.screenshot())
            if ctx.items:
                failed = sum(1 for i in ctx.items if i["status"] == "failed")
                unsure = sum(1 for i in ctx.items if i["status"] == "unconfirmed")
                ok = len(ctx.items) - failed - unsure
                summary = f"{ok} réussi(s), {unsure} à vérifier, {failed} en échec sur {len(ctx.items)}"
                await self.log("error" if failed else ("warn" if unsure else "success"), summary)
                if failed:
                    # Le run n'est pas « réussi » si un élément a échoué : le détail de chacun est dans le résumé.
                    status, error = "failed", summary
        except StopRequested:
            status, error = "stopped", "Arrêté par l'utilisateur"
            await self.log("warn", error)
        except RunFailed as exc:
            status, error = "failed", str(exc)
            await self.log("error", f"Run en échec : {error}")
        except Exception as exc:  # noqa: BLE001 - toute erreur inattendue termine le run proprement
            status, error = "failed", f"Erreur interne : {exc}"
            await self.log("error", error)
        await self.send_data()
        await ctx.emit({"type": "status", "status": status, "error": error, "stepsDone": ctx.steps_done})
        return status

    async def exec_steps(self, steps: list[Step]):
        for step in steps:
            if not step.enabled:
                continue
            await self.checkpoint()
            if step.type in CONTAINER_TYPES:
                await self.progress(step, "running")
                await self.exec_container(step)
                await self.progress(step, "done")
            else:
                await self.exec_step(step)

    # ------------------------------------------------------------------ containers

    async def exec_container(self, step: Step):
        await self.sleep(step.delayBeforeMs)
        if step.type == "if":
            ok = await self.check_condition(step.condition)
            await self.log("info", f"Condition {'vraie' if ok else 'fausse'} : {self.describe_condition(step.condition)}", step)
            await self.exec_steps(step.then if ok else step.else_)
            return
        await self.exec_loop(step)

    async def exec_loop(self, step: Step):
        ctx = self.ctx
        parent_loop, parent_item = ctx.loop, ctx.item
        mode = step.mode or ("count" if step.times else "while")
        limit = max(step.maxIterations, 0)
        iterations: list[tuple[dict[str, Any], Any]] = []

        if mode == "count":
            iterations = [({}, None) for _ in range(min(step.times or 0, limit))]
        elif mode == "elements":
            if not step.selector:
                raise RunFailed(f"Boucle {step.id}: selector manquant")
            sel = await self.selector_of(step.selector, step)
            n = await ctx.driver.count(sel)
            iterations = [({"selector": f"{sel} >> nth={i}", "total": n}, None) for i in range(min(n, limit))]
        elif mode == "data":
            source = step.source or ""
            data = ctx.datasets.get(source)
            if data is None:
                data = ctx.variables.get(source)
            if not isinstance(data, list):
                raise RunFailed(f"Boucle {step.id}: '{source}' n'est pas une liste ou un dataset")
            iterations = [({"total": len(data)}, row) for row in data[:limit]]

        await self.log("info", f"Boucle ({mode}) démarrée", step)
        index = 0
        try:
            if mode == "while":
                while index < limit and await self.check_condition(step.condition):
                    await self._iteration(step, index, {}, None, parent_loop)
                    index += 1
                if index >= limit:
                    await self.log("warn", f"Boucle arrêtée à maxIterations={limit}", step)
            else:
                for extra, item in iterations:
                    await self._iteration(step, index, extra, item, parent_loop)
                    index += 1
        except BreakLoop:
            await self.log("info", f"Sortie de boucle (break) après {index + 1} tour(s)", step)
        finally:
            ctx.loop, ctx.item = parent_loop, parent_item
        await self.log("info", f"Boucle terminée : {index} tour(s)", step)

    async def _iteration(self, step: Step, index: int, extra: dict, item: Any, parent_loop):
        self.check_stop()
        ctx = self.ctx
        ctx.loop = {"index": index, "number": index + 1, "parent": parent_loop, **extra}
        if item is not None:
            ctx.item = item
        if not (step.continueOnError or step.resultDataset):
            await self.exec_steps(step.steps)
            return

        # Un élément par tour (ex : un fichier) : on note son résultat, et un échec ne bloque pas les suivants.
        label = ctx.r(step.itemLabel) if step.itemLabel else (str(item.get("nom")) if isinstance(item, dict) and item.get("nom")
                                                              else f"Élément {index + 1}")
        ctx.item_check, ctx.item_sent, ctx.upload_verdict, ctx.item_label = None, False, None, label
        total = extra.get("total")
        # Repère lu par le panneau en direct : sur quel élément on est, et combien il en reste.
        await self.log("info", f"▶ Fichier {index + 1}/{total} : {label}" if total else f"▶ Élément {index + 1} : {label}", step)
        started = time.monotonic()
        try:
            if ctx.fetch_item and isinstance(item, dict) and item.get("_url"):
                try:
                    await ctx.fetch_item(item)
                except Exception as exc:  # noqa: BLE001
                    raise RunFailed(f"Fichier non récupéré depuis le serveur de l'app : {exc}") from exc
            await self.exec_steps(step.steps)
            verdict = ctx.upload_verdict
            if ctx.item_check is True:
                status, detail = "ok", "Réussi (le site l'a confirmé)"
            elif verdict and verdict[0] == "accepted":
                status, detail = "ok", verdict[1]
            elif verdict and verdict[0] == "unknown":
                status, detail = "unconfirmed", verdict[1]
            else:
                status = "unconfirmed"
                detail = ("Envoyé, mais aucun message de réussite n'est défini : à vérifier sur le site"
                          if ctx.item_check == "missing" or ctx.item_check is None else "À vérifier")
        except (RunFailed, StepError) as err:
            if not step.continueOnError:
                raise
            status = "failed"
            detail = str(err.args[0] if err.args else err)
            if ctx.item_sent:
                detail += " · le fichier a peut-être été reçu par le site : à vérifier avant de le renvoyer"
            await self.log("error", f"« {label} » : échec, on passe au suivant", step)
            try:
                await ctx.driver.reload(self.timeout_of(step))  # repartir d'une page propre
            except Exception:  # noqa: BLE001
                pass
        record = {"element": label, "status": status, "detail": detail,
                  "ms": int((time.monotonic() - started) * 1000)}
        if ctx.upload_verdict:
            if ctx.upload_verdict[2]:
                record["siteMessage"] = ctx.upload_verdict[2]
            if ctx.upload_verdict[3]:
                record["http"] = ctx.upload_verdict[3]
        if isinstance(item, dict):
            for k in ("id", "nom", "dossier", "sha256"):
                if k in item:
                    record[k] = item[k]
        ctx.items.append(record)
        if ctx.drop_item and isinstance(item, dict):
            ctx.drop_item(item)  # le fichier ne reste pas sur le disque du worker
        if step.resultDataset:
            ctx.datasets.setdefault(step.resultDataset, []).append({
                "Élément": label, "Résultat": {"ok": "Réussi", "unconfirmed": "À vérifier", "failed": "Échec"}[status],
                "Détail": detail, "Message du site": record.get("siteMessage", ""),
                "Réponse du serveur": str(record.get("http", ""))})
        level = {"ok": "success", "unconfirmed": "warn", "failed": "error"}[status]
        await self.log(level, f"{label} : {record['detail']}", step)
        await self.send_data()

    # ------------------------------------------------------------------ HTML collé

    async def selector_of(self, raw: str | None, step: Step | None = None) -> str | None:
        """Rend le sélecteur utilisable : remplace les {{variables}} et convertit un HTML collé."""
        sel = self.ctx.r(raw) if raw else raw
        if not looks_like_html(sel):
            return sel
        cached = self.ctx.html_selectors.get(sel)
        if cached:
            return cached
        conv = convert(sel)
        cands = conv.candidates or (conv.options[0]["candidates"] if conv.options else [])
        if not cands:
            raise StepError("not_found", "HTML collé non reconnu : collez un élément (clic droit > Copier l'élément)")
        if conv.options:
            await self.log("warn", f"Le HTML collé contient {len(conv.options)} éléments interactifs, "
                                   f"j'utilise le premier : {conv.options[0]['description']}", step)
        chosen = fallback = None
        for cand in cands:
            n = await self.ctx.driver.count(cand["selector"])
            if n == 1:
                chosen = cand
                break
            if n > 1 and fallback is None:
                fallback = cand
        pick = chosen or fallback or cands[0]
        if chosen:
            self.ctx.html_selectors[sel] = pick["selector"]
        await self.log("info", f"HTML collé → {pick['selector']} ({pick['reason']}"
                               f"{'' if chosen else ', pas encore unique sur la page'})", step)
        return pick["selector"]

    # ------------------------------------------------------------------ auto-réparation

    async def heal(self, step: Step, err: StepError) -> bool:
        """Le step n'a pas trouvé son élément. Avant d'appeler les règles d'erreur, on essaie :
        1. d'attendre que la page finisse de charger (site lent) ;
        2. les autres sélecteurs enregistrés pour cet élément ;
        3. l'élément qui ressemble le plus à l'empreinte enregistrée (texte, label, name...).
        Si ça marche, le step est refait avec le nouveau sélecteur et la réparation est proposée à la fin."""
        if not step.selector or "{{" in step.selector:
            return False
        d = self.ctx.driver
        current = self.ctx.healed.get(step.id) or await self.selector_of(step.selector, step)

        if hasattr(d, "settle"):
            await d.settle(self.timeout_of(step))
            if await d.count(current) > 0:
                await self.log("info", "Page lente : l'élément est apparu après le chargement complet, nouvel essai", step)
                return True

        ref = (step.model_extra or {}).get("ref") or {}
        found, how = None, None
        for cand in ref.get("candidates") or []:
            if cand != current and await d.count(cand) == 1:
                found, how = cand, "autre sélecteur enregistré"
                break
        if not found and self.settings.selfHeal and ref.get("fingerprint") and hasattr(d, "find_by_fingerprint"):
            found = await d.find_by_fingerprint(ref["fingerprint"])
            how = "ressemblance avec l'élément enregistré"
        if not found:
            return False

        self.ctx.healed[step.id] = found
        self.ctx.heals.append({"stepId": step.id, "old": step.selector, "new": found, "how": how})
        await self.log("warn", f"Élément retrouvé autrement ({how}) : {found} au lieu de {current}", step)
        return True

    # ------------------------------------------------------------------ conditions

    def describe_condition(self, cond: Condition | None) -> str:
        if cond is None:
            return "aucune"
        target = cond.selector or cond.text or cond.variable or ""
        return f"{'NON ' if cond.negate else ''}{cond.kind} {target}".strip()

    async def check_condition(self, cond: Condition | None) -> bool:
        if cond is None:
            return False
        ctx, d = self.ctx, self.ctx.driver
        kind = cond.kind
        if kind == "always":
            result = True
        elif kind == "selectorExists":
            result = await d.count(await self.selector_of(cond.selector or "")) > 0
        elif kind == "selectorVisible":
            result = await d.is_visible(await self.selector_of(cond.selector or ""))
        elif kind == "textOnPage":
            result = (ctx.r(cond.text or "") or "").lower() in (await d.page_text()).lower()
        elif kind == "urlContains":
            result = (ctx.r(cond.text or cond.value or "") or "") in (await d.current_url())
        else:
            current = ctx.variables.get(cond.variable or "")
            if current is None and cond.variable:
                current = render("{{" + cond.variable + "}}", ctx.scope())
                current = None if current and current.startswith("{{") else current
            expected = ctx.r(cond.value) or ""
            if kind == "variableEquals":
                result = str(current if current is not None else "") == expected
            elif kind == "variableContains":
                result = expected in str(current if current is not None else "")
            else:  # variableNotEmpty
                result = current not in (None, "", [], {})
        return not result if cond.negate else bool(result)

    # ------------------------------------------------------------------ leaf steps

    async def exec_step(self, step: Step):
        attempts = 0
        heal_tried = False
        await self.progress(step, "running")
        while True:
            await self.checkpoint()
            started = time.monotonic()
            try:
                await self.sleep(step.delayBeforeMs)
                detail = await self.perform(step)
                self.ctx.steps_done += 1
                ms = int((time.monotonic() - started) * 1000)
                await self.log("info", f"✓ {self.describe(step)}{(' → ' + detail) if detail else ''} ({ms} ms)", step)
                delay = step.delayAfterMs if step.delayAfterMs is not None else self.settings.defaultDelayMs
                await self.sleep(delay)
                rule = await self.check_watchers()
                if rule is not None:
                    raise StepError("watch", f"Surveillance « {rule.name} » déclenchée")
                self.ctx.watch_hits.clear()
                await self.progress(step, "done", ms)
                return
            except (StopRequested, BreakLoop, RunFailed):
                raise
            except StepError as err:
                err_kind = err.kind
                if err.kind in ("not_found", "timeout") and not heal_tried and not (step.type == "upload" and self.ctx.item_sent):
                    heal_tried = True
                    if await self.heal(step, err):
                        continue
                decision = await self.handle_error(step, err, attempts)
            except Exception as exc:  # noqa: BLE001
                err_kind = "script"
                decision = await self.handle_error(step, StepError("script", str(exc)), attempts)
            if decision.action == "retry":
                attempts += 1
                continue
            if decision.action == "skip":
                await self.progress(step, "done" if err_kind == "watch" else "skipped")
                if err_kind == "watch":
                    await self.log("info", f"Suite du flow ({decision.reason})", step)
                else:
                    await self.log("warn", f"Step ignoré : {decision.reason}", step)
                return
            await self.progress(step, "failed")
            raise RunFailed(decision.reason)

    async def check_watchers(self) -> ErrorRule | None:
        for rule in self.flow.errorRules:
            if rule.watch and (rule.textOnPage or rule.selectorVisible or rule.urlContains):
                if await self.page_matches(rule):
                    return rule
        return None

    async def page_matches(self, rule: ErrorRule) -> bool:
        d = self.ctx.driver
        if rule.textOnPage and rule.textOnPage.lower() not in (await d.page_text()).lower():
            return False
        if rule.selectorVisible and not await d.is_visible(rule.selectorVisible):
            return False
        if rule.urlContains and rule.urlContains not in await d.current_url():
            return False
        return True

    async def find_rule(self, err: StepError) -> ErrorRule | None:
        for rule in self.flow.errorRules:
            if err.kind == "watch":
                if not rule.watch:
                    continue
            elif "any" not in rule.kinds and err.kind not in rule.kinds:
                continue
            if await self.page_matches(rule):
                return rule
        return None

    async def handle_error(self, step: Step, err: StepError, attempts: int) -> Decision:
        """Moniteur d'erreurs : décide retry / skip / stop et applique la réaction (notif, refresh...)."""
        if step.type == "upload" and self.ctx.item_sent:
            # Le fichier est déjà parti vers le site : jamais de nouvel essai automatique (pas de double envoi).
            # La capture a déjà été prise avant toute actualisation.
            await self.log("error", f"✗ {self.describe(step)} : {err.message} (pas de nouvel envoi automatique)", step)
            return Decision("stop", err.message)
        shot = await self.ctx.driver.screenshot() if self.settings.screenshotOnError else None
        await self.log("error", f"✗ {self.describe(step)} : [{err.kind}] {err.message}", step, shot)
        timeout = self.timeout_of(step)

        # 1. Réaction définie sur le step lui-même
        if step.onError != "inherit":
            limit = max(step.retries, 1)
            if step.onError in ("retry", "refresh") and attempts < limit:
                if step.onError == "refresh":
                    await self.safe_reload(timeout)
                return Decision("retry", "onError du step")
            if step.onError == "skip":
                return Decision("skip", f"onError=skip ({err.message})")
            if step.onError == "stop":
                return Decision("stop", f"{self.describe(step)} : {err.message}")
            return Decision("stop", f"{self.describe(step)} : {err.message} (après {attempts} nouvel(s) essai(s))")

        # 2. Simples nouveaux essais du step
        if err.kind != "watch" and attempts < step.retries:
            await self.log("warn", f"Nouvel essai {attempts + 1}/{step.retries}", step)
            return Decision("retry", "retries du step")

        # 3. Règles du flow
        rule = await self.find_rule(err)
        if rule is None:
            return Decision("stop", f"{self.describe(step)} : {err.message}")

        if rule.watch or err.kind == "watch":
            # Règle de surveillance : on compte les déclenchements consécutifs (remis à zéro dès qu'un step passe).
            hits = self.ctx.watch_hits.get(rule.name, 0) + 1
            self.ctx.watch_hits[rule.name] = hits
            used = hits
        else:
            used = attempts + 1
        if used > rule.maxAttempts:
            reason = f"Règle « {rule.name} » : limite de {rule.maxAttempts} tentative(s) atteinte ({err.message})"
            if rule.notify:
                await self.notify("error", f"Run #{self.ctx.run_id} arrêté", reason)
            return Decision("stop", reason)

        await self.log("warn", f"Règle « {rule.name} » appliquée (tentative {used}/{rule.maxAttempts}) → "
                               f"{'notif, ' if rule.notify else ''}{'refresh, ' if rule.refresh else ''}{rule.then}", step)
        if rule.notify:
            message = self.ctx.r(rule.message) or f"{self.describe(step)} : {err.message}"
            await self.notify("warn", f"Run #{self.ctx.run_id} : {rule.name}", message)
        if rule.refresh:
            await self.safe_reload(timeout)
        await self.sleep(rule.waitMs)
        if rule.then == "stop":
            return Decision("stop", f"Règle « {rule.name} » : {err.message}")
        return Decision(rule.then, f"règle « {rule.name} »")

    async def safe_reload(self, timeout: int):
        try:
            await self.ctx.driver.reload(timeout)
            await self.log("info", "Page rafraîchie")
        except StepError as exc:
            await self.log("warn", f"Échec du rafraîchissement : {exc.message}")

    # ------------------------------------------------------------------ actions

    async def perform(self, step: Step) -> str | None:
        """Exécute l'action d'un step simple. Renvoie un petit détail pour le log."""
        ctx, d, r = self.ctx, self.ctx.driver, self.ctx.r
        timeout = self.timeout_of(step)
        if step.itemCheck and not (ctx.r(step.selector) or "").strip():
            # Pas de signe de réussite défini : le tour sera « à vérifier », jamais compté comme réussi.
            ctx.item_check = ctx.item_check or "missing"
            return "aucun signe de réussite défini"
        sel = await self.selector_of(step.selector, step) if step.selector else None
        if step.id in ctx.healed:
            sel = ctx.healed[step.id]
        if sel and hasattr(d, "highlight"):
            await d.highlight(sel)  # cadre autour de l'élément visé, visible dans la vue en direct
        for text in (sel, r(step.value), r(step.url)):
            missing = unresolved(text)
            if missing:
                await self.log("warn", f"Variable(s) non trouvée(s) : {', '.join(missing)}", step)

        t = step.type
        if t == "navigate":
            await d.goto(r(step.url) or "", timeout)
        elif t == "click":
            await d.click(sel, timeout)
        elif t == "type":
            await d.fill(sel, r(step.value) or "", timeout)
        elif t == "select":
            await d.select(sel, r(step.value) or "", timeout)
        elif t == "press":
            await d.press(sel, r(step.key or step.value) or "Enter", timeout)
        elif t == "hover":
            await d.hover(sel, timeout)
        elif t == "scroll":
            await d.scroll(sel, timeout)
        elif t == "wait":
            await self.sleep(step.ms if step.ms is not None else int(r(step.value) or 1000))
        elif t == "waitFor":
            await d.wait_for(sel, step.state, timeout)
            if step.itemCheck:
                ctx.item_check = True
        elif t == "upload":
            path = r(step.value) or ""
            if not path or not os.path.isfile(path):
                raise StepError("assertion", f"Fichier introuvable sur le worker : {os.path.basename(path) or '(vide)'}")
            wait = max(int(self.settings.uploadWaitMs or 0), 0)
            name = os.path.basename(path)
            await self.log("info", f"Envoi de « {name} » : j'attends la réponse du site (max {wait // 1000} s)", step)
            res = await d.upload(sel, path, timeout, wait)
            ctx.item_sent = True
            verdict = judge_upload(res)
            ctx.upload_verdict = verdict
            if verdict and verdict[0] != "accepted":
                # Capture AVANT d'actualiser la page, pour voir ce que le site affichait.
                shot = await d.screenshot()
                who = ctx.item_label or name
                await self.log("error" if verdict[0] == "refused" else "warn", f"« {who} » : {verdict[1]}", step, screenshot=shot)
                if verdict[0] == "refused":
                    raise StepError("assertion", verdict[1])
            return f"{name} : {verdict[1]}" if verdict else name
        elif t == "refresh":
            await d.reload(timeout)
        elif t == "extract":
            value = await d.read(sel, step.attribute, timeout)
            name = step.saveAs or step.id
            ctx.variables[name] = value
            if step.dataset:
                ctx.datasets.setdefault(step.dataset, []).append({name: value})
                await self.send_data()
            return f"{name} = {value[:80]!r}"
        elif t == "extractTable":
            rows = await d.extract_table(sel, step.columns, timeout)
            return await self.store_rows(step, rows)
        elif t == "extractList":
            rows = await d.extract_list(sel, step.fields, timeout)
            return await self.store_rows(step, rows)
        elif t == "setVariable":
            if not step.saveAs:
                raise RunFailed(f"setVariable {step.id}: saveAs manquant")
            ctx.variables[step.saveAs] = r(step.value) or ""
            return f"{step.saveAs} = {ctx.variables[step.saveAs]!r}"
        elif t == "script":
            result = await d.evaluate(step.script or "() => null", ctx.variables)
            if step.saveAs:
                ctx.variables[step.saveAs] = result
            return f"résultat: {str(result)[:80]}"
        elif t == "screenshot":
            shot = await d.screenshot()
            await self.log("info", "Capture d'écran", step, shot)
        elif t == "notify":
            message = r(step.message or step.value) or ""
            await self.notify(step.level, r(step.label) or f"Run #{ctx.run_id}", message)
            return message
        elif t == "assert":
            if not await self.check_condition(step.condition):
                raise StepError("assertion", f"Condition non respectée : {self.describe_condition(step.condition)}")
        elif t == "break":
            raise BreakLoop()
        else:
            raise RunFailed(f"Type de step non géré : {t}")
        return None

    async def store_rows(self, step: Step, rows: list[dict]) -> str:
        name = step.dataset or step.saveAs or step.id
        if step.append:
            self.ctx.datasets.setdefault(name, []).extend(rows)
        else:
            self.ctx.datasets[name] = list(rows)
        await self.send_data()
        return f"{len(rows)} ligne(s) → {name} (total {len(self.ctx.datasets[name])})"
