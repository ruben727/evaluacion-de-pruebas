#!/usr/bin/env bash
# Genera tráfico realista contra la app para que los dashboards de OpenObserve tengan datos:
# logins correctos e incorrectos, CRUD completo de usuarios, 401, 404 y errores de validación.
#
#   bash scripts/generate-traffic.sh                 # 30 vueltas contra http://localhost:8080
#   ROUNDS=100 BASE_URL=http://3.145.142.235:8080 bash scripts/generate-traffic.sh
#
# Usa un usuario temporal "trafico-<fecha>@example.com". Todos los usuarios que crea
# (también ese) se borran al terminar, así que no deja basura en la base de datos.
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:8080}"
ROUNDS="${ROUNDS:-30}"
SLEEP="${SLEEP:-0.3}"
TS="$(date +%s)"
EMAIL="trafico-${TS}@example.com"
PASS="Trafico#${TS}"

command -v jq >/dev/null || { echo "Falta jq (sudo apt-get install -y jq)" >&2; exit 1; }

declare -A COUNT=()
RESP=""
# call METHOD PATH [BODY] [TOKEN]: deja el cuerpo de la respuesta en $RESP y cuenta el código HTTP.
# (No se usa $(call ...) porque en un subshell se perderían los contadores.)
call() {
  local method="$1" path="$2" body="${3:-}" token="${4:-}" out code
  local args=(-s -X "$method" -H 'Content-Type: application/json' -w $'\n%{http_code}')
  [[ -n "$body" ]] && args+=(-d "$body")
  [[ -n "$token" ]] && args+=(-H "Authorization: Bearer $token")
  out="$(curl "${args[@]}" "$BASE_URL$path" || printf '\n000')"
  code="${out##*$'\n'}"
  RESP="${out%$'\n'*}"
  COUNT[$code]=$(( ${COUNT[$code]:-0} + 1 ))
}

echo ">> Tráfico contra $BASE_URL ($ROUNDS vueltas)"
call POST /api/auth/register "{\"name\":\"Trafico\",\"email\":\"$EMAIL\",\"password\":\"$PASS\"}"
call POST /api/auth/login "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}"
TOKEN="$(jq -r '.token // empty' <<<"$RESP")"
[[ -n "$TOKEN" ]] || { echo "No se pudo iniciar sesión con el usuario de tráfico" >&2; exit 1; }
call GET /api/auth/me "" "$TOKEN"
MY_ID="$(jq -r '.user.id' <<<"$RESP")"

for i in $(seq 1 "$ROUNDS"); do
  # Logins: 2 correctos, 1 con contraseña incorrecta y 1 con un usuario inexistente
  call POST /api/auth/login "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}"
  call POST /api/auth/login "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}"
  call POST /api/auth/login "{\"email\":\"$EMAIL\",\"password\":\"incorrecta\"}"
  call POST /api/auth/login "{\"email\":\"nadie-$i@example.com\",\"password\":\"x\"}"
  # Lecturas
  call GET /api/health
  call GET /api/users "" "$TOKEN"
  call GET /api/users                                    # 401: sin token
  # CRUD completo
  call POST /api/users "{\"name\":\"Temporal $i\",\"email\":\"trafico-${TS}-$i@example.com\",\"password\":\"Temporal#$i\"}" "$TOKEN"
  id="$(jq -r '.user.id // empty' <<<"$RESP")"
  if [[ -n "$id" ]]; then
    call GET "/api/users/$id" "" "$TOKEN"
    call PUT "/api/users/$id" "{\"name\":\"Temporal $i editado\"}" "$TOKEN"
    call DELETE "/api/users/$id" "" "$TOKEN"
  fi
  # Errores de cliente: 404 y validación (400)
  call GET /api/users/999999999 "" "$TOKEN"
  call POST /api/users '{"name":"","email":"no-es-correo","password":"1"}' "$TOKEN"
  if (( i % 10 == 0 )); then echo "   vuelta $i/$ROUNDS"; fi
  sleep "$SLEEP"
done

call DELETE "/api/users/$MY_ID" "" "$TOKEN"             # borra el usuario de tráfico

total=0; summary=""
for code in $(printf '%s\n' "${!COUNT[@]}" | sort); do
  summary+="$code=${COUNT[$code]} "; total=$(( total + COUNT[$code] ))
done
echo ">> $total peticiones: $summary"
