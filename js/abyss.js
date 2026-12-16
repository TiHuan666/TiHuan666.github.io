(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./data.js'));
  } else {
    root.PaperWarAbyss = factory(root.PaperWarData);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DATA) {
  'use strict';

  const STORAGE_KEY = 'paperwar_abyss_v1';
  const DAY_MS = 24 * 60 * 60 * 1000;
  const ABYSS = (DATA && DATA.ABYSS) || {
    BOSS_HP: 400,
    ROUND_LIMIT: 25,
    SCORE_THRESHOLD: 1200,
    ROUND_BLOCK: 25,
    CHAOS_THRESHOLD: 6,
    LIMITED_COUNT: 3,
    TROPHY_STARS: { silver: 3, gold: 6, red: 9 },
    SCORE_STAGES: [
      { from: 1, to: 5, mult: 5 },
      { from: 6, to: 10, mult: 3 },
      { from: 11, to: 15, mult: 1.5 },
      { from: 16, to: 25, mult: 1 },
      { from: 26, to: null, mult: 0.75 }
    ]
  };
  const CHARACTER_IDS = ((DATA && DATA.CHARACTERS) || []).map(function (char) { return char.id; });

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function dateKeyOf(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function normalizeNow(now) {
    if (typeof now === 'number' && isFinite(now)) return now;
    if (now instanceof Date && !isNaN(now.getTime())) return now.getTime();
    return Date.now();
  }

  /** 当前期信息：按本地自然日每 24 小时更新（每日 00:00 切换）。 */
  function periodInfo(now) {
    const time = normalizeNow(now);
    const d = new Date(time);
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1, 0, 0, 0, 0);
    const key = dateKeyOf(d);
    const dayNumber = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
    return {
      key: key,
      index: dayNumber,
      label: key,
      startAt: start.getTime(),
      endAt: end.getTime(),
      remainingMs: Math.max(0, end.getTime() - time),
      limitedIds: getLimitedIds(key)
    };
  }

  function formatRemaining(ms) {
    const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return pad2(h) + ':' + pad2(m) + ':' + pad2(s);
  }

  function hashString(text) {
    let h = 2166136261;
    const str = String(text || '');
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 每期随机限定 3 名角色；以日期为种子，同一天所有设备结果一致。 */
  function getLimitedIds(periodKey) {
    const ids = CHARACTER_IDS.slice();
    const random = mulberry32(hashString('abyss-limited:' + String(periodKey || '')));
    for (let i = ids.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      const tmp = ids[i];
      ids[i] = ids[j];
      ids[j] = tmp;
    }
    return ids.slice(0, Math.min(ABYSS.LIMITED_COUNT, ids.length));
  }

  function getLimitedCharacters(periodKey) {
    return getLimitedIds(periodKey).map(function (id) {
      return DATA.getCharacter(id);
    }).filter(Boolean);
  }

  function getBoss() {
    return DATA && DATA.ABYSS_BOSS ? DATA.ABYSS_BOSS : null;
  }

  /** 单回合得分系数：1-5 回合 ×5；6-10 ×3；11-15 ×1.5；16-25 ×1；25 回合后 ×0.75。 */
  function stageMultiplier(round) {
    const stages = ABYSS.SCORE_STAGES || [];
    for (let i = 0; i < stages.length; i += 1) {
      const stage = stages[i];
      const from = stage.from || 1;
      const to = stage.to == null ? Infinity : stage.to;
      if (round >= from && round <= to) return stage.mult;
    }
    return 0.75;
  }

  function scoreForRound(round, damage) {
    const dmg = Math.max(0, Number(damage) || 0);
    return dmg * stageMultiplier(round);
  }

  /**
   * 本局总分：按回合累计“玩家对渊主造成的伤害”×阶段系数，求和后保留 1 位小数。
   * 回合数由战斗结算给定；没有回合数的伤害不计。
   */
  function computeScore(damageByRound, rounds) {
    const totalRounds = Math.max(0, Math.round(Number(rounds) || 0));
    let total = 0;
    const map = damageByRound || {};
    for (let round = 1; round <= totalRounds; round += 1) {
      total += scoreForRound(round, map[round] || 0);
    }
    return Math.round(total * 10) / 10;
  }

  /**
   * 绝境高分段计分压缩（仅最终得分；不改基础计分与普通深渊）：
   * 原始分 ≤1500 原样；1500~2000 部分按 midFactor 计入；超过 2000 部分按 highFactor 计入。
   */
  function compressHardScore(raw) {
    const value = Number(raw) || 0;
    const cfg = (DATA.ABYSS_HARD && DATA.ABYSS_HARD.SCORE_COMPRESSION) || { firstCap: 1500, midCap: 2000, midFactor: 0.5, highFactor: 0.8 };
    const first = cfg.firstCap != null ? cfg.firstCap : 1500;
    const mid = cfg.midCap != null ? cfg.midCap : 2000;
    const midFactor = cfg.midFactor != null ? cfg.midFactor : 0.5;
    const highFactor = cfg.highFactor != null ? cfg.highFactor : 0.8;
    let out;
    if (value <= first) out = value;
    else if (value <= mid) out = first + (value - first) * midFactor;
    else out = first + (mid - first) * midFactor + (value - mid) * highFactor;
    return Math.round(out * 10) / 10;
  }

  /** 绝境击败奖励：仅击败渊主（玩家获胜）时 +200；先压缩再加奖励。 */
  function hardDefeatBonus(defeated) {
    if (!defeated) return 0;
    const bonus = DATA.ABYSS_HARD && DATA.ABYSS_HARD.DEFEAT_BONUS;
    return Math.max(0, Number(bonus != null ? bonus : 200) || 0);
  }

  /** 绝境最终得分 = 基础计分（伤害×阶段系数）经高分段压缩，击败渊主再 +200。 */
  function computeHardScore(damageByRound, rounds, defeated) {
    const compressed = compressHardScore(computeScore(damageByRound, rounds));
    return Math.round((compressed + hardDefeatBonus(defeated)) * 10) / 10;
  }

  function scoreTable() {
    return (ABYSS.SCORE_STAGES || []).map(function (stage) {
      return {
        from: stage.from,
        to: stage.to,
        mult: stage.mult,
        label: stage.from + '–' + (stage.to == null ? '∞' : stage.to) + ' 回合',
        text: '×' + stage.mult
      };
    });
  }

  /** 三个星级条件；第三个条件的分数门槛可由配置调整。 */
  function starConditions(threshold, roundLimit) {
    const scoreNeed = threshold != null ? threshold : ABYSS.SCORE_THRESHOLD;
    const limit = roundLimit != null ? roundLimit : ABYSS.ROUND_LIMIT;
    return [
      { id: 'win', title: '击败渊主', desc: '成功击败当期渊主（渊主生命归零）' },
      { id: 'round', title: limit + ' 回合内完成', desc: '在 ' + limit + ' 回合内击败渊主' },
      { id: 'score', title: '达到 ' + scoreNeed + ' 分', desc: '本局总得分达到 ' + scoreNeed + ' 分' }
    ];
  }

  /**
   * 结算一次挑战：星星条件彼此独立——
   * 1) 击败渊主；2) 在 25 回合内完成挑战（需击败）；3) 达到 1200 分。
   * 未满足的条件不给星；得分条件不要求胜利（但满星自然要求胜利且在 25 回合内）。
   */
  function evaluateRun(run, options) {
    const source = run || {};
    const opts = options || {};
    const threshold = opts.threshold != null ? opts.threshold : ABYSS.SCORE_THRESHOLD;
    const roundLimit = opts.roundLimit != null ? opts.roundLimit : ABYSS.ROUND_LIMIT;
    const rounds = Math.max(0, Math.round(Number(source.rounds) || 0));
    const win = source.win != null ? !!source.win : source.winner === 'player';
    const score = source.score != null
      ? Math.round((Number(source.score) || 0) * 10) / 10
      : computeScore(source.damageByRound, rounds);
    const conditions = [
      { id: 'win', earned: win, text: starConditions(threshold, roundLimit)[0].desc },
      { id: 'round', earned: win && rounds > 0 && rounds <= roundLimit, text: '在 ' + roundLimit + ' 回合内完成挑战（本局 ' + rounds + ' 回合）' },
      { id: 'score', earned: score >= threshold, text: '达到 ' + threshold + ' 分（本局 ' + formatScore(score) + ' 分）' }
    ];
    const stars = conditions.reduce(function (sum, item) { return sum + (item.earned ? 1 : 0); }, 0);
    return {
      win: win,
      rounds: rounds,
      score: score,
      threshold: threshold,
      roundLimit: roundLimit,
      conditions: conditions,
      stars: stars
    };
  }

  function formatScore(score) {
    const value = Math.round((Number(score) || 0) * 10) / 10;
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  }

  function emptyRecord() {
    return { stars: 0, score: 0, rounds: 0, win: false, conditions: [], at: 0 };
  }

  function normalizeRecord(record) {
    const base = emptyRecord();
    const src = record && typeof record === 'object' ? record : {};
    const stars = Math.max(0, Math.min(3, Math.floor(Number(src.stars) || 0)));
    return {
      stars: stars,
      score: Math.max(0, Math.round((Number(src.score) || 0) * 10) / 10),
      rounds: Math.max(0, Math.floor(Number(src.rounds) || 0)),
      win: src.win === true,
      conditions: Array.isArray(src.conditions) ? src.conditions.map(function (c) {
        return { id: c && c.id, earned: !!(c && c.earned), text: c && c.text };
      }) : [],
      at: Number(src.at) || 0
    };
  }

  /** 保留“获得星星最多的一次成绩”；星数相同则保留分数更高（再同则回合更少）的一次。 */
  function isBetterRecord(candidate, current) {
    const a = normalizeRecord(candidate);
    const b = normalizeRecord(current);
    if (a.stars !== b.stars) return a.stars > b.stars;
    if (a.score !== b.score) return a.score > b.score;
    if (a.rounds !== b.rounds) return a.rounds < b.rounds;
    return false;
  }

  function recordFromEvaluation(evaluation, now) {
    return {
      stars: evaluation.stars,
      score: evaluation.score,
      rounds: evaluation.rounds,
      win: evaluation.win,
      conditions: evaluation.conditions.map(function (c) {
        return { id: c.id, earned: c.earned, text: c.text };
      }),
      at: normalizeNow(now)
    };
  }

  function trophiesForStars(totalStars) {
    const total = Math.max(0, Math.floor(Number(totalStars) || 0));
    return {
      red: total >= (ABYSS.TROPHY_STARS.red || 9) ? 1 : 0,
      gold: total >= (ABYSS.TROPHY_STARS.gold || 6) ? 1 : 0,
      silver: total >= (ABYSS.TROPHY_STARS.silver || 3) ? 1 : 0
    };
  }

  function trophyTotal(trophies) {
    return (trophies.red || 0) + (trophies.gold || 0) + (trophies.silver || 0);
  }

  function emptyTrophies() {
    return { red: 0, gold: 0, silver: 0 };
  }

  /** 绝境当期最高分（不分角色）：每期只保留 1 个最高分；不写星星/奖杯/最佳角色成绩。 */
  function emptyHard() {
    return { periodKey: null, bestScore: 0, bestAt: 0 };
  }

  function normalizeHard(hard) {
    const src = hard && typeof hard === 'object' ? hard : {};
    return {
      periodKey: typeof src.periodKey === 'string' && src.periodKey ? src.periodKey : null,
      bestScore: Math.max(0, Math.round((Number(src.bestScore) || 0) * 10) / 10),
      bestAt: Math.max(0, Number(src.bestAt) || 0)
    };
  }

  function createDefaultState() {
    return {
      version: 1,
      periodKey: null,
      stars: {},
      hard: emptyHard(),
      trophies: emptyTrophies(),
      history: [],
      updatedAt: 0
    };
  }

  function normalizeState(state) {
    const base = createDefaultState();
    const src = state && typeof state === 'object' ? state : {};
    const result = Object.assign(base, src);
    result.version = 1;
    result.periodKey = typeof src.periodKey === 'string' && src.periodKey ? src.periodKey : null;
    result.stars = {};
    if (src.stars && typeof src.stars === 'object') {
      Object.keys(src.stars).forEach(function (charId) {
        if (CHARACTER_IDS.indexOf(charId) === -1) return;
        result.stars[charId] = normalizeRecord(src.stars[charId]);
      });
    }
    result.hard = normalizeHard(src.hard);
    const trophies = src.trophies && typeof src.trophies === 'object' ? src.trophies : {};
    result.trophies = {
      red: Math.max(0, Math.floor(Number(trophies.red) || 0)),
      gold: Math.max(0, Math.floor(Number(trophies.gold) || 0)),
      silver: Math.max(0, Math.floor(Number(trophies.silver) || 0))
    };
    result.history = Array.isArray(src.history) ? src.history.slice(-30).map(function (item) {
      return {
        periodKey: item && item.periodKey ? String(item.periodKey) : '',
        stars: Math.max(0, Math.floor(Number(item && item.stars) || 0)),
        red: Math.max(0, Math.floor(Number(item && item.red) || 0)),
        gold: Math.max(0, Math.floor(Number(item && item.gold) || 0)),
        silver: Math.max(0, Math.floor(Number(item && item.silver) || 0)),
        at: Number(item && item.at) || 0
      };
    }) : [];
    result.updatedAt = Number(result.updatedAt) || 0;
    return result;
  }

  function getStarsTotal(state) {
    const data = normalizeState(state);
    let total = 0;
    Object.keys(data.stars).forEach(function (charId) {
      total += data.stars[charId].stars || 0;
    });
    return Math.max(0, Math.min(9, total));
  }

  function getTrophies(state) {
    return normalizeState(state).trophies;
  }

  function getRecord(state, charId) {
    const data = normalizeState(state);
    return data.stars[charId] ? normalizeRecord(data.stars[charId]) : emptyRecord();
  }

  /**
   * 结算上一期并发奖杯；每期只在切换时结算一次。
   * - 3 星 → 银杯；6 星 → 金杯 + 银杯；9 星 → 红杯 + 金杯 + 银杯（可同时获得）。
   * - 若一次跨过多期，只结算存储的那一期，不补发空白期。
   * - 时钟回拨（当前日期早于存储期）不结算、不重置。
   */
  function settleIfNeeded(state, now) {
    const current = periodInfo(now);
    const data = normalizeState(state);
    if (!data.periodKey) {
      data.periodKey = current.key;
      data.updatedAt = normalizeNow(now);
      return { state: data, period: current, settlement: null, changed: true };
    }
    if (data.periodKey === current.key) {
      return { state: data, period: current, settlement: null, changed: false };
    }
    if (data.periodKey > current.key) {
      // 时钟回拨：保留原期数据，不结算。
      return { state: data, period: current, settlement: null, changed: false, clockRollback: true };
    }
    const oldKey = data.periodKey;
    const oldStars = getStarsTotal(data);
    const award = trophiesForStars(oldStars);
    data.trophies = {
      red: (data.trophies.red || 0) + award.red,
      gold: (data.trophies.gold || 0) + award.gold,
      silver: (data.trophies.silver || 0) + award.silver
    };
    if (trophyTotal(award) > 0 || oldStars > 0) {
      data.history.push({
        periodKey: oldKey,
        stars: oldStars,
        red: award.red,
        gold: award.gold,
        silver: award.silver,
        at: normalizeNow(now)
      });
      data.history = data.history.slice(-30);
    }
    data.periodKey = current.key;
    data.stars = {};
    data.hard = emptyHard();
    data.hard.periodKey = current.key;
    data.updatedAt = normalizeNow(now);
    return {
      state: data,
      period: current,
      changed: true,
      settlement: {
        settled: true,
        periodKey: oldKey,
        stars: oldStars,
        trophies: award,
        trophyTotal: trophyTotal(award),
        newPeriodKey: current.key
      }
    };
  }

  function settlementText(settlement) {
    if (!settlement) return '';
    const award = settlement.trophies || emptyTrophies();
    const parts = [];
    if (award.red) parts.push('红奖杯×' + award.red);
    if (award.gold) parts.push('金奖杯×' + award.gold);
    if (award.silver) parts.push('银奖杯×' + award.silver);
    return '上期深渊结算：累计 ' + settlement.stars + ' 星' +
      (parts.length ? '，获得 ' + parts.join('、') : '，未获得奖杯');
  }

  function storageAvailable() {
    try {
      return typeof localStorage !== 'undefined' && localStorage !== null;
    } catch (e) {
      return false;
    }
  }

  function loadState() {
    if (!storageAvailable()) return createDefaultState();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      return normalizeState(JSON.parse(raw));
    } catch (e) {
      return createDefaultState();
    }
  }

  function saveState(state) {
    const data = normalizeState(state);
    data.updatedAt = Date.now();
    if (storageAvailable()) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch (e) { /* 忽略存储异常 */ }
    }
    return data;
  }

  /** 进入深渊/启动时调用：自动结算上一期并保存。 */
  function ensureCurrent(now) {
    const loaded = loadState();
    const synced = settleIfNeeded(loaded, now);
    let saved = synced.state;
    if (synced.changed) saved = saveState(synced.state);
    return {
      state: synced.state,
      period: synced.period,
      settlement: synced.settlement,
      changed: synced.changed,
      clockRollback: !!synced.clockRollback
    };
  }

  /** 读取当期绝境最高分（不分角色）；跨期/无记录返回 recorded:false。 */
  function getHardBest(state, now) {
    const data = normalizeState(state);
    const current = periodInfo(now || Date.now());
    const hard = data.hard || emptyHard();
    if (!hard.bestAt || hard.periodKey !== current.key) {
      return { recorded: false, score: 0, at: 0, periodKey: current.key };
    }
    return { recorded: true, score: hard.bestScore, at: hard.bestAt, periodKey: current.key };
  }

  /**
   * 记录一次绝境得分：只保留当期所有角色中最高的 1 个分数，不分角色；不产生星星/奖杯/角色最佳。
   * 返回 { state, period, improved, best, settlement }。
   */
  function recordHardScore(score, now) {
    const when = now || Date.now();
    const sync = ensureCurrent(when);
    const data = sync.state;
    const current = sync.period;
    const value = Math.max(0, Math.round((Number(score) || 0) * 10) / 10);
    const prev = data.hard && data.hard.periodKey === current.key
      ? normalizeHard(data.hard)
      : { periodKey: current.key, bestScore: 0, bestAt: 0 };
    const hasPrev = !!prev.bestAt;
    const improved = !hasPrev || value > prev.bestScore;
    if (improved) {
      data.hard = { periodKey: current.key, bestScore: value, bestAt: normalizeNow(when) };
    } else {
      data.hard = prev;
    }
    const saved = saveState(data);
    return {
      state: saved,
      period: current,
      improved: improved,
      best: getHardBest(saved, when),
      settlement: sync.settlement
    };
  }

  /**
   * 记录一次挑战：只保留星数最多的一次成绩；返回是否刷新最佳。
   */
  function recordRun(charId, run, now, options) {
    const current = periodInfo(now);
    const synced = ensureCurrent(now);
    const data = synced.state;
    const evaluation = run && run.stars != null && run.conditions && run.score != null
      ? run
      : evaluateRun(run, options);
    const candidate = recordFromEvaluation(evaluation, now);
    const previous = data.stars[charId] ? normalizeRecord(data.stars[charId]) : emptyRecord();
    const improved = isBetterRecord(candidate, previous);
    if (improved) data.stars[charId] = candidate;
    const saved = saveState(data);
    return {
      state: saved,
      period: current,
      evaluation: evaluation,
      record: normalizedRecordOrEmpty(saved.stars[charId]),
      previous: previous,
      improved: improved,
      settlement: synced.settlement
    };
  }

  function normalizedRecordOrEmpty(record) {
    return record ? normalizeRecord(record) : emptyRecord();
  }

  function resetState() {
    const fresh = createDefaultState();
    return saveState(fresh);
  }

  /** 绝境分数档位：<1200 灰；1200-1500 银；>1500-1800 金；>1800-2000 红；>2000 彩。 */
  function hardScoreTier(score) {
    const value = Number(score) || 0;
    const tiers = (DATA.ABYSS_HARD && DATA.ABYSS_HARD.SCORE_TIERS) || [
      { key: 'gray', label: '未达标', min: -Infinity, max: 1199.999 },
      { key: 'silver', label: '银色', min: 1200, max: 1500 },
      { key: 'gold', label: '金色', min: 1500.001, max: 1800 },
      { key: 'red', label: '红色', min: 1800.001, max: 2000 },
      { key: 'rainbow', label: '彩色', min: 2000.001, max: Infinity }
    ];
    for (let i = 0; i < tiers.length; i += 1) {
      if (value >= tiers[i].min && value <= tiers[i].max) return tiers[i];
    }
    return tiers[0];
  }

  /** 绝境解锁条件：本期累计 9 星（打满 9 颗星）。 */
  function canEnterHard(state) {
    return getStarsTotal(state || loadState()) >= ((DATA.ABYSS && DATA.ABYSS.TROPHY_STARS && DATA.ABYSS.TROPHY_STARS.red) || 9);
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    ABYSS: ABYSS,
    periodInfo: periodInfo,
    formatRemaining: formatRemaining,
    getLimitedIds: getLimitedIds,
    getLimitedCharacters: getLimitedCharacters,
    getBoss: getBoss,
    stageMultiplier: stageMultiplier,
    scoreForRound: scoreForRound,
    computeScore: computeScore,
    compressHardScore: compressHardScore,
    computeHardScore: computeHardScore,
    hardDefeatBonus: hardDefeatBonus,
    scoreTable: scoreTable,
    starConditions: starConditions,
    evaluateRun: evaluateRun,
    formatScore: formatScore,
    emptyRecord: emptyRecord,
    normalizeRecord: normalizeRecord,
    isBetterRecord: isBetterRecord,
    trophiesForStars: trophiesForStars,
    trophyTotal: trophyTotal,
    emptyTrophies: emptyTrophies,
    createDefaultState: createDefaultState,
    normalizeState: normalizeState,
    getStarsTotal: getStarsTotal,
    getTrophies: getTrophies,
    getRecord: getRecord,
    settleIfNeeded: settleIfNeeded,
    settlementText: settlementText,
    loadState: loadState,
    saveState: saveState,
    ensureCurrent: ensureCurrent,
    recordRun: recordRun,
    resetState: resetState,
    hardScoreTier: hardScoreTier,
    canEnterHard: canEnterHard,
    getHardBest: getHardBest,
    recordHardScore: recordHardScore
  };
});
