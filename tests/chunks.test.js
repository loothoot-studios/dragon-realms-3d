import { CONFIG } from '../js/core/config.js';
import { EVENTS } from '../js/core/events.js';
import { createEventBus } from '../js/core/eventBus.js';
import { createRng, hashCoords } from '../js/core/rng.js';
import { DISTRICTS, getDistrictAt, getDistrictInfo } from '../js/world/districts.js';
import { createRoadNetwork } from '../js/world/roadNetwork.js';
import { createCollisionGrid } from '../js/world/collisionGrid.js';
import { createWorld } from '../js/world/chunkManager.js';
import {
  describe,
  it,
  assert,
  assertClose,
  runTests,
  isMainModule,
} from './testRunner.js';

/**
 * Creates a lightweight THREE mock for headless Node testing, tracking dispose() calls.
 * In browser tests, real Three.js from the importmap is used instead.
 * @returns {{ THREE: object, stats: { geoDisposed: number, matDisposed: number, texDisposed: number } }}
 */
function createThreeMock() {
  const stats = {
    geoDisposed: 0,
    matDisposed: 0,
    texDisposed: 0,
  };

  class MockVec3 {
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    set(x, y, z) {
      this.x = x;
      this.y = y;
      this.z = z;
      return this;
    }
    copy(v) {
      this.x = v.x;
      this.y = v.y;
      this.z = v.z;
      return this;
    }
  }

  class MockColor {
    constructor(hex = 0) {
      this.r = 0;
      this.g = 0;
      this.b = 0;
      this.setHex(hex);
    }
    setHex(hex) {
      this.r = ((hex >> 16) & 255) / 255;
      this.g = ((hex >> 8) & 255) / 255;
      this.b = (hex & 255) / 255;
      return this;
    }
  }

  class MockObject3D {
    constructor() {
      this.position = new MockVec3();
      this.rotation = new MockVec3();
      this.scale = new MockVec3(1, 1, 1);
      this.children = [];
      this.parent = null;
      this.visible = true;
      this.matrix = new Float32Array(16);
      this.matrix[0] = 1;
      this.matrix[5] = 1;
      this.matrix[10] = 1;
      this.matrix[15] = 1;
    }
    add(child) {
      if (child && this.children.indexOf(child) === -1) {
        this.children.push(child);
        child.parent = this;
      }
      return this;
    }
    remove(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) {
        this.children.splice(idx, 1);
        child.parent = null;
      }
      return this;
    }
    clear() {
      for (let i = 0; i < this.children.length; i++) {
        this.children[i].parent = null;
      }
      this.children.length = 0;
      return this;
    }
    updateMatrix() {}
    updateMatrixWorld() {}
  }

  class MockScene extends MockObject3D {
    constructor() {
      super();
      this.background = null;
      this.fog = null;
    }
  }

  class MockGroup extends MockObject3D {}

  class MockBufferAttribute {
    constructor(array, itemSize) {
      this.array = array;
      this.itemSize = itemSize;
      this.count = array ? array.length / itemSize : 0;
      this.needsUpdate = false;
    }
  }

  class MockBufferGeometry {
    constructor() {
      this.attributes = Object.create(null);
      this.index = null;
      this.boundingSphere = null;
      this.disposed = false;
    }
    setAttribute(name, attr) {
      this.attributes[name] = attr;
      return this;
    }
    setIndex(idx) {
      this.index = idx;
      return this;
    }
    computeBoundingSphere() {
      this.boundingSphere = { center: new MockVec3(), radius: 100 };
    }
    dispose() {
      if (!this.disposed) {
        this.disposed = true;
        stats.geoDisposed++;
      }
    }
  }

  class MockMaterial {
    constructor(opts = {}) {
      Object.assign(this, opts);
      this.disposed = false;
    }
    dispose() {
      if (!this.disposed) {
        this.disposed = true;
        stats.matDisposed++;
      }
    }
  }

  class MockMesh extends MockObject3D {
    constructor(geometry, material) {
      super();
      this.geometry = geometry || null;
      this.material = material || null;
      this.castShadow = false;
      this.receiveShadow = false;
    }
  }

  class MockInstancedMesh extends MockMesh {
    constructor(geometry, material, count) {
      super(geometry, material);
      this.count = count;
      this.instanceMatrix = { needsUpdate: false };
      this.instanceColor = { needsUpdate: false };
    }
    setMatrixAt() {}
    setColorAt() {}
    dispose() {}
  }

  class MockTexture {
    constructor() {
      this.isTexture = true;
      this.wrapS = 0;
      this.wrapT = 0;
      this.colorSpace = '';
      this.anisotropy = 1;
      this.needsUpdate = false;
      this.disposed = false;
    }
    dispose() {
      if (!this.disposed) {
        this.disposed = true;
        stats.texDisposed++;
      }
    }
  }

  class MockFogExp2 {
    constructor(color, density) {
      this.color = new MockColor(color);
      this.density = density;
      this.isFogExp2 = true;
    }
  }

  class MockHemisphereLight extends MockObject3D {
    constructor(skyColor, groundColor, intensity) {
      super();
      this.skyColor = skyColor;
      this.groundColor = groundColor;
      this.intensity = intensity;
    }
    dispose() {}
  }

  class MockDirectionalLight extends MockObject3D {
    constructor(color, intensity) {
      super();
      this.color = color;
      this.intensity = intensity;
      this.castShadow = false;
      this.target = new MockObject3D();
      this.shadow = {
        mapSize: { width: 512, height: 512 },
        bias: 0,
        map: { dispose() {} },
        camera: {
          near: 1,
          far: 100,
          left: -50,
          right: 50,
          top: 50,
          bottom: -50,
          updateProjectionMatrix() {},
        },
      };
    }
    dispose() {}
  }

  const THREE = {
    Vector3: MockVec3,
    Color: MockColor,
    Object3D: MockObject3D,
    Scene: MockScene,
    Group: MockGroup,
    BufferAttribute: MockBufferAttribute,
    Float32BufferAttribute: MockBufferAttribute,
    Uint16BufferAttribute: MockBufferAttribute,
    Uint32BufferAttribute: MockBufferAttribute,
    BufferGeometry: MockBufferGeometry,
    MeshLambertMaterial: MockMaterial,
    MeshBasicMaterial: MockMaterial,
    MeshStandardMaterial: MockMaterial,
    Mesh: MockMesh,
    InstancedMesh: MockInstancedMesh,
    DataTexture: MockTexture,
    CanvasTexture: MockTexture,
    FogExp2: MockFogExp2,
    HemisphereLight: MockHemisphereLight,
    DirectionalLight: MockDirectionalLight,
    RepeatWrapping: 1000,
    ClampToEdgeWrapping: 1001,
    SRGBColorSpace: 'srgb',
  };

  return { THREE, stats };
}

/**
 * Resolves real THREE in browser via importmap, or lightweight mock in Node CLI.
 * @returns {Promise<{ THREE: object, stats: object | null }>}
 */
async function resolveThreeForEnv() {
  if (typeof window !== 'undefined') {
    const mod = await import('three');
    return { THREE: mod, stats: null };
  }
  return createThreeMock();
}

describe('core/rng — Determinismo y hash espacial', () => {
  it('hashCoords genera semillas idénticas para las mismas coordenadas y distintas para vecinas', () => {
    const s0a = hashCoords(0, 0, CONFIG.WORLD.SEED);
    const s0b = hashCoords(0, 0, CONFIG.WORLD.SEED);
    assert.equal(s0a, s0b);
    assert(Number.isInteger(s0a) && s0a >= 0, 'hash debe ser entero uint32');

    const s1 = hashCoords(1, 0, CONFIG.WORLD.SEED);
    const s2 = hashCoords(0, 1, CONFIG.WORLD.SEED);
    const s3 = hashCoords(-1, 0, CONFIG.WORLD.SEED);
    assert.notEqual(s0a, s1);
    assert.notEqual(s0a, s2);
    assert.notEqual(s1, s2);
    assert.notEqual(s1, s3);
  });

  it('createRng reproduce secuencias idénticas y fork() no altera el generador padre', () => {
    const rngA = createRng(424242);
    const rngB = createRng(424242);
    for (let i = 0; i < 12; i++) {
      assert.equal(rngA.next(), rngB.next());
      assert.equal(rngA.int(-10, 50), rngB.int(-10, 50));
      assertClose(rngA.range(5, 25), rngB.range(5, 25), 1e-12);
    }

    const forkA1 = rngA.fork('buildings');
    const forkB1 = rngB.fork('buildings');
    assert.equal(forkA1.next(), forkB1.next());
    // Tras fork con salt distinto, padres siguen sincronizados
    rngA.fork('props');
    assert.equal(rngA.next(), rngB.next());
  });
});

describe('world/districts — Catálogo y consulta de distritos', () => {
  it('DISTRICTS está congelado y getDistrictAt / getDistrictInfo responden correctamente', () => {
    assert(Object.isFrozen(DISTRICTS), 'DISTRICTS debe estar congelado');
    assert.equal(getDistrictAt(0, 0), 'district_1');
    assert.equal(getDistrictAt(599, -599), 'district_1');
    assert.equal(getDistrictAt(800, 0), 'district_2');
    assert.equal(getDistrictAt(0, -800), 'district_3');

    const d1 = getDistrictInfo('district_1');
    assert(d1 !== null && d1.id === 'district_1', 'debe devolver metadatos de district_1');
    assert(typeof d1.name === 'string' && d1.name.length > 0);
    assert.equal(getDistrictInfo('inexistente'), null);
  });
});

describe('world/roadNetwork — Grafo vial, conectividad y spawn', () => {
  it('getGraph() devuelve nodos y aristas conectados con referencias válidas', () => {
    const roads = createRoadNetwork(CONFIG);
    const graph = roads.getGraph();
    assert(Array.isArray(graph.nodes) && graph.nodes.length > 0, 'nodos no vacíos');
    assert(Array.isArray(graph.edges) && graph.edges.length > 0, 'aristas no vacías');

    const nodeIds = new Set();
    for (let i = 0; i < graph.nodes.length; i++) {
      const n = graph.nodes[i];
      assert(typeof n.id === 'string' && n.id.length > 0);
      assert(Number.isFinite(n.x) && Number.isFinite(n.z));
      assert.equal(typeof n.districtId, 'string');
      nodeIds.add(n.id);
    }

    for (let i = 0; i < graph.edges.length; i++) {
      const e = graph.edges[i];
      assert(nodeIds.has(e.from), `arista ${e.id} apunta a nodo from inexistente: ${e.from}`);
      assert(nodeIds.has(e.to), `arista ${e.id} apunta a nodo to inexistente: ${e.to}`);
      assert(e.width > 0 && e.lanes >= 1);
    }
  });

  it('getSpawnPoint() cae sobre calzada válida en Distrito 1 y nearestRoad devuelve dirección unitaria', () => {
    const roads = createRoadNetwork(CONFIG);
    const spawn = roads.getSpawnPoint();
    assertClose(spawn.y, 0, 1e-6, 'spawn en plano y=0');
    assert(Number.isFinite(spawn.x) && Number.isFinite(spawn.z) && Number.isFinite(spawn.heading));
    assert.equal(getDistrictAt(spawn.x, spawn.z), 'district_1');

    const nearest = roads.nearestRoad(spawn.x, spawn.z);
    assert(nearest.dist <= nearest.roadWidth * 0.5, `spawn fuera de calzada (dist=${nearest.dist})`);
    assertClose(Math.hypot(nearest.dirX, nearest.dirZ), 1, 1e-5, 'dirección de vía unitaria');

    const offRoad = roads.nearestRoad(45, 45);
    assert(offRoad.dist > 10, 'punto interior de manzana debe estar alejado del centro de vía');
  });

  it('getLanePath() genera ruta conectada y reutiliza outPoints sin realocar', () => {
    const roads = createRoadNetwork(CONFIG);
    const { nodes } = roads.getGraph();
    const from = nodes[0];
    const to = nodes[nodes.length - 1];
    const scratch = [];
    const path = roads.getLanePath(from.id, to.id, scratch);

    assert.equal(path, scratch, 'debe devolver exactamente la referencia outPoints');
    assert(path.length >= 2, 'ruta multi-tramo debe tener varios waypoints');
    for (let i = 0; i < path.length; i++) {
      assert(Number.isFinite(path[i].x) && Number.isFinite(path[i].z));
      assert(path[i].width > 0 && path[i].speedLimit > 0);
    }
  });
});

describe('world/collisionGrid — Rejilla espacial sin duplicados ni fugas', () => {
  it('queryColliders deduplica colisionadores multi-celda y reutiliza outArray', () => {
    const grid = createCollisionGrid(50, { includePerimeterWalls: false });
    const bigBox = {
      type: 'aabb',
      x: 0,
      z: 0,
      minX: -120,
      maxX: 120,
      minZ: -120,
      maxZ: 120,
      halfW: 120,
      halfD: 120,
      radius: 0,
      tag: 'building',
    };
    const circle = {
      type: 'circle',
      x: 200,
      z: 200,
      minX: 195,
      maxX: 205,
      minZ: 195,
      maxZ: 205,
      halfW: 5,
      halfD: 5,
      radius: 5,
      tag: 'prop',
    };

    grid.addChunkColliders('0,0', [bigBox, circle]);
    const out = [{ stale: true }];
    const count = grid.queryColliders(0, 0, 140, out);

    assert.equal(count, 1, 'bigBox debe aparecer exactamente 1 vez aunque cubra muchas celdas');
    assert.equal(out.length, 1);
    assert.equal(out[0], bigBox);

    const farCount = grid.queryColliders(200, 200, 10, out);
    assert.equal(farCount, 1);
    assert.equal(out[0], circle);
  });

  it('removeChunkColliders elimina todos los colisionadores del chunk sin fugas', () => {
    const grid = createCollisionGrid(50, { includePerimeterWalls: false });
    const box = {
      type: 'aabb',
      x: 100,
      z: 100,
      minX: 80,
      maxX: 120,
      minZ: 80,
      maxZ: 120,
      halfW: 20,
      halfD: 20,
      radius: 0,
      tag: 'building',
    };
    grid.addChunkColliders('1,1', [box]);
    const out = [];
    assert.equal(grid.queryColliders(100, 100, 30, out), 1);

    grid.removeChunkColliders('1,1');
    assert.equal(grid.queryColliders(100, 100, 30, out), 0, 'no deben quedar residuos tras removeChunkColliders');
    assert.equal(out.length, 0);
  });

  it('Incluye muros perimetrales de contención en +/-620 m cuando está habilitado', () => {
    const grid = createCollisionGrid(50, { includePerimeterWalls: true, perimeterLimit: 620 });
    const out = [];
    const count = grid.queryColliders(0, -620, 5, out);
    assert(count >= 1, 'debe detectar muro perimetral norte en z = -620');
    assert.equal(out[0].tag, 'gate');
  });
});

describe('world/chunkManager — Ciclo de vida, determinismo y streaming', () => {
  it('init(), determinismo por chunk, update() streaming y dispose() funcionan limpiamente', async () => {
    const { THREE, stats } = await resolveThreeForEnv();

    /**
     * Helper que crea un contexto mínimo compatible con WorldSystem.
     */
    function createWorldCtx(carPos) {
      const bus = createEventBus();
      const scene = new THREE.Scene();
      const loadedEvents = [];
      const unloadedEvents = [];
      const districtEvents = [];

      bus.on(EVENTS.CHUNK_LOADED, (p) => loadedEvents.push(p));
      bus.on(EVENTS.CHUNK_UNLOADED, (p) => unloadedEvents.push(p));
      bus.on(EVENTS.DISTRICT_ENTERED, (p) => districtEvents.push(p));

      const perf = {
        getQuality: () => 'MOBILE',
        getMetrics: () => ({ quality: 'MOBILE' }),
      };

      const playerCar = {
        getState: () => ({ position: carPos }),
      };

      const ctx = {
        THREE,
        scene,
        bus,
        config: CONFIG,
        perf,
        getSystem: (name) => (name === 'playerCar' ? playerCar : null),
      };

      return { ctx, scene, bus, loadedEvents, unloadedEvents, districtEvents };
    }

    const posA = { x: 0, y: 0, z: -40 };
    const envA = createWorldCtx(posA);
    const worldA = createWorld();
    worldA.init(envA.ctx);

    assert(envA.scene.children.length > 0, 'init() debe poblar la escena con iluminación y chunks');
    assert(envA.loadedEvents.length >= 1, 'init() debe cargar al menos el chunk inicial');
    assert.equal(worldA.getDistrictAt(0, 0), 'district_1');
    const spawn = worldA.getSpawnPoint();
    assertClose(spawn.y, 0, 1e-6);
    assert(typeof worldA.roads.nearestRoad === 'function');

    // Completar cola de carga inicial (radius=1 -> 3x3 = 9 chunks)
    for (let i = 0; i < 30; i++) {
      worldA.update(1 / 60);
    }
    assert(envA.loadedEvents.length >= 9, `radio 1 debe cargar 3x3=9 chunks (got ${envA.loadedEvents.length})`);

    // Segunda instancia independiente para verificar determinismo exacto de colisionadores
    const posB = { x: 0, y: 0, z: -40 };
    const envB = createWorldCtx(posB);
    const worldB = createWorld();
    worldB.init(envB.ctx);
    for (let i = 0; i < 30; i++) {
      worldB.update(1 / 60);
    }

    const colA = [];
    const colB = [];
    const countA = worldA.queryColliders(45, 45, 45, colA);
    const countB = worldB.queryColliders(45, 45, 45, colB);
    assert.equal(countA, countB, 'colisionadores deterministas entre dos mundos iguales');
    assert(countA > 0, 'manzana interior (45,45) debe tener edificios colisionables');
    for (let i = 0; i < countA; i++) {
      assertClose(colA[i].minX, colB[i].minX, 1e-6);
      assertClose(colA[i].maxX, colB[i].maxX, 1e-6);
      assertClose(colA[i].minZ, colB[i].minZ, 1e-6);
      assertClose(colA[i].maxZ, colB[i].maxZ, 1e-6);
    }

    // Mover jugador 400 m hacia +X para validar descarga/reciclaje y nueva carga
    posA.x = 400;
    posA.z = 0;
    for (let i = 0; i < 40; i++) {
      worldA.update(1 / 60);
      worldA.render(0.5);
    }
    assert(envA.unloadedEvents.length > 0, 'al alejarse debe descargar chunks fuera de radio');
    const nearCount = worldA.queryColliders(445, 45, 45, colA);
    assert(nearCount > 0, 'nuevo chunk alrededor de (400, 0) debe registrar sus colisionadores');

    // Cambio de calidad por evento
    envA.bus.emit(EVENTS.QUALITY_CHANGED, {
      prev: 'MOBILE',
      current: 'MOBILE_LOW',
      profile: CONFIG.QUALITY_PROFILES.MOBILE_LOW,
    });
    worldA.update(1 / 60);

    worldA.dispose();
    worldB.dispose();
    if (stats) {
      assert(stats.geoDisposed > 0 && stats.matDisposed > 0 && stats.texDisposed > 0,
        'dispose() debe liberar geometrías, materiales y texturas');
    }
  });
});

if (isMainModule(import.meta.url)) {
  runTests().then((res) => {
    if (res.failed > 0) process.exitCode = 1;
  });
}
