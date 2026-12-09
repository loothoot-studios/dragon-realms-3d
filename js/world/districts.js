import { deepFreeze } from '../core/config.js';

/**
 * Frozen catalog of Midnight Districts urban zones (Hito 1: District 1 active;
 * Hito 4 metadata ready for Districts 2 and 3).
 * Spatial bounds in meters (m).
 */
export const DISTRICTS = deepFreeze({
  district_1: {
    id: 'district_1',
    name: 'Distrito 1 — Neon Core',
    bounds: { minX: -600, maxX: 600, minZ: -600, maxZ: 600 },
    palette: {
      primary: 0x00f0ff,
      secondary: 0xff007f,
      accent: 0xffaa00,
      highlight: 0x66ff33,
      colors: [0x00f0ff, 0xff007f, 0xffaa00, 0x66ff33],
      buildingTints: [0x6c7ea6, 0x5c6684, 0x537c8e, 0x765c8a],
    },
    buildingHeightRange: { min: 18, max: 65 },
    density: 0.85,
    style: 'neon_core',
    unlockedByDefault: true,
    requiredRep: 0,
  },
  district_2: {
    id: 'district_2',
    name: 'Distrito 2 — Puerto Industrial',
    bounds: { minX: 650, maxX: 1650, minZ: -650, maxZ: 650 },
    palette: {
      primary: 0xffaa00,
      secondary: 0x00d4ff,
      accent: 0xff5500,
      highlight: 0x99ff33,
      colors: [0xffaa00, 0x00d4ff, 0xff5500, 0x99ff33],
      buildingTints: [0x63666e, 0x736252, 0x4f616e, 0x595e66],
    },
    buildingHeightRange: { min: 10, max: 36 },
    density: 0.65,
    style: 'industrial_port',
    unlockedByDefault: false,
    requiredRep: 500,
  },
  district_3: {
    id: 'district_3',
    name: 'Distrito 3 — Skyway Downtown',
    bounds: { minX: -650, maxX: 650, minZ: -1650, maxZ: -650 },
    palette: {
      primary: 0xff007f,
      secondary: 0x66ff33,
      accent: 0x00f0ff,
      highlight: 0xd066ff,
      colors: [0xff007f, 0x66ff33, 0x00f0ff, 0xd066ff],
      buildingTints: [0x7482a8, 0x647094, 0x826896, 0x567a94],
    },
    buildingHeightRange: { min: 32, max: 110 },
    density: 0.95,
    style: 'skyway_downtown',
    unlockedByDefault: false,
    requiredRep: 1500,
  },
});

const D1_EXTENT_MARGIN = 649;

/**
 * Resolves the district identifier at world coordinates (x, z) in meters.
 * @param {number} x - World X coordinate in meters (m).
 * @param {number} z - World Z coordinate in meters (m).
 * @returns {string} District identifier (e.g. 'district_1').
 */
export function getDistrictAt(x, z) {
  const b2 = DISTRICTS.district_2.bounds;
  if (x >= b2.minX && x <= b2.maxX && z >= b2.minZ && z <= b2.maxZ) {
    return 'district_2';
  }
  const b3 = DISTRICTS.district_3.bounds;
  if (x >= b3.minX && x <= b3.maxX && z >= b3.minZ && z <= b3.maxZ) {
    return 'district_3';
  }
  if (
    x >= -D1_EXTENT_MARGIN &&
    x <= D1_EXTENT_MARGIN &&
    z >= -D1_EXTENT_MARGIN &&
    z <= D1_EXTENT_MARGIN
  ) {
    return 'district_1';
  }
  return 'district_1';
}

/**
 * Returns immutable metadata for the requested district identifier.
 * @param {string} districtId - District identifier key.
 * @returns {object | null} Frozen district metadata object, or null if unknown.
 */
export function getDistrictInfo(districtId) {
  if (typeof districtId !== 'string') return null;
  if (Object.prototype.hasOwnProperty.call(DISTRICTS, districtId)) {
    return DISTRICTS[districtId];
  }
  return null;
}
