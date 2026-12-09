---
trigger: always_on
description: Arquitectura 100% modular con ES Modules vanilla, comunicación por EventBus y contratos.
---

# 01 — Arquitectura modular

1. **Vanilla only**: HTML, CSS y JS (ES2020+) con `import`/`export`. Prohibidos frameworks, TypeScript, JSX, bundlers y transpiladores.
2. **Un archivo = una responsabilidad.** Máximo orientativo de ~400 líneas; si crece, dividir dentro del mismo dominio.
3. **Dominios aislados**: `core`, `vehicle`, `camera`, `world`, `traffic`, `race`, `ai`, `progression`, `ui`.
   - Un dominio puede importar de `js/core/*` y de `js/vendor/*`.
   - Un dominio **no** importa archivos internos de otro dominio. Usa:
     - eventos de `js/core/events.js` vía `js/core/eventBus.js`, o
     - la API pública del módulo de entrada documentada en `docs/CONTRACTS.md` (inyectada desde `js/main.js`).
4. **Composición en `js/main.js`**: es el único sitio que instancia y conecta sistemas (inyección de dependencias manual).
5. **Ciclo de vida uniforme** para todo sistema: `init(ctx)`, `update(dt)` (paso fijo), opcional `render(alpha)`, `dispose()`.
6. **Estado de juego** centralizado en `js/core/gameState.js` (FREE_ROAM, RACE, GARAGE, MENU, MAP). Los sistemas reaccionan a `STATE_CHANGED`.
7. **Datos separados de lógica**: catálogos (carreras, piezas, distritos) son objetos `export const` congelados (`Object.freeze`).
8. **Determinismo**: generación procedural con semilla (`js/core/` provee PRNG) para que cada chunk sea siempre igual.
9. **Sin globales**: nada en `window` salvo `window.__GAME_DEBUG__` cuando `?debug=1`.
10. Constantes de juego en `js/core/config.js`; nunca números mágicos duplicados entre dominios.
11. JSDoc breve en toda función exportada (parámetros, unidades: metros, segundos, m/s, radianes).
