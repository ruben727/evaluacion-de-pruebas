# OpenObserve: dashboards y alertas

Guía paso a paso para crear (o importar) los dashboards y las alertas del proyecto en
OpenObserve **v1.2.0**, que corre en la misma EC2.

- URL: `http://<IP-EC2>:5080` (p. ej. `http://3.145.142.235:5080`)
- Usuario / contraseña: `ZO_ROOT_USER_EMAIL` / `ZO_ROOT_USER_PASSWORD` del `.env` del servidor
- Organización: `default`

> La interfaz puede aparecer en español o en inglés según tu navegador. Abajo se indica el
> nombre en español y, entre paréntesis, en inglés.

---

## 1. Qué datos llegan y de dónde

| Stream | Tipo | Origen | Campos útiles |
|--------|------|--------|---------------|
| `cicd_pipeline` | logs | GitHub Actions (jobs `notify-tests` y `notify-deploy`, API `/_json`) | `type` (test/deploy), `result`, `success`, `commit`, `commit_short`, `commit_message`, `branch`, `actor`, `run_id`, `run_url`, `timestamp`, `backend_tests`, `frontend_tests`, `e2e_tests`, `tests_result` |
| `default` | logs | Backend (pino → OTLP) | `method`, `route`, `path`, `statuscode`, `durationms`, `userid`, `severity`, `trace_id`, `body` |
| `default` | traces | Backend (OpenTelemetry: http, express, pg) | `operation_name`, `duration`, `span_status`, `service_name` |
| `app_http_requests`, `app_http_errors`, `app_http_request_duration_*` | metrics | Backend (métricas propias por endpoint) | `http_route`, `http_request_method`, `http_response_status_code` |
| `system_*` (cpu, memory, network, disk, filesystem, paging, load) | metrics | OTel Collector (`host_metrics`) | `state`, `direction`, `device`, `mountpoint`, `host_name` |
| `host_temperature` | logs | Sonda `thermal-probe` | `sensor_available`, `celsius`, `sensor`, `reason` |

Para comprobarlo: menú **Datos → Streams** (*Data → Streams*). Los streams aparecen cuando llega el
primer dato (el de `cicd_pipeline`, tras la primera ejecución del pipeline).

> Nota sobre nombres: OpenObserve convierte los puntos en guiones bajos y pasa los campos a
> minúsculas (`statusCode` → `statuscode`, `system.cpu.utilization` → `system_cpu_utilization`).

---

## 2. Opción rápida: importar los dashboards (JSON)

Los tres dashboards están en `observability/dashboards/`:

| Archivo | Dashboard |
|---------|-----------|
| `cicd-pipeline.dashboard.json` | CI/CD - Pipeline de GitHub Actions (11 paneles) |
| `app-backend.dashboard.json` | Aplicación - API backend (13 paneles) |
| `ec2-server.dashboard.json` | Servidor - EC2 (host metrics) (14 paneles) |

**Desde la interfaz:**

1. Menú lateral **Dashboards**.
2. Botón **Importar** (*Import*) arriba a la derecha.
3. Pestaña **Archivo** (*File*) → arrastra los 3 `.dashboard.json` (o pestaña **JSON** y pega el contenido).
4. Elige la carpeta `default` → **Importar**.

**Desde la terminal, dashboards + alertas de una vez (recomendado):**

```bash
OO_URL=http://localhost:5080 OO_USER=<correo> OO_PASSWORD='<clave>' npm run openobserve:setup
```

`setup-openobserve.js` importa los dashboards que no existan (con `-- --replace` los reimporta) y crea o
actualiza las 4 alertas de `alerts.js`. Se puede ejecutar varias veces. En la EC2 no hace falta tener
Node instalado:

```bash
cd /home/ubuntu/evaluacion-de-pruebas
E=$(grep -E '^ZO_ROOT_USER_EMAIL=' .env | cut -d= -f2-); P=$(grep -E '^ZO_ROOT_USER_PASSWORD=' .env | cut -d= -f2-)
docker run --rm --network host -e OO_URL=http://127.0.0.1:5080 -e OO_USER="$E" -e OO_PASSWORD="$P" \
  -v "$PWD/observability:/w/observability:ro" -w /w node:22-alpine node observability/dashboards/setup-openobserve.js
```

**Solo los dashboards con curl:**

```bash
for f in observability/dashboards/*.dashboard.json; do
  curl -s -u "$OO_USER:$OO_PASSWORD" -H 'Content-Type: application/json' \
       -X POST "http://3.145.142.235:5080/api/default/dashboards" --data-binary "@$f"; echo
done
```

Los JSON se generan con `npm run dashboards` (fuente: `observability/dashboards/generate-dashboards.js`).
Para comprobar que todas las consultas funcionan contra tu servidor:

```bash
OO_URL=http://3.145.142.235:5080 OO_USER=<correo> OO_PASSWORD='<clave>' npm run dashboards:validate
```

La validación usa el rango con el que se abre cada dashboard (CI/CD: 7 días; app y servidor: 1 hora) y
marca como `VACIO` también los resultados que solo tienen ceros. En la EC2 (30/11/2026) todos los paneles
devolvieron datos salvo cuatro que dan **0 de verdad**: *Pruebas fallidas* y *Fallos por suite* (no ha
fallado ningún pipeline todavía) y *Tasa de error 5xx* / *Tasa de error en el tiempo* (la app no ha
tenido errores 5xx). Se llenan solos con la demo del commit con error y con la prueba de la alerta 1.

> El dashboard **CI/CD** solo tiene datos cuando corre el pipeline. Si llevas más de 7 días sin hacer
> push, amplía el rango (arriba a la derecha) o aparecerá vacío.

---

## 3. Crear los dashboards a mano (paso a paso)

### 3.1 Cómo se crea cualquier panel

1. **Dashboards → Nuevo dashboard** (*New dashboard*). Escribe el nombre → **Guardar**.
2. Dentro del dashboard: **Agregar panel** (*Add Panel*).
3. Arriba a la izquierda elige el **tipo de gráfico** (Línea, Barras apiladas, Métrica, Gauge, Dona, Tabla...).
4. En el panel de consulta (abajo):
   - **SQL** o **PromQL** (*Query type*).
   - Tipo de stream (`logs` / `metrics`) y el stream.
   - Activa **Consulta personalizada** (*Custom query*) y pega la consulta.
5. Para gráficos de tiempo usa `histogram(_timestamp) AS x_axis_1` como eje X; las columnas
   `y_axis_N` son las series y `breakdown_1` separa por colores.
6. En **Config** (panel derecho) ajusta la **Unidad** (*Unit*): porcentaje, milisegundos, bytes...
7. Pon el título → **Aplicar** (*Apply*) → **Guardar** (*Save*). Repite para cada panel.
8. Arrastra/redimensiona los paneles y guarda el dashboard. Arriba eliges el rango
   (p. ej. "Últimos 7 días") y el auto-refresco.

### 3.2 Dashboard del pipeline — stream `cicd_pipeline` (logs, SQL)

| Panel (tipo) | Consulta |
|--------------|----------|
| Ejecuciones de pruebas (Métrica) | `SELECT COUNT(*) AS y_axis_1 FROM "cicd_pipeline" WHERE type = 'test'` |
| Pruebas exitosas (Métrica) | `SELECT COUNT(*) AS y_axis_1 FROM "cicd_pipeline" WHERE type = 'test' AND result = 'success'` |
| Pruebas fallidas (Métrica) | `SELECT COUNT(*) AS y_axis_1 FROM "cicd_pipeline" WHERE type = 'test' AND result = 'failure'` |
| Tasa de éxito % (Métrica, unidad %) | `SELECT ROUND(100.0 * SUM(CASE WHEN result = 'success' THEN 1 ELSE 0 END) / COUNT(*), 1) AS y_axis_1 FROM "cicd_pipeline" WHERE type = 'test'` |
| Despliegues exitosos (Métrica) | `SELECT COUNT(*) AS y_axis_1 FROM "cicd_pipeline" WHERE type = 'deploy' AND result = 'success'` |
| Ejecuciones en el tiempo (Barras apiladas) | `SELECT histogram(_timestamp) AS x_axis_1, result AS breakdown_1, COUNT(*) AS y_axis_1 FROM "cicd_pipeline" WHERE type = 'test' GROUP BY x_axis_1, breakdown_1 ORDER BY x_axis_1` |
| Despliegues en el tiempo (Barras apiladas) | igual que la anterior con `type = 'deploy'` |
| Éxitos vs fallos (Dona) | `SELECT result AS x_axis_1, COUNT(*) AS y_axis_1 FROM "cicd_pipeline" WHERE type = 'test' GROUP BY x_axis_1 ORDER BY y_axis_1 DESC` |
| Resultado de despliegues (Dona) | igual con `type = 'deploy'` (verás `success` y `skipped` = no se desplegó porque fallaron las pruebas) |
| Últimas ejecuciones (Tabla) | `SELECT timestamp, type, result, branch, commit_short, commit_message, actor, backend_tests, frontend_tests, e2e_tests, run_url FROM "cicd_pipeline" ORDER BY _timestamp DESC LIMIT 50` |

### 3.3 Dashboard de la aplicación — stream `default` (logs, SQL) + métricas (PromQL)

Todas las consultas de logs filtran las líneas de petición HTTP con
`WHERE statuscode IS NOT NULL AND route IS NOT NULL`.

| Panel (tipo, unidad) | Consulta |
|----------------------|----------|
| Peticiones por segundo (Línea) | `SELECT histogram(_timestamp, '1 minute') AS x_axis_1, COUNT(*) / 60.0 AS y_axis_1 FROM "default" WHERE statuscode IS NOT NULL AND route IS NOT NULL GROUP BY x_axis_1 ORDER BY x_axis_1` |
| Latencia p50/p95/p99 (Línea, ms) | `SELECT histogram(_timestamp) AS x_axis_1, approx_percentile_cont(durationms, 0.5) AS y_axis_1, approx_percentile_cont(durationms, 0.95) AS y_axis_2, approx_percentile_cont(durationms, 0.99) AS y_axis_3 FROM "default" WHERE statuscode IS NOT NULL AND route IS NOT NULL GROUP BY x_axis_1 ORDER BY x_axis_1` |
| Latencia p95 por endpoint (Línea, ms) | `SELECT histogram(_timestamp) AS x_axis_1, concat(method, ' ', route) AS breakdown_1, approx_percentile_cont(durationms, 0.95) AS y_axis_1 FROM "default" WHERE statuscode IS NOT NULL AND route IS NOT NULL GROUP BY x_axis_1, breakdown_1 ORDER BY x_axis_1` |
| Peticiones por statusCode (Barras apiladas) | `SELECT histogram(_timestamp) AS x_axis_1, CAST(statuscode AS VARCHAR) AS breakdown_1, COUNT(*) AS y_axis_1 FROM "default" WHERE statuscode IS NOT NULL AND route IS NOT NULL GROUP BY x_axis_1, breakdown_1 ORDER BY x_axis_1` |
| Tasa de error 5xx % (Métrica, %) | `SELECT ROUND(100.0 * SUM(CASE WHEN statuscode >= 500 THEN 1 ELSE 0 END) / COUNT(*), 2) AS y_axis_1 FROM "default" WHERE statuscode IS NOT NULL AND route IS NOT NULL` |
| Errores por endpoint (Tabla) | `SELECT method, route, COUNT(*) AS peticiones, SUM(CASE WHEN statuscode >= 400 AND statuscode < 500 THEN 1 ELSE 0 END) AS errores_4xx, SUM(CASE WHEN statuscode >= 500 THEN 1 ELSE 0 END) AS errores_5xx, ROUND(100.0 * SUM(CASE WHEN statuscode >= 400 THEN 1 ELSE 0 END) / COUNT(*), 2) AS pct_error, ROUND(approx_percentile_cont(durationms, 0.95), 1) AS p95_ms FROM "default" WHERE statuscode IS NOT NULL AND route IS NOT NULL GROUP BY method, route ORDER BY errores_5xx DESC, errores_4xx DESC` |
| Distribución de statusCode (Dona) | `SELECT CAST(statuscode AS VARCHAR) AS x_axis_1, COUNT(*) AS y_axis_1 FROM "default" WHERE statuscode IS NOT NULL AND route IS NOT NULL GROUP BY x_axis_1 ORDER BY y_axis_1 DESC` |
| Peticiones/s por endpoint (Línea, **PromQL**, stream `app_http_requests`) | `sum by (http_route) (rate(app_http_requests[2m]))` — leyenda `{http_route}` |
| Latencia p95 por endpoint (Línea, **PromQL**, ms) | `histogram_quantile(0.95, sum by (le, http_route) (rate(app_http_request_duration_bucket[5m])))` |

### 3.4 Dashboard del servidor — streams `system_*` (metrics)

| Panel (tipo, unidad) | Consulta |
|----------------------|----------|
| CPU actual (Gauge, %, PromQL) | `100 * (1 - avg(system_cpu_utilization{state="idle"}))` |
| RAM usada (Gauge, %, PromQL) | `100 * sum(system_memory_utilization{state="used"})` |
| Disco `/` usado (Gauge, %, PromQL) | `100 * max(system_filesystem_utilization{mountpoint="/"})` |
| CPU usada en el tiempo (Línea, %, SQL) | `SELECT histogram(_timestamp) AS x_axis_1, ROUND(100 * (1 - AVG(value)), 2) AS y_axis_1 FROM "system_cpu_utilization" WHERE state = 'idle' GROUP BY x_axis_1 ORDER BY x_axis_1` |
| CPU por estado (Área apilada, %, SQL) | `SELECT histogram(_timestamp) AS x_axis_1, state AS breakdown_1, ROUND(100 * AVG(value), 2) AS y_axis_1 FROM "system_cpu_utilization" WHERE state <> 'idle' GROUP BY x_axis_1, breakdown_1 ORDER BY x_axis_1` |
| RAM usada (Línea, %, SQL) | `SELECT histogram(_timestamp) AS x_axis_1, ROUND(100 * AVG(value), 2) AS y_axis_1 FROM "system_memory_utilization" WHERE state = 'used' GROUP BY x_axis_1 ORDER BY x_axis_1` |
| Ancho de banda (Línea, bytes/s, PromQL) | `sum by (direction) (rate(system_network_io[2m]))` — leyenda `{direction}` |
| Disco lectura/escritura (Línea, bytes/s, PromQL) | `sum by (direction) (rate(system_disk_io[2m]))` |
| Uso de filesystems (Línea, %, SQL) | `SELECT histogram(_timestamp) AS x_axis_1, mountpoint AS breakdown_1, ROUND(100 * MAX(value), 2) AS y_axis_1 FROM "system_filesystem_utilization" GROUP BY x_axis_1, breakdown_1 ORDER BY x_axis_1` |
| Swap usada (Línea, bytes, PromQL) | `sum(system_paging_usage{state="used"})` |
| Load average (Línea, PromQL, 3 consultas) | `avg(system_cpu_load_average_1m)`, `..._5m`, `..._15m` |
| Temperatura (Tabla, SQL, stream `host_temperature`) | `SELECT * FROM "host_temperature" ORDER BY _timestamp DESC LIMIT 20` |

> Por qué la CPU es `1 - idle`: el receiver entrega la fracción de tiempo de cada estado
> (`user`, `system`, `iowait`, `steal`...). En una t3 conviene mirar **`steal`**: si sube, la
> instancia agotó sus créditos de CPU y AWS la está limitando.

---

## 4. Alertas

Las alertas **programadas** (*Scheduled*) de OpenObserve ejecutan una consulta SQL cada cierto
tiempo sobre una ventana (periodo) y se disparan si el resultado cumple la condición. Las consultas
de abajo **solo devuelven filas cuando se supera el umbral**, así que la condición es simplemente
"número de eventos ≥ 1".

Las 4 alertas ya están creadas en la EC2 con `npm run openobserve:setup` (ver §2). En OpenObserve se
llaman así (no admite espacios ni `%` en el nombre; el título legible está en la descripción):

| Nombre en OpenObserve | Alerta | Stream | Periodo / frecuencia |
|-----------------------|--------|--------|----------------------|
| `errores_5xx_mayor_5pct` | Tasa de errores HTTP 5xx > 5 % | logs / `default` | 5 min / 1 min |
| `cpu_mayor_80pct` | CPU del servidor > 80 % | metrics / `system_cpu_utilization` | 5 min / 1 min |
| `ram_mayor_90pct` | RAM del servidor > 90 % | metrics / `system_memory_utilization` | 5 min / 1 min |
| `pipeline_pruebas_fallidas` | Pipeline con pruebas fallidas | logs / `cicd_pipeline` | 10 min / 5 min |

Todas: condición **≥ 1 fila**, silencio 10 min, **sin destino**.

### 4.0 Dónde ver cuándo se disparó una alerta (sin correo)

No hace falta SMTP ni destino: OpenObserve guarda **cada evaluación** de cada alerta.

- **Alertas → Historial de alertas**: <http://3.145.142.235:5080/web/alerts/history?org_identifier=default>.
  Cada fila es una evaluación (una por minuto y alerta), con la hora, la ventana analizada y el
  **estado**: `normal` si no se cumplió o **`firing`** si se disparó. Filtra por el nombre de la alerta.
- **Alertas** (lista): cada alerta muestra cuándo se disparó por última vez.
- Por API: `GET /api/v2/default/alerts/history?size=50`.

Verificado en la EC2 el 30/11/2026: una carga de CPU de 6 minutos llevó la CPU al 100 % y
`cpu_mayor_80pct` pasó a `firing` a las 05:16 UTC, mientras las otras tres seguían en `normal`.

> **¿Por qué no un destino que escriba en un stream de OpenObserve?** Se intentó con un webhook a
> `http://localhost:5080/api/default/alertas_disparadas/_json`, pero OpenObserve lo rechaza ("blocked by
> SSRF guard"). Permitirlo exige `ZO_SSRF_ALLOW_LOOPBACK=true`, que relaja una protección de seguridad,
> así que no se activó: el historial ya cubre la necesidad.

### 4.1 Destino de notificación (opcional)

El destino es opcional: sin destino la alerta igualmente se evalúa y queda en el historial (§4.0).
Si quieres además un aviso externo (Discord, Slack o <https://webhook.site>):

1. **Alertas → Destinos de notificación** (*Alert Destinations*) → **Agregar destino**.
2. Nombre: `webhook-demo`. Tipo: **Webhook**.
3. URL: un webhook de **Discord** o **Slack**, o para pruebas una URL de <https://webhook.site>
   (te muestra en vivo cada aviso recibido). Método `POST`.
4. Plantilla (*Template*): **Plantillas de destinos → Agregar plantilla**, tipo Webhook, cuerpo:
   ```json
   {
     "content": "🚨 Alerta {alert_name} en {stream_name}: {rows}",
     "alerta": "{alert_name}",
     "stream": "{stream_name}",
     "disparada": "{alert_trigger_time_str}",
     "filas": "{rows}"
   }
   ```
   (`content` es el campo que muestra Discord; Slack usa `text`.) Asigna la plantilla al destino y guarda.
5. Asígnalo a las alertas: edita cada una y elige el destino, o vuelve a ejecutar el setup con
   `ALERT_DESTINATION=webhook-demo`.

### 4.2 Crear una alerta a mano (si no usas el script)

1. **Alertas → Agregar alerta** (*Add alert*).
2. Nombre (lápiz junto a "Nombre de alerta"; **sin espacios ni `%`**, p. ej. `cpu_mayor_80pct`).
   **Tipo de alerta: Programado** (*Scheduled*).
3. **Tipo de stream** y **Nombre del stream** (ver cada alerta).
4. En **Condiciones** cambia de **Constructor** a **SQL** y pega la consulta.
5. **Verificar cada** (*Frequency*): 1 minuto.
6. **Agregación de alertas**: *Alerta simple*. **Alerta de número de eventos → Crítico si `>=` `1`**.
7. **Configuración**: **Período** 5 minutos (ventana analizada), **Silenciar notificación para** 10–15 minutos.
8. **Destino**: ninguno, o `webhook-demo` si lo creaste. Activa *Notificar al recuperarse* si quieres el aviso de resolución.
9. Revisa la **Vista previa** a la derecha → **Guardar**.

### Alerta 1 — Tasa de errores HTTP > 5 %

- Stream: **logs / `default`** · Periodo: **5 min** · Frecuencia: **1 min** · Condición: **≥ 1** fila

```sql
SELECT COUNT(*) AS total_peticiones,
       SUM(CASE WHEN statuscode >= 500 THEN 1 ELSE 0 END) AS errores_5xx,
       ROUND(100.0 * SUM(CASE WHEN statuscode >= 500 THEN 1 ELSE 0 END) / COUNT(*), 2) AS tasa_error_pct
FROM "default"
WHERE statuscode IS NOT NULL
HAVING COUNT(*) >= 20
   AND 100.0 * SUM(CASE WHEN statuscode >= 500 THEN 1 ELSE 0 END) / COUNT(*) > 5
```

- Cuenta como error los **5xx** (fallos del servidor). Los 4xx (login incorrecto, 404) son errores
  del cliente y en esta app son normales; si aun así quieres incluirlos, cambia `>= 500` por `>= 400`
  en las dos expresiones.
- `COUNT(*) >= 20` evita falsas alarmas con poco tráfico (1 error de 2 peticiones = 50 %).

**Cómo probarla** (deja la app **sin base de datos ~3 minutos**: hazlo solo para la captura):

```bash
cd /home/ubuntu/evaluacion-de-pruebas
docker compose stop db                      # /api/health pasa a responder 503
for i in $(seq 1 60); do curl -s -o /dev/null localhost:8080/api/health; sleep 1; done
# en 1–2 minutos: Historial de alertas → errores_5xx_mayor_5pct = firing. Después:
docker compose start db
curl -s localhost:8080/api/health           # vuelve a "status":"ok"
```

En el dashboard **Aplicación** suben *Tasa de error 5xx* y *Peticiones por statusCode* (503).

### Alerta 2 — CPU del servidor > 80 %

- Stream: **metrics / `system_cpu_utilization`** · Periodo: **5 min** · Frecuencia: **1 min** · Condición: **≥ 1** fila

```sql
SELECT host_name, ROUND(100 * (1 - AVG(value)), 2) AS cpu_pct
FROM "system_cpu_utilization"
WHERE state = 'idle'
GROUP BY host_name
HAVING 100 * (1 - AVG(value)) > 80
```

**Cómo probarla** (satura las 2 vCPU durante 6 minutos con prioridad baja: la app sigue respondiendo):

```bash
docker run --rm alpine sh -c 'for i in 1 2; do nice -n 19 timeout 360 sh -c "while :; do :; done" & done; wait'
```

Probado: CPU al 100 % desde el 1.er minuto, `firing` a los ~5 minutos y `/api/health` respondiendo
en < 0,05 s todo el tiempo. En el dashboard **Servidor - EC2** se ve el pico en *CPU usada (%)*.
Consume créditos de CPU de la t3.small: no lo repitas muchas veces seguidas.

### Alerta 3 (extra) — RAM del servidor > 90 %

- Stream: **metrics / `system_memory_utilization`** · Periodo 5 min · Frecuencia 1 min · ≥ 1

```sql
SELECT host_name, ROUND(100 * AVG(value), 2) AS ram_pct
FROM "system_memory_utilization"
WHERE state = 'used'
GROUP BY host_name
HAVING 100 * AVG(value) > 90
```

**Cómo probarla:** no se recomienda en la EC2: llenar la RAM de 2 GB puede hacer que el kernel mate
contenedores (OOM). Para la captura basta mostrar la alerta en estado `normal` y su consulta.

### Alerta 4 (extra) — Pipeline con pruebas fallidas

- Stream: **logs / `cicd_pipeline`** · Periodo 10 min · Frecuencia 5 min · ≥ 1

```sql
SELECT branch, commit_short, actor, run_url, e2e_tests, backend_tests, frontend_tests
FROM "cicd_pipeline"
WHERE type = 'test' AND result = 'failure'
```

**Cómo probarla:** es el escenario A de [DEMO.md](DEMO.md) (commit con error). Cuando `notify-tests`
envía el resultado `failure`, en la siguiente evaluación (≤ 5 min) la alerta pasa a `firing`.

> Las consultas de las alertas están también en `observability/dashboards/alerts.js` y se validan
> con `npm run dashboards:validate`.

---

## 5. Consultas útiles en la pantalla de Logs

**Logs** → stream `cicd_pipeline` → modo SQL:

```sql
-- Historial del pipeline
SELECT timestamp, type, result, commit_short, commit_message, actor, run_url
FROM "cicd_pipeline" ORDER BY _timestamp DESC

-- ¿Qué commit está desplegado ahora?
SELECT commit, commit_message, timestamp FROM "cicd_pipeline"
WHERE type = 'deploy' AND result = 'success' ORDER BY _timestamp DESC LIMIT 1
```

Stream `default` (logs de la API):

```sql
-- Peticiones lentas (> 200 ms)
SELECT _timestamp, method, path, statuscode, durationms, trace_id
FROM "default" WHERE durationms > 200 ORDER BY durationms DESC
```

Con el `trace_id` de un log puedes abrir **Trazas** (*Traces*) y ver la traza completa de esa
petición (spans de Express y de cada consulta a PostgreSQL).
