# Progreso del proyecto

Última actualización: 30/11/2026. Este documento no contiene contraseñas; están en el `.env` del
servidor (`grep ZO_ROOT_USER_PASSWORD .env`, etc.) y en los secrets de GitHub.

---

## 1. Qué está hecho y funcionando

### Aplicación
- Angular servido por nginx, backend Express (JWT, bcrypt, CRUD de usuarios, `/api/health`) y PostgreSQL 16.
- Pruebas: backend 43/43 (Jest/Supertest), frontend 26/26 (Vitest), E2E 10/10 (Playwright).
- Telemetría del backend (trazas, métricas y logs) con OpenTelemetry → OpenObserve.
- `/api/health` devuelve el commit desplegado en `api.commit`.

### EC2
- Los 6 servicios en `running` (`db`, `backend` y `frontend` además `healthy`):
  `db`, `backend`, `frontend`, `openobserve`, `otel-collector`, `thermal-probe`.
- `http://3.145.142.235:8080/api/health` → `status: ok`; `http://3.145.142.235:5080/healthz` → `ok`
  (ambos verificados también desde Internet).
- Login de la app comprobado (registro 201, login devuelve token, contraseña incorrecta 401).
- Commit desplegado en este momento: `a681f32` (desplegado por el pipeline el 27/11).

### OpenObserve (en la misma EC2, puerto 5080)
- Arranca sin reinicios, con volumen persistente `pruebas-final_openobserve_data` y límite de memoria.
- Login de `ruben727@gmail.com` comprobado (UI y basic auth).
- Ya recibe datos: logs (`default`, `host_temperature`), 74 streams de métricas y trazas.

### Pipeline (`.github/workflows/ci-cd.yml`)
- Jobs `test` → `notify-tests`, `deploy` → `notify-deploy`. Validado con actionlint (0 errores).
- Ya corrió en GitHub: los pushes de `bab2f82` y `a681f32` (27/11) pasaron pruebas y se desplegaron;
  los 4 eventos (`test`/`deploy` × 2) están en el stream `cicd_pipeline`.

### Dashboards y alertas (30/11)
- Los 3 dashboards importados en OpenObserve y validados contra datos reales (§3.2).
- Las 4 alertas creadas y verificadas: la de CPU se disparó (`firing`) en una prueba de carga (§3.3).
- Tráfico generado con `scripts/generate-traffic.sh` (logins correctos/incorrectos, CRUD, 401/404/400).

---

## 2. Problemas arreglados

### 26/11

| Problema | Causa | Arreglo |
|----------|-------|---------|
| OpenObserve se reiniciaba en bucle ("Please set root user email-id & password…") | `ZO_ROOT_USER_EMAIL` no era un correo válido | Se puso `ruben727@gmail.com` en el `.env` del servidor |
| OpenObserve seguía reiniciándose ("ZO_ROOT_USER_PASSWORD is too weak") | La contraseña no tenía mayúscula ni dígito | Se puso una contraseña que cumple las reglas (8–128, minúscula, mayúscula, dígito, símbolo) |
| Backend `unhealthy`: "password authentication failed for user postgres" | El script `prepare-production-env.sh` descartó el `POSTGRES_PASSWORD` original (era el valor de ejemplo) y generó uno nuevo; el volumen de la BD seguía con el original | Se restauró el original desde `.env.backup.20261127-023253` (sin borrar el volumen). Script corregido (commit `bab2f82`): siempre conserva las credenciales de Postgres, se detiene si la BD existe y no hay contraseña que conservar, y valida correo/contraseña de OpenObserve |
| OpenObserve sin datos tras cambiar la contraseña | backend, collector y sonda seguían con la contraseña vieja en su entorno | `docker compose up -d` los recreó con el `.env` nuevo |
| `/api/*` devolvía 502 tras recrear el backend | nginx resolvía la IP de `backend` solo al arrancar | Reinicio del frontend en el servidor; arreglo definitivo en `frontend/nginx.conf` (commit `a681f32`): `resolver 127.0.0.11` + variable en `proxy_pass`. Probado: recrear solo el backend ya no da 502; E2E 10/10; el error de la demo sigue fallando 9/10 |

Limpieza hecha: se borró el usuario de prueba `smoke-…@example.com` de la BD de producción y el archivo
`..env.swp` del servidor. Respaldos del `.env` en el servidor: `.env.backup.*` (permisos 600).

Efecto secundario: `JWT_SECRET` cambió en el servidor, así que las sesiones anteriores ya no valen
(hay que volver a iniciar sesión).


### 30/11

| Problema | Causa | Arreglo |
|----------|-------|---------|
| La validación de dashboards marcaba paneles vacíos | Validaba todo con 72 h, y los runs del pipeline tenían 74 h; además un `COUNT(*) = 0` contaba como "con datos" | El validador usa el rango de cada dashboard (CI/CD 7 d, resto 1 h) y trata los resultados solo con ceros como vacíos. Ningún stream ni campo estaba mal: no hubo que cambiar los JSON |
| No se podían crear alertas con nombres legibles | OpenObserve no admite espacios ni `%` en el nombre | Nombres técnicos (`cpu_mayor_80pct`, …) y título legible en la descripción |
| Destino de alertas que escribiera en OpenObserve | La protección SSRF bloquea `localhost` | No se relajó la protección: las alertas van sin destino y cada disparo se ve en **Alertas → Historial de alertas** |

---

## 3. Lo que falta

### 3.1 Antes de todo: secrets y push
- [x] Revisar/crear los secrets de GitHub (§4). `OPENOBSERVE_USER` = `ruben727@gmail.com`;
      `OPENOBSERVE_PASSWORD` = la misma que `ZO_ROOT_USER_PASSWORD` del servidor.
- [x] Security Group: puerto 22 abierto para los runners de GitHub (si está limitado a tu IP, el deploy falla).
- [x] Push de `bab2f82` y `a681f32` (desplegados).
- [ ] Push de los commits locales pendientes (este documento, dashboards/alertas, script de tráfico).
- [x] Comprobar en **Actions** que pasan los 4 jobs y que `/api/health` muestra el commit nuevo.

### 3.2 Importar dashboards
Archivos en `observability/dashboards/`: `cicd-pipeline.dashboard.json`, `app-backend.dashboard.json`,
`ec2-server.dashboard.json`. Pasos (UI o curl) en [OPENOBSERVE.md](OPENOBSERVE.md).
- [x] Importados los 3 (`npm run openobserve:setup`).
- [x] Validados con `npm run dashboards:validate`: todos los paneles con datos salvo 4 que dan 0 de verdad
      (*Pruebas fallidas*, *Fallos por suite*, *Tasa de error 5xx* y *Tasa de error en el tiempo*):
      se llenan con la demo del commit con error y con la prueba de la alerta de 5xx.

### 3.3 Crear alertas
Definidas en `observability/dashboards/alerts.js` y explicadas, con su SQL, en [OPENOBSERVE.md](OPENOBSERVE.md):
- [x] Sin destino (no hay SMTP): los disparos se ven en **Alertas → Historial de alertas**
      (<http://3.145.142.235:5080/web/alerts/history?org_identifier=default>).
- [x] `errores_5xx_mayor_5pct` (Tasa de errores 5xx > 5 %).
- [x] `cpu_mayor_80pct` (CPU > 80 %): **probada**, pasó a `firing` el 30/11 a las 05:16 UTC.
- [x] `ram_mayor_90pct` (RAM > 90 %).
- [x] `pipeline_pruebas_fallidas` (Pipeline con pruebas fallidas).
- [ ] Capturas: 5xx (parar la BD ~3 min), CPU (carga de 6 min) y pipeline (escenario A de la demo).
      Comandos en [OPENOBSERVE.md](OPENOBSERVE.md) §4.

### 3.4 Demo del commit con error
Guía completa en [DEMO.md](DEMO.md):
- [ ] Escenario A: `try_files … =404` en `frontend/nginx.conf` → falla Playwright, `deploy` queda *skipped*,
      queda registrado en `cicd_pipeline`.
- [ ] Escenario B: revertir + mejora del título de usuarios → pasa todo, se despliega y se registra.
- [ ] Capturas de cada paso (Actions, reporte de Playwright, dashboards, `/api/health`).

### 3.5 Reporte
- [ ] Arquitectura (app, EC2, OpenObserve, Collector) y diagrama del pipeline (ya hay uno en el README).
- [ ] Estrategia de pruebas (unitarias, integración, E2E) con resultados.
- [ ] Capturas de la demo A/B, dashboards y alertas.
- [ ] Temperatura: por qué no hay sensores en EC2 (Nitro) y la alternativa usada (README → *Temperatura*).
- [ ] Problemas encontrados y cómo se resolvieron (tabla de §2).

---

## 4. Datos útiles

| Dato | Valor |
|------|-------|
| IP pública de la EC2 | `3.145.142.235` |
| Usuario SSH | `ubuntu` (llave `proyecto-cicd-key.pem`) |
| Proyecto en el servidor | `/home/ubuntu/evaluacion-de-pruebas` |
| App | `http://3.145.142.235:8080` (health: `/api/health`) |
| OpenObserve | `http://3.145.142.235:5080` (health: `/healthz`), usuario `ruben727@gmail.com` |
| Repositorio | `https://github.com/ruben727/evaluacion-de-pruebas` (rama `main`) |
| Proyecto Compose / volúmenes | `pruebas-final` / `pruebas-final_db_data`, `pruebas-final_openobserve_data` |

### Secrets de GitHub (nombres)

| Secret | Contenido |
|--------|-----------|
| `EC2_HOST` | IP de la EC2 |
| `EC2_USER` | `ubuntu` |
| `EC2_SSH_KEY` | Contenido completo del `.pem` (con `BEGIN`/`END`) |
| `OPENOBSERVE_USER` | `ruben727@gmail.com` |
| `OPENOBSERVE_PASSWORD` | Igual a `ZO_ROOT_USER_PASSWORD` del `.env` del servidor |

### Streams de OpenObserve (organización `default`)

| Stream | Tipo | Origen |
|--------|------|--------|
| `cicd_pipeline` | logs | GitHub Actions (`notify-tests`, `notify-deploy`) |
| `default` | logs | Backend (pino → OTLP) |
| `default` | traces | Backend (OpenTelemetry) |
| `app_http_requests`, `app_http_errors`, `app_http_request_duration_*` | metrics | Backend |
| `system_*` (cpu, memory, network, disk, filesystem, paging, load) | metrics | OTel Collector (`host_metrics`) |
| `host_temperature` | logs | Sonda `thermal-probe` |

### Comandos frecuentes en el servidor

```bash
ssh -i "C:\Users\ruben\llaves\proyecto-cicd-key.pem" ubuntu@3.145.142.235
cd /home/ubuntu/evaluacion-de-pruebas
docker compose ps                                  # estado de los 6 servicios
docker compose logs --tail 50 backend              # logs de un servicio
curl -s localhost:8080/api/health; curl -s localhost:5080/healthz
export APP_COMMIT="$(git rev-parse HEAD)" && docker compose up -d --remove-orphans
```
