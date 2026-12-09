import * as THREE from 'three';
import { EVENTS } from './events.js';

/**
 * Creates the core Three.js engine with a 60 Hz fixed-timestep loop and interpolation.
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas - Target WebGL canvas element.
 * @param {object} options.config - Frozen CONFIG object.
 * @param {{ on: Function, emit: Function }} options.bus - EventBus instance.
 * @param {{ update: Function, getQuality: () => string }} [options.perf] - Performance monitor.
 * @param {object} [options.state] - GameState instance.
 * @param {{ update: Function }} [options.input] - Unified Input instance.
 * @returns {{
 *   scene: THREE.Scene,
 *   camera: THREE.PerspectiveCamera,
 *   renderer: THREE.WebGLRenderer,
 *   registerSystem: (name: string, system: object) => object,
 *   getSystem: (name: string) => object | null,
 *   initSystems: (ctx: object) => void,
 *   start: (ctx?: object) => void,
 *   stop: () => void,
 *   stepFixed: (dt?: number) => void,
 *   dispose: () => void
 * }} Engine API.
 */
export function createEngine({ canvas, config, bus, perf, state, input }) {
  void state;

  const initialQualityName = perf ? perf.getQuality() : 'PC';
  const initialProfile = config.QUALITY_PROFILES[initialQualityName] || config.QUALITY_PROFILES.PC;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    powerPreference: 'high-performance',
    antialias: Boolean(initialProfile.antialias),
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.shadowMap.enabled = Boolean(initialProfile.shadows);
  if (renderer.shadowMap.enabled) {
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050712);
  scene.fog = new THREE.FogExp2(0x060918, initialProfile.fogDensity);

  const initW = Math.max(1, canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280));
  const initH = Math.max(1, canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720));

  const camera = new THREE.PerspectiveCamera(
    config.CAMERA.BASE_FOV,
    initW / initH,
    config.CAMERA.NEAR,
    config.CAMERA.FAR
  );

  /** @type {Record<string, object>} */
  const systemsByName = Object.create(null);
  /** @type {Array<{ name: string, system: object, initialized: boolean }>} */
  const systemEntries = [];

  let sharedCtx = null;
  let running = false;
  let rafId = 0;
  let lastTimeMs = 0;
  let accumulator = 0;

  const FIXED_DT = config.LOOP.FIXED_DT;
  const MAX_SUBSTEPS = config.LOOP.MAX_SUBSTEPS;

  /**
   * Resizes renderer drawing buffer (without inline styles) and updates camera aspect.
   */
  function handleResize() {
    const qualityName = perf ? perf.getQuality() : initialQualityName;
    const profile = config.QUALITY_PROFILES[qualityName] || initialProfile;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    renderer.setPixelRatio(Math.min(dpr, profile.maxPixelRatio));

    const width = Math.max(1, canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280));
    const height = Math.max(1, canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720));

    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  /**
   * Applies quality profile settings when EVENTS.QUALITY_CHANGED fires.
   * @param {{ current: string, profile?: object }} payload
   */
  function handleQualityChanged(payload) {
    const profile = (payload && payload.profile) || config.QUALITY_PROFILES[payload?.current];
    if (!profile) return;

    renderer.shadowMap.enabled = Boolean(profile.shadows);
    if (scene.fog && scene.fog.isFogExp2) {
      scene.fog.density = profile.fogDensity;
    }
    handleResize();
  }

  const unsubQuality = bus && typeof bus.on === 'function'
    ? bus.on(EVENTS.QUALITY_CHANGED, handleQualityChanged)
    : null;

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
  }
  handleResize();

  /**
   * Registers a named system adhering to the { init, update, render, dispose } lifecycle.
   * If initSystems(ctx) has already been called, initializes the system immediately.
   * @param {string} name - Unique system identifier.
   * @param {object} system - System instance.
   * @returns {object} Registered system instance.
   */
  function registerSystem(name, system) {
    if (!name || !system) {
      throw new Error('registerSystem requires a valid name and system object');
    }
    if (systemsByName[name]) {
      throw new Error(`System already registered: ${name}`);
    }
    systemsByName[name] = system;
    const entry = { name, system, initialized: false };
    systemEntries.push(entry);

    if (sharedCtx !== null) {
      if (typeof system.init === 'function') {
        system.init(sharedCtx);
      }
      entry.initialized = true;
    }
    return system;
  }

  /**
   * Retrieves a registered system by name, or null if absent.
   * @param {string} name - System identifier.
   * @returns {object | null}
   */
  function getSystem(name) {
    return systemsByName[name] || null;
  }

  /**
   * Initializes all registered systems with the shared ctx object.
   * @param {object} ctx - Shared engine context.
   */
  function initSystems(ctx) {
    sharedCtx = ctx;
    for (let i = 0; i < systemEntries.length; i++) {
      const entry = systemEntries[i];
      if (!entry.initialized) {
        if (typeof entry.system.init === 'function') {
          entry.system.init(sharedCtx);
        }
        entry.initialized = true;
      }
    }
  }

  /**
   * Executes one fixed-timestep update across input and all registered systems.
   * @param {number} [dt=FIXED_DT] - Step duration in seconds.
   */
  function stepFixed(dt = FIXED_DT) {
    if (input && typeof input.update === 'function') {
      input.update();
    }
    for (let i = 0; i < systemEntries.length; i++) {
      const sys = systemEntries[i].system;
      if (typeof sys.update === 'function') {
        sys.update(dt);
      }
    }
  }

  /**
   * Executes render(alpha) across systems and renders the WebGL scene.
   * @param {number} alpha - Interpolation factor in [0, 1).
   */
  function renderFrame(alpha) {
    for (let i = 0; i < systemEntries.length; i++) {
      const sys = systemEntries[i].system;
      if (typeof sys.render === 'function') {
        sys.render(alpha);
      }
    }
    renderer.render(scene, camera);
  }

  /**
   * Main requestAnimationFrame loop (zero allocations).
   * @param {number} nowMs - High-resolution timestamp in ms.
   */
  function tick(nowMs) {
    if (!running) return;
    rafId = requestAnimationFrame(tick);

    const rawDt = lastTimeMs > 0 ? (nowMs - lastTimeMs) * 0.001 : FIXED_DT;
    lastTimeMs = nowMs;

    const frameDt = rawDt < 0 ? 0 : rawDt > 0.25 ? 0.25 : rawDt;
    accumulator += frameDt;

    let substeps = 0;
    while (accumulator >= FIXED_DT && substeps < MAX_SUBSTEPS) {
      stepFixed(FIXED_DT);
      accumulator -= FIXED_DT;
      substeps++;
    }

    if (substeps === MAX_SUBSTEPS && accumulator >= FIXED_DT) {
      accumulator = FIXED_DT * 0.99;
    }

    const alpha = accumulator / FIXED_DT;
    renderFrame(alpha);

    if (perf && typeof perf.update === 'function') {
      perf.update(rawDt, renderer);
    }
  }

  /**
   * Starts the fixed-step animation loop, initializing systems if ctx is provided.
   * @param {object} [ctx] - Optional shared context if initSystems has not yet run.
   */
  function start(ctx) {
    if (ctx) {
      initSystems(ctx);
    }
    if (running) return;
    running = true;
    lastTimeMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    accumulator = 0;
    rafId = requestAnimationFrame(tick);
  }

  /**
   * Stops the animation loop without disposing systems.
   */
  function stop() {
    if (!running) return;
    running = false;
    if (rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = 0;
  }

  /**
   * Stops the loop, disposes all systems in reverse registration order, and releases WebGL resources.
   */
  function dispose() {
    stop();
    if (unsubQuality) unsubQuality();
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    }
    for (let i = systemEntries.length - 1; i >= 0; i--) {
      const sys = systemEntries[i].system;
      if (typeof sys.dispose === 'function') {
        sys.dispose();
      }
    }
    systemEntries.length = 0;
    const keys = Object.keys(systemsByName);
    for (let i = 0; i < keys.length; i++) {
      delete systemsByName[keys[i]];
    }
    if (input && typeof input.dispose === 'function') {
      input.dispose();
    }
    renderer.dispose();
  }

  return {
    scene,
    camera,
    renderer,
    registerSystem,
    getSystem,
    initSystems,
    start,
    stop,
    stepFixed,
    dispose,
  };
}
