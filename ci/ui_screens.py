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
        await page.screenshot(path=str(OUT / "06-enregistreur-page.png"))
        box = await img.bounding_box()
        # clic dans la page puis saisie et Tab : l'app doit proposer « Enregistrer comme step ? »
        await page.mouse.click(box["x"] + box["width"] * 0.3, box["y"] + box["height"] * 0.3)
        await page.keyboard.type("demo")
        await page.keyboard.press("Tab")
        await asyncio.sleep(2)
        await page.screenshot(path=str(OUT / "07-enregistreur-confirmation.png"), full_page=True)

        # Ajout d'un step au milieu du flow de démo : panneau avant de rejouer, puis préparation
        await page.goto(UI + "/recorder?flowId=1&after=2", wait_until="networkidle")
        await asyncio.sleep(1.5)
        await page.screenshot(path=str(OUT / "08-ajout-au-milieu.png"), full_page=True)
        btn = page.locator("button", has_text="et ouvrir")
        if await btn.count():
            await btn.first.click()
            await asyncio.sleep(2.5)
            await page.screenshot(path=str(OUT / "09-ajout-preparation.png"))
            await asyncio.sleep(10)
            await page.screenshot(path=str(OUT / "10-ajout-pret.png"))
        # Flow prêt à l'emploi « Données Zouheir » : lancement avec choix du dossier et des sous-dossiers
        import json
        import tempfile
        import urllib.request

        flows = json.loads(urllib.request.urlopen("http://localhost:7322/api/flows").read())
        tpl = next((f for f in flows if f["definition"].get("templateId") == "mig-dashboard-zouheir"), None)
        if tpl:
            await shot("11-flow-zouheir", f"/flows/{tpl['id']}")
            base = Path(tempfile.mkdtemp()) / "base donnée BI partagé"
            import os as _os
            import time as _time
            for folder, names in {"Perf global": ["perf janvier.xlsx", "perf février.xlsx"],
                                  "SAV": ["sav semaine 1.xlsx", "sav semaine 3.xlsx", "sav semaine 2.xlsx", "sav semaine 4.xlsx", "~$sav.xlsx"],
                                  "Delai REE & Audit": ["délai.xlsx"], "Archives": ["vieux.xlsx"]}.items():
                (base / folder).mkdir(parents=True)
                for i, n in enumerate(names):
                    (base / folder / n).write_bytes(b"PK test")
                    # dates de modification différentes : « semaine 4 » est le dernier modifié
                    t = _time.time() - 86400 * (10 - (int(n.split()[-1][0]) if n[-6].isdigit() else i))
                    _os.utime(base / folder / n, (t, t))
            await page.goto(UI + f"/flows/{tpl['id']}?launch=1", wait_until="networkidle")
            await asyncio.sleep(1.5)
            await page.screenshot(path=str(OUT / "12-lancer-dossier.png"))
            await page.locator('.files-modal input[type="file"]').set_input_files(str(base))
            await asyncio.sleep(1)
            await page.screenshot(path=str(OUT / "13-lancer-sous-dossiers.png"), full_page=True)
            # Par défaut : le dernier fichier modifié de chaque sous-dossier (Perf global, SAV, Délai) = 3 fichiers
            assert await page.locator("text=Préparer 3 fichier(s)").count() == 1, "choix par défaut inattendu"
            await page.click("text=Voir les fichiers (4)")
            await page.locator(".folder-files label", has_text="sav semaine 2.xlsx").locator("input").check()
            await asyncio.sleep(0.4)
            assert await page.locator("text=Préparer 4 fichier(s)").count() == 1, "ajout d'un fichier non compté"
            await page.screenshot(path=str(OUT / "13b-voir-les-fichiers.png"), full_page=True)
            await page.click("text=Préparer")
            await page.wait_for_selector("text=dans cet ordre", timeout=30_000)
            await asyncio.sleep(0.5)
            await page.screenshot(path=str(OUT / "14-lancer-fichiers.png"), full_page=True)
        await browser.close()
    (OUT / "console.txt").write_text("\n".join(errors) or "aucune erreur", encoding="utf-8")
    print("\n".join(errors) or "aucune erreur console")
    dump_to_log()


def dump_to_log():
    """Recopie chaque capture (JPEG réduit, base64) dans le journal du job, pour les relire sans télécharger l'artefact."""
    import base64
    import io
    from PIL import Image

    for png in sorted(OUT.glob("*.png")):
        img = Image.open(png).convert("RGB")
        img.thumbnail((1280, 2400))
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=55)
        data = base64.b64encode(buf.getvalue()).decode()
        print(f"@@SHOT {png.stem}")
        for i in range(0, len(data), 4000):
            print("@@B " + data[i:i + 4000])
        print(f"@@END {png.stem}")


asyncio.run(main())
