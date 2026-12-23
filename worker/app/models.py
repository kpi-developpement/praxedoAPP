"""Format d'un flow (source de vérité pour l'exécution)."""
from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

StepType = Literal[
    "navigate", "click", "type", "select", "press", "hover", "scroll",
    "wait", "waitFor", "extract", "extractTable", "extractList",
    "setVariable", "screenshot", "refresh", "script", "notify",
    "loop", "if", "break", "assert",
]

ErrorKind = Literal["any", "timeout", "not_found", "navigation", "script", "assertion", "watch"]


class Condition(BaseModel):
    model_config = ConfigDict(extra="ignore")

    kind: Literal[
        "selectorExists", "selectorVisible", "textOnPage", "urlContains",
        "variableEquals", "variableContains", "variableNotEmpty", "always",
    ]
    selector: str | None = None
    text: str | None = None
    variable: str | None = None
    value: str | None = None
    negate: bool = False


class Step(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    id: str
    type: StepType
    label: str | None = None
    enabled: bool = True

    # cible et valeurs
    selector: str | None = None
    value: str | None = None
    url: str | None = None
    key: str | None = None
    script: str | None = None
    message: str | None = None
    level: Literal["info", "success", "warn", "error"] = "info"

    # extraction
    attribute: str | None = None          # text (défaut) | value | html | nom d'attribut
    saveAs: str | None = None             # nom de variable
    dataset: str | None = None            # nom du dataset où ajouter les lignes
    columns: list[str] | None = None      # colonnes à garder (extractTable)
    fields: dict[str, str] | None = None  # extractList: nom -> sous-sélecteur ("" = texte, "@href" = attribut)
    append: bool = True

    # attente
    ms: int | None = None
    state: Literal["visible", "attached", "hidden", "detached"] = "visible"

    # boucle / condition
    mode: Literal["count", "while", "elements", "data"] | None = None
    times: int | None = None
    maxIterations: int = 100
    source: str | None = None             # loop data: nom d'un dataset ou d'une variable liste
    condition: Condition | None = None
    steps: list[Step] = Field(default_factory=list)
    then: list[Step] = Field(default_factory=list)
    else_: list[Step] = Field(default_factory=list, alias="else")

    # timing et erreurs
    delayBeforeMs: int = 0
    delayAfterMs: int | None = None
    timeoutMs: int | None = None
    retries: int = 0
    onError: Literal["inherit", "retry", "refresh", "skip", "stop"] = "inherit"


class ErrorRule(BaseModel):
    """Règle appliquée quand une erreur arrive (ou, si watch=True, quand la page montre un signe d'erreur)."""

    model_config = ConfigDict(extra="ignore")

    name: str = "Règle"
    watch: bool = False
    kinds: list[ErrorKind] = Field(default_factory=lambda: ["any"])
    textOnPage: str | None = None
    selectorVisible: str | None = None
    urlContains: str | None = None
    notify: bool = False
    message: str | None = None
    refresh: bool = False
    waitMs: int = 0
    then: Literal["retry", "skip", "stop"] = "stop"
    maxAttempts: int = 2


class FlowSettings(BaseModel):
    model_config = ConfigDict(extra="allow")

    defaultDelayMs: int = 500
    stepTimeoutMs: int = 10_000
    screenshotOnError: bool = True
    reuseSession: bool = False
    recordVideo: bool = True      # vidéo de chaque run (mots de passe masqués)
    selfHeal: bool = True         # retrouver un élément qui a changé, grâce à l'empreinte enregistrée
    viewportWidth: int = 1366
    viewportHeight: int = 768


def clean_url(value: Any) -> Any:
    """« https://site/page Titre de la page » (titre collé avec l'adresse) -> « https://site/page »."""
    if isinstance(value, str):
        value = value.strip()
        if value[:4].lower() == "http" and " " in value:
            value = value.split()[0]
    return value


SECRET_NAME = re.compile(r"(pass|pwd|mdp|motdepasse|secret|token|apikey|api_key)", re.I)


class FlowDef(BaseModel):
    model_config = ConfigDict(extra="ignore")

    startUrl: str | None = None
    secrets: list[str] = Field(default_factory=list)   # variables à ne jamais montrer (mots de passe...)
    steps: list[Step] = Field(default_factory=list)
    errorRules: list[ErrorRule] = Field(default_factory=list)
    variables: dict[str, Any] = Field(default_factory=dict)
    settings: FlowSettings = Field(default_factory=FlowSettings)

    @field_validator("startUrl", mode="before")
    @classmethod
    def _clean_start(cls, v):
        return clean_url(v)

    def is_secret(self, name: str) -> bool:
        return name in self.secrets or bool(SECRET_NAME.search(name))


class RunRequest(BaseModel):
    runId: int
    flowId: int | None = None
    flow: FlowDef
    callbackUrl: str | None = None
    sessionKey: str | None = None
    liveKey: str | None = None


class ScanRequest(BaseModel):
    url: str
    sessionKey: str | None = None
    waitForSelector: str | None = None
    waitMs: int = 1000
    screenshot: bool = True


class SelectorTestRequest(BaseModel):
    url: str
    selector: str
    sessionKey: str | None = None
    waitMs: int = 1000


class RecorderRequest(BaseModel):
    url: str
    sessionKey: str | None = None
    backendUrl: str | None = None   # pour envoyer la vidéo de l'enregistrement au backend
    # Ajouter un step au milieu d'un flow : les steps d'avant sont rejoués dans le navigateur de l'enregistreur,
    # puis l'utilisateur a la main, sur la bonne page.
    replay: FlowDef | None = None

    @field_validator("url", mode="before")
    @classmethod
    def _clean(cls, v):
        return clean_url(v)


class HtmlSelectorRequest(BaseModel):
    html: str


class ValidateRequest(BaseModel):
    flow: dict[str, Any]


Step.model_rebuild()
