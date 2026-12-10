# Midnight Districts

Juego 3D de carreras urbanas nocturnas en mundo abierto para navegador (PC y móvil), construido con HTML, CSS, JavaScript vanilla (ES Modules) y Three.js local sin frameworks ni paso de compilación.

---

## Ejecución local

Al usar ES Modules e `importmap`, el juego debe servirse desde un servidor estático (no abrir directamente como archivo local):

```bash
python3 -m http.server 8080
```

Luego abre en tu navegador:

- **Juego normal**: `localhost:8080/`
- **Modo depuración (expone métricas y `window.__GAME_DEBUG__`)**: `localhost:8080/?debug=1`
- **Forzar perfil de calidad**: `localhost:8080/?quality=MOBILE` (`MOBILE_LOW`, `MOBILE`, `PC`)
- **Forzar controles táctiles**: `localhost:8080/?touch=1` (`1` activa, `0` oculta)
- **Suite de tests**: `localhost:8080/tests/index.html`

---

## Controles

| Acción | Teclado | Gamepad | Táctil |
|---|---|---|---|
| Acelerar | `W` / `Flecha arriba` | Gatillo derecho (`RT`) | Pedal `ACEL` |
| Frenar / Reversa | `S` / `Flecha abajo` | Gatillo izquierdo (`LT`) | Pedal `FRENO` |
| Girar | `A` / `D` o `Flecha izq.` / `der.` | Stick izquierdo / D-Pad | Botones `◀` / `▶` |
| Freno de mano (Derrape) | `Espacio` | Botón `A` | Botón `DRIFT` |
| Nitro | `Shift` / `N` | Botón `X` | Botón `NITRO` |
| Iniciar evento / Interactuar (Baliza) | `E` / `Enter` | Botón `Y` | Botón contextual `COMPETIR` |
| Subir marcha (Drag / Manual) | `Q` / `.` / `]` | `RB` | Botón `MARCHA +` |
| Bajar marcha (Drag / Manual) | `Z` / `,` / `[` | `LB` | Botón `MARCHA -` |
| Silenciar / Activar audio | `U` | — | Botón altavoz (HUD / Pausa) |
| Pausa / Menú | `Esc` / `P` | `Start` | Botón pausa (HUD) |
| Mapa *(Hito 4)* | `M` | `Back` / `Select` | — |
| Overlay de rendimiento | `F3` | — | — |

---

## Arquitectura

La base técnica sigue una arquitectura modular por dominios aislados:

- `js/core/`: bucle fijo a 60 Hz (`engine.js`), bus de eventos sin allocations (`eventBus.js`, `events.js`), configuración congelada (`config.js`), entrada unificada (`input.js`), máquina de estados (`gameState.js`), monitor de rendimiento adaptativo (`perfMonitor.js`), PRNG determinista (`rng.js`) y object pool (`pool.js`).
- `js/vendor/`: copia local de Three.js `r160.1` (`three.module.min.js`).
- `js/world/` y `js/traffic/`: ciudad nocturna por chunks deterministas, red de carreteras, balizas luminosas y arcos de checkpoint 3D, colisiones 2D, distritos y tráfico.
- `js/vehicle/` y `js/camera/`: física arcade (caja automática/manual, launch y nitro), fábrica de vehículos con colisión coche-coche, modelo procedural, sintetizador Web Audio API (`carAudio.js`) y cámara de persecución.
- `js/race/`, `js/ai/` y `js/progression/`: catálogo de carreras, balizas, gestor de eventos (Circuito, Sprint, Drift, Drag), checkpoints, rivales IA sobre las calles del distrito, economía (`$`) y reputación (`REP`).
- `js/ui/`, `css/` y `tests/`: interfaz neón responsiva (sin `backdrop-filter`/`blur`), HUD con tacómetro/economía/reputación, minimapa GPS en `<canvas>`, UI de carrera/podio, menú de pausa/calidad, toasts, controles táctiles y tests automáticos.

Consulta la documentación detallada en:

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — diseño modular, ciclo de vida, paso fijo y presupuestos de rendimiento.
- [docs/CONTRACTS.md](docs/CONTRACTS.md) — firmas públicas, unidades SI, payload de eventos y contratos por hito.

---

## Hitos del proyecto

1. **Hito 1 — Base jugable (`Completado`)**: Distrito 1 en pista libre + 1 vehículo con física arcade + cámara de persecución + HUD básico y controles táctiles.
2. **Hito 2 — Carreras y progresión inicial (`Completado`)**:
   - **Balizas luminosas 3D** diferenciadas por disciplina (`Circuito` cian, `Sprint` ámbar, `Drift` magenta, `Drag` verde lima) y desbloqueables por reputación.
   - **4 modos de carrera jugables** (8 eventos en Distrito 1): **Circuito**, **Sprint**, **Drift** (racha, multiplicador hasta `x5` y penalización por choque) y **Drag** (salida por RPM en parrilla y cambio manual de marchas con barra de zona óptima), con arcos 3D y chevron direccional hacia el siguiente checkpoint.
   - **Rivales IA** autónomos en parrilla escalonada con seguimiento de calles, frenada en curva, evasión y colisión coche-coche.
   - **Audio 100 % procedural (Web Audio API)**: motor dinámico por RPM/carga con petardeo al cortar gas, turbo/nitro con válvula *blow-off*, derrape de neumáticos y efectos de colisión, cuenta atrás, checkpoint, cambio Drag y meta.
   - **Economía, reputación y UI**: saldo `$`, `REP` y niveles por podio, minimapa/radar GPS rotativo, marcadores en vivo, menú de pausa/calidad/controles y notificaciones *toast*.
3. **Hito 3 — Garaje y tuning (`Pendiente`)**: Piezas mecánicas y visuales, sistema de stats y guardado versionado en `localStorage`.
4. **Hito 4 — Mundo completo (`Pendiente`)**: Distritos 2 y 3 desbloqueables, barreras, tráfico ambiental y mapa completo.