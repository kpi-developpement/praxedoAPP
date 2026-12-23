# bookworm (Debian 12) : supporté par Playwright 1.49 ; « slim » seul est passé à Debian 13 (trixie)
# où « playwright install --with-deps » échoue sur des paquets de polices disparus.
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && playwright install --with-deps chromium

COPY app ./app

ENV SESSIONS_DIR=/data/sessions
ENV MEDIA_DIR=/data/media
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
