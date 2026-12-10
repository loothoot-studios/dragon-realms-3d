/**
 * Procedural low-poly night tuner car 3D model (<= 2500 triangles, <= 4 materials).
 * Forward axis: -Z, Up: +Y (tires touch y = 0), Right: +X.
 * Units: meters (m), radians (rad), m/s, seconds (s).
 */

import { DEFAULT_VISUAL } from './carStats.js';
import {
  WHEEL_RADIUS,
  FRONT_AXLE_Z,
  REAR_AXLE_Z,
  TRACK_HALF_X,
  clamp,
  hexToRgb,
  createTriBuilder,
  paintBodyTexture,
  buildWheelGeometry,
} from './carGeometry.js';

/**
 * Creates the procedural 3D night tuner car model within strict triangle (<=2500)
 * and material (<=4) budgets.
 * Uses MeshStandardMaterial for the player car and lightweight MeshLambertMaterial
 * without real PointLights for rival cars (isPlayer === false).
 * @param {object} THREE - Three.js module reference.
 * @param {object} [visual=DEFAULT_VISUAL] - Visual customization options.
 * @param {object | null} [qualityProfile=null] - Active quality profile from CONFIG.QUALITY_PROFILES.
 * @param {{ isPlayer?: boolean } | null} [modelOptions=null] - Model role options ({ isPlayer: true } by default).
 * @returns {{
 *   root: THREE.Group,
 *   isPlayer: boolean,
 *   updateVisuals: (params: { steer?: number, forwardSpeed?: number, dt?: number, braking?: boolean, nitroActive?: boolean, drifting?: boolean }) => void,
 *   applyVisual: (nextVisual: object) => void,
 *   dispose: () => void
 * }} CarModel API.
 */
export function createCarModel(THREE, visual = DEFAULT_VISUAL, qualityProfile = null, modelOptions = null) {
  const isPlayer = !modelOptions || modelOptions.isPlayer !== false;
  const currentVisual = Object.assign({}, DEFAULT_VISUAL, visual || {});
  const root = new THREE.Group();
  const chassisGroup = new THREE.Group();
  root.add(chassisGroup);

  const disposablesGeom = [];
  const disposablesMat = [];
  const disposablesTex = [];

  // Material 1: Body paint + livery CanvasTexture (MeshStandardMaterial for player, MeshLambertMaterial for rivals)
  let bodyCanvas = null;
  let bodyCtx = null;
  let bodyTex = null;
  if (typeof document !== 'undefined') {
    bodyCanvas = document.createElement('canvas');
    bodyCanvas.width = 256;
    bodyCanvas.height = 256;
    bodyCtx = bodyCanvas.getContext('2d');
    if (bodyCtx) {
      paintBodyTexture(bodyCtx, currentVisual);
      bodyTex = new THREE.CanvasTexture(bodyCanvas);
      if ('SRGBColorSpace' in THREE) bodyTex.colorSpace = THREE.SRGBColorSpace;
      disposablesTex.push(bodyTex);
    }
  }

  const bodyMat = isPlayer && typeof THREE.MeshStandardMaterial === 'function'
    ? new THREE.MeshStandardMaterial({
        color: bodyTex ? 0xffffff : currentVisual.bodyColor,
        map: bodyTex,
        metalness: 0.42,
        roughness: 0.28,
        emissive: currentVisual.bodyColor,
        emissiveIntensity: 0.10,
      })
    : new THREE.MeshLambertMaterial({
        color: bodyTex ? 0xffffff : currentVisual.bodyColor,
        map: bodyTex,
        emissive: currentVisual.bodyColor,
        emissiveIntensity: 0.08,
      });
  disposablesMat.push(bodyMat);

  // Material 2: Trim (dark glass, tires, alloy rims)
  const trimMat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  disposablesMat.push(trimMat);

  // Material 3: Opaque emissive lights (headlights, brake lights, neon tubes)
  const lightsMat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true });
  disposablesMat.push(lightsMat);

  // Material 4: Additive FX (ground underglow pool, nitro exhaust cones)
  let glowTex = null;
  if (typeof document !== 'undefined') {
    const gc = document.createElement('canvas');
    gc.width = 64;
    gc.height = 64;
    const gctx = gc.getContext('2d');
    if (gctx) {
      const rg = gctx.createRadialGradient(32, 32, 2, 32, 32, 32);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.45, 'rgba(255,255,255,0.58)');
      rg.addColorStop(0.78, 'rgba(255,255,255,0.18)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      gctx.fillStyle = rg;
      gctx.fillRect(0, 0, 64, 64);
      glowTex = new THREE.CanvasTexture(gc);
      disposablesTex.push(glowTex);
    }
  }
  const fxMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    map: glowTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  disposablesMat.push(fxMat);

  // Sculpted body shell
  const bodyB = createTriBuilder();
  bodyB.pushTaperBox(-0.92, 0.92, 0.20, 0.62, -2.14, 2.12, 0.96, 0.08, 0.04, 1, 1, 1, 'body');
  bodyB.pushTaperBox(-0.88, 0.88, 0.60, 0.74, -2.10, -0.70, 0.86, 0.14, 0.0, 1, 1, 1, 'body');
  bodyB.pushTaperBox(-0.90, 0.90, 0.60, 0.78, 0.82, 2.10, 0.88, 0.0, 0.08, 1, 1, 1, 'body');
  bodyB.pushTaperBox(-0.96, -0.78, 0.26, 0.68, -1.78, -0.94, 0.88, 0.1, 0.1, 1, 1, 1, 'body');
  bodyB.pushTaperBox(0.78, 0.96, 0.26, 0.68, -1.78, -0.94, 0.88, 0.1, 0.1, 1, 1, 1, 'body');
  bodyB.pushTaperBox(-0.97, -0.78, 0.26, 0.70, 0.94, 1.78, 0.88, 0.1, 0.1, 1, 1, 1, 'body');
  bodyB.pushTaperBox(0.78, 0.97, 0.26, 0.70, 0.94, 1.78, 0.88, 0.1, 0.1, 1, 1, 1, 'body');
  bodyB.pushTaperBox(-0.94, 0.94, 0.14, 0.22, -2.24, -1.96, 0.98, 0.04, 0.0, 1, 1, 1, 'carbon');
  bodyB.pushTaperBox(-0.86, 0.86, 0.16, 0.28, 1.98, 2.20, 0.94, 0.0, 0.02, 1, 1, 1, 'carbon');
  bodyB.pushTaperBox(-0.68, 0.68, 1.15, 1.24, -0.28, 0.56, 0.92, 0.06, 0.08, 1, 1, 1, 'body');
  const bodyGeom = bodyB.build(THREE, true);
  disposablesGeom.push(bodyGeom);
  const bodyMesh = new THREE.Mesh(bodyGeom, bodyMat);
  bodyMesh.castShadow = Boolean(isPlayer && qualityProfile && qualityProfile.shadows);
  chassisGroup.add(bodyMesh);

  // Side skirts (bodyKitLevel >= 1)
  const kitB = createTriBuilder();
  kitB.pushTaperBox(-0.98, -0.84, 0.14, 0.26, -0.96, 0.96, 0.92, 0.04, 0.04, 1, 1, 1, 'carbon');
  kitB.pushTaperBox(0.84, 0.98, 0.14, 0.26, -0.96, 0.96, 0.92, 0.04, 0.04, 1, 1, 1, 'carbon');
  const kitGeom = kitB.build(THREE, true);
  disposablesGeom.push(kitGeom);
  const kitMesh = new THREE.Mesh(kitGeom, bodyMat);
  chassisGroup.add(kitMesh);

  // GT Spoiler (spoilerLevel > 0)
  const wingB = createTriBuilder();
  wingB.pushTaperBox(-0.46, -0.40, 0.76, 1.06, 1.82, 2.02, 1.0, 0.05, 0.0, 1, 1, 1, 'carbon');
  wingB.pushTaperBox(0.40, 0.46, 0.76, 1.06, 1.82, 2.02, 1.0, 0.05, 0.0, 1, 1, 1, 'carbon');
  wingB.pushTaperBox(-0.88, 0.88, 1.04, 1.10, 1.82, 2.12, 1.0, 0.0, 0.0, 1, 1, 1, 'body');
  wingB.pushTaperBox(-0.90, -0.86, 0.98, 1.16, 1.80, 2.15, 1.0, 0.0, 0.0, 1, 1, 1, 'accent');
  wingB.pushTaperBox(0.86, 0.90, 0.98, 1.16, 1.80, 2.15, 1.0, 0.0, 0.0, 1, 1, 1, 'accent');
  const wingGeom = wingB.build(THREE, true);
  disposablesGeom.push(wingGeom);
  const wingMesh = new THREE.Mesh(wingGeom, bodyMat);
  chassisGroup.add(wingMesh);

  // Dark tinted cabin glass
  const glassB = createTriBuilder();
  glassB.pushTaperBox(-0.78, 0.78, 0.72, 1.18, -0.78, 1.06, 0.84, 0.50, 0.48, 0.05, 0.08, 0.14, 'none');
  const glassGeom = glassB.build(THREE, false);
  disposablesGeom.push(glassGeom);
  chassisGroup.add(new THREE.Mesh(glassGeom, trimMat));

  // Headlights (verts 0..71) & neon underglow skirt bars (verts 72..143)
  const ugRgb = new Float32Array(3);
  hexToRgb(currentVisual.underglowColor, ugRgb);
  const lightsB = createTriBuilder();
  lightsB.pushTaperBox(-0.78, -0.46, 0.46, 0.56, -2.16, -2.06, 1.0, 0, 0, 0.92, 0.98, 1.0, 'none');
  lightsB.pushTaperBox(0.46, 0.78, 0.46, 0.56, -2.16, -2.06, 1.0, 0, 0, 0.92, 0.98, 1.0, 'none');
  lightsB.pushTaperBox(-0.94, -0.86, 0.11, 0.155, -0.94, 0.94, 1.0, 0, 0, ugRgb[0], ugRgb[1], ugRgb[2], 'none');
  lightsB.pushTaperBox(0.86, 0.94, 0.11, 0.155, -0.94, 0.94, 1.0, 0, 0, ugRgb[0], ugRgb[1], ugRgb[2], 'none');
  const lightsGeom = lightsB.build(THREE, false);
  disposablesGeom.push(lightsGeom);
  chassisGroup.add(new THREE.Mesh(lightsGeom, lightsMat));

  // Brake lights (dynamic brightness)
  const brakeB = createTriBuilder();
  brakeB.pushTaperBox(-0.80, -0.34, 0.52, 0.64, 2.08, 2.16, 1.0, 0, 0, 0.45, 0.03, 0.05, 'none');
  brakeB.pushTaperBox(0.34, 0.80, 0.52, 0.64, 2.08, 2.16, 1.0, 0, 0, 0.45, 0.03, 0.05, 'none');
  const brakeGeom = brakeB.build(THREE, false);
  disposablesGeom.push(brakeGeom);
  chassisGroup.add(new THREE.Mesh(brakeGeom, lightsMat));

  // Ground underglow halo
  const underglowGeom = new THREE.PlaneGeometry(2.85, 5.25);
  underglowGeom.rotateX(-Math.PI * 0.5);
  const ugCount = underglowGeom.attributes.position.count;
  const ugColors = new Float32Array(ugCount * 3);
  for (let i = 0; i < ugCount; i++) {
    ugColors[i * 3] = ugRgb[0];
    ugColors[i * 3 + 1] = ugRgb[1];
    ugColors[i * 3 + 2] = ugRgb[2];
  }
  underglowGeom.setAttribute('color', new THREE.BufferAttribute(ugColors, 3));
  disposablesGeom.push(underglowGeom);
  const underglowPlane = new THREE.Mesh(underglowGeom, fxMat);
  underglowPlane.position.set(0, 0.035, 0);
  root.add(underglowPlane);

  // Twin nitro exhaust cones
  const exhaustGroup = new THREE.Group();
  exhaustGroup.position.set(0, 0.24, 2.18);
  exhaustGroup.visible = false;
  const flameGeom = new THREE.ConeGeometry(0.14, 1.05, 8);
  flameGeom.rotateX(Math.PI * 0.5);
  flameGeom.translate(0, 0, 0.52);
  const fCount = flameGeom.attributes.position.count;
  const fColors = new Float32Array(fCount * 3);
  for (let i = 0; i < fCount; i++) {
    fColors[i * 3] = 0.2;
    fColors[i * 3 + 1] = 0.88;
    fColors[i * 3 + 2] = 1.0;
  }
  flameGeom.setAttribute('color', new THREE.BufferAttribute(fColors, 3));
  disposablesGeom.push(flameGeom);

  const flameL = new THREE.Mesh(flameGeom, fxMat);
  flameL.position.set(-0.46, 0, 0);
  const flameR = new THREE.Mesh(flameGeom, fxMat);
  flameR.position.set(0.46, 0, 0);
  exhaustGroup.add(flameL, flameR);
  chassisGroup.add(exhaustGroup);

  // 4 wheels (front steering pivots + rolling spin)
  let builtRimStyle = currentVisual.rimStyle;
  let builtAccentColor = currentVisual.accentColor;
  let wheelGeom = buildWheelGeometry(THREE, builtRimStyle, builtAccentColor);
  disposablesGeom.push(wheelGeom);

  const flPivot = new THREE.Group();
  flPivot.position.set(-TRACK_HALF_X, WHEEL_RADIUS, FRONT_AXLE_Z);
  const flMesh = new THREE.Mesh(wheelGeom, trimMat);
  flPivot.add(flMesh);

  const frPivot = new THREE.Group();
  frPivot.position.set(TRACK_HALF_X, WHEEL_RADIUS, FRONT_AXLE_Z);
  const frMesh = new THREE.Mesh(wheelGeom, trimMat);
  frPivot.add(frMesh);

  const rlMesh = new THREE.Mesh(wheelGeom, trimMat);
  rlMesh.position.set(-TRACK_HALF_X, WHEEL_RADIUS, REAR_AXLE_Z);

  const rrMesh = new THREE.Mesh(wheelGeom, trimMat);
  rrMesh.position.set(TRACK_HALF_X, WHEEL_RADIUS, REAR_AXLE_Z);

  root.add(flPivot, frPivot, rlMesh, rrMesh);

  // Optional 1 underglow PointLight ONLY on the player car when quality budget permits (0 PointLights on rivals)
  let underglowLight = null;
  if (
    isPlayer &&
    qualityProfile &&
    qualityProfile.maxPointLights >= 2 &&
    qualityProfile.name !== 'MOBILE_LOW' &&
    typeof THREE.PointLight === 'function'
  ) {
    underglowLight = new THREE.PointLight(currentVisual.underglowColor, 1.5, 6.5, 2);
    underglowLight.position.set(0, 0.32, 0);
    root.add(underglowLight);
  }

  let wheelSpinAngle = 0;
  let visualSteerAngle = 0;
  let lastBrakingState = false;
  let nitroAnimTime = 0;

  /**
   * Applies updated visual customization (colors, vinyl, spoiler, body kit, rim style, underglow).
   * @param {object} nextVisual - Partial or complete visual customization descriptor.
   */
  function applyVisual(nextVisual) {
    if (!nextVisual || typeof nextVisual !== 'object') return;
    Object.assign(currentVisual, nextVisual);

    if (bodyCtx && bodyTex) {
      paintBodyTexture(bodyCtx, currentVisual);
      bodyTex.needsUpdate = true;
    } else if (!bodyTex && bodyMat.color && typeof bodyMat.color.setHex === 'function') {
      bodyMat.color.setHex(currentVisual.bodyColor);
    }
    if (bodyMat.emissive && typeof bodyMat.emissive.setHex === 'function') {
      bodyMat.emissive.setHex(currentVisual.bodyColor);
    }

    if (currentVisual.rimStyle !== builtRimStyle || currentVisual.accentColor !== builtAccentColor) {
      builtRimStyle = currentVisual.rimStyle;
      builtAccentColor = currentVisual.accentColor;
      const nextWheelGeom = buildWheelGeometry(THREE, builtRimStyle, builtAccentColor);
      flMesh.geometry = nextWheelGeom;
      frMesh.geometry = nextWheelGeom;
      rlMesh.geometry = nextWheelGeom;
      rrMesh.geometry = nextWheelGeom;
      const oldIdx = disposablesGeom.indexOf(wheelGeom);
      if (oldIdx !== -1) disposablesGeom.splice(oldIdx, 1);
      if (wheelGeom && typeof wheelGeom.dispose === 'function') wheelGeom.dispose();
      wheelGeom = nextWheelGeom;
      disposablesGeom.push(wheelGeom);
    }

    kitMesh.visible = currentVisual.bodyKitLevel > 0;
    kitMesh.scale.x = currentVisual.bodyKitLevel >= 2 ? 1.05 : 1.0;
    wingMesh.visible = currentVisual.spoilerLevel > 0;
    wingMesh.scale.y = currentVisual.spoilerLevel >= 2 ? 1.15 : 1.0;

    hexToRgb(currentVisual.underglowColor, ugRgb);
    const ugAttr = underglowGeom.attributes.color;
    for (let i = 0; i < ugAttr.count; i++) {
      ugAttr.array[i * 3] = ugRgb[0];
      ugAttr.array[i * 3 + 1] = ugRgb[1];
      ugAttr.array[i * 3 + 2] = ugRgb[2];
    }
    ugAttr.needsUpdate = true;

    const lightsAttr = lightsGeom.attributes.color;
    for (let i = 72; i < lightsAttr.count; i++) {
      lightsAttr.array[i * 3] = ugRgb[0];
      lightsAttr.array[i * 3 + 1] = ugRgb[1];
      lightsAttr.array[i * 3 + 2] = ugRgb[2];
    }
    lightsAttr.needsUpdate = true;

    if (underglowLight && underglowLight.color && typeof underglowLight.color.setHex === 'function') {
      underglowLight.color.setHex(currentVisual.underglowColor);
    }
  }

  applyVisual(currentVisual);

  /**
   * Updates animated car visuals per step with zero allocations.
   * @param {object} params
   * @param {number} [params.steer=0] - Normalized steering input [-1, 1].
   * @param {number} [params.forwardSpeed=0] - Signed forward speed (m/s).
   * @param {number} [params.dt=1/60] - Step duration (s).
   * @param {boolean} [params.braking=false] - Whether brake lights are illuminated.
   * @param {boolean} [params.nitroActive=false] - Whether nitro flames are active.
   * @param {boolean} [params.drifting=false] - Whether vehicle is actively drifting.
   */
  function updateVisuals({ steer = 0, forwardSpeed = 0, dt = 1 / 60, braking = false, nitroActive = false, drifting = false } = {}) {
    const targetSteer = -clamp(steer, -1, 1) * 0.45;
    visualSteerAngle += (targetSteer - visualSteerAngle) * Math.min(1, 14 * dt);
    flPivot.rotation.y = visualSteerAngle;
    frPivot.rotation.y = visualSteerAngle;

    wheelSpinAngle -= (forwardSpeed / WHEEL_RADIUS) * dt;
    if (wheelSpinAngle > Math.PI * 2 || wheelSpinAngle < -Math.PI * 2) {
      wheelSpinAngle %= Math.PI * 2;
    }
    flMesh.rotation.x = wheelSpinAngle;
    frMesh.rotation.x = wheelSpinAngle;
    rlMesh.rotation.x = wheelSpinAngle;
    rrMesh.rotation.x = wheelSpinAngle;

    const speedFactor = clamp(Math.abs(forwardSpeed) / 28, 0, 1);
    const targetRoll = -clamp(steer, -1, 1) * speedFactor * (drifting ? 0.045 : 0.025);
    const targetPitch = braking ? 0.025 : nitroActive ? -0.02 : 0;
    chassisGroup.rotation.z += (targetRoll - chassisGroup.rotation.z) * Math.min(1, 10 * dt);
    chassisGroup.rotation.x += (targetPitch - chassisGroup.rotation.x) * Math.min(1, 10 * dt);

    const brakeBool = Boolean(braking);
    if (brakeBool !== lastBrakingState) {
      lastBrakingState = brakeBool;
      const bAttr = brakeGeom.attributes.color;
      const r = brakeBool ? 1.0 : 0.45;
      const g = brakeBool ? 0.14 : 0.03;
      const b = brakeBool ? 0.18 : 0.05;
      for (let i = 0; i < bAttr.count; i++) {
        bAttr.array[i * 3] = r;
        bAttr.array[i * 3 + 1] = g;
        bAttr.array[i * 3 + 2] = b;
      }
      bAttr.needsUpdate = true;
    }

    exhaustGroup.visible = Boolean(nitroActive);
    if (nitroActive) {
      nitroAnimTime += dt * 32;
      const pulse = 0.85 + 0.35 * Math.sin(nitroAnimTime);
      const radial = 0.9 + 0.15 * Math.cos(nitroAnimTime * 1.7);
      flameL.scale.set(radial, radial, pulse);
      flameR.scale.set(radial, radial, pulse * 0.96);
    }
  }

  /**
   * Disposes all geometries, materials, and CanvasTextures owned by this model.
   */
  function dispose() {
    for (let i = 0; i < disposablesGeom.length; i++) {
      if (typeof disposablesGeom[i].dispose === 'function') disposablesGeom[i].dispose();
    }
    for (let i = 0; i < disposablesMat.length; i++) {
      if (typeof disposablesMat[i].dispose === 'function') disposablesMat[i].dispose();
    }
    for (let i = 0; i < disposablesTex.length; i++) {
      if (typeof disposablesTex[i].dispose === 'function') disposablesTex[i].dispose();
    }
    disposablesGeom.length = 0;
    disposablesMat.length = 0;
    disposablesTex.length = 0;
  }

  return { root, isPlayer, updateVisuals, applyVisual, dispose };
}
