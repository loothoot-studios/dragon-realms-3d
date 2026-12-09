---
trigger: always_on
description: Sin dependencias externas, rutas siempre relativas, assets procedurales.
---

# 02 — Dependencias y rutas

1. **Rutas relativas siempre**: `./js/...`, `../core/...`. Prohibidas rutas que empiecen por `/` o por `http(s)://`.
2. **Sin CDN ni recursos remotos**: ni scripts, ni fuentes web, ni texturas, ni audio externos.
3. **Three.js local**: única librería permitida, en `js/vendor/three.module.min.js` (r160+). Se carga así en `index.html`:
   ```html
   <script type="importmap">{ "imports": { "three": "./js/vendor/three.module.min.js" } }</script>
   ```
   Addons de Three.js solo si se copian a `js/vendor/` y se aprueban por `arquitecto`.
4. **Assets 100 % procedurales**: geometría por código, texturas con `CanvasTexture`, audio con WebAudio (osciladores/ruido). Sin binarios (`.glb`, `.png`, `.mp3`) salvo iconos SVG inline.
5. **Fuentes**: pila de sistema (`system-ui, sans-serif`) o fuente monoespaciada del sistema.
6. **Sin build step**: el repo tal cual debe funcionar servido estáticamente (`python3 -m http.server`, GitHub Pages).
7. Herramientas de desarrollo (si las hubiera) no pueden ser requeridas para ejecutar el juego.
