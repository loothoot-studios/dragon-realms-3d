import { CONFIG } from '../core/config.js';

const MAX_BEACONS = 24;
const LOCKED_ATTENUATION = 0.35;
const OUTER_RING_Y = 0.06;
const INNER_CROWN_Y = 0.12;
const BEAM_BASE_Y = 0.06;
const BEAM_HEIGHT = 18.0;
const TAU = Math.PI * 2;

// Module-level scratch objects reused across frames for zero allocations
let _boundThree = null;
let _mat4 = null;
let _pos = null;
let _quat = null;
let _scale = null;
let _axisY = null;
let _color = null;
let _dummyObj = null;

function ensureScratch(THREE) {
  if (_boundThree === THREE) return;
  _boundThree = THREE;
  _color = typeof THREE.Color === 'function' ? new THREE.Color() : null;
  if (
    typeof THREE.Matrix4 === 'function' &&
    typeof THREE.Vector3 === 'function' &&
    typeof THREE.Quaternion === 'function'
  ) {
    _mat4 = new THREE.Matrix4();
    _pos = new THREE.Vector3();
    _quat = new THREE.Quaternion();
    _scale = new THREE.Vector3();
    _axisY = new THREE.Vector3(0, 1, 0);
    _dummyObj = null;
  } else {
    _mat4 = null;
    _dummyObj = typeof THREE.Object3D === 'function' ? new THREE.Object3D() : null;
  }
}

function writeInstanceMatrix(mesh, index, x, y, z, rotY, sx, sy, sz) {
  if (_mat4 !== null) {
    _pos.set(x, y, z);
    _quat.setFromAxisAngle(_axisY, rotY);
    _scale.set(sx, sy, sz);
    _mat4.compose(_pos, _quat, _scale);
    mesh.setMatrixAt(index, _mat4);
  } else if (_dummyObj !== null) {
    _dummyObj.position.set(x, y, z);
    _dummyObj.rotation.set(0, rotY, 0);
    _dummyObj.scale.set(sx, sy, sz);
    _dummyObj.updateMatrix();
    mesh.setMatrixAt(index, _dummyObj.matrix);
  }
}

function createIndexedGeometry(THREE, positions, normals, colors, indices) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds unit-radius horizontal glowing ring geometry (r <= 1.04) on y = 0.
 * @param {typeof import('three')} THREE
 * @returns {THREE.BufferGeometry}
 */
function buildOuterRingGeometry(THREE) {
  const segs = 32;
  const radii = [0.0, 0.74, 0.89, 0.96, 1.03];
  const intensities = [0.09, 0.03, 0.92, 1.0, 0.0];
  const rings = radii.length;
  const vertCount = rings * segs;
  const triCount = (rings - 1) * segs * 2;

  const pos = new Float32Array(vertCount * 3);
  const norm = new Float32Array(vertCount * 3);
  const col = new Float32Array(vertCount * 3);
  const idx = new Uint16Array(triCount * 3);

  let v = 0;
  for (let rIdx = 0; rIdx < rings; rIdx++) {
    const rad = radii[rIdx];
    const inten = intensities[rIdx];
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * TAU;
      const p3 = v * 3;
      pos[p3] = Math.cos(a) * rad;
      pos[p3 + 1] = 0;
      pos[p3 + 2] = Math.sin(a) * rad;
      norm[p3] = 0;
      norm[p3 + 1] = 1;
      norm[p3 + 2] = 0;
      col[p3] = inten;
      col[p3 + 1] = inten;
      col[p3 + 2] = inten;
      v++;
    }
  }

  let ic = 0;
  for (let rIdx = 0; rIdx < rings - 1; rIdx++) {
    const rowA = rIdx * segs;
    const rowB = (rIdx + 1) * segs;
    for (let s = 0; s < segs; s++) {
      const nextS = (s + 1) % segs;
      const a0 = rowA + s;
      const a1 = rowA + nextS;
      const b0 = rowB + s;
      const b1 = rowB + nextS;
      idx[ic++] = a0;
      idx[ic++] = b0;
      idx[ic++] = b1;
      idx[ic++] = a0;
      idx[ic++] = b1;
      idx[ic++] = a1;
    }
  }

  return createIndexedGeometry(THREE, pos, norm, col, idx);
}

/**
 * Builds segmented 3D rotating inner neon crown geometry (4 raised arc blades).
 * @param {typeof import('three')} THREE
 * @returns {THREE.BufferGeometry}
 */
function buildInnerCrownGeometry(THREE) {
  const arcs = 4;
  const steps = 6;
  const colsPerStep = 3; // inner lip, raised crest, outer lip
  const vertsPerArc = (steps + 1) * colsPerStep;
  const trisPerArc = steps * (colsPerStep - 1) * 2;

  const pos = new Float32Array(arcs * vertsPerArc * 3);
  const norm = new Float32Array(arcs * vertsPerArc * 3);
  const col = new Float32Array(arcs * vertsPerArc * 3);
  const idx = new Uint16Array(arcs * trisPerArc * 3);

  const rProfile = [0.46, 0.54, 0.62];
  const yProfile = [0.0, 0.16, 0.0];
  const cProfile = [0.35, 1.0, 0.35];
  const arcSpan = 0.98; // radians (~56 deg per blade, leaving crisp gaps)

  let v = 0;
  let ic = 0;
  for (let aIdx = 0; aIdx < arcs; aIdx++) {
    const baseAngle = (aIdx / arcs) * TAU;
    const arcBaseVert = v;

    for (let s = 0; s <= steps; s++) {
      const frac = s / steps;
      const angle = baseAngle + (frac - 0.5) * arcSpan;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const tipFade = Math.sin(frac * Math.PI) * 0.7 + 0.3;

      for (let c = 0; c < colsPerStep; c++) {
        const p3 = v * 3;
        const rad = rProfile[c];
        const inten = cProfile[c] * tipFade;
        pos[p3] = ca * rad;
        pos[p3 + 1] = yProfile[c];
        pos[p3 + 2] = sa * rad;
        norm[p3] = 0;
        norm[p3 + 1] = 1;
        norm[p3 + 2] = 0;
        col[p3] = inten;
        col[p3 + 1] = inten;
        col[p3 + 2] = inten;
        v++;
      }
    }

    for (let s = 0; s < steps; s++) {
      const rowA = arcBaseVert + s * colsPerStep;
      const rowB = arcBaseVert + (s + 1) * colsPerStep;
      for (let c = 0; c < colsPerStep - 1; c++) {
        const a0 = rowA + c;
        const a1 = rowA + c + 1;
        const b0 = rowB + c;
        const b1 = rowB + c + 1;
        idx[ic++] = a0;
        idx[ic++] = b0;
        idx[ic++] = b1;
        idx[ic++] = a0;
        idx[ic++] = b1;
        idx[ic++] = a1;
      }
    }
  }

  return createIndexedGeometry(THREE, pos, norm, col, idx);
}

/**
 * Builds an open-ended (no caps) dual-shell vertical light beam (~18 m height)
 * with smooth additive vertex-color fade to 0 at the top.
 * @param {typeof import('three')} THREE
 * @returns {THREE.BufferGeometry}
 */
function buildBeamPillarGeometry(THREE) {
  const segs = 24;
  const shells = [
    {
      y: [0.0, 1.8, 7.0, BEAM_HEIGHT],
      r: [0.28, 0.26, 0.23, 0.18],
      c: [0.52, 0.34, 0.15, 0.0],
    },
    {
      y: [0.0, 2.2, 8.5, BEAM_HEIGHT * 0.85],
      r: [0.11, 0.10, 0.08, 0.05],
      c: [0.46, 0.28, 0.11, 0.0],
    },
  ];

  const ringsPerShell = 4;
  const vertsPerShell = ringsPerShell * segs;
  const trisPerShell = (ringsPerShell - 1) * segs * 2;

  const pos = new Float32Array(shells.length * vertsPerShell * 3);
  const norm = new Float32Array(shells.length * vertsPerShell * 3);
  const col = new Float32Array(shells.length * vertsPerShell * 3);
  const idx = new Uint16Array(shells.length * trisPerShell * 3);

  let v = 0;
  let ic = 0;
  for (let sh = 0; sh < shells.length; sh++) {
    const shell = shells[sh];
    const shellBase = v;

    for (let rIdx = 0; rIdx < ringsPerShell; rIdx++) {
      const yVal = shell.y[rIdx];
      const rad = shell.r[rIdx];
      const inten = shell.c[rIdx];
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * TAU;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const p3 = v * 3;
        pos[p3] = ca * rad;
        pos[p3 + 1] = yVal;
        pos[p3 + 2] = sa * rad;
        norm[p3] = ca;
        norm[p3 + 1] = 0;
        norm[p3 + 2] = sa;
        col[p3] = inten;
        col[p3 + 1] = inten;
        col[p3 + 2] = inten;
        v++;
      }
    }

    for (let rIdx = 0; rIdx < ringsPerShell - 1; rIdx++) {
      const rowA = shellBase + rIdx * segs;
      const rowB = shellBase + (rIdx + 1) * segs;
      for (let s = 0; s < segs; s++) {
        const nextS = (s + 1) % segs;
        const a0 = rowA + s;
        const a1 = rowA + nextS;
        const b0 = rowB + s;
        const b1 = rowB + nextS;
        idx[ic++] = a0;
        idx[ic++] = b0;
        idx[ic++] = b1;
        idx[ic++] = a0;
        idx[ic++] = b1;
        idx[ic++] = a1;
      }
    }
  }

  return createIndexedGeometry(THREE, pos, norm, col, idx);
}

/**
 * Creates the instanced 3D race beacon markers (3 draw calls max, 0 PointLights, 0 frame allocations).
 * @param {typeof import('three')} THREE - Three.js namespace.
 * @param {object} [config=CONFIG] - Global configuration object.
 * @returns {{
 *   group: object | null,
 *   setBeacons: (list: Array<object> | null) => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void
 * }} BeaconMarkers controller.
 */
export function createBeaconMarkers(THREE, config = CONFIG) {
  if (!THREE || typeof THREE.Group !== 'function' || typeof THREE.InstancedMesh !== 'function') {
    return {
      group: null,
      setBeacons() {},
      update() {},
      render() {},
      dispose() {},
    };
  }

  ensureScratch(THREE);

  const raceCfg = (config && config.RACE) || CONFIG.RACE;
  const defaultRadius = raceCfg.BEACON_RADIUS ?? 11;
  const raceTypes = raceCfg.TYPES || CONFIG.RACE.TYPES;

  const additive = THREE.AdditiveBlending ?? 2;
  const doubleSide = THREE.DoubleSide ?? 2;

  const outerRingGeo = buildOuterRingGeometry(THREE);
  const innerCrownGeo = buildInnerCrownGeometry(THREE);
  const beamPillarGeo = buildBeamPillarGeometry(THREE);

  const outerRingMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    blending: additive,
    side: doubleSide,
    fog: false,
  });

  const innerCrownMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    blending: additive,
    side: doubleSide,
    fog: false,
  });

  const beamPillarMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: additive,
    side: doubleSide,
    fog: false,
  });

  const outerRingMesh = new THREE.InstancedMesh(outerRingGeo, outerRingMat, MAX_BEACONS);
  const innerCrownMesh = new THREE.InstancedMesh(innerCrownGeo, innerCrownMat, MAX_BEACONS);
  const beamPillarMesh = new THREE.InstancedMesh(beamPillarGeo, beamPillarMat, MAX_BEACONS);

  outerRingMesh.frustumCulled = false;
  innerCrownMesh.frustumCulled = false;
  beamPillarMesh.frustumCulled = false;

  outerRingMesh.count = 0;
  innerCrownMesh.count = 0;
  beamPillarMesh.count = 0;

  const group = new THREE.Group();
  group.visible = false;
  group.add(outerRingMesh);
  group.add(innerCrownMesh);
  group.add(beamPillarMesh);

  // Preallocated per-instance arrays (zero runtime allocations)
  const posX = new Float32Array(MAX_BEACONS);
  const posZ = new Float32Array(MAX_BEACONS);
  const radii = new Float32Array(MAX_BEACONS);
  const phases = new Float32Array(MAX_BEACONS);
  const lockedFlags = new Uint8Array(MAX_BEACONS);

  let activeCount = 0;
  let simTime = 0;
  let lastDt = 1 / 60;

  function applyAnimationAt(timeSec) {
    if (activeCount <= 0 || !group.visible) return;

    for (let i = 0; i < activeCount; i++) {
      const x = posX[i];
      const z = posZ[i];
      const r = radii[i];
      const phase = phases[i];
      const isLocked = lockedFlags[i] === 1;

      const speedMul = isLocked ? 0.45 : 1.0;
      const pulse = Math.sin(timeSec * 2.6 * speedMul + phase);
      const ringScale = r * (0.985 + 0.03 * pulse);
      const crownRot = (timeSec * 1.15 * speedMul + phase) % TAU;
      const crownScale = r * (0.98 + 0.025 * Math.cos(timeSec * 3.1 * speedMul + phase));
      const beamScaleXZ = r * (0.96 + 0.045 * pulse);
      const beamScaleY = isLocked ? 0.62 : 0.96 + 0.05 * pulse;

      writeInstanceMatrix(outerRingMesh, i, x, OUTER_RING_Y, z, 0, ringScale, 1, ringScale);
      writeInstanceMatrix(innerCrownMesh, i, x, INNER_CROWN_Y, z, crownRot, crownScale, 1, crownScale);
      writeInstanceMatrix(beamPillarMesh, i, x, BEAM_BASE_Y, z, -crownRot * 0.35, beamScaleXZ, beamScaleY, beamScaleXZ);
    }

    outerRingMesh.instanceMatrix.needsUpdate = true;
    innerCrownMesh.instanceMatrix.needsUpdate = true;
    beamPillarMesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Updates the active race beacons rendered in the district.
   * Passing null or an empty array hides all beacon instances.
   * @param {Array<{
   *   id?: string,
   *   type: 'circuit' | 'sprint' | 'drift' | 'drag',
   *   x: number,
   *   z: number,
   *   radius?: number,
   *   locked?: boolean
   * }> | null} list - Beacon descriptor list (positions & radius in meters).
   */
  function setBeacons(list) {
    if (!Array.isArray(list) || list.length === 0) {
      activeCount = 0;
      outerRingMesh.count = 0;
      innerCrownMesh.count = 0;
      beamPillarMesh.count = 0;
      group.visible = false;
      return;
    }

    const count = list.length < MAX_BEACONS ? list.length : MAX_BEACONS;
    activeCount = count;

    for (let i = 0; i < count; i++) {
      const b = list[i];
      const bx = Number.isFinite(b.x) ? b.x : 0;
      const bz = Number.isFinite(b.z) ? b.z : 0;
      const br = b.radius > 0 ? b.radius : defaultRadius;
      const locked = b.locked === true;

      posX[i] = bx;
      posZ[i] = bz;
      radii[i] = br;
      phases[i] = ((i * 1.6180339) % 1) * TAU;
      lockedFlags[i] = locked ? 1 : 0;

      const typeMeta = (b.type && raceTypes[b.type]) || raceTypes.circuit;
      const hex = typeMeta ? typeMeta.colorInt : 0x00f0ff;

      if (_color !== null) {
        _color.setHex(hex);
        if (locked) {
          _color.r *= LOCKED_ATTENUATION;
          _color.g *= LOCKED_ATTENUATION;
          _color.b *= LOCKED_ATTENUATION;
        }
        outerRingMesh.setColorAt(i, _color);
        innerCrownMesh.setColorAt(i, _color);
        beamPillarMesh.setColorAt(i, _color);
      }
    }

    outerRingMesh.count = count;
    innerCrownMesh.count = count;
    beamPillarMesh.count = count;

    if (outerRingMesh.instanceColor) outerRingMesh.instanceColor.needsUpdate = true;
    if (innerCrownMesh.instanceColor) innerCrownMesh.instanceColor.needsUpdate = true;
    if (beamPillarMesh.instanceColor) beamPillarMesh.instanceColor.needsUpdate = true;

    group.visible = true;
    applyAnimationAt(simTime);
  }

  /**
   * Fixed-timestep simulation advance (0 allocations).
   * @param {number} dt - Fixed step duration in seconds (s).
   */
  function update(dt) {
    if (dt > 0) {
      lastDt = dt;
      simTime += dt;
    }
    if (activeCount > 0 && group.visible) {
      applyAnimationAt(simTime);
    }
  }

  /**
   * Interpolated per-frame visual animation update (0 allocations).
   * @param {number} alpha - Sub-frame interpolation factor in [0, 1).
   */
  function render(alpha) {
    if (activeCount <= 0 || !group.visible) return;
    const a = alpha > 0 && alpha < 1 ? alpha : 0;
    applyAnimationAt(simTime + a * lastDt);
  }

  /**
   * Disposes all instanced meshes, shared BufferGeometries, and materials.
   */
  function dispose() {
    activeCount = 0;
    group.visible = false;
    group.clear();

    if (typeof outerRingMesh.dispose === 'function') outerRingMesh.dispose();
    if (typeof innerCrownMesh.dispose === 'function') innerCrownMesh.dispose();
    if (typeof beamPillarMesh.dispose === 'function') beamPillarMesh.dispose();

    outerRingGeo.dispose();
    innerCrownGeo.dispose();
    beamPillarGeo.dispose();

    outerRingMat.dispose();
    innerCrownMat.dispose();
    beamPillarMat.dispose();
  }

  return {
    group,
    setBeacons,
    update,
    render,
    dispose,
  };
}
