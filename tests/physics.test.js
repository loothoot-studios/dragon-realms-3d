import { CONFIG } from '../js/core/config.js';
import { BASE_CAR_STATS, DEFAULT_VISUAL, computeStats } from '../js/vehicle/carStats.js';
import { createCarPhysics } from '../js/vehicle/carPhysics.js';
import {
  describe,
  it,
  assert,
  assertClose,
  runTests,
  isMainModule,
} from './testRunner.js';

const DT = CONFIG.LOOP.FIXED_DT;

/**
 * Steps physics simulation N fixed steps.
 * @param {ReturnType<typeof createCarPhysics>} physics
 * @param {number} steps
 * @param {Array<object> | null} [colliders=null]
 */
function stepMany(physics, steps, colliders = null) {
  const count = colliders ? colliders.length : 0;
  for (let i = 0; i < steps; i++) {
    physics.step(DT, colliders, count);
  }
}

describe('carStats — Estadísticas base y tuning', () => {
  it('BASE_CAR_STATS y DEFAULT_VISUAL están congelados y cumplen unidades SI', () => {
    assert(Object.isFrozen(BASE_CAR_STATS), 'BASE_CAR_STATS debe estar congelado');
    assert(Object.isFrozen(BASE_CAR_STATS.gearRatios), 'gearRatios debe estar congelado');
    assert(Object.isFrozen(DEFAULT_VISUAL), 'DEFAULT_VISUAL debe estar congelado');

    assert(BASE_CAR_STATS.mass > 0, 'mass positiva');
    assertClose(BASE_CAR_STATS.maxSpeed, CONFIG.PHYSICS.BASE_MAX_SPEED, 1e-6, 'maxSpeed base');
    assert(BASE_CAR_STATS.accelForce > 0, 'accelForce positiva');
    assert(BASE_CAR_STATS.brakeForce > 0, 'brakeForce positiva');
    assert(BASE_CAR_STATS.reverseMaxSpeed > 0, 'reverseMaxSpeed positiva');
    assert(BASE_CAR_STATS.steerMaxAngle > 0, 'steerMaxAngle positiva');
    assert(BASE_CAR_STATS.steerSpeed > 0, 'steerSpeed positiva');
    assert(BASE_CAR_STATS.lateralGrip > BASE_CAR_STATS.driftGrip, 'lateralGrip > driftGrip');
    assert(BASE_CAR_STATS.driftGrip > BASE_CAR_STATS.handbrakeGrip, 'driftGrip > handbrakeGrip');
    assertClose(BASE_CAR_STATS.nitroMax, 1.0, 1e-6, 'nitroMax = 1.0');
    assert(BASE_CAR_STATS.collisionRadius > 0, 'collisionRadius positivo');
    assert.equal(BASE_CAR_STATS.gearRatios.length, 6, '6 marchas');
    assert(BASE_CAR_STATS.maxRpm > BASE_CAR_STATS.idleRpm, 'maxRpm > idleRpm');

    assert('bodyColor' in DEFAULT_VISUAL);
    assert('accentColor' in DEFAULT_VISUAL);
    assert('rimStyle' in DEFAULT_VISUAL);
    assert('spoilerLevel' in DEFAULT_VISUAL);
    assert('bodyKitLevel' in DEFAULT_VISUAL);
    assert('vinylId' in DEFAULT_VISUAL);
    assert('underglowColor' in DEFAULT_VISUAL);
  });

  it('computeStats combina multiplicadores/bonos sin mutar BASE_CAR_STATS', () => {
    const baseCopy = computeStats(BASE_CAR_STATS);
    assertClose(baseCopy.maxSpeed, BASE_CAR_STATS.maxSpeed, 1e-6);
    assert.notEqual(baseCopy, BASE_CAR_STATS);

    const tuned = computeStats(BASE_CAR_STATS, {
      maxSpeedMult: 1.15,
      accelForceBonus: 1500,
    });
    assert(tuned.maxSpeed > BASE_CAR_STATS.maxSpeed, 'maxSpeed debe aumentar');
    assertClose(tuned.maxSpeed, BASE_CAR_STATS.maxSpeed * 1.15, 1e-3);
    assertClose(tuned.accelForce, BASE_CAR_STATS.accelForce + 1500, 1e-3);
    assertClose(BASE_CAR_STATS.maxSpeed, 62, 1e-6, 'BASE_CAR_STATS intacto');
  });
});

describe('carPhysics — Cinemática, marchas, derrape, nitro y colisiones', () => {
  it('Mantiene referencias preasignadas en getState() y getLastCollision()', () => {
    const physics = createCarPhysics(BASE_CAR_STATS);
    const s0 = physics.getState();
    const c0 = physics.getLastCollision();
    physics.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
    stepMany(physics, 10);
    assert.equal(physics.getState(), s0, 'getState() debe reutilizar objeto');
    assert.equal(physics.getLastCollision(), c0, 'getLastCollision() debe reutilizar objeto');
  });

  it('Aceleración 0–100 km/h (27.78 m/s) en dirección -Z con heading = 0', () => {
    const physics = createCarPhysics(BASE_CAR_STATS);
    physics.reset({ x: 0, y: 0, z: 0 }, 0);
    physics.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });

    let timeTo100 = -1;
    const maxSteps = 60 * 10;
    for (let i = 1; i <= maxSteps; i++) {
      physics.step(DT, null, 0);
      const st = physics.getState();
      if (timeTo100 < 0 && st.speed >= 27.78) {
        timeTo100 = i * DT;
        break;
      }
    }

    const st = physics.getState();
    assert(timeTo100 > 1.2 && timeTo100 < 6.5, `0-100 km/h fuera de rango arcade: ${timeTo100.toFixed(2)} s`);
    assert(st.position.z < -20, 'heading=0 debe avanzar hacia -Z');
    assertClose(st.position.x, 0, 0.05, 'sin giro no debe desviarse en X');
    assert(st.gear >= 2, `debe subir marcha al acelerar (gear=${st.gear})`);
    assert(st.rpm > BASE_CAR_STATS.idleRpm, 'RPM debe subir sobre ralentí');
  });

  it('Alcanza velocidad máxima respetando maxSpeed y sexta marcha', () => {
    const physics = createCarPhysics(BASE_CAR_STATS);
    physics.reset({ x: 0, y: 0, z: 0 }, 0);
    physics.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
    stepMany(physics, 60 * 18);

    const st = physics.getState();
    assert(st.speed >= BASE_CAR_STATS.maxSpeed * 0.88, `velocidad alcanzada baja: ${st.speed.toFixed(2)} m/s`);
    assert(st.speed <= BASE_CAR_STATS.maxSpeed + 0.1, `superó maxSpeed sin nitro: ${st.speed.toFixed(2)} m/s`);
    assert.equal(st.gear, 6, 'debe alcanzar la 6ª marcha a velocidad punta');
  });

  it('Frenado firme y entrada en reversa (gear = -1) al mantener freno en parado', () => {
    const physics = createCarPhysics(BASE_CAR_STATS);
    physics.reset({ x: 0, y: 0, z: 0 }, 0);
    physics.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
    stepMany(physics, 180); // ~3 s de aceleración
    const speedBeforeBrake = physics.getState().speed;
    assert(speedBeforeBrake > 20, 'debe haber adquirido velocidad antes de frenar');

    physics.setInput({ throttle: 0, brake: 1, steer: 0, handbrake: false, nitro: false });
    stepMany(physics, 120); // 2 s frenando
    const stoppedState = physics.getState();
    assert(stoppedState.forwardSpeed < speedBeforeBrake * 0.25, 'el freno debe detener el vehículo rápidamente');

    // Mantener freno desde parado para engranar reversa
    physics.reset({ x: 0, y: 0, z: 0 }, 0);
    physics.setInput({ throttle: 0, brake: 1, steer: 0, handbrake: false, nitro: false });
    stepMany(physics, 150);
    const revState = physics.getState();
    assert.equal(revState.gear, -1, 'reversa debe reportar gear = -1');
    assert(revState.forwardSpeed < -2, 'forwardSpeed debe ser negativa en reversa');
    assert(revState.position.z > 2, 'reversa con heading=0 debe desplazarse hacia +Z');
    assert(
      Math.abs(revState.forwardSpeed) <= BASE_CAR_STATS.reverseMaxSpeed + 0.1,
      'velocidad de reversa no debe exceder reverseMaxSpeed'
    );
  });

  it('Convención de giro CONTRACTS.md: steer=-1 gira izq (+heading, -X), steer=+1 gira der (-heading, +X)', () => {
    // Giro a la izquierda (steer = -1)
    const leftSim = createCarPhysics(BASE_CAR_STATS);
    leftSim.reset({ x: 0, y: 0, z: 0 }, 0);
    leftSim.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
    stepMany(leftSim, 90);
    leftSim.setInput({ throttle: 0.7, brake: 0, steer: -1, handbrake: false, nitro: false });
    stepMany(leftSim, 45);
    const leftSt = leftSim.getState();
    assert(leftSt.heading > 0.15, `steer=-1 debe incrementar heading (got ${leftSt.heading})`);
    assert(leftSt.velocity.x < -1, `steer=-1 desde heading=0 debe curvar hacia -X (vx=${leftSt.velocity.x})`);

    // Giro a la derecha (steer = +1)
    const rightSim = createCarPhysics(BASE_CAR_STATS);
    rightSim.reset({ x: 0, y: 0, z: 0 }, 0);
    rightSim.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
    stepMany(rightSim, 90);
    rightSim.setInput({ throttle: 0.7, brake: 0, steer: 1, handbrake: false, nitro: false });
    stepMany(rightSim, 45);
    const rightSt = rightSim.getState();
    assert(rightSt.heading < -0.15, `steer=+1 debe decrementar heading (got ${rightSt.heading})`);
    assert(rightSt.velocity.x > 1, `steer=+1 desde heading=0 debe curvar hacia +X (vx=${rightSt.velocity.x})`);
  });

  it('Derrape controlable con freno de mano (drifting = true y driftAngle != 0)', () => {
    const physics = createCarPhysics(BASE_CAR_STATS);
    physics.reset({ x: 0, y: 0, z: 0 }, 0);
    physics.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
    stepMany(physics, 120); // 2 s recta

    physics.setInput({ throttle: 0.7, brake: 0, steer: 1, handbrake: true, nitro: false });
    stepMany(physics, 30); // 0.5 s iniciando drift
    const st = physics.getState();
    assert.equal(st.drifting, true, 'debe activar estado drifting con freno de mano y giro');
    assert(Math.abs(st.driftAngle) > 0.04, `driftAngle debe ser significativo (${st.driftAngle})`);
  });

  it('Consumo de nitro al activar y recarga al circular sin nitro', () => {
    const simNormal = createCarPhysics(BASE_CAR_STATS);
    const simNitro = createCarPhysics(BASE_CAR_STATS);
    simNormal.reset({ x: 0, y: 0, z: 0 }, 0);
    simNitro.reset({ x: 0, y: 0, z: 0 }, 0);

    simNormal.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
    simNitro.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: true });
    stepMany(simNormal, 90);
    stepMany(simNitro, 90);

    const stNorm = simNormal.getState();
    const stNit = simNitro.getState();
    assert(stNit.nitro < 0.8, `el nitro debe consumirse (nitro=${stNit.nitro})`);
    assert(stNit.speed > stNorm.speed + 2, 'el nitro debe aportar empuje extra notable');

    const nitroAfterDrain = stNit.nitro;
    simNitro.setInput({ throttle: 0.6, brake: 0, steer: 0, handbrake: false, nitro: false });
    stepMany(simNitro, 120); // 2 s conduciendo sin nitro
    const stRegen = simNitro.getState();
    assert(stRegen.nitro > nitroAfterDrain + 0.05, 'el nitro debe recargarse al circular');
    assert(stRegen.nitro <= BASE_CAR_STATS.nitroMax + 1e-6, 'el nitro no debe superar nitroMax');
  });

  it('Resuelve colisión contra AABB separando penetración y generando impulso', () => {
    const physics = createCarPhysics(BASE_CAR_STATS);
    physics.reset({ x: 0, y: 0, z: 0 }, 0);
    const wall = [
      {
        type: 'aabb',
        x: 0,
        z: -14,
        minX: -6,
        maxX: 6,
        minZ: -18,
        maxZ: -10,
        halfW: 6,
        halfD: 4,
        radius: 0,
        tag: 'building',
      },
    ];

    physics.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
    let hitSnapshot = null;
    for (let i = 0; i < 180; i++) {
      physics.step(DT, wall, 1);
      const col = physics.getLastCollision();
      if (col.hit && col.impulse > 0) {
        hitSnapshot = { ...col };
        break;
      }
    }

    assert(hitSnapshot !== null, 'debe detectar colisión contra AABB');
    assert.equal(hitSnapshot.colliderType, 'aabb');
    assert(hitSnapshot.impulse > 100, `impulso positivo esperado (got ${hitSnapshot.impulse})`);
    assert(hitSnapshot.nz > 0.7, `normal debe empujar hacia +Z (nz=${hitSnapshot.nz})`);
    const st = physics.getState();
    assert(
      st.position.z >= wall[0].maxZ + BASE_CAR_STATS.collisionRadius - 0.1,
      `no debe atravesar AABB (z=${st.position.z})`
    );
  });

  it('Resuelve colisión contra círculo separando penetración y generando impulso', () => {
    const physics = createCarPhysics(BASE_CAR_STATS);
    physics.reset({ x: 0, y: 0, z: 0 }, 0);
    const pillar = [
      {
        type: 'circle',
        x: 0.4,
        z: -12,
        minX: -1.6,
        maxX: 2.4,
        minZ: -14,
        maxZ: -10,
        halfW: 2,
        halfD: 2,
        radius: 2.0,
        tag: 'prop',
      },
    ];

    physics.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
    let hitSnapshot = null;
    for (let i = 0; i < 180; i++) {
      physics.step(DT, pillar, 1);
      const col = physics.getLastCollision();
      if (col.hit && col.impulse > 0) {
        hitSnapshot = { ...col };
        break;
      }
    }

    assert(hitSnapshot !== null, 'debe detectar colisión contra círculo');
    assert.equal(hitSnapshot.colliderType, 'circle');
    assert(hitSnapshot.impulse > 50, `impulso positivo esperado (got ${hitSnapshot.impulse})`);
    const st = physics.getState();
    const dist = Math.hypot(st.position.x - pillar[0].x, st.position.z - pillar[0].z);
    assert(
      dist >= pillar[0].radius + BASE_CAR_STATS.collisionRadius - 0.1,
      `no debe penetrar colisionador circular (dist=${dist})`
    );
  });

  it('reset(position, heading) limpia pose, velocidades, estado de drift e historial', () => {
    const physics = createCarPhysics(BASE_CAR_STATS);
    physics.setInput({ throttle: 1, brake: 0, steer: -1, handbrake: true, nitro: true });
    stepMany(physics, 90);

    const targetPos = { x: 42, y: 0, z: -120 };
    const targetHeading = Math.PI * 0.5;
    physics.reset(targetPos, targetHeading);

    const st = physics.getState();
    assertClose(st.position.x, 42, 1e-6);
    assertClose(st.position.y, 0, 1e-6);
    assertClose(st.position.z, -120, 1e-6);
    assertClose(st.prevPosition.x, 42, 1e-6);
    assertClose(st.prevPosition.z, -120, 1e-6);
    assertClose(st.heading, targetHeading, 1e-6);
    assertClose(st.prevHeading, targetHeading, 1e-6);
    assertClose(st.speed, 0, 1e-6);
    assertClose(st.forwardSpeed, 0, 1e-6);
    assertClose(st.lateralSpeed, 0, 1e-6);
    assertClose(st.angularVelocity, 0, 1e-6);
    assertClose(st.velocity.x, 0, 1e-6);
    assertClose(st.velocity.z, 0, 1e-6);
    assert.equal(st.drifting, false);
    assert.equal(physics.getLastCollision().hit, false);
  });
});

if (isMainModule(import.meta.url)) {
  runTests().then((res) => {
    if (res.failed > 0) process.exitCode = 1;
  });
}
