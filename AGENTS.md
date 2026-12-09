---
description: Reglas raíz del proyecto "Midnight Districts" — juego 3D de carreras urbanas nocturnas en mundo abierto (HTML/CSS/JS vanilla + Three.js local).
---

# Midnight Districts — Reglas del proyecto

## Visión
Juego 3D de carreras urbanas en mundo abierto inspirado en NFS: Underground 2:
- Ciudad **nocturna** en pista libre (free roam), dividida en **distritos**.
- Carreras activables desde **balizas** en el mapa (Circuito, Sprint, Drift, Drag).
- Sistema de **dinero** y **reputación**.
- **Tuning** visual y mecánico en el garaje.
- Distritos que se **desbloquean** al progresar. Tráfico ambiental.

Idioma: UI del juego y documentación en **español**; identificadores de código en **inglés**.

## Stack obligatorio
- HTML + CSS + JavaScript vanilla con **ES Modules**. Sin frameworks, sin bundler, sin npm en runtime.
- **Three.js** copiado localmente en `js/vendor/three.module.min.js` (r160+), cargado con `importmap` relativo.
- Ejecución: servidor estático (`python3 -m http.server`) o GitHub Pages. Nunca rutas absolutas.

## Mapa de módulos y propiedad de archivos
Cada archivo tiene **un único dueño**. Solo el dueño lo edita (ver `.agents/rules/05-propiedad-archivos.md`).

| Agente | Archivos exclusivos |
|---|---|
| `arquitecto` | `index.html`, `js/main.js`, `js/core/*`, `js/vendor/*`, `docs/*`, `README.md` |
| `fisica-auto` | `js/vehicle/*`, `js/camera/*` |
| `mundo-mapa` | `js/world/*`, `js/traffic/*` |
| `carreras-progresion` | `js/race/*`, `js/ai/*`, `js/progression/*` |
| `ui-qa` | `css/*`, `js/ui/*`, `tests/*` |

Comunicación entre dominios: **solo** vía `EventBus` (`js/core/eventBus.js`, eventos en `js/core/events.js`) o las APIs públicas documentadas en `docs/CONTRACTS.md`. Nunca importar archivos internos de otro dominio.

## Hitos
| Hito | Alcance |
|---|---|
| 1 | Distrito 1 en pista libre + 1 auto con física arcade + cámara de persecución + HUD básico |
| 2 | Balizas, tipos de carrera, checkpoints, rivales IA, dinero/reputación, minimapa |
| 3 | Garaje, tuning visual/mecánico, guardado en localStorage versionado |
| 4 | Distritos 2 y 3 desbloqueables, barreras, tráfico, mapa completo |

Orden de trabajo por Hito:
1. `arquitecto` actualiza `docs/CONTRACTS.md` (eventos + APIs del Hito).
2. `fisica-auto`, `mundo-mapa`, `carreras-progresion` trabajan en paralelo en sus archivos.
3. `arquitecto` integra en `js/main.js`; `ui-qa` construye la UI.
4. `ui-qa` ejecuta tests + medición de rendimiento y emite informe.

## Definition of Done (cada tarea)
- Respeta todas las reglas en `.agents/rules/`.
- Sin errores ni warnings en consola.
- Tests del módulo en `tests/` en verde (`tests/index.html`).
- 60 FPS en PC y ≥ 55 FPS en emulación móvil (CPU ×4) en la escena del Hito.
- `docs/CONTRACTS.md` refleja cualquier API/evento nuevo.
- Auditoría limpia: sin `http(s)://` en código, sin `backdrop-filter`/`blur(` en CSS, sin rutas absolutas.
