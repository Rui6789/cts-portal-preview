FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DATA_DIR=/data PORTAL_ORIGIN=https://cts.aesc.ai CONTENT_SUFFIX=aesc.ai
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt && useradd --uid 10001 --create-home portal && mkdir /data && chown portal:portal /data
COPY app.py seed.py ./
COPY public-vendor/ ./public-vendor/
COPY --from=web /web/dist ./static
USER portal
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD python -c "import os, urllib.parse, urllib.request; origin = (os.getenv('PORTAL_ORIGINS') or os.environ['PORTAL_ORIGIN']).split(',')[0].strip(); urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8000/healthz', headers={'Host': urllib.parse.urlsplit(origin).netloc}),timeout=3)"
CMD ["gunicorn","--bind","0.0.0.0:8000","--workers","2","--threads","4","--timeout","60","--access-logfile","-","app:app"]
