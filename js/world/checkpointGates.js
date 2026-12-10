import { CONFIG } from '../core/config.js';
import { createGeomBuilder } from './chunkGeometry.js';

const GATE_HALF_SPAN = 6.6;
const GATE_HEIGHT = 7.1;
const CHEVRON_BASE_Y = 4.35;
const PREVIEW_BASE_OPACITY = 0.35;
const TAU = Math.PI * 2;

function ensureMaterialColorObject(THREE, mat, initialHex) {
  if (!mat) return;
  if (!mat.color || typeof mat.color.setHex !== 'function') {
    if (typeof THREE.Color === 'function') {
      mat.color = new THREE.Color(initialHex);
    }
  } else {
    mat.color.setHex(initialHex);
  }
}

/**
 * Generates a 128x32 px procedural checkered finish-banner texture.
 * Falls back to a 16x4 RGBA DataTexture in headless Node environments.
 * @param {typeof import('three')} THREE - Three.js namespace.
 * @returns {object} Checkered flag texture.
 */
function buildCheckeredTexture(THREE) {
  const width = 128;
  const height = 32;
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx && typeof THREE.CanvasTexture === 'function') {
      const cell = 8;
      const cols = width / cell;
      const rows = height / cell;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.fillStyle = ((r + c) & 1) === 0 ? '#f4f9ff' : '#0a0e1a';
          ctx.fillRect(c * cell, r * cell, cell, cell);
        }
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, 2);
      ctx.fillRect(0, height - 2, width, 2);

      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.ClampToEdgeWrapping ?? 1001;
      tex.wrapT = THREE.ClampToEdgeWrapping ?? 1001;
      if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    }
  }

  if (typeof THREE.DataTexture === 'function') {
    const cols = 16;
    const rows = 4;
    const data = new Uint8Array(cols * rows * 4);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = (r * cols + c) * 4;
        const light = ((r + c) & 1) === 0;
        data[idx] = light ? 244 : 10;
        data[idx + 1] = light ? 249 : 14;
        data[idx + 2] = light ? 255 : 26;
        data[idx + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, cols, rows);
    tex.wrapS = THREE.ClampToEdgeWrapping ?? 1001;
    tex.wrapT = THREE.ClampToEdgeWrapping ?? 1001;
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  return { isTexture: true, dispose() {} };
}

/**
 * Builds the merged urban neon checkpoint gantry + translucent pass curtain geometry.
 * Centered at origin; towers span X = +/-6.6 m (~13.2 m clear width) across the road.
 * @param {typeof import('three')} THREE - Three.js namespace.
 * @returns {THREE.BufferGeometry}
 */
function buildPortalGeometry(THREE) {
  const b = createGeomBuilder(THREE, 512, 768, true);

  for (let side = -1; side <= 1; side += 2) {
    const cx = side * GATE_HALF_SPAN;
    const inward = -side;

    // Base anchor pad on curb
    b.addBox(cx - 0.46, 0.02, -0.52, cx + 0.46, 0.28, 0.52, 0, 1, 1, 1, 0, 1, 0.62, 0.62, 0.62, true);
    // Main vertical tower body
    b.addBox(cx - 0.28, 0.28, -0.32, cx + 0.28, GATE_HEIGHT, 0.32, 0, 1, 1, 1, 0, 1, 0.38, 0.38, 0.38, true);
    // Blazing inward-facing vertical neon tube
    const tubeMinX = inward > 0 ? cx + 0.26 : cx - 0.42;
    const tubeMaxX = inward > 0 ? cx + 0.42 : cx - 0.26;
    b.addBox(tubeMinX, 0.14, -0.18, tubeMaxX, 6.45, 0.18, 0, 1, 1, 1, 0, 1, 1.0, 1.0, 1.0, false);
    // Front & back vertical neon strips visible from far down the avenue
    b.addBox(cx - 0.12, 0.20, 0.31, cx + 0.12, 6.85, 0.40, 0, 1, 1, 1, 0, 1, 0.96, 0.96, 0.96, false);
    b.addBox(cx - 0.12, 0.20, -0.40, cx + 0.12, 6.85, -0.31, 0, 1, 1, 1, 0, 1, 0.96, 0.96, 0.96, false);
    // Upper corner shoulder bracket
    const brMinX = inward > 0 ? cx + 0.28 : cx - 1.15;
    const brMaxX = inward > 0 ? cx + 1.15 : cx - 0.28;
    b.addBox(brMinX, 5.85, -0.20, brMaxX, 6.32, 0.20, 0, 1, 1, 1, 0, 1, 0.78, 0.78, 0.78, false);
  }

  // Overhead gantry crossbeam & blazing upper/lower neon rails
  const beamSpan = GATE_HALF_SPAN + 0.32;
  b.addBox(-beamSpan, 6.42, -0.30, beamSpan, 7.08, 0.30, 0, 1, 1, 1, 0, 1, 0.44, 0.44, 0.44, false);
  b.addBox(-beamSpan, 6.28, -0.36, beamSpan, 6.42, 0.36, 0, 1, 1, 1, 0, 1, 1.0, 1.0, 1.0, false);
  b.addBox(-beamSpan, 7.08, -0.36, beamSpan, 7.22, 0.36, 0, 1, 1, 1, 0, 1, 0.95, 0.95, 0.95, false);

  // Roadway asphalt threshold light strip (y = 0.06 m)
  const innerSpan = GATE_HALF_SPAN - 0.22;
  b.pushQuad(
    -innerSpan, 0.06, -0.38, 0, 0,
    -innerSpan, 0.06, 0.38, 0, 1,
    innerSpan, 0.06, 0.38, 1, 1,
    innerSpan, 0.06, -0.38, 1, 0,
    0, 1, 0, 0.72, 0.72, 0.72
  );

  // Translucent energy curtain framing edges while keeping driving line clear
  const curtainTop = 6.26;
  const edgeW = 1.45;
  // Left & right glowing edge curtains
  b.pushQuad(
    -innerSpan, 0.06, 0, 0, 0,
    -innerSpan + edgeW, 0.06, 0, 1, 0,
    -innerSpan + edgeW, curtainTop, 0, 1, 1,
    -innerSpan, curtainTop, 0, 0, 1,
    0, 0, 1, 0.22, 0.22, 0.22
  );
  b.pushQuad(
    innerSpan - edgeW, 0.06, 0, 0, 0,
    innerSpan, 0.06, 0, 1, 0,
    innerSpan, curtainTop, 0, 1, 1,
    innerSpan - edgeW, curtainTop, 0, 0, 1,
    0, 0, 1, 0.22, 0.22, 0.22
  );
  // Top valance glow band under crossbeam
  b.pushQuad(
    -innerSpan + edgeW, 4.95, 0, 0, 0,
    innerSpan - edgeW, 4.95, 0, 1, 0,
    innerSpan - edgeW, curtainTop, 0, 1, 1,
    -innerSpan + edgeW, curtainTop, 0, 0, 1,
    0, 0, 1, 0.18, 0.18, 0.18
  );
  // Subtle central pass veil (very low intensity so traffic/road remain crisp)
  b.pushQuad(
    -innerSpan + edgeW, 0.06, 0, 0, 0,
    innerSpan - edgeW, 0.06, 0, 1, 0,
    innerSpan - edgeW, 4.95, 0, 1, 1,
    -innerSpan + edgeW, 4.95, 0, 0, 1,
    0, 0, 1, 0.06, 0.06, 0.06
  );

  return b.toGeometry();
}

/**
 * Builds the double-sided upper crossbeam signboard geometry for the finish checkered flag.
 * @param {typeof import('three')} THREE - Three.js namespace.
 * @returns {THREE.BufferGeometry}
 */
function buildFinishBannerGeometry(THREE) {
  const b = createGeomBuilder(THREE, 32, 48, false);
  const halfW = GATE_HALF_SPAN - 0.18;
  const y0 = 6.20;
  const y1 = 7.30;
  const zOff = 0.41;

  // Front face (+Z)
  b.pushQuad(
    -halfW, y0, zOff, 0, 0,
    halfW, y0, zOff, 1, 0,
    halfW, y1, zOff, 1, 1,
    -halfW, y1, zOff, 0, 1,
    0, 0, 1
  );
  // Back face (-Z)
  b.pushQuad(
    halfW, y0, -zOff, 0, 0,
    -halfW, y0, -zOff, 1, 0,
    -halfW, y1, -zOff, 1, 1,
    halfW, y1, -zOff, 0, 1,
    0, 0, -1
  );

  return b.toGeometry();
}

/**
 * Appends a 3D extruded V-chevron pointing toward local -Z into a geometry builder.
 */
function addChevronBlade(builder, tipZ, backZ, halfSpanX, barThick, halfHeight, intensity) {
  const zInnerTip = tipZ + barThick;
  const zInnerBack = backZ + barThick;
  const y0 = -halfHeight;
  const y1 = halfHeight;

  for (let side = -1; side <= 1; side += 2) {
    const xOut = side * halfSpanX;
    const xIn = side * Math.max(0.18, halfSpanX - barThick * 0.85);

    const p0x = 0;
    const p0z = tipZ;
    const p1x = xOut;
    const p1z = backZ;
    const p2x = xIn;
    const p2z = zInnerBack;
    const p3x = 0;
    const p3z = zInnerTip;

    if (side === 1) {
      // Top (+Y) & bottom (-Y)
      builder.pushQuad(p0x, y1, p0z, 0, 0, p3x, y1, p3z, 0, 1, p2x, y1, p2z, 1, 1, p1x, y1, p1z, 1, 0, 0, 1, 0, intensity, intensity, intensity);
      builder.pushQuad(p0x, y0, p0z, 0, 0, p1x, y0, p1z, 1, 0, p2x, y0, p2z, 1, 1, p3x, y0, p3z, 0, 1, 0, -1, 0, intensity, intensity, intensity);
      // Outer leading wall & inner trailing wall (visible from driver eye level below)
      builder.pushQuad(p0x, y0, p0z, 0, 0, p0x, y1, p0z, 0, 1, p1x, y1, p1z, 1, 1, p1x, y0, p1z, 1, 0, 0.7, 0, -0.7, intensity, intensity, intensity);
      builder.pushQuad(p3x, y0, p3z, 0, 0, p2x, y0, p2z, 1, 0, p2x, y1, p2z, 1, 1, p3x, y1, p3z, 0, 1, -0.7, 0, 0.7, intensity * 0.9, intensity * 0.9, intensity * 0.9);
      // Wingtip cap
      builder.pushQuad(p1x, y0, p1z, 0, 0, p1x, y1, p1z, 0, 1, p2x, y1, p2z, 1, 1, p2x, y0, p2z, 1, 0, 1, 0, 0.4, intensity * 0.85, intensity * 0.85, intensity * 0.85);
    } else {
      builder.pushQuad(p0x, y1, p0z, 0, 0, p1x, y1, p1z, 1, 0, p2x, y1, p2z, 1, 1, p3x, y1, p3z, 0, 1, 0, 1, 0, intensity, intensity, intensity);
      builder.pushQuad(p0x, y0, p0z, 0, 0, p3x, y0, p3z, 0, 1, p2x, y0, p2z, 1, 1, p1x, y0, p1z, 1, 0, 0, -1, 0, intensity, intensity, intensity);
      builder.pushQuad(p1x, y0, p1z, 1, 0, p1x, y1, p1z, 1, 1, p0x, y1, p0z, 0, 1, p0x, y0, p0z, 0, 0, -0.7, 0, -0.7, intensity, intensity, intensity);
      builder.pushQuad(p2x, y0, p2z, 1, 0, p3x, y0, p3z, 0, 0, p3x, y1, p3z, 0, 1, p2x, y1, p2z, 1, 1, 0.7, 0, 0.7, intensity * 0.9, intensity * 0.9, intensity * 0.9);
      builder.pushQuad(p2x, y0, p2z, 0, 0, p2x, y1, p2z, 0, 1, p1x, y1, p1z, 1, 1, p1x, y0, p1z, 1, 0, -1, 0, 0.4, intensity * 0.85, intensity * 0.85, intensity * 0.85);
    }
  }
}

/**
 * Builds a 3D double directional chevron ('>>') pointing along local -Z,
 * including vertical dorsal fins so turn direction reads clearly from road level.
 * @param {typeof import('three')} THREE - Three.js namespace.
 * @returns {THREE.BufferGeometry}
 */
function buildChevronGeometry(THREE) {
  const b = createGeomBuilder(THREE, 256, 384, true);
  // Leading primary 3D chevron + tall slim dorsal spine for long-range silhouette
  addChevronBlade(b, -1.85, -0.20, 1.75, 0.48, 0.24, 1.0);
  addChevronBlade(b, -1.70, -0.35, 1.45, 0.26, 0.58, 0.85);
  // Trailing secondary 3D chevron
  addChevronBlade(b, 0.05, 1.45, 1.40, 0.42, 0.20, 0.74);
  return b.toGeometry();
}

/**
 * Resolves a gate's yaw heading in radians (0 = -Z, -PI/2 = +X).
 */
function resolveGateHeading(cp, fallbackFrom, fallbackTo) {
  if (cp && Number.isFinite(cp.heading)) {
    return cp.heading;
  }
  if (fallbackFrom && fallbackTo) {
    const dx = (fallbackTo.x || 0) - (fallbackFrom.x || 0);
    const dz = (fallbackTo.z || 0) - (fallbackFrom.z || 0);
    if (dx * dx + dz * dz > 1e-4) {
      return Math.atan2(-dx, -dz);
    }
  }
  return 0;
}

/**
 * Creates reusable 3D checkpoint gates, directional 3D chevron arrows,
 * next-gate preview, and procedural checkered finish banner (<= 4 draw calls, 0 allocations/frame).
 * @param {typeof import('three')} THREE - Three.js namespace.
 * @param {object} [config=CONFIG] - Global configuration object.
 * @returns {{
 *   group: object | null,
 *   setState: (state: object | null) => void,
 *   clear: () => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void
 * }} CheckpointGates controller.
 */
export function createCheckpointGates(THREE, config = CONFIG) {
  if (
    !THREE ||
    typeof THREE.Group !== 'function' ||
    typeof THREE.Mesh !== 'function' ||
    typeof THREE.BufferGeometry !== 'function'
  ) {
    return {
      group: null,
      setState() {},
      clear() {},
      update() {},
      render() {},
      dispose() {},
    };
  }

  const raceCfg = (config && config.RACE) || CONFIG.RACE;
  const defaultRadius = raceCfg.CHECKPOINT_RADIUS ?? 12;
  const raceTypes = raceCfg.TYPES || CONFIG.RACE.TYPES;

  const additive = THREE.AdditiveBlending ?? 2;
  const doubleSide = THREE.DoubleSide ?? 2;

  const portalGeo = buildPortalGeometry(THREE);
  const finishBannerGeo = buildFinishBannerGeometry(THREE);
  const chevronGeo = buildChevronGeometry(THREE);
  const checkeredTex = buildCheckeredTexture(THREE);

  const activePortalMat = new THREE.MeshBasicMaterial({
    color: 0x00f0ff,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    blending: additive,
    side: doubleSide,
    fog: false,
  });
  ensureMaterialColorObject(THREE, activePortalMat, 0x00f0ff);

  const previewPortalMat = new THREE.MeshBasicMaterial({
    color: 0x00f0ff,
    vertexColors: true,
    transparent: true,
    opacity: PREVIEW_BASE_OPACITY,
    depthWrite: false,
    blending: additive,
    side: doubleSide,
    fog: false,
  });
  ensureMaterialColorObject(THREE, previewPortalMat, 0x00f0ff);

  const chevronMat = new THREE.MeshBasicMaterial({
    color: 0x00f0ff,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    blending: additive,
    side: doubleSide,
    fog: false,
  });
  ensureMaterialColorObject(THREE, chevronMat, 0x00f0ff);

  const finishBannerMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    map: checkeredTex,
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
    side: doubleSide,
    fog: false,
  });

  // Pre-created fixed mesh hierarchy: max 4 visible Mesh draw calls total
  const activeGateGroup = new THREE.Group();
  const activePortalMesh = new THREE.Mesh(portalGeo, activePortalMat);
  const finishBannerMesh = new THREE.Mesh(finishBannerGeo, finishBannerMat);
  activePortalMesh.frustumCulled = false;
  finishBannerMesh.frustumCulled = false;
  finishBannerMesh.visible = false;
  activeGateGroup.add(activePortalMesh);
  activeGateGroup.add(finishBannerMesh);

  const chevronMesh = new THREE.Mesh(chevronGeo, chevronMat);
  chevronMesh.frustumCulled = false;

  const previewPortalMesh = new THREE.Mesh(portalGeo, previewPortalMat);
  previewPortalMesh.frustumCulled = false;
  previewPortalMesh.visible = false;

  const group = new THREE.Group();
  group.visible = false;
  group.add(activeGateGroup);
  group.add(chevronMesh);
  group.add(previewPortalMesh);

  let isActive = false;
  let hasNext = false;
  let isFinishGate = false;
  let activeX = 0;
  let activeZ = 0;
  let activeHeading = 0;
  let chevronYaw = 0;
  let chevronDirX = 0;
  let chevronDirZ = -1;
  let simTime = 0;
  let lastDt = 1 / 60;

  function applyAnimationAt(timeSec) {
    if (!isActive || !group.visible) return;

    activePortalMat.opacity = 0.86 + 0.09 * Math.sin(timeSec * 4.2);
    if (hasNext) {
      previewPortalMat.opacity = PREVIEW_BASE_OPACITY + 0.06 * Math.sin(timeSec * 3.0 + 1.1);

      const surge = Math.sin(timeSec * 5.2) * 0.52;
      const bob = Math.cos(timeSec * 2.6) * 0.14;
      const cScale = 1.0 + 0.06 * Math.sin(timeSec * 5.2);
      chevronMesh.position.set(
        activeX + chevronDirX * surge,
        CHEVRON_BASE_Y + bob,
        activeZ + chevronDirZ * surge
      );
      chevronMesh.rotation.set(0, chevronYaw, 0);
      chevronMesh.scale.set(cScale, cScale, cScale);
    } else if (isFinishGate) {
      const bob = Math.sin(timeSec * 3.8) * 0.18;
      const cScale = 1.06 + 0.10 * Math.sin(timeSec * 6.0);
      chevronMesh.position.set(activeX, CHEVRON_BASE_Y + bob, activeZ);
      chevronMesh.rotation.set(0, (timeSec * 2.1) % TAU, 0);
      chevronMesh.scale.set(cScale, cScale, cScale);
    } else {
      const surge = Math.sin(timeSec * 4.6) * 0.40;
      chevronMesh.position.set(
        activeX + chevronDirX * surge,
        CHEVRON_BASE_Y,
        activeZ + chevronDirZ * surge
      );
      chevronMesh.rotation.set(0, activeHeading, 0);
      chevronMesh.scale.set(1, 1, 1);
    }
  }

  /**
   * Immediately hides all checkpoint meshes in the scene.
   */
  function clear() {
    isActive = false;
    hasNext = false;
    isFinishGate = false;
    finishBannerMesh.visible = false;
    previewPortalMesh.visible = false;
    group.visible = false;
  }

  /**
   * Updates active checkpoint arch, directional 3D chevron toward nextIndex,
   * finish checkered banner, and translucent next-checkpoint preview.
   * @param {{
   *   checkpoints: Array<{ x: number, z: number, heading?: number, radius?: number, isFinish?: boolean }>,
   *   activeIndex: number,
   *   nextIndex: number,
   *   type?: 'circuit' | 'sprint' | 'drift' | 'drag'
   * } | null} state - Checkpoint render descriptor or null to clear.
   */
  function setState(state) {
    if (!state || !Array.isArray(state.checkpoints) || state.checkpoints.length === 0) {
      clear();
      return;
    }

    const cps = state.checkpoints;
    const actIdx = state.activeIndex;
    if (!Number.isInteger(actIdx) || actIdx < 0 || actIdx >= cps.length) {
      clear();
      return;
    }

    const activeCp = cps[actIdx];
    if (!activeCp) {
      clear();
      return;
    }

    const nxtIdx = state.nextIndex;
    const nextCp =
      Number.isInteger(nxtIdx) && nxtIdx >= 0 && nxtIdx < cps.length ? cps[nxtIdx] : null;
    const prevCp = actIdx > 0 ? cps[actIdx - 1] : null;

    const typeMeta = (state.type && raceTypes[state.type]) || raceTypes.circuit;
    const colorHex = typeMeta ? typeMeta.colorInt : 0x00f0ff;

    activePortalMat.color.setHex(colorHex);
    previewPortalMat.color.setHex(colorHex);

    activeX = Number.isFinite(activeCp.x) ? activeCp.x : 0;
    activeZ = Number.isFinite(activeCp.z) ? activeCp.z : 0;
    activeHeading = resolveGateHeading(
      activeCp,
      nextCp ? activeCp : prevCp,
      nextCp || activeCp
    );

    const activeRadius = activeCp.radius > 0 ? activeCp.radius : defaultRadius;
    const rawScale = activeRadius / defaultRadius;
    const widthScale = rawScale < 0.7 ? 0.7 : rawScale > 1.3 ? 1.3 : rawScale;

    isFinishGate = activeCp.isFinish === true;
    finishBannerMesh.visible = isFinishGate;

    activeGateGroup.position.set(activeX, 0, activeZ);
    activeGateGroup.rotation.set(0, activeHeading, 0);
    activeGateGroup.scale.set(widthScale, 1, 1);

    if (nextCp) {
      const nx = Number.isFinite(nextCp.x) ? nextCp.x : 0;
      const nz = Number.isFinite(nextCp.z) ? nextCp.z : 0;
      const dx = nx - activeX;
      const dz = nz - activeZ;
      const distSq = dx * dx + dz * dz;

      hasNext = true;
      if (distSq > 1e-4) {
        const invDist = 1 / Math.sqrt(distSq);
        chevronDirX = dx * invDist;
        chevronDirZ = dz * invDist;
        chevronYaw = Math.atan2(-dx, -dz);
      } else {
        chevronYaw = activeHeading;
        chevronDirX = -Math.sin(activeHeading);
        chevronDirZ = -Math.cos(activeHeading);
      }

      const nextHeading = resolveGateHeading(nextCp, activeCp, nextCp);
      const nextRadius = nextCp.radius > 0 ? nextCp.radius : defaultRadius;
      const rawNextScale = nextRadius / defaultRadius;
      const nextWidthScale =
        rawNextScale < 0.7 ? 0.7 : rawNextScale > 1.3 ? 1.3 : rawNextScale;

      previewPortalMesh.position.set(nx, 0, nz);
      previewPortalMesh.rotation.set(0, nextHeading, 0);
      previewPortalMesh.scale.set(nextWidthScale, 0.96, 1);
      previewPortalMesh.visible = true;
      chevronMat.color.setHex(colorHex);
    } else {
      hasNext = false;
      previewPortalMesh.visible = false;
      chevronYaw = activeHeading;
      chevronDirX = -Math.sin(activeHeading);
      chevronDirZ = -Math.cos(activeHeading);
      chevronMat.color.setHex(isFinishGate ? 0xffffff : colorHex);
    }

    chevronMesh.visible = true;
    isActive = true;
    group.visible = true;
    applyAnimationAt(simTime);
  }

  /**
   * Advances checkpoint gate & directional chevron animation on fixed step (0 allocations).
   * @param {number} dt - Fixed step duration in seconds (s).
   */
  function update(dt) {
    if (dt > 0) {
      lastDt = dt;
      simTime += dt;
    }
    if (isActive && group.visible) {
      applyAnimationAt(simTime);
    }
  }

  /**
   * Interpolated per-frame visual update (0 allocations).
   * @param {number} alpha - Sub-frame interpolation factor in [0, 1).
   */
  function render(alpha) {
    if (!isActive || !group.visible) return;
    const a = alpha > 0 && alpha < 1 ? alpha : 0;
    applyAnimationAt(simTime + a * lastDt);
  }

  /**
   * Disposes all checkpoint geometries, materials, and procedural finish texture.
   */
  function dispose() {
    clear();
    activeGateGroup.clear();
    group.clear();

    if (portalGeo) portalGeo.dispose();
    if (finishBannerGeo) finishBannerGeo.dispose();
    if (chevronGeo) chevronGeo.dispose();

    activePortalMat.dispose();
    previewPortalMat.dispose();
    chevronMat.dispose();
    finishBannerMat.dispose();

    if (checkeredTex && typeof checkeredTex.dispose === 'function') {
      checkeredTex.dispose();
    }
  }

  return {
    group,
    setState,
    clear,
    update,
    render,
    dispose,
  };
}
