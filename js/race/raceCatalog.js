/**
 * Frozen catalog of urban street races and AI rival driver presets for District 1.
 * All coordinates sit strictly on valid District 1 avenues (multiples of 200 m in [-600, 600]).
 * Units: positions/distances/radii in meters (m), headings in radians (rad), currency in $.
 */

import { deepFreeze } from '../core/config.js';

const NORTH = 0; // -Z
const SOUTH = Math.PI; // +Z
const EAST = -Math.PI / 2; // +X
const WEST = Math.PI / 2; // -X

/**
 * Frozen catalog of AI rival racer presets (urban nicknames, distinct neon colors, and visuals).
 */
export const RIVAL_PRESETS = deepFreeze([
  {
    id: 'rival_kairo',
    name: 'Kairo «Vórtex»',
    colorHex: '#ff2bd6',
    difficulty: 0.55,
    stats: {
      maxSpeedMult: 0.99,
      accelForceMult: 1.02,
      lateralGripMult: 1.03,
    },
    visual: {
      bodyColor: 0x240b36,
      accentColor: 0xff2bd6,
      rimStyle: 'sport_5',
      spoilerLevel: 2,
      bodyKitLevel: 1,
      vinylId: 'neon_stripe',
      underglowColor: 0xff2bd6,
    },
  },
  {
    id: 'rival_valeria',
    name: 'Valeria «Cobalto»',
    colorHex: '#ff8c00',
    difficulty: 0.62,
    stats: {
      maxSpeedMult: 1.01,
      accelForceMult: 1.01,
      lateralGripMult: 1.04,
    },
    visual: {
      bodyColor: 0xff6a00,
      accentColor: 0x111522,
      rimStyle: 'mesh_8',
      spoilerLevel: 1,
      bodyKitLevel: 2,
      vinylId: 'twin_stripe',
      underglowColor: 0xff8c00,
    },
  },
  {
    id: 'rival_tomas',
    name: 'Tomás «Ácido»',
    colorHex: '#39ff14',
    difficulty: 0.5,
    stats: {
      maxSpeedMult: 0.98,
      accelForceMult: 1.03,
      driftGripMult: 1.05,
    },
    visual: {
      bodyColor: 0x132a18,
      accentColor: 0x39ff14,
      rimStyle: 'deep_6',
      spoilerLevel: 2,
      bodyKitLevel: 1,
      vinylId: 'side_slash',
      underglowColor: 0x39ff14,
    },
  },
  {
    id: 'rival_nyx',
    name: 'Nyx «Centella»',
    colorHex: '#ffe600',
    difficulty: 0.72,
    stats: {
      maxSpeedMult: 1.02,
      accelForceMult: 1.04,
      lateralGripMult: 1.05,
    },
    visual: {
      bodyColor: 0xffcc00,
      accentColor: 0x141824,
      rimStyle: 'sport_5',
      spoilerLevel: 2,
      bodyKitLevel: 2,
      vinylId: 'twin_stripe',
      underglowColor: 0xffe600,
    },
  },
  {
    id: 'rival_dante',
    name: 'Dante «Espectro»',
    colorHex: '#ff3355',
    difficulty: 0.78,
    stats: {
      maxSpeedMult: 1.03,
      accelForceMult: 1.05,
      lateralGripMult: 1.04,
    },
    visual: {
      bodyColor: 0x990f2b,
      accentColor: 0xff3355,
      rimStyle: 'deep_6',
      spoilerLevel: 2,
      bodyKitLevel: 2,
      vinylId: 'neon_stripe',
      underglowColor: 0xff3355,
    },
  },
  {
    id: 'rival_sora',
    name: 'Sora «Cero»',
    colorHex: '#7b61ff',
    difficulty: 0.85,
    stats: {
      maxSpeedMult: 1.04,
      accelForceMult: 1.05,
      lateralGripMult: 1.06,
    },
    visual: {
      bodyColor: 0x1c1642,
      accentColor: 0x7b61ff,
      rimStyle: 'mesh_8',
      spoilerLevel: 2,
      bodyKitLevel: 2,
      vinylId: 'side_slash',
      underglowColor: 0x7b61ff,
    },
  },
]);

/**
 * Frozen catalog of all 8 race events in District 1:
 * - 4 starter events (requiredRep: 0) covering circuit, sprint, drift, and drag.
 * - 4 unlockable advanced events (requiredRep: 250..900) covering all 4 disciplines.
 */
export const RACE_CATALOG = deepFreeze([
  // 1. Starter Circuit (immediately north of player spawn at (0, -200))
  {
    id: 'circuit_neon_loop',
    title: 'Circuito Bulevar Neón',
    type: 'circuit',
    districtId: 'district_1',
    description: 'Anillo rápido de dos vueltas alrededor de las torres financieras del centro.',
    laps: 2,
    distance: 1600,
    requiredRep: 0,
    rewardMoney: 1200,
    rewardRep: 180,
    targetDriftScore: 0,
    rivalCount: 3,
    rivalDifficulty: 0.42,
    startBeacon: { x: 0, z: -200, heading: NORTH },
    checkpoints: [
      { x: 0, z: -400, heading: EAST, radius: 14, isFinish: false },
      { x: 200, z: -400, heading: SOUTH, radius: 14, isFinish: false },
      { x: 200, z: -200, heading: SOUTH, radius: 13, isFinish: false },
      { x: 200, z: 0, heading: WEST, radius: 14, isFinish: false },
      { x: 0, z: 0, heading: NORTH, radius: 14, isFinish: false },
      { x: 0, z: -200, heading: NORTH, radius: 14, isFinish: true },
    ],
  },

  // 2. Starter Sprint (just east of center at (200, 0))
  {
    id: 'sprint_midtown_dash',
    title: 'Sprint Avenida Central',
    type: 'sprint',
    districtId: 'district_1',
    description: ' Tramo punto a punto de alta velocidad cruzando el corazón nocturno del distrito.',
    laps: 1,
    distance: 1600,
    requiredRep: 0,
    rewardMoney: 1100,
    rewardRep: 160,
    targetDriftScore: 0,
    rivalCount: 3,
    rivalDifficulty: 0.45,
    startBeacon: { x: 200, z: 0, heading: EAST },
    checkpoints: [
      { x: 400, z: 0, heading: NORTH, radius: 14, isFinish: false },
      { x: 400, z: -200, heading: NORTH, radius: 13, isFinish: false },
      { x: 400, z: -400, heading: WEST, radius: 14, isFinish: false },
      { x: 200, z: -400, heading: WEST, radius: 13, isFinish: false },
      { x: 0, z: -400, heading: WEST, radius: 13, isFinish: false },
      { x: -200, z: -400, heading: SOUTH, radius: 14, isFinish: false },
      { x: -200, z: -200, heading: WEST, radius: 14, isFinish: false },
      { x: -400, z: -200, heading: WEST, radius: 15, isFinish: true },
    ],
  },

  // 3. Starter Drift (just west of center at (-200, 0))
  {
    id: 'drift_plaza_squares',
    title: 'Drift Esquinas de Cobalto',
    type: 'drift',
    districtId: 'district_1',
    description: 'Encadena derrapes de 90° entre las manzanas iluminadas sin rozar los muros.',
    laps: 2,
    distance: 1600,
    requiredRep: 0,
    rewardMoney: 1250,
    rewardRep: 190,
    targetDriftScore: 3500,
    rivalCount: 3,
    rivalDifficulty: 0.45,
    startBeacon: { x: -200, z: 0, heading: SOUTH },
    checkpoints: [
      { x: -200, z: 200, heading: WEST, radius: 14, isFinish: false },
      { x: -400, z: 200, heading: NORTH, radius: 14, isFinish: false },
      { x: -400, z: 0, heading: NORTH, radius: 13, isFinish: false },
      { x: -400, z: -200, heading: EAST, radius: 14, isFinish: false },
      { x: -200, z: -200, heading: SOUTH, radius: 14, isFinish: false },
      { x: -200, z: 0, heading: SOUTH, radius: 14, isFinish: true },
    ],
  },

  // 4. Starter Drag (1000 m pure straight along x = 0 from z = 400 to z = -600)
  {
    id: 'drag_central_strip',
    title: 'Drag Recta de Medianoche',
    type: 'drag',
    districtId: 'district_1',
    description: 'Duelo de aceleración pura y cambio manual durante 1000 m por el eje central.',
    laps: 1,
    distance: 1000,
    requiredRep: 0,
    rewardMoney: 1000,
    rewardRep: 150,
    targetDriftScore: 0,
    rivalCount: 1,
    rivalDifficulty: 0.48,
    startBeacon: { x: 0, z: 400, heading: NORTH },
    checkpoints: [
      { x: 0, z: 200, heading: NORTH, radius: 14, isFinish: false },
      { x: 0, z: 0, heading: NORTH, radius: 14, isFinish: false },
      { x: 0, z: -200, heading: NORTH, radius: 14, isFinish: false },
      { x: 0, z: -400, heading: NORTH, radius: 14, isFinish: false },
      { x: 0, z: -600, heading: NORTH, radius: 15, isFinish: true },
    ],
  },

  // 5. Unlockable Sprint (requiredRep: 250)
  {
    id: 'sprint_harbor_express',
    title: 'Sprint Expreso Nocturno',
    type: 'sprint',
    districtId: 'district_1',
    description: 'Ruta larga de costa a norte con rectas para vaciar el nitro y frenadas límite.',
    laps: 1,
    distance: 2200,
    requiredRep: 250,
    rewardMoney: 1800,
    rewardRep: 260,
    targetDriftScore: 0,
    rivalCount: 4,
    rivalDifficulty: 0.62,
    startBeacon: { x: -400, z: 400, heading: EAST },
    checkpoints: [
      { x: -200, z: 400, heading: EAST, radius: 13, isFinish: false },
      { x: 0, z: 400, heading: EAST, radius: 13, isFinish: false },
      { x: 200, z: 400, heading: EAST, radius: 13, isFinish: false },
      { x: 400, z: 400, heading: NORTH, radius: 14, isFinish: false },
      { x: 400, z: 200, heading: EAST, radius: 14, isFinish: false },
      { x: 600, z: 200, heading: NORTH, radius: 14, isFinish: false },
      { x: 600, z: 0, heading: NORTH, radius: 13, isFinish: false },
      { x: 600, z: -200, heading: NORTH, radius: 13, isFinish: false },
      { x: 600, z: -400, heading: WEST, radius: 14, isFinish: false },
      { x: 400, z: -400, heading: NORTH, radius: 14, isFinish: false },
      { x: 400, z: -600, heading: NORTH, radius: 15, isFinish: true },
    ],
  },

  // 6. Unlockable Drift (requiredRep: 450)
  {
    id: 'drift_cyber_alley',
    title: 'Drift Laberinto Magenta',
    type: 'drift',
    districtId: 'district_1',
    description: 'Trazado técnico en escalera ideal para mantener el multiplicador x5 vivo.',
    laps: 2,
    distance: 2400,
    requiredRep: 450,
    rewardMoney: 2100,
    rewardRep: 300,
    targetDriftScore: 6500,
    rivalCount: 4,
    rivalDifficulty: 0.68,
    startBeacon: { x: 200, z: 200, heading: EAST },
    checkpoints: [
      { x: 400, z: 200, heading: SOUTH, radius: 14, isFinish: false },
      { x: 400, z: 400, heading: WEST, radius: 14, isFinish: false },
      { x: 200, z: 400, heading: SOUTH, radius: 14, isFinish: false },
      { x: 200, z: 600, heading: WEST, radius: 14, isFinish: false },
      { x: 0, z: 600, heading: NORTH, radius: 14, isFinish: false },
      { x: 0, z: 400, heading: NORTH, radius: 13, isFinish: false },
      { x: 0, z: 200, heading: EAST, radius: 14, isFinish: false },
      { x: 200, z: 200, heading: EAST, radius: 14, isFinish: true },
    ],
  },

  // 7. Unlockable Drag (requiredRep: 650, 1000 m straight along z = 200 from x = -400 to x = 600)
  {
    id: 'drag_south_avenue',
    title: 'Drag Cuarto de Milla Sur',
    type: 'drag',
    districtId: 'district_1',
    description: 'Avenida sur despejada: clava la salida en zona verde y cada cambio a 7000 RPM.',
    laps: 1,
    distance: 1000,
    requiredRep: 650,
    rewardMoney: 2300,
    rewardRep: 320,
    targetDriftScore: 0,
    rivalCount: 1,
    rivalDifficulty: 0.76,
    startBeacon: { x: -400, z: 200, heading: EAST },
    checkpoints: [
      { x: -200, z: 200, heading: EAST, radius: 14, isFinish: false },
      { x: 0, z: 200, heading: EAST, radius: 14, isFinish: false },
      { x: 200, z: 200, heading: EAST, radius: 14, isFinish: false },
      { x: 400, z: 200, heading: EAST, radius: 14, isFinish: false },
      { x: 600, z: 200, heading: EAST, radius: 15, isFinish: true },
    ],
  },

  // 8. Unlockable Grand Circuit (requiredRep: 900)
  {
    id: 'circuit_grand_perimeter',
    title: 'Gran Circuito Distrito 1',
    type: 'circuit',
    districtId: 'district_1',
    description: 'El evento reina del Distrito 1: tres vueltas a fondo por el anillo exterior.',
    laps: 3,
    distance: 4800,
    requiredRep: 900,
    rewardMoney: 3200,
    rewardRep: 450,
    targetDriftScore: 0,
    rivalCount: 4,
    rivalDifficulty: 0.84,
    startBeacon: { x: 400, z: -200, heading: NORTH },
    checkpoints: [
      { x: 400, z: -400, heading: WEST, radius: 14, isFinish: false },
      { x: 200, z: -400, heading: WEST, radius: 13, isFinish: false },
      { x: 0, z: -400, heading: WEST, radius: 13, isFinish: false },
      { x: -200, z: -400, heading: WEST, radius: 13, isFinish: false },
      { x: -400, z: -400, heading: SOUTH, radius: 14, isFinish: false },
      { x: -400, z: -200, heading: SOUTH, radius: 13, isFinish: false },
      { x: -400, z: 0, heading: SOUTH, radius: 13, isFinish: false },
      { x: -400, z: 200, heading: SOUTH, radius: 13, isFinish: false },
      { x: -400, z: 400, heading: EAST, radius: 14, isFinish: false },
      { x: -200, z: 400, heading: EAST, radius: 13, isFinish: false },
      { x: 0, z: 400, heading: EAST, radius: 13, isFinish: false },
      { x: 200, z: 400, heading: EAST, radius: 13, isFinish: false },
      { x: 400, z: 400, heading: NORTH, radius: 14, isFinish: false },
      { x: 400, z: 200, heading: NORTH, radius: 13, isFinish: false },
      { x: 400, z: 0, heading: NORTH, radius: 13, isFinish: false },
      { x: 400, z: -200, heading: NORTH, radius: 15, isFinish: true },
    ],
  },
]);

/**
 * Looks up a race definition by its unique identifier.
 * @param {string} id - Race identifier (e.g. 'circuit_neon_loop').
 * @returns {object | null} Frozen RaceDefinition or null if not found.
 */
export function getRaceById(id) {
  if (!id) return null;
  for (let i = 0; i < RACE_CATALOG.length; i++) {
    if (RACE_CATALOG[i].id === id) {
      return RACE_CATALOG[i];
    }
  }
  return null;
}

/**
 * Filters race definitions belonging to a specific district.
 * @param {string} districtId - District identifier (e.g. 'district_1').
 * @returns {Array<object>} Array of matching frozen RaceDefinition objects.
 */
export function getRacesByDistrict(districtId) {
  const result = [];
  for (let i = 0; i < RACE_CATALOG.length; i++) {
    if (RACE_CATALOG[i].districtId === districtId) {
      result.push(RACE_CATALOG[i]);
    }
  }
  return result;
}
