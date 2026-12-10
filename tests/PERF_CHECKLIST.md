# Protocolo de Verificación de Rendimiento y Calidad — Midnight Districts

Checklist obligatorio para validar cada Hito en **PC** y **Móvil emulado** antes de darlo por cerrado.

---

## 1. Preparación del entorno

1. Servir el repositorio estáticamente desde la raíz (sin bundler ni paso de compilación):
   ```bash
   python3 -m http.server 8080
   ```
2. Ejecutar primero la suite automatizada en Node y en navegador:
   - Node CLI: `node tests/testRunner.js tests/physics.test.js tests/chunks.test.js tests/race.test.js tests/ai_audio.test.js`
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
  3. Comprobar que el objetivo táctil de cada control es **>= 44 px** (48 px en controles de conducción/acción) y respeta `safe-area-inset`.
- **Umbrales de aceptación Móvil**:
  - FPS medio: **>= 55 FPS** (objetivo 60 FPS).
  - 1 % low: **>= 45 FPS**.
  - `Draw calls`: **< 120** (`MOBILE`) / **< 100** (`MOBILE_LOW`).
  - `Triángulos`: **< 300 000** (`MOBILE`) / **< 200 000** (`MOBILE_LOW`).
  - Calidad adaptativa: si se fuerza carga pesada, `perfMonitor` degrada si FPS < 50 durante 3 s y recupera si > 58 durante 10 s.

---

## 4. Escenario y checklist de verificación — Hito 2

Validación de la capa de carreras, rivales IA, balizas, checkpoints, audio procedural, economía/reputación y minimapa GPS en **PC (`1280×720`)** y **Móvil (`844×390`, CPU ×4)**.

### 4.1 Presupuestos con rivales IA en carrera activa (`RACE`)
- [ ] **Límite de rivales por perfil**: máximo `4` rivales simultáneos en `PC` (`CONFIG.QUALITY_PROFILES.PC.maxRivals`) y `3` en `MOBILE` / `MOBILE_LOW`.
- [ ] **Presupuestos de render con parrilla completa**:
  - PC (`4` rivales + jugador): **60 FPS** medios, 1 % low **>= 50 FPS**, `drawCalls` **< 250**, `triangles` **< 800 000**.
  - Móvil (`3` rivales + jugador, CPU ×4): **>= 55 FPS** medios, 1 % low **>= 45 FPS**, `drawCalls` **< 120** (`< 100` en `MOBILE_LOW`), `triangles` **< 300 000** (`< 200 000` en `MOBILE_LOW`).
- [ ] **Materiales y luces de rivales (`carModel.js`)**: los coches rivales (`isPlayer === false`) usan `MeshLambertMaterial` + `MeshBasicMaterial`, **0 `PointLight`** adicionales y sin `castShadow` (`<= 3 000` triángulos y `<= 4` materiales por coche); `PointLight` activas totales en escena **<= 4** (PC) / **<= 2** (Móvil).
- [ ] **Física, IA y colisiones 0 allocations**: `rivalAI.js` pilota exclusivamente vía `car.setInput(...)` con evasión/recuperación y `carFactory.js` resuelve colisiones 2D coche-coche sin realocar en `update(dt)`.

### 4.2 Balizas luminosas en pista libre (`beaconMarkers.js` con `InstancedMesh`)
- [ ] **Instanciación compartida**: anillos exteriores, coronas internas y haces verticales usan **3 `InstancedMesh`** compartidos (**3 draw calls máx.** para todas las balizas visibles, hasta 24 instancias) y **0 `PointLight`**.
- [ ] **Código cromático y bloqueo**: colores neón acordes a `CONFIG.RACE.TYPES` (`#00f0ff` Circuito, `#ff8c00` Sprint, `#ff2bd6` Drift, `#39ff14` Drag); balizas bloqueadas por reputación (`locked: true`) muestran atenuación visual y aviso en la tarjeta sin permitir inicio.
- [ ] **Visibilidad por estado**: visibles en `FREE_ROAM`, ocultas automáticamente al entrar en `RACE` (`setBeaconMarkers([])`), y sin crecimiento en `renderer.info.memory` tras iniciar/abortar múltiples carreras.

### 4.3 Arcos de checkpoints (`checkpointGates.js`)
- [ ] **Jerarquía fija ligera**: máximo **4 draw calls** activos (portal activo, cartel de meta con textura ajedrezada procedural `128×32`, chevrón direccional animado hacia `nextIndex` y vista previa semitransparente del siguiente arco), **0 `PointLight`** y 0 allocations en `update`/`render`.
- [ ] **Transición y limpieza**: al cruzar cada checkpoint se actualiza `activeIndex`/`nextIndex` en `world.setCheckpointState(...)`; al finalizar o abandonar la carrera (`abortRace()`), `clearCheckpoints()` oculta de inmediato todos los arcos y restaura balizas en `FREE_ROAM`.

### 4.4 Audio procedural WebAudio sin archivos (`carAudio.js`)
- [ ] **Cero archivos de audio y cero URLs**: toda la síntesis (motor multicapa `sawtooth` + `triangle` + sub `sine` + petardeo al cortar gas, turbo/nitro + *blow-off*, derrape con ruido blanco filtrado en buffer en memoria, y SFX de colisión/cuenta atrás/checkpoint/cambio Drag/meta) se genera en runtime mediante Web Audio API.
- [ ] **Desbloqueo perezoso y tolerancia headless**: el `AudioContext` se crea/reanuda solo tras el primer gesto del usuario (`pointerdown`/`keydown`/`touchstart`) sin warnings de autoplay ni excepciones en Node (`isUnlocked() === false`).
- [ ] **Control de silencio sincronizado**: el botón de audio del HUD, la tecla `U` y el menú de pausa (`AUDIO_MUTE_SET` / `AUDIO_STATE_CHANGED`) mantienen sincronizado el estado silenciado en caliente.

### 4.5 Minimapa GPS `<canvas>` (<= 15 Hz) y UI del Hito 2
- [ ] **Tasa de refresco y cero allocations (`minimap.js`)**: el redibujo 2D del minimapa está limitado a **<= 15 Hz** (`CONFIG.HUD.MIN_UPDATE_DT = 1/15`), reutiliza una caché plana `Float32Array` de segmentos viales (reconstruida solo en `CHUNK_LOADED`), acota el DPR a `<= 2` y no realiza allocations por tick en `drawRadar()`.
- [ ] **Contenido y visibilidad**: muestra calles cercanas rotadas con el `heading` del jugador, balizas por color de disciplina en `FREE_ROAM`, línea GPS al checkpoint activo + vista previa al siguiente + triángulos de rivales en `RACE`, y se oculta en `MENU`/`GARAGE`/`MAP`.
- [ ] **Modos de carrera y HUD (`raceUI.js`, `hud.js`, `menus.js`, `notifications.js`, `touchControls.js`)**:
  - Verificar inicio y podio en los 4 tipos: **Circuito** (vueltas), **Sprint** (punto a punto), **Drift** (combo/multiplicador/objetivo) y **Drag** (parrilla congelada con revoluciones libres en `3-2-1-¡YA!`, cambio manual con `Q`/`Z` o botones táctiles `SUBIR`/`BAJAR` >= 48 px y *boost*/corte por `overRev`).
  - Comprobar actualización del HUD (`$`, `REP`, nivel, velocidad, marcha, nitro) a **<= 15 Hz** escribiendo en DOM solo cuando el valor cambia (`textContent`), toasts sin solapamientos y menú de pausa (`Esc`/`P`) con *Reanudar*, *Reiniciar*, *Abandonar*, selector de calidad y silencio.
  - Verificar en `renderer.info.memory` tras 3 carreras seguidas (incluyendo un `Reiniciar` y un `Abandonar`) que las geometrías/texturas vuelven a los valores base sin fugas de memoria.

---

## 5. Auditoría estática de reglas (`grep`)

Ejecutar desde la raíz del repositorio y comprobar **0 coincidencias**:

```bash
# 1. Cero URLs externas (excluyendo js/vendor)
grep -rnE "https?[:]//" index.html css js/core js/vehicle js/camera js/world js/race js/ai js/progression js/ui js/main.js tests

# 2. Cero propiedades CSS prohibidas (desenfocado / blend)
grep -rnE "backdrop[-]filter|blur[(]|mix[-]blend-mode" css js/ui tests

# 3. Cero rutas absolutas desde raíz
grep -rnE "(src|href)=[\"'][/]|from [\"'][/]" index.html css js tests --exclude-dir=vendor

# 4. Cero sombras con radio > 8 px
grep -rnE "(box-shadow|text-shadow):[^;]*[[:space:]](9|1[0-9]|[2-9][0-9])px" css tests

# 5. Cero imports cruzados ilegales desde ui hacia otros dominios
grep -rnE "from ['\"]\.\./(vehicle|camera|world|traffic|race|ai|progression)/" js/ui

# 6. Sintaxis válida ES Modules en todos los archivos JS
find js tests -name "*.js" -not -path "js/vendor/*" -exec node --check {} +
```

---

## 6. Registro de resultados por Hito

| Hito | Entorno | FPS medio | 1% low | Draw calls | Triángulos | Geom / Tex | Tests (`index.html`) | Auditoría `grep` | Estado |
|---|---|---|---|---|---|---|---|---|---|
| Hito 1 | PC (`1280×720`) | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | Pendiente |
| Hito 1 | Móvil (`844×390`, CPU ×4) | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | Pendiente |
| Hito 2 | PC (`1280×720`, 4 rivales) | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | 32/32 Node OK | 0 incumplimientos | Listo para QA navegador |
| Hito 2 | Móvil (`844×390`, CPU ×4, 3 rivales) | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | _pendiente_ | 32/32 Node OK | 0 incumplimientos | Listo para QA navegador |
