# Protocolo de Verificación de Rendimiento y Calidad — Midnight Districts

Checklist obligatorio para validar cada Hito en **PC** y **Móvil emulado** antes de darlo por cerrado.

---

## 1. Preparación del entorno

1. Servir el repositorio estáticamente desde la raíz (sin bundler ni paso de compilación):
   ```bash
   python3 -m http.server 8080
   ```
2. Ejecutar primero la suite automatizada en Node y en navegador:
   - Node CLI: `node tests/testRunner.js tests/physics.test.js tests/chunks.test.js`
   - Navegador: abrir `./tests/index.html` desde el servidor local (`localhost:8080/tests/index.html`) y verificar `window.__TEST_RESULTS__.failed === 0`.
3. Abrir el juego con overlay técnico activado:
   - PC: `localhost:8080/?debug=1&quality=PC`
   - Móvil emulado: `localhost:8080/?debug=1&quality=MOBILE&touch=1`

---

## 2. Escenario de medición en PC

- **Ventana**: `1280×720` o superior, perfil `PC` (`chunkRadius = 2`, cuadrícula 5×5).
- **Recorrido de prueba (60 s)**:
  1. Acelerar desde el punto de spawn en Distrito 1, recorrer al menos 3 intersecciones (600 m), realizar 2 derrapes con freno de mano (`Espacio`) y activar `Nitro` (`Shift`).
  2. Observar el panel técnico (`#debug-overlay`, tecla `F3`) y `window.__GAME_DEBUG__.perf.getMetrics()`.
- **Umbrales de aceptación PC**:
  - FPS medio: **60 FPS** (o tasa de refresco nativa sin caídas sostenidas < 58 FPS).
  - 1 % low: **>= 50 FPS**.
  - `renderer.info.render.calls` (`Draw calls`): **< 250**.
  - `renderer.info.render.triangles` (`Triángulos`): **< 800 000**.
  - `renderer.info.memory` (`Geometrías / Texturas`): estable al cruzar chunks (sin crecimiento continuo tras descargar chunks lejanos).
  - Cero errores o warnings en la consola de DevTools.

---

## 3. Escenario de medición en Móvil emulado

- **DevTools → Device Mode**:
  - Viewport: **844×390** (horizontal), `devicePixelRatio` = 2 o 3 (el motor limita a `1.5` en `MOBILE` y `1.0` en `MOBILE_LOW`).
  - Throttling de CPU: **CPU ×4** (4× slowdown).
  - Activar emulación táctil (`?touch=1` o botón de dispositivo móvil).
- **Recorrido de prueba (60 s)**:
  1. Conducir usando **exclusivamente** los botones multitáctiles (`◀`/`▶` + `ACEL` + `DRIFT` + `NITRO` simultáneos).
  2. Verificar que ningún botón queda bloqueado al deslizar o levantar varios dedos a la vez, y que el tacómetro no se solapa con los pedales.
  3. Comprobar que el objetivo táctil de cada control es **>= 48 px** y respeta `safe-area-inset`.
- **Umbrales de aceptación Móvil**:
  - FPS medio: **>= 55 FPS** (objetivo 60 FPS).
  - 1 % low: **>= 45 FPS**.
  - `Draw calls`: **< 120** (`MOBILE`) / **< 100** (`MOBILE_LOW`).
  - `Triángulos`: **< 300 000** (`MOBILE`) / **< 200 000** (`MOBILE_LOW`).
  - Calidad adaptativa: si se fuerza carga pesada, `perfMonitor` degrada si FPS < 50 durante 3 s y recupera si > 58 durante 10 s.

---

## 4. Auditoría estática de reglas (`grep`)

Ejecutar desde la raíz del repositorio y comprobar **0 coincidencias**:

```bash
# 1. Cero URLs externas (excluyendo comentarios de licencia en vendor)
grep -rnE "https?[:]//" index.html css js/core js/vehicle js/camera js/world js/ui tests

# 2. Cero propiedades CSS prohibidas (desenfocado / blend)
grep -rnE "backdrop[-]filter|blur[(]|mix[-]blend-mode" css js tests

# 3. Cero rutas absolutas desde raíz
grep -rnE "(src|href)=[\"'][/]|from [\"'][/]" index.html css js tests

# 4. Cero sombras con radio > 8 px
grep -rnE "(box-shadow|text-shadow):[^;]*[[:space:]](9|1[0-9]|[2-9][0-9])px" css tests

# 5. Sintaxis válida ES Modules en todos los archivos JS
find js tests -name "*.js" -not -path "js/vendor/*" -exec node --check {} +
```

---

## 5. Registro de resultados por Hito

| Hito | Entorno | FPS medio | 1% low | Draw calls | Triángulos | Geom / Tex | Tests (`index.html`) | Auditoría `grep` | Estado |
|---|---|---|---|---|---|---|---|---|---|
| Hito 1 | PC (`1280×720`) | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | Pendiente |
| Hito 1 | Móvil (`844×390`, CPU ×4) | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | Pendiente |
