/**
 * Global immutable configuration for Midnight Districts.
 * Units: meters (m), seconds (s), m/s, radians (rad).
 */

/**
 * Recursively freezes an object and all nested objects/arrays.
 * @template T
 * @param {T} obj - Target object to freeze.
 * @returns {T} The same object, deeply frozen.
 */
export function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  const propNames = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < propNames.length; i++) {
    const value = obj[propNames[i]];
    if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
      deepFreeze(value);
    }
  }
  return Object.freeze(obj);
}

/**
 * Global game configuration constant (deeply frozen).
 */
export const CONFIG = deepFreeze({
  WORLD: {
    /** Deterministic world generation seed. */
    SEED: 1337420,
    /** Side length of a square world chunk in meters. */
    CHUNK_SIZE: 200,
    /** Paved road total width in meters. */
    ROAD_WIDTH: 14,
    /** Sidewalk width on each side of the road in meters. */
    SIDEWALK_WIDTH: 3,
    /** City grid block spacing in meters. */
    BLOCK_SIZE: 200,
    /** Half-extent of District 1 centered at origin in meters ([-600, 600]). */
    DISTRICT_1_EXTENT: 600,
  },
  LOOP: {
    /** Fixed physics/logic step duration in seconds (60 Hz). */
    FIXED_DT: 1 / 60,
    /** Maximum fixed sub-steps executed per render frame. */
    MAX_SUBSTEPS: 5,
  },
  CAMERA: {
    /** Vertical field of view at standstill in degrees. */
    BASE_FOV: 62,
    /** Maximum dynamic field of view at top/nitro speed in degrees. */
    MAX_FOV: 78,
    /** Near clipping plane in meters. */
    NEAR: 0.5,
    /** Far clipping plane in meters. */
    FAR: 650,
  },
  HUD: {
    /** Maximum HUD DOM refresh frequency in Hz. */
    UPDATE_HZ: 15,
    /** Minimum interval between HUD DOM updates in seconds. */
    MIN_UPDATE_DT: 1 / 15,
  },
  QUALITY_PROFILES: {
    MOBILE_LOW: {
      name: 'MOBILE_LOW',
      chunkRadius: 1,
      maxPixelRatio: 1.0,
      shadows: false,
      antialias: false,
      propDensity: 0.5,
      maxTraffic: 10,
      maxPointLights: 2,
      fogDensity: 0.0045,
    },
    MOBILE: {
      name: 'MOBILE',
      chunkRadius: 1,
      maxPixelRatio: 1.5,
      shadows: false,
      antialias: false,
      propDensity: 0.75,
      maxTraffic: 16,
      maxPointLights: 2,
      fogDensity: 0.004,
    },
    PC: {
      name: 'PC',
      chunkRadius: 2,
      maxPixelRatio: 2.0,
      shadows: true,
      antialias: true,
      propDensity: 1.0,
      maxTraffic: 30,
      maxPointLights: 4,
      fogDensity: 0.003,
    },
  },
  QUALITY_ORDER: ['MOBILE_LOW', 'MOBILE', 'PC'],
  PERF: {
    /** FPS threshold below which quality downgrades after LOW_FPS_DURATION seconds. */
    LOW_FPS_THRESHOLD: 50,
    /** Seconds of sustained low FPS required to downgrade quality. */
    LOW_FPS_DURATION: 3.0,
    /** FPS threshold above which quality upgrades after HIGH_FPS_DURATION seconds. */
    HIGH_FPS_THRESHOLD: 58,
    /** Seconds of sustained high FPS required to upgrade quality. */
    HIGH_FPS_DURATION: 10.0,
    /** Warmup grace period in seconds before adaptive quality can trigger. */
    WARMUP_SECONDS: 2.0,
  },
  BUDGETS: {
    MOBILE_LOW: { drawCalls: 100, triangles: 200000 },
    MOBILE: { drawCalls: 120, triangles: 300000 },
    PC: { drawCalls: 250, triangles: 800000 },
    CHUNK: { drawCalls: 8, triangles: 25000, frameGenBudgetMs: 4 },
    CAR: { triangles: 3000, materials: 4 },
  },
  PHYSICS: {
    /** Gravitational acceleration in m/s^2. */
    GRAVITY: 9.81,
    /** Base top vehicle speed in m/s (~223 km/h). */
    BASE_MAX_SPEED: 62,
    /** Base per-step velocity damping factor when coasting. */
    BASE_FRICTION: 0.985,
    /** Restitution coefficient on wall/building impacts. */
    COLLISION_RESTITUTION: 0.25,
    /** Tangential sliding friction retained on impacts. */
    COLLISION_FRICTION: 0.7,
  },
});

/**
 * Detects the default quality profile ('MOBILE' or 'PC') based on touch
 * capabilities, pointer coarseness, and viewport dimensions.
 * @returns {'MOBILE' | 'PC'} Recommended initial quality profile key.
 */
export function detectDefaultQualityProfile() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'PC';
  }
  const maxTouch = navigator.maxTouchPoints || 0;
  const maxDim = Math.max(window.innerWidth || 0, window.innerHeight || 0);
  const coarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  if (coarsePointer || (maxTouch > 0 && maxDim <= 1024) || (maxDim > 0 && maxDim <= 900)) {
    return 'MOBILE';
  }
  return 'PC';
}
