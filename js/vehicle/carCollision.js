/**
 * 2D circle-vs-AABB and circle-vs-circle collision resolution for arcade vehicles.
 * Pure JS (no Three.js or DOM), zero allocations per step.
 * Units: meters (m), m/s, kg, Newton-seconds (N*s).
 */

import { CONFIG } from '../core/config.js';

/**
 * Resolves 2D collisions between a circular vehicle footprint and static colliders.
 * Updates position (separating penetration), velocity (bounce + wall slide),
 * and populates the preallocated outCollision object.
 * @param {object} state - Mutable CarState object (reads/updates position and velocity).
 * @param {number} carRadius - Vehicle collision circle radius (m).
 * @param {number} mass - Vehicle mass (kg).
 * @param {Array<object> | null} colliders - Array of StaticCollider entries.
 * @param {number} count - Active collider count to inspect.
 * @param {{ hit: boolean, impulse: number, nx: number, nz: number, colliderType: string }} outCollision - Preallocated output.
 */
export function resolveCarCollisions(state, carRadius, mass, colliders, count, outCollision) {
  outCollision.hit = false;
  outCollision.impulse = 0;
  outCollision.nx = 0;
  outCollision.nz = 0;
  outCollision.colliderType = '';

  if (!colliders || count <= 0) return;

  const carRadiusSq = carRadius * carRadius;
  const restitution = CONFIG.PHYSICS.COLLISION_RESTITUTION;
  const friction = CONFIG.PHYSICS.COLLISION_FRICTION;

  const passes = count > 1 ? 2 : 1;
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < count; i++) {
      const col = colliders[i];
      if (!col) continue;

      let nx = 0;
      let nz = 0;
      let pen = 0;
      let hitThis = false;
      const colType = col.type === 'circle' ? 'circle' : (col.type || 'aabb');

      if (colType === 'circle') {
        const cx = col.x || 0;
        const cz = col.z || 0;
        const cr = col.radius || 0;
        const dx = state.position.x - cx;
        const dz = state.position.z - cz;
        const distSq = dx * dx + dz * dz;
        const sumR = carRadius + cr;

        if (distSq < sumR * sumR) {
          hitThis = true;
          if (distSq > 1e-10) {
            const dist = Math.sqrt(distSq);
            nx = dx / dist;
            nz = dz / dist;
            pen = sumR - dist;
          } else {
            nx = 0;
            nz = 1;
            pen = sumR;
          }
        }
      } else {
        const minX = col.minX !== undefined ? col.minX : (col.x || 0) - (col.halfW || 0);
        const maxX = col.maxX !== undefined ? col.maxX : (col.x || 0) + (col.halfW || 0);
        const minZ = col.minZ !== undefined ? col.minZ : (col.z || 0) - (col.halfD || 0);
        const maxZ = col.maxZ !== undefined ? col.maxZ : (col.z || 0) + (col.halfD || 0);

        const px = state.position.x;
        const pz = state.position.z;
        const closestX = px < minX ? minX : px > maxX ? maxX : px;
        const closestZ = pz < minZ ? minZ : pz > maxZ ? maxZ : pz;

        const dx = px - closestX;
        const dz = pz - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < carRadiusSq) {
          hitThis = true;
          if (distSq > 1e-10) {
            const dist = Math.sqrt(distSq);
            nx = dx / dist;
            nz = dz / dist;
            pen = carRadius - dist;
          } else {
            const penLeft = px - minX;
            const penRight = maxX - px;
            const penTop = pz - minZ;
            const penBottom = maxZ - pz;

            let minPen = penLeft;
            nx = -1;
            nz = 0;
            if (penRight < minPen) {
              minPen = penRight;
              nx = 1;
              nz = 0;
            }
            if (penTop < minPen) {
              minPen = penTop;
              nx = 0;
              nz = -1;
            }
            if (penBottom < minPen) {
              minPen = penBottom;
              nx = 0;
              nz = 1;
            }
            pen = minPen + carRadius;
          }
        }
      }

      if (!hitThis) continue;

      state.position.x += nx * pen;
      state.position.z += nz * pen;

      const vx = state.velocity.x;
      const vz = state.velocity.z;
      const vn = vx * nx + vz * nz;

      if (vn < 0) {
        const tx = -nz;
        const tz = nx;
        const vt = vx * tx + vz * tz;

        const vnAfter = -vn * restitution;
        const vtAfter = vt * friction;

        state.velocity.x = vnAfter * nx + vtAfter * tx;
        state.velocity.z = vnAfter * nz + vtAfter * tz;

        const impulse = (vnAfter - vn) * mass;
        if (!outCollision.hit || impulse > outCollision.impulse) {
          outCollision.hit = true;
          outCollision.impulse = impulse;
          outCollision.nx = nx;
          outCollision.nz = nz;
          outCollision.colliderType = colType;
        }
      } else if (!outCollision.hit) {
        outCollision.hit = true;
        outCollision.impulse = 0;
        outCollision.nx = nx;
        outCollision.nz = nz;
        outCollision.colliderType = colType;
      }
    }
  }
}

/**
 * Recomputes derived longitudinal/lateral speed and drift angle from world velocity and heading.
 * @param {object} st - Mutable CarState.
 */
function syncCarKinematics(st) {
  const fx = -Math.sin(st.heading);
  const fz = -Math.cos(st.heading);
  const rx = Math.cos(st.heading);
  const rz = -Math.sin(st.heading);
  const vx = st.velocity.x;
  const vz = st.velocity.z;

  const fwd = vx * fx + vz * fz;
  const lat = vx * rx + vz * rz;
  const spd = Math.hypot(vx, vz);

  st.forwardSpeed = fwd;
  st.lateralSpeed = lat;
  st.speed = spd;
  st.driftAngle = spd > 1.5 && Math.abs(fwd) > 0.8 ? Math.atan2(lat, Math.abs(fwd)) : 0;
}

/**
 * Resolves a 2D circular collision between two active vehicles (zero allocations).
 * Respects frozen grid states, separates overlap, and exchanges normal momentum.
 * @param {object} stateA - Car A mutable CarState.
 * @param {number} radiusA - Car A collision radius (m).
 * @param {number} massA - Car A mass (kg).
 * @param {boolean} frozenA - Whether Car A is frozen.
 * @param {object} stateB - Car B mutable CarState.
 * @param {number} radiusB - Car B collision radius (m).
 * @param {number} massB - Car B mass (kg).
 * @param {boolean} frozenB - Whether Car B is frozen.
 * @param {{ hit: boolean, impulse: number, nx: number, nz: number }} outResult - Preallocated output (normal B -> A).
 * @returns {boolean} True if an overlap was detected and resolved.
 */
export function resolveCarToCarCollision(
  stateA,
  radiusA,
  massA,
  frozenA,
  stateB,
  radiusB,
  massB,
  frozenB,
  outResult
) {
  outResult.hit = false;
  outResult.impulse = 0;
  outResult.nx = 0;
  outResult.nz = 0;

  if (frozenA && frozenB) return false;

  const dx = stateA.position.x - stateB.position.x;
  const dz = stateA.position.z - stateB.position.z;
  const sumR = radiusA + radiusB;
  const distSq = dx * dx + dz * dz;

  if (distSq >= sumR * sumR) return false;

  let nx = 0;
  let nz = 1;
  let pen = sumR;
  if (distSq > 1e-10) {
    const dist = Math.sqrt(distSq);
    nx = dx / dist;
    nz = dz / dist;
    pen = sumR - dist;
  }

  const invMA = frozenA ? 0 : 1 / (massA > 1 ? massA : 1280);
  const invMB = frozenB ? 0 : 1 / (massB > 1 ? massB : 1280);
  const invSum = invMA + invMB;
  if (invSum <= 0) return false;

  const shareA = invMA / invSum;
  const shareB = invMB / invSum;

  stateA.position.x += nx * pen * shareA;
  stateA.position.z += nz * pen * shareA;
  stateB.position.x -= nx * pen * shareB;
  stateB.position.z -= nz * pen * shareB;

  const rvx = stateA.velocity.x - stateB.velocity.x;
  const rvz = stateA.velocity.z - stateB.velocity.z;
  const relVn = rvx * nx + rvz * nz;

  let impulse = 0;
  if (relVn < 0) {
    const restitution = 0.32;
    impulse = (-(1 + restitution) * relVn) / invSum;
    if (!frozenA) {
      stateA.velocity.x += impulse * invMA * nx;
      stateA.velocity.z += impulse * invMA * nz;
    }
    if (!frozenB) {
      stateB.velocity.x -= impulse * invMB * nx;
      stateB.velocity.z -= impulse * invMB * nz;
    }
  }

  if (!frozenA) syncCarKinematics(stateA);
  if (!frozenB) syncCarKinematics(stateB);

  outResult.hit = true;
  outResult.impulse = impulse;
  outResult.nx = nx;
  outResult.nz = nz;
  return true;
}
