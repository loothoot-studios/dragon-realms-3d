import { CONFIG } from '../core/config.js';
import { createRng, hashCoords } from '../core/rng.js';
import { DISTRICTS } from './districts.js';
import { createGeomBuilder, createPropGeometries } from './chunkGeometry.js';

const COLOR_SCRATCH = [1, 1, 1];
const NEON_SWATCHES = [
  [0.76, 0.80],
  [0.82, 0.86],
  [0.88, 0.92],
  [0.94, 0.98],
];

/**
 * Converts a 24-bit hex color integer to normalized RGB into out[0..2].
 * @param {number} hex
 * @param {number[]} out
 */
function hexToRgb(hex, out) {
  out[0] = ((hex >> 16) & 255) / 255;
  out[1] = ((hex >> 8) & 255) / 255;
  out[2] = (hex & 255) / 255;
}

/**
 * Creates a deterministic procedural city chunk generator for Midnight Districts.
 * Each 200x200 m chunk respects <= 8 draw calls and <= 25,000 triangles.
 * @param {object} options
 * @param {typeof import('three')} options.THREE - Three.js namespace.
 * @param {object} [options.config=CONFIG] - Global configuration object.
 * @param {object} options.textures - Shared texture bundle from createWorldTextures().
 * @returns {{
 *   generateChunk: (cx: number, cz: number, targetChunk?: object) => object,
 *   dispose: () => void
 * }} CityGenerator API.
 */
export function createCityGenerator({ THREE, config = CONFIG, textures }) {
  const worldCfg = (config && config.WORLD) || CONFIG.WORLD;
  const CHUNK_SIZE = worldCfg.CHUNK_SIZE ?? 200;
  const HALF_CHUNK = CHUNK_SIZE * 0.5;
  const ROAD_WIDTH = worldCfg.ROAD_WIDTH ?? 14;
  const HALF_ROAD = ROAD_WIDTH * 0.5;
  const SIDEWALK_WIDTH = worldCfg.SIDEWALK_WIDTH ?? 3;
  const CORRIDOR_HALF = HALF_ROAD + SIDEWALK_WIDTH;
  const EXTENT = worldCfg.DISTRICT_1_EXTENT ?? 600;
  const GRID_HALF = Math.max(1, Math.round(EXTENT / CHUNK_SIZE));
  const SEED = worldCfg.SEED ?? 1337420;

  const mats = {
    road: new THREE.MeshLambertMaterial({ map: textures.asphalt }),
    sidewalk: new THREE.MeshLambertMaterial({ map: textures.sidewalk }),
    building: new THREE.MeshLambertMaterial({
      map: textures.buildingDiffuse,
      emissive: 0xffffff,
      emissiveMap: textures.buildingEmissive,
      emissiveIntensity: 1.15,
      vertexColors: true,
    }),
    neon: new THREE.MeshBasicMaterial({ map: textures.neon }),
    lampPole: new THREE.MeshLambertMaterial({ color: 0x222938 }),
    lampGlow: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    bollard: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  };

  const propGeos = createPropGeometries(THREE);
  const roadBld = createGeomBuilder(THREE, 256, 384, false);
  const swBld = createGeomBuilder(THREE, 512, 768, false);
  const bldBld = createGeomBuilder(THREE, 4096, 6144, true);
  const neonBld = createGeomBuilder(THREE, 2048, 3072, false);

  const tempObj = new THREE.Object3D();
  const tempColor = new THREE.Color();
  const neonColors = DISTRICTS.district_1.palette.colors;
  const buildingTints = DISTRICTS.district_1.palette.buildingTints;

  function addNeonBillboard(x, y, z, w, h, facing, panelIdx) {
    const col = panelIdx & 3;
    const row = (panelIdx >> 2) & 1;
    const u0 = col * 0.25 + 0.015;
    const u1 = (col + 1) * 0.25 - 0.015;
    const v0 = (1 - row) * 0.5 + 0.025;
    const v1 = (2 - row) * 0.5 - 0.025;
    const hw = w * 0.5;
    const hh = h * 0.5;
    if (facing === 0) {
      neonBld.pushQuad(x - hw, y - hh, z, u0, v0, x + hw, y - hh, z, u1, v0, x + hw, y + hh, z, u1, v1, x - hw, y + hh, z, u0, v1, 0, 0, 1);
    } else if (facing === 1) {
      neonBld.pushQuad(x + hw, y - hh, z, u0, v0, x - hw, y - hh, z, u1, v0, x - hw, y + hh, z, u1, v1, x + hw, y + hh, z, u0, v1, 0, 0, -1);
    } else if (facing === 2) {
      neonBld.pushQuad(x, y - hh, z + hw, u0, v0, x, y - hh, z - hw, u1, v0, x, y + hh, z - hw, u1, v1, x, y + hh, z + hw, u0, v1, 1, 0, 0);
    } else {
      neonBld.pushQuad(x, y - hh, z - hw, u0, v0, x, y - hh, z + hw, u1, v0, x, y + hh, z + hw, u1, v1, x, y + hh, z - hw, u0, v1, -1, 0, 0);
    }
  }

  function addRoadArmZ(zMin, zMax, isOpen, vRep, sign) {
    if (isOpen) {
      roadBld.pushQuad(-HALF_ROAD, 0, zMin, 0.015, 0, -HALF_ROAD, 0, zMax, 0.015, vRep, HALF_ROAD, 0, zMax, 0.485, vRep, HALF_ROAD, 0, zMin, 0.485, 0, 0, 1, 0);
      const cw0 = sign < 0 ? -CORRIDOR_HALF : HALF_ROAD;
      const cw1 = sign < 0 ? -HALF_ROAD : CORRIDOR_HALF;
      roadBld.pushQuad(-HALF_ROAD, 0, cw0, 0.76, 0.1, -HALF_ROAD, 0, cw1, 0.76, 0.9, HALF_ROAD, 0, cw1, 0.99, 0.9, HALF_ROAD, 0, cw0, 0.99, 0.1, 0, 1, 0);
    } else {
      const a0 = sign < 0 ? -20 : HALF_ROAD;
      const a1 = sign < 0 ? -HALF_ROAD : 20;
      roadBld.pushQuad(-HALF_ROAD, 0, a0, 0.52, 0.05, -HALF_ROAD, 0, a1, 0.52, 0.95, HALF_ROAD, 0, a1, 0.73, 0.95, HALF_ROAD, 0, a0, 0.73, 0.05, 0, 1, 0);
      const sw0 = sign < 0 ? -HALF_CHUNK : 20;
      const sw1 = sign < 0 ? -20 : HALF_CHUNK;
      swBld.addBox(-HALF_ROAD, 0, sw0, HALF_ROAD, 0.16, sw1, 0, 2, 1, 10, 0, 2, 1, 1, 1, true);
      addNeonBillboard(0, 1.0, sign * 19.8, 14, 1.6, sign < 0 ? 0 : 1, 6);
      const b0 = sign < 0 ? -20.2 : 19.8;
      const b1 = sign < 0 ? -19.8 : 20.2;
      neonBld.addBox(-HALF_CHUNK, 0.2, b0, HALF_CHUNK, 1.4, b1, 0.88, 0.92, 0.45, 0.45, 0.88, 0.92, 1, 1, 1, true);
    }
  }

  function addRoadArmX(xMin, xMax, isOpen, vRep, sign) {
    if (isOpen) {
      roadBld.pushQuad(xMin, 0, -HALF_ROAD, 0.015, 0, xMin, 0, HALF_ROAD, 0.485, 0, xMax, 0, HALF_ROAD, 0.485, vRep, xMax, 0, -HALF_ROAD, 0.015, vRep, 0, 1, 0);
      const cw0 = sign < 0 ? -CORRIDOR_HALF : HALF_ROAD;
      const cw1 = sign < 0 ? -HALF_ROAD : CORRIDOR_HALF;
      roadBld.pushQuad(cw0, 0, -HALF_ROAD, 0.76, 0.1, cw0, 0, HALF_ROAD, 0.99, 0.1, cw1, 0, HALF_ROAD, 0.99, 0.9, cw1, 0, -HALF_ROAD, 0.76, 0.9, 0, 1, 0);
    } else {
      const a0 = sign < 0 ? -20 : HALF_ROAD;
      const a1 = sign < 0 ? -HALF_ROAD : 20;
      roadBld.pushQuad(a0, 0, -HALF_ROAD, 0.52, 0.05, a0, 0, HALF_ROAD, 0.73, 0.05, a1, 0, HALF_ROAD, 0.73, 0.95, a1, 0, -HALF_ROAD, 0.52, 0.95, 0, 1, 0);
      const sw0 = sign < 0 ? -HALF_CHUNK : 20;
      const sw1 = sign < 0 ? -20 : HALF_CHUNK;
      swBld.addBox(sw0, 0, -HALF_ROAD, sw1, 0.16, HALF_ROAD, 0, 10, 1, 2, 0, 10, 1, 1, 1, true);
      addNeonBillboard(sign * 19.8, 1.0, 0, 14, 1.6, sign < 0 ? 2 : 3, 6);
      const b0 = sign < 0 ? -20.2 : 19.8;
      const b1 = sign < 0 ? -19.8 : 20.2;
      neonBld.addBox(b0, 0.2, -HALF_CHUNK, b1, 1.4, HALF_CHUNK, 0.88, 0.92, 0.45, 0.45, 0.88, 0.92, 1, 1, 1, true);
    }
  }

  function buildGroundAndRoads(cx, cz) {
    const insideGrid = Math.abs(cx) <= GRID_HALF && Math.abs(cz) <= GRID_HALF;
    if (!insideGrid) {
      swBld.pushQuad(-HALF_CHUNK, 0, -HALF_CHUNK, 0, 0, -HALF_CHUNK, 0, HALF_CHUNK, 0, 12, HALF_CHUNK, 0, HALF_CHUNK, 12, 12, HALF_CHUNK, 0, -HALF_CHUNK, 12, 0, 0, 1, 0);
      return;
    }

    // Center intersection pad
    roadBld.pushQuad(-HALF_ROAD, 0, -HALF_ROAD, 0.52, 0.05, -HALF_ROAD, 0, HALF_ROAD, 0.52, 0.95, HALF_ROAD, 0, HALF_ROAD, 0.73, 0.95, HALF_ROAD, 0, -HALF_ROAD, 0.73, 0.05, 0, 1, 0);

    const vRep = (HALF_CHUNK - CORRIDOR_HALF) / 16;
    addRoadArmZ(-HALF_CHUNK, -CORRIDOR_HALF, cz > -GRID_HALF, vRep, -1);
    addRoadArmZ(CORRIDOR_HALF, HALF_CHUNK, cz < GRID_HALF, vRep, 1);
    addRoadArmX(-HALF_CHUNK, -CORRIDOR_HALF, cx > -GRID_HALF, vRep, -1);
    addRoadArmX(CORRIDOR_HALF, HALF_CHUNK, cx < GRID_HALF, vRep, 1);

    const signs = [-1, 1];
    for (let sx = 0; sx < 2; sx++) {
      for (let sz = 0; sz < 2; sz++) {
        const qx = signs[sx];
        const qz = signs[sz];
        const minX = qx > 0 ? HALF_ROAD : -HALF_CHUNK;
        const maxX = qx > 0 ? HALF_CHUNK : -HALF_ROAD;
        const minZ = qz > 0 ? HALF_ROAD : -HALF_CHUNK;
        const maxZ = qz > 0 ? HALF_CHUNK : -HALF_ROAD;
        swBld.addBox(minX, 0, minZ, maxX, 0.16, maxZ, 0, 12, 1, 12, 0, 12, 1, 1, 1, true);
      }
    }
  }

  function buildBuildingsAndColliders(cx, cz, rng, colliders) {
    const worldX0 = cx * CHUNK_SIZE;
    const worldZ0 = cz * CHUNK_SIZE;
    const insideGrid = Math.abs(cx) <= GRID_HALF && Math.abs(cz) <= GRID_HALF;
    const minH = DISTRICTS.district_1.buildingHeightRange.min;
    const maxH = DISTRICTS.district_1.buildingHeightRange.max;
    const signs = [-1, 1];

    if (!insideGrid) {
      for (let i = 0; i < 4; i++) {
        const bx = rng.range(-85, 45);
        const bz = rng.range(-85, 45);
        const bw = rng.range(24, 38);
        const bd = rng.range(24, 38);
        const bh = rng.range(20, 52);
        const strip = rng.int(0, 3);
        hexToRgb(buildingTints[i & 3], COLOR_SCRATCH);
        bldBld.addBox(bx, 0, bz, bx + bw, bh, bz + bd, strip * 0.25 + 0.015, (strip + 1) * 0.25 - 0.015, bh / 24, 1, 0.002, 0.01, COLOR_SCRATCH[0], COLOR_SCRATCH[1], COLOR_SCRATCH[2], true);
      }
      return;
    }

    for (let sx = 0; sx < 2; sx++) {
      for (let sz = 0; sz < 2; sz++) {
        const qx = signs[sx];
        const qz = signs[sz];
        const plotMinX = qx > 0 ? 12 : -96;
        const plotMinZ = qz > 0 ? 12 : -96;
        const outEast = cx === GRID_HALF && qx > 0;
        const outWest = cx === -GRID_HALF && qx < 0;
        const outSouth = cz === GRID_HALF && qz > 0;
        const outNorth = cz === -GRID_HALF && qz < 0;
        const isOutsideBarrier = outEast || outWest || outSouth || outNorth;

        for (let lx = 0; lx < 2; lx++) {
          for (let lz = 0; lz < 2; lz++) {
            const lotX = plotMinX + lx * 44;
            const lotZ = plotMinZ + lz * 44;
            let bMinX = lotX + rng.range(2.5, 6.0);
            let bMaxX = lotX + 40 - rng.range(2.5, 6.0);
            let bMinZ = lotZ + rng.range(2.5, 6.0);
            let bMaxZ = lotZ + 40 - rng.range(2.5, 6.0);

            if (outEast && bMinX < 25) bMinX = 25;
            if (outWest && bMaxX > -25) bMaxX = -25;
            if (outSouth && bMinZ < 25) bMinZ = 25;
            if (outNorth && bMaxZ > -25) bMaxZ = -25;
            if (bMaxX - bMinX < 10 || bMaxZ - bMinZ < 10) continue;

            const height = rng.range(minH, maxH);
            const strip = rng.int(0, 3);
            const u0 = strip * 0.25 + 0.015;
            const u1 = (strip + 1) * 0.25 - 0.015;
            hexToRgb(buildingTints[rng.int(0, buildingTints.length - 1)], COLOR_SCRATCH);

            const hasSetback = height > 34 && rng.bool(0.55);
            const baseH = hasSetback ? height * 0.68 : height;
            bldBld.addBox(bMinX, 0.16, bMinZ, bMaxX, baseH, bMaxZ, u0, u1, baseH / 24, 1, 0.002, 0.01, COLOR_SCRATCH[0], COLOR_SCRATCH[1], COLOR_SCRATCH[2], true);

            if (hasSetback) {
              const insetX = (bMaxX - bMinX) * 0.18;
              const insetZ = (bMaxZ - bMinZ) * 0.18;
              bldBld.addBox(bMinX + insetX, baseH, bMinZ + insetZ, bMaxX - insetX, height, bMaxZ - insetZ, u0, u1, (height - baseH) / 24, 1, 0.002, 0.01, COLOR_SCRATCH[0], COLOR_SCRATCH[1], COLOR_SCRATCH[2], true);
            }

            if (rng.bool(0.65)) {
              const sw = NEON_SWATCHES[rng.int(0, 3)];
              neonBld.addBox(bMinX - 0.12, baseH - 0.55, bMinZ - 0.12, bMaxX + 0.12, baseH, bMaxZ + 0.12, sw[0], sw[1], 0.4, 0.4, sw[0], sw[1], 1, 1, 1, false);
            }

            if (!isOutsideBarrier && ((lx === 0 && qx > 0) || (lx === 1 && qx < 0) || (lz === 0 && qz > 0) || (lz === 1 && qz < 0))) {
              const signPanel = rng.int(0, 5);
              const signY = rng.range(5.5, Math.min(14, baseH - 3));
              if ((qx > 0 && lx === 0) || (qx < 0 && lx === 1)) {
                addNeonBillboard(qx > 0 ? bMinX - 0.18 : bMaxX + 0.18, signY, (bMinZ + bMaxZ) * 0.5, Math.min(9, (bMaxZ - bMinZ) * 0.55), 3.6, qx > 0 ? 3 : 2, signPanel);
              } else {
                addNeonBillboard((bMinX + bMaxX) * 0.5, signY, qz > 0 ? bMinZ - 0.18 : bMaxZ + 0.18, Math.min(9, (bMaxX - bMinX) * 0.55), 3.6, qz > 0 ? 1 : 0, signPanel);
              }
            }

            if (!isOutsideBarrier) {
              const wMinX = worldX0 + bMinX;
              const wMaxX = worldX0 + bMaxX;
              const wMinZ = worldZ0 + bMinZ;
              const wMaxZ = worldZ0 + bMaxZ;
              const halfW = (wMaxX - wMinX) * 0.5;
              const halfD = (wMaxZ - wMinZ) * 0.5;
              colliders.push({
                type: 'aabb',
                x: (wMinX + wMaxX) * 0.5,
                z: (wMinZ + wMaxZ) * 0.5,
                minX: wMinX,
                maxX: wMaxX,
                minZ: wMinZ,
                maxZ: wMaxZ,
                halfW,
                halfD,
                radius: Math.hypot(halfW, halfD),
                tag: 'building',
              });
            }
          }
        }
      }
    }
  }

  function buildInstancedProps(cx, cz, group, rng) {
    if (Math.abs(cx) > GRID_HALF || Math.abs(cz) > GRID_HALF) {
      return { lampCount: 0, bollardCount: 0, lampPoles: null, lampGlows: null, bollards: null };
    }

    const lampCoords = [];
    const bollardCoords = [];
    if (cz > -GRID_HALF) {
      lampCoords.push([-8.2, -32, 0], [8.2, -32, Math.PI], [-8.2, -74, 0], [8.2, -74, Math.PI]);
      bollardCoords.push([-8.4, -12.5], [8.4, -12.5], [-8.4, -52], [8.4, -52]);
    }
    if (cz < GRID_HALF) {
      lampCoords.push([-8.2, 32, 0], [8.2, 32, Math.PI], [-8.2, 74, 0], [8.2, 74, Math.PI]);
      bollardCoords.push([-8.4, 12.5], [8.4, 12.5], [-8.4, 52], [8.4, 52]);
    }
    if (cx > -GRID_HALF) {
      lampCoords.push([-32, -8.2, -Math.PI * 0.5], [-32, 8.2, Math.PI * 0.5], [-74, -8.2, -Math.PI * 0.5], [-74, 8.2, Math.PI * 0.5]);
      bollardCoords.push([-12.5, -8.4], [-12.5, 8.4], [-52, -8.4], [-52, 8.4]);
    }
    if (cx < GRID_HALF) {
      lampCoords.push([32, -8.2, -Math.PI * 0.5], [32, 8.2, Math.PI * 0.5], [74, -8.2, -Math.PI * 0.5], [74, 8.2, Math.PI * 0.5]);
      bollardCoords.push([12.5, -8.4], [12.5, 8.4], [52, -8.4], [52, 8.4]);
    }

    const maxLamps = lampCoords.length;
    const lampPoles = maxLamps > 0 ? new THREE.InstancedMesh(propGeos.lampPoleGeo, mats.lampPole, maxLamps) : null;
    const lampGlows = maxLamps > 0 ? new THREE.InstancedMesh(propGeos.lampGlowGeo, mats.lampGlow, maxLamps) : null;
    for (let i = 0; i < maxLamps; i++) {
      const lc = lampCoords[i];
      tempObj.position.set(lc[0], 0.16, lc[1]);
      tempObj.rotation.set(0, lc[2], 0);
      tempObj.updateMatrix();
      lampPoles.setMatrixAt(i, tempObj.matrix);
      lampGlows.setMatrixAt(i, tempObj.matrix);
      tempColor.setHex((i & 1) === 0 ? 0x9ef6ff : 0xffd699);
      lampGlows.setColorAt(i, tempColor);
    }
    if (lampPoles) {
      lampPoles.instanceMatrix.needsUpdate = true;
      lampGlows.instanceMatrix.needsUpdate = true;
      if (lampGlows.instanceColor) lampGlows.instanceColor.needsUpdate = true;
      group.add(lampPoles);
      group.add(lampGlows);
    }

    const maxBollards = bollardCoords.length;
    const bollards = maxBollards > 0 ? new THREE.InstancedMesh(propGeos.bollardGeo, mats.bollard, maxBollards) : null;
    for (let i = 0; i < maxBollards; i++) {
      const bc = bollardCoords[i];
      tempObj.position.set(bc[0], 0, bc[1]);
      tempObj.rotation.set(0, 0, 0);
      tempObj.updateMatrix();
      bollards.setMatrixAt(i, tempObj.matrix);
      tempColor.setHex(neonColors[rng.int(0, neonColors.length - 1)]);
      bollards.setColorAt(i, tempColor);
    }
    if (bollards) {
      bollards.instanceMatrix.needsUpdate = true;
      if (bollards.instanceColor) bollards.instanceColor.needsUpdate = true;
      group.add(bollards);
    }

    return { lampCount: maxLamps, bollardCount: maxBollards, lampPoles, lampGlows, bollards };
  }

  function attachLayer(chunk, bld, mat, cast, recv) {
    const geo = bld.toGeometry();
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = cast;
    mesh.receiveShadow = recv;
    chunk.group.add(mesh);
    chunk.disposableGeos.push(geo);
  }

  /**
   * Deterministically generates a 200x200 m city chunk at chunk coordinates (cx, cz).
   * @param {number} cx - Integer chunk X index.
   * @param {number} cz - Integer chunk Z index.
   * @param {object} [targetChunk] - Optional pooled chunk container to populate.
   * @returns {object} Populated chunk record with group, instanced refs, and StaticColliders.
   */
  function generateChunk(cx, cz, targetChunk) {
    const rng = createRng(hashCoords(cx, cz, SEED));
    const chunk = targetChunk || {
      cx: 0, cz: 0, key: '', group: new THREE.Group(), colliders: [],
      disposableGeos: [], lampPoles: null, lampGlows: null, bollards: null, maxLamps: 0, maxBollards: 0,
    };

    chunk.cx = cx;
    chunk.cz = cz;
    chunk.key = `${cx},${cz}`;
    chunk.colliders.length = 0;
    chunk.disposableGeos.length = 0;
    chunk.group.position.set(cx * CHUNK_SIZE, 0, cz * CHUNK_SIZE);

    roadBld.reset();
    swBld.reset();
    bldBld.reset();
    neonBld.reset();

    buildGroundAndRoads(cx, cz);
    buildBuildingsAndColliders(cx, cz, rng, chunk.colliders);

    attachLayer(chunk, roadBld, mats.road, false, true);
    attachLayer(chunk, swBld, mats.sidewalk, false, true);
    attachLayer(chunk, bldBld, mats.building, true, true);
    attachLayer(chunk, neonBld, mats.neon, false, false);

    const props = buildInstancedProps(cx, cz, chunk.group, rng);
    chunk.lampPoles = props.lampPoles;
    chunk.lampGlows = props.lampGlows;
    chunk.bollards = props.bollards;
    chunk.maxLamps = props.lampCount;
    chunk.maxBollards = props.bollardCount;
    return chunk;
  }

  /**
   * Disposes shared materials and instanced unit prop geometries.
   */
  function dispose() {
    mats.road.dispose();
    mats.sidewalk.dispose();
    mats.building.dispose();
    mats.neon.dispose();
    mats.lampPole.dispose();
    mats.lampGlow.dispose();
    mats.bollard.dispose();
    if (propGeos.lampPoleGeo) propGeos.lampPoleGeo.dispose();
    if (propGeos.lampGlowGeo) propGeos.lampGlowGeo.dispose();
    if (propGeos.bollardGeo) propGeos.bollardGeo.dispose();
  }

  return { generateChunk, dispose };
}
