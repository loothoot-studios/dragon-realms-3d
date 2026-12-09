# Arquitectura Técnica — Midnight Districts

Documento rector de arquitectura para **Midnight Districts**, juego 3D de carreras urbanas nocturnas en mundo abierto inspirado en NFS: Underground 2.

---

## 1. Stack y restricciones técnicas

- **Lenguaje y plataforma**: HTML5 + CSS3 + JavaScript vanilla (ES2020+ con ES Modules nativos).
- **Cero build step**: sin bundlers, transpiladores, frameworks ni `npm` en runtime. El repositorio debe ejecutarse directamente servido con `python3 -m http.server` o desde un servidor estático.
- **Motor 3D**: Three.js `r160.1` copiado localmente en `js/vendor/three.module.min.js` y resuelto mediante `importmap` relativo (`"./js/vendor/three.module.min.js"`).
- **Rutas y recursos**: 100 % rutas relativas (`./...`, `../...`). Cero rutas absolutas desde raíz, cero CDN y cero peticiones externas.
- **Assets procedurales**: geometrías generadas por código, texturas con `CanvasTexture` y sonido con WebAudio.
- **Idioma**: interfaz y documentación en **español**; identificadores de código y JSDoc en **inglés** con unidades SI (`m`, `s`, `m/s`, `rad`).

---

## 2. Arquitectura modular y aislamiento de dominios

El código se organiza en 9 dominios estrictamente aislados bajo `js/`:

| Dominio | Carpeta | Responsabilidad principal |
|---|---|---|
| `core` | `js/core/` | Engine, loop fijo 60 Hz, EventBus, Input, RNG, Pool, GameState, PerfMonitor, Config |
| `vehicle` | `js/vehicle/` | Física arcade, controlador del jugador, modelo procedural, stats, fábrica y audio |
| `camera` | `js/camera/` | Cámara de persecución con FOV dinámico, shake y evasión de edificios |
| `world` | `js/world/` | Chunks procedurales, red vial, distritos, iluminación nocturna, colisión 2D y barreras |
| `traffic` | `js/traffic/` | Vehículos de tráfico ambiental con pooling por carriles (Hito 4) |
| `race` | `js/race/` | Balizas, gestor de carreras, tipos (Circuito/Sprint/Drift/Drag), checkpoints y catálogo |
| `ai` | `js/ai/` | Rivales IA sobre racing line usando la API pública de vehículo |
| `progression` | `js/progression/` | Economía, reputación, catálogo de piezas, tuning, guardado local y desbloqueos |
| `ui` | `js/ui/` + `css/` | HUD, controles táctiles, minimapa, menús, garaje, mapa, toasts y suite QA |

### Reglas de dependencia

1. Todo dominio puede importar de `'three'` y de `js/core/*`.
2. **Ningún dominio puede importar archivos internos de otro dominio.**
3. La comunicación entre dominios ocurre exclusivamente mediante:
   - Eventos tipados de `js/core/events.js` sobre `ctx.bus`, o
   - Las APIs públicas documentadas en `docs/CONTRACTS.md`, obtenidas vía `ctx.getSystem(nombre)` o inyectadas desde `js/main.js`.
4. `js/main.js` es el **único punto de composición** que instancia y registra todos los sistemas en el orden correcto.

---

## 3. Ciclo de vida uniforme y bucle de paso fijo (60 Hz)

Todo sistema registrado en `engine.registerSystem(name, system)` implementa el contrato uniforme:

```text
init(ctx)       -> Se ejecuta 1 vez al arrancar; reserva memoria/pools y suscribe eventos.
update(dt)      -> Se ejecuta a paso fijo exacto (dt = 1/60 s). Cero allocations.
render(alpha)   -> Se ejecuta 1 vez por frame de pantalla; interpola prev -> curr con alpha ∈ [0, 1).
dispose()       -> Libera geometrías, materiales, texturas y listeners en orden inverso.
```

### Flujo de un frame en `js/core/engine.js`

```text
requestAnimationFrame(tick)
  ├── rawDt = (now - lastTime) * 0.001
  ├── frameDt = clamp(rawDt, 0, 0.25)
  ├── accumulator += frameDt
  ├── while (accumulator >= 1/60 && substeps < 5):
  │     ├── input.update()
  │     ├── for cada sistema: system.update(1/60)
  │     └── accumulator -= 1/60
  ├── alpha = accumulator / (1/60)
  ├── for cada sistema: system.render(alpha)
  ├── renderer.render(scene, camera)
  └── perf.update(rawDt, renderer)
```

---

## 4. Máquina de estados y flujo de datos

Centralizada en `js/core/gameState.js`:

- `FREE_ROAM`: conducción libre en ciudad abierta, detección de balizas y acceso a mapa/garaje/pausa.
- `RACE`: cuenta atrás, carrera activa, checkpoints, posiciones, rivales IA y resultados.
- `GARAGE`: vista previa del vehículo, compra y equipamiento de piezas mecánicas/visuales (Hito 3).
- `MENU`: menú principal, pausa y ajustes de calidad/controles.
- `MAP`: mapa completo de distritos y balizas (Hito 4).

Las transiciones pasan por `state.setState(nextState, meta)`, que emite `EVENTS.STATE_CHANGED`. Los sistemas reaccionan a este evento sin acoplarse entre sí.

---

## 5. Sistema de coordenadas y unidades SI

- **Ejes Three.js (mano derecha)**: `+X` Este, `+Y` Arriba (superficie asfáltica en `y = 0`), `+Z` Sur, `-Z` Norte.
- **Unidades**: distancias en metros (`m`), tiempo en segundos (`s`), velocidades en `m/s` (la UI convierte `km/h = m/s * 3.6`), ángulos en radianes (`rad`).
- **Orientación (`heading`)**: rotación en torno a `+Y` coincidente con `Object3D.rotation.y = heading`.
  - Con `heading = 0`, el vehículo apunta hacia `-Z` (`forward = (0, 0, -1)`, `right = (+1, 0, 0)`).
  - Fórmula general: `forward = (-sin(heading), 0, -cos(heading))`, `right = (cos(heading), 0, -sin(heading))`.
  - Convención de dirección (`steer`): `-1` izquierda (incrementa `heading`), `+1` derecha (decrementa `heading`).

---

## 6. Presupuestos de rendimiento y calidad adaptativa

### Presupuestos globales (`CONFIG.BUDGETS`)

| Métrica | `MOBILE_LOW` | `MOBILE` | `PC` |
|---|---|---|---|
| Draw calls máximos | < 100 | < 120 | < 250 |
| Triángulos máximos | < 200 000 | < 300 000 | < 800 000 |
| Radio de chunks (`CHUNK_SIZE = 200 m`) | 1 (3×3) | 1 (3×3) | 2 (5×5) |
| `pixelRatio` máximo | 1.0 | 1.5 | 2.0 |
| Sombras en tiempo real | off | off | 1 direccional (≤ 1024) |
| Luces puntuales/spot activas | ≤ 2 | ≤ 2 | ≤ 4 |
| Coches tráfico máximo | 10 | 16 | 30 |

### Estrategia técnica de rendimiento

- **Cero allocations por frame**: buffers preasignados (`Float32Array`, pools vía `pool.js`, objetos de estado reutilizables, bucles `for` clásicos).
- **Chunks por presupuesto**: cada chunk de 200 m × 200 m usa geometría estática fusionada + props con `InstancedMesh` (≤ 8 draw calls, ≤ 25 000 triángulos por chunk) y su construcción se reparte en frames (≤ 4 ms/frame).
- **Iluminación nocturna barata**: ventanas, farolas y neones usan materiales emisivos y `CanvasTexture` reutilizadas (≤ 512 px en móvil), con `FogExp2` para ocultar el borde de carga.
- **Colisiones 2D**: rejilla espacial (`collisionGrid.js`) sin raycast contra mallas de ciudad.
- **Calidad adaptativa (`perfMonitor.js`)**: degrada un nivel tras 3 s continuos por debajo de 50 FPS y sube un nivel tras 10 s continuos por encima de 58 FPS.
- **UI ligera**: sin `backdrop-filter` ni `blur()`, animaciones únicamente con `transform` y `opacity`, y refresco de HUD ≤ 15 Hz escribiendo en DOM solo si cambia el valor.

---

## 7. Propiedad de archivos y plan por Hitos

| Agente | Archivos exclusivos |
|---|---|
| `arquitecto` | `index.html`, `js/main.js`, `js/core/**`, `js/vendor/**`, `docs/**`, `README.md`, `AGENTS.md`, `.agents/**` |
| `fisica-auto` | `js/vehicle/**`, `js/camera/**` |
| `mundo-mapa` | `js/world/**`, `js/traffic/**` |
| `carreras-progresion` | `js/race/**`, `js/ai/**`, `js/progression/**` |
| `ui-qa` | `css/**`, `js/ui/**`, `tests/**` |

### Hoja de ruta

1. **Hito 1**: Distrito 1 en pista libre + 1 coche con física arcade + cámara de persecución + HUD básico + controles táctiles + tests core/física/chunks.
2. **Hito 2**: Balizas, tipos de carrera (Circuito, Sprint, Drift, Drag), checkpoints, rivales IA, dinero/reputación, minimapa, menús y audio del motor.
3. **Hito 3**: Garaje, tuning visual/mecánico, catálogo de piezas y guardado versionado en `localStorage`.
4. **Hito 4**: Distritos 2 y 3 desbloqueables, barreras de acceso, tráfico ambiental y mapa completo.
