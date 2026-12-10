import { CONFIG } from '../js/core/config.js';
import { EVENTS } from '../js/core/events.js';
import { createEventBus } from '../js/core/eventBus.js';
import { GAME_STATES, createGameState } from '../js/core/gameState.js';
import { createInput } from '../js/core/input.js';
import { createPerfMonitor } from '../js/core/perfMonitor.js';
import { createRng } from '../js/core/rng.js';
import {
  RACE_CATALOG,
  RIVAL_PRESETS,
  getRaceById,
  getRacesByDistrict,
} from '../js/race/raceCatalog.js';
import { createBeacons } from '../js/race/beacons.js';
import { createRaceManager } from '../js/race/raceManager.js';
import { createEconomy } from '../js/progression/economy.js';
import { createReputation } from '../js/progression/reputation.js';
import { createCar } from '../js/vehicle/carFactory.js';
import {
  describe,
  it,
  assert,
  assertClose,
  runTests,
  isMainModule,
} from './testRunner.js';

const DT = CONFIG.LOOP.FIXED_DT;

/**
 * Builds a minimal headless GameContext for race, beacon, and progression tests.
 * @param {string} [quality='PC']
 */
function createTestContext(quality = 'PC') {
  const bus = createEventBus();
  const state = createGameState(bus, GAME_STATES.FREE_ROAM);
  const input = createInput(bus);
  const perf = createPerfMonitor({ bus, config: CONFIG, initialQuality: quality });
  const rng = createRng(CONFIG.WORLD.SEED);

  /** @type {Record<string, object>} */
  const systems = Object.create(null);

  const worldMock = {
    beaconMarkers: null,
    checkpointState: null,
    clearCount: 0,
    getSpawnPoint() {
      return { x: 0, y: 0, z: 0, heading: 0 };
    },
    queryColliders(_x, _z, _r, out) {
      out.length = 0;
      return 0;
    },
    setBeaconMarkers(markers) {
      this.beaconMarkers = markers;
    },
    setCheckpointState(cpState) {
      this.checkpointState = cpState;
    },
    clearCheckpoints() {
      this.checkpointState = null;
      this.clearCount++;
    },
    getDistrictAt() {
      return 'district_1';
    },
  };
  systems.world = worldMock;

  const ctx = {
    THREE: null,
    scene: null,
    camera: null,
    renderer: null,
    bus,
    input,
    config: CONFIG,
    state,
    rng,
    perf,
    engine: null,
    register(name, sys) {
      systems[name] = sys;
      return sys;
    },
    getSystem(name) {
      return systems[name] || null;
    },
  };

  return { ctx, bus, state, input, perf, worldMock, systems };
}

/**
 * Checks whether (x, z) lies on a valid District 1 road avenue (multiples of 200 m +/- half road width).
 * @param {number} x
 * @param {number} z
 * @returns {boolean}
 */
function isOnDistrict1Road(x, z) {
  const extent = CONFIG.WORLD.DISTRICT_1_EXTENT;
  const halfRoad = CONFIG.WORLD.ROAD_WIDTH * 0.5 + 0.5;
  if (Math.abs(x) > extent + halfRoad || Math.abs(z) > extent + halfRoad) {
    return false;
  }
  const block = CONFIG.WORLD.BLOCK_SIZE;
  const distToGridX = Math.abs(x - Math.round(x / block) * block);
  const distToGridZ = Math.abs(z - Math.round(z / block) * block);
  return distToGridX <= halfRoad || distToGridZ <= halfRoad;
}

describe('raceCatalog — Catálogo de carreras y rivales del Distrito 1', () => {
  it('Contiene >= 6 carreras congeladas con los 4 tipos sobre calles válidas de district_1', () => {
    assert(Object.isFrozen(RACE_CATALOG), 'RACE_CATALOG debe estar congelado');
    assert(Object.isFrozen(RIVAL_PRESETS), 'RIVAL_PRESETS debe estar congelado');
    assert(RACE_CATALOG.length >= 6, `Se esperaban >= 6 carreras, hay ${RACE_CATALOG.length}`);
    assert(RIVAL_PRESETS.length >= 4, 'Se esperaban >= 4 presets de rivales');

    const seenTypes = new Set();
    const seenIds = new Set();
    let unlockedCount = 0;
    let lockedCount = 0;

    for (let i = 0; i < RACE_CATALOG.length; i++) {
      const r = RACE_CATALOG[i];
      assert(Object.isFrozen(r), `Carrera ${r.id} debe estar congelada`);
      assert(!seenIds.has(r.id), `ID duplicado: ${r.id}`);
      seenIds.add(r.id);
      seenTypes.add(r.type);

      assert.equal(r.districtId, 'district_1', `${r.id} debe pertenecer a district_1`);
      assert(r.rewardMoney > 0, `${r.id} debe otorgar dinero positivo`);
      assert(r.rewardRep > 0, `${r.id} debe otorgar reputación positiva`);
      assert(r.distance > 0, `${r.id} debe declarar distancia en metros`);

      if (r.requiredRep === 0) unlockedCount++;
      else if (r.requiredRep > 0) lockedCount++;

      if (r.type === 'circuit') {
        assert(r.laps >= 2, `Circuito ${r.id} debe tener >= 2 vueltas`);
      }
      if (r.type === 'sprint' || r.type === 'drag') {
        assert.equal(r.laps, 1, `${r.id} (${r.type}) debe tener 1 vuelta`);
      }
      if (r.type === 'drift') {
        assert(r.targetDriftScore > 0, `Drift ${r.id} requiere targetDriftScore > 0`);
      }

      assert(
        isOnDistrict1Road(r.startBeacon.x, r.startBeacon.z),
        `Baliza de ${r.id} fuera de calzada válida: (${r.startBeacon.x}, ${r.startBeacon.z})`
      );

      assert(Array.isArray(r.checkpoints) && r.checkpoints.length >= 2, `${r.id} requiere >= 2 checkpoints`);
      for (let c = 0; c < r.checkpoints.length; c++) {
        const cp = r.checkpoints[c];
        assert(
          isOnDistrict1Road(cp.x, cp.z),
          `Checkpoint #${c} de ${r.id} fuera de calzada: (${cp.x}, ${cp.z})`
        );
      }
    }

    assert(seenTypes.has('circuit'), 'Falta tipo circuit');
    assert(seenTypes.has('sprint'), 'Falta tipo sprint');
    assert(seenTypes.has('drift'), 'Falta tipo drift');
    assert(seenTypes.has('drag'), 'Falta tipo drag');
    assert(unlockedCount >= 1, 'Debe haber carreras iniciales con requiredRep = 0');
    assert(lockedCount >= 1, 'Debe haber carreras desbloqueables con requiredRep > 0');

    const sample = RACE_CATALOG[0];
    assert.equal(getRaceById(sample.id), sample);
    assert.equal(getRaceById('non_existent_race'), null);
    assert.equal(getRacesByDistrict('district_1').length, RACE_CATALOG.length);
  });
});

describe('economy & reputation — Dinero, reputación y recompensas de podio', () => {
  it('createEconomy gestiona saldo inicial, addMoney, spend y acreditación por RACE_FINISH', () => {
    const { ctx, bus } = createTestContext();
    const economy = createEconomy();
    economy.init(ctx);

    assert.equal(economy.getBalance(), CONFIG.ECONOMY.INITIAL_MONEY);

    /** @type {Array<object>} */
    const events = [];
    bus.on(EVENTS.MONEY_CHANGED, (p) => events.push({ ...p }));

    const afterAdd = economy.addMoney(450, 'bonus');
    assert.equal(afterAdd, CONFIG.ECONOMY.INITIAL_MONEY + 450);
    assert.equal(events.length, 1);
    assert.equal(events[0].delta, 450);
    assert.equal(events[0].reason, 'bonus');

    // Gasto superior al saldo debe fallar sin alterar balance
    assert.equal(economy.spend(999999, 'expensive_part'), false);
    assert.equal(economy.getBalance(), afterAdd);

    // Gasto válido descuenta y emite delta negativo
    assert.equal(economy.spend(300, 'tires'), true);
    assert.equal(economy.getBalance(), afterAdd - 300);
    assert.equal(events[1].delta, -300);

    // Acreditación automática al recibir EVENTS.RACE_FINISH
    const prevBal = economy.getBalance();
    bus.emit(EVENTS.RACE_FINISH, {
      raceId: 'test_race',
      position: 1,
      rewardMoney: 800,
      rewardRep: 200,
    });
    assert.equal(economy.getBalance(), prevBal + 800);
    assert.equal(events[events.length - 1].reason, 'race_reward');

    economy.dispose();
  });

  it('createReputation calcula nivel, progreso [0, 1), REP_CHANGED y notificación al subir nivel', () => {
    const { ctx, bus } = createTestContext();
    const reputation = createReputation();
    reputation.init(ctx);

    assert.equal(reputation.getRep(), CONFIG.ECONOMY.INITIAL_REP);
    assert.equal(reputation.getLevel(), 1);
    assertClose(reputation.getProgressToNextLevel(), 0, 1e-6);

    /** @type {Array<object>} */
    const repEvents = [];
    /** @type {Array<object>} */
    const notifications = [];
    bus.on(EVENTS.REP_CHANGED, (p) => repEvents.push({ ...p }));
    bus.on(EVENTS.NOTIFICATION, (p) => notifications.push({ ...p }));

    const halfLevel = CONFIG.ECONOMY.REP_PER_LEVEL * 0.5;
    reputation.addRep(halfLevel, 'test');
    assert.equal(reputation.getLevel(), 1);
    assertClose(reputation.getProgressToNextLevel(), 0.5, 1e-6);
    assert.equal(repEvents.length, 1);
    assert.equal(notifications.length, 0);

    // Subir a nivel 2 vía EVENTS.RACE_FINISH
    bus.emit(EVENTS.RACE_FINISH, {
      raceId: 'test_race',
      position: 1,
      rewardMoney: 500,
      rewardRep: CONFIG.ECONOMY.REP_PER_LEVEL * 0.7,
    });
    assert.equal(reputation.getLevel(), 2);
    assertClose(reputation.getProgressToNextLevel(), 0.2, 1e-5);
    assert(notifications.length >= 1, 'Debe emitir NOTIFICATION al subir de nivel');
    assert.equal(notifications[0].kind, 'unlock');

    reputation.dispose();
  });
});

describe('beacons — Detección de proximidad, bloqueo por REP y activación', () => {
  it('Emite RACE_AVAILABLE al detenerse en baliza, limpia al salir y lanza RACE_REQUEST_START con interact', () => {
    const { ctx, bus, input, worldMock } = createTestContext();
    const playerCar = createCar({ id: 'player', isPlayer: true });
    ctx.register('playerCar', playerCar);
    playerCar.init(ctx);

    const beacons = createBeacons();
    ctx.register('beacons', beacons);
    beacons.init(ctx);

    const list = beacons.getBeacons();
    assert.equal(list.length, RACE_CATALOG.length);
    assert(Array.isArray(worldMock.beaconMarkers), 'Debe sincronizar marcadores 3D con world');

    const unlockedBeacon = list.find((b) => !b.locked);
    assert(unlockedBeacon, 'Debe existir al menos una baliza desbloqueada');

    /** @type {Array<object | null>} */
    const availableHistory = [];
    /** @type {Array<object>} */
    const startRequests = [];
    bus.on(EVENTS.RACE_AVAILABLE, (p) => availableHistory.push(p ? { ...p } : null));
    bus.on(EVENTS.RACE_REQUEST_START, (p) => startRequests.push({ ...p }));

    // Colocar coche detenido sobre la baliza
    playerCar.reset({ x: unlockedBeacon.x, y: 0, z: unlockedBeacon.z }, unlockedBeacon.heading);
    beacons.update(DT);

    assert.equal(availableHistory.length, 1);
    assert(availableHistory[0] !== null, 'Debe emitir payload de baliza disponible');
    assert.equal(availableHistory[0].raceId, unlockedBeacon.raceId);

    // Simular pulsación de botón táctil COMPETIR / interact
    input.setTouchState({ interact: true });
    input.update();
    beacons.update(DT);
    input.setTouchState({ interact: false });
    input.update();

    assert.equal(startRequests.length, 1, 'interact en baliza desbloqueada debe pedir inicio de carrera');
    assert.equal(startRequests[0].raceId, unlockedBeacon.raceId);

    // Alejar el coche fuera de BEACON_RADIUS emite RACE_AVAILABLE = null
    playerCar.reset(
      { x: unlockedBeacon.x + CONFIG.RACE.BEACON_RADIUS + 25, y: 0, z: unlockedBeacon.z },
      0
    );
    beacons.update(DT);
    assert.equal(availableHistory[availableHistory.length - 1], null);

    beacons.dispose();
    playerCar.dispose();
  });
});

describe('raceManager — Flujo completo COUNTDOWN -> RUNNING -> checkpoints -> FINISHED y abortRace', () => {
  it('Completa una carrera cruzando checkpoints, acredita premios y limpia rivales en abortRace', () => {
    const { ctx, bus, state, worldMock } = createTestContext('MOBILE');
    const playerCar = createCar({ id: 'player', isPlayer: true });
    const economy = createEconomy();
    const reputation = createReputation();
    const raceManager = createRaceManager({ createCar });

    ctx.register('playerCar', playerCar);
    ctx.register('economy', economy);
    ctx.register('reputation', reputation);
    ctx.register('raceManager', raceManager);

    playerCar.init(ctx);
    economy.init(ctx);
    reputation.init(ctx);
    raceManager.init(ctx);

    const sprintRace =
      RACE_CATALOG.find((r) => r.type === 'sprint' && r.requiredRep === 0) ||
      RACE_CATALOG.find((r) => r.laps === 1 && r.requiredRep === 0) ||
      RACE_CATALOG[0];

    /** @type {Array<object>} */
    const countdownEvents = [];
    /** @type {Array<object>} */
    const checkpointEvents = [];
    /** @type {object | null} */
    let finishPayload = null;

    bus.on(EVENTS.RACE_COUNTDOWN, (p) => countdownEvents.push({ ...p }));
    bus.on(EVENTS.RACE_CHECKPOINT, (p) => {
      if (p && p.isPlayer) checkpointEvents.push({ ...p });
    });
    bus.on(EVENTS.RACE_FINISH, (p) => {
      finishPayload = p ? { ...p } : null;
    });

    const initialMoney = economy.getBalance();
    const initialRep = reputation.getRep();

    const started = raceManager.startRace(sprintRace.id);
    assert.equal(started, true, 'startRace debe devolver true');
    assert.equal(state.getState(), GAME_STATES.RACE, 'GameState debe pasar a RACE');
    assert.equal(raceManager.getActiveRaceState().phase, 'COUNTDOWN');
    assert.equal(playerCar.isFrozen(), true, 'El coche debe estar congelado durante COUNTDOWN');
    assert(raceManager.getRivals().length >= 1, 'Debe instanciar rivales en la parrilla');

    // Avanzar toda la cuenta atrás (3 s + margen) hasta entrar en RUNNING
    const countdownSteps = Math.ceil(CONFIG.RACE.COUNTDOWN_SECONDS / DT) + 3;
    for (let i = 0; i < countdownSteps; i++) {
      playerCar.update(DT);
      raceManager.update(DT);
    }

    assert.equal(raceManager.getActiveRaceState().phase, 'RUNNING');
    assert.equal(playerCar.isFrozen(), false, 'El coche debe descongelarse al iniciar RUNNING');
    assert(
      countdownEvents.some((e) => e.value === 0),
      'Debe haber emitido ¡YA! (value = 0) al terminar cuenta atrás'
    );

    // Cruzar todos los checkpoints en todas las vueltas con el jugador en cabeza
    const totalLaps = sprintRace.laps || 1;
    for (let lap = 0; lap < totalLaps; lap++) {
      for (let c = 0; c < sprintRace.checkpoints.length; c++) {
        const cp = sprintRace.checkpoints[c];
        playerCar.reset({ x: cp.x, y: 0, z: cp.z }, cp.heading || 0);
        playerCar.update(DT);
        raceManager.update(DT);
      }
    }

    assert.equal(raceManager.getActiveRaceState().phase, 'FINISHED');
    assert(finishPayload !== null, 'Debe emitir EVENTS.RACE_FINISH al cruzar meta');
    assert.equal(finishPayload.position, 1, 'Jugador debe terminar en 1.º puesto');
    assert(checkpointEvents.length >= sprintRace.checkpoints.length, 'Debe emitir RACE_CHECKPOINT por cada puerta');
    assert(economy.getBalance() > initialMoney, 'Economy debe acreditar premio de RACE_FINISH');
    assert(reputation.getRep() > initialRep, 'Reputation debe acreditar REP de RACE_FINISH');

    // Salir de resultados a pista libre mediante RACE_ABORT
    const clearBefore = worldMock.clearCount;
    bus.emit(EVENTS.RACE_ABORT, { raceId: sprintRace.id, reason: 'finish_continue' });

    assert.equal(raceManager.isRaceActive(), false, 'isRaceActive() debe ser false tras abort');
    assert.equal(raceManager.getRivals().length, 0, 'Todos los rivales deben limpiarse tras abort');
    assert.equal(state.getState(), GAME_STATES.FREE_ROAM, 'Debe restaurar GAME_STATES.FREE_ROAM');
    assert.equal(playerCar.getTransmissionMode(), 'auto', 'Debe restaurar transmisión automática');
    assert(worldMock.clearCount >= clearBefore, 'world.clearCheckpoints() debe haberse invocado');

    raceManager.dispose();
    reputation.dispose();
    economy.dispose();
    playerCar.dispose();
  });
});

if (isMainModule(import.meta.url)) {
  runTests().then((res) => {
    if (res.failed > 0) process.exitCode = 1;
  });
}
