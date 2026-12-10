import { CONFIG } from '../core/config.js';
import { EVENTS } from '../core/events.js';
import { GAME_STATES } from '../core/gameState.js';
import { createPool } from '../core/pool.js';
import { createWorldTextures } from './textures.js';
import { getDistrictAt, getDistrictInfo } from './districts.js';
import { createRoadNetwork } from './roadNetwork.js';
import { createCollisionGrid } from './collisionGrid.js';
import { createNightLighting } from './nightLighting.js';
import { createCityGenerator } from './cityGenerator.js';
import { createBeaconMarkers } from './beaconMarkers.js';
import { createCheckpointGates } from './checkpointGates.js';

const MAX_QUEUE_CAP = 64;

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Creates the Midnight Districts world system managing chunk streaming,
 * deterministic city generation, road graph, nocturnal lighting, and 2D colliders.
 * @param {object} [options={}] - Optional configuration overrides.
 * @param {object} [options.config] - Configuration object (defaults to CONFIG).
 * @param {number} [options.cellSize=50] - Spatial collision grid cell size in meters (m).
 * @returns {object} WorldSystem public API (registered as 'world').
 */
export function createWorld(options = {}) {
  let activeConfig = (options && options.config) || CONFIG;
  let roads = createRoadNetwork(activeConfig);
  const extent = activeConfig.WORLD?.DISTRICT_1_EXTENT ?? 600;
  const collisionGrid = createCollisionGrid(options.cellSize || 50, {
    includePerimeterWalls: true,
    perimeterLimit: extent + 20,
  });

  let ctx = null;
  let THREE = null;
  let scene = null;
  let bus = null;
  let textures = null;
  let lighting = null;
  let generator = null;
  let chunkPool = null;
  let beaconMarkers = null;
  let checkpointGates = null;
  let pendingBeacons = null;
  let pendingCheckpointState = null;
  let unsubQuality = null;
  let unsubRaceFinish = null;
  let unsubRaceAbort = null;
  let unsubStateChanged = null;

  let activeProfile = activeConfig.QUALITY_PROFILES.PC;
  let chunkSize = activeConfig.WORLD.CHUNK_SIZE ?? 200;
  let frameGenBudgetMs = activeConfig.BUDGETS?.CHUNK?.frameGenBudgetMs ?? 4;

  const activeChunks = [];
  const genQueueCx = new Int32Array(MAX_QUEUE_CAP);
  const genQueueCz = new Int32Array(MAX_QUEUE_CAP);
  const genQueueDist = new Int32Array(MAX_QUEUE_CAP);
  let genQueueLen = 0;
  let centerCx = 999999;
  let centerCz = 999999;
  let needsChunkSync = false;
  let currentDistrictId = null;

  function applyPropDensity(chunk) {
    const density = activeProfile?.propDensity ?? 1.0;
    if (chunk.lampPoles) {
      const count = chunk.maxLamps > 0 ? Math.max(1, Math.round(chunk.maxLamps * density)) : 0;
      chunk.lampPoles.count = count;
      if (chunk.lampGlows) chunk.lampGlows.count = count;
    }
    if (chunk.bollards) {
      chunk.bollards.count = chunk.maxBollards > 0 ? Math.max(1, Math.round(chunk.maxBollards * density)) : 0;
    }
  }

  function isChunkActive(cx, cz) {
    for (let i = 0; i < activeChunks.length; i++) {
      if (activeChunks[i].cx === cx && activeChunks[i].cz === cz) return true;
    }
    return false;
  }

  function loadChunkImmediate(cx, cz) {
    if (!generator || !chunkPool || isChunkActive(cx, cz)) return;
    const pooled = chunkPool.acquire();
    generator.generateChunk(cx, cz, pooled);
    applyPropDensity(pooled);
    if (scene && typeof scene.add === 'function') scene.add(pooled.group);
    collisionGrid.addChunkColliders(pooled.key, pooled.colliders);
    activeChunks.push(pooled);
    if (bus && typeof bus.emit === 'function') {
      bus.emit(EVENTS.CHUNK_LOADED, { cx: pooled.cx, cz: pooled.cz, key: pooled.key });
    }
  }

  function unloadChunkAt(index) {
    const chunk = activeChunks[index];
    const lastIdx = activeChunks.length - 1;
    if (index !== lastIdx) activeChunks[index] = activeChunks[lastIdx];
    activeChunks.pop();
    const { cx, cz, key } = chunk;
    collisionGrid.removeChunkColliders(key);
    chunkPool.release(chunk);
    if (bus && typeof bus.emit === 'function') {
      bus.emit(EVENTS.CHUNK_UNLOADED, { cx, cz, key });
    }
  }

  function syncChunkWindow(tcx, tcz) {
    centerCx = tcx;
    centerCz = tcz;
    const radius = activeProfile?.chunkRadius ?? 1;

    for (let i = activeChunks.length - 1; i >= 0; i--) {
      const c = activeChunks[i];
      const dx = c.cx < tcx ? tcx - c.cx : c.cx - tcx;
      const dz = c.cz < tcz ? tcz - c.cz : c.cz - tcz;
      if ((dx > dz ? dx : dz) > radius) unloadChunkAt(i);
    }

    genQueueLen = 0;
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (genQueueLen >= MAX_QUEUE_CAP) break;
        const cx = (tcx + dx) || 0;
        const cz = (tcz + dz) || 0;
        if (!isChunkActive(cx, cz)) {
          genQueueCx[genQueueLen] = cx;
          genQueueCz[genQueueLen] = cz;
          genQueueDist[genQueueLen] = dx * dx + dz * dz;
          genQueueLen++;
        }
      }
    }

    for (let i = 1; i < genQueueLen; i++) {
      const d = genQueueDist[i];
      const x = genQueueCx[i];
      const z = genQueueCz[i];
      let j = i - 1;
      while (j >= 0 && genQueueDist[j] > d) {
        genQueueDist[j + 1] = genQueueDist[j];
        genQueueCx[j + 1] = genQueueCx[j];
        genQueueCz[j + 1] = genQueueCz[j];
        j--;
      }
      genQueueDist[j + 1] = d;
      genQueueCx[j + 1] = x;
      genQueueCz[j + 1] = z;
    }
  }

  /**
   * Updates 3D race beacon markers in the district. Passing [] or null hides all markers.
   * @param {Array<object> | null} beacons - Beacon descriptor array (positions & radius in meters).
   */
  function setBeaconMarkers(beacons) {
    pendingBeacons = beacons || null;
    if (beaconMarkers) {
      beaconMarkers.setBeacons(beacons);
    }
  }

  /**
   * Updates the active 3D checkpoint portal, directional chevron, and next-gate preview.
   * Passing null hides all checkpoint geometry.
   * @param {object | null} state - Checkpoint state descriptor or null.
   */
  function setCheckpointState(state) {
    pendingCheckpointState = state || null;
    if (checkpointGates) {
      checkpointGates.setState(state);
    }
  }

  /**
   * Immediately hides all checkpoint geometry in the scene.
   */
  function clearCheckpoints() {
    pendingCheckpointState = null;
    if (checkpointGates) {
      checkpointGates.clear();
    }
  }

  /**
   * Initializes lighting, shared textures, chunk pool, road network, 3D markers, and spawn chunk.
   * Tolerates headless execution in Node/tests when THREE or scene are omitted.
   * @param {object} [sharedCtx={}] - Shared GameContext from engine.
   */
  function init(sharedCtx = {}) {
    ctx = sharedCtx || {};
    THREE = ctx.THREE || null;
    scene = ctx.scene || null;
    bus = ctx.bus || null;
    if (ctx.config) {
      activeConfig = ctx.config;
      roads = createRoadNetwork(activeConfig);
    }
    chunkSize = activeConfig.WORLD.CHUNK_SIZE ?? 200;
    frameGenBudgetMs = activeConfig.BUDGETS?.CHUNK?.frameGenBudgetMs ?? 4;
    const qName = ctx.perf?.getQuality ? ctx.perf.getQuality() : 'PC';
    activeProfile = activeConfig.QUALITY_PROFILES[qName] || activeConfig.QUALITY_PROFILES.PC;

    collisionGrid.clear();
    collisionGrid.addPerimeterWalls((activeConfig.WORLD?.DISTRICT_1_EXTENT ?? 600) + 20);

    if (THREE && typeof THREE.Group === 'function') {
      textures = createWorldTextures(THREE);
      lighting = createNightLighting(THREE, scene, activeConfig, activeProfile);
      generator = createCityGenerator({ THREE, config: activeConfig, textures });

      chunkPool = createPool({
        initialSize: 9,
        create() {
          return {
            cx: 0, cz: 0, key: '', group: new THREE.Group(), colliders: [],
            disposableGeos: [], lampPoles: null, lampGlows: null, bollards: null, maxLamps: 0, maxBollards: 0,
          };
        },
        reset(chunk) {
          if (chunk.group && scene && typeof scene.remove === 'function') scene.remove(chunk.group);
          if (chunk.group && typeof chunk.group.clear === 'function') chunk.group.clear();
          for (let i = 0; i < chunk.disposableGeos.length; i++) {
            const geo = chunk.disposableGeos[i];
            if (geo && typeof geo.dispose === 'function') geo.dispose();
          }
          chunk.disposableGeos.length = 0;
          if (chunk.lampPoles?.dispose) chunk.lampPoles.dispose();
          if (chunk.lampGlows?.dispose) chunk.lampGlows.dispose();
          if (chunk.bollards?.dispose) chunk.bollards.dispose();
          chunk.lampPoles = null;
          chunk.lampGlows = null;
          chunk.bollards = null;
          chunk.maxLamps = 0;
          chunk.maxBollards = 0;
          chunk.colliders.length = 0;
          chunk.key = '';
        },
      });
    }

    beaconMarkers = createBeaconMarkers(THREE, activeConfig);
    checkpointGates = createCheckpointGates(THREE, activeConfig);
    if (scene && typeof scene.add === 'function') {
      if (beaconMarkers.group) scene.add(beaconMarkers.group);
      if (checkpointGates.group) scene.add(checkpointGates.group);
    }
    if (pendingBeacons !== null) {
      beaconMarkers.setBeacons(pendingBeacons);
    }
    if (pendingCheckpointState !== null) {
      checkpointGates.setState(pendingCheckpointState);
    }

    if (bus && typeof bus.on === 'function') {
      unsubQuality = bus.on(EVENTS.QUALITY_CHANGED, (payload) => {
        const next = payload?.profile || activeConfig.QUALITY_PROFILES[payload?.current];
        if (!next) return;
        activeProfile = next;
        if (lighting) lighting.applyQuality(activeProfile);
        for (let i = 0; i < activeChunks.length; i++) applyPropDensity(activeChunks[i]);
        needsChunkSync = true;
      });
      unsubRaceFinish = bus.on(EVENTS.RACE_FINISH, () => {
        clearCheckpoints();
      });
      unsubRaceAbort = bus.on(EVENTS.RACE_ABORT, () => {
        clearCheckpoints();
      });
      unsubStateChanged = bus.on(EVENTS.STATE_CHANGED, (payload) => {
        if (payload && payload.current === GAME_STATES.FREE_ROAM) {
          clearCheckpoints();
        }
      });
    }

    const spawn = roads.getSpawnPoint();
    const scx = Math.round(spawn.x / chunkSize) || 0;
    const scz = Math.round(spawn.z / chunkSize) || 0;
    loadChunkImmediate(scx, scz);

    currentDistrictId = getDistrictAt(spawn.x, spawn.z);
    if (bus && typeof bus.emit === 'function') {
      const info = getDistrictInfo(currentDistrictId);
      bus.emit(EVENTS.DISTRICT_ENTERED, {
        districtId: currentDistrictId,
        name: info ? info.name : currentDistrictId,
        prevDistrictId: null,
      });
    }
    syncChunkWindow(scx, scz);
  }

  /**
   * Fixed-timestep update: updates chunk streaming within <= 4 ms/frame, district checks, and markers.
   * @param {number} dt - Fixed timestep in seconds (s).
   * @param {{ x: number, z: number }} [playerPosOverride] - Optional player position in meters (m).
   */
  function update(dt, playerPosOverride) {
    let px = 0;
    let pz = 0;
    if (playerPosOverride) {
      px = playerPosOverride.x || 0;
      pz = playerPosOverride.z || 0;
    } else if (ctx && typeof ctx.getSystem === 'function') {
      const car = ctx.getSystem('playerCar');
      const st = car && typeof car.getState === 'function' ? car.getState() : null;
      if (st && st.position) {
        px = st.position.x;
        pz = st.position.z;
      }
    }

    const nextDist = getDistrictAt(px, pz);
    if (nextDist !== currentDistrictId) {
      const prev = currentDistrictId;
      currentDistrictId = nextDist;
      if (bus && typeof bus.emit === 'function') {
        const info = getDistrictInfo(nextDist);
        bus.emit(EVENTS.DISTRICT_ENTERED, {
          districtId: nextDist,
          name: info ? info.name : nextDist,
          prevDistrictId: prev,
        });
      }
    }

    if (lighting) lighting.updateTarget(px, pz);

    const tcx = Math.round(px / chunkSize) || 0;
    const tcz = Math.round(pz / chunkSize) || 0;
    if (tcx !== centerCx || tcz !== centerCz || needsChunkSync) {
      syncChunkWindow(tcx, tcz);
      needsChunkSync = false;
    }

    if (genQueueLen > 0 && generator && chunkPool) {
      const startMs = nowMs();
      while (genQueueLen > 0) {
        const qCx = genQueueCx[0];
        const qCz = genQueueCz[0];
        for (let i = 1; i < genQueueLen; i++) {
          genQueueCx[i - 1] = genQueueCx[i];
          genQueueCz[i - 1] = genQueueCz[i];
          genQueueDist[i - 1] = genQueueDist[i];
        }
        genQueueLen--;
        loadChunkImmediate(qCx, qCz);
        if (nowMs() - startMs >= frameGenBudgetMs) break;
      }
    } else if (!generator || !chunkPool) {
      genQueueLen = 0;
    }

    if (beaconMarkers) beaconMarkers.update(dt);
    if (checkpointGates) checkpointGates.update(dt);
  }

  /**
   * Per-frame visual render hook interpolating 3D beacon and checkpoint animations (0 allocations).
   * @param {number} alpha - Interpolation factor in [0, 1).
   */
  function render(alpha) {
    if (beaconMarkers) beaconMarkers.render(alpha);
    if (checkpointGates) checkpointGates.render(alpha);
  }

  /**
   * Disposes all active chunks, 3D markers, GPU geometries, materials, textures, lights, and listeners.
   */
  function dispose() {
    if (unsubQuality) { unsubQuality(); unsubQuality = null; }
    if (unsubRaceFinish) { unsubRaceFinish(); unsubRaceFinish = null; }
    if (unsubRaceAbort) { unsubRaceAbort(); unsubRaceAbort = null; }
    if (unsubStateChanged) { unsubStateChanged(); unsubStateChanged = null; }

    for (let i = activeChunks.length - 1; i >= 0; i--) unloadChunkAt(i);
    if (chunkPool) {
      chunkPool.releaseAll();
      chunkPool = null;
    }
    genQueueLen = 0;
    centerCx = 999999;
    centerCz = 999999;
    needsChunkSync = false;
    currentDistrictId = null;
    pendingBeacons = null;
    pendingCheckpointState = null;
    collisionGrid.clear();

    if (beaconMarkers) {
      if (beaconMarkers.group && scene && typeof scene.remove === 'function') {
        scene.remove(beaconMarkers.group);
      }
      beaconMarkers.dispose();
      beaconMarkers = null;
    }
    if (checkpointGates) {
      if (checkpointGates.group && scene && typeof scene.remove === 'function') {
        scene.remove(checkpointGates.group);
      }
      checkpointGates.dispose();
      checkpointGates = null;
    }
    if (generator) { generator.dispose(); generator = null; }
    if (lighting) { lighting.dispose(); lighting = null; }
    if (textures) { textures.dispose(); textures = null; }
  }

  /**
   * Queries static colliders intersecting circle (x, z, radius) with zero allocations.
   * @param {number} x - Center X in meters (m).
   * @param {number} z - Center Z in meters (m).
   * @param {number} radius - Search radius in meters (m).
   * @param {Array<object>} outArray - Preallocated array cleared and populated.
   * @returns {number} Count of colliders written.
   */
  function queryColliders(x, z, radius, outArray) {
    return collisionGrid.queryColliders(x, z, radius, outArray);
  }

  /**
   * Returns an unobstructed road spawn position in District 1.
   * @returns {{ x: number, y: number, z: number, heading: number }} Spawn pose (m, rad).
   */
  function getSpawnPoint() {
    return roads.getSpawnPoint();
  }

  return {
    init,
    update,
    render,
    dispose,
    queryColliders,
    roads: {
      nearestRoad: (x, z, out) => roads.nearestRoad(x, z, out),
      getLanePath: (fromId, toId, outPoints) => roads.getLanePath(fromId, toId, outPoints),
      getGraph: () => roads.getGraph(),
      getSpawnPoint: () => roads.getSpawnPoint(),
    },
    getDistrictAt,
    getSpawnPoint,
    setBeaconMarkers,
    setCheckpointState,
    clearCheckpoints,
    getLoadedChunkCount: () => activeChunks.length,
    getQueuedChunkCount: () => genQueueLen,
  };
}
