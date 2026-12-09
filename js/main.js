import * as THREE from 'three';
import { CONFIG, detectDefaultQualityProfile } from './core/config.js';
import { EVENTS } from './core/events.js';
import { createEventBus } from './core/eventBus.js';
import { createRng } from './core/rng.js';
import { GAME_STATES, createGameState } from './core/gameState.js';
import { createInput } from './core/input.js';
import { createPerfMonitor } from './core/perfMonitor.js';
import { createEngine } from './core/engine.js';

import { createWorld } from './world/chunkManager.js';
import { createPlayerCar } from './vehicle/carController.js';
import { createChaseCamera } from './camera/chaseCamera.js';
import { createHud } from './ui/hud.js';
import { createTouchControls } from './ui/touchControls.js';

/**
 * Registers domain systems on the engine in deterministic update order.
 * @param {ReturnType<typeof createEngine>} engine - Core engine instance.
 */
function registerDomainSystems(engine) {
  engine.registerSystem('world', createWorld());
  engine.registerSystem('playerCar', createPlayerCar());
  engine.registerSystem('chaseCamera', createChaseCamera());
  engine.registerSystem('hud', createHud());
  engine.registerSystem('touchControls', createTouchControls());
}

/**
 * Bootstraps the Midnight Districts runtime on the target canvas.
 * @param {HTMLCanvasElement} canvas - Target WebGL canvas element.
 * @returns {object} Shared engine context (ctx).
 */
export function bootstrapGame(canvas) {
  const search = typeof window !== 'undefined' ? window.location.search : '';
  const params = new URLSearchParams(search);
  const debugMode = params.get('debug') === '1';
  const requestedQuality = params.get('quality');

  const initialQuality =
    requestedQuality && CONFIG.QUALITY_PROFILES[requestedQuality]
      ? requestedQuality
      : detectDefaultQualityProfile();

  const bus = createEventBus();
  const rng = createRng(CONFIG.WORLD.SEED);
  const state = createGameState(bus, GAME_STATES.FREE_ROAM);
  const input = createInput(bus);
  const perf = createPerfMonitor({ bus, config: CONFIG, initialQuality });
  const engine = createEngine({
    canvas,
    config: CONFIG,
    bus,
    perf,
    state,
    input,
  });

  /** Shared dependency-injection context passed to every system's init(ctx). */
  const ctx = {
    THREE,
    scene: engine.scene,
    camera: engine.camera,
    renderer: engine.renderer,
    bus,
    input,
    config: CONFIG,
    state,
    rng,
    perf,
    engine,
    getSystem: engine.getSystem,
  };

  let debugEnabled = debugMode;
  const debugPayload = { enabled: debugEnabled };

  // Core bridge handles global discrete shortcuts (e.g. F3 debug toggle).
  engine.registerSystem('coreBridge', {
    init() {
      if (debugEnabled) {
        bus.emit(EVENTS.DEBUG_TOGGLED, debugPayload);
      }
    },
    update() {
      if (input.consumeEdge('debug')) {
        debugEnabled = !debugEnabled;
        debugPayload.enabled = debugEnabled;
        bus.emit(EVENTS.DEBUG_TOGGLED, debugPayload);
      }
    },
    render() {},
    dispose() {},
  });

  registerDomainSystems(engine);

  if (debugMode && typeof window !== 'undefined') {
    window.__GAME_DEBUG__ = Object.freeze({
      ctx,
      engine,
      perf,
      state,
      bus,
      input,
      config: CONFIG,
      getSystem: engine.getSystem,
    });
  }

  engine.initSystems(ctx);
  engine.start();

  return ctx;
}

if (typeof document !== 'undefined') {
  const canvas = document.getElementById('game-canvas');
  if (canvas) {
    bootstrapGame(/** @type {HTMLCanvasElement} */ (canvas));
  }
}
