# Contratos entre Dominios — Midnight Districts

Este documento define las **únicas** interfaces públicas y eventos permitidos entre dominios.
Todo cambio de firma, unidad o payload debe actualizarse aquí antes de implementarse.

**Unidades SI obligatorias**:
- Longitud / posición: metros (`m`)
- Tiempo: segundos (`s`) salvo timestamps/duraciones marcados explícitamente en `ms`
- Velocidad lineal: metros por segundo (`m/s`) (`km/h = m/s * 3.6` solo para mostrar en UI)
- Ángulos / dirección: radianes (`rad`)
- Velocidad angular: `rad/s`

**Convención espacial (Three.js mano derecha)**:
- `+X`: Este, `+Y`: Arriba (`y = 0` es el plano de la calzada), `+Z`: Sur, `-Z`: Norte.
- `heading` (`rad`) coincide con `Object3D.rotation.y = heading`:
  - `heading = 0` apunta hacia `-Z` (`forward = (0, 0, -1)`, `right = (+1, 0, 0)`).
  - `forward = (-Math.sin(heading), 0, -Math.cos(heading))`
  - `right = (Math.cos(heading), 0, -Math.sin(heading))`
- `steer ∈ [-1, +1]`: `-1` = girar a la izquierda (incrementa `heading`), `+1` = girar a la derecha (decrementa `heading`).

---

## 1. Contexto compartido (`ctx`) y ciclo de vida (`core`)

Todo sistema registrado vía `engine.registerSystem(name, system)` implementa:

```ts
interface GameSystem {
  init?(ctx: GameContext): void;
  update?(dt: number): void;     // Paso fijo dt = 1/60 s, 0 allocations
  render?(alpha: number): void;  // alpha ∈ [0, 1), 0 allocations
  dispose?(): void;              // Libera geometrías, materiales, texturas y listeners
}
```

### Estructura exacta de `ctx`

```ts
interface GameContext {
  THREE: typeof import('three');
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  bus: EventBus;
  input: InputSystem;
  config: CONFIG; // Objeto congelado de js/core/config.js
  state: GameStateSystem;
  rng: RngInstance;
  perf: PerfMonitor;
  engine: EngineAPI;
  getSystem: (name: string) => GameSystem | null;
}
```

### APIs públicas de `js/core/*`

- **`js/core/config.js`**:
  - `CONFIG`: catálogo congelado (`WORLD`, `LOOP`, `CAMERA`, `HUD`, `QUALITY_PROFILES`, `QUALITY_ORDER`, `PERF`, `BUDGETS`, `PHYSICS`).
  - `detectDefaultQualityProfile(): 'MOBILE' | 'PC'`
  - `deepFreeze<T>(obj: T): T`
- **`js/core/events.js`**:
  - `EVENTS`: objeto congelado con los 22 identificadores de evento.
- **`js/core/eventBus.js`**:
  - `createEventBus()` → `{ on(event, handler): () => void, off(event, handler): void, once(event, handler): () => void, emit(event, payload?): void, clear(event?): void }`.
  - `emit()` garantiza 0 allocations y tolera `off`/`once` durante la ejecución.
- **`js/core/rng.js`**:
  - `createRng(seed)` → `{ next(): number, range(min, max): number, int(min, max): number, bool(prob?): boolean, pick(arr), fork(salt?): RngInstance, getSeed(): number }`.
  - `hashCoords(cx, cz, seed): number` — semilla determinista de 32 bits por coordenadas de chunk.
- **`js/core/pool.js`**:
  - `createPool({ create, reset?, initialSize? })` → `{ acquire(), release(item): boolean, releaseAll(): void, activeCount(): number, freeCount(): number }`.
- **`js/core/gameState.js`**:
  - `GAME_STATES`: `FREE_ROAM | RACE | GARAGE | MENU | MAP`.
  - `createGameState(bus, initialState?)` → `{ getState(), getPreviousState(), setState(nextState, meta?): boolean, is(state): boolean }`.
- **`js/core/input.js`**:
  - `createInput(bus)` → `{ update(), getActions(), consumeEdge(actionName): boolean, setTouchState(partial), dispose() }`.
  - `getActions()` devuelve objeto preasignado:
    `{ throttle: number (0..1), brake: number (0..1), steer: number (-1..1), handbrake: boolean, nitro: boolean, interact: boolean, pause: boolean, map: boolean, debug: boolean }`.
- **`js/core/perfMonitor.js`**:
  - `createPerfMonitor({ bus, config, initialQuality? })` → `{ update(frameDtSeconds, renderer?), getMetrics(), setQuality(profileName): boolean, getQuality(): string, setAutoAdaptive(enabled: boolean) }`.
  - `getMetrics()` devuelve objeto preasignado: `{ fps, fps1Low, frameMs, drawCalls, triangles, geometries, textures, quality }`.
- **`js/core/engine.js`**:
  - `createEngine({ canvas, config, bus, perf, state, input })` → `{ scene, camera, renderer, registerSystem, getSystem, initSystems, start, stop, stepFixed, dispose }`.

---

## 2. Catálogo de eventos (`EVENTS`)

| Evento | Payload (unidades SI) | Emisor principal | Oyentes |
|---|---|---|---|
| `STATE_CHANGED` | `{ prev: string, current: string, meta: object \| null }` | `core/gameState` | `ui/*`, `race/*`, `vehicle/*`, `world/*` |
| `QUALITY_CHANGED` | `{ prev: string, current: string, profile: object }` | `core/perfMonitor` | `core/engine`, `world/chunkManager`, `world/nightLighting`, `traffic/*`, `ui/*` |
| `CHUNK_LOADED` | `{ cx: number, cz: number, key: string }` | `world/chunkManager` | `traffic/*`, `race/beacons`, `ui/minimap` |
| `CHUNK_UNLOADED` | `{ cx: number, cz: number, key: string }` | `world/chunkManager` | `traffic/*`, `ui/minimap` |
| `DISTRICT_ENTERED` | `{ districtId: string, name: string, prevDistrictId: string \| null }` | `world/chunkManager` | `ui/hud`, `ui/notifications`, `race/raceManager` |
| `DISTRICT_UNLOCKED` | `{ districtId: string, name: string }` | `progression/unlocks` | `world/districtGates`, `ui/notifications`, `ui/mapScreen` |
| `CAR_COLLISION` | `{ carId: string, isPlayer: boolean, impulse: number, nx: number, nz: number, colliderType: string }` | `vehicle/carController` | `camera/chaseCamera`, `vehicle/carAudio`, `race/raceManager` |
| `CAR_RESPAWN` | `{ carId: string, isPlayer: boolean, x: number, y: number, z: number, heading: number }` | `vehicle/carController`, `ai/rivalAI` | `camera/chaseCamera`, `ui/notifications` |
| `HUD_UPDATE` | `{ speedMs: number, speedKmh: number, rpm: number, maxRpm: number, gear: number, nitro: number, drifting: boolean, driftAngle: number, x: number, z: number, heading: number, districtId: string }` | `vehicle/carController` (opcional) | `ui/hud` |
| `RACE_AVAILABLE` | `{ raceId: string, title: string, type: string, districtId: string, distance: number, reward: number, requiredRep: number, locked: boolean } \| null` | `race/beacons` | `ui/raceUI`, `ui/hud` |
| `RACE_START` | `{ raceId: string, title: string, type: string, laps: number, checkpoints: Array, rivals: Array }` | `race/raceManager` | `ui/raceUI`, `ui/minimap`, `camera/chaseCamera`, `traffic/*` |
| `RACE_COUNTDOWN` | `{ value: number, label: string }` | `race/raceManager` | `ui/raceUI`, `vehicle/carAudio` |
| `RACE_CHECKPOINT` | `{ raceId: string, carId: string, checkpointIndex: number, totalCheckpoints: number, lap: number, totalLaps: number, elapsedMs: number }` | `race/checkpoints` | `ui/raceUI`, `ui/minimap` |
| `RACE_POSITION` | `{ raceId: string, position: number, totalRacers: number, standings: Array }` | `race/raceManager` | `ui/raceUI` |
| `RACE_FINISH` | `{ raceId: string, position: number, totalRacers: number, elapsedMs: number, rewardMoney: number, rewardRep: number, driftScore: number, isNewRecord: boolean, won: boolean }` | `race/raceManager` | `progression/economy`, `progression/reputation`, `progression/unlocks`, `progression/saveSystem`, `ui/raceUI` |
| `MONEY_CHANGED` | `{ balance: number, delta: number, reason: string }` | `progression/economy` | `ui/hud`, `ui/garageUI`, `ui/notifications` |
| `REP_CHANGED` | `{ rep: number, delta: number, level: number }` | `progression/reputation` | `ui/hud`, `ui/garageUI`, `ui/notifications`, `progression/unlocks` |
| `PART_PURCHASED` | `{ category: string, partId: string, price: number }` | `progression/tuning` | `progression/saveSystem`, `ui/garageUI`, `ui/notifications` |
| `PART_EQUIPPED` | `{ category: string, partId: string, kind: 'mechanical' \| 'visual' }` | `progression/tuning` | `vehicle/carController`, `progression/saveSystem`, `ui/garageUI` |
| `GAME_SAVED` | `{ version: number, timestamp: number, success: boolean, error?: string }` | `progression/saveSystem` | `ui/notifications` |
| `NOTIFICATION` | `{ id?: string, title: string, message: string, kind: 'info' \| 'success' \| 'warning' \| 'unlock', durationMs?: number }` | `progression/*`, `race/*`, `world/*` | `ui/notifications` |
| `DEBUG_TOGGLED` | `{ enabled: boolean }` | `main` | `ui/hud` |

---

## 3. Contratos del Hito 1

### 3.1 Dominio `mundo-mapa`

Archivo de entrada: `js/world/chunkManager.js` (registrado en `engine` como `'world'`).

```js
export function createWorld(options) -> WorldSystem
```

Métodos públicos obligatorios en `WorldSystem`:

- `init(ctx)`: inicializa escena nocturna, iluminación (`nightLighting`), texturas compartidas, red vial, rejilla de colisión y chunks alrededor del punto inicial.
- `update(dt)`: lee la posición del jugador vía `ctx.getSystem('playerCar')?.getState().position` (o `(0, 0, 0)` por defecto), actualiza carga/descarga de chunks dentro del presupuesto ≤ 4 ms/frame y detecta cambios de distrito (`EVENTS.DISTRICT_ENTERED`).
- `render(alpha)`: actualización visual ligera si aplica.
- `dispose()`: libera geometrías, materiales y texturas.
- `queryColliders(x, z, radius, outArray) -> number`:
  - Escribe en `outArray` las referencias de colisionadores estáticos que intersectan el círculo `(x, z, radius)` (limpia `outArray.length = 0` sin crear nuevos arrays ni objetos por llamada) y devuelve el conteo encontrado.
  - Formato de cada colisionador estático:
    ```ts
    interface StaticCollider {
      type: 'aabb' | 'circle';
      x: number;      // Centro X (m)
      z: number;      // Centro Z (m)
      minX: number;   // AABB min X (m)
      maxX: number;   // AABB max X (m)
      minZ: number;   // AABB min Z (m)
      maxZ: number;   // AABB max Z (m)
      halfW: number;  // Semiancho en X (m)
      halfD: number;  // Semiprofundidad en Z (m)
      radius: number; // Radio si type === 'circle' (m)
      tag?: string;   // 'building' | 'prop' | 'gate'
    }
    ```
- `roads`:
  - `nearestRoad(x, z, out?) -> { nodeId: string, edgeId: string, x: number, z: number, dirX: number, dirZ: number, dist: number, roadWidth: number }`
  - `getLanePath(fromId, toId, outPoints?) -> Array<{ x: number, z: number, width: number, speedLimit: number }>`
  - `getGraph() -> { nodes: Array<{ id: string, x: number, z: number, districtId: string }>, edges: Array<{ id: string, from: string, to: string, width: number, lanes: number, districtId: string }> }`
  - `getSpawnPoint() -> { x: number, y: number, z: number, heading: number }`
- `getDistrictAt(x, z) -> string`: devuelve el identificador de distrito (p. ej. `'district_1'`).
- `getSpawnPoint() -> { x: number, y: number, z: number, heading: number }`: garantiza posición sobre calzada válida en Distrito 1 (`y = 0`, `heading` alineado con la vía).
- `getLoadedChunkCount() -> number` / `getQueuedChunkCount() -> number`: contadores diagnósticos de streaming de chunks.

---

### 3.2 Dominio `fisica-auto`

#### `js/vehicle/carStats.js`

- `BASE_CAR_STATS`: objeto congelado con parámetros en unidades SI:
  - `mass` (`kg`), `maxSpeed` (`m/s`, base `62`), `accelForce` (`N`), `brakeForce` (`N`), `reverseMaxSpeed` (`m/s`),
  - `steerMaxAngle` (`rad`), `steerSpeed` (`rad/s`), `lateralGrip`, `driftGrip`, `handbrakeGrip`,
  - `nitroMax` (`1.0`), `nitroForce` (`N`), `nitroDrainRate` (`1/s`), `nitroRegenRate` (`1/s`),
  - `dragCoeff`, `rollingResistance`, `length` (`m`), `width` (`m`), `height` (`m`), `collisionRadius` (`m`),
  - `gearRatios` (`Array<number>`), `idleRpm`, `maxRpm`.
- `DEFAULT_VISUAL`: objeto congelado `{ bodyColor, accentColor, rimStyle, spoilerLevel, bodyKitLevel, vinylId, underglowColor }`.
- `computeStats(baseStats, modifiers?) -> object`: combina `baseStats` con multiplicadores/bonos de tuning.

#### `js/vehicle/carPhysics.js` (100 % puro, sin Three.js ni DOM)

```js
export function createCarPhysics(initialStats?) -> CarPhysics
```

Métodos obligatorios:

- `setInput({ throttle, brake, steer, handbrake, nitro })` — `throttle/brake ∈ [0, 1]`, `steer ∈ [-1, 1]`, `handbrake/nitro` booleanos.
- `step(dt, colliders?, colliderCount?) -> void`: avanza física arcade en `dt` s (0 allocations), resuelve colisiones 2D con `colliders[0..colliderCount-1]` aplicando `CONFIG.PHYSICS.COLLISION_RESTITUTION` y `COLLISION_FRICTION`.
- `getLastCollision() -> { hit: boolean, impulse: number, nx: number, nz: number, colliderType: string }`: objeto preasignado con resultado del último `step()`.
- `getState() -> CarState`: objeto preasignado:
  ```ts
  interface CarState {
    position: { x: number, y: number, z: number };
    prevPosition: { x: number, y: number, z: number };
    velocity: { x: number, y: number, z: number };
    heading: number;       // rad (rotation.y)
    prevHeading: number;   // rad
    speed: number;         // m/s (magnitud >= 0)
    forwardSpeed: number;  // m/s (con signo: negativo en reversa)
    lateralSpeed: number;  // m/s
    angularVelocity: number; // rad/s
    rpm: number;
    gear: number;          // -1 = R, 1..6 = marchas
    nitro: number;         // 0..1
    drifting: boolean;
    driftAngle: number;    // rad
    grounded: boolean;
  }
  ```
- `applyStats(stats)`: actualiza parámetros físicos en caliente.
- `reset(position, heading)`: reposiciona en `{ x, y, z }` y `heading` (`rad`) poniendo velocidades a cero.

#### `js/vehicle/carController.js` (registrado en `engine` como `'playerCar'`)

```js
export function createPlayerCar(options?) -> PlayerCarSystem
```

- Implementa `init(ctx)`, `update(dt)`, `render(alpha)`, `dispose()`.
- Expone `getState()`, `getLastCollision()`, `setInput(input)`, `applyVisual(visual)`, `applyStats(stats)`, `reset(position, heading)`.
- Al iniciar `init(ctx)`, consulta `ctx.getSystem('world')?.getSpawnPoint()` si existe.
- En `update(dt)`, lee `ctx.input.getActions()` cuando el estado es `FREE_ROAM` o `RACE`, consulta `world?.queryColliders(x, z, r, scratch)` y emite `EVENTS.CAR_COLLISION` si `impulse` supera umbral.

#### `js/camera/chaseCamera.js` (registrado en `engine` como `'chaseCamera'`)

```js
export function createChaseCamera(options?) -> ChaseCameraSystem
```

- Implementa `init(ctx)`, `update(dt)`, `render(alpha)`, `dispose()`, `reset()`, `triggerShake(intensity)`.
- Sigue suavemente a `ctx.getSystem('playerCar')`, ajusta FOV entre `CONFIG.CAMERA.BASE_FOV` y `CONFIG.CAMERA.MAX_FOV`, reacciona a `CAR_COLLISION` y `CAR_RESPAWN`, y evita atravesar edificios consultando `world.queryColliders(...)`.

---

### 3.3 Dominio `ui-qa`

#### Contenedores DOM en `index.html`

- `#game-container`
- `#game-canvas` (WebGL)
- `#ui-root`
  - `#hud-root` — velocímetro canvas, marcha, nitro, distrito actual
  - `#touch-controls` — joystick/dirección y pedales táctiles
  - `#debug-overlay` — métricas de `perfMonitor` (FPS, 1 % low, frameMs, drawCalls, triangles, quality)
  - `#race-ui-root` — prompt de baliza, cuenta atrás, posiciones, resultados (Hito 2)
  - `#menu-root` — menú inicio/pausa/calidad (Hito 2)
  - `#garage-root` — garaje y tuning (Hito 3)
  - `#map-root` — mapa completo (Hito 4)
  - `#notification-root` — toasts (Hito 2+)

#### Módulos Hito 1

- **`js/ui/hud.js`** (registrado en `engine` como `'hud'`):
  - `createHud() -> GameSystem`: lee `ctx.getSystem('playerCar')?.getState()`, `ctx.getSystem('world')?.getDistrictAt()` y `ctx.perf.getMetrics()` a ≤ 15 Hz. Escribe en DOM solo cuando el valor cambia. Escucha `EVENTS.DEBUG_TOGGLED`, `EVENTS.DISTRICT_ENTERED`, `EVENTS.STATE_CHANGED`, `EVENTS.QUALITY_CHANGED` y `EVENTS.HUD_UPDATE`, e interactúa con `ctx.getSystem('touchControls')` (`isVisible()`, `toggle()`).
- **`js/ui/touchControls.js`** (registrado en `engine` como `'touchControls'`):
  - `createTouchControls() -> GameSystem & { setVisible(visible: boolean): boolean, isVisible(): boolean, toggle(): boolean }`: renderiza controles táctiles en `#touch-controls` (visible en dispositivos táctiles o `?touch=1`), objetivos ≥ 44 px con `touch-action: none`, escucha `EVENTS.STATE_CHANGED` y `EVENTS.RACE_AVAILABLE`, y actualiza la entrada vía `ctx.input.setTouchState({ throttle, brake, steer, handbrake, nitro, interact })`.

---

## 4. Contratos esbozados para Hitos 2–4

### `[Hito 2]` Carreras, IA, audio, economía y HUD completo

- **`js/vehicle/carFactory.js`**: `createCar({ stats?, visual?, isPlayer?, id? })` — instancia coches con la misma interfaz `setInput / update / render / getState / applyVisual / applyStats / reset / dispose` para jugador y rivales IA.
- **`js/vehicle/carAudio.js`**: `createCarAudio()` — sintetizador WebAudio del motor (RPM), derrape, nitro y choques (`CAR_COLLISION`).
- **`js/race/beacons.js`**: `createBeacons()` — pilares emisivos instanciados en puntos de `world.roads`, emite `RACE_AVAILABLE` al entrar/salir de radio.
- **`js/race/raceManager.js`**: `createRaceManager()` — gestiona estados de carrera (`COUNTDOWN -> RUNNING -> FINISHED`), emite `RACE_START`, `RACE_COUNTDOWN`, `RACE_CHECKPOINT`, `RACE_POSITION`, `RACE_FINISH` y transiciona `state.setState(GAME_STATES.RACE / FREE_ROAM)`.
- **`js/ai/rivalAI.js`**: `createRivalAI({ car, path })` — pilota coches de `createCar({ isPlayer: false })` únicamente vía `car.setInput(...)`.
- **`js/progression/economy.js`**: `createEconomy()` — `{ getBalance(), addMoney(amount, reason), spend(amount, reason) }`, emite `MONEY_CHANGED`.
- **`js/progression/reputation.js`**: `createReputation()` — `{ getRep(), getLevel(), addRep(amount) }`, emite `REP_CHANGED`.
- **`js/ui/minimap.js`**, **`js/ui/raceUI.js`**, **`js/ui/menus.js`**, **`js/ui/notifications.js`**.

### `[Hito 3]` Garaje, tuning y guardado

- **`js/progression/partsCatalog.js`**: catálogos congelados `MECHANICAL_PARTS` (niveles 1–3) y `VISUAL_PARTS`.
- **`js/progression/tuning.js`**: `createTuning()` — calcula stats (`computeStats`) y visual para `playerCar.applyStats` / `playerCar.applyVisual`; emite `PART_PURCHASED`, `PART_EQUIPPED`.
- **`js/progression/saveSystem.js`**: `createSaveSystem()` — persistencia versionada en `localStorage` con migraciones y recuperación segura ante JSON corrupto; emite `GAME_SAVED`.
- **`js/ui/garageUI.js`**: interfaz de garaje vinculada a `GAME_STATES.GARAGE`.

### `[Hito 4]` Distritos 2 y 3, barreras, tráfico y mapa completo

- **`js/world/districts.js`** y **`js/world/districtGates.js`**: `world.setDistrictLocked(districtId, locked)` — barreras físicas y visuales en puentes/accesos entre distritos.
- **`js/progression/unlocks.js`**: escucha `REP_CHANGED` y `RACE_FINISH` (carreras jefe), emite `DISTRICT_UNLOCKED`.
- **`js/traffic/trafficManager.js`**: `createTrafficManager()` — pool de coches ligeros circulando por `world.roads.getGraph()`, respeta `profile.maxTraffic` y se pausa/limpia en carreras Drag/Sprint si es necesario.
- **`js/ui/mapScreen.js`**: vista completa del grafo vial, distritos bloqueados/desbloqueados y balizas en `#map-root` (`GAME_STATES.MAP`).
