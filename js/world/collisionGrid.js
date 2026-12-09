const KEY_OFFSET = 32768;
const KEY_STRIDE = 65536;
const DEFAULT_PERIMETER_LIMIT = 620;
const PERIMETER_THICKNESS = 10;

/**
 * Computes an allocation-free integer cell hash from 2D grid indices.
 * @param {number} ix
 * @param {number} iz
 * @returns {number}
 */
function encodeCellKey(ix, iz) {
  return (ix + KEY_OFFSET) * KEY_STRIDE + (iz + KEY_OFFSET);
}

/**
 * Normalizes a StaticCollider object so AABB bounds and circle radius are always valid.
 * @param {object} col
 * @returns {object}
 */
function normalizeCollider(col) {
  if (col.type === 'circle') {
    const r = col.radius > 0 ? col.radius : 1;
    if (col.minX === undefined) {
      col.minX = col.x - r;
      col.maxX = col.x + r;
      col.minZ = col.z - r;
      col.maxZ = col.z + r;
      col.halfW = r;
      col.halfD = r;
    }
    return col;
  }

  if (col.minX === undefined && col.halfW !== undefined) {
    col.minX = col.x - col.halfW;
    col.maxX = col.x + col.halfW;
    col.minZ = col.z - col.halfD;
    col.maxZ = col.z + col.halfD;
  } else if (col.x === undefined && col.minX !== undefined) {
    col.x = (col.minX + col.maxX) * 0.5;
    col.z = (col.minZ + col.maxZ) * 0.5;
    col.halfW = (col.maxX - col.minX) * 0.5;
    col.halfD = (col.maxZ - col.minZ) * 0.5;
  }
  return col;
}

/**
 * Creates a 2D spatial hash collision grid for static AABB and circle colliders.
 * queryColliders() executes with zero allocations and deduplicates multi-cell colliders.
 * @param {number} [cellSize=50] - Spatial grid cell width in meters (m).
 * @param {object} [options] - Optional configuration.
 * @param {boolean} [options.includePerimeterWalls=true] - Adds District 1 containment walls at +/-620 m.
 * @param {number} [options.perimeterLimit=620] - Outer District 1 wall inner face distance in meters (m).
 * @returns {{
 *   addChunkColliders: (key: string, list: Array<object>) => void,
 *   removeChunkColliders: (key: string) => void,
 *   addStaticCollider: (col: object) => void,
 *   addPerimeterWalls: (limit?: number) => void,
 *   clear: () => void,
 *   queryColliders: (x: number, z: number, radius: number, outArray: Array<object>) => number
 * }} CollisionGrid API.
 */
export function createCollisionGrid(cellSize = 50, options = {}) {
  const invCellSize = 1 / (cellSize > 0 ? cellSize : 50);
  const includePerimeter = options.includePerimeterWalls !== false;
  const perimeterLimit = options.perimeterLimit ?? DEFAULT_PERIMETER_LIMIT;

  /** @type {Map<number, Array<{ col: object, stamp: number, ix0: number, ix1: number, iz0: number, iz1: number }>>} */
  const cellMap = new Map();
  /** @type {Map<string, Array<{ col: object, stamp: number, ix0: number, ix1: number, iz0: number, iz1: number }>>} */
  const chunkEntries = new Map();
  /** @type {Array<{ col: object, stamp: number, ix0: number, ix1: number, iz0: number, iz1: number }>} */
  const staticEntries = [];

  let queryStamp = 0;

  /**
   * Inserts a normalized entry into all overlapping spatial grid cells.
   * @param {object} col
   * @returns {{ col: object, stamp: number, ix0: number, ix1: number, iz0: number, iz1: number }}
   */
  function insertEntry(col) {
    normalizeCollider(col);
    const ix0 = Math.floor(col.minX * invCellSize);
    const ix1 = Math.floor(col.maxX * invCellSize);
    const iz0 = Math.floor(col.minZ * invCellSize);
    const iz1 = Math.floor(col.maxZ * invCellSize);
    const entry = { col, stamp: 0, ix0, ix1, iz0, iz1 };

    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const key = encodeCellKey(ix, iz);
        let bucket = cellMap.get(key);
        if (!bucket) {
          bucket = [];
          cellMap.set(key, bucket);
        }
        bucket.push(entry);
      }
    }
    return entry;
  }

  /**
   * Removes an entry from all overlapping spatial grid cells via swap-and-pop.
   * @param {{ col: object, stamp: number, ix0: number, ix1: number, iz0: number, iz1: number }} entry
   */
  function removeEntryFromCells(entry) {
    for (let ix = entry.ix0; ix <= entry.ix1; ix++) {
      for (let iz = entry.iz0; iz <= entry.iz1; iz++) {
        const key = encodeCellKey(ix, iz);
        const bucket = cellMap.get(key);
        if (!bucket) continue;
        for (let i = bucket.length - 1; i >= 0; i--) {
          if (bucket[i] === entry) {
            const last = bucket.length - 1;
            if (i !== last) {
              bucket[i] = bucket[last];
            }
            bucket.pop();
            break;
          }
        }
      }
    }
  }

  /**
   * Registers a list of static colliders belonging to a specific chunk key.
   * Replaces existing colliders for the same key if already registered.
   * @param {string} key - Chunk identifier (e.g. '0,0').
   * @param {Array<object>} list - Colliders inside the chunk (coordinates in meters).
   */
  function addChunkColliders(key, list) {
    if (chunkEntries.has(key)) {
      removeChunkColliders(key);
    }
    if (!list || list.length === 0) return;

    const entries = new Array(list.length);
    for (let i = 0; i < list.length; i++) {
      entries[i] = insertEntry(list[i]);
    }
    chunkEntries.set(key, entries);
  }

  /**
   * Removes all colliders associated with a chunk key.
   * @param {string} key - Chunk identifier (e.g. '0,0').
   */
  function removeChunkColliders(key) {
    const entries = chunkEntries.get(key);
    if (!entries) return;
    for (let i = 0; i < entries.length; i++) {
      removeEntryFromCells(entries[i]);
    }
    chunkEntries.delete(key);
  }

  /**
   * Registers a permanent static collider (such as a district boundary wall or gate).
   * @param {object} col - StaticCollider definition in meters.
   */
  function addStaticCollider(col) {
    if (!col) return;
    staticEntries.push(insertEntry(col));
  }

  /**
   * Adds the 4 District 1 perimeter containment AABB walls at +/-limit meters (tag: 'gate').
   * @param {number} [limit=620] - Inner wall face distance from origin in meters (m).
   */
  function addPerimeterWalls(limit = DEFAULT_PERIMETER_LIMIT) {
    const outer = limit + PERIMETER_THICKNESS;
    const halfSpan = outer;
    const halfThick = PERIMETER_THICKNESS * 0.5;
    const mid = limit + halfThick;

    // North wall (z in [-outer, -limit])
    addStaticCollider({
      type: 'aabb',
      x: 0,
      z: -mid,
      minX: -outer,
      maxX: outer,
      minZ: -outer,
      maxZ: -limit,
      halfW: halfSpan,
      halfD: halfThick,
      radius: Math.hypot(halfSpan, halfThick),
      tag: 'gate',
    });
    // South wall (z in [limit, outer])
    addStaticCollider({
      type: 'aabb',
      x: 0,
      z: mid,
      minX: -outer,
      maxX: outer,
      minZ: limit,
      maxZ: outer,
      halfW: halfSpan,
      halfD: halfThick,
      radius: Math.hypot(halfSpan, halfThick),
      tag: 'gate',
    });
    // West wall (x in [-outer, -limit])
    addStaticCollider({
      type: 'aabb',
      x: -mid,
      z: 0,
      minX: -outer,
      maxX: -limit,
      minZ: -outer,
      maxZ: outer,
      halfW: halfThick,
      halfD: halfSpan,
      radius: Math.hypot(halfThick, halfSpan),
      tag: 'gate',
    });
    // East wall (x in [limit, outer])
    addStaticCollider({
      type: 'aabb',
      x: mid,
      z: 0,
      minX: limit,
      maxX: outer,
      minZ: -outer,
      maxZ: outer,
      halfW: halfThick,
      halfD: halfSpan,
      radius: Math.hypot(halfThick, halfSpan),
      tag: 'gate',
    });
  }

  /**
   * Clears all chunk and static colliders from the spatial grid.
   */
  function clear() {
    cellMap.clear();
    chunkEntries.clear();
    staticEntries.length = 0;
  }

  /**
   * Resets entry stamps if queryStamp overflows signed 32-bit int.
   */
  function resetAllStamps() {
    cellMap.forEach((bucket) => {
      for (let i = 0; i < bucket.length; i++) {
        bucket[i].stamp = 0;
      }
    });
    queryStamp = 1;
  }

  /**
   * Queries all static colliders intersecting circle (x, z, radius) with zero allocations.
   * Clears outArray.length = 0 before populating and deduplicates multi-cell colliders.
   * @param {number} x - Query center X in meters (m).
   * @param {number} z - Query center Z in meters (m).
   * @param {number} radius - Query radius in meters (m).
   * @param {Array<object>} outArray - Preallocated array receiving matching StaticCollider refs.
   * @returns {number} Number of unique colliders written to outArray.
   */
  function queryColliders(x, z, radius, outArray) {
    outArray.length = 0;
    const r = radius > 0 ? radius : 0;
    const rSq = r * r;

    queryStamp = (queryStamp + 1) | 0;
    if (queryStamp === 0) {
      resetAllStamps();
    }

    const ix0 = Math.floor((x - r) * invCellSize);
    const ix1 = Math.floor((x + r) * invCellSize);
    const iz0 = Math.floor((z - r) * invCellSize);
    const iz1 = Math.floor((z + r) * invCellSize);

    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const bucket = cellMap.get(encodeCellKey(ix, iz));
        if (!bucket) continue;

        for (let i = 0; i < bucket.length; i++) {
          const entry = bucket[i];
          if (entry.stamp === queryStamp) continue;
          entry.stamp = queryStamp;

          const col = entry.col;
          if (col.type === 'circle') {
            const dx = x - col.x;
            const dz = z - col.z;
            const rSum = r + col.radius;
            if (dx * dx + dz * dz <= rSum * rSum) {
              outArray.push(col);
            }
          } else {
            const cx = x < col.minX ? col.minX : x > col.maxX ? col.maxX : x;
            const cz = z < col.minZ ? col.minZ : z > col.maxZ ? col.maxZ : z;
            const dx = x - cx;
            const dz = z - cz;
            if (dx * dx + dz * dz <= rSq) {
              outArray.push(col);
            }
          }
        }
      }
    }

    return outArray.length;
  }

  if (includePerimeter) {
    addPerimeterWalls(perimeterLimit);
  }

  return {
    addChunkColliders,
    removeChunkColliders,
    addStaticCollider,
    addPerimeterWalls,
    clear,
    queryColliders,
  };
}
