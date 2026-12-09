import { CONFIG } from '../core/config.js';
import { getDistrictAt } from './districts.js';

const DEFAULT_SPEED_LIMIT = 28; // m/s (~100 km/h urban avenue)

/**
 * Clamps a numeric value to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Creates the connected urban road network for District 1 (pure JS, no Three.js).
 * Streets sit on x = k * BLOCK_SIZE and z = m * BLOCK_SIZE for k, m in [-3..3].
 * @param {object} [config=CONFIG] - Global configuration object (distances in meters).
 * @returns {{
 *   nearestRoad: (x: number, z: number, out?: object) => {
 *     nodeId: string, edgeId: string, x: number, z: number,
 *     dirX: number, dirZ: number, dist: number, roadWidth: number
 *   },
 *   getLanePath: (fromId: string, toId: string, outPoints?: Array<object>) => Array<{
 *     x: number, z: number, width: number, speedLimit: number
 *   }>,
 *   getGraph: () => { nodes: Array<object>, edges: Array<object> },
 *   getSpawnPoint: () => { x: number, y: number, z: number, heading: number }
 * }} RoadNetwork API.
 */
export function createRoadNetwork(config = CONFIG) {
  const worldCfg = (config && config.WORLD) || CONFIG.WORLD;
  const BLOCK_SIZE = worldCfg.BLOCK_SIZE ?? 200;
  const ROAD_WIDTH = worldCfg.ROAD_WIDTH ?? 14;
  const EXTENT = worldCfg.DISTRICT_1_EXTENT ?? 600;
  const gridHalf = Math.max(1, Math.round(EXTENT / BLOCK_SIZE));
  const gridSpan = gridHalf * 2 + 1;
  const maxCoord = gridHalf * BLOCK_SIZE;
  const laneOffset = ROAD_WIDTH * 0.25;

  /** @type {Array<{ id: string, x: number, z: number, kx: number, mz: number, districtId: string }>} */
  const nodes = [];
  /** @type {Array<{ id: string, from: string, to: string, width: number, lanes: number, districtId: string }>} */
  const edges = [];

  /** @type {Map<string, { id: string, x: number, z: number, kx: number, mz: number, districtId: string }>} */
  const nodeById = new Map();
  /** @type {Array<string>} */
  const nodeIdsByGrid = new Array(gridSpan * gridSpan);
  /** @type {Array<string>} */
  const horizEdgeIds = new Array(gridSpan * (gridSpan - 1));
  /** @type {Array<string>} */
  const vertEdgeIds = new Array((gridSpan - 1) * gridSpan);

  // Build 7x7 intersection nodes for k, m in [-gridHalf..gridHalf]
  for (let mz = -gridHalf; mz <= gridHalf; mz++) {
    for (let kx = -gridHalf; kx <= gridHalf; kx++) {
      const id = `n_${kx}_${mz}`;
      const x = kx * BLOCK_SIZE;
      const z = mz * BLOCK_SIZE;
      const node = {
        id,
        x,
        z,
        kx,
        mz,
        districtId: getDistrictAt(x, z),
      };
      nodes.push(node);
      nodeById.set(id, node);
      const gi = (mz + gridHalf) * gridSpan + (kx + gridHalf);
      nodeIdsByGrid[gi] = id;
    }
  }

  // Build horizontal street edges (along +X)
  for (let mz = -gridHalf; mz <= gridHalf; mz++) {
    for (let kx = -gridHalf; kx < gridHalf; kx++) {
      const fromId = nodeIdsByGrid[(mz + gridHalf) * gridSpan + (kx + gridHalf)];
      const toId = nodeIdsByGrid[(mz + gridHalf) * gridSpan + (kx + 1 + gridHalf)];
      const id = `eh_${kx}_${mz}`;
      const midX = (kx + 0.5) * BLOCK_SIZE;
      const midZ = mz * BLOCK_SIZE;
      edges.push({
        id,
        from: fromId,
        to: toId,
        width: ROAD_WIDTH,
        lanes: 2,
        districtId: getDistrictAt(midX, midZ),
      });
      horizEdgeIds[(mz + gridHalf) * (gridSpan - 1) + (kx + gridHalf)] = id;
    }
  }

  // Build vertical street edges (along +Z)
  for (let mz = -gridHalf; mz < gridHalf; mz++) {
    for (let kx = -gridHalf; kx <= gridHalf; kx++) {
      const fromId = nodeIdsByGrid[(mz + gridHalf) * gridSpan + (kx + gridHalf)];
      const toId = nodeIdsByGrid[(mz + 1 + gridHalf) * gridSpan + (kx + gridHalf)];
      const id = `ev_${kx}_${mz}`;
      const midX = kx * BLOCK_SIZE;
      const midZ = (mz + 0.5) * BLOCK_SIZE;
      edges.push({
        id,
        from: fromId,
        to: toId,
        width: ROAD_WIDTH,
        lanes: 2,
        districtId: getDistrictAt(midX, midZ),
      });
      vertEdgeIds[(mz + gridHalf) * gridSpan + (kx + gridHalf)] = id;
    }
  }

  const graph = { nodes, edges };

  /**
   * Finds the nearest road point, segment, and node in O(1) time.
   * @param {number} x - World X coordinate in meters (m).
   * @param {number} z - World Z coordinate in meters (m).
   * @param {object} [out] - Optional reusable output object for zero-allocation queries.
   * @returns {{
   *   nodeId: string,
   *   edgeId: string,
   *   x: number,
   *   z: number,
   *   dirX: number,
   *   dirZ: number,
   *   dist: number,
   *   roadWidth: number
   * }} Nearest road projection.
   */
  function nearestRoad(x, z, out) {
    const kxNear = clamp(Math.round(x / BLOCK_SIZE), -gridHalf, gridHalf) || 0;
    const mzNear = clamp(Math.round(z / BLOCK_SIZE), -gridHalf, gridHalf) || 0;

    // Candidate 1: nearest N-S road (x = kxNear * BLOCK_SIZE)
    const vx = kxNear * BLOCK_SIZE;
    const vz = clamp(z, -maxCoord, maxCoord);
    const vdx = x - vx;
    const vdz = z - vz;
    const vDistSq = vdx * vdx + vdz * vdz;

    // Candidate 2: nearest E-W road (z = mzNear * BLOCK_SIZE)
    const hx = clamp(x, -maxCoord, maxCoord);
    const hz = mzNear * BLOCK_SIZE;
    const hdx = x - hx;
    const hdz = z - hz;
    const hDistSq = hdx * hdx + hdz * hdz;

    const nearestNodeId = nodeIdsByGrid[(mzNear + gridHalf) * gridSpan + (kxNear + gridHalf)];
    const target = out || {
      nodeId: '',
      edgeId: '',
      x: 0,
      z: 0,
      dirX: 0,
      dirZ: -1,
      dist: 0,
      roadWidth: ROAD_WIDTH,
    };

    if (vDistSq <= hDistSq) {
      const segMz = clamp(Math.floor(vz / BLOCK_SIZE), -gridHalf, gridHalf - 1);
      target.nodeId = nearestNodeId;
      target.edgeId = vertEdgeIds[(segMz + gridHalf) * gridSpan + (kxNear + gridHalf)];
      target.x = vx;
      target.z = vz;
      target.dirX = 0;
      target.dirZ = -1;
      target.dist = Math.sqrt(vDistSq);
      target.roadWidth = ROAD_WIDTH;
    } else {
      const segKx = clamp(Math.floor(hx / BLOCK_SIZE), -gridHalf, gridHalf - 1);
      target.nodeId = nearestNodeId;
      target.edgeId = horizEdgeIds[(mzNear + gridHalf) * (gridSpan - 1) + (segKx + gridHalf)];
      target.x = hx;
      target.z = hz;
      target.dirX = 1;
      target.dirZ = 0;
      target.dist = Math.sqrt(hDistSq);
      target.roadWidth = ROAD_WIDTH;
    }

    return target;
  }

  /**
   * Appends a single lane waypoint into outPoints, reusing objects if present.
   * @param {Array<object>} outPoints
   * @param {number} idx
   * @param {number} x
   * @param {number} z
   */
  function writeWaypoint(outPoints, idx, x, z) {
    if (idx < outPoints.length && outPoints[idx]) {
      outPoints[idx].x = x;
      outPoints[idx].z = z;
      outPoints[idx].width = ROAD_WIDTH;
      outPoints[idx].speedLimit = DEFAULT_SPEED_LIMIT;
    } else {
      outPoints.push({
        x,
        z,
        width: ROAD_WIDTH,
        speedLimit: DEFAULT_SPEED_LIMIT,
      });
    }
  }

  /**
   * Generates a right-hand traffic lane path between two intersection nodes.
   * Supports adjacent nodes as well as multi-hop routes across the grid.
   * @param {string} fromId - Starting node ID.
   * @param {string} toId - Destination node ID.
   * @param {Array<object>} [outPoints] - Optional array reused for waypoints.
   * @returns {Array<{ x: number, z: number, width: number, speedLimit: number }>} Waypoints in meters.
   */
  function getLanePath(fromId, toId, outPoints) {
    const result = outPoints || [];
    const fromNode = nodeById.get(fromId);
    const toNode = nodeById.get(toId);
    if (!fromNode || !toNode) {
      result.length = 0;
      return result;
    }

    if (fromId === toId) {
      writeWaypoint(result, 0, fromNode.x, fromNode.z);
      result.length = 1;
      return result;
    }

    let writeIdx = 0;
    let curKx = fromNode.kx;
    let curMz = fromNode.mz;
    const targetKx = toNode.kx;
    const targetMz = toNode.mz;

    // Step along X segments first, then Z segments (Manhattan grid path)
    if (curKx !== targetKx) {
      const stepX = targetKx > curKx ? 1 : -1;
      // Right-hand side when moving along (+stepX, 0): right = (0, stepX)
      const offZ = stepX * laneOffset;
      const startX = curKx * BLOCK_SIZE;
      const startZ = curMz * BLOCK_SIZE + offZ;
      writeWaypoint(result, writeIdx++, startX, startZ);

      while (curKx !== targetKx) {
        const nextKx = curKx + stepX;
        const midX = (curKx + 0.5 * stepX) * BLOCK_SIZE;
        writeWaypoint(result, writeIdx++, midX, startZ);
        writeWaypoint(result, writeIdx++, nextKx * BLOCK_SIZE, startZ);
        curKx = nextKx;
      }
    }

    if (curMz !== targetMz) {
      const stepZ = targetMz > curMz ? 1 : -1;
      // Right-hand side when moving along (0, stepZ): right = (-stepZ, 0)
      const offX = -stepZ * laneOffset;
      const startX = curKx * BLOCK_SIZE + offX;
      if (writeIdx === 0) {
        writeWaypoint(result, writeIdx++, startX, curMz * BLOCK_SIZE);
      }

      while (curMz !== targetMz) {
        const nextMz = curMz + stepZ;
        const midZ = (curMz + 0.5 * stepZ) * BLOCK_SIZE;
        writeWaypoint(result, writeIdx++, startX, midZ);
        writeWaypoint(result, writeIdx++, startX, nextMz * BLOCK_SIZE);
        curMz = nextMz;
      }
    }

    result.length = writeIdx;
    return result;
  }

  /**
   * Returns the road graph { nodes, edges }.
   * @returns {{ nodes: Array<object>, edges: Array<object> }}
   */
  function getGraph() {
    return graph;
  }

  /**
   * Returns a safe, unobstructed road spawn position in District 1.
   * @returns {{ x: number, y: number, z: number, heading: number }} Position in meters, heading in radians.
   */
  function getSpawnPoint() {
    return { x: 0, y: 0, z: -40, heading: 0 };
  }

  return {
    nearestRoad,
    getLanePath,
    getGraph,
    getSpawnPoint,
  };
}
