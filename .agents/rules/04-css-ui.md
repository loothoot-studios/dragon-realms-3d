---
trigger: always_on
description: Reglas de CSS y UI ligera — sin backdrop-filter ni blur, táctil primero.
---

# 04 — CSS y UI

1. **Prohibido**: `backdrop-filter`, `filter: blur()`, `filter` animado, `box-shadow`/`text-shadow` con radio > 8 px o animados, `mix-blend-mode` sobre el canvas.
2. **Animar solo `transform` y `opacity`.** Nada de animar `width`, `top`, `left`, `box-shadow`, colores de fondo grandes.
3. Paneles con **fondo `rgba` sólido** (p. ej. `rgba(8,10,20,0.85)`); estética neón con bordes de 1–2 px y gradientes estáticos.
4. **HUD**: actualización ≤ 15 Hz, y solo escribir en el DOM si el valor cambió (`textContent`, nunca `innerHTML` en caliente). Velocímetro/minimapa en `<canvas>` propio si requiere redibujo frecuente.
5. **Táctil primero**: objetivos ≥ 44 px, `touch-action: none` en controles, sin hover como única affordance. Soportar orientación horizontal y safe-areas (`env(safe-area-inset-*)`).
6. Unidades relativas (`rem`, `vmin`, `clamp()`); variables CSS en `css/base.css` (`--neon-1`, `--panel-bg`, ...).
7. Los menús ocultos usan `display:none` o `visibility:hidden` + `pointer-events:none` (no solo opacidad 0).
8. Accesibilidad básica: contraste suficiente, tamaño de texto escalable, botones `<button>` reales.
9. Todo el CSS vive en `css/*` (dueño: `ui-qa`). Sin estilos inline salvo `transform` dinámicos desde JS.
