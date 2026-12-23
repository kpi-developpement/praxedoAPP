"""Captures des pages de l'UI dans un vrai Chromium (CI), pour vérifier le rendu à l'œil.
Usage : python ci/ui_screens.py <dossier de sortie> <id du run>"""
import asyncio
import sys
from pathlib import Path

from playwright.async_api import async_playwright

UI = "http://localhost:2635"
OUT = Path(sys.argv[1])
RUN = sys.argv[2] if len(sys.argv) > 2 else "1"


async def main():
    OUT.mkdir(parents=True, exist_ok=True)
    errors: list[str] = []
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={"width": 1440, "height": 900})
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)

        async def shot(name: str, path: str, wait: float = 1.5, full: bool = True):
            await page.goto(UI + path, wait_until="networkidle")
            await asyncio.sleep(wait)
            await page.screenshot(path=str(OUT / f"{name}.png"), full_page=full)

        await shot("01-accueil", "/")
        await page.mouse.move(700, 300)
        await asyncio.sleep(0.6)
        await page.screenshot(path=str(OUT / "01b-accueil-survol.png"))
        await shot("02-flow", "/flows/1")
        await shot("03-run", f"/runs/{RUN}", wait=4)
        await shot("04-runs", "/runs")

        # Enregistreur : ouvrir le site de démo, se connecter, comme un utilisateur
        await page.goto(UI + "/recorder", wait_until="networkidle")
        await page.screenshot(path=str(OUT / "05-enregistreur-vide.png"))
        await page.fill('input[placeholder^="https://"]', "http://localhost:8000/demo/login.html")
        await page.click("text=Ouvrir le site")
        img = page.locator('img[alt="Page en direct"]')
        await img.wait_for(state="visible", timeout=30_000)
        await asyncio.sleep(1.5)
        box = await img.bounding_box()
        # le formulaire de démo : champ utilisateur puis mot de passe puis bouton (positions lues dans la page du worker)
        await page.mouse.click(box["x"] + 200, box["y"] + 160)
        await asyncio.sleep(0.8)
        await page.screenshot(path=str(OUT / "06-enregistreur-page.png"))
        await asyncio.sleep(2)
        await page.screenshot(path=str(OUT / "07-enregistreur-actions.png"), full_page=True)
        await browser.close()
    (OUT / "console.txt").write_text("\n".join(errors) or "aucune erreur", encoding="utf-8")
    print("\n".join(errors) or "aucune erreur console")


asyncio.run(main())
