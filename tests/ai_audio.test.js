import { CONFIG } from '../js/core/config.js';
import { EVENTS } from '../js/core/events.js';
import { createEventBus } from '../js/core/eventBus.js';
import { GAME_STATES, createGameState } from '../js/core/gameState.js';
import { createInput } from '../js/core/input.js';
import { createPerfMonitor } from '../js/core/perfMonitor.js';
import { BASE_CAR_STATS } from '../js/vehicle/carStats.js';
import { createCarPhysics } from '../js/vehicle/carPhysics.js';
import { createCar } from '../js/vehicle/carFactory.js';
import { createCarAudio } from '../js/vehicle/carAudio.js';
import { createRivalAI } from '../js/ai/rivalAI.js';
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
 * Builds a minimal headless GameContext for vehicle, AI, and procedural audio tests.
 */
function createVehicleTestContext() {
  const bus = createEventBus();
  const state = createGameState(bus, GAME_STATES.RACE);
  const input = createInput(bus);
  const perf = createPerfMonitor({ bus, config: CONFIG, initialQuality: 'PC' });
  /** @type {Record<string, object>} */
  const systems = Object.create(null);

  systems.world = {
    getSpawnPoint() {
      return { x: 0, y: 0, z: 0, heading: 0 };
    },
    queryColliders(_x, _z, _r, out) {
      out.length = 0;
      return 0;
    },
  };

  const ctx = {
    THREE: null,
    scene: null,
    camera: null,
    renderer: null,
    bus,
    input,
    config: CONFIG,
    state,
    perf,
    register(name, sys) {
      systems[name] = sys;
      return sys;
    },
    getSystem(name) {
      return systems[name] || null;
    },
  };

  return { ctx, bus, state, input, perf };
}

describe('carPhysics (Hito 2) — Caja manual, overRev, congelación en parrilla y boost', () => {
  it('Modo manual mantiene marcha hasta shiftUp/shiftDown y activa overRev al corte', () => {
    const physics = createCarPhysics(BASE_CAR_STATS);
    physics.reset({ x: 0, y: 0, z: 0 }, 0);

    assert.equal(physics.getTransmissionMode(), 'auto');
    physics.setTransmissionMode('manual');
    assert.equal(physics.getTransmissionMode(), 'manual');
    assert.equal(physics.getState().transmissionMode, 'manual');

    // Acelerar a fondo en 1.ª marcha sin cambiar debe provocar overRev sin subir solo a 2.ª
    physics.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
    for (let i = 0; i < 240; i++) {
      physics.step(DT, null, 0);
    }

    const st1 = physics.getState();
    assert.equal(st1.gear, 1, 'En modo manual no debe subir de marcha automáticamente');
    assert.equal(st1.overRev, true, 'Debe marcar overRev = true al alcanzar el corte en 1.ª');
    const rpmBeforeShift = st1.rpm;

    // Subir a 2.ª marcha reduce RPM y limpia overRev
    const nextGear = physics.shiftUp();
    assert.equal(nextGear, 2);
    assert.equal(physics.getState().gear, 2);
    assert(
      physics.getState().rpm < rpmBeforeShift,
      `RPM debe caer al subir a 2.ª (${physics.getState().rpm} < ${rpmBeforeShift})`
    );

    // Bajar de nuevo a 1.ª marcha
    const downGear = physics.shiftDown();
    assert.equal(downGear, 1);

    // Volver a 'auto' limpia overRev
    physics.setTransmissionMode('auto');
    assert.equal(physics.getTransmissionMode(), 'auto');
    assert.equal(physics.getState().overRev, false);
  });

  it('setFrozen(true) mantiene speed === 0 pero revoluciona RPM con throttle para salida Drag', () => {
    const physics = createCarPhysics(BASE_CAR_STATS);
    physics.reset({ x: 10, y: 0, z: -20 }, 0);
    physics.setFrozen(true);
    assert.equal(physics.isFrozen(), true);

    physics.setInput({ throttle: 1, brake: 0, steer: 1, handbrake: false, nitro: false });
    for (let i = 0; i < 90; i++) {
      physics.step(DT, null, 0);
    }

    const frozenState = physics.getState();
    assertClose(frozenState.speed, 0, 1e-6, 'speed debe permanecer en 0 mientras está congelado');
    assertClose(frozenState.forwardSpeed, 0, 1e-6);
    assertClose(frozenState.position.x, 10, 1e-6, 'posición X intacta');
    assertClose(frozenState.position.z, -20, 1e-6, 'posición Z intacta');
    assertClose(frozenState.heading, 0, 1e-6, 'heading intacto');
    assert(
      frozenState.rpm > BASE_CAR_STATS.idleRpm + 2500,
      `RPM debe revolucionar en vacío (rpm=${frozenState.rpm})`
    );

    // Al soltar acelerador las RPM caen hacia ralentí
    const peakRpm = frozenState.rpm;
    physics.setInput({ throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false });
    for (let i = 0; i < 60; i++) {
      physics.step(DT, null, 0);
    }
    assert(physics.getState().rpm < peakRpm - 500, 'RPM debe caer al soltar throttle en parrilla');

    // Liberar y aplicar applySpeedBoost
    physics.setFrozen(false);
    assert.equal(physics.isFrozen(), false);
    physics.applySpeedBoost(4.5);
    assertClose(physics.getState().forwardSpeed, 4.5, 0.2, 'applySpeedBoost debe impulsar hacia delante');
  });
});

describe('carFactory — Instanciación jugador/rival y colisión coche-coche 2D', () => {
  it('Resuelve colisión circular entre dos CarSystem activos y emite CAR_COLLISION (colliderType: car)', () => {
    const { ctx, bus } = createVehicleTestContext();

    const player = createCar({ id: 'player', isPlayer: true });
    const rival = createCar({ id: 'rival_1', isPlayer: false });

    player.init(ctx);
    rival.init(ctx);

    assert.equal(player.id, 'player');
    assert.equal(player.isPlayer, true);
    assert.equal(rival.id, 'rival_1');
    assert.equal(rival.isPlayer, false);

    /** @type {Array<object>} */
    const carCollisions = [];
    bus.on(EVENTS.CAR_COLLISION, (payload) => {
      if (payload && payload.colliderType === 'car') {
        carCollisions.push({ ...payload });
      }
    });

    // Jugador avanza rápido hacia -Z contra rival detenido delante en (0, 0, -10)
    player.reset({ x: 0, y: 0, z: 0 }, 0);
    rival.reset({ x: 0, y: 0, z: -10 }, 0);

    player.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: true });
    rival.setInput({ throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false });

    for (let i = 0; i < 120; i++) {
      player.update(DT);
      rival.update(DT);
      if (carCollisions.length > 0) break;
    }

    assert(carCollisions.length >= 1, 'Debe emitir EVENTS.CAR_COLLISION con colliderType="car"');
    const pPos = player.getState().position;
    const rPos = rival.getState().position;
    const dist = Math.hypot(pPos.x - rPos.x, pPos.z - rPos.z);
    assert(
      dist >= BASE_CAR_STATS.collisionRadius * 1.85,
      `Los vehículos deben separarse sin solaparse (dist=${dist.toFixed(2)} m)`
    );
    assert(rival.getState().speed > 0.5, 'El coche rival impactado debe recibir transferencia de momento');

    player.dispose();
    rival.dispose();
  });
});

describe('rivalAI — Pilotaje autónomo mediante car.setInput', () => {
  it('Acelera y orienta un CarSystem rival hacia la ruta de checkpoints', () => {
    const { ctx } = createVehicleTestContext();
    const rivalCar = createCar({ id: 'ai_test', isPlayer: false });
    rivalCar.init(ctx);
    rivalCar.reset({ x: 0, y: 0, z: 0 }, 0);

    const checkpoints = [
      { x: 0, z: -160, heading: 0, radius: 12, isFinish: false },
      { x: 200, z: -200, heading: -Math.PI / 2, radius: 12, isFinish: true },
    ];

    const ai = createRivalAI({
      car: rivalCar,
      checkpoints,
      raceType: 'sprint',
      difficulty: 0.7,
      laneOffset: 1.5,
    });

    const cars = [rivalCar];
    for (let i = 0; i < 150; i++) {
      ai.update(DT, cars);
      rivalCar.update(DT);
    }

    const st = rivalCar.getState();
    assert(st.speed > 12, `El rival IA debe acelerar (speed=${st.speed.toFixed(2)} m/s)`);
    assert(st.position.z < -20, `El rival IA debe avanzar hacia el primer checkpoint (z=${st.position.z.toFixed(2)})`);

    ai.reset();
    ai.dispose();
    rivalCar.dispose();
  });
});

describe('carAudio — Tolerancia headless sin AudioContext y control de silencio', () => {
  it('No lanza errores en Node sin WebAudio, isUnlocked() === false y sincroniza mute por eventos', () => {
    const { ctx, bus } = createVehicleTestContext();
    const player = createCar({ id: 'player', isPlayer: true });
    ctx.register('playerCar', player);
    player.init(ctx);

    const carAudio = createCarAudio();
    ctx.register('carAudio', carAudio);
    carAudio.init(ctx);

    assert.equal(carAudio.isUnlocked(), false, 'Sin gesto ni AudioContext debe reportar isUnlocked() === false');
    assert.equal(carAudio.isMuted(), false, 'Estado inicial no silenciado');

    /** @type {Array<object>} */
    const audioStates = [];
    bus.on(EVENTS.AUDIO_STATE_CHANGED, (p) => audioStates.push({ ...p }));

    // update() y eventos de carrera/colisión no deben lanzar error en Node headless
    carAudio.update(DT);
    bus.emit(EVENTS.RACE_COUNTDOWN, { value: 3, label: '3' });
    bus.emit(EVENTS.CAR_COLLISION, {
      carId: 'player',
      isPlayer: true,
      impulse: 900,
      nx: 0,
      nz: 1,
      colliderType: 'aabb',
    });
    bus.emit(EVENTS.DRAG_SHIFT, {
      raceId: 'drag_1',
      carId: 'player',
      kind: 'shift',
      rating: 'perfect',
      gear: 2,
      rpm: 7000,
      boostMs: 4.5,
    });

    const nowMuted = carAudio.toggleMute();
    assert.equal(nowMuted, true);
    assert.equal(carAudio.isMuted(), true);
    assert(audioStates.length >= 1, 'toggleMute() debe emitir AUDIO_STATE_CHANGED');
    assert.equal(audioStates[audioStates.length - 1].muted, true);

    // Control vía evento AUDIO_MUTE_SET
    bus.emit(EVENTS.AUDIO_MUTE_SET, { muted: false });
    assert.equal(carAudio.isMuted(), false);
    assert.equal(audioStates[audioStates.length - 1].muted, false);

    bus.emit(EVENTS.AUDIO_MUTE_SET, { toggle: true });
    assert.equal(carAudio.isMuted(), true);

    carAudio.dispose();
    player.dispose();
  });
});

if (isMainModule(import.meta.url)) {
  runTests().then((res) => {
    if (res.failed > 0) process.exitCode = 1;
  });
}
