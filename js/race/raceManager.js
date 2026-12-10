/**
 * Central race lifecycle manager ('raceManager') for Midnight Districts.
 * Coordinates COUNTDOWN -> RUNNING -> FINISHED flow, checkpoint & lap validation,
 * Drift/Drag modes, podium rewards emission via EVENTS.RACE_FINISH, and full cleanup.
 * Imports strictly from js/core/* and js/race/* (createCar is injected).
 * Units: meters (m), seconds (s), m/s, radians (rad), milliseconds (ms).
 */

import { CONFIG } from '../core/config.js';
import { EVENTS } from '../core/events.js';
import { GAME_STATES } from '../core/gameState.js';
import { getRaceById } from './raceCatalog.js';
import { createCheckpointTracker } from './checkpoints.js';
import { createDriftTracker, createDragController } from './raceTypes.js';
import { createRivalFleet } from './raceGrid.js';

const DRIFT_STANDINGS_INTERVAL = 0.25;

/**
 * Creates the race manager system registered as 'raceManager'.
 * @param {{ createCar?: (options?: object) => object }} [deps] - Injected vehicle factory.
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void,
 *   startRace: (raceId: string) => boolean,
 *   restartRace: () => boolean,
 *   abortRace: (reason?: string) => void,
 *   isRaceActive: () => boolean,
 *   getActiveRaceState: () => object,
 *   getRivals: () => Array<object>
 * }} RaceManager system API.
 */
export function createRaceManager({ createCar } = {}) {
  /** @type {object | null} */
  let ctx = null;
  /** @type {object | null} */
  let currentDef = null;
  /** @type {string | null} */
  let lastRaceId = null;

  const rivalFleet = createRivalFleet({ createCar });
  const checkpointTracker = createCheckpointTracker();
  const driftTracker = createDriftTracker();
  const dragController = createDragController();

  /** @type {Record<string, number>} */
  const bestTimesByRaceId = Object.create(null);
  /** @type {Record<string, number>} */
  const bestDriftByRaceId = Object.create(null);

  /** @type {Array<() => void>} */
  const unsubs = [];

  let lastEmittedCountdownInt = -1;
  let driftStandingsTimer = 0;

  // Pre-allocated state & event payloads (0 allocations per frame)
  const activeRaceState = {
    active: false,
    phase: 'IDLE',
    raceId: null,
    title: '',
    type: null,
    districtId: null,
    countdown: 0,
    elapsedMs: 0,
    lap: 1,
    totalLaps: 0,
    checkpointIndex: 0,
    totalCheckpoints: 0,
    position: 1,
    totalRacers: 0,
    driftScore: 0,
    driftCombo: 0,
    driftMultiplier: 1,
    targetDriftScore: 0,
    bestTimeMs: null,
  };

  const worldCpState = {
    checkpoints: null,
    activeIndex: 0,
    nextIndex: -1,
    type: 'circuit',
  };

  const countdownPayload = { value: 3, label: '3' };
  const checkpointPayload = {
    raceId: '',
    carId: '',
    isPlayer: false,
    checkpointIndex: 0,
    nextCheckpointIndex: 0,
    totalCheckpoints: 0,
    lap: 1,
    totalLaps: 1,
    elapsedMs: 0,
  };
  const positionPayload = {
    raceId: '',
    position: 1,
    totalRacers: 1,
    standings: null,
  };

  function getPlayerCar() {
    return ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('playerCar') : null;
  }

  function getWorld() {
    return ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('world') : null;
  }

  function clearWorldCheckpoints() {
    const world = getWorld();
    if (!world) return;
    if (typeof world.clearCheckpoints === 'function') {
      world.clearCheckpoints();
    } else if (typeof world.setCheckpointState === 'function') {
      world.setCheckpointState(null);
    }
  }

  function syncWorldCheckpoint(activeIndex, currentLap) {
    const world = getWorld();
    if (!world || !currentDef) return;
    const cps = currentDef.checkpoints;
    const total = cps.length;
    if (activeIndex < 0 || activeIndex >= total) {
      clearWorldCheckpoints();
      return;
    }
    let nextIndex = activeIndex + 1;
    if (nextIndex >= total) {
      nextIndex = currentLap < currentDef.laps ? 0 : -1;
    }
    if (typeof world.setCheckpointState === 'function') {
      worldCpState.checkpoints = cps;
      worldCpState.activeIndex = activeIndex;
      worldCpState.nextIndex = nextIndex;
      worldCpState.type = currentDef.type;
      world.setCheckpointState(worldCpState);
    }
  }

  function emitRacePosition(standings) {
    if (!ctx || !ctx.bus || !currentDef) return;
    const playerSlot = checkpointTracker.getPlayerSlot();
    const pos = playerSlot ? playerSlot.position : 1;
    activeRaceState.position = pos;
    positionPayload.raceId = currentDef.id;
    positionPayload.position = pos;
    positionPayload.totalRacers = activeRaceState.totalRacers;
    positionPayload.standings = standings;
    ctx.bus.emit(EVENTS.RACE_POSITION, positionPayload);
  }

  /**
   * Starts a race by ID, placing player & rivals on the grid and initiating COUNTDOWN.
   * @param {string} raceId - Race identifier from RACE_CATALOG.
   * @returns {boolean} True if started, false if invalid or locked by reputation.
   */
  function startRace(raceId) {
    const def = getRaceById(raceId);
    if (!def || !def.checkpoints || def.checkpoints.length === 0) {
      return false;
    }

    if (def.requiredRep > 0 && ctx && typeof ctx.getSystem === 'function') {
      const repSys = ctx.getSystem('reputation');
      if (repSys && typeof repSys.getRep === 'function' && repSys.getRep() < def.requiredRep) {
        return false;
      }
    }

    rivalFleet.destroyAll();
    checkpointTracker.reset();
    driftTracker.reset();
    dragController.reset();

    currentDef = def;
    lastRaceId = def.id;

    const qKey =
      ctx && ctx.perf && typeof ctx.perf.getQuality === 'function' ? ctx.perf.getQuality() : 'PC';
    const profile = CONFIG.QUALITY_PROFILES[qKey] || CONFIG.QUALITY_PROFILES.PC;
    const maxRivals = typeof profile.maxRivals === 'number' ? profile.maxRivals : 4;
    const playerCar = getPlayerCar();

    const { racerDescriptors, startRivalsMeta } = rivalFleet.spawnGrid({
      ctx,
      def,
      playerCar,
      maxRivals,
    });

    checkpointTracker.setup({
      checkpoints: def.checkpoints,
      totalLaps: def.laps,
      raceType: def.type,
      racers: racerDescriptors,
    });

    if (def.type === 'drift') {
      driftTracker.setup(def.id, def.targetDriftScore, racerDescriptors);
    } else if (def.type === 'drag') {
      dragController.setup(def.id);
    }

    const initialStandings = checkpointTracker.computeStandings(0).standings;
    const playerSlot = checkpointTracker.getPlayerSlot();
    const totalRacers = checkpointTracker.getRacerCount();

    activeRaceState.active = true;
    activeRaceState.phase = 'COUNTDOWN';
    activeRaceState.raceId = def.id;
    activeRaceState.title = def.title;
    activeRaceState.type = def.type;
    activeRaceState.districtId = def.districtId;
    activeRaceState.countdown = CONFIG.RACE.COUNTDOWN_SECONDS;
    activeRaceState.elapsedMs = 0;
    activeRaceState.lap = 1;
    activeRaceState.totalLaps = def.laps;
    activeRaceState.checkpointIndex = 0;
    activeRaceState.totalCheckpoints = def.checkpoints.length;
    activeRaceState.position = playerSlot ? playerSlot.position : 1;
    activeRaceState.totalRacers = totalRacers;
    activeRaceState.driftScore = 0;
    activeRaceState.driftCombo = 0;
    activeRaceState.driftMultiplier = 1;
    activeRaceState.targetDriftScore = def.targetDriftScore;
    activeRaceState.bestTimeMs =
      bestTimesByRaceId[def.id] !== undefined ? bestTimesByRaceId[def.id] : null;

    driftStandingsTimer = 0;
    rivalFleet.syncSummaries(checkpointTracker);

    if (ctx && ctx.state && typeof ctx.state.setState === 'function') {
      ctx.state.setState(GAME_STATES.RACE, { raceId: def.id, type: def.type });
    }

    syncWorldCheckpoint(0, 1);

    if (ctx && ctx.bus && typeof ctx.bus.emit === 'function') {
      ctx.bus.emit(EVENTS.RACE_START, {
        raceId: def.id,
        title: def.title,
        type: def.type,
        districtId: def.districtId,
        laps: def.laps,
        targetDriftScore: def.targetDriftScore,
        checkpoints: def.checkpoints,
        rivals: startRivalsMeta,
      });

      const startCountInt = Math.ceil(activeRaceState.countdown);
      lastEmittedCountdownInt = startCountInt;
      countdownPayload.value = startCountInt;
      countdownPayload.label = String(startCountInt);
      ctx.bus.emit(EVENTS.RACE_COUNTDOWN, countdownPayload);

      emitRacePosition(initialStandings);

      if (def.type === 'drift') {
        ctx.bus.emit(EVENTS.DRIFT_SCORE, {
          raceId: def.id,
          carId: (playerCar && playerCar.id) || 'player',
          totalScore: 0,
          comboPoints: 0,
          multiplier: 1,
          active: false,
          angle: 0,
          targetScore: def.targetDriftScore,
        });
      }
    }

    return true;
  }

  /**
   * Completes the current race, scales podium rewards, clears 3D gates, and emits EVENTS.RACE_FINISH.
   */
  function finishRace() {
    if (!currentDef) return;
    const def = currentDef;
    const playerCar = getPlayerCar();
    const racerCount = checkpointTracker.getRacerCount();

    if (def.type === 'drift') {
      for (let i = 0; i < racerCount; i++) {
        const finalScore = driftTracker.bankRacer(i, ctx ? ctx.bus : null);
        checkpointTracker.setRacerDriftScore(i, finalScore);
      }
    }

    const standingsRes = checkpointTracker.computeStandings(activeRaceState.elapsedMs);
    rivalFleet.syncSummaries(checkpointTracker);
    emitRacePosition(standingsRes.standings);

    const playerSlot = checkpointTracker.getPlayerSlot();
    const playerPos = playerSlot ? playerSlot.position : 1;
    const elapsedMs = Math.round(activeRaceState.elapsedMs);
    const playerDriftSlot = def.type === 'drift' ? driftTracker.getSlot(0) : null;
    const finalDriftScore = playerDriftSlot ? Math.round(playerDriftSlot.totalScore) : 0;

    const multipliers = CONFIG.ECONOMY.PODIUM_MULTIPLIERS;
    const podiumMult =
      playerPos >= 1 && playerPos <= multipliers.length ? multipliers[playerPos - 1] : 0;
    const won =
      def.type === 'drift' && racerCount === 1 && def.targetDriftScore > 0
        ? finalDriftScore >= def.targetDriftScore
        : playerPos === 1;
    const effectiveMult =
      def.type === 'drift' && racerCount === 1 && !won ? multipliers[1] || 0.3 : podiumMult;

    const rewardMoney = Math.round(def.rewardMoney * effectiveMult);
    const rewardRep = Math.round(def.rewardRep * effectiveMult);

    let isNewRecord = false;
    const prevBestTime = bestTimesByRaceId[def.id];
    if (def.type === 'drift') {
      const prevBestDrift = bestDriftByRaceId[def.id];
      if (finalDriftScore > 0 && (prevBestDrift === undefined || finalDriftScore > prevBestDrift)) {
        bestDriftByRaceId[def.id] = finalDriftScore;
        isNewRecord = true;
      }
      if (prevBestTime === undefined || elapsedMs < prevBestTime) {
        bestTimesByRaceId[def.id] = elapsedMs;
      }
    } else if (prevBestTime === undefined || elapsedMs < prevBestTime) {
      bestTimesByRaceId[def.id] = elapsedMs;
      isNewRecord = true;
    }

    activeRaceState.active = false;
    activeRaceState.phase = 'FINISHED';
    activeRaceState.elapsedMs = elapsedMs;
    activeRaceState.position = playerPos;
    activeRaceState.driftScore = finalDriftScore;
    activeRaceState.driftCombo = 0;
    activeRaceState.driftMultiplier = 1;
    activeRaceState.bestTimeMs = bestTimesByRaceId[def.id] ?? elapsedMs;

    clearWorldCheckpoints();

    if (playerCar) {
      if (typeof playerCar.setFrozen === 'function') playerCar.setFrozen(false);
      if (typeof playerCar.setTransmissionMode === 'function') {
        playerCar.setTransmissionMode('auto');
      }
    }
    rivalFleet.brakeAllToStop();

    const rawStandings = standingsRes.standings;
    const finalStandings = new Array(rawStandings.length);
    for (let i = 0; i < rawStandings.length; i++) {
      const row = rawStandings[i];
      finalStandings[i] = {
        carId: row.carId,
        name: row.name,
        isPlayer: row.isPlayer,
        position: row.position,
        elapsedMs: row.elapsedMs,
        driftScore: row.driftScore,
        finished: row.finished,
      };
    }

    if (ctx && ctx.bus && typeof ctx.bus.emit === 'function') {
      ctx.bus.emit(EVENTS.RACE_FINISH, {
        raceId: def.id,
        title: def.title,
        type: def.type,
        position: playerPos,
        totalRacers: racerCount,
        elapsedMs,
        rewardMoney,
        rewardRep,
        driftScore: finalDriftScore,
        targetDriftScore: def.targetDriftScore,
        isNewRecord,
        won,
        standings: finalStandings,
      });
    }
  }

  /**
   * Restarts the active or most recently finished race from COUNTDOWN.
   * @returns {boolean} True if restarted successfully.
   */
  function restartRace() {
    const targetId = (currentDef && currentDef.id) || lastRaceId;
    if (!targetId) return false;
    return startRace(targetId);
  }

  /**
   * Aborts or exits a race from ANY phase (COUNTDOWN, RUNNING, or FINISHED),
   * disposing all rivals, clearing checkpoints, restoring player auto gearbox & unfreeze,
   * and transitioning GameState back to FREE_ROAM.
   * @param {string} [reason='abort'] - Optional abort/continue reason tag.
   */
  function abortRace(reason = 'abort') {
    rivalFleet.destroyAll();
    checkpointTracker.reset();
    driftTracker.reset();
    dragController.reset();
    clearWorldCheckpoints();

    const playerCar = getPlayerCar();
    if (playerCar) {
      if (typeof playerCar.setFrozen === 'function') playerCar.setFrozen(false);
      if (typeof playerCar.setTransmissionMode === 'function') {
        playerCar.setTransmissionMode('auto');
      }
    }

    currentDef = null;
    lastEmittedCountdownInt = -1;
    driftStandingsTimer = 0;

    activeRaceState.active = false;
    activeRaceState.phase = 'IDLE';
    activeRaceState.raceId = null;
    activeRaceState.title = '';
    activeRaceState.type = null;
    activeRaceState.districtId = null;
    activeRaceState.countdown = 0;
    activeRaceState.elapsedMs = 0;
    activeRaceState.lap = 1;
    activeRaceState.totalLaps = 0;
    activeRaceState.checkpointIndex = 0;
    activeRaceState.totalCheckpoints = 0;
    activeRaceState.position = 1;
    activeRaceState.totalRacers = 0;
    activeRaceState.driftScore = 0;
    activeRaceState.driftCombo = 0;
    activeRaceState.driftMultiplier = 1;
    activeRaceState.targetDriftScore = 0;
    activeRaceState.bestTimeMs = null;

    if (
      ctx &&
      ctx.state &&
      typeof ctx.state.is === 'function' &&
      !ctx.state.is(GAME_STATES.FREE_ROAM)
    ) {
      ctx.state.setState(GAME_STATES.FREE_ROAM, { reason });
    }
  }

  function handleCheckpointCrossed(slot, crossedIndex, nextIndex) {
    if (!currentDef) return;
    if (slot.finished && currentDef.type === 'drift') {
      const banked = driftTracker.bankRacer(slot.slotIndex, ctx ? ctx.bus : null);
      checkpointTracker.setRacerDriftScore(slot.slotIndex, banked);
    }
    if (slot.isPlayer) {
      activeRaceState.lap = slot.lap;
      activeRaceState.checkpointIndex =
        nextIndex >= 0 ? nextIndex : Math.max(0, currentDef.checkpoints.length - 1);
      if (nextIndex >= 0) {
        syncWorldCheckpoint(nextIndex, slot.lap);
      }
    }
    if (ctx && ctx.bus && typeof ctx.bus.emit === 'function') {
      checkpointPayload.raceId = currentDef.id;
      checkpointPayload.carId = slot.carId;
      checkpointPayload.isPlayer = slot.isPlayer;
      checkpointPayload.checkpointIndex = crossedIndex;
      checkpointPayload.nextCheckpointIndex = nextIndex;
      checkpointPayload.totalCheckpoints = slot.totalCheckpoints;
      checkpointPayload.lap = slot.lap;
      checkpointPayload.totalLaps = slot.totalLaps;
      checkpointPayload.elapsedMs = Math.round(activeRaceState.elapsedMs);
      ctx.bus.emit(EVENTS.RACE_CHECKPOINT, checkpointPayload);
    }
  }

  /**
   * Fixed-step update loop for COUNTDOWN and RUNNING phases (0 allocations).
   * @param {number} dt - Fixed timestep in seconds (s).
   */
  function update(dt) {
    if (dt <= 0) return;

    const phase = activeRaceState.phase;
    if (phase !== 'COUNTDOWN' && phase !== 'RUNNING') {
      if (phase === 'FINISHED') {
        rivalFleet.stepFinished(dt);
      }
      return;
    }

    if (ctx && ctx.state && typeof ctx.state.is === 'function' && !ctx.state.is(GAME_STATES.RACE)) {
      return;
    }

    const playerCar = getPlayerCar();
    const bus = ctx ? ctx.bus : null;

    if (phase === 'COUNTDOWN') {
      rivalFleet.stepCountdown(dt);
      activeRaceState.countdown -= dt;

      if (activeRaceState.countdown > 0) {
        const nextCountInt = Math.ceil(activeRaceState.countdown);
        if (nextCountInt !== lastEmittedCountdownInt && nextCountInt >= 1) {
          lastEmittedCountdownInt = nextCountInt;
          if (bus && typeof bus.emit === 'function') {
            countdownPayload.value = nextCountInt;
            countdownPayload.label = String(nextCountInt);
            bus.emit(EVENTS.RACE_COUNTDOWN, countdownPayload);
          }
        }
      } else {
        activeRaceState.countdown = 0;
        activeRaceState.phase = 'RUNNING';
        lastEmittedCountdownInt = 0;

        if (playerCar && typeof playerCar.setFrozen === 'function') {
          playerCar.setFrozen(false);
        }
        rivalFleet.unfreezeAll();

        if (bus && typeof bus.emit === 'function') {
          countdownPayload.value = 0;
          countdownPayload.label = '¡YA!';
          bus.emit(EVENTS.RACE_COUNTDOWN, countdownPayload);
        }

        if (currentDef && currentDef.type === 'drag' && playerCar) {
          dragController.evaluateLaunch(playerCar, bus);
        }
      }
      return;
    }

    activeRaceState.elapsedMs += dt * 1000;

    if (currentDef && currentDef.type === 'drag' && playerCar) {
      dragController.updateRunning(dt, playerCar, ctx ? ctx.input : null, bus);
    }

    rivalFleet.stepRunning(dt, checkpointTracker);

    const racerCount = checkpointTracker.getRacerCount();
    if (currentDef && currentDef.type === 'drift') {
      for (let i = 0; i < racerCount; i++) {
        const slot = checkpointTracker.getSlot(i);
        if (slot && !slot.finished && slot.car && typeof slot.car.getState === 'function') {
          const liveScore = driftTracker.updateRacer(i, slot.car.getState(), dt, bus);
          checkpointTracker.setRacerDriftScore(i, liveScore);
        }
      }
      const pDrift = driftTracker.getSlot(0);
      if (pDrift) {
        activeRaceState.driftScore = Math.round(pDrift.totalScore);
        activeRaceState.driftCombo = Math.round(pDrift.comboPoints);
        activeRaceState.driftMultiplier = pDrift.multiplier;
      }
      driftStandingsTimer += dt;
    }

    let anyCrossed = false;
    for (let i = 0; i < racerCount; i++) {
      if (
        checkpointTracker.updateRacerProgress(i, activeRaceState.elapsedMs, handleCheckpointCrossed)
      ) {
        anyCrossed = true;
      }
    }

    const standingsRes = checkpointTracker.computeStandings(activeRaceState.elapsedMs);
    rivalFleet.syncSummaries(checkpointTracker);

    if (
      standingsRes.changed ||
      anyCrossed ||
      (currentDef && currentDef.type === 'drift' && driftStandingsTimer >= DRIFT_STANDINGS_INTERVAL)
    ) {
      driftStandingsTimer = 0;
      emitRacePosition(standingsRes.standings);
    }

    const playerSlot = checkpointTracker.getPlayerSlot();
    if (playerSlot && playerSlot.finished) {
      finishRace();
    }
  }

  /**
   * Interpolates 3D transforms of all active rival vehicles (0 allocations).
   * @param {number} alpha - Render interpolation factor in [0, 1).
   */
  function render(alpha) {
    rivalFleet.render(alpha);
  }

  function onRaceRequestStart(payload) {
    if (payload && typeof payload.raceId === 'string') {
      startRace(payload.raceId);
    }
  }

  function onRaceRestart(payload) {
    if (payload && typeof payload.raceId === 'string') {
      startRace(payload.raceId);
    } else {
      restartRace();
    }
  }

  function onRaceAbort(payload) {
    abortRace((payload && payload.reason) || 'abort');
  }

  function onCarCollision(payload) {
    if (activeRaceState.phase === 'RUNNING' && currentDef && currentDef.type === 'drift') {
      driftTracker.onCollision(payload, ctx ? ctx.bus : null);
      const pDrift = driftTracker.getSlot(0);
      if (pDrift) {
        activeRaceState.driftScore = Math.round(pDrift.totalScore);
        activeRaceState.driftCombo = Math.round(pDrift.comboPoints);
        activeRaceState.driftMultiplier = pDrift.multiplier;
      }
    }
  }

  /**
   * Initializes raceManager and attaches EventBus subscriptions.
   * @param {object} nextCtx - Shared engine GameContext.
   */
  function init(nextCtx) {
    dispose();
    ctx = nextCtx || null;
    if (ctx && ctx.bus && typeof ctx.bus.on === 'function') {
      unsubs.push(ctx.bus.on(EVENTS.RACE_REQUEST_START, onRaceRequestStart));
      unsubs.push(ctx.bus.on(EVENTS.RACE_RESTART, onRaceRestart));
      unsubs.push(ctx.bus.on(EVENTS.RACE_ABORT, onRaceAbort));
      unsubs.push(ctx.bus.on(EVENTS.CAR_COLLISION, onCarCollision));
    }
  }

  /**
   * Returns true while a race is actively in COUNTDOWN or RUNNING.
   * @returns {boolean}
   */
  function isRaceActive() {
    return activeRaceState.phase === 'COUNTDOWN' || activeRaceState.phase === 'RUNNING';
  }

  /**
   * Returns the pre-allocated ActiveRaceState object.
   * @returns {object}
   */
  function getActiveRaceState() {
    return activeRaceState;
  }

  /**
   * Returns the array of live RivalSummary records for active rivals.
   * @returns {Array<object>}
   */
  function getRivals() {
    return rivalFleet.getSummaries();
  }

  /**
   * Cleans up all active rivals, checkpoints, and EventBus listeners.
   */
  function dispose() {
    for (let i = 0; i < unsubs.length; i++) {
      unsubs[i]();
    }
    unsubs.length = 0;
    rivalFleet.destroyAll();
    checkpointTracker.reset();
    driftTracker.reset();
    dragController.reset();
    currentDef = null;
    activeRaceState.active = false;
    activeRaceState.phase = 'IDLE';
    ctx = null;
  }

  return {
    init,
    update,
    render,
    dispose,
    startRace,
    restartRace,
    abortRace,
    isRaceActive,
    getActiveRaceState,
    getRivals,
  };
}
