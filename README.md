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
- **Suite de tests (al estar implementada por QA)**: `localhost:8080/tests/index.html`

---

## Controles

| Acción | Teclado | Gamepad | Táctil |
|---|---|---|---|
| Acelerar | `W` / `Flecha arriba` | Gatillo derecho (`RT`) | Pedal acelerar |
| Frenar / Reversa | `S` / `Flecha abajo` | Gatillo izquierdo (`LT`) | Pedal freno |
| Girar | `A` / `D` o `Flecha izq.` / `der.` | Stick izquierdo / D-Pad | Joystick / botones |
| Freno de mano (Derrape) | `Espacio` | Botón `A` | Botón freno de mano |
| Nitro | `Shift` / `N` | Botón `X` | Botón nitro |
| Interactuar (Baliza / Garaje) | `E` / `Enter` | Botón `Y` | Botón contextual |
| Pausa / Menú | `Esc` / `P` | `Start` | Botón pausa |
| Mapa | `M` | `Back` / `Select` | Botón mapa |
| Overlay de rendimiento | `F3` | — | — |

---

## Arquitectura

La base técnica sigue una arquitectura modular por dominios aislados:

- `js/core/`: bucle fijo a 60 Hz (`engine.js`), bus de eventos sin allocations (`eventBus.js`, `events.js`), configuración congelada (`config.js`), entrada unificada (`input.js`), máquina de estados (`gameState.js`), monitor de rendimiento adaptativo (`perfMonitor.js`), PRNG determinista (`rng.js`) y object pool (`pool.js`).
- `js/vendor/`: copia local de Three.js `r160.1` (`three.module.min.js`).
- `js/world/` y `js/traffic/`: ciudad nocturna por chunks deterministas, red de carreteras, colisiones 2D, distritos y tráfico.
- `js/vehicle/` y `js/camera/`: física arcade, modelo procedural, stats, audio del motor y cámara de persecución.
- `js/race/`, `js/ai/` y `js/progression/`: balizas, carreras, checkpoints, rivales IA, economía, reputación, tuning y guardado.
- `js/ui/`, `css/` y `tests/`: interfaz neón responsiva (sin `backdrop-filter`/`blur`), HUD, controles táctiles y tests automáticos.

Consulta la documentación detallada en:

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — diseño modular, ciclo de vida, paso fijo y presupuestos de rendimiento.
- [docs/CONTRACTS.md](docs/CONTRACTS.md) — firmas públicas, unidades SI, payload de eventos y contratos por hito.

---

## Hitos del proyecto

1. **Hito 1 — Base jugable**: Distrito 1 en pista libre + 1 vehículo con física arcade + cámara de persecución + HUD básico y controles táctiles.
2. **Hito 2 — Carreras y progresión inicial**: Balizas, Circuito/Sprint/Drift/Drag, checkpoints, rivales IA, dinero/reputación, minimapa y menús.
3. **Hito 3 — Garaje y tuning**: Piezas mecánicas y visuales, sistema de stats y guardado versionado en `localStorage`.
4. **Hito 4 — Mundo completo**: Distritos 2 y 3 desbloqueables, barreras, tráfico ambiental y mapa completo.