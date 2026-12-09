const SKY_COLOR = 0x050712;
const FOG_COLOR = 0x060918;
const HEMI_SKY_COLOR = 0x3b5296;
const HEMI_GROUND_COLOR = 0x16223d;
const MOON_COLOR = 0x94b0ff;
const SHADOW_MAP_SIZE = 1024;
const SHADOW_RANGE = 110;

/**
 * Creates nocturnal atmospheric lighting: sky backdrop, HemisphereLight, directional moonlight
 * (with optional <=1024 shadow map on PC), and FogExp2 synced with quality profiles.
 * @param {typeof import('three')} THREE - Three.js namespace.
 * @param {THREE.Scene} scene - Target Three.js scene.
 * @param {object} config - Global CONFIG object.
 * @param {object} initialProfile - Active quality profile object from CONFIG.QUALITY_PROFILES.
 * @returns {{
 *   applyQuality: (profile: object) => void,
 *   updateTarget: (x: number, z: number) => void,
 *   dispose: () => void
 * }} NightLighting controller API.
 */
export function createNightLighting(THREE, scene, config, initialProfile) {
  const profile =
    initialProfile ||
    (config && config.QUALITY_PROFILES && config.QUALITY_PROFILES.PC) || {
      shadows: false,
      fogDensity: 0.003,
    };

  if (scene) {
    if (typeof THREE.Color === 'function') {
      scene.background = new THREE.Color(SKY_COLOR);
    }
    if (typeof THREE.FogExp2 === 'function') {
      scene.fog = new THREE.FogExp2(FOG_COLOR, profile.fogDensity ?? 0.003);
    }
  }

  const hemiLight =
    typeof THREE.HemisphereLight === 'function'
      ? new THREE.HemisphereLight(HEMI_SKY_COLOR, HEMI_GROUND_COLOR, 1.15)
      : null;
  if (hemiLight && scene && typeof scene.add === 'function') {
    scene.add(hemiLight);
  }

  const moonLight =
    typeof THREE.DirectionalLight === 'function'
      ? new THREE.DirectionalLight(MOON_COLOR, 0.85)
      : null;

  if (moonLight) {
    moonLight.position.set(70, 140, -55);
    moonLight.castShadow = Boolean(profile.shadows);
    if (moonLight.shadow) {
      moonLight.shadow.mapSize.width = SHADOW_MAP_SIZE;
      moonLight.shadow.mapSize.height = SHADOW_MAP_SIZE;
      moonLight.shadow.bias = -0.0005;
      if (moonLight.shadow.camera) {
        moonLight.shadow.camera.near = 10;
        moonLight.shadow.camera.far = 340;
        moonLight.shadow.camera.left = -SHADOW_RANGE;
        moonLight.shadow.camera.right = SHADOW_RANGE;
        moonLight.shadow.camera.top = SHADOW_RANGE;
        moonLight.shadow.camera.bottom = -SHADOW_RANGE;
        if (typeof moonLight.shadow.camera.updateProjectionMatrix === 'function') {
          moonLight.shadow.camera.updateProjectionMatrix();
        }
      }
    }
    if (scene && typeof scene.add === 'function') {
      scene.add(moonLight);
      if (moonLight.target) {
        scene.add(moonLight.target);
      }
    }
  }

  let lastQuantX = 999999;
  let lastQuantZ = 999999;

  /**
   * Applies quality profile changes to fog density and moonlight shadow casting.
   * @param {object} nextProfile - Quality profile from CONFIG.QUALITY_PROFILES.
   */
  function applyQuality(nextProfile) {
    if (!nextProfile) return;
    if (scene && scene.fog && nextProfile.fogDensity !== undefined) {
      scene.fog.density = nextProfile.fogDensity;
    }
    if (moonLight) {
      moonLight.castShadow = Boolean(nextProfile.shadows);
    }
  }

  /**
   * Keeps directional shadow frustum centered near the player (texel-snapped, zero allocations).
   * @param {number} x - Target world X in meters (m).
   * @param {number} z - Target world Z in meters (m).
   */
  function updateTarget(x, z) {
    if (!moonLight || !moonLight.castShadow) return;
    const snap = 4;
    const qx = Math.round(x / snap) * snap;
    const qz = Math.round(z / snap) * snap;
    if (qx === lastQuantX && qz === lastQuantZ) return;
    lastQuantX = qx;
    lastQuantZ = qz;

    moonLight.position.set(qx + 70, 140, qz - 55);
    if (moonLight.target && moonLight.target.position) {
      moonLight.target.position.set(qx, 0, qz);
      if (typeof moonLight.target.updateMatrixWorld === 'function') {
        moonLight.target.updateMatrixWorld();
      }
    }
  }

  /**
   * Removes created lights from the scene and disposes GPU shadow resources.
   */
  function dispose() {
    if (hemiLight) {
      if (scene && typeof scene.remove === 'function') scene.remove(hemiLight);
      if (typeof hemiLight.dispose === 'function') hemiLight.dispose();
    }
    if (moonLight) {
      if (scene && typeof scene.remove === 'function') {
        scene.remove(moonLight);
        if (moonLight.target) scene.remove(moonLight.target);
      }
      if (moonLight.shadow && moonLight.shadow.map && typeof moonLight.shadow.map.dispose === 'function') {
        moonLight.shadow.map.dispose();
      }
      if (typeof moonLight.dispose === 'function') moonLight.dispose();
    }
  }

  return {
    applyQuality,
    updateTarget,
    dispose,
  };
}
