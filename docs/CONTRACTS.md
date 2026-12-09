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
  - `CONFIG`: catálogo congelado (`WORLD`, `LOOP`, `CAMERA`, `HUD`, `QUALITY_PROFILES`, `QUALITY_ORDER`, `PERF`, `BUDGETS`, `PHYSICS`, `RACE`, `ECONOMY`, `AUDIO`).
    - `CONFIG.QUALITY_PROFILES`: cada perfil (`MOBILE_LOW`, `MOBILE`, `PC`) incluye `maxRivals` (`MOBILE_LOW: 3`, `MOBILE: 3`, `PC: 4`) además de `chunkRadius`, `maxPixelRatio`, `shadows`, `antialias`, `propDensity`, `maxTraffic`, `maxPointLights`, `fogDensity`.
    - `CONFIG.RACE`: `BEACON_RADIUS` (`11` m), `BEACON_STOP_SPEED` (`6` m/s), `CHECKPOINT_RADIUS` (`12` m), `COUNTDOWN_SECONDS` (`3` s), `TYPES` (`circuit`, `sprint`, `drift`, `drag` con `{ id, label, colorHex, colorInt }`), `DRIFT` y `DRAG`.
    - `CONFIG.ECONOMY`: `{ INITIAL_MONEY: 1000, INITIAL_REP: 0, PODIUM_MULTIPLIERS: [1.0, 0.55, 0.3, 0.12], REP_PER_LEVEL: 500 }`.
    - `CONFIG.AUDIO`: `{ MASTER_GAIN: 0.32, ENGINE_GAIN: 0.45, TIRE_GAIN: 0.28, TURBO_GAIN: 0.30, SFX_GAIN: 0.55 }`.
  - `detectDefaultQualityProfile(): 'MOBILE' | 'PC'`
  - `deepFreeze<T>(obj: T): T`
- **`js/core/events.js`**:
  - `EVENTS`: objeto congelado con los **29** identificadores de evento.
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
    `{ throttle: number (0..1), brake: number (0..1), steer: number (-1..1), handbrake: boolean, nitro: boolean, interact: boolean, pause: boolean, map: boolean, debug: boolean, shiftUp: boolean, shiftDown: boolean, mute: boolean }`.
  - `EDGE_ACTIONS` soportados por `consumeEdge(actionName)`: `'interact' | 'pause' | 'map' | 'debug' | 'handbrake' | 'nitro' | 'shiftUp' | 'shiftDown' | 'mute'`.
  - Mapeo de acciones discretas añadidas en Hito 2:
    - `shiftUp`: teclado `KeyQ`, `Period` o `BracketRight`; gamepad `buttons[5]` (RB); táctil `partial.shiftUp`.
    - `shiftDown`: teclado `KeyZ`, `Comma` o `BracketLeft`; gamepad `buttons[4]` (LB); táctil `partial.shiftDown`.
    - `mute`: teclado `KeyU`; táctil `partial.mute`.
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
| `CAR_COLLISION` | `{ carId: string, isPlayer: boolean, impulse: number, nx: number, nz: number, colliderType: string }` | `vehicle/carFactory`, `vehicle/carController` | `camera/chaseCamera`, `vehicle/carAudio`, `race/raceManager` |
| `CAR_RESPAWN` | `{ carId: string, isPlayer: boolean, x: number, y: number, z: number, heading: number }` | `vehicle/carFactory`, `vehicle/carController`, `ai/rivalAI` | `camera/chaseCamera`, `ui/notifications` |
| `HUD_UPDATE` | `{ speedMs: number, speedKmh: number, rpm: number, maxRpm: number, gear: number, nitro: number, drifting: boolean, driftAngle: number, x: number, z: number, heading: number, districtId: string }` | `vehicle/carController` (opcional) | `ui/hud` |
| `RACE_AVAILABLE` | `{ raceId: string, title: string, type: 'circuit' \| 'sprint' \| 'drift' \| 'drag', districtId: string, laps: number, distance: number, rewardMoney: number, rewardRep: number, reward: number, targetDriftScore: number, requiredRep: number, locked: boolean, x: number, z: number } \| null` (`reward === rewardMoney`; `null` al salir de baliza o entrar en carrera) | `race/beacons` | `ui/raceUI`, `ui/hud`, `ui/touchControls` |
| `RACE_REQUEST_START` | `{ raceId: string }` | `race/beacons`, `ui/raceUI` | `race/raceManager` |
| `RACE_START` | `{ raceId: string, title: string, type: 'circuit' \| 'sprint' \| 'drift' \| 'drag', districtId: string, laps: number, targetDriftScore: number, checkpoints: Array<{ x: number, z: number, heading: number, radius: number, isFinish: boolean }>, rivals: Array<{ id: string, name: string, colorHex: string }> }` | `race/raceManager` | `ui/raceUI`, `ui/minimap`, `camera/chaseCamera`, `vehicle/carAudio`, `traffic/*` |
| `RACE_COUNTDOWN` | `{ value: number, label: string }` (`value`: `3 \| 2 \| 1 \| 0`, `label`: `'3' \| '2' \| '1' \| '¡YA!'`) | `race/raceManager` | `ui/raceUI`, `vehicle/carAudio` |
| `RACE_CHECKPOINT` | `{ raceId: string, carId: string, isPlayer: boolean, checkpointIndex: number, nextCheckpointIndex: number, totalCheckpoints: number, lap: number, totalLaps: number, elapsedMs: number }` | `race/raceManager` | `ui/raceUI`, `ui/minimap`, `vehicle/carAudio` |
| `RACE_POSITION` | `{ raceId: string, position: number, totalRacers: number, standings: Array<{ carId: string, name: string, isPlayer: boolean, position: number, lap: number, checkpointIndex: number, driftScore: number, finished: boolean }> }` | `race/raceManager` | `ui/raceUI`, `ui/minimap` |
| `RACE_FINISH` | `{ raceId: string, title: string, type: 'circuit' \| 'sprint' \| 'drift' \| 'drag', position: number, totalRacers: number, elapsedMs: number, rewardMoney: number, rewardRep: number, driftScore: number, targetDriftScore: number, isNewRecord: boolean, won: boolean, standings: Array<{ carId: string, name: string, isPlayer: boolean, position: number, elapsedMs: number, driftScore: number, finished: boolean }> }` | `race/raceManager` | `progression/economy`, `progression/reputation`, `progression/unlocks`, `progression/saveSystem`, `ui/raceUI`, `vehicle/carAudio` |
| `RACE_RESTART` | `{ raceId?: string }` | `ui/raceUI`, `ui/menus` | `race/raceManager` |
| `RACE_ABORT` | `{ raceId?: string, reason?: string }` | `ui/raceUI`, `ui/menus` | `race/raceManager`, `ui/minimap` |
| `DRIFT_SCORE` | `{ raceId: string \| null, carId: string, totalScore: number, comboPoints: number, multiplier: number, active: boolean, angle: number, targetScore: number }` | `race/raceManager` | `ui/raceUI`, `ui/hud` |
| `DRAG_SHIFT` | `{ raceId: string, carId: string, kind: 'launch' \| 'shift', rating: 'perfect' \| 'good' \| 'early' \| 'late' \| 'overrev' \| 'wheelspin', gear: number, rpm: number, boostMs: number }` | `race/raceManager` | `ui/raceUI`, `vehicle/carAudio` |
| `MONEY_CHANGED` | `{ balance: number, delta: number, reason: string }` | `progression/economy` | `ui/hud`, `ui/garageUI`, `ui/notifications` |
| `REP_CHANGED` | `{ rep: number, delta: number, level: number }` | `progression/reputation` | `ui/hud`, `ui/garageUI`, `ui/notifications`, `race/beacons`, `progression/unlocks` |
| `PART_PURCHASED` | `{ category: string, partId: string, price: number }` | `progression/tuning` | `progression/saveSystem`, `ui/garageUI`, `ui/notifications` |
| `PART_EQUIPPED` | `{ category: string, partId: string, kind: 'mechanical' \| 'visual' }` | `progression/tuning` | `vehicle/carController`, `progression/saveSystem`, `ui/garageUI` |
| `GAME_SAVED` | `{ version: number, timestamp: number, success: boolean, error?: string }` | `progression/saveSystem` | `ui/notifications` |
| `NOTIFICATION` | `{ id?: string, title: string, message: string, kind: 'info' \| 'success' \| 'warning' \| 'unlock', durationMs?: number }` | `progression/*`, `race/*`, `world/*` | `ui/notifications` |
| `AUDIO_STATE_CHANGED` | `{ muted: boolean, unlocked: boolean }` | `vehicle/carAudio` | `ui/hud`, `ui/menus` |
| `AUDIO_MUTE_SET` | `{ muted?: boolean, toggle?: boolean }` | `ui/menus`, `ui/hud`, `main` | `vehicle/carAudio` |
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

## 4. Contratos del Hito 2

### 4.1 Dominio `mundo-mapa` (`js/world/chunkManager.js`, registrado como `'world'`)

Mantiene intacta toda la API del Hito 1 y añade en `WorldSystem` los siguientes métodos de marcadores 3D (usando materiales emisivos/básicos ligeros e instanciación o mallas reutilizadas, 0 `PointLight` por marcador, 0 allocations en `render`/`update`):

- `setBeaconMarkers(beacons) -> void`:
  - `beacons`:
    ```ts
    Array<{
      id: string;
      type: 'circuit' | 'sprint' | 'drift' | 'drag';
      x: number;        // m
      z: number;        // m
      radius?: number;  // m (por defecto CONFIG.RACE.BEACON_RADIUS)
      title?: string;
      locked?: boolean; // Atenúa pilar/anillo si está bloqueada por reputación
    }>
    ```
  - Renderiza pilares/anillos neón verticales en `(x, 0, z)` coloreados según `CONFIG.RACE.TYPES[type].colorInt`. Pasar `[]` o `null` oculta todos los marcadores.
- `setCheckpointState(state) -> void`:
  - `state`:
    ```ts
    {
      checkpoints: Array<{
        x: number;          // m
        z: number;          // m
        heading?: number;   // rad (orientación de la puerta)
        radius?: number;    // m (por defecto CONFIG.RACE.CHECKPOINT_RADIUS)
        isFinish?: boolean; // Destaca arco de meta final
      }>;
      activeIndex: number;  // Índice del checkpoint actual a cruzar (0..checkpoints.length-1)
      nextIndex: number;    // Índice del siguiente checkpoint (-1 si activeIndex es meta final)
      type?: 'circuit' | 'sprint' | 'drift' | 'drag';
    } | null
    ```
  - Muestra el portal/anillo 3D emisivo del checkpoint activo (`activeIndex`) con indicador direccional hacia `nextIndex` (y una vista previa semitransparente en `nextIndex` cuando `nextIndex >= 0`). Si `state === null`, oculta los checkpoints.
- `clearCheckpoints() -> void`:
  - Equivalente a `setCheckpointState(null)`; oculta inmediatamente cualquier geometría de checkpoints en escena.

---

### 4.2 Dominio `fisica-auto`

#### `js/vehicle/carPhysics.js` (100 % puro, sin Three.js ni DOM)

Mantiene toda la API del Hito 1 y añade:

- Nuevos métodos en `CarPhysics`:
  - `setTransmissionMode(mode: 'auto' | 'manual') -> void`: cambia entre caja automática (`'auto'`, valor por defecto) y manual (`'manual'`). Al volver a `'auto'` limpia `overRev`.
  - `getTransmissionMode() -> 'auto' | 'manual'`
  - `shiftUp() -> number`: en modo `'manual'`, sube una marcha hasta `stats.gearRatios.length` (p. ej. `1..6`, o de `-1` a `1`), recalcula `rpm` acorde a la nueva relación y devuelve la marcha actual `state.gear`.
  - `shiftDown() -> number`: en modo `'manual'`, baja una marcha hasta `1` (o `-1` si `forwardSpeed <= 0.5`), recalcula `rpm` y devuelve `state.gear`.
  - `setFrozen(frozen: boolean) -> void`: congela o libera el desplazamiento del vehículo (usado en la parrilla de salida durante `COUNTDOWN`).
  - `isFrozen() -> boolean`
  - `applySpeedBoost(deltaMs: number) -> void`: suma un impulso longitudinal instantáneo `deltaMs` (`m/s`, puede ser positivo o negativo) en el eje `forward` del coche actualizando `velocity`, `forwardSpeed` y `speed` sin superar límites físicos seguros.
- Nuevos campos en `CarState`:
  - `transmissionMode: 'auto' | 'manual'`
  - `overRev: boolean` — `true` en modo `'manual'` cuando `rpm` alcanza el corte de inyección (`>= stats.maxRpm * 0.985`) sin subir de marcha, limitando la ganancia de velocidad en esa relación.
- Comportamiento con `frozen === true`:
  - El coche no avanza ni gira (`speed = 0`, `forwardSpeed = 0`, `lateralSpeed = 0`, `angularVelocity = 0`, `velocity = { x: 0, y: 0, z: 0 }`), pero `input.throttle` revoluciona `state.rpm` libremente entre `stats.idleRpm` y `stats.maxRpm` (cayendo hacia `idleRpm` al soltar acelerador) para permitir el *launch* por RPM en carreras Drag.

#### `js/vehicle/carFactory.js`

```js
export function createCar(options?: {
  id?: string,
  isPlayer?: boolean,
  stats?: object,
  visual?: object,
  transmissionMode?: 'auto' | 'manual'
}) -> CarSystem
```

- Instancia un vehículo completo (física + modelo 3D procedural + colisiones con el mundo) válido tanto para el jugador (`isPlayer: true`) como para rivales IA (`isPlayer: false`).
- `CarSystem` expone la misma interfaz que `playerCar` más las extensiones del Hito 2:
  - `id: string`
  - `isPlayer: boolean`
  - `init(ctx)`, `update(dt)`, `render(alpha)`, `dispose()`
  - `getState() -> CarState`, `getLastCollision() -> CollisionInfo`
  - `setInput(input | null)`, `applyVisual(visual)`, `applyStats(stats)`, `reset(position?, heading?)`
  - `setTransmissionMode(mode: 'auto' | 'manual'): void`
  - `getTransmissionMode(): 'auto' | 'manual'`
  - `shiftUp(): number`
  - `shiftDown(): number`
  - `setFrozen(frozen: boolean): void`
  - `isFrozen(): boolean`
  - `applySpeedBoost(deltaMs: number): void`
- **Colisiones coche-coche internas**: el dominio `js/vehicle/` mantiene un registro interno sin globales de las instancias `CarSystem` activas (entre `init(ctx)` y `dispose()`) y resuelve colisiones circulares 2D (`collisionRadius`) coche-coche con 0 allocations por frame, emitiendo `EVENTS.CAR_COLLISION` (`colliderType: 'car'`) cuando el impulso supere el umbral.
- **Consumo de `shiftUp` / `shiftDown`**: en `GAME_STATES.RACE`, `raceManager` es quien consume `ctx.input.consumeEdge('shiftUp')` y `ctx.input.consumeEdge('shiftDown')` para evaluar la ventana de RPM antes de invocar `playerCar.shiftUp()` / `shiftDown()`. En `GAME_STATES.FREE_ROAM`, si `isPlayer && getTransmissionMode() === 'manual'`, `CarSystem` puede consumir dichos flancos directamente.

#### `js/vehicle/carController.js` (registrado en `engine` como `'playerCar'`)

```js
export function createPlayerCar(options?) -> CarSystem
```

- Delega directamente en `createCar({ ...options, id: options?.id || 'player', isPlayer: options?.isPlayer !== false })`, exponiendo toda la interfaz `CarSystem` sin romper consumidores del Hito 1.

#### `js/vehicle/carAudio.js` (registrado en `engine` como `'carAudio'`)

```js
export function createCarAudio() -> GameSystem & {
  setMuted(muted: boolean): boolean,
  toggleMute(): boolean,
  isMuted(): boolean,
  isUnlocked(): boolean
}
```

- Síntesis 100 % procedural con WebAudio API (sin archivos de audio externos), respetando ganancias de `CONFIG.AUDIO`:
  - Motor continuo modulado por `rpm / maxRpm` y carga de acelerador (`playerCar.getState()`).
  - Chirrido de neumáticos con ruido filtrado según `drifting` / `lateralSpeed`.
  - Soplido/silbido de turbo-nitro cuando el nitro está activo.
  - SFX discretos en `EVENTS.CAR_COLLISION`, `EVENTS.RACE_COUNTDOWN`, `EVENTS.RACE_CHECKPOINT`, `EVENTS.DRAG_SHIFT` y `EVENTS.RACE_FINISH`.
- Desbloquea `AudioContext` de forma perezosa en el primer gesto del usuario (`keydown` / `pointerdown`), tolera entornos sin WebAudio (Node/tests) sin lanzar errores, consume `ctx.input.consumeEdge('mute')`, escucha `EVENTS.AUDIO_MUTE_SET` (`{ muted?: boolean, toggle?: boolean }`) y emite `EVENTS.AUDIO_STATE_CHANGED` (`{ muted: boolean, unlocked: boolean }`).

---

### 4.3 Dominio `carreras-progresion`

#### `js/race/raceCatalog.js`

- `RACE_CATALOG`: array congelado (`deepFreeze`) de definiciones de carreras sobre coordenadas viales válidas del Distrito 1 (`'district_1'`), incluyendo al menos los 4 tipos (`'circuit'`, `'sprint'`, `'drift'`, `'drag'`):
  ```ts
  interface RaceDefinition {
    id: string;
    title: string;
    type: 'circuit' | 'sprint' | 'drift' | 'drag';
    districtId: string;
    description: string;
    laps: number;             // >= 2 en 'circuit'/'drift' cerrado, 1 en 'sprint'/'drag'
    distance: number;         // Longitud aproximada en metros (m)
    requiredRep: number;      // Reputación mínima requerida (0 para carreras iniciales)
    rewardMoney: number;      // Premio base para 1.º puesto ($)
    rewardRep: number;        // Reputación base para 1.º puesto
    targetDriftScore: number; // Puntuación objetivo en 'drift' (0 en otros modos)
    rivalCount: number;       // Máximo de rivales (limitado en runtime por profile.maxRivals; 1 en 'drag' o hasta maxRivals)
    rivalDifficulty: number;  // 0..1
    startBeacon: { x: number, z: number, heading: number };
    checkpoints: Array<{
      x: number;
      z: number;
      heading: number;
      radius?: number;
      isFinish?: boolean;
    }>;
  }
  ```
- `RIVAL_PRESETS`: array congelado de perfiles de pilotos IA (`{ id: string, name: string, colorHex: string, stats?: object, visual: object, difficulty: number }`).
- `getRaceById(id: string) -> RaceDefinition | null`
- `getRacesByDistrict(districtId: string) -> Array<RaceDefinition>`

#### `js/race/beacons.js` (registrado en `engine` como `'beacons'`)

```js
export function createBeacons() -> GameSystem & {
  getBeacons(): Array<BeaconInfo>,
  getActiveBeacon(): BeaconInfo | null
}
```

- `BeaconInfo`:
  `{ id: string, raceId: string, title: string, type: 'circuit' | 'sprint' | 'drift' | 'drag', districtId: string, x: number, z: number, heading: number, radius: number, laps: number, distance: number, rewardMoney: number, rewardRep: number, reward: number, targetDriftScore: number, requiredRep: number, locked: boolean }`.
- En `init(ctx)` y cuando cambia `EVENTS.REP_CHANGED` / `EVENTS.STATE_CHANGED`, actualiza `locked = currentRep < requiredRep` y sincroniza los pilares 3D llamando a `ctx.getSystem('world')?.setBeaconMarkers(...)` (visibles en `FREE_ROAM`, ocultos durante `RACE`).
- En `update(dt)` durante `GAME_STATES.FREE_ROAM`, comprueba si el jugador está dentro de `CONFIG.RACE.BEACON_RADIUS` con `speed <= CONFIG.RACE.BEACON_STOP_SPEED`:
  - Emite `EVENTS.RACE_AVAILABLE` al entrar/cambiar de baliza, y `EVENTS.RACE_AVAILABLE` con `null` al alejarse, superar la velocidad o iniciar carrera.
  - Si hay baliza activa con `!locked` y `ctx.input.consumeEdge('interact')` es `true`, emite `EVENTS.RACE_REQUEST_START` (`{ raceId }`).

#### `js/race/raceManager.js` (registrado en `engine` como `'raceManager'`)

```js
export function createRaceManager({ createCar }) -> GameSystem & {
  startRace(raceId: string): boolean,
  restartRace(): boolean,
  abortRace(reason?: string): void,
  isRaceActive(): boolean,
  getActiveRaceState(): ActiveRaceState,
  getRivals(): Array<RivalSummary>
}
```

- Recibe `{ createCar }` inyectado desde `js/main.js` (nunca importa directamente de `js/vehicle/*`).
- Escucha `EVENTS.RACE_REQUEST_START`, `EVENTS.RACE_RESTART` y `EVENTS.RACE_ABORT`.
- Ciclo de carrera:
  1. `startRace(raceId)`: valida carrera, limita rivales a `Math.min(def.rivalCount, profile.maxRivals)`, coloca al jugador y rivales en formación de parrilla (`reset(pos, heading)` y `setFrozen(true)`), configura caja `'manual'` en modo `'drag'` (`'auto'` en el resto), cambia estado a `GAME_STATES.RACE`, actualiza `world.setCheckpointState(...)`, emite `EVENTS.RACE_START` y arranca `COUNTDOWN` (`CONFIG.RACE.COUNTDOWN_SECONDS`).
  2. `COUNTDOWN` -> `RUNNING`: emite `EVENTS.RACE_COUNTDOWN` (`3, 2, 1, 0/'¡YA!'`). Al llegar a `0`, libera `setFrozen(false)`; en `'drag'` evalúa las RPM del jugador en el instante de salida frente a `[LAUNCH_SWEET_MIN_RPM, LAUNCH_SWEET_MAX_RPM]` (aplicando impulso o penalización `WHEELSPIN_PENALTY` y emitiendo `EVENTS.DRAG_SHIFT` con `kind: 'launch'`).
  3. Durante `RUNNING`:
     - Actualiza rivales IA y sus `CarSystem`, valida cruce de checkpoints (`CONFIG.RACE.CHECKPOINT_RADIUS`), actualiza `world.setCheckpointState(...)` y emite `EVENTS.RACE_CHECKPOINT` y `EVENTS.RACE_POSITION`.
     - En modo `'drift'`, acumula puntos y multiplicador según `CONFIG.RACE.DRIFT` y emite `EVENTS.DRIFT_SCORE`.
     - En modo `'drag'`, consume `ctx.input.consumeEdge('shiftUp')` / `consumeEdge('shiftDown')`, evalúa RPM antes de `playerCar.shiftUp()` según `CONFIG.RACE.DRAG`, aplica `playerCar.applySpeedBoost(...)` y emite `EVENTS.DRAG_SHIFT` (`kind: 'shift'`).
  4. `FINISHED`: calcula posición final (por orden de llegada en `'circuit'`/`'sprint'`/`'drag'`, o por puntuación `driftScore` frente a rivales/`targetDriftScore` en `'drift'`), calcula `rewardMoney` y `rewardRep` escalados por `CONFIG.ECONOMY.PODIUM_MULTIPLIERS[position - 1] ?? 0`, limpia `world.clearCheckpoints()`, restaura `playerCar.setTransmissionMode('auto')` y emite `EVENTS.RACE_FINISH` (**`economy` y `reputation` acreditan las recompensas al escuchar `RACE_FINISH`**; `raceManager` no llama a `addMoney`/`addRep` directamente para evitar duplicados).
  5. `abortRace()` o salida a pista libre tras resultados: destruye (`dispose()`) todos los coches/IA rivales activos, limpia checkpoints, restaura transmisión automática y devuelve `ctx.state.setState(GAME_STATES.FREE_ROAM)`.
- Esquema exacto de `getActiveRaceState()`:
  ```ts
  interface ActiveRaceState {
    active: boolean;
    phase: 'IDLE' | 'COUNTDOWN' | 'RUNNING' | 'FINISHED';
    raceId: string | null;
    title: string;
    type: 'circuit' | 'sprint' | 'drift' | 'drag' | null;
    districtId: string | null;
    countdown: number;          // s restantes de cuenta atrás (0 en RUNNING)
    elapsedMs: number;          // Tiempo transcurrido en RUNNING (ms)
    lap: number;                // Vuelta actual del jugador (1..totalLaps)
    totalLaps: number;
    checkpointIndex: number;    // Índice del checkpoint activo del jugador
    totalCheckpoints: number;
    position: number;           // Posición actual del jugador (1..totalRacers)
    totalRacers: number;
    driftScore: number;         // Puntos totales de drift del jugador
    driftCombo: number;         // Puntos acumulados en el combo actual
    driftMultiplier: number;    // Multiplicador actual (1..MAX_MULTIPLIER)
    targetDriftScore: number;   // Objetivo de puntos en modo 'drift'
    bestTimeMs: number | null;  // Mejor tiempo registrado en esta carrera (ms)
  }
  ```
- Esquema exacto de cada elemento de `getRivals()`:
  ```ts
  interface RivalSummary {
    id: string;
    name: string;
    colorHex: string;
    x: number;
    z: number;
    heading: number;
    position: number;
    lap: number;
    checkpointIndex: number;
    driftScore: number;
    finished: boolean;
  }
  ```

#### `js/ai/rivalAI.js`

```js
export function createRivalAI({
  car,
  checkpoints,
  raceType,
  difficulty = 0.5,
  laneOffset = 0
}) -> {
  update(dt: number, cars?: Array<CarSystem>): void,
  reset(): void,
  dispose(): void
}
```

- Pilota un `CarSystem` rival (`isPlayer: false`) **exclusivamente** a través de `car.setInput({ throttle, brake, steer, handbrake, nitro })` (y métodos públicos de `CarSystem` si `raceType === 'drag'`), siguiendo la secuencia de `checkpoints` con anticipación de frenada en curva, separación lateral (`laneOffset`), evasión básica respecto a `cars` cercanos y recuperación (`car.reset(...)`) si queda atascado varios segundos. 0 allocations en `update()`.

#### `js/progression/economy.js` (registrado en `engine` como `'economy'`)

```js
export function createEconomy() -> GameSystem & {
  getBalance(): number,
  addMoney(amount: number, reason?: string): number,
  spend(amount: number, reason?: string): boolean,
  reset(): void
}
```

- Inicializa el saldo en `CONFIG.ECONOMY.INITIAL_MONEY` (`1000`).
- `addMoney(amount, reason)`: incrementa el saldo para `amount > 0`, emite `EVENTS.MONEY_CHANGED` (`{ balance, delta, reason }`) y devuelve el nuevo `balance`.
- `spend(amount, reason)`: si `amount >= 0 && balance >= amount`, descuenta `amount`, emite `EVENTS.MONEY_CHANGED` (`{ balance, delta: -amount, reason }`) y devuelve `true`; si no alcanza el saldo, no modifica nada y devuelve `false`.
- Escucha `EVENTS.RACE_FINISH`: si `payload.rewardMoney > 0`, acredita `addMoney(payload.rewardMoney, 'race_reward')`.

#### `js/progression/reputation.js` (registrado en `engine` como `'reputation'`)

```js
export function createReputation() -> GameSystem & {
  getRep(): number,
  getLevel(): number,
  getProgressToNextLevel(): number,
  addRep(amount: number, reason?: string): number,
  reset(): void
}
```

- Inicializa la reputación en `CONFIG.ECONOMY.INITIAL_REP` (`0`).
- `getLevel()`: devuelve `Math.floor(rep / CONFIG.ECONOMY.REP_PER_LEVEL) + 1` (nivel inicial `1`).
- `getProgressToNextLevel()`: devuelve fracción normalizada `[0, 1)` hacia el siguiente nivel (`(rep % REP_PER_LEVEL) / REP_PER_LEVEL`).
- `addRep(amount, reason)`: suma reputación (`amount > 0`), emite `EVENTS.REP_CHANGED` (`{ rep, delta, level }`) — y `EVENTS.NOTIFICATION` con `kind: 'unlock'` si sube de nivel — y devuelve el total `rep`.
- Escucha `EVENTS.RACE_FINISH`: si `payload.rewardRep > 0`, invoca `addRep(payload.rewardRep, 'race_reward')`.

---

### 4.4 Dominio `ui-qa`

Además de ampliar `js/ui/hud.js` para mostrar dinero (`$`), reputación/nivel y estado de audio (`economy`, `reputation`, `MONEY_CHANGED`, `REP_CHANGED`, `AUDIO_STATE_CHANGED`), Hito 2 incorpora estos 4 sistemas UI (cumpliendo estrictamente `04-css-ui.md`: sin `backdrop-filter`, sin `blur(`, sombras ≤ 8 px, animar solo `transform`/`opacity`, actualización DOM ≤ 15 Hz con `textContent`):

- **`js/ui/minimap.js`** (registrado en `engine` como `'minimap'`):
  - `createMinimap() -> GameSystem`: dibuja en `<canvas>` 2D propio (rotado con el `heading` del jugador o norte fijo) las calles cercanas desde `ctx.getSystem('world')?.roads.getGraph()`, balizas desde `ctx.getSystem('beacons')?.getBeacons()`, ruta/checkpoint activo y rivales desde `ctx.getSystem('raceManager')?.getActiveRaceState()` y `getRivals()`, y flecha central del jugador (`playerCar.getState()`). Oculto en `MENU`/`GARAGE`/`MAP`.
- **`js/ui/raceUI.js`** (registrado en `engine` como `'raceUI'`):
  - `createRaceUI() -> GameSystem`: gestiona `#race-ui-root` (`css/race.css`):
    - Tarjeta/prompt de baliza en `FREE_ROAM` al recibir `EVENTS.RACE_AVAILABLE` (título, tipo con color `CONFIG.RACE.TYPES[type].colorHex`, vueltas/distancia, premio `$`/`REP`, aviso si `locked`, y botón/acción para emitir `EVENTS.RACE_REQUEST_START`).
    - Cuenta atrás central (`EVENTS.RACE_COUNTDOWN`).
    - Marcador superior de carrera en `GAME_STATES.RACE`: posición `position/totalRacers`, vuelta `lap/totalLaps`, checkpoint, cronómetro; medidor de puntos/combo/multiplicador/meta en `'drift'` (`EVENTS.DRIFT_SCORE`); barra de RPM de salida/cambio óptimo + botones táctiles `shiftUp`/`shiftDown` (`ctx.input.setTouchState`) + badge de calificación en `'drag'` (`EVENTS.DRAG_SHIFT`).
    - Pantalla de resultados al recibir `EVENTS.RACE_FINISH` con clasificación, tiempo, puntos drift, dinero y reputación ganados, botón *Reintentar* (`EVENTS.RACE_RESTART`) y botón *Continuar* (cierra panel y vuelve a `FREE_ROAM`).
- **`js/ui/menus.js`** (registrado en `engine` como `'menus'`):
  - `createMenus() -> GameSystem & { isOpen(): boolean, openPause(): void, closePause(): void }`: gestiona `#menu-root` (`css/menus.css`). Consume `ctx.input.consumeEdge('pause')` para abrir/cerrar pausa (`GAME_STATES.MENU`, recordando si venía de `FREE_ROAM` o `RACE`), permite cambiar calidad (`MOBILE_LOW` / `MOBILE` / `PC` via `ctx.perf.setQuality`), silenciar/activar audio (`EVENTS.AUDIO_MUTE_SET`), consultar controles, y — si hay carrera activa — *Reiniciar carrera* (`EVENTS.RACE_RESTART`) o *Abandonar carrera* (`EVENTS.RACE_ABORT`).
- **`js/ui/notifications.js`** (registrado en `engine` como `'notifications'`):
  - `createNotifications() -> GameSystem & { notify(payload: { id?: string, title: string, message: string, kind?: 'info' | 'success' | 'warning' | 'unlock', durationMs?: number }): void }`: cola de toasts neón en `#notification-root`, escuchando `EVENTS.NOTIFICATION` y `EVENTS.DISTRICT_ENTERED`.

---

## 5. Contratos esbozados para Hitos 3–4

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

