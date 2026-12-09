/**
 * Immutable base vehicle statistics, default visual appearance, and tuning stat combiner.
 * Pure JS module (zero Three.js or DOM dependencies).
 * Units: mass (kg), length/radius (m), speed (m/s), force (N), angles (rad), time (s).
 */

/**
 * Frozen base arcade vehicle statistics (SI units).
 */
export const BASE_CAR_STATS = Object.freeze({
  mass: 1280,
  maxSpeed: 62,
  accelForce: 11800,
  brakeForce: 16500,
  reverseMaxSpeed: 18,
  steerMaxAngle: 0.58,
  steerSpeed: 4.8,
  lateralGrip: 9.5,
  driftGrip: 3.2,
  handbrakeGrip: 1.8,
  nitroMax: 1.0,
  nitroForce: 7500,
  nitroDrainRate: 0.28,
  nitroRegenRate: 0.14,
  dragCoeff: 0.42,
  rollingResistance: 180,
  length: 4.4,
  width: 1.9,
  height: 1.25,
  collisionRadius: 1.15,
  gearRatios: Object.freeze([3.4, 2.3, 1.65, 1.25, 1.0, 0.82]),
  idleRpm: 1000,
  maxRpm: 8000,
});

/**
 * Frozen default visual customization preset for the player tuner car.
 */
export const DEFAULT_VISUAL = Object.freeze({
  bodyColor: 0x00e5ff,
  accentColor: 0xff007f,
  rimStyle: 'sport_5',
  spoilerLevel: 1,
  bodyKitLevel: 1,
  vinylId: 'neon_stripe',
  underglowColor: 0x00f0ff,
});

/**
 * Clones a stats object into a fresh mutable object with a copied gearRatios array.
 * @param {object} [baseStats=BASE_CAR_STATS] - Source base statistics.
 * @returns {object} Mutable copy of vehicle stats.
 */
function cloneStats(baseStats) {
  const src = baseStats || BASE_CAR_STATS;
  const out = {};
  const keys = Object.keys(BASE_CAR_STATS);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = src[k] !== undefined ? src[k] : BASE_CAR_STATS[k];
    out[k] = k === 'gearRatios' ? (Array.isArray(v) ? v.slice() : BASE_CAR_STATS.gearRatios.slice()) : v;
  }
  // Preserve any extra numeric properties on custom baseStats objects.
  const srcKeys = Object.keys(src);
  for (let i = 0; i < srcKeys.length; i++) {
    const k = srcKeys[i];
    if (out[k] === undefined) {
      out[k] = Array.isArray(src[k]) ? src[k].slice() : src[k];
    }
  }
  return out;
}

/**
 * Applies a single modifier descriptor onto a mutable stats object.
 * Supports `<stat>Mult`, `<stat>Multiplier`, `<stat>Add`, `<stat>Bonus`,
 * nested `multipliers`/`mult` and `bonuses`/`add` maps, or direct stat overrides.
 * @param {object} out - Target mutable stats object.
 * @param {object} mod - Modifier object.
 */
function applyModifierObject(out, mod) {
  if (!mod || typeof mod !== 'object') return;

  const multMap = mod.multipliers || mod.mult;
  if (multMap && typeof multMap === 'object') {
    const mKeys = Object.keys(multMap);
    for (let i = 0; i < mKeys.length; i++) {
      const stat = mKeys[i];
      if (typeof out[stat] === 'number' && typeof multMap[stat] === 'number' && Number.isFinite(multMap[stat])) {
        out[stat] *= multMap[stat];
      }
    }
  }

  const keys = Object.keys(mod);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const val = mod[k];
    if (k === 'multipliers' || k === 'mult' || k === 'bonuses' || k === 'add') continue;
    if (k.length > 4 && k.endsWith('Mult')) {
      const stat = k.slice(0, -4);
      if (typeof out[stat] === 'number' && typeof val === 'number' && Number.isFinite(val)) {
        out[stat] *= val;
      }
    } else if (k.length > 10 && k.endsWith('Multiplier')) {
      const stat = k.slice(0, -10);
      if (typeof out[stat] === 'number' && typeof val === 'number' && Number.isFinite(val)) {
        out[stat] *= val;
      }
    }
  }

  const addMap = mod.bonuses || mod.add;
  if (addMap && typeof addMap === 'object') {
    const aKeys = Object.keys(addMap);
    for (let i = 0; i < aKeys.length; i++) {
      const stat = aKeys[i];
      if (typeof out[stat] === 'number' && typeof addMap[stat] === 'number' && Number.isFinite(addMap[stat])) {
        out[stat] += addMap[stat];
      }
    }
  }

  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const val = mod[k];
    if (k === 'multipliers' || k === 'mult' || k === 'bonuses' || k === 'add') continue;
    if (k.length > 3 && k.endsWith('Add')) {
      const stat = k.slice(0, -3);
      if (typeof out[stat] === 'number' && typeof val === 'number' && Number.isFinite(val)) {
        out[stat] += val;
      }
    } else if (k.length > 5 && k.endsWith('Bonus')) {
      const stat = k.slice(0, -5);
      if (typeof out[stat] === 'number' && typeof val === 'number' && Number.isFinite(val)) {
        out[stat] += val;
      }
    } else if (k === 'gearRatios' && Array.isArray(val) && val.length > 0) {
      out.gearRatios = val.slice();
    } else if (typeof out[k] === 'number' && typeof val === 'number' && Number.isFinite(val)) {
      out[k] = val;
    }
  }
}

/**
 * Combines base vehicle statistics with tuning multipliers and/or additive bonuses.
 * @param {object} [baseStats=BASE_CAR_STATS] - Base stats object (defaults to BASE_CAR_STATS).
 * @param {object | Array<object> | null} [modifiers] - Tuning modifiers object or array of modifiers.
 * @returns {object} New computed stats object with safe physical bounds.
 */
export function computeStats(baseStats = BASE_CAR_STATS, modifiers = null) {
  const out = cloneStats(baseStats);

  if (Array.isArray(modifiers)) {
    for (let i = 0; i < modifiers.length; i++) {
      applyModifierObject(out, modifiers[i]);
    }
  } else if (modifiers && typeof modifiers === 'object') {
    applyModifierObject(out, modifiers);
  }

  if (out.mass < 100) out.mass = 100;
  if (out.maxSpeed < 5) out.maxSpeed = 5;
  if (out.reverseMaxSpeed < 2) out.reverseMaxSpeed = 2;
  if (out.accelForce < 100) out.accelForce = 100;
  if (out.brakeForce < 100) out.brakeForce = 100;
  if (out.steerMaxAngle < 0.1) out.steerMaxAngle = 0.1;
  if (out.steerSpeed < 0.5) out.steerSpeed = 0.5;
  if (out.lateralGrip < 0.5) out.lateralGrip = 0.5;
  if (out.driftGrip < 0.2) out.driftGrip = 0.2;
  if (out.handbrakeGrip < 0.2) out.handbrakeGrip = 0.2;
  if (out.nitroMax < 0.1) out.nitroMax = 0.1;
  if (out.nitroDrainRate < 0.01) out.nitroDrainRate = 0.01;
  if (out.nitroRegenRate < 0) out.nitroRegenRate = 0;
  if (out.collisionRadius < 0.3) out.collisionRadius = 0.3;
  if (out.idleRpm < 300) out.idleRpm = 300;
  if (out.maxRpm < out.idleRpm + 500) out.maxRpm = out.idleRpm + 500;

  return out;
}
