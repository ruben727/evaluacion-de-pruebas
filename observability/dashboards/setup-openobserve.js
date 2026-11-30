'use strict';

/**
 * Configura OpenObserve por API a partir de lo que hay en el repo:
 *   - importa los dashboards *.dashboard.json (si ya existe uno con el mismo título, lo omite;
 *     con --replace lo borra y lo vuelve a importar),
 *   - crea o actualiza las alertas programadas de alerts.js (sin destino: cada disparo queda en
 *     Alertas → Historial; si pasas ALERT_DESTINATION=<nombre> se les asigna ese destino).
 *
 *   OO_URL=http://localhost:5080 OO_USER=correo OO_PASSWORD=clave node observability/dashboards/setup-openobserve.js
 *
 * Es idempotente: se puede ejecutar varias veces.
 */
const fs = require('node:fs');
const path = require('node:path');
const { ALERTS } = require('./alerts');

const BASE = (process.env.OO_URL || 'http://localhost:5080').replace(/\/$/, '');
const ORG = process.env.OO_ORG || 'default';
const DESTINATION = process.env.ALERT_DESTINATION || '';
const REPLACE = process.argv.includes('--replace');
const AUTH = 'Basic ' + Buffer.from(`${process.env.OO_USER}:${process.env.OO_PASSWORD}`).toString('base64');

if (!process.env.OO_USER || !process.env.OO_PASSWORD) {
  console.error('Faltan OO_USER y OO_PASSWORD');
  process.exit(1);
}

async function api(method, url, body) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { authorization: AUTH, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status}: ${text.slice(0, 300)}`);
  return data;
}

async function importDashboards() {
  console.log('Dashboards');
  const existing = (await api('GET', `/api/${ORG}/dashboards`)).dashboards || [];
  const byTitle = new Map(existing.map((d) => [d.title ?? d.v8?.title, d.dashboard_id ?? d.v8?.dashboardId]));
  const files = fs.readdirSync(__dirname).filter((f) => f.endsWith('.dashboard.json')).sort();
  for (const file of files) {
    const dash = JSON.parse(fs.readFileSync(path.join(__dirname, file), 'utf8'));
    const id = byTitle.get(dash.title);
    if (id && !REPLACE) {
      console.log(`  ya existe  ${dash.title} (usa --replace para reimportarlo)`);
      continue;
    }
    if (id) await api('DELETE', `/api/${ORG}/dashboards/${id}`);
    await api('POST', `/api/${ORG}/dashboards`, dash);
    console.log(`  ${id ? 'reimportado' : 'importado '} ${dash.title} (${dash.tabs[0].panels.length} paneles)`);
  }
}

function alertBody(a) {
  return {
    name: a.alertName,
    stream_type: a.streamType,
    stream_name: a.stream,
    is_real_time: false,
    query_condition: {
      type: 'sql',
      sql: a.sql,
      conditions: null,
      promql: null,
      promql_condition: null,
      aggregation: null,
      vrl_function: null,
      search_event_type: null,
      multi_time_range: [],
    },
    // La consulta solo devuelve filas cuando se supera el umbral: se dispara con >= 1 fila
    trigger_condition: {
      period: a.periodMin,
      operator: '>=',
      threshold: 1,
      frequency: a.frequencyMin,
      cron: '',
      frequency_type: 'minutes',
      silence: a.silenceMin,
      timezone: 'UTC',
      tolerance_in_secs: null,
    },
    destinations: DESTINATION ? [DESTINATION] : [],
    context_attributes: {},
    row_template: '',
    description: `${a.name}: ${a.description || ''}`,
    enabled: true,
    tz_offset: 0,
  };
}

async function setupAlerts() {
  console.log('Alertas');
  const existing = (await api('GET', `/api/v2/${ORG}/alerts`)).list || [];
  const byName = new Map(existing.map((a) => [a.name, a.alert_id]));
  for (const a of ALERTS) {
    const id = byName.get(a.alertName);
    if (id) {
      await api('PUT', `/api/v2/${ORG}/alerts/${id}`, { ...alertBody(a), id });
      console.log(`  actualizada ${a.alertName}  (${a.name})`);
    } else {
      await api('POST', `/api/v2/${ORG}/alerts`, alertBody(a));
      console.log(`  creada      ${a.alertName}  (${a.name})`);
    }
  }
}

(async () => {
  await importDashboards();
  await setupAlerts();
})().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
