/**
 * Grid-aware street racing line builder for AI rivals.
 * Expands race checkpoints into axis-aligned street waypoints on the 200 m urban grid
 * so AI vehicles never cut across city building blocks, and precomputes corner angles
 * and braking lookahead distances.
 * Units: meters (m), radians (rad).
 */

import { CONFIG } from '../core/config.js';

const ALIGN_EPS = 6;
const MAX_SEGMENT_STEP = 110;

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
 * Checks whether a coordinate lies close to a grid street centerline (`k * blockSize`).
 * @param {number} coord - World X or Z coordinate (m).
 * @param {number} blockSize - Grid block spacing (m).
 * @returns {boolean}
 */
function isOnGridLine(coord, blockSize) {
  const nearest = Math.round(coord / blockSize) * blockSize;
  return Math.abs(coord - nearest) <= ALIGN_EPS;
}

/**
 * Picks an intermediate L-corner intersection node on the urban grid between A and B
 * so the path strictly follows orthogonal streets without cutting across buildings.
 * @param {{ x: number, z: number, heading?: number }} a - Start point.
 * @param {{ x: number, z: number }} b - End point.
 * @param {number} blockSize - Grid block spacing (m).
 * @returns {{ x: number, z: number }} Corner node coordinates (m).
 */
function pickStreetCorner(a, b, blockSize) {
  // Option 1: travel along Z first to (a.x, b.z), then along X to (b.x, b.z)
  const c1x = Math.round(a.x / blockSize) * blockSize;
  const c1z = Math.round(b.z / blockSize) * blockSize;
  const c1Valid = isOnGridLine(a.x, blockSize) && isOnGridLine(b.z, blockSize);

  // Option 2: travel along X first to (b.x, a.z), then along Z to (b.x, b.z)
  const c2x = Math.round(b.x / blockSize) * blockSize;
  const c2z = Math.round(a.z / blockSize) * blockSize;
  const c2Valid = isOnGridLine(b.x, blockSize) && isOnGridLine(a.z, blockSize);

  if (typeof a.heading === 'number') {
    const fx = -Math.sin(a.heading);
    const fz = -Math.cos(a.heading);
    const preferZFirst = Math.abs(fz) >= Math.abs(fx);
    if (preferZFirst && c1Valid) {
      return { x: c1x, z: c1z };
    }
    if (!preferZFirst && c2Valid) {
      return { x: c2x, z: c2z };
    }
  }

  if (c1Valid && !c2Valid) {
    return { x: c1x, z: c1z };
  }
  if (c2Valid && !c1Valid) {
    return { x: c2x, z: c2z };
  }
  return { x: a.x, z: b.z };
}

/**
 * Appends subdivided points along a straight street segment (from -> to) into `rawNodes`.
 * @param {Array<{ x: number, z: number, checkpointIndex: number }>} rawNodes
 * @param {number} fromX - Segment start X (m).
 * @param {number} fromZ - Segment start Z (m).
 * @param {number} toX - Segment end X (m).
 * @param {number} toZ - Segment end Z (m).
 * @param {number} checkpointIndex - Associated checkpoint index or -1 for intermediate nodes.
 */
function appendStraightSegment(rawNodes, fromX, fromZ, toX, toZ, checkpointIndex) {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const dist = Math.hypot(dx, dz);
  if (dist < 1) {
    if (rawNodes.length === 0) {
      rawNodes.push({ x: toX, z: toZ, checkpointIndex });
    } else if (checkpointIndex >= 0) {
      rawNodes[rawNodes.length - 1].checkpointIndex = checkpointIndex;
    }
    return;
  }

  const steps = Math.max(1, Math.ceil(dist / MAX_SEGMENT_STEP));
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    rawNodes.push({
      x: fromX + dx * t,
      z: fromZ + dz * t,
      checkpointIndex: s === steps ? checkpointIndex : -1,
    });
  }
}

/**
 * Connects point A to point B strictly along orthogonal streets, inserting a 90-degree
 * intersection corner if A and B do not lie on the same avenue.
 * @param {Array<{ x: number, z: number, checkpointIndex: number }>} rawNodes
 * @param {{ x: number, z: number, heading?: number }} a
 * @param {{ x: number, z: number }} b
 * @param {number} checkpointIndex
 * @param {number} blockSize
 */
function connectAlongStreets(rawNodes, a, b, checkpointIndex, blockSize) {
  const dx = Math.abs(b.x - a.x);
  const dz = Math.abs(b.z - a.z);
  if (dx > ALIGN_EPS && dz > ALIGN_EPS) {
    const corner = pickStreetCorner(a, b, blockSize);
    appendStraightSegment(rawNodes, a.x, a.z, corner.x, corner.z, -1);
    appendStraightSegment(rawNodes, corner.x, corner.z, b.x, b.z, checkpointIndex);
  } else {
    appendStraightSegment(rawNodes, a.x, a.z, b.x, b.z, checkpointIndex);
  }
}

/**
 * Builds a precomputed array of street-aligned waypoints with incoming/outgoing directions,
 * right-hand lateral unit vectors, corner turn angles, and lookahead distance to the next corner.
 * @param {Array<{ x: number, z: number, heading?: number, radius?: number, isFinish?: boolean }>} checkpoints - Race checkpoints in meters (m).
 * @param {{
 *   isLoop?: boolean,
 *   startPosition?: { x: number, z: number, heading?: number } | null,
 *   blockSize?: number
 * }} [options] - Route generation options.
 * @returns {Array<{
 *   x: number,
 *   z: number,
 *   inX: number,
 *   inZ: number,
 *   outX: number,
 *   outZ: number,
 *   rightX: number,
 *   rightZ: number,
 *   segLen: number,
 *   turnAngle: number,
 *   distToCorner: number,
 *   nextCornerAngle: number,
 *   checkpointIndex: number
 * }>} Precomputed waypoints array.
 */
export function buildRacingLine(checkpoints, options = {}) {
  if (!Array.isArray(checkpoints) || checkpoints.length === 0) {
    return [];
  }

  const isLoop = Boolean(options.isLoop);
  const blockSize = options.blockSize || CONFIG.WORLD.BLOCK_SIZE || 200;
  const startPos = options.startPosition || null;

  /** @type {Array<{ x: number, z: number, checkpointIndex: number }>} */
  const rawNodes = [];

  if (!isLoop && startPos && typeof startPos.x === 'number' && typeof startPos.z === 'number') {
    connectAlongStreets(rawNodes, startPos, checkpoints[0], 0, blockSize);
  } else if (isLoop && checkpoints.length > 1) {
    const lastCp = checkpoints[checkpoints.length - 1];
    rawNodes.push({ x: checkpoints[0].x, z: checkpoints[0].z, checkpointIndex: 0 });
    void lastCp;
  } else {
    rawNodes.push({ x: checkpoints[0].x, z: checkpoints[0].z, checkpointIndex: 0 });
  }

  for (let i = 1; i < checkpoints.length; i++) {
    const prevCp = checkpoints[i - 1];
    const currCp = checkpoints[i];
    connectAlongStreets(rawNodes, prevCp, currCp, i, blockSize);
  }

  if (isLoop && checkpoints.length > 1) {
    const lastCp = checkpoints[checkpoints.length - 1];
    const firstCp = checkpoints[0];
    const dx = Math.abs(firstCp.x - lastCp.x);
    const dz = Math.abs(firstCp.z - lastCp.z);
    if (dx > 1 || dz > 1) {
      if (dx > ALIGN_EPS && dz > ALIGN_EPS) {
        const corner = pickStreetCorner(lastCp, firstCp, blockSize);
        appendStraightSegment(rawNodes, lastCp.x, lastCp.z, corner.x, corner.z, -1);
      }
      // Subdivide closing segment excluding duplicate first node
      const prevNode = rawNodes[rawNodes.length - 1];
      const closeDist = Math.hypot(firstCp.x - prevNode.x, firstCp.z - prevNode.z);
      const steps = Math.max(1, Math.ceil(closeDist / MAX_SEGMENT_STEP));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        rawNodes.push({
          x: prevNode.x + (firstCp.x - prevNode.x) * t,
          z: prevNode.z + (firstCp.z - prevNode.z) * t,
          checkpointIndex: -1,
        });
      }
    }
  }

  const count = rawNodes.length;
  const waypoints = new Array(count);

  for (let i = 0; i < count; i++) {
    const curr = rawNodes[i];
    const prev =
      i > 0
        ? rawNodes[i - 1]
        : isLoop && count > 1
          ? rawNodes[count - 1]
          : startPos || (count > 1 ? rawNodes[0] : curr);
    const next =
      i < count - 1
        ? rawNodes[i + 1]
        : isLoop && count > 1
          ? rawNodes[0]
          : curr;

    let inDx = curr.x - prev.x;
    let inDz = curr.z - prev.z;
    let inLen = Math.hypot(inDx, inDz);

    let outDx = next.x - curr.x;
    let outDz = next.z - curr.z;
    let outLen = Math.hypot(outDx, outDz);

    if (inLen < 1e-4 && outLen >= 1e-4) {
      inDx = outDx;
      inDz = outDz;
      inLen = outLen;
    } else if (inLen < 1e-4) {
      const h = typeof checkpoints[0].heading === 'number' ? checkpoints[0].heading : 0;
      inDx = -Math.sin(h);
      inDz = -Math.cos(h);
      inLen = 1;
    }

    if (outLen < 1e-4) {
      outDx = inDx;
      outDz = inDz;
      outLen = inLen;
    }

    const inX = inDx / inLen;
    const inZ = inDz / inLen;
    const outX = outDx / outLen;
    const outZ = outDz / outLen;

    const dot = clamp(inX * outX + inZ * outZ, -1, 1);
    const turnAngle = Math.acos(dot);

    // Right-hand perpendicular vector in Three.js XZ plane: (-dirZ, dirX)
    const rightX = -inZ;
    const rightZ = inX;

    waypoints[i] = {
      x: curr.x,
      z: curr.z,
      inX,
      inZ,
      outX,
      outZ,
      rightX,
      rightZ,
      segLen: outLen,
      turnAngle,
      distToCorner: 999,
      nextCornerAngle: 0,
      checkpointIndex: curr.checkpointIndex,
    };
  }

  // Precompute distance along route to the next sharp corner (turnAngle > 0.35 rad)
  const passCount = isLoop ? count * 2 : count;
  let accumDist = 999;
  let upcomingAngle = 0;

  for (let step = passCount - 1; step >= 0; step--) {
    const idx = step % count;
    const wp = waypoints[idx];
    if (wp.turnAngle > 0.35) {
      wp.distToCorner = 0;
      wp.nextCornerAngle = wp.turnAngle;
      accumDist = wp.segLen;
      upcomingAngle = wp.turnAngle;
    } else {
      wp.distToCorner = accumDist;
      wp.nextCornerAngle = upcomingAngle;
      accumDist = Math.min(999, accumDist + wp.segLen);
    }
  }

  return waypoints;
}
