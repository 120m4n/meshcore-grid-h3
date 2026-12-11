# Integración: enviar reportes de calidad de señal desde un sistema externo

Guía para que un agente (o desarrollador) programe un cliente que envíe reportes
automáticamente al mapa MeshCore usando un **token de servicio** de larga duración.
Es autocontenida: no hace falta leer el código del proyecto.

## 1. Qué es y qué puede hacer

- Un token de servicio es una credencial **solo de envío**: permite únicamente
  `POST /api/v1/reports`. Cualquier otro endpoint responde `401` con ese token.
- **No caduca** (a diferencia del JWT de login, que dura 72 h). Solo deja de funcionar si un
  admin lo **revoca** (efecto inmediato).
- Cada token tiene su propio usuario «bot», así los reportes quedan atribuidos al sistema
  y un admin puede aprobarlos o rechazarlos por separado.
- Los reportes enviados quedan **`pending`**: no aparecen en el mapa hasta que un admin los
  apruebe en `/admin`. Que la API responda `201` significa «recibido», no «publicado».

## 2. Obtener el token (lo hace una persona, no el agente)

1. Un admin entra a `https://meshcore-bga.sidis-ingenieria.com/admin` → sección
   **Tokens de servicio** → escribe un nombre → **Crear token**.
2. El token (`mcs_…`) se muestra **una sola vez**. Se guarda en el sistema externo como
   variable de entorno, **nunca en el código ni en git**:
   ```
   MESHCORE_API_URL=https://meshcore-bga.sidis-ingenieria.com
   MESHCORE_TOKEN=mcs_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
   ```
3. Si se filtra o se pierde: revocarlo en la misma sección y crear otro.

El agente que programe el cliente **no debe pedir ni escribir el token en archivos**: lo lee
de `MESHCORE_TOKEN`.

## 3. Endpoint

```
POST {MESHCORE_API_URL}/api/v1/reports
Authorization: Bearer {MESHCORE_TOKEN}
Content-Type: application/json
```

Cuerpo (JSON):

| Campo | Tipo | Obligatorio | Notas |
|---|---|---|---|
| `lat` y `lon` | número | sí, o `plus_code` | grados decimales, punto como separador |
| `plus_code` | string | alternativa a lat/lon | Open Location Code completo |
| `signal_quality` | string | **sí** | exactamente uno de: `sin_cobertura`, `debil`, `buena`, `excelente` |
| `message` | string | no | máximo 120 caracteres |
| `reporter_display_name` | string | no | nombre visible para el moderador |

Ejemplo:
```bash
curl -sS -X POST "$MESHCORE_API_URL/api/v1/reports" \
  -H "Authorization: Bearer $MESHCORE_TOKEN" -H "Content-Type: application/json" \
  -d '{"lat":7.1254,"lon":-73.1198,"signal_quality":"buena","message":"auto: nodo X, SNR 8"}'
```
Respuesta `201`:
```json
{"id":"…","h3_index":"8866089b05fffff","status":"pending","message":"Reporte enviado, queda pendiente de revisión por un administrador."}
```
El servidor calcula la celda H3 (resolución 8, ~0,7 km²); no envíes `h3_index`.

## 4. Validación de coordenadas (crítico)

El servidor rechaza con `400` toda coordenada fuera de Colombia:
**lat entre -5 y 14, lon entre -82 y -66**, valores no finitos (NaN/Inf) y plus codes cuyo centro
cae fuera. El cliente debe validar **antes** de enviar y descartar (y registrar en su log) lo que no
pase. Un error real ya ocurrió: longitudes como `732842049.0` (se perdió el punto decimal) que
terminaron en el océano. Envía siempre números JSON (`-73.1198`), nunca cadenas formateadas, y
comprueba que lat esté en ~[1, 13] y lon en ~[-80, -66] para Colombia continental.

## 5. Mapear la calidad medida a `signal_quality`

El sistema externo debe traducir su métrica (RSSI/SNR, tasa de paquetes, saltos…) a una de las
cuatro etiquetas. Los umbrales **dependen de la radio y se calibran con datos reales**; punto de partida
orientativo con SNR de LoRa (documenta y deja configurables los umbrales):

| signal_quality | Criterio orientativo |
|---|---|
| `sin_cobertura` | no hay respuesta/enlace en esa posición |
| `debil` | enlace inestable, SNR bajo (≈ < 0 dB) o muchas pérdidas |
| `buena` | enlace estable (SNR ≈ 0 a 7 dB) |
| `excelente` | enlace fuerte y estable (SNR ≈ > 7 dB) |

Pon el valor crudo en `message` (p. ej. `auto: SNR 8.5, RSSI -92`) para que el moderador pueda juzgar.

## 6. Límites y cómo respetarlos

- **Rate limit por IP de origen**: balde de 60 envíos de ráfaga que se rellena a ~300 por hora
  (1 cada 12 s). Al excederlo: `429` con `{"error": "demasiadas solicitudes…"}` (sin cabecera `Retry-After`).
- Cada envío crea un reporte nuevo: **no hay deduplicación en el servidor**. Cada reporte lo revisa
  un humano, así que el cliente debe reducir ruido:
  - **Agrupar por celda H3 (res. 8)** (o por ~500 m) y enviar **un reporte por celda por ventana**
    (p. ej. cada 6–24 h, o solo si la calidad cambió de etiqueta), usando el peor/mediana/mejor
    valor según lo que quieras mostrar.
  - No enviar la misma posición repetida en un bucle.
- Si necesitas más volumen sostenido, pídele al admin subir `GENERAL_RATE_LIMIT_PER_HOUR` y
  `GENERAL_RATE_LIMIT_BURST` en el entorno de producción del servidor.

## 7. Errores y reintentos

| Código | Significado | Qué hacer |
|---|---|---|
| 201 | recibido, pendiente de moderación | — |
| 400 | cuerpo inválido, `signal_quality` inválida o coordenadas fuera de Colombia (el mensaje dice por qué) | **no reintentar**; registrar y descartar el dato |
| 401 | token ausente, inventado o **revocado** | **no reintentar**; detener el envío y avisar a una persona |
| 429 | rate limit | reintentar con espera ≥ 15 s y retroceso exponencial; encolar |
| 5xx / sin red / timeout | fallo temporal | reintentar con retroceso exponencial (p. ej. 3, 6, 12… hasta 5 min), máx. ~6 intentos; luego conservar en cola local |

Importante: un reintento tras un timeout puede duplicar el reporte (no hay idempotencia). Está bien
si el dato es el mismo; no reenvíes en bucle rápido.

## 8. Ejemplo mínimo en Python (solo librería estándar)

```python
import json, os, time, urllib.error, urllib.request

API = os.environ["MESHCORE_API_URL"].rstrip("/")
TOKEN = os.environ["MESHCORE_TOKEN"]          # nunca en el código
QUALITY = {"sin_cobertura", "debil", "buena", "excelente"}

def en_colombia(lat, lon):
    return -5 <= lat <= 14 and -82 <= lon <= -66

def enviar(lat: float, lon: float, calidad: str, mensaje: str = "") -> str:
    """Devuelve el id del reporte. Lanza ValueError si el dato es inválido (no reintentar)."""
    if calidad not in QUALITY or not en_colombia(lat, lon):
        raise ValueError(f"dato inválido: {lat},{lon},{calidad}")
    body = json.dumps({"lat": lat, "lon": lon, "signal_quality": calidad,
                       "message": mensaje[:120]}).encode()
    espera = 3
    for _ in range(6):
        req = urllib.request.Request(f"{API}/api/v1/reports", data=body, method="POST", headers={
            "Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return json.load(r)["id"]
        except urllib.error.HTTPError as e:
            if e.code == 401:
                raise SystemExit("Token revocado o inválido: detener y avisar a un admin")
            if e.code == 400:
                raise ValueError(e.read().decode())
            # 429 y 5xx: reintentar
        except urllib.error.URLError:
            pass
        time.sleep(espera)
        espera = min(espera * 2, 300)
    raise RuntimeError("sin éxito tras reintentos; conservar en cola")
```
(Con 429, empieza la espera en ≥ 15 s.)

## 9. Checklist de aceptación para el agente que implemente el cliente

- [ ] Lee `MESHCORE_API_URL` y `MESHCORE_TOKEN` del entorno; no hay secretos en código, logs ni git.
- [ ] Valida lat/lon (Colombia) y `signal_quality` antes de enviar; lo inválido se descarta con log.
- [ ] Agrupa/deduplica por celda H3 y ventana de tiempo; respeta ~5 envíos/min como máximo sostenido.
- [ ] Maneja 400 (descartar), 401 (parar y avisar), 429/5xx/red (reintento exponencial con cola).
- [ ] Probado primero con **un** reporte real y verificado en `/admin` (queda pendiente).
- [ ] Los umbrales señal → calidad son configurables y están documentados.
