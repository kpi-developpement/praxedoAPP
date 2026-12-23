"""Imitation locale de mig-dashboard pour les tests : HTTPS avec un certificat EXPIRÉ, connexion,
menu « Données Zouheir », bouton « Choisir un fichier » qui ouvre la fenêtre de choix de fichier.
Selon le nom du fichier : « refuse » = rejeté (422 + message), « erreur500 » = erreur serveur,
« lent » = envoi lent avec un indicateur de chargement, « muet » = accepté (200) sans aucun message,
« local » = le site ne fait aucune requête et n'affiche rien."""
from __future__ import annotations

import asyncio
import datetime as dt
from pathlib import Path

from fastapi import FastAPI, File, Header, UploadFile
from fastapi.responses import HTMLResponse, JSONResponse

received: list[str] = []
received_by: list[tuple[str, str]] = []  # (identifiant connecté, fichier)
received_sizes: dict[str, int] = {}

LOGIN = """<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>MIG Dashboard</title></head><body>
<form id="f"><input type="text" autocomplete="username" placeholder="Votre identifiant">
<input type="password" autocomplete="current-password" placeholder="Mot de passe">
<button type="submit">Connexion</button></form>
<script>document.getElementById('f').addEventListener('submit', (e) => { e.preventDefault();
 if (document.querySelector('[type=password]').value !== 'pw') return;
 sessionStorage.setItem('ok', '1');
 sessionStorage.setItem('user', document.querySelector('[autocomplete=username]').value); setTimeout(() => location.href = '/app', 300); });</script></body></html>"""

APP = """<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>MIG Dashboard - Accueil</title></head><body>
<nav><a class="sb-item"><span class="sb-label">Accueil</span></a>
<a class="sb-item" id="z"><span class="sb-label">Données Zouheir</span></a></nav>
<main id="main"><h1>Accueil</h1></main>
<script>
if (!sessionStorage.getItem('ok')) location.href = '/';
document.getElementById('z').addEventListener('click', () => {
  document.getElementById('main').innerHTML = `<h1>Données Zouheir</h1>
    <button type="button" class="btn-primary" id="pick">Choisir un fichier</button>
    <input type="file" id="file" hidden accept=".xlsx,.xls">
    <div id="msg"></div>`;
  const input = document.getElementById('file');
  document.getElementById('pick').onclick = () => input.click();
  input.onchange = async () => {
    const name = input.files[0].name;
    if (name.includes('local')) return;
    const fd = new FormData(); fd.append('file', input.files[0]);
    document.getElementById('msg').innerHTML = '<span class="spinner">Envoi en cours…</span>';
    const res = await fetch('/upload', { method: 'POST', body: fd, headers: { 'X-User': sessionStorage.getItem('user') || '' } });
    document.getElementById('msg').textContent = !res.ok
      ? (res.status === 422 ? 'Erreur : fichier refusé' : '')
      : (name.includes('muet') ? '' : 'Fichier « ' + name + ' » importé avec succès');
  };
});
</script></body></html>"""

app = FastAPI()


@app.get("/", response_class=HTMLResponse)
def login():
    return LOGIN


@app.get("/app", response_class=HTMLResponse)
def home():
    return APP


@app.post("/upload")
async def upload(file: UploadFile = File(...), x_user: str = Header(default="")):
    name = file.filename or ""
    if "lent" in name:
        await asyncio.sleep(4)
    size = 0
    while chunk := await file.read(1 << 20):
        size += len(chunk)
    received_sizes[name] = size
    received.append(name)
    received_by.append((x_user, name))
    if "erreur500" in name:
        return JSONResponse({"detail": "Internal Server Error: base indisponible"}, status_code=500)
    if "refuse" in name:
        return JSONResponse({"error": "refusé"}, status_code=422)
    return {"ok": True}


def expired_certificate(folder: Path) -> tuple[str, str]:
    """Certificat auto-signé pour 127.0.0.1, expiré depuis 149 jours (comme celui du vrai site)."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID
    import ipaddress

    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "127.0.0.1")])
    now = dt.datetime.now(dt.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - dt.timedelta(days=500)).not_valid_after(now - dt.timedelta(days=149))
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), False)
            .sign(key, hashes.SHA256()))
    cert_file, key_file = folder / "cert.pem", folder / "key.pem"
    cert_file.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key_file.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
                                           serialization.NoEncryption()))
    return str(cert_file), str(key_file)
