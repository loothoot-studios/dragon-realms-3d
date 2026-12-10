/**
 * Race UI system ('raceUI') mounted in #race-ui-root.
 * Manages free-roam beacon prompt, countdown overlay, top race status bar,
 * Drift combo panel, Drag RPM/shift panel, and Podium results modal.
 * Refreshes DOM at <= 15 Hz only on value changes; zero per-frame allocations.
 * Units: meters (m), seconds (s), milliseconds (ms).
 */

import { CONFIG } from '../core/config.js';
import { EVENTS } from '../core/events.js';
import { GAME_STATES } from '../core/gameState.js';

const MAX_STANDINGS_ROWS = 8;
const GEAR_LABELS = Object.freeze(['R', 'N', '1', '2', '3', '4', '5', '6']);
const TYPE_CLASSES = Object.freeze([
  'race-type-circuit',
  'race-type-sprint',
  'race-type-drift',
  'race-type-drag',
]);

/** Preallocated scaleX transforms in 0.5% steps (0..200) for Drag RPM bar. */
const SCALE_X_TABLE = new Array(201);
for (let i = 0; i <= 200; i++) {
  SCALE_X_TABLE[i] = 'scaleX(' + (i / 200).toFixed(3) + ')';
}

/**
 * Clamps a numeric value to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Formats milliseconds into MM:SS.d (1 decimal) for live race clock.
 * Only called when tenths value actually changes.
 * @param {number} tenthsTotal - Total tenths of a second (>= 0).
 * @returns {string}
 */
function formatRaceTenths(tenthsTotal) {
  const safe = tenthsTotal < 0 ? 0 : tenthsTotal | 0;
  const tenths = safe % 10;
  const totalSec = (safe / 10) | 0;
  const sec = totalSec % 60;
  const min = (totalSec / 60) | 0;
  const mm = min < 10 ? '0' + min : String(min);
  const ss = sec < 10 ? '0' + sec : String(sec);
  return mm + ':' + ss + '.' + tenths;
}

/**
 * Formats milliseconds into MM:SS.dd (hundredths) for final standings table.
 * @param {number} ms
 * @returns {string}
 */
function formatResultsTime(ms) {
  const safe = ms > 0 ? Math.round(ms) : 0;
  const hundredths = Math.floor((safe % 1000) / 10);
  const totalSec = Math.floor(safe / 1000);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60);
  const mm = min < 10 ? '0' + min : String(min);
  const ss = sec < 10 ? '0' + sec : String(sec);
  const hh = hundredths < 10 ? '0' + hundredths : String(hundredths);
  return mm + ':' + ss + '.' + hh;
}

/**
 * Applies `.race-type-<type>` modifier class on an element.
 * @param {HTMLElement | null} el
 * @param {string} type
 */
function applyDisciplineClass(el, type) {
  if (!el) return;
  for (let i = 0; i < TYPE_CLASSES.length; i++) {
    el.classList.remove(TYPE_CLASSES[i]);
  }
  const safeType =
    type === 'sprint' || type === 'drift' || type === 'drag' ? type : 'circuit';
  el.classList.add('race-type-' + safeType);
}

/**
 * Translates DRAG_SHIFT rating + kind into Spanish UI label and modifier class.
 * @param {string} kind - 'launch' | 'shift'
 * @param {string} rating - 'perfect' | 'good' | 'early' | 'late' | 'overrev' | 'wheelspin'
 * @returns {{ label: string, modClass: string }}
 */
function describeDragFeedback(kind, rating) {
  if (kind === 'launch') {
    if (rating === 'perfect') return { label: '¡SALIDA PERFECTA!', modClass: '' };
    if (rating === 'good') return { label: '¡BUENA SALIDA!', modClass: 'is-good' };
    if (rating === 'wheelspin' || rating === 'overrev') {
      return { label: '¡PATINAZO!', modClass: 'is-bad' };
    }
    return { label: 'SALIDA LENTA', modClass: 'is-warn' };
  }
  if (rating === 'perfect') return { label: '¡CAMBIO PERFECTO!', modClass: '' };
  if (rating === 'good') return { label: 'CAMBIO BUENO', modClass: 'is-good' };
  if (rating === 'early') return { label: 'CAMBIO TEMPRANO', modClass: 'is-warn' };
  if (rating === 'late') return { label: 'CAMBIO TARDÍO', modClass: 'is-warn' };
  return { label: '¡SOBRERREVOLUCIÓN!', modClass: 'is-bad' };
}

/**
 * Creates the Race UI GameSystem.
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void,
 *   isResultsOpen: () => boolean
 * }} RaceUI GameSystem instance.
 */
export function createRaceUI() {
  /** @type {object | null} */
  let ctx = null;
  /** @type {HTMLElement | null} */
  let rootEl = null;

  // 1. Beacon Prompt DOM
  /** @type {HTMLDivElement | null} */
  let beaconCardEl = null;
  /** @type {HTMLSpanElement | null} */
  let beaconBadgeEl = null;
  /** @type {HTMLSpanElement | null} */
  let beaconMetaEl = null;
  /** @type {HTMLHeadingElement | null} */
  let beaconTitleEl = null;
  /** @type {HTMLSpanElement | null} */
  let beaconMoneyEl = null;
  /** @type {HTMLSpanElement | null} */
  let beaconRepEl = null;
  /** @type {HTMLDivElement | null} */
  let beaconLockEl = null;
  /** @type {HTMLButtonElement | null} */
  let beaconBtnEl = null;

  // 2. Countdown DOM
  /** @type {HTMLDivElement | null} */
  let countdownEl = null;

  // 3. Top Race HUD Bar DOM
  /** @type {HTMLDivElement | null} */
  let hudBarEl = null;
  /** @type {HTMLSpanElement | null} */
  let posCurrentEl = null;
  /** @type {HTMLSpanElement | null} */
  let posTotalEl = null;
  /** @type {HTMLSpanElement | null} */
  let progressMainEl = null;
  /** @type {HTMLSpanElement | null} */
  let progressSubEl = null;
  /** @type {HTMLSpanElement | null} */
  let timerValueEl = null;

  // 4. Drift Panel DOM
  /** @type {HTMLDivElement | null} */
  let driftPanelEl = null;
  /** @type {HTMLSpanElement | null} */
  let driftScoreEl = null;
  /** @type {HTMLSpanElement | null} */
  let driftMultEl = null;
  /** @type {HTMLSpanElement | null} */
  let driftComboEl = null;
  /** @type {HTMLSpanElement | null} */
  let driftTargetEl = null;

  // 5. Drag Panel DOM
  /** @type {HTMLDivElement | null} */
  let dragPanelEl = null;
  /** @type {HTMLSpanElement | null} */
  let dragGearEl = null;
  /** @type {HTMLSpanElement | null} */
  let dragRpmEl = null;
  /** @type {HTMLSpanElement | null} */
  let dragCueEl = null;
  /** @type {HTMLDivElement | null} */
  let dragFillEl = null;
  /** @type {HTMLDivElement | null} */
  let dragSweetEl = null;
  /** @type {HTMLDivElement | null} */
  let dragFeedbackEl = null;
  /** @type {HTMLButtonElement | null} */
  let dragDownBtn = null;
  /** @type {HTMLButtonElement | null} */
  let dragUpBtn = null;

  // 6. Results / Podium Modal DOM
  /** @type {HTMLDivElement | null} */
  let resultsBackdropEl = null;
  /** @type {HTMLDivElement | null} */
  let resultsCardEl = null;
  /** @type {HTMLHeadingElement | null} */
  let resultsHeadlineEl = null;
  /** @type {HTMLSpanElement | null} */
  let resultsModeBadgeEl = null;
  /** @type {HTMLSpanElement | null} */
  let resultsRaceTitleEl = null;
  /** @type {HTMLSpanElement | null} */
  let resultsRecordEl = null;
  /** @type {HTMLSpanElement | null} */
  let resultsMoneyEl = null;
  /** @type {HTMLSpanElement | null} */
  let resultsRepEl = null;
  /** @type {HTMLButtonElement | null} */
  let resultsRetryBtn = null;
  /** @type {HTMLButtonElement | null} */
  let resultsContinueBtn = null;

  /**
   * Preallocated standings rows inside results modal.
   * @type {Array<{ li: HTMLLIElement, pos: HTMLSpanElement, name: HTMLSpanElement, metric: HTMLSpanElement }>}
   */
  const standingRows = [];

  /** @type {Array<() => void>} */
  const unsubs = [];

  // Runtime state & caches
  let minUpdateDt = CONFIG.HUD.MIN_UPDATE_DT;
  let accum = 0;

  /** @type {object | null} */
  let availableBeacon = null;
  let activeRaceId = '';
  let activeRaceType = 'circuit';
  let finishedRaceId = '';
  let resultsOpen = false;

  let countdownHideTimer = 0;
  let countdownPopFlip = false;
  let dragFeedbackTimer = 0;

  // Cached values to skip redundant DOM writes
  let cachedPos = -1;
  let cachedTotalRacers = -1;
  let cachedLap = -1;
  let cachedTotalLaps = -1;
  let cachedCpIdx = -1;
  let cachedTotalCps = -1;
  let cachedTenths = -1;

  let cachedDriftScore = -1;
  let cachedDriftCombo = -1;
  let cachedDriftMult = -1;
  let cachedDriftHot = false;
  let cachedDriftTarget = -1;

  let cachedDragGearIdx = -99;
  let cachedDragRpm50 = -1;
  let cachedDragFillStep = -1;
  let cachedDragSweetMode = '';
  let cachedDragSweetMaxRpm = -1;
  let cachedDragCueState = 0; // 0 = hidden, 1 = shift/launch green, 2 = overrev

  const touchShiftUpOn = { shiftUp: true };
  const touchShiftUpOff = { shiftUp: false };
  const touchShiftDownOn = { shiftDown: true };
  const touchShiftDownOff = { shiftDown: false };

  /**
   * Resets cached HUD primitives so a fresh race forces initial DOM writes.
   */
  function resetRaceCaches() {
    cachedPos = -1;
    cachedTotalRacers = -1;
    cachedLap = -1;
    cachedTotalLaps = -1;
    cachedCpIdx = -1;
    cachedTotalCps = -1;
    cachedTenths = -1;

    cachedDriftScore = -1;
    cachedDriftCombo = -1;
    cachedDriftMult = -1;
    cachedDriftHot = false;
    cachedDriftTarget = -1;

    cachedDragGearIdx = -99;
    cachedDragRpm50 = -1;
    cachedDragFillStep = -1;
    cachedDragSweetMode = '';
    cachedDragSweetMaxRpm = -1;
    cachedDragCueState = 0;
  }

  /**
   * Renders or hides the free-roam beacon prompt card.
   * @param {object | null} payload
   */
  function updateBeaconPrompt(payload) {
    availableBeacon = payload || null;
    if (!beaconCardEl) return;

    const currState =
      ctx && ctx.state && typeof ctx.state.getState === 'function'
        ? ctx.state.getState()
        : GAME_STATES.FREE_ROAM;

    if (!payload || currState !== GAME_STATES.FREE_ROAM) {
      beaconCardEl.classList.add('is-hidden');
      return;
    }

    const cfg = (ctx && ctx.config) || CONFIG;
    const typeMeta = cfg.RACE.TYPES[payload.type] || cfg.RACE.TYPES.circuit;
    applyDisciplineClass(beaconCardEl, payload.type);

    if (beaconBadgeEl) {
      beaconBadgeEl.textContent = typeMeta ? typeMeta.label : payload.type;
    }
    if (beaconTitleEl) {
      beaconTitleEl.textContent = payload.title || 'Evento Callejero';
    }
    if (beaconMetaEl) {
      const distM = Math.round(payload.distance || 0);
      const distLabel =
        distM >= 1000 ? (distM / 1000).toFixed(1) + ' KM' : distM + ' M';
      if (payload.type === 'drift' && payload.targetDriftScore > 0) {
        beaconMetaEl.textContent =
          (payload.laps > 1 ? payload.laps + ' VUELTAS · ' : '') +
          'META ' +
          Math.round(payload.targetDriftScore) +
          ' PTS';
      } else if (payload.laps > 1) {
        beaconMetaEl.textContent = payload.laps + ' VUELTAS · ' + distLabel;
      } else {
        beaconMetaEl.textContent = '1 VUELTA · ' + distLabel;
      }
    }

    const money = payload.rewardMoney !== undefined ? payload.rewardMoney : payload.reward || 0;
    const rep = payload.rewardRep || 0;
    if (beaconMoneyEl) beaconMoneyEl.textContent = '+$' + Math.round(money);
    if (beaconRepEl) beaconRepEl.textContent = '+' + Math.round(rep) + ' REP';

    const locked = Boolean(payload.locked);
    if (beaconLockEl) {
      if (locked) {
        beaconLockEl.textContent =
          'Bloqueado · Requiere ' + Math.round(payload.requiredRep || 0) + ' REP';
        beaconLockEl.classList.remove('is-hidden');
      } else {
        beaconLockEl.classList.add('is-hidden');
      }
    }

    if (beaconBtnEl) {
      beaconBtnEl.disabled = locked;
      beaconBtnEl.textContent = locked ? 'REPUTACIÓN INSUFICIENTE' : 'COMPETIR [E]';
    }

    beaconCardEl.classList.remove('is-hidden');
  }

  /**
   * Shows/hides active race HUD panels based on GameState, race discipline, and podium modal.
   */
  function syncRacePanelsVisibility() {
    const currState =
      ctx && ctx.state && typeof ctx.state.getState === 'function'
        ? ctx.state.getState()
        : GAME_STATES.FREE_ROAM;
    const showRaceHud = currState === GAME_STATES.RACE && !resultsOpen;

    if (hudBarEl) {
      if (showRaceHud) hudBarEl.classList.remove('is-hidden');
      else hudBarEl.classList.add('is-hidden');
    }
    if (driftPanelEl) {
      if (showRaceHud && activeRaceType === 'drift') driftPanelEl.classList.remove('is-hidden');
      else driftPanelEl.classList.add('is-hidden');
    }
    if (dragPanelEl) {
      if (showRaceHud && activeRaceType === 'drag') dragPanelEl.classList.remove('is-hidden');
      else dragPanelEl.classList.add('is-hidden');
    }
    if (!showRaceHud && countdownEl) {
      countdownEl.classList.add('is-hidden');
      countdownHideTimer = 0;
    }
  }

  /**
   * Updates Drift panel numbers only when changed.
   * @param {number} score
   * @param {number} combo
   * @param {number} mult
   * @param {number} target
   * @param {boolean} active
   */
  function writeDriftValues(score, combo, mult, target, active) {
    const sInt = Math.round(score || 0);
    if (sInt !== cachedDriftScore && driftScoreEl) {
      cachedDriftScore = sInt;
      driftScoreEl.textContent = sInt + ' PTS';
    }

    const mInt = Math.max(1, Math.round(mult || 1));
    if (mInt !== cachedDriftMult && driftMultEl) {
      cachedDriftMult = mInt;
      driftMultEl.textContent = 'x' + mInt;
    }

    const hot = Boolean(active || mInt >= 3);
    if (hot !== cachedDriftHot && driftMultEl) {
      cachedDriftHot = hot;
      if (hot) driftMultEl.classList.add('is-hot');
      else driftMultEl.classList.remove('is-hot');
    }

    const cInt = Math.round(combo || 0);
    if (cInt !== cachedDriftCombo && driftComboEl) {
      cachedDriftCombo = cInt;
      driftComboEl.textContent = cInt > 0 ? 'RACHA +' + cInt : 'RACHA 0';
    }

    const tInt = Math.round(target || 0);
    if (tInt !== cachedDriftTarget && driftTargetEl) {
      cachedDriftTarget = tInt;
      driftTargetEl.textContent = 'META ' + tInt;
    }
  }

  /**
   * Populates and displays the Podium / Results modal on RACE_FINISH.
   * @param {object} payload
   */
  function showResultsModal(payload) {
    if (!payload || !resultsBackdropEl) return;

    resultsOpen = true;
    finishedRaceId = payload.raceId || activeRaceId || '';
    const rType = payload.type || activeRaceType || 'circuit';
    const cfg = (ctx && ctx.config) || CONFIG;
    const typeMeta = cfg.RACE.TYPES[rType] || cfg.RACE.TYPES.circuit;

    applyDisciplineClass(resultsCardEl, rType);
    syncRacePanelsVisibility();

    const won = payload.won !== undefined ? Boolean(payload.won) : payload.position === 1;
    if (resultsHeadlineEl) {
      resultsHeadlineEl.textContent = won
        ? '¡VICTORIA!'
        : (payload.position || 1) + '.º PUESTO';
      if (won) resultsHeadlineEl.classList.add('is-victory');
      else resultsHeadlineEl.classList.remove('is-victory');
    }

    if (resultsModeBadgeEl) {
      resultsModeBadgeEl.textContent = typeMeta ? typeMeta.label : rType;
    }
    if (resultsRaceTitleEl) {
      resultsRaceTitleEl.textContent = payload.title || 'Carrera Finalizada';
    }
    if (resultsRecordEl) {
      if (payload.isNewRecord) resultsRecordEl.classList.remove('is-hidden');
      else resultsRecordEl.classList.add('is-hidden');
    }

    const standings = Array.isArray(payload.standings) ? payload.standings : [];
    const rowCount = standings.length;

    for (let i = 0; i < MAX_STANDINGS_ROWS; i++) {
      const slot = standingRows[i];
      if (!slot) continue;

      if (i < rowCount) {
        const entry = standings[i];
        slot.li.classList.remove('is-hidden');
        if (entry.isPlayer) slot.li.classList.add('is-player');
        else slot.li.classList.remove('is-player');

        const posNum = entry.position || i + 1;
        slot.pos.textContent = posNum + '.º';
        slot.name.textContent = entry.name || (entry.isPlayer ? 'Tú' : 'Rival');

        if (rType === 'drift') {
          slot.metric.textContent = Math.round(entry.driftScore || 0) + ' PTS';
        } else if (entry.finished || entry.elapsedMs > 0) {
          slot.metric.textContent = formatResultsTime(entry.elapsedMs || payload.elapsedMs || 0);
        } else {
          slot.metric.textContent = 'EN RUTA';
        }
      } else if (i === 0 && rowCount === 0) {
        // Fallback single player entry if standings array was omitted
        slot.li.classList.remove('is-hidden');
        slot.li.classList.add('is-player');
        slot.pos.textContent = (payload.position || 1) + '.º';
        slot.name.textContent = 'Jugador';
        slot.metric.textContent =
          rType === 'drift'
            ? Math.round(payload.driftScore || 0) + ' PTS'
            : formatResultsTime(payload.elapsedMs || 0);
      } else {
        slot.li.classList.add('is-hidden');
        slot.li.classList.remove('is-player');
      }
    }

    if (resultsMoneyEl) {
      resultsMoneyEl.textContent = '+$' + Math.round(payload.rewardMoney || 0);
    }
    if (resultsRepEl) {
      resultsRepEl.textContent = '+' + Math.round(payload.rewardRep || 0) + ' REP';
    }

    resultsBackdropEl.classList.remove('is-hidden');
  }

  /**
   * Hides the results modal.
   */
  function hideResultsModal() {
    resultsOpen = false;
    if (resultsBackdropEl) {
      resultsBackdropEl.classList.add('is-hidden');
    }
  }

  function onBeaconCompeteClick() {
    if (!ctx || !availableBeacon || availableBeacon.locked) return;
    if (ctx.bus && typeof ctx.bus.emit === 'function') {
      ctx.bus.emit(EVENTS.RACE_REQUEST_START, { raceId: availableBeacon.raceId });
    }
  }

  function onRetryClick() {
    if (!ctx) return;
    const targetRaceId = finishedRaceId || activeRaceId;
    hideResultsModal();
    if (ctx.bus && typeof ctx.bus.emit === 'function') {
      ctx.bus.emit(
        EVENTS.RACE_RESTART,
        targetRaceId ? { raceId: targetRaceId } : {}
      );
    }
  }

  function onContinueFreeRoamClick() {
    if (!ctx) return;
    const targetRaceId = finishedRaceId || activeRaceId;
    hideResultsModal();
    syncRacePanelsVisibility();
    if (ctx.bus && typeof ctx.bus.emit === 'function') {
      ctx.bus.emit(EVENTS.RACE_ABORT, {
        raceId: targetRaceId || undefined,
        reason: 'finish_continue',
      });
    }
    const hasRaceManager =
      typeof ctx.getSystem === 'function' && Boolean(ctx.getSystem('raceManager'));
    if (
      !hasRaceManager &&
      ctx.state &&
      typeof ctx.state.getState === 'function' &&
      ctx.state.getState() === GAME_STATES.RACE
    ) {
      ctx.state.setState(GAME_STATES.FREE_ROAM, { source: 'finish_continue' });
    }
  }

  /**
   * @param {PointerEvent} e
   */
  function onDragShiftUpDown(e) {
    e.preventDefault();
    if (ctx && ctx.input && typeof ctx.input.setTouchState === 'function') {
      ctx.input.setTouchState(touchShiftUpOn);
    }
  }

  function onDragShiftUpRelease() {
    if (ctx && ctx.input && typeof ctx.input.setTouchState === 'function') {
      ctx.input.setTouchState(touchShiftUpOff);
    }
  }

  /**
   * @param {PointerEvent} e
   */
  function onDragShiftDownDown(e) {
    e.preventDefault();
    if (ctx && ctx.input && typeof ctx.input.setTouchState === 'function') {
      ctx.input.setTouchState(touchShiftDownOn);
    }
  }

  function onDragShiftDownRelease() {
    if (ctx && ctx.input && typeof ctx.input.setTouchState === 'function') {
      ctx.input.setTouchState(touchShiftDownOff);
    }
  }

  /**
   * Builds all static DOM elements inside #race-ui-root once.
   */
  function buildDom() {
    if (!rootEl) return;
    rootEl.textContent = '';
    standingRows.length = 0;

    // 1. Beacon Prompt Card
    beaconCardEl = document.createElement('div');
    beaconCardEl.className = 'race-beacon-card race-type-circuit is-hidden';

    const bHeader = document.createElement('div');
    bHeader.className = 'race-beacon-header';
    beaconBadgeEl = document.createElement('span');
    beaconBadgeEl.className = 'race-mode-badge';
    beaconBadgeEl.textContent = 'CIRCUITO';
    beaconMetaEl = document.createElement('span');
    beaconMetaEl.className = 'race-beacon-meta';
    beaconMetaEl.textContent = '2 VUELTAS';
    bHeader.appendChild(beaconBadgeEl);
    bHeader.appendChild(beaconMetaEl);

    beaconTitleEl = document.createElement('h2');
    beaconTitleEl.className = 'race-beacon-title';
    beaconTitleEl.textContent = 'Carrera Nocturna';

    const bRewards = document.createElement('div');
    bRewards.className = 'race-beacon-rewards';
    beaconMoneyEl = document.createElement('span');
    beaconMoneyEl.className = 'race-reward-money';
    beaconMoneyEl.textContent = '+$500';
    beaconRepEl = document.createElement('span');
    beaconRepEl.className = 'race-reward-rep';
    beaconRepEl.textContent = '+150 REP';
    bRewards.appendChild(beaconMoneyEl);
    bRewards.appendChild(beaconRepEl);

    beaconLockEl = document.createElement('div');
    beaconLockEl.className = 'race-lock-notice is-hidden';

    beaconBtnEl = document.createElement('button');
    beaconBtnEl.type = 'button';
    beaconBtnEl.className = 'race-beacon-btn';
    beaconBtnEl.textContent = 'COMPETIR [E]';
    beaconBtnEl.addEventListener('click', onBeaconCompeteClick);

    beaconCardEl.appendChild(bHeader);
    beaconCardEl.appendChild(beaconTitleEl);
    beaconCardEl.appendChild(bRewards);
    beaconCardEl.appendChild(beaconLockEl);
    beaconCardEl.appendChild(beaconBtnEl);

    // 2. Central Countdown Overlay
    countdownEl = document.createElement('div');
    countdownEl.className = 'race-countdown-overlay is-hidden';
    countdownEl.textContent = '3';

    // 3. Top Race HUD Bar
    hudBarEl = document.createElement('div');
    hudBarEl.className = 'race-hud-bar race-type-circuit is-hidden';

    const posBlock = document.createElement('div');
    posBlock.className = 'race-pos-block';
    const posLabel = document.createElement('span');
    posLabel.className = 'race-pos-label';
    posLabel.textContent = 'POS';
    posCurrentEl = document.createElement('span');
    posCurrentEl.className = 'race-pos-current';
    posCurrentEl.textContent = '1';
    posTotalEl = document.createElement('span');
    posTotalEl.className = 'race-pos-total';
    posTotalEl.textContent = '/4';
    posBlock.appendChild(posLabel);
    posBlock.appendChild(posCurrentEl);
    posBlock.appendChild(posTotalEl);

    const progBlock = document.createElement('div');
    progBlock.className = 'race-progress-block';
    progressMainEl = document.createElement('span');
    progressMainEl.className = 'race-progress-main';
    progressMainEl.textContent = 'VUELTA 1/2';
    progressSubEl = document.createElement('span');
    progressSubEl.className = 'race-progress-sub';
    progressSubEl.textContent = 'CP 1/6';
    progBlock.appendChild(progressMainEl);
    progBlock.appendChild(progressSubEl);

    const timerBlock = document.createElement('div');
    timerBlock.className = 'race-timer-block';
    const timerLabel = document.createElement('span');
    timerLabel.className = 'race-timer-label';
    timerLabel.textContent = 'TIEMPO';
    timerValueEl = document.createElement('span');
    timerValueEl.className = 'race-timer-value';
    timerValueEl.textContent = '00:00.0';
    timerBlock.appendChild(timerLabel);
    timerBlock.appendChild(timerValueEl);

    hudBarEl.appendChild(posBlock);
    hudBarEl.appendChild(progBlock);
    hudBarEl.appendChild(timerBlock);

    // 4. Drift Mode Score Panel
    driftPanelEl = document.createElement('div');
    driftPanelEl.className = 'race-drift-panel is-hidden';

    const driftTop = document.createElement('div');
    driftTop.className = 'race-drift-top';
    driftScoreEl = document.createElement('span');
    driftScoreEl.className = 'race-drift-score';
    driftScoreEl.textContent = '0 PTS';
    driftMultEl = document.createElement('span');
    driftMultEl.className = 'race-drift-mult';
    driftMultEl.textContent = 'x1';
    driftTop.appendChild(driftScoreEl);
    driftTop.appendChild(driftMultEl);

    const driftBottom = document.createElement('div');
    driftBottom.className = 'race-drift-bottom';
    driftComboEl = document.createElement('span');
    driftComboEl.className = 'race-drift-combo';
    driftComboEl.textContent = 'RACHA 0';
    driftTargetEl = document.createElement('span');
    driftTargetEl.className = 'race-drift-target';
    driftTargetEl.textContent = 'META 0';
    driftBottom.appendChild(driftComboEl);
    driftBottom.appendChild(driftTargetEl);

    driftPanelEl.appendChild(driftTop);
    driftPanelEl.appendChild(driftBottom);

    // 5. Drag Mode Precision RPM & Shift Panel
    dragPanelEl = document.createElement('div');
    dragPanelEl.className = 'race-drag-panel is-hidden';

    const dragHeader = document.createElement('div');
    dragHeader.className = 'drag-header-row';
    dragGearEl = document.createElement('span');
    dragGearEl.className = 'drag-gear-label';
    dragGearEl.textContent = 'MARCHA 1';
    dragCueEl = document.createElement('span');
    dragCueEl.className = 'drag-shift-cue';
    dragCueEl.textContent = '¡CAMBIA!';
    dragRpmEl = document.createElement('span');
    dragRpmEl.className = 'drag-rpm-label';
    dragRpmEl.textContent = '1000 RPM';
    dragHeader.appendChild(dragGearEl);
    dragHeader.appendChild(dragCueEl);
    dragHeader.appendChild(dragRpmEl);

    const dragTrack = document.createElement('div');
    dragTrack.className = 'drag-rpm-track';
    dragFillEl = document.createElement('div');
    dragFillEl.className = 'drag-rpm-fill';
    dragSweetEl = document.createElement('div');
    dragSweetEl.className = 'drag-rpm-sweet';
    dragTrack.appendChild(dragFillEl);
    dragTrack.appendChild(dragSweetEl);

    dragFeedbackEl = document.createElement('div');
    dragFeedbackEl.className = 'drag-feedback-badge';
    dragFeedbackEl.textContent = '¡SALIDA PERFECTA!';

    const dragShiftRow = document.createElement('div');
    dragShiftRow.className = 'drag-QuickShift-row';
    dragDownBtn = document.createElement('button');
    dragDownBtn.type = 'button';
    dragDownBtn.className = 'drag-shift-btn is-down';
    dragDownBtn.textContent = 'MARCHA - [Z]';
    dragDownBtn.addEventListener('pointerdown', onDragShiftDownDown, { passive: false });
    dragDownBtn.addEventListener('pointerup', onDragShiftDownRelease);
    dragDownBtn.addEventListener('pointercancel', onDragShiftDownRelease);
    dragDownBtn.addEventListener('pointerleave', onDragShiftDownRelease);

    dragUpBtn = document.createElement('button');
    dragUpBtn.type = 'button';
    dragUpBtn.className = 'drag-shift-btn is-up';
    dragUpBtn.textContent = 'MARCHA + [Q]';
    dragUpBtn.addEventListener('pointerdown', onDragShiftUpDown, { passive: false });
    dragUpBtn.addEventListener('pointerup', onDragShiftUpRelease);
    dragUpBtn.addEventListener('pointercancel', onDragShiftUpRelease);
    dragUpBtn.addEventListener('pointerleave', onDragShiftUpRelease);

    dragShiftRow.appendChild(dragDownBtn);
    dragShiftRow.appendChild(dragUpBtn);

    dragPanelEl.appendChild(dragHeader);
    dragPanelEl.appendChild(dragTrack);
    dragPanelEl.appendChild(dragFeedbackEl);
    dragPanelEl.appendChild(dragShiftRow);

    // 6. Results / Podium Modal
    resultsBackdropEl = document.createElement('div');
    resultsBackdropEl.className = 'race-results-backdrop is-hidden';
    resultsBackdropEl.setAttribute('role', 'dialog');
    resultsBackdropEl.setAttribute('aria-modal', 'true');
    resultsBackdropEl.setAttribute('aria-label', 'Resultados de la carrera');

    resultsCardEl = document.createElement('div');
    resultsCardEl.className = 'race-results-card race-type-circuit';

    const resHeader = document.createElement('div');
    resHeader.className = 'race-results-header';

    const resTopRow = document.createElement('div');
    resTopRow.className = 'race-results-toprow';
    resultsHeadlineEl = document.createElement('h2');
    resultsHeadlineEl.className = 'race-results-headline';
    resultsHeadlineEl.textContent = '¡VICTORIA!';
    resultsModeBadgeEl = document.createElement('span');
    resultsModeBadgeEl.className = 'race-mode-badge';
    resultsModeBadgeEl.textContent = 'CIRCUITO';
    resTopRow.appendChild(resultsHeadlineEl);
    resTopRow.appendChild(resultsModeBadgeEl);

    const resSubRow = document.createElement('div');
    resSubRow.className = 'race-results-subtitle';
    resultsRaceTitleEl = document.createElement('span');
    resultsRaceTitleEl.textContent = 'Evento';
    resultsRecordEl = document.createElement('span');
    resultsRecordEl.className = 'race-record-badge is-hidden';
    resultsRecordEl.textContent = '¡NUEVO RÉCORD!';
    resSubRow.appendChild(resultsRaceTitleEl);
    resSubRow.appendChild(resultsRecordEl);

    resHeader.appendChild(resTopRow);
    resHeader.appendChild(resSubRow);

    const standingsList = document.createElement('ul');
    standingsList.className = 'race-standings-list';
    for (let i = 0; i < MAX_STANDINGS_ROWS; i++) {
      const li = document.createElement('li');
      li.className = 'race-standing-row is-hidden';
      const pos = document.createElement('span');
      pos.className = 'race-standing-pos';
      const name = document.createElement('span');
      name.className = 'race-standing-name';
      const metric = document.createElement('span');
      metric.className = 'race-standing-metric';
      li.appendChild(pos);
      li.appendChild(name);
      li.appendChild(metric);
      standingsList.appendChild(li);
      standingRows.push({ li, pos, name, metric });
    }

    const rewardsSummary = document.createElement('div');
    rewardsSummary.className = 'race-rewards-summary';

    const moneyBox = document.createElement('div');
    moneyBox.className = 'race-reward-box';
    const moneyBoxLbl = document.createElement('span');
    moneyBoxLbl.className = 'race-reward-box-label';
    moneyBoxLbl.textContent = 'Premio Dinero';
    resultsMoneyEl = document.createElement('span');
    resultsMoneyEl.className = 'race-reward-box-val is-money';
    resultsMoneyEl.textContent = '+$0';
    moneyBox.appendChild(moneyBoxLbl);
    moneyBox.appendChild(resultsMoneyEl);

    const repBox = document.createElement('div');
    repBox.className = 'race-reward-box';
    const repBoxLbl = document.createElement('span');
    repBoxLbl.className = 'race-reward-box-label';
    repBoxLbl.textContent = 'Reputación';
    resultsRepEl = document.createElement('span');
    resultsRepEl.className = 'race-reward-box-val is-rep';
    resultsRepEl.textContent = '+0 REP';
    repBox.appendChild(repBoxLbl);
    repBox.appendChild(resultsRepEl);

    rewardsSummary.appendChild(moneyBox);
    rewardsSummary.appendChild(repBox);

    const actionsRow = document.createElement('div');
    actionsRow.className = 'race-results-actions';

    resultsRetryBtn = document.createElement('button');
    resultsRetryBtn.type = 'button';
    resultsRetryBtn.className = 'race-action-btn is-retry';
    resultsRetryBtn.textContent = 'Reintentar';
    resultsRetryBtn.addEventListener('click', onRetryClick);

    resultsContinueBtn = document.createElement('button');
    resultsContinueBtn.type = 'button';
    resultsContinueBtn.className = 'race-action-btn is-primary';
    resultsContinueBtn.textContent = 'Volver a Pista Libre';
    resultsContinueBtn.addEventListener('click', onContinueFreeRoamClick);

    actionsRow.appendChild(resultsRetryBtn);
    actionsRow.appendChild(resultsContinueBtn);

    resultsCardEl.appendChild(resHeader);
    resultsCardEl.appendChild(standingsList);
    resultsCardEl.appendChild(rewardsSummary);
    resultsCardEl.appendChild(actionsRow);
    resultsBackdropEl.appendChild(resultsCardEl);

    rootEl.appendChild(beaconCardEl);
    rootEl.appendChild(countdownEl);
    rootEl.appendChild(hudBarEl);
    rootEl.appendChild(driftPanelEl);
    rootEl.appendChild(dragPanelEl);
    rootEl.appendChild(resultsBackdropEl);
  }

  /**
   * Initializes Race UI DOM and subscribes to race & game state events.
   * @param {object} context - Shared GameContext.
   */
  function init(context) {
    ctx = context;
    const cfg = (ctx && ctx.config) || CONFIG;
    minUpdateDt = cfg.HUD.MIN_UPDATE_DT;
    resultsOpen = false;
    resetRaceCaches();

    if (typeof document !== 'undefined') {
      rootEl = document.getElementById('race-ui-root');
      buildDom();
    }

    const bus = ctx && ctx.bus;
    if (bus && typeof bus.on === 'function') {
      unsubs.push(
        bus.on(EVENTS.RACE_AVAILABLE, (payload) => {
          updateBeaconPrompt(payload);
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_START, (payload) => {
          if (!payload) return;
          activeRaceId = payload.raceId || '';
          activeRaceType = payload.type || 'circuit';
          hideResultsModal();
          updateBeaconPrompt(null);
          resetRaceCaches();

          applyDisciplineClass(hudBarEl, activeRaceType);
          if (activeRaceType === 'drift') {
            writeDriftValues(0, 0, 1, payload.targetDriftScore || 0, false);
          }
          if (dragFeedbackEl) {
            dragFeedbackEl.classList.remove('is-visible', 'is-good', 'is-warn', 'is-bad');
          }
          dragFeedbackTimer = 0;

          syncRacePanelsVisibility();
          accum = minUpdateDt;
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_COUNTDOWN, (payload) => {
          if (!payload || !countdownEl) return;
          const isGo = payload.value === 0;
          countdownEl.textContent = payload.label || (isGo ? '¡YA!' : String(payload.value));
          if (isGo) {
            countdownEl.classList.add('is-go');
            countdownHideTimer = 0.85;
          } else {
            countdownEl.classList.remove('is-go');
            countdownHideTimer = 0;
          }

          countdownPopFlip = !countdownPopFlip;
          countdownEl.classList.remove('is-hidden', 'is-pop-a', 'is-pop-b');
          countdownEl.classList.add(countdownPopFlip ? 'is-pop-a' : 'is-pop-b');
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_CHECKPOINT, (payload) => {
          if (!payload || !payload.isPlayer) return;
          accum = minUpdateDt;
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_POSITION, (payload) => {
          if (!payload) return;
          const pos = payload.position | 0;
          const tot = payload.totalRacers | 0;
          if (pos > 0 && pos !== cachedPos && posCurrentEl) {
            cachedPos = pos;
            posCurrentEl.textContent = String(pos);
          }
          if (tot > 0 && tot !== cachedTotalRacers && posTotalEl) {
            cachedTotalRacers = tot;
            posTotalEl.textContent = '/' + tot;
          }
        })
      );

      unsubs.push(
        bus.on(EVENTS.DRIFT_SCORE, (payload) => {
          if (!payload || activeRaceType !== 'drift') return;
          writeDriftValues(
            payload.totalScore,
            payload.comboPoints,
            payload.multiplier,
            payload.targetScore,
            Boolean(payload.active)
          );
        })
      );

      unsubs.push(
        bus.on(EVENTS.DRAG_SHIFT, (payload) => {
          if (!payload || !dragFeedbackEl) return;
          const desc = describeDragFeedback(payload.kind || 'shift', payload.rating || 'good');
          dragFeedbackEl.textContent = desc.label;
          dragFeedbackEl.classList.remove('is-good', 'is-warn', 'is-bad');
          if (desc.modClass) {
            dragFeedbackEl.classList.add(desc.modClass);
          }
          dragFeedbackEl.classList.add('is-visible');
          dragFeedbackTimer = 1.45;
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_FINISH, (payload) => {
          if (countdownEl) {
            countdownEl.classList.add('is-hidden');
            countdownHideTimer = 0;
          }
          showResultsModal(payload);
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_ABORT, () => {
          hideResultsModal();
          if (countdownEl) {
            countdownEl.classList.add('is-hidden');
            countdownHideTimer = 0;
          }
          syncRacePanelsVisibility();
        })
      );

      unsubs.push(
        bus.on(EVENTS.STATE_CHANGED, (payload) => {
          if (!payload || !payload.current) return;
          if (payload.current === GAME_STATES.FREE_ROAM) {
            hideResultsModal();
            updateBeaconPrompt(availableBeacon);
          } else {
            if (beaconCardEl) beaconCardEl.classList.add('is-hidden');
          }
          syncRacePanelsVisibility();
        })
      );
    }

    syncRacePanelsVisibility();
  }

  /**
   * Fixed-step update at <= 15 Hz for live race clock, position, lap/checkpoint, and Drag RPM bar.
   * Zero allocations when values do not change.
   * @param {number} dt - Fixed step duration in seconds.
   */
  function update(dt) {
    if (!ctx) return;

    if (countdownHideTimer > 0) {
      countdownHideTimer -= dt;
      if (countdownHideTimer <= 0) {
        countdownHideTimer = 0;
        if (countdownEl) countdownEl.classList.add('is-hidden');
      }
    }

    if (dragFeedbackTimer > 0) {
      dragFeedbackTimer -= dt;
      if (dragFeedbackTimer <= 0) {
        dragFeedbackTimer = 0;
        if (dragFeedbackEl) dragFeedbackEl.classList.remove('is-visible');
      }
    }

    accum += dt;
    if (accum < minUpdateDt) return;
    accum = 0;

    const currState =
      ctx.state && typeof ctx.state.getState === 'function'
        ? ctx.state.getState()
        : GAME_STATES.FREE_ROAM;
    if (currState !== GAME_STATES.RACE || resultsOpen) return;

    const rm = typeof ctx.getSystem === 'function' ? ctx.getSystem('raceManager') : null;
    const rState =
      rm && typeof rm.getActiveRaceState === 'function' ? rm.getActiveRaceState() : null;

    if (rState && rState.active) {
      if (rState.type && rState.type !== activeRaceType) {
        activeRaceType = rState.type;
        applyDisciplineClass(hudBarEl, activeRaceType);
        syncRacePanelsVisibility();
      }

      const pos = rState.position || 1;
      const totRacers = rState.totalRacers || 1;
      if (pos !== cachedPos && posCurrentEl) {
        cachedPos = pos;
        posCurrentEl.textContent = String(pos);
      }
      if (totRacers !== cachedTotalRacers && posTotalEl) {
        cachedTotalRacers = totRacers;
        posTotalEl.textContent = '/' + totRacers;
      }

      const lap = rState.lap || 1;
      const totalLaps = rState.totalLaps || 1;
      if ((lap !== cachedLap || totalLaps !== cachedTotalLaps) && progressMainEl) {
        cachedLap = lap;
        cachedTotalLaps = totalLaps;
        progressMainEl.textContent =
          totalLaps > 1 ? 'VUELTA ' + lap + '/' + totalLaps : 'SPRINT';
      }

      const cpIdx = rState.checkpointIndex | 0;
      const totalCps = rState.totalCheckpoints | 0;
      if ((cpIdx !== cachedCpIdx || totalCps !== cachedTotalCps) && progressSubEl) {
        cachedCpIdx = cpIdx;
        cachedTotalCps = totalCps;
        const shownCp = totalCps > 0 ? Math.min(cpIdx + 1, totalCps) : 0;
        progressSubEl.textContent = 'CP ' + shownCp + '/' + totalCps;
      }

      const tenths = Math.floor((rState.elapsedMs || 0) / 100);
      if (tenths !== cachedTenths && timerValueEl) {
        cachedTenths = tenths;
        timerValueEl.textContent = formatRaceTenths(tenths);
      }

      if (activeRaceType === 'drift') {
        writeDriftValues(
          rState.driftScore,
          rState.driftCombo,
          rState.driftMultiplier,
          rState.targetDriftScore,
          (rState.driftCombo || 0) > 0
        );
      }
    }

    // Drag precision RPM gauge & sweet-spot green zone
    if (activeRaceType === 'drag') {
      const carSys = typeof ctx.getSystem === 'function' ? ctx.getSystem('playerCar') : null;
      const carState =
        carSys && typeof carSys.getState === 'function' ? carSys.getState() : null;
      const cfg = ctx.config || CONFIG;
      const dragCfg = cfg.RACE.DRAG;

      const rpm = carState ? carState.rpm || 1000 : 1000;
      const maxRpm = Math.max(2000, (carState && carState.maxRpm) || 8000);
      const rawGear = carState && carState.gear !== undefined ? carState.gear : 1;
      const gearIdx = rawGear < 0 ? 0 : rawGear > 6 ? 7 : rawGear + 1;
      const overRev = Boolean(carState && carState.overRev);
      const phase = rState && rState.phase ? rState.phase : 'RUNNING';

      if (gearIdx !== cachedDragGearIdx && dragGearEl) {
        cachedDragGearIdx = gearIdx;
        dragGearEl.textContent = 'MARCHA ' + GEAR_LABELS[gearIdx];
      }

      const rpm50 = Math.round(rpm / 50) * 50;
      if (rpm50 !== cachedDragRpm50 && dragRpmEl) {
        cachedDragRpm50 = rpm50;
        dragRpmEl.textContent = rpm50 + ' RPM';
      }

      const fillStep = Math.round(clamp(rpm / maxRpm, 0, 1) * 200);
      if (fillStep !== cachedDragFillStep && dragFillEl) {
        cachedDragFillStep = fillStep;
        dragFillEl.style.transform = SCALE_X_TABLE[fillStep];
      }

      const sweetMode = phase === 'COUNTDOWN' ? 'LAUNCH' : 'SHIFT';
      if (
        (sweetMode !== cachedDragSweetMode || maxRpm !== cachedDragSweetMaxRpm) &&
        dragSweetEl
      ) {
        cachedDragSweetMode = sweetMode;
        cachedDragSweetMaxRpm = maxRpm;
        const minSweet =
          sweetMode === 'LAUNCH'
            ? dragCfg.LAUNCH_SWEET_MIN_RPM
            : dragCfg.SHIFT_PERFECT_MIN_RPM;
        const maxSweet =
          sweetMode === 'LAUNCH'
            ? dragCfg.LAUNCH_SWEET_MAX_RPM
            : dragCfg.SHIFT_PERFECT_MAX_RPM;
        const startPct = clamp((minSweet / maxRpm) * 100, 0, 100);
        const widthRatio = clamp((maxSweet - minSweet) / maxRpm, 0.02, 1);
        dragSweetEl.style.transform =
          'translateX(' + startPct.toFixed(2) + '%) scaleX(' + widthRatio.toFixed(4) + ')';
      }

      let cueState = 0;
      if (sweetMode === 'LAUNCH') {
        if (rpm > dragCfg.LAUNCH_SWEET_MAX_RPM) cueState = 2;
        else if (rpm >= dragCfg.LAUNCH_SWEET_MIN_RPM) cueState = 1;
      } else {
        if (overRev || (rawGear < 6 && rpm > dragCfg.SHIFT_PERFECT_MAX_RPM)) cueState = 2;
        else if (rawGear < 6 && rpm >= dragCfg.SHIFT_PERFECT_MIN_RPM) cueState = 1;
      }

      if (cueState !== cachedDragCueState && dragCueEl) {
        cachedDragCueState = cueState;
        if (cueState === 0) {
          dragCueEl.classList.remove('is-active', 'is-overrev');
        } else if (cueState === 1) {
          dragCueEl.textContent = sweetMode === 'LAUNCH' ? '¡ZONA ÓPTIMA!' : '¡CAMBIA!';
          dragCueEl.classList.remove('is-overrev');
          dragCueEl.classList.add('is-active');
        } else {
          dragCueEl.textContent = sweetMode === 'LAUNCH' ? '¡EXCESO RPM!' : '¡CORTE!';
          dragCueEl.classList.add('is-active', 'is-overrev');
        }
      }
    }
  }

  /**
   * Optional render hook (no-op).
   * @param {number} alpha - Interpolation factor in [0, 1).
   */
  function render(alpha) {
    void alpha;
  }

  /**
   * Returns true while the final race results / podium modal is open.
   * @returns {boolean}
   */
  function isResultsOpen() {
    return resultsOpen;
  }

  /**
   * Unsubscribes all listeners and cleans up #race-ui-root DOM.
   */
  function dispose() {
    for (let i = 0; i < unsubs.length; i++) {
      unsubs[i]();
    }
    unsubs.length = 0;

    if (beaconBtnEl) beaconBtnEl.removeEventListener('click', onBeaconCompeteClick);
    if (resultsRetryBtn) resultsRetryBtn.removeEventListener('click', onRetryClick);
    if (resultsContinueBtn) {
      resultsContinueBtn.removeEventListener('click', onContinueFreeRoamClick);
    }
    if (dragDownBtn) {
      dragDownBtn.removeEventListener('pointerdown', onDragShiftDownDown);
      dragDownBtn.removeEventListener('pointerup', onDragShiftDownRelease);
      dragDownBtn.removeEventListener('pointercancel', onDragShiftDownRelease);
      dragDownBtn.removeEventListener('pointerleave', onDragShiftDownRelease);
    }
    if (dragUpBtn) {
      dragUpBtn.removeEventListener('pointerdown', onDragShiftUpDown);
      dragUpBtn.removeEventListener('pointerup', onDragShiftUpRelease);
      dragUpBtn.removeEventListener('pointercancel', onDragShiftUpRelease);
      dragUpBtn.removeEventListener('pointerleave', onDragShiftUpRelease);
    }

    standingRows.length = 0;
    if (rootEl) {
      rootEl.textContent = '';
      rootEl = null;
    }

    beaconCardEl = null;
    countdownEl = null;
    hudBarEl = null;
    driftPanelEl = null;
    dragPanelEl = null;
    resultsBackdropEl = null;
    availableBeacon = null;
    resultsOpen = false;
    ctx = null;
  }

  return { init, update, render, dispose, isResultsOpen };
}
