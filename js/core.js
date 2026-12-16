(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./data.js'));
  } else {
    root.PaperWarCore = factory(root.PaperWarData);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DATA) {
  'use strict';

  const ROUTE_LENGTH = DATA.ROUTE_LENGTH;
  const DEFAULT_MAX_ROUNDS = ROUTE_LENGTH;
  const MIN_ACTION_COST = 1;
  const CHAOS_THRESHOLD = DATA.CHAOS_THRESHOLD || 12;
  const ABYSS = DATA.ABYSS || { BOSS_HP: 400, ROUND_LIMIT: 25, SCORE_THRESHOLD: 1200, ROUND_BLOCK: 25, CHAOS_THRESHOLD: 6 };
  const ABYSS_HARD = DATA.ABYSS_HARD || { BOSS_HP: 500, MAX_ROUNDS: 50, ROUND_BLOCK: 25, ROUND_LIMIT: 50, SCORE_THRESHOLD: 1200, CHAOS_THRESHOLD: 6, ROUTE_LATE_BIAS: 1, EXPOSE_ROUNDS: 10, CORE_VULNERABILITY: 1.2, ENRAGE_DAMAGE_BONUS: 0.5, ROUND_DAMAGE_CAP: 62, ACTION_DAMAGE_CAP: 24, ZERO_COST_DAMAGE_REDUCTION: 0.55 };
  const UNLIMITED_MARK_MAX = 999;

  /** 当前深渊对局使用的规则集（普通深渊 / 绝境），默认普通深渊。 */
  function getAbyssRules(state) {
    return state && state.abyss && state.abyss.hard ? ABYSS_HARD : ABYSS;
  }

  const hasMathRandom = typeof Math !== 'undefined' && typeof Math.random === 'function';
  const defaultRng = hasMathRandom ? function () { return Math.random(); } : createRng(Date.now());

  function createRng(seed) {
    let a = (Number(seed) || 1) >>> 0;
    return function () {
      a += 0x6D2B79F5;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randomInt(rng, min, max) {
    return min + Math.floor(rng() * (max - min + 1));
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  /** 所有带小数的数值一律向个位进一（向上取整），不再四舍五入。 */
  function ceilInt(value) {
    if (!isFinite(value)) return 0;
    return Math.max(0, Math.ceil(value - 1e-9));
  }

  function shuffle(list, rng) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const temp = out[i];
      out[i] = out[j];
      out[j] = temp;
    }
    return out;
  }

  function drawTag(rng) {
    const total = DATA.TAGS.reduce(function (sum, tag) { return sum + (tag.weight || 1); }, 0);
    let roll = rng() * total;
    for (let i = 0; i < DATA.TAGS.length; i += 1) {
      roll -= DATA.TAGS[i].weight || 1;
      if (roll < 0) return DATA.TAGS[i];
    }
    return DATA.TAGS[DATA.TAGS.length - 1];
  }

  /** 六条路线共用同一组 25 个点数，分别洗牌。 */
  function generateRoutes(rng) {
    const random = rng || defaultRng;
    const pool = [];
    for (let i = 0; i < ROUTE_LENGTH; i += 1) {
      pool.push(randomInt(random, 1, 12));
    }
    const routes = [];
    for (let r = 0; r < DATA.ROUTE_COUNT; r += 1) {
      routes.push(shuffle(pool, random));
    }
    return routes;
  }

  /** 深渊：单格点数。同一组内越靠后，大点数权重越高（1-12 线性加权；越早越接近均匀）。 */
  function abyssCellPoint(random, progress, lateBias) {
    const bias = lateBias != null ? lateBias : (ABYSS.ROUTE_LATE_BIAS != null ? ABYSS.ROUTE_LATE_BIAS : 1);
    const weights = [];
    let total = 0;
    for (let value = 1; value <= 12; value += 1) {
      // progress=0 时全部权重 1（均匀 1-12）；progress=1 时权重为 1,2,...,12。
      const weight = 1 + Math.max(0, Math.min(1, progress)) * bias * (value - 1);
      weights.push(weight);
      total += weight;
    }
    let roll = random() * total;
    for (let value = 1; value <= 12; value += 1) {
      roll -= weights[value - 1];
      if (roll < 0) return value;
    }
    return 12;
  }

  /** 深渊：一组 25 格路线（每格 1-12 点）；整组在进入战斗/新一组开始时一次性随机出来。 */
  function generateAbyssRoute(rng, length, lateBias) {
    const random = rng || defaultRng;
    const len = Math.max(1, Math.round(length || ABYSS.ROUND_BLOCK || 25));
    const route = [];
    for (let i = 0; i < len; i += 1) {
      const progress = len > 1 ? i / (len - 1) : 0;
      route.push(abyssCellPoint(random, progress, lateBias));
    }
    return route;
  }

  function rollDice(rng) {
    return randomInt(rng || defaultRng, 1, DATA.ROUTE_COUNT);
  }

  function effectiveCellPoints(initial, tag) {
    const mod = tag && typeof tag.cellMod === 'number' ? tag.cellMod : 0;
    return Math.max(0, initial + mod);
  }

  function stripHtml(html) {
    return String(html || '').replace(/<[^>]*>/g, '');
  }

  function sideLabel(side) {
    return side === 'player' ? '你' : '对手';
  }

  /* ------------------------------------------------------------------ */
  /* 印记                                                                */
  /* ------------------------------------------------------------------ */

  function makeMarks(character) {
    const marks = {};
    (character.marks || []).forEach(function (mark) {
      marks[mark.id] = mark.startingValue || 0;
    });
    return marks;
  }

  function getMarkDef(character, markId) {
    return (character.marks || []).find(function (mark) { return mark.id === markId; }) || null;
  }

  function findMarkDef(markId) {
    for (let i = 0; i < DATA.CHARACTERS.length; i += 1) {
      const def = getMarkDef(DATA.CHARACTERS[i], markId);
      if (def) return def;
    }
    if (DATA.ABYSS_BOSS) return getMarkDef(DATA.ABYSS_BOSS, markId);
    return null;
  }

  function getMark(fighter, markId) {
    if (!fighter || !fighter.marks) return 0;
    return fighter.marks[markId] || 0;
  }

  function maxOfMark(def) {
    if (!def) return UNLIMITED_MARK_MAX;
    if (def.unlimited) return UNLIMITED_MARK_MAX;
    return typeof def.max === 'number' ? def.max : 3;
  }

  function setMark(fighter, markId, value, markDef) {
    if (!fighter || !fighter.marks) return 0;
    const def = markDef || findMarkDef(markId);
    const max = maxOfMark(def);
    fighter.marks[markId] = clamp(Math.round(value), 0, max);
    return fighter.marks[markId];
  }

  function addMark(fighter, markId, count, markDef) {
    const def = markDef || findMarkDef(markId);
    if (!def) return 0;
    const before = getMark(fighter, markId);
    const after = setMark(fighter, markId, before + count, def);
    return after - before;
  }

  function markHolder(actor, target, markDef) {
    return markDef && markDef.target === 'self' ? actor : target;
  }

  /* ------------------------------------------------------------------ */
  /* 战斗状态                                                            */
  /* ------------------------------------------------------------------ */

  function makeFighter(side, character, route) {
    return {
      side: side,
      id: character.id,
      char: character,
      name: character.name,
      glyph: character.glyph,
      color: character.color,
      maxHp: character.stats.hp,
      hp: character.stats.hp,
      route: route.slice(),
      marks: makeMarks(character),
      flags: {
        substitutionUsed: false,
        timeBulletUsed: false,
        lockTriggeredRound: null,
        altUlt: false,
        mindActive: false,
        mindFromUlt: false,
        mindAltUsed: false,
        mindRoundsLeft: 0,
        normalProgress: 0
      },
      immuneRound: null
    };
  }

  function createBattle(config) {
    const options = config || {};
    const rng = options.rng || defaultRng;
    const isAbyss = options.mode === 'abyss';
    const isHard = isAbyss && options.hard === true;
    const rules = isHard ? ABYSS_HARD : ABYSS;
    const abyssBlock = rules.ROUND_BLOCK || 25;
    // 普通深渊没有回合上限（每 25 回合双方存活则重随机 25 格）；绝境上限 50 回合；普通/天梯仍为 25 回合。
    const maxRounds = isHard ? (ABYSS_HARD.MAX_ROUNDS || 50) : (isAbyss ? Infinity : (options.maxRounds || DEFAULT_MAX_ROUNDS));
    let playerRoute = options.playerRoute;
    let enemyRoute = options.enemyRoute;
    if (isAbyss) {
      // 深渊：没有选路线；进入战斗时自动随机生成第一组 25 格路线。
      const routeBias = rules.ROUTE_LATE_BIAS != null ? rules.ROUTE_LATE_BIAS : 1;
      if (!Array.isArray(playerRoute) || playerRoute.length < abyssBlock) playerRoute = generateAbyssRoute(rng, abyssBlock, routeBias);
      else playerRoute = playerRoute.slice(0, abyssBlock);
      if (!Array.isArray(enemyRoute) || enemyRoute.length < abyssBlock) enemyRoute = generateAbyssRoute(rng, abyssBlock, routeBias);
      else enemyRoute = enemyRoute.slice(0, abyssBlock);
    } else {
      playerRoute = playerRoute || generateRoutes(rng)[0];
      enemyRoute = enemyRoute || generateRoutes(rng)[0];
      if (!Array.isArray(playerRoute) || playerRoute.length < ROUTE_LENGTH) {
        throw new Error('玩家路线数据不完整');
      }
      if (!Array.isArray(enemyRoute) || enemyRoute.length < ROUTE_LENGTH) {
        throw new Error('对手路线数据不完整');
      }
    }
    const playerChar = options.playerChar ||
      DATA.getCharacter(options.playerCharId) ||
      DATA.CHARACTERS[0];
    const enemyChar = isHard
      ? (DATA.getAbyssHardBoss ? DATA.getAbyssHardBoss() : (options.enemyChar || DATA.ABYSS_BOSS))
      : (options.enemyChar ||
        DATA.getCharacter(options.enemyCharId) ||
        DATA.CHARACTERS[1]);
    let tag;
    if (isAbyss) {
      // 深渊没有抽签：使用中性签运，不产生任何签运加成。
      tag = neutralTag();
    } else {
      tag = options.tag || DATA.getTag(options.tagId);
      if (!tag) tag = drawTag(rng);
    }

    const state = {
      rng: rng,
      tag: tag,
      mode: isAbyss ? 'abyss' : 'normal',
      chaosThreshold: isAbyss ? (rules.CHAOS_THRESHOLD || 6) : CHAOS_THRESHOLD,
      chaosHarmThreshold: isHard ? (rules.HARM_CHAOS_THRESHOLD || 6) : 0,
      chaosOnlyBuff: isAbyss && !isHard,
      damageByRound: isAbyss ? {} : null,
      abyss: isAbyss ? {
        bossId: enemyChar.id,
        playerId: playerChar.id,
        hard: isHard,
        scoreThreshold: rules.SCORE_THRESHOLD || 1200,
        roundLimit: rules.ROUND_LIMIT || 25,
        maxRounds: maxRounds,
        roundBlock: abyssBlock,
        blocks: 1,
        exposeRounds: rules.EXPOSE_ROUNDS != null ? rules.EXPOSE_ROUNDS : 10,
        periodKey: options.periodKey || null,
        enraged: false
      } : null,
      unlimitedRounds: isAbyss && !isHard,
      maxRounds: maxRounds,
      player: makeFighter('player', playerChar, playerRoute),
      enemy: makeFighter('enemy', enemyChar, enemyRoute),
      roundIndex: -1,
      round: null,
      phase: 'ready',
      turn: null,
      acted: { player: false, enemy: false },
      uses: { player: {}, enemy: {} },
      basePools: { player: 0, enemy: 0 },
      inheritPools: { player: 0, enemy: 0 },
      pools: { player: 0, enemy: 0 },
      carry: { player: 0, enemy: 0 },
      cooldowns: { player: {}, enemy: {} },
      skipTurns: { player: 0, enemy: 0 },
      permSkillDmg: { player: 0, enemy: 0 },
      bulletGainMult: { player: 1, enemy: 1 },
      nextRoundMods: {
        firstSide: null,
        pointsSet: { player: null, enemy: null },
        pointsMult: { player: 1, enemy: 1 }
      },
      chaos: { player: 0, enemy: 0 },
      chaosHarm: { player: 0, enemy: 0 },
      effects: { player: [], enemy: [] },
      shields: { player: 0, enemy: 0 },
      pendingForcedEnd: false,
      blockDecision: null,
      altUltPending: { player: false, enemy: false },
      winner: null,
      result: null,
      logs: [],
      stats: {
        playerDamage: 0,
        enemyDamage: 0,
        playerHealing: 0,
        enemyHealing: 0,
        crits: 0,
        actions: 0,
        chaosEffects: 0
      }
    };

    if (isAbyss) {
      const exposeRounds = rules.EXPOSE_ROUNDS != null ? rules.EXPOSE_ROUNDS : 10;
      const coreVuln = rules.CORE_VULNERABILITY != null ? rules.CORE_VULNERABILITY : 1.2;
      // 渊核裸露：前 N 回合受到的技能伤害提高（通过 dmgTaken 效果实现）。
      addEffect(state, 'enemy', {
        id: 'abyss_core',
        kind: 'debuff',
        name: '渊核裸露',
        glyph: '核',
        descHtml: '前 <span class="num">' + exposeRounds + '</span> 回合核心裸露：受到的技能伤害提高 <span class="num">' + Math.round(coreVuln * 100) + '%</span>；第 ' + (exposeRounds + 1) + ' 回合起核心闭合并暴走。',
        effect: { type: 'stat', stat: 'dmgTaken', value: coreVuln, duration: exposeRounds }
      });
      pushLog(state, (isHard ? '绝境挑战开始：' : '深渊挑战开始：') + playerChar.name + ' 对阵 ' + enemyChar.name + '。', 'system');
      pushLog(state, '渊主生命 ' + enemyChar.stats.hp + '；前 ' + exposeRounds + ' 回合【渊核裸露】（技能伤害 +' + Math.round(coreVuln * 100) + '%），第 ' + (exposeRounds + 1) + ' 回合起核心闭合并【暴走】。', 'abyss');
      if (isHard) {
        pushLog(state, '绝境没有签运；玩家拥有两种混沌：有益混沌（每消耗 1 点行动点 +1，达到 ' + (rules.CHAOS_THRESHOLD || 6) + ' 获得一个有益效果）与有害混沌（每次被渊主攻击 +1，达到 ' + (rules.HARM_CHAOS_THRESHOLD || 6) + ' 获得一个有害效果）；两者分开计算，渊主不受混沌影响。', 'abyss');
      } else {
        pushLog(state, '深渊没有签运；玩家只能获得有益混沌（每消耗 1 点 +1，达到 ' + (rules.CHAOS_THRESHOLD || 6) + ' 触发），渊主不受混沌影响。', 'abyss');
      }
      if (isHard) pushLog(state, '绝境试炼：50 回合上限；没有星星与奖杯，只按本局得分结算。', 'abyss');
    } else {
      pushLog(state, '签运已落定：' + tag.name + ' · ' + stripHtml(tag.effectHtml), 'tag');
      pushLog(state, playerChar.name + ' 对阵 ' + enemyChar.name + '，二十五格签途开始。', 'system');
    }
    return state;
  }

  function fighterName(state, side) {
    return side === 'player' ? state.player.name : state.enemy.name;
  }

  function roundNumber(state) {
    return Math.max(0, state.roundIndex + 1);
  }

  function pushLog(state, text, tone) {
    state.logs.push({
      round: roundNumber(state),
      text: text,
      tone: tone || 'system'
    });
    if (state.logs.length > 2000) state.logs.shift();
  }

  /* ------------------------------------------------------------------ */
  /* 混沌效果                                                            */
  /* ------------------------------------------------------------------ */

  /** 持续型效果：startRound 为生效起点，duration 个回合内有效。 */
  function addEffect(state, side, def) {
    const eff = def.effect || {};
    const roundNo = state.round ? state.round.number : 1;
    const timing = eff.timing === 'next' ? 1 : 0;
    const effect = {
      defId: def.id,
      kind: def.kind,
      name: def.name,
      glyph: def.glyph,
      descHtml: def.descHtml,
      effect: Object.assign({}, eff),
      startRound: roundNo + timing,
      duration: typeof eff.duration === 'number' ? eff.duration : null,
      uses: (eff.type === 'nextDamage' || eff.type === 'nextTypeDamage') ? 1 : null
    };
    state.effects[side].push(effect);
    return effect;
  }

  function isEffectActive(state, effect) {
    if (!effect) return false;
    const roundNo = state.round ? state.round.number : 1;
    if (effect.duration != null) {
      return roundNo >= effect.startRound && roundNo < effect.startRound + effect.duration;
    }
    if (effect.uses != null) return effect.uses > 0;
    return true;
  }

  function getActiveEffects(state, side) {
    if (!state || !state.effects) return [];
    return state.effects[side].filter(function (effect) {
      return isEffectActive(state, effect);
    });
  }

  function cleanupEffects(state) {
    if (!state || !state.effects) return;
    ['player', 'enemy'].forEach(function (side) {
      state.effects[side] = state.effects[side].filter(function (effect) {
        return isEffectActive(state, effect);
      });
    });
  }

  function getEffectStat(state, side, stat) {
    let total = 0;
    getActiveEffects(state, side).forEach(function (effect) {
      if (!effect.effect || effect.effect.type !== 'stat') return;
      if (effect.effect.stat === stat) total += effect.effect.value || 0;
    });
    return total;
  }

  function getNextEffectValue(state, side, type) {
    let total = 0;
    getActiveEffects(state, side).forEach(function (effect) {
      if (effect.effect && effect.effect.type === type) total += effect.effect.value || 0;
    });
    return total;
  }

  function getNextTypeBonus(state, side, skillType) {
    let total = 0;
    getActiveEffects(state, side).forEach(function (effect) {
      if (!effect.effect || effect.effect.type !== 'nextTypeDamage') return;
      total += effect.effect[skillType] || 0;
    });
    return total;
  }

  function consumeEffectsOfType(state, side, type) {
    if (!state || !state.effects) return 0;
    const before = state.effects[side].length;
    state.effects[side] = state.effects[side].filter(function (effect) {
      return !(effect.effect && effect.effect.type === type);
    });
    return before - state.effects[side].length;
  }

  function effectRemainingText(state, effect) {
    const roundNo = state.round ? state.round.number : 1;
    if (effect.duration != null) {
      return '剩 ' + Math.max(1, effect.startRound + effect.duration - roundNo) + ' 回合';
    }
    if (effect.uses != null) return '下一次技能';
    return '';
  }

  function getHealingMultiplier(state, side) {
    let mult = Math.max(0, 1 + getEffectStat(state, side, 'healing'));
    // 绝境专属：渊主压制治疗（仅玩家、仅深渊；不检查角色）。
    if (state && state.mode === 'abyss' && state.abyss && state.abyss.hard && side === 'player') {
      const healReduction = ABYSS_HARD.HEALING_REDUCTION != null ? ABYSS_HARD.HEALING_REDUCTION : 0;
      if (healReduction > 0) mult *= Math.max(0, 1 - healReduction);
    }
    return mult;
  }

  function applyHealing(state, actor, rawAmount, source) {
    if (!actor || rawAmount <= 0 || actor.hp <= 0) return 0;
    const amount = ceilInt(rawAmount * getHealingMultiplier(state, actor.side));
    if (amount <= 0) return 0;
    const before = actor.hp;
    actor.hp = Math.min(actor.maxHp, actor.hp + amount);
    const healed = actor.hp - before;
    if (healed > 0) {
      if (actor.side === 'player') state.stats.playerHealing += healed;
      else state.stats.enemyHealing += healed;
      if (source) {
        pushLog(state, sideLabel(actor.side) + '因「' + source + '」回复 ' + healed + ' 点生命。', 'heal');
      }
    }
    return healed;
  }

  function removePoints(state, side, amount) {
    const have = state.pools[side] || 0;
    const lost = Math.min(have, Math.max(0, amount));
    state.pools[side] = have - lost;
    state.basePools[side] = state.pools[side];
    return lost;
  }

  function getChaosThreshold(state) {
    return (state && typeof state.chaosThreshold === 'number') ? state.chaosThreshold : CHAOS_THRESHOLD;
  }

  /** 绝境有害混沌阈值（被攻击 +1）；非绝境返回 0（无有害混沌）。 */
  function getChaosHarmThreshold(state) {
    return (state && state.mode === 'abyss' && state.abyss && state.abyss.hard)
      ? (typeof state.chaosHarmThreshold === 'number' ? state.chaosHarmThreshold : ((ABYSS_HARD.HARM_CHAOS_THRESHOLD != null) ? ABYSS_HARD.HARM_CHAOS_THRESHOLD : 6))
      : 0;
  }

  function getChaosBuffChance(state, side) {
    if (state && state.mode === 'abyss') return 1;
    if (side !== 'player' || !state.tag) return 0.5;
    const buff = state.tag.chaosBuffBonus || 0;
    const debuff = state.tag.chaosDebuffBonus || 0;
    // 以基础 50% 为基数做相对提升：
    // 大吉 +30% -> 65%；吉 +10% -> 55%；
    // 凶 debuff +5% -> buff 47.5%；大凶 debuff +10% -> buff 45%。
    let chance = 0.5;
    if (buff > 0) chance = 0.5 * (1 + buff);
    else if (debuff > 0) chance = 1 - 0.5 * (1 + debuff);
    return clamp(chance, 0.05, 0.95);
  }

  function resetUltimateCooldowns(state, side) {
    const actor = side === 'player' ? state.player : state.enemy;
    (actor.char.skills || []).forEach(function (skill) {
      if (skill.type === 'ultimate') state.cooldowns[side][skill.id] = 0;
    });
  }

  function cleanseDebuffs(state, side) {
    const active = getActiveEffects(state, side);
    const debuffs = active.filter(function (effect) { return effect.kind === 'debuff'; });
    if (!debuffs.length) return 0;
    state.effects[side] = state.effects[side].filter(function (effect) {
      return debuffs.indexOf(effect) === -1;
    });
    return debuffs.length;
  }

  function applyChaosEffect(state, side, def) {
    const actor = side === 'player' ? state.player : state.enemy;
    const effect = def.effect;
    let detail = '';
    let persistent = false;

    if (effect.type === 'heal') {
      const healed = applyHealing(state, actor, ceilInt(actor.maxHp * effect.value), null);
      detail = '回复 ' + healed + ' 点生命';
    } else if (effect.type === 'points') {
      state.pools[side] = (state.pools[side] || 0) + effect.value;
      state.basePools[side] = state.pools[side];
      detail = '获得 ' + effect.value + ' 点行动点';
    } else if (effect.type === 'shield') {
      const shield = ceilInt(actor.maxHp * effect.value);
      state.shields[side] += shield;
      detail = '获得 ' + shield + ' 点护盾';
    } else if (effect.type === 'drainPoints') {
      const lost = removePoints(state, side, effect.value);
      detail = '失去 ' + lost + ' 点行动点';
    } else if (effect.type === 'cleanse') {
      const removed = cleanseDebuffs(state, side);
      if (removed > 0) {
        detail = '清除了 ' + removed + ' 个负面效果';
      } else {
        const healed = applyHealing(state, actor, ceilInt(actor.maxHp * 0.10), null);
        detail = '没有负面效果，改为回复 ' + healed + ' 点生命';
      }
    } else if (effect.type === 'breakShield') {
      if (state.shields[side] > 0) {
        const broken = state.shields[side];
        state.shields[side] = 0;
        detail = '护盾被击碎（' + broken + ' 点）';
      } else {
        const fallback = {
          id: 'd_break_fallback',
          kind: 'debuff',
          name: '破盾余波',
          glyph: '裂',
          descHtml: '受到的伤害提高 <span class="num">10%</span>，持续 3 回合。',
          effect: { type: 'stat', stat: 'dmgTaken', value: 0.10, duration: 3 }
        };
        addEffect(state, side, fallback);
        detail = '没有护盾，转而获得 3 回合易伤';
        persistent = true;
      }
    } else if (effect.type === 'resetCooldown') {
      resetUltimateCooldowns(state, side);
      detail = '终结技冷却已清除';
    } else if (effect.type === 'skipTurn') {
      // 当前行动者：立即结束本回合并跳过下回合；非行动者：若本回合尚未行动，
      // 需要跳过“本回合剩余行动 + 下回合”两次，若已行动则只跳过下回合。
      let skipAdd = 1;
      if (state.phase !== side && !state.acted[side]) skipAdd = 2;
      state.skipTurns[side] = (state.skipTurns[side] || 0) + skipAdd;
      if (state.phase === side) state.pendingForcedEnd = true;
      addEffect(state, side, {
        id: def.id,
        kind: def.kind,
        name: def.name,
        glyph: def.glyph,
        descHtml: def.descHtml,
        effect: { type: 'skipTurn', duration: 2 }
      });
      detail = '当前回合立即结束，下回合无法行动';
      persistent = true;
    } else {
      addEffect(state, side, def);
      persistent = true;
      if (effect.type === 'stat') detail = '持续 ' + effect.duration + ' 回合';
      else if (effect.type === 'cellPoints') detail = '格子点数 ' + (effect.value > 0 ? '+' : '') + effect.value + '，持续 ' + effect.duration + ' 回合';
      else if (effect.type === 'skillCost') detail = '技能费用 ' + (effect.value > 0 ? '+' : '') + effect.value + '，持续 ' + effect.duration + ' 回合';
      else if (effect.type === 'normalCostMult') detail = '普通技能费用 ×' + effect.value + '，持续 ' + effect.duration + ' 回合';
      else if (effect.type === 'nextDamage' || effect.type === 'nextTypeDamage') detail = '下一次技能生效';
      else detail = '持续 ' + (effect.duration || 1) + ' 回合';
    }

    state.stats.chaosEffects += 1;
    const hardChaosLog = state.mode === 'abyss' && state.abyss && state.abyss.hard;
    const chaosLogTitle = hardChaosLog
      ? (def.kind === 'buff' ? '有益混沌' : '有害混沌')
      : '混沌涌动';
    pushLog(
      state,
      sideLabel(side) + '的' + chaosLogTitle + '：获得' + (def.kind === 'buff' ? '增益' : '减益') +
        '「' + def.name + '」——' + detail + '。',
      def.kind === 'buff' ? 'buff' : 'debuff'
    );
    return def;
  }

  function rollChaosEffect(state, side, forcedKind) {
    let kind;
    if (forcedKind === 'buff' || forcedKind === 'debuff') {
      kind = forcedKind; // 绝境：有益/有害混沌分别指定效果池
    } else if (state && state.mode === 'abyss') {
      kind = 'buff'; // 普通深渊：玩家只会获得有益混沌效果
    } else {
      const buffChance = getChaosBuffChance(state, side);
      kind = state.rng() < buffChance ? 'buff' : 'debuff';
    }
    const pool = DATA.CHAOS_EFFECTS.filter(function (effect) { return effect.kind === kind; });
    const def = pool[Math.min(pool.length - 1, Math.floor(state.rng() * pool.length))];
    return applyChaosEffect(state, side, def);
  }

  /** 有益混沌：消耗点数 +1，达到阈值获得一个有益效果（普通深渊/绝境通用；绝境与有害混沌分开计算）。 */
  function gainChaos(state, side, amount) {
    if (!state || amount <= 0) return [];
    if (state.mode === 'abyss' && side !== 'player') return []; // BOSS 不获得混沌
    const threshold = getChaosThreshold(state);
    const isHard = state.mode === 'abyss' && state.abyss && state.abyss.hard;
    state.chaos[side] = (state.chaos[side] || 0) + amount;
    const triggered = [];
    let guard = 0;
    while (state.chaos[side] >= threshold && guard < 10) {
      guard += 1;
      state.chaos[side] -= threshold;
      triggered.push(rollChaosEffect(state, side, isHard ? 'buff' : null));
    }
    return triggered;
  }

  /** 绝境有害混沌：被攻击 +1，达到阈值获得一个有害效果；与有益混沌分开计算。 */
  function gainHarmChaos(state, side, amount) {
    if (!state || amount <= 0) return [];
    if (!(state.mode === 'abyss' && state.abyss && state.abyss.hard)) return [];
    if (side !== 'player') return []; // 仅玩家有有害混沌
    const threshold = getChaosHarmThreshold(state) || 6;
    state.chaosHarm[side] = (state.chaosHarm[side] || 0) + amount;
    const triggered = [];
    let guard = 0;
    while (state.chaosHarm[side] >= threshold && guard < 10) {
      guard += 1;
      state.chaosHarm[side] -= threshold;
      triggered.push(rollChaosEffect(state, side, 'debuff'));
    }
    return triggered;
  }

  function getShield(state, side) {
    return state && state.shields ? (state.shields[side] || 0) : 0;
  }

  /* ------------------------------------------------------------------ */
  /* 伤害 / 免死被动                                                     */
  /* ------------------------------------------------------------------ */

  function applyKurumiThresholdEffect(state, fighter, opponent, layers) {
    const side = fighter.side;
    const oppSide = opponent.side;
    const roundNo = state.round ? state.round.number : 1;
    let text = '';
    const heal = function (amount, label) {
      const healed = applyHealing(state, fighter, amount, null);
      text = '回复 ' + healed + ' 点生命（' + label + '）';
    };
    switch (layers) {
      case 1:
        state.nextRoundMods.firstSide = side;
        text = '下回合必定先手';
        break;
      case 2:
        state.nextRoundMods.pointsSet[oppSide] = 1;
        text = '敌人下回合点数变为 1';
        break;
      case 3: {
        const pts = forecastCellPoints(state, side, state.roundIndex + 1);
        addPoints(state, side, pts);
        text = '立刻获得等同于下回合的点数（+' + pts + '）';
        break;
      }
      case 4:
        heal(8, '固定 8 点');
        break;
      case 5: {
        const pts = forecastCellPoints(state, oppSide, state.roundIndex + 1);
        addPoints(state, side, pts);
        text = '立刻获得等同于敌人下回合的点数（+' + pts + '）';
        break;
      }
      case 6:
        heal(ceilInt(fighter.maxHp * 0.20), '20% 最大生命');
        break;
      case 7:
        state.skipTurns[oppSide] = (state.skipTurns[oppSide] || 0) + 1;
        if (state.phase === oppSide) state.pendingForcedEnd = true;
        text = '敌人自动结束本回合，且下回合无法行动';
        break;
      case 8:
        state.bulletGainMult[side] = (state.bulletGainMult[side] || 1) * 2;
        text = '【时之弹】获取数量翻倍（当前 ×' + state.bulletGainMult[side] + '）';
        break;
      case 9:
        heal(ceilInt(fighter.maxHp * 0.30), '30% 最大生命');
        break;
      case 10: {
        const pts = side === 'player'
          ? (state.round ? state.round.playerCellPoints || 0 : 0)
          : (state.round ? state.round.enemyCellPoints || 0 : 0);
        addPoints(state, side, pts);
        text = '获得等同于本回合的点数（+' + pts + '）';
        break;
      }
      case 11:
        fighter.immuneRound = roundNo;
        state.nextRoundMods.pointsMult[side] = (state.nextRoundMods.pointsMult[side] || 1) * 2;
        text = '本回合不再受到伤害，下回合点数翻倍';
        break;
      case 12:
        heal(ceilInt(fighter.maxHp * 0.50), '50% 最大生命');
        break;
      default:
        text = '无额外效果';
        break;
    }
    pushLog(state, '【时之弹】' + layers + ' 层效果：' + text + '。', 'buff');
  }

  function tryTimeBullet(state, fighter) {
    const passive = fighter.char.passive;
    if (!passive || passive.type !== 'timeBullet') return false;
    if (fighter.flags.timeBulletUsed) return false; // 免死机制整场仅一次
    const layers = getMark(fighter, 'clockbullet');
    if (layers < 1) return false;
    const opponent = fighter.side === 'player' ? state.enemy : state.player;
    fighter.flags.timeBulletUsed = true;
    fighter.flags.lockTriggeredRound = state.round ? state.round.number : null;
    setMark(fighter, 'clockbullet', 0);
    pushLog(
      state,
      sideLabel(fighter.side) + '的【刻刻帝】吞下了致命一击：消耗全部 ' + layers + ' 层【时之弹】，免疫该次伤害。',
      'buff'
    );
    applyKurumiThresholdEffect(state, fighter, opponent, layers);
    return true;
  }

  function trySubstitution(state, fighter) {
    const passive = fighter.char.passive;
    if (!passive || passive.type !== 'substitution') return false;
    if (fighter.flags.substitutionUsed) return false;
    fighter.flags.substitutionUsed = true;
    fighter.flags.lockTriggeredRound = state.round ? state.round.number : null;
    pushLog(state, sideLabel(fighter.side) + '发动【替身之术】：免疫该次伤害，且本回合不再受到任何伤害。', 'buff');
    return true;
  }

  function applyOnTakingDamage(state, fighter) {
    (fighter.char.marks || []).forEach(function (def) {
      const spec = def.onTakingDamage;
      if (!spec) return;
      if (getMark(fighter, def.id) < (spec.consume || 1)) return;
      setMark(fighter, def.id, getMark(fighter, def.id) - (spec.consume || 1));
      if (spec.skillDamage) state.permSkillDmg[fighter.side] += spec.skillDamage;
      pushLog(
        state,
        sideLabel(fighter.side) + '消耗 1 层【' + def.name + '】：所有技能伤害永久 +' + spec.skillDamage + '（当前 +' + state.permSkillDmg[fighter.side] + '）。',
        'buff'
      );
    });
  }

  /* ------------------------------------------------------------------ */
  /* 叶瞬光：剑势 / 青溟剑势 / 明心境                                     */
  /* ------------------------------------------------------------------ */

  const MIND_ENTRY_ID = 'yeshunguang_mind_entry';

  function mindEntryPseudoSkill() {
    return {
      id: MIND_ENTRY_ID,
      slot: 'mind',
      type: 'mind',
      name: '明心境',
      cost: 0,
      damage: 0,
      brief: '长按普通技能 1.5 秒进入',
      descHtml: '长按普通技能 1.5 秒：消耗 6 层【剑势】与 10% 当前生命，造成 6 点伤害，展开【以太帷幕·决裁】并进入【明心境】，获得 6 层【青溟剑势】；状态结束自动造成 10 点伤害。'
    };
  }

  function isMindCharacter(fighter) {
    return !!(fighter && fighter.char && fighter.char.passive && fighter.char.passive.type === 'mindState');
  }

  /** 剑势达到 6 层且不在明心境时，可长按普通技能进入明心境（仅自己回合）。 */
  function canEnterMindState(state, side) {
    if (!state || state.phase === 'finished' || state.phase !== side) return false;
    const actor = side === 'player' ? state.player : state.enemy;
    if (!isMindCharacter(actor) || actor.hp <= 0 || actor.flags.mindActive) return false;
    return getMark(actor, 'sword') >= 6;
  }

  /** 长按 / 终结技进入明心境。source='ultimate' 时不消耗剑势、不在此扣血（由终结技扣 15%）。 */
  function enterMindState(state, side, options) {
    if (!state || state.phase === 'finished') return null;
    const opts = options || {};
    const source = opts.source === 'ultimate' ? 'ultimate' : 'longPress';
    const actor = side === 'player' ? state.player : state.enemy;
    if (!isMindCharacter(actor) || actor.hp <= 0 || actor.flags.mindActive) return null;
    if (source === 'longPress' && !canEnterMindState(state, side)) return null;

    const hpBefore = actor.hp;
    let hpCost = 0;
    let swordCost = 0;
    if (source === 'longPress') {
      swordCost = 6;
      setMark(actor, 'sword', getMark(actor, 'sword') - swordCost);
      hpCost = Math.max(0, Math.min(actor.hp - 1, ceilInt(actor.hp * 0.10)));
      actor.hp -= hpCost;
    }
    actor.flags.mindActive = true;
    actor.flags.mindFromUlt = source === 'ultimate';
    actor.flags.mindAltUsed = false;
    actor.flags.mindRoundsLeft = 6;
    setMark(actor, 'qingming', 6);
    pushLog(
      state,
      sideLabel(side) + (source === 'ultimate' ? '通过终结技展开【以太帷幕·决裁】，' : '长按普通技能，展开【以太帷幕·决裁】，') + '进入【明心境】：' +
        (source === 'longPress' ? '消耗 6 层【剑势】' : '不消耗【剑势】') +
        (hpCost > 0 ? '、' + hpCost + ' 点生命' : '') +
        '，获得 6 层【青溟剑势】（持续 6 回合，从本回合算起）。',
      'buff'
    );
    return {
      type: 'mindEntry',
      side: side,
      source: source,
      skill: mindEntryPseudoSkill(),
      skillId: MIND_ENTRY_ID,
      skillName: '明心境',
      skillType: 'mind',
      skillTypeLabel: '状态',
      hpBefore: hpBefore,
      hpAfter: actor.hp,
      hpCost: hpCost,
      swordCost: swordCost,
      qingming: 6,
      mindRoundsLeft: 6,
      finished: false,
      forceEndTurn: false
    };
  }

  /** 明心境结束时（且通过终结技进入、未使用终结技·改）自动发动终结技·改：伤害固定降为 12。 */
  function autoMindUlt(state, fighter, target) {
    const layers = getMark(fighter, 'qingming');
    setMark(fighter, 'qingming', 0);
    fighter.flags.mindAltUsed = true;
    const result = applyDamage(state, fighter.side, target, 12, { blockable: false, autoMind: true });
    pushLog(
      state,
      '【明心境】结束时仍未使用【终结技·改】：自动发动「斩妄开天」（伤害降为 12 点），对' +
        sideLabel(target.side) + '造成 ' + (result.damage || 0) + ' 点伤害' +
        (result.absorbed ? '（护盾吸收 ' + result.absorbed + '）' : '') +
        (result.protectedKind === 'immune' ? '（免伤生效）' : '') + '。',
      'crit'
    );
    let finished = false;
    if (target.hp <= 0 && state.phase !== 'finished') {
      finishBattle(state, fighter.side, 'ko');
      finished = true;
    }
    return {
      kind: 'ult',
      damage: result.damage || 0,
      absorbed: result.absorbed || 0,
      protectedKind: result.protectedKind || null,
      layers: layers,
      finished: finished
    };
  }

  /** 长按进入的明心境结束时：自动对敌方造成固定 10 点伤害。 */
  function autoMindBurst(state, fighter, target, amount) {
    const result = applyDamage(state, fighter.side, target, amount, { blockable: false, autoMind: true, autoBurst: true });
    pushLog(
      state,
      '【明心境】结束时：自动对' + sideLabel(target.side) + '造成 ' + (result.damage || 0) + ' 点伤害（固定 ' + amount + ' 点' +
        (result.absorbed ? '，护盾吸收 ' + result.absorbed : '') +
        (result.protectedKind === 'immune' ? '，免伤生效' : '') + '）。',
      'crit'
    );
    let finished = false;
    if (target.hp <= 0 && state.phase !== 'finished') {
      finishBattle(state, fighter.side, 'ko');
      finished = true;
    }
    return {
      kind: 'burst',
      damage: result.damage || 0,
      absorbed: result.absorbed || 0,
      protectedKind: result.protectedKind || null,
      layers: 0,
      finished: finished
    };
  }

  /** 结束明心境；reason 用于日志。opts.auto===false 时不触发自动效果（如主动使用终结技·改）。 */
  function endMindState(state, fighter, reason, options) {
    if (!fighter || !fighter.flags || !fighter.flags.mindActive) return null;
    const opts = options || {};
    const fromUlt = !!fighter.flags.mindFromUlt;
    const altUsed = !!fighter.flags.mindAltUsed;
    const remaining = getMark(fighter, 'qingming');
    fighter.flags.mindActive = false;
    fighter.flags.mindRoundsLeft = 0;
    fighter.flags.mindFromUlt = false;
    setMark(fighter, 'qingming', 0);
    const reasonText = reason === 'altUlt'
      ? '（使用终结技·改）'
      : reason === 'block'
        ? '（格挡耗尽青溟剑势）'
        : reason === 'exhausted'
          ? '（青溟剑势耗尽）'
          : reason === 'duration'
            ? '（持续 6 回合结束）'
            : '';
    pushLog(state, sideLabel(fighter.side) + '退出了【明心境】' + reasonText + '，关闭【以太帷幕·决裁】。', 'buff');
    let auto = null;
    if (state.phase !== 'finished' && fighter.hp > 0 && opts.auto !== false) {
      const target = fighter.side === 'player' ? state.enemy : state.player;
      if (target && target.hp > 0) {
        if (fromUlt && !altUsed) {
          auto = autoMindUlt(state, fighter, target);
        } else if (!fromUlt) {
          // 长按进入的明心境没有终结技·改，结束时自动造成 10 点伤害。
          auto = autoMindBurst(state, fighter, target, 10);
        }
      }
    }
    return { fromUlt: fromUlt, altUsed: altUsed, remaining: remaining, auto: auto };
  }

  /** 回合结束：明心境持续回合递减；归零则结束并按规则自动终结技。 */
  function tickMindRoundEnd(state) {
    const sides = ['player', 'enemy'];
    for (let i = 0; i < sides.length; i += 1) {
      if (state.phase === 'finished') return true;
      const fighter = sides[i] === 'player' ? state.player : state.enemy;
      if (!fighter || !fighter.flags.mindActive || fighter.hp <= 0) continue;
      fighter.flags.mindRoundsLeft = Math.max(0, (fighter.flags.mindRoundsLeft || 0) - 1);
      if (fighter.flags.mindRoundsLeft <= 0) {
        endMindState(state, fighter, 'duration', { auto: true });
      }
    }
    return state.phase === 'finished';
  }

  /** 攻击类技能（用于判断是否弹出格挡确认）。 */
  function skillDealsDamage(skill) {
    if (!skill || skill.noDamage) return false;
    if (skill.clones) return true;
    if (typeof skill.damage === 'number' && skill.damage > 0) return true;
    if (skill.damagePerSpentMark) return true;
    if (skill.consumeTargetMarks && skill.consumeTargetMarks.length) return true;
    return false;
  }

  /** 玩家处于明心境且还有青溟剑势时，敌人即将造成伤害 → UI 弹出格挡确认。 */
  function getBlockPrompt(state, attackerSide, skill) {
    if (!state || state.phase === 'finished') return null;
    if (!skillDealsDamage(skill)) return null;
    const targetSide = attackerSide === 'player' ? 'enemy' : 'player';
    const target = targetSide === 'player' ? state.player : state.enemy;
    if (!target || target.hp <= 0) return null;
    if (!isMindCharacter(target) || !target.flags.mindActive) return null;
    // 不可格挡的攻击（unblockable）：不弹格挡确认、格挡与反击失效。
    if (skill.unblockable) return null;
    const layers = getMark(target, 'qingming');
    if (layers < 1) return null;
    return {
      side: targetSide,
      layers: layers,
      skillId: skill.id,
      skillName: skill.name,
      skillType: skill.type
    };
  }

  /**
   * 结算一次伤害。返回 { damage, absorbed, blocked, protectedKind, killed }。
   * 护盾优先吸收，再判定免死被动，最后扣血并触发受击类印记。
   * options.blockable=true 时，若目标处于明心境且有青溟剑势，可触发格挡与反击。
   */
  function applyDamage(state, attackerSide, target, rawAmount, options) {
    const out = {
      damage: 0,
      absorbed: 0,
      blocked: false,
      protectedKind: null,
      killed: false,
      targetHpBefore: target.hp
    };
    const opts = options || {};
    const amountIn = Math.max(0, Math.round(rawAmount || 0));
    if (amountIn <= 0 || state.phase === 'finished') return out;

    if (target.immuneRound != null && state.round && target.immuneRound >= state.round.number) {
      out.blocked = true;
      out.protectedKind = 'immune';
      return out;
    }

    let amount = amountIn;
    // 深渊“噬能”：不消耗行动点的技能，渊主会吞噬其能量，伤害降低。
    if (state.mode === 'abyss' && attackerSide === 'player' && target === state.enemy && opts.zeroCost) {
      const abyssRules = getAbyssRules(state);
      const zc = abyssRules.ZERO_COST_DAMAGE_REDUCTION != null ? abyssRules.ZERO_COST_DAMAGE_REDUCTION : 0;
      if (zc > 0) amount = ceilInt(amount * Math.max(0, 1 - zc));
    }
    // 深渊/绝境：青溟剑势等“印记额外伤害”不参与星核吸收与噬能，单独在减伤后加入；
    // 仍计入星核稳固的每回合承伤上限（见下方 roundCap）。
    if (opts.bonusDamage && state.mode === 'abyss' && attackerSide === 'player' && target.side === 'enemy') {
      const bonus = Math.max(0, Math.round(opts.bonusDamage || 0));
      if (bonus > 0) {
        amount += bonus;
        out.bonusDamage = bonus;
      }
    }
    // 深渊“星核稳固”：每回合最多承受 ROUND_DAMAGE_CAP 点玩家伤害；超出部分被吸收。
    // 先结算0费/其他减伤，再按每回合上限截断。
    // 在伤害入口统一限制，技能/自动终结技/长按自动伤害/反击均覆盖，且只影响对渊主的伤害。
    if (state.mode === 'abyss' && attackerSide === 'player' && target.side === 'enemy' && state.damageByRound) {
      const abyssRules = getAbyssRules(state);
      const roundCap = abyssRules.ROUND_DAMAGE_CAP != null ? abyssRules.ROUND_DAMAGE_CAP : 0;
      if (roundCap > 0) {
        const capRound = state.round ? state.round.number : 1;
        const alreadyDealt = state.damageByRound[capRound] || 0;
        const capRemain = Math.max(0, roundCap - alreadyDealt);
        const incoming = amount;
        amount = Math.max(0, Math.min(amount, capRemain));
        if (incoming > amount) {
          out.roundCapAbsorbed = incoming - amount;
          out.roundCapBefore = alreadyDealt;
          if (capRemain <= 0) {
            pushLog(state, '【星核稳固】本回合承伤已达上限（' + alreadyDealt + ' / ' + roundCap + '），本次 ' + incoming + ' 点伤害全部被星核吸收。', 'debuff');
          } else {
            pushLog(state, '【星核稳固】本回合已承受 ' + alreadyDealt + ' / ' + roundCap + ' 点伤害，本次 ' + incoming + ' 点中 ' + (incoming - amount) + ' 点被星核吸收（仅结算 ' + amount + ' 点）。', 'debuff');
          }
        }
      }
    }
    let mindBlockUsed = false;
    const canMindBlock = !!opts.blockable && isMindCharacter(target) &&
      target.flags.mindActive && getMark(target, 'qingming') >= 1;
    if (canMindBlock) {
      let useBlock = true;
      // 玩家防守时由 UI 的格挡确认写入 blockDecision；AI（或自动对局）默认格挡。
      if (target.side === 'player' && state.blockDecision != null) {
        useBlock = state.blockDecision === 'block';
      }
      if (useBlock) {
        mindBlockUsed = true;
        setMark(target, 'qingming', getMark(target, 'qingming') - 1);
        let afterBlock = 0;
        if (amountIn <= 12) afterBlock = 0;
        else afterBlock = ceilInt(amountIn * 0.5);
        out.mindBlocked = true;
        out.blockedAmount = amountIn - afterBlock;
        out.mindBlockType = amountIn <= 12 ? 'immune' : 'half';
        amount = afterBlock;
        pushLog(
          state,
          sideLabel(target.side) + '消耗 1 层【青溟剑势】格挡：' +
            (amountIn <= 12 ? '完全免疫此次伤害' : '减免 50% 伤害') +
            '（原伤害 ' + amountIn + ' → ' + afterBlock + '）。',
          'buff'
        );
      } else {
        out.mindBlockDeclined = true;
      }
    }

    if (amount > 0) {
      const shield = state.shields[target.side] || 0;
      if (shield > 0) {
        const absorbed = Math.min(shield, amount);
        state.shields[target.side] = shield - absorbed;
        amount -= absorbed;
        out.absorbed = absorbed;
      }
    }
    if (amount > 0) {
      if (amount >= target.hp) {
        if (tryTimeBullet(state, target)) {
          out.blocked = true;
          out.protectedKind = 'timeBullet';
          return out;
        }
        if (trySubstitution(state, target)) {
          target.immuneRound = state.round ? state.round.number : null;
          out.blocked = true;
          out.protectedKind = 'substitution';
          return out;
        }
      }
      target.hp = Math.max(0, target.hp - amount);
      out.damage = amount;
      if (attackerSide === 'player') {
        state.stats.playerDamage += amount;
        // 深渊计分：按回合累计玩家对渊主造成的实际伤害。
        if (state.mode === 'abyss' && target.side === 'enemy' && state.damageByRound) {
          const dmgRound = state.round ? state.round.number : 1;
          state.damageByRound[dmgRound] = (state.damageByRound[dmgRound] || 0) + amount;
        }
      } else {
        state.stats.enemyDamage += amount;
      }
      applyOnTakingDamage(state, target);
      if (target.hp <= 0) {
        out.killed = true;
      } else if (state.mode !== 'abyss') {
        // 普通/天梯：受到伤害时增加 1 点混沌值（每个伤害事件 +1）。
        // 深渊：混沌只来自“每消耗 1 点行动点 +1”，受伤不获得。
        gainChaos(state, target.side, 1);
      }
    }

    // 绝境有害混沌：被渊主攻击 +1（无论护盾是否吸收；玩家存活时结算；与有益混沌分开）。
    if (
      state.mode === 'abyss' && state.abyss && state.abyss.hard &&
      attackerSide === 'enemy' && target.side === 'player' &&
      target.hp > 0 && state.phase !== 'finished' &&
      !opts.counter && !opts.mindEntry
    ) {
      gainHarmChaos(state, 'player', 1);
    }

    if (mindBlockUsed && target.hp > 0 && state.phase !== 'finished') {
      const attacker = attackerSide === 'player' ? state.player : state.enemy;
      if (attacker && attacker.hp > 0) {
        // 反击固定 3 点伤害；不触发格挡/反击链。
        const counter = applyDamage(state, target.side, attacker, 3, { blockable: false, counter: true });
        out.counterDamage = counter.damage || 0;
        out.counterAbsorbed = counter.absorbed || 0;
        out.counterBlocked = counter.protectedKind || null;
        out.counterKilled = counter.killed || attacker.hp <= 0;
        pushLog(
          state,
          sideLabel(target.side) + '格挡后反击，对' + sideLabel(attacker.side) + '造成 ' + (counter.damage || 0) + ' 点伤害' +
            (counter.absorbed ? '（护盾吸收 ' + counter.absorbed + '）' : '') +
            (counter.protectedKind === 'immune' ? '（免伤生效）' : '') + '。',
          'buff'
        );
      }
      if (target.flags.mindActive && getMark(target, 'qingming') <= 0) {
        out.mindEnd = endMindState(state, target, 'block', { auto: true });
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* 回合流转                                                            */
  /* ------------------------------------------------------------------ */

  function applyRoundStartMarks(state, side) {
    const fighter = side === 'player' ? state.player : state.enemy;
    if (!fighter || fighter.hp <= 0) return;
    const points = state.basePools[side] || 0;
    (fighter.char.marks || []).forEach(function (def) {
      if (!def.gainAtPoints) return;
      if (points < def.gainAtPoints.min) return;
      const gained = addMark(fighter, def.id, def.gainAtPoints.count || 1, def);
      if (gained > 0) {
        pushLog(
          state,
          sideLabel(side) + '的格子点数达到 ' + def.gainAtPoints.min + '，获得 ' + gained + ' 层【' + def.name + '】（' + getMark(fighter, def.id) + ' 层）。',
          'buff'
        );
      }
    });
  }

  function applyRoundEndMarks(state) {
    const sides = ['player', 'enemy'];
    for (let s = 0; s < sides.length; s += 1) {
      const side = sides[s];
      const holder = side === 'player' ? state.player : state.enemy;
      const opponent = side === 'player' ? state.enemy : state.player;
      const markIds = Object.keys(holder.marks || {});
      for (let i = 0; i < markIds.length; i += 1) {
        const markId = markIds[i];
        const count = holder.marks[markId] || 0;
        if (count <= 0) continue;
        const def = findMarkDef(markId);
        if (!def || !def.roundEnd) continue;
        const spec = def.roundEnd;
        if (spec.damage) {
          const isOnOpponent = def.target === 'enemy';
          const attackerSide = isOnOpponent ? (side === 'player' ? 'enemy' : 'player') : side;
          const victim = isOnOpponent ? holder : opponent;
          const res = applyDamage(state, attackerSide, victim, spec.damage * count);
          pushLog(
            state,
            '回合结束：【' + def.name + '】×' + count + ' 对' + sideLabel(victim.side) +
              '造成 ' + (res.damage || 0) + ' 点伤害' + (res.absorbed ? '（护盾吸收 ' + res.absorbed + '）' : '') +
              (res.protectedKind === 'immune' ? '（本回合免伤生效）' : '') + '。',
            'debuff'
          );
          if (victim.hp <= 0) {
            finishBattle(state, attackerSide, 'ko');
            return true;
          }
        }
        if (spec.heal && holder.hp > 0) {
          applyHealing(state, holder, spec.heal * count, def.name + '·回合结束');
        }
      }
    }
    return false;
  }

  function cellPointsFor(state, side, initial) {
    const tagMod = side === 'player' && state.tag ? (state.tag.cellMod || 0) : 0;
    let points = initial + tagMod;
    getActiveEffects(state, side).forEach(function (effect) {
      if (effect.effect && effect.effect.type === 'cellPoints') points += effect.effect.value || 0;
    });
    return Math.max(0, Math.round(points));
  }

  /** 预测某一方在指定路线格（index）的点数（含签运/持续混沌修正）。 */
  function forecastCellPoints(state, side, routeIndex) {
    if (!state || routeIndex < 0 || routeIndex >= state.maxRounds) return 0;
    const fighter = side === 'player' ? state.player : state.enemy;
    const initial = fighter.route[routeIndex];
    const tagMod = side === 'player' && state.tag ? (state.tag.cellMod || 0) : 0;
    let points = initial + tagMod;
    const roundNo = routeIndex + 1;
    (state.effects[side] || []).forEach(function (effect) {
      if (!effect.effect || effect.effect.type !== 'cellPoints') return;
      if (effect.duration == null) return;
      if (roundNo >= effect.startRound && roundNo < effect.startRound + effect.duration) {
        points += effect.effect.value || 0;
      }
    });
    return Math.max(0, Math.round(points));
  }

  function addPoints(state, side, amount) {
    const add = Math.max(0, Math.round(amount || 0));
    if (!add) return 0;
    state.pools[side] = (state.pools[side] || 0) + add;
    state.basePools[side] = state.pools[side];
    return add;
  }

  function startNextRound(state) {
    if (state.phase === 'finished') return null;
    const nextIndex = state.roundIndex + 1;
    if (!state.unlimitedRounds && nextIndex >= state.maxRounds) {
      finishBattle(state, 'draw', 'rounds');
      return null;
    }

    state.roundIndex = nextIndex;
    state.round = { index: nextIndex, number: nextIndex + 1 };
    cleanupEffects(state);

    // 深渊无回合上限：每 25 回合一组。
    // 为保证第25回合的“下回合点数预测”等效果可见，在当前组第25回合（25/50/...）开始时
    // 预先准备下一组 25 格；真正进入第26/51/...回合时再启用并记录日志。
    let abyssRerollStarted = false;
    if (state.mode === 'abyss' && state.abyss) {
      const blockSize = state.abyss.roundBlock || (ABYSS.ROUND_BLOCK || 25);
      const blockRules = getAbyssRules(state);
      const blockBias = blockRules.ROUTE_LATE_BIAS != null ? blockRules.ROUTE_LATE_BIAS : 1;
      const roundNo = nextIndex + 1;
      const appendNextBlock = function () {
        const need = state.player.route.length + blockSize;
        while (state.player.route.length < need) {
          state.player.route = state.player.route.concat(generateAbyssRoute(state.rng, blockSize, blockBias));
          state.enemy.route = state.enemy.route.concat(generateAbyssRoute(state.rng, blockSize, blockBias));
        }
      };
      // 进入新一组：第26、51、76...回合；上一组第25回合时已预生成（缺失时补齐）。
      if (roundNo > 1 && (roundNo - 1) % blockSize === 0) {
        const need = nextIndex + blockSize;
        while (state.player.route.length < need) appendNextBlock();
        state.abyss.blocks = Math.max(state.abyss.blocks || 1, Math.floor(nextIndex / blockSize) + 1);
        abyssRerollStarted = true;
      }
      // 当前组第25回合（25/50/75...）：预先准备下一组，供本回合预测与下一回合使用。
      // 绝境 50 回合上限：第 50 回合不再准备不存在的第 3 组。
      if (roundNo % blockSize === 0 && (state.unlimitedRounds || roundNo + blockSize <= state.maxRounds)) {
        const need = roundNo + blockSize;
        while (state.player.route.length < need) appendNextBlock();
        state.abyss.blocks = Math.max(state.abyss.blocks || 1, (roundNo / blockSize) + 1);
      }
    }

    const playerInitial = state.player.route[nextIndex];
    const enemyInitial = state.enemy.route[nextIndex];
    let playerCellPoints = cellPointsFor(state, 'player', playerInitial);
    let enemyCellPoints = cellPointsFor(state, 'enemy', enemyInitial);

    // 上回合触发的“时之弹”效果：指定点数 / 翻倍
    const mods = state.nextRoundMods || { firstSide: null, pointsSet: {}, pointsMult: {} };
    if (mods.pointsSet.player != null) playerCellPoints = mods.pointsSet.player;
    if (mods.pointsSet.enemy != null) enemyCellPoints = mods.pointsSet.enemy;
    playerCellPoints = Math.max(0, Math.round(playerCellPoints * (mods.pointsMult.player || 1)));
    enemyCellPoints = Math.max(0, Math.round(enemyCellPoints * (mods.pointsMult.enemy || 1)));
    state.nextRoundMods = {
      firstSide: null,
      pointsSet: { player: null, enemy: null },
      pointsMult: { player: 1, enemy: 1 }
    };

    let first;
    let tie = false;
    // 先手只比较路线的初始点数，不受签运格子加值影响。
    if (playerInitial > enemyInitial) first = 'player';
    else if (enemyInitial > playerInitial) first = 'enemy';
    else {
      tie = true;
      first = state.rng() < 0.5 ? 'player' : 'enemy';
    }
    if (mods.firstSide === 'player' || mods.firstSide === 'enemy') {
      first = mods.firstSide;
      tie = false;
    }
    if (nextIndex === 0) state.firstRoundFirst = first;

    state.round = {
      index: nextIndex,
      number: nextIndex + 1,
      playerInitial: playerInitial,
      enemyInitial: enemyInitial,
      playerCellPoints: playerCellPoints,
      enemyCellPoints: enemyCellPoints,
      playerCarry: 0,
      enemyCarry: 0,
      playerPoints: playerCellPoints,
      enemyPoints: enemyCellPoints,
      first: first,
      tie: tie
    };
    state.acted = { player: false, enemy: false };
    state.uses = { player: {}, enemy: {} };
    state.basePools = { player: playerCellPoints, enemy: enemyCellPoints };
    state.inheritPools = { player: 0, enemy: 0 };
    state.pools = { player: playerCellPoints, enemy: enemyCellPoints };
    state.carry = { player: 0, enemy: 0 };
    state.turn = first;
    state.phase = first;

    // 深渊：前 N 回合易伤（N=10），第 N+1 回合起渊核闭合，不再易伤，并进入暴走。
    if (state.mode === 'abyss' && state.abyss && !state.abyss.enraged && state.round.number === ((state.abyss.exposeRounds != null ? state.abyss.exposeRounds : 10) + 1)) {
      state.abyss.enraged = true;
      const enrageRules = getAbyssRules(state);
      const enrageBonus = enrageRules.ENRAGE_DAMAGE_BONUS != null ? enrageRules.ENRAGE_DAMAGE_BONUS : 0.5;
      addEffect(state, 'enemy', {
        id: 'abyss_enrage',
        kind: 'buff',
        name: '核心暴走',
        glyph: '暴',
        descHtml: '核心闭合后进入暴走：造成的伤害提高 <span class="num">' + Math.round(enrageBonus * 100) + '%</span>，持续到战斗结束。',
        effect: { type: 'stat', stat: 'skillDmg', value: enrageBonus, duration: 999 }
      });
      pushLog(state, '【核心闭合】渊主不再易伤，并进入【暴走】：造成的伤害提高 ' + Math.round(enrageBonus * 100) + '%！', 'debuff');
    }

    // 回合切换时保留挽昼的终结技·改状态（避免被混沌/回合结束流程覆盖）
    if (state.altUltPending) {
      if (state.altUltPending.player) state.player.flags.altUlt = true;
      if (state.altUltPending.enemy) state.enemy.flags.altUlt = true;
    }
    applyRoundStartMarks(state, 'player');
    applyRoundStartMarks(state, 'enemy');

    pushLog(
      state,
      '第 ' + state.round.number + ' 回合：你 ' + playerCellPoints + ' 点 / 对手 ' + enemyCellPoints + ' 点（本回合有效，不保留），' +
        (first === 'player' ? '你先手' : '对手先手') + '。',
      'round'
    );
    if (tie) {
      pushLog(state, '双方初始点数相同，掷硬币决定先手：' + (first === 'player' ? '你' : '对手') + '先手。', 'system');
    }
    if (abyssRerollStarted) {
      pushLog(
        state,
        '第 ' + state.round.number + ' 回合起：上一轮 25 格走尽，双方重新随机分配 25 格路线。',
        'abyss'
      );
    }

    resolveForcedSkips(state);
    return state.round;
  }

  /** 处理“下回合无法行动”的失衡效果，必要时直接推进回合。 */
  function resolveForcedSkips(state) {
    let guard = 0;
    while (guard < 4 && state.phase !== 'finished') {
      guard += 1;
      const side = state.phase;
      if (!side || (state.skipTurns[side] || 0) <= 0) break;
      state.skipTurns[side] -= 1;
      state.acted[side] = true;
      pushLog(state, sideLabel(side) + '被【失衡】牵制，本回合无法行动。', 'debuff');
      if (state.acted.player && state.acted.enemy) {
        endRound(state);
        break;
      }
      const other = side === 'player' ? 'enemy' : 'player';
      state.turn = other;
      state.phase = other;
    }
  }

  function endRound(state) {
    if (state.phase === 'finished') return { type: 'finished', result: state.result };
    state.phase = 'roundEnd';
    pushLog(state, '—— 回合结束 ——', 'system');
    applyRoundEndMarks(state);
    if (state.phase === 'finished') return { type: 'finished', result: state.result };
    // 明心境持续回合：从进入当回合算起，最多 6 回合；归零时结束并可能自动终结技。
    tickMindRoundEnd(state);
    if (state.phase === 'finished') return { type: 'finished', result: state.result };
    if (!state.unlimitedRounds && state.roundIndex + 1 >= state.maxRounds) {
      finishBattle(state, 'draw', 'rounds');
      return { type: 'finished', result: state.result };
    }
    startNextRound(state);
    return { type: 'newRound', round: state.round, phase: state.phase };
  }

  function endTurn(state, side) {
    if (!state || state.phase === 'finished' || state.phase !== side) return null;
    state.acted[side] = true;
    pushLog(state, sideLabel(side) + '结束了本回合。', 'system');

    if (state.acted.player && state.acted.enemy) {
      return endRound(state);
    }

    const next = side === 'player' ? 'enemy' : 'player';
    state.turn = next;
    state.phase = next;
    pushLog(state, sideLabel(next) + '开始行动。', 'system');

    if ((state.skipTurns[next] || 0) > 0) {
      state.skipTurns[next] -= 1;
      state.acted[next] = true;
      pushLog(state, sideLabel(next) + '被【失衡】牵制，本回合无法行动。', 'debuff');
      if (state.acted.player && state.acted.enemy) return endRound(state);
    }
    return { type: 'turn', next: state.phase, phase: state.phase };
  }

  function finishBattle(state, winner, reason) {
    if (state.phase === 'finished') return state.result;
    state.phase = 'finished';
    state.turn = null;
    state.winner = winner;
    state.result = {
      winner: winner,
      reason: reason,
      rounds: roundNumber(state),
      playerHp: state.player.hp,
      enemyHp: state.enemy.hp,
      playerMaxHp: state.player.maxHp,
      enemyMaxHp: state.enemy.maxHp,
      mode: state.mode || 'normal'
    };
    const isAbyss = state.mode === 'abyss';
    const resultLog = winner === 'draw'
      ? (isAbyss ? (state.abyss && state.abyss.hard ? '绝境试炼结束：50 回合上限已到，双方均存活，按当前得分结算。' : '深渊试炼结束，双方均存活。') : '二十五格走尽，双方均存活，本局平局。')
      : winner === 'player'
        ? (isAbyss ? '渊主倒下，深渊试炼通过！' : '对手倒下，你赢下了这场六道签局！')
        : (isAbyss ? '你已倒下，深渊试炼失败。' : '你已倒下，本局告负。');
    pushLog(state, resultLog, 'result');
    return state.result;
  }

  function surrender(state) {
    if (!state || state.phase === 'finished') return null;
    return finishBattle(state, 'enemy', 'surrender');
  }

  /* ------------------------------------------------------------------ */
  /* 技能：列表 / 费用 / 可用性                                          */
  /* ------------------------------------------------------------------ */

  /** 当前实际可用的三个技能槽（含挽昼的普通技·改 / 终结技·改）。 */
  function getActiveSkills(state, side) {
    const actor = side === 'player' ? state.player : state.enemy;
    const char = actor.char;
    const list = [];
    ['normal', 'enhanced', 'ultimate'].forEach(function (slot) {
      const base = (char.skills || []).find(function (skill) { return skill.slot === slot && !skill.variant; });
      if (base) list.push(base);
    });
    if (char.id === 'wanqing') {
      if (getMark(actor, 'wish') >= 3) {
        const alt = (char.skills || []).find(function (skill) { return skill.id === 'wanqing_flag_alt'; });
        if (alt) list[0] = alt;
      }
      if (actor.flags.altUlt || (state.altUltPending && state.altUltPending[side])) {
        const alt = (char.skills || []).find(function (skill) { return skill.slot === 'ultimate' && skill.variant; });
        if (alt) list[2] = alt;
      }
    }
    if (char.id === 'yeshunguang' && actor.flags.mindActive) {
      // 明心境：普通/强化变为·改；通过终结技进入时，终结技变为终结技·改。
      const normalAlt = (char.skills || []).find(function (skill) { return skill.id === 'yeshunguang_normal_alt'; });
      const enhancedAlt = (char.skills || []).find(function (skill) { return skill.id === 'yeshunguang_enhanced_alt'; });
      if (normalAlt) list[0] = normalAlt;
      if (enhancedAlt) list[1] = enhancedAlt;
      if (actor.flags.mindFromUlt) {
        const ultAlt = (char.skills || []).find(function (skill) { return skill.id === 'yeshunguang_ultimate_alt'; });
        if (ultAlt) list[2] = ultAlt;
      }
    }
    return list;
  }

  function getSkills(state, side) {
    return getActiveSkills(state, side);
  }

  /**
   * 技能使用次数：按 skill.id 独立记录。
   * 原技能与「·改」变体（不同 id）互不影响：费用递增、每回合一次、使用次数各算各的；
   * 本回合用过原技能，变体仍可在本回合使用（反之亦然，若当前槽位可用）。
   */
  function getSkillUseCount(state, side, skill) {
    if (!state || !state.uses || !state.uses[side] || !skill) return 0;
    return state.uses[side][skill.id] || 0;
  }

  function getSkillCost(state, side, skill) {
    if (!skill) return 0;
    const points = state.pools ? (state.pools[side] || 0) : 0;
    // “消耗全部点数”的技能不受重复使用递增影响（本来就是全部点数）。
    if (skill.cost === 'all') return points;
    const baseCost = skill.cost || 0;
    // noEscalation：0 费技能（如叶瞬光·改技能）重复使用不涨价、始终不消耗点数。
    const escalation = skill.noEscalation ? 0 : getSkillUseCount(state, side, skill);
    let cost = baseCost + escalation;
    getActiveEffects(state, side).forEach(function (effect) {
      if (effect.effect && effect.effect.type === 'skillCost') cost += effect.effect.value || 0;
      if (effect.effect && effect.effect.type === 'normalCostMult' && skill.type === 'normal') {
        cost *= effect.effect.value || 1;
      }
    });
    // 「巧手」等减费最低到 1 点；未重复的 0 费技能仍可为 0。
    const floor = (baseCost > 0 || escalation > 0) ? MIN_ACTION_COST : 0;
    return Math.max(floor, Math.round(cost));
  }

  function getPointInfo(state, side) {
    if (!state) return { base: 0, inherit: 0, total: 0 };
    const base = state.basePools ? (state.basePools[side] || 0) : 0;
    return { base: base, inherit: 0, total: base };
  }

  function spendPoints(state, side, cost) {
    const have = state.pools[side] || 0;
    if (have < cost) return null;
    state.pools[side] = have - cost;
    state.basePools[side] = state.pools[side];
    return { fromBase: cost, fromInherit: 0 };
  }

  function skillPointCostText(state, side, skill) {
    if (!skill) return '0';
    if (skill.cost === 'all') return '全部';
    return String(getSkillCost(state, side, skill));
  }

  function missingRequirement(state, side, skill) {
    const actor = side === 'player' ? state.player : state.enemy;
    const reqs = (skill.requires || []).slice();
    if (skill.chakraCost) reqs.push({ id: 'chakra', count: skill.chakraCost });
    for (let i = 0; i < reqs.length; i += 1) {
      const req = reqs[i];
      if (getMark(actor, req.id) < req.count) {
        const def = findMarkDef(req.id);
        return {
          ok: false,
          text: '需要' + (def ? def.name : req.id) + ' ' + req.count,
          markId: req.id,
          need: req.count
        };
      }
    }
    return null;
  }

  function getSkillAvailability(state, side, skill) {
    const result = {
      ok: false,
      reason: '',
      text: '',
      cost: 0,
      costText: '0',
      cdLeft: 0,
      cooling: false,
      requirements: ''
    };
    if (!state || state.phase === 'finished') {
      result.reason = 'finished';
      result.text = '对局已结束';
      return result;
    }
    if (!skill) {
      result.reason = 'none';
      result.text = '技能不存在';
      return result;
    }
    result.cost = getSkillCost(state, side, skill);
    result.costText = skillPointCostText(state, side, skill);
    result.useCount = getSkillUseCount(state, side, skill);
    if (state.phase !== side) {
      result.reason = 'notTurn';
      result.text = '不是你的回合';
      return result;
    }
    const actor = side === 'player' ? state.player : state.enemy;

    const roundNo = state.round ? state.round.number : 0;
    const readyAt = (state.cooldowns[side] || {})[skill.id] || 0;
    if (roundNo < readyAt) {
      result.reason = 'cooldown';
      // 冷却回合不计入施放当前回合：施放回合显示 cd，下回合起逐回合递减；
      // readyAt 仍为 施放回合 + cd + 1（R+1..R+cd 冷却，R+cd+1 可用）。
      result.cdLeft = Math.min(readyAt - roundNo, skill.cd || (readyAt - roundNo));
      result.cooling = true;
      result.text = '冷却 ' + result.cdLeft + ' 回合';
      return result;
    }

    if (skill.oncePerTurn && getSkillUseCount(state, side, skill) >= 1) {
      result.reason = 'used';
      result.text = '本回合已使用';
      return result;
    }

    if (
      actor.char && actor.char.id === 'yeshunguang' &&
      actor.flags.mindActive && skill.type === 'ultimate' && !skill.variant
    ) {
      result.reason = 'mind';
      result.text = '明心境中无法使用终结技';
      return result;
    }

    const missing = missingRequirement(state, side, skill);
    if (missing) {
      result.reason = 'resource';
      result.text = missing.text;
      result.requirements = missing.text;
      return result;
    }

    if (skill.cost === 'all') {
      if ((state.pools[side] || 0) <= 0) {
        result.reason = 'points';
        result.text = '行动点不足';
        return result;
      }
    } else if ((state.pools[side] || 0) < result.cost) {
      result.reason = 'points';
      result.text = '行动点不足';
      return result;
    }

    result.ok = true;
    result.text = '可使用';
    return result;
  }

  function getAvailableSkills(state, side) {
    if (!state || state.phase !== side || state.phase === 'finished') return [];
    return getActiveSkills(state, side).filter(function (skill) {
      return getSkillAvailability(state, side, skill).ok;
    });
  }

  function currentActorTarget(state, side) {
    return side === 'player'
      ? { actor: state.player, target: state.enemy }
      : { actor: state.enemy, target: state.player };
  }

  /* ------------------------------------------------------------------ */
  /* 印记施加 / 消耗                                                     */
  /* ------------------------------------------------------------------ */

  function applySkillMarks(state, actor, target, skill) {
    const added = [];
    (skill.applyMarks || []).forEach(function (apply) {
      const def = getMarkDef(actor.char, apply.id);
      if (!def) return;
      const holder = markHolder(actor, target, def);
      if (def.target !== 'self' && holder.hp <= 0) return;
      let gainCount = apply.count || 1;
      if (def.id === 'clockbullet' && actor.char.passive && actor.char.passive.type === 'timeBullet') {
        gainCount = Math.max(1, Math.round(gainCount * (state.bulletGainMult[actor.side] || 1)));
      }
      const increase = addMark(holder, def.id, gainCount, def);
      if (increase > 0) {
        added.push({
          id: def.id,
          name: def.name,
          glyph: def.glyph,
          count: increase,
          total: getMark(holder, def.id),
          max: maxOfMark(def)
        });
      }
    });
    if (added.length) {
      const text = added.map(function (item) {
        return item.name + ' +' + item.count + '（' + item.total + '）';
      }).join('、');
      pushLog(state, '印记凝结：' + text + '。', 'buff');
    }
    return added;
  }

  /** 【时之弹】满 12 层后再次获得标记：不叠加，自动发动终结技（无视冷却）。 */
  function triggerClockworkOverflow(state, actor, target) {
    setMark(actor, 'clockbullet', 0);
    const ultSkill = (actor.char.skills || []).find(function (skill) { return skill.type === 'ultimate'; });
    const ultBase = ultSkill && typeof ultSkill.damage === 'number' ? ultSkill.damage : 25;
    let multiplier = 1 + getEffectStat(state, actor.side, 'skillDmg');
    if (actor.side === 'player' && state.tag && state.tag.dmgBonus) multiplier *= 1 + state.tag.dmgBonus;
    if (target.side === 'player' && state.tag && state.tag.dmgTaken) multiplier *= 1 + state.tag.dmgTaken;
    multiplier *= Math.max(0, 1 + getEffectStat(state, target.side, 'dmgTaken'));
    const damage = ceilInt(ultBase * multiplier * 0.5); // 自动终结技伤害减半（向上取整）
    const result = applyDamage(state, actor.side, target, damage);
    pushLog(
      state,
      '【时之弹】已达 12 层：不再叠加，自动发动终结技「十二之弹·刻刻帝」（伤害减半），造成 ' +
        (result.damage || 0) + ' 点伤害' + (result.absorbed ? '（护盾吸收 ' + result.absorbed + '）' : '') + '。',
      'crit'
    );
    return { damage: result.damage, absorbed: result.absorbed };
  }

  function consumeTargetMarks(state, actor, target, skill) {
    const details = [];
    let extraDamage = 0;
    (skill.consumeTargetMarks || []).forEach(function (consume) {
      const def = findMarkDef(consume.id) || getMarkDef(actor.char, consume.id);
      if (!def) return;
      const count = getMark(target, consume.id);
      if (count <= 0) return;
      const extra = count * (consume.perStack || 0);
      extraDamage += extra;
      setMark(target, consume.id, 0, def);
      details.push({ id: def.id, name: def.name, glyph: def.glyph, count: count, damage: extra });
    });
    if (details.length) {
      const text = details.map(function (item) {
        return item.name + '×' + item.count;
      }).join('、');
      pushLog(
        state,
        '印记引爆：消耗 ' + text + (extraDamage > 0 ? '，额外造成 ' + extraDamage + ' 点伤害' : '') + '。',
        'buff'
      );
    }
    return { damage: extraDamage, details: details };
  }

  /* ------------------------------------------------------------------ */
  /* 核心：执行技能                                                      */
  /* ------------------------------------------------------------------ */

  function performAction(state, side, skillId) {
    if (!state || state.phase === 'finished' || state.phase !== side) return null;
    // 明心境入口：长按普通技能（玩家）或 AI 虚拟动作，不消耗点数/行动次数。
    // 长按进入：消耗 6 剑势 + 10% 当前生命，造成 6 点伤害，进入明心境并获得 6 青溟。
    if (skillId === MIND_ENTRY_ID) {
      const pair = currentActorTarget(state, side);
      const target = pair.target;
      const entry = enterMindState(state, side, { source: 'longPress' });
      if (!entry) return null;
      const entryTargetHp = target.hp;
      const entryDamage = applyDamage(state, side, target, 6, { blockable: false, mindEntry: true });
      entry.damage = 6;
      entry.actualDamage = entryDamage.damage || 0;
      entry.absorbed = entryDamage.absorbed || 0;
      entry.protectedKind = entryDamage.protectedKind || null;
      entry.targetId = target.id;
      entry.targetHpBefore = entryTargetHp;
      entry.targetHpAfter = target.hp;
      entry.hits = [{ damage: entry.actualDamage, crit: false }];
      pushLog(
        state,
        sideLabel(side) + '的【明心境】剑意对' + sideLabel(target.side) + '造成 ' + entry.actualDamage + ' 点伤害' +
          (entry.absorbed ? '（护盾吸收 ' + entry.absorbed + '）' : '') +
          (entry.protectedKind === 'immune' ? '（免伤生效）' : '') + '。',
        'crit'
      );
      if (target.hp <= 0) {
        finishBattle(state, side, 'ko');
        entry.finished = true;
        entry.result = state.result;
      }
      return entry;
    }
    const pair = currentActorTarget(state, side);
    const actor = pair.actor;
    const target = pair.target;
    const skill = getActiveSkills(state, side).find(function (item) { return item.id === skillId; });
    if (!skill) return null;
    const check = getSkillAvailability(state, side, skill);
    if (!check.ok) return null;
    const noDamage = !!skill.noDamage;

    const roundNo = state.round.number;
    const cost = getSkillCost(state, side, skill);
    const poolBefore = state.pools[side];
    const actorHpBefore = actor.hp;
    const targetHpBefore = target.hp;
    const shieldBefore = state.shields[side] || 0;
    const targetShieldBefore = state.shields[target.side] || 0;
    const paid = spendPoints(state, side, cost);
    if (!paid) return null;
    state.stats.actions += 1;
    const useIndex = getSkillUseCount(state, side, skill) + 1;
    state.uses[side][skill.id] = useIndex;

    // 形态切换（挽昼）：在伤害/混沌/回合结束前先锁定，避免后续流程丢失进阶状态
    if (skill.switchAlt) {
      if (getMark(actor, skill.switchAlt.id) >= (skill.switchAlt.consume || 1)) {
        setMark(actor, skill.switchAlt.id, getMark(actor, skill.switchAlt.id) - (skill.switchAlt.consume || 1));
        actor.flags.altUlt = true;
        state.altUltPending[side] = true;
        pushLog(state, sideLabel(side) + '消耗 1 层【旗令】，终结技进阶为【终结技·改】。', 'buff');
      }
    }
    if (skill.revertAlt) {
      actor.flags.altUlt = false;
      state.altUltPending[side] = false;
      pushLog(state, sideLabel(side) + '的终结技恢复为【终结技】。', 'system');
    }

    // 资源消耗（记录各印记实际消耗量，供伤害计算）
    const spentMarks = {};
    let chakraSpent = 0;
    if (skill.chakraCost) {
      const use = Math.min(getMark(actor, 'chakra'), skill.chakraCost);
      setMark(actor, 'chakra', getMark(actor, 'chakra') - skill.chakraCost);
      spentMarks.chakra = (spentMarks.chakra || 0) + use;
    }
    (skill.spendMarks || []).forEach(function (spend) {
      const owned = getMark(actor, spend.id);
      const use = Math.min(owned, spend.count || 0);
      setMark(actor, spend.id, owned - use);
      spentMarks[spend.id] = (spentMarks[spend.id] || 0) + use;
      if (spend.id === 'chakra') chakraSpent = use;
    });
    (skill.spendAllMarks || []).forEach(function (markId) {
      const owned = getMark(actor, markId);
      if (markId === 'chakra') chakraSpent = owned;
      spentMarks[markId] = (spentMarks[markId] || 0) + owned;
      setMark(actor, markId, 0);
    });

    // 叶瞬光：终结技消耗当前生命百分比（向上取整，至少保留 1 点）。
    let hpCost = 0;
    if (skill.selfHpCostPct) {
      hpCost = Math.max(0, Math.min(actor.hp - 1, ceilInt(actor.hp * skill.selfHpCostPct)));
      actor.hp -= hpCost;
    }
    (skill.consumeSelfMarks || []).forEach(function (markId) {
      setMark(actor, markId, 0);
    });

    // 回血按目标印记层数放大（吸血鬼终结技），需在引爆前记录
    const healScaleCount = skill.healPerTargetMark ? getMark(target, skill.healPerTargetMark.id) : 0;

    // 基础伤害
    let hits = [];
    let baseDamage = 0;
    let spentMarkBonus = 0;
    let spentMarkCount = 0;
    // 仅青溟剑势的额外伤害单独结算；其他印记加成（如鸣人查克拉）仍并入本次技能伤害并受行动上限。
    const separateMarkBonus = state.mode === 'abyss' && side === 'player' && target.side === 'enemy' && !!skill.damagePerSpentMark && skill.damagePerSpentMark.id === 'qingming';
    if (noDamage) {
      baseDamage = 0;
    } else if (skill.clones) {
      const cloneCount = ceilInt((paid.fromBase || 0) * (skill.clones.perPoints || 0.5));
      for (let i = 0; i < cloneCount; i += 1) {
        const dmg = randomInt(state.rng, skill.clones.min, skill.clones.max);
        hits.push({ damage: dmg, crit: false });
        baseDamage += dmg;
      }
    } else if (skill.damagePerSpentMark) {
      const spentBase = skill.damage || 0;
      const spentId = skill.damagePerSpentMark.id;
      const spentAmount = spentMarks[spentId] != null ? spentMarks[spentId] : getMark(actor, spentId);
      const markBonus = spentAmount * (skill.damagePerSpentMark.ratio || 0);
      if (separateMarkBonus) {
        // 深渊/绝境：基础伤害走 星核吸收→噬能；青溟剑势额外伤害在减伤后单独加入，仍受回合上限。
        baseDamage = spentBase;
        spentMarkBonus = markBonus;
        spentMarkCount = spentAmount;
      } else {
        baseDamage = spentBase + markBonus;
      }
    } else {
      baseDamage = skill.damage || 0;
    }

    // 概率暴击（暗影终结技）
    let critCount = 0;
    if (!noDamage && skill.critChance && state.rng() < skill.critChance) {
      baseDamage = skill.critDamage || baseDamage;
      critCount = 1;
    }

    // 引爆目标印记
    const consumed = noDamage ? { damage: 0, details: [] } : consumeTargetMarks(state, actor, target, skill);

    // 旗令类：消耗印记并倍化本次技能伤害
    let flagApplied = false;
    const flagSpec = skill.flagMultiplier;
    if (!noDamage && flagSpec && getMark(actor, flagSpec.id) >= (flagSpec.consume || 1)) {
      setMark(actor, flagSpec.id, getMark(actor, flagSpec.id) - (flagSpec.consume || 1));
      flagApplied = true;
    }

    let totalBase = noDamage ? 0 : baseDamage + consumed.damage + (state.permSkillDmg[side] || 0);
    if (flagApplied) totalBase *= flagSpec.multiplier || 2;

    // 倍率（不造成伤害的技能：一切增伤无效，也不消耗蓄势/战意等增伤效果）
    let multiplier = 1;
    let tagDamageApplied = false;
    let tagTakenApplied = false;
    let effectDmgTaken = 0;
    if (!noDamage) {
      multiplier = 1 + getEffectStat(state, side, 'skillDmg');
      const nextDmg = getNextEffectValue(state, side, 'nextDamage');
      if (nextDmg) {
        multiplier *= Math.max(0, 1 + nextDmg);
        consumeEffectsOfType(state, side, 'nextDamage');
      }
      const typeBonus = getNextTypeBonus(state, side, skill.type);
      if (typeBonus) {
        multiplier *= 1 + typeBonus;
        consumeEffectsOfType(state, side, 'nextTypeDamage');
      }
      if (side === 'player' && state.tag && state.tag.dmgBonus) {
        multiplier *= 1 + state.tag.dmgBonus;
        tagDamageApplied = true;
      }
      if (target.side === 'player' && state.tag && state.tag.dmgTaken) {
        multiplier *= 1 + state.tag.dmgTaken;
        tagTakenApplied = true;
      }
      effectDmgTaken = getEffectStat(state, target.side, 'dmgTaken');
      if (effectDmgTaken) multiplier *= Math.max(0, 1 + effectDmgTaken);
    }

    let totalDamage = noDamage ? 0 : ceilInt(totalBase * multiplier);
    // 深渊“星核吸收”：每次技能行动最多造成 ACTION_DAMAGE_CAP 点伤害；超出部分被吸收。
    if (!noDamage && state.mode === 'abyss' && side === 'player' && target.side === 'enemy') {
      const actionRules = getAbyssRules(state);
      const actionCap = actionRules.ACTION_DAMAGE_CAP != null ? actionRules.ACTION_DAMAGE_CAP : 0;
      if (actionCap > 0) totalDamage = Math.min(totalDamage, actionCap);
    }
    // 绝境专属：高消耗技能被渊主反噬（消耗达到阈值时降低本次伤害；仅深渊，且不检查角色）。
    if (!noDamage && state.mode === 'abyss' && state.abyss && state.abyss.hard && side === 'player' && target.side === 'enemy') {
      const hardRules = getAbyssRules(state);
      const highThreshold = hardRules.HIGH_COST_THRESHOLD != null ? hardRules.HIGH_COST_THRESHOLD : 5;
      const highReduction = hardRules.HIGH_COST_DAMAGE_REDUCTION != null ? hardRules.HIGH_COST_DAMAGE_REDUCTION : 0;
      if (highReduction > 0 && cost >= highThreshold) totalDamage = ceilInt(totalDamage * Math.max(0, 1 - highReduction));
    }
    // 绝境专属：高消耗技能破绽（消耗达到阈值时提高本次伤害；仅深渊，不检查角色）。
    if (!noDamage && state.mode === 'abyss' && state.abyss && state.abyss.hard && side === 'player' && target.side === 'enemy') {
      const hardRules3 = getAbyssRules(state);
      const bonusThreshold = hardRules3.HIGH_COST_BONUS_THRESHOLD != null ? hardRules3.HIGH_COST_BONUS_THRESHOLD : 8;
      const bonus = hardRules3.HIGH_COST_DAMAGE_BONUS != null ? hardRules3.HIGH_COST_DAMAGE_BONUS : 0;
      if (bonus > 0 && cost >= bonusThreshold) totalDamage = ceilInt(totalDamage * (1 + bonus));
    }
    // 绝境专属：按本次技能消耗的行动点反噬（消耗越高，本次伤害降低越多；仅深渊，不检查角色）。
    if (!noDamage && state.mode === 'abyss' && state.abyss && state.abyss.hard && side === 'player' && target.side === 'enemy') {
      const hardRules2 = getAbyssRules(state);
      const perPoint = hardRules2.COST_DAMAGE_PER_POINT != null ? hardRules2.COST_DAMAGE_PER_POINT : 0;
      const costCap = hardRules2.COST_DAMAGE_CAP != null ? hardRules2.COST_DAMAGE_CAP : 0.5;
      if (perPoint > 0 && cost > 0) {
        const costReduction = Math.min(costCap, cost * perPoint);
        totalDamage = ceilInt(totalDamage * Math.max(0, 1 - costReduction));
      }
    }
    const damageResult = noDamage
      ? { damage: 0, absorbed: 0, protectedKind: null }
      : applyDamage(state, side, target, totalDamage, { blockable: !skill.unblockable, zeroCost: skill.cost === 0, bonusDamage: spentMarkBonus });
    const actualDamage = damageResult.damage;
    const shieldAbsorbed = damageResult.absorbed;

    if (critCount > 0 && damageResult.damage > 0) state.stats.crits += critCount;

    if (!noDamage) {
      if (!hits.length) hits.push({ damage: actualDamage, crit: critCount > 0 });
      else if (damageResult.damage !== baseDamage) {
        // 分身伤害已逐段展示；若被护盾/免伤影响，把差额并入首段展示即可
        if (damageResult.damage === 0) hits.forEach(function (hit) { hit.damage = 0; });
      }
    }

    let healAmount = 0;
    if (target.hp > 0) {
      let rawHeal = 0;
      if (skill.heal) {
        const scale = skill.healPerTargetMark
          ? 1 + (skill.healPerTargetMark.pct || 0) * healScaleCount
          : 1;
        rawHeal += ceilInt(skill.heal * scale);
      }
      if (rawHeal > 0 && actor.hp > 0) healAmount = applyHealing(state, actor, rawHeal, null);
    }

    const bulletsBefore = getMark(actor, 'clockbullet');
    const marksAdded = target.hp > 0 ? applySkillMarks(state, actor, target, skill) : [];
    let autoUlt = null;
    const grantsBullet = (skill.applyMarks || []).some(function (apply) { return apply.id === 'clockbullet'; });
    if (
      target.hp > 0 && grantsBullet &&
      actor.char.passive && actor.char.passive.type === 'timeBullet' &&
      bulletsBefore >= 12
    ) {
      autoUlt = triggerClockworkOverflow(state, actor, target);
    }

    // 冷却
    if (skill.cd) {
      state.cooldowns[side][skill.id] = roundNo + skill.cd + 1;
    }
    // 行动点换混沌
    gainChaos(state, side, paid.fromBase || 0);

    const typeLabel = DATA.SKILL_TYPE_LABEL[skill.type] || skill.type;
    const actorLabel = sideLabel(side);
    const useIndexText = skill.noEscalation
      ? (useIndex > 1 ? '（本回合第 ' + useIndex + ' 次使用）' : '')
      : (useIndex > 1 ? '（本回合第 ' + useIndex + ' 次使用，费用 +' + (useIndex - 1) + '）' : '');
    let logText;
    if (noDamage) {
      logText = actorLabel + '使用' + typeLabel + '「' + skill.name + '」' + useIndexText +
        (skill.cost === 'all' ? '（消耗全部 ' + cost + ' 点）' : '（消耗 ' + cost + ' 点）') +
        '，不造成伤害。';
    } else {
      logText = actorLabel + '使用' + typeLabel + '「' + skill.name + '」' + useIndexText +
        (skill.cost === 'all' ? '（消耗全部 ' + cost + ' 点）' : '（消耗 ' + cost + ' 点）') +
        '，造成 ' + actualDamage + ' 点伤害。';
    }
    pushLog(state, logText, side);
    if (spentMarkBonus > 0) {
      pushLog(state, '【青溟剑势】消耗 ' + spentMarkCount + ' 层：额外伤害 ' + spentMarkBonus + ' 点（不参与星核吸收/噬能；计入每回合承伤上限）。', 'buff');
    }
    if (shieldAbsorbed > 0) pushLog(state, '护盾抵挡了 ' + shieldAbsorbed + ' 点伤害。', 'buff');
    if (critCount > 0) pushLog(state, '暴击！「' + skill.name + '」额外爆发，造成 ' + actualDamage + ' 点伤害。', 'crit');
    if (flagApplied) pushLog(state, '【旗令】号令生效：本次技能伤害翻倍。', 'buff');
    if (healAmount > 0) pushLog(state, actorLabel + '回复 ' + healAmount + ' 点生命。', 'heal');
    // 免死/替身已在 tryTimeBullet / trySubstitution 内记过日志，这里不再重复记，
    // 避免一次免死出现两条“免疫”记录被误认为触发两次。
    if (damageResult.protectedKind === 'immune') {
      pushLog(state, '本回合的免伤效果仍在生效，免疫了此次伤害。', 'buff');
    }
    if (hpCost > 0) {
      pushLog(state, actorLabel + '消耗 ' + hpCost + ' 点当前生命发动「' + skill.name + '」。', 'system');
    }

    // 叶瞬光：明心境进入/结束与青溟剑势联动
    let mindEntry = null;
    const mindEnds = [];
    if (damageResult.mindEnd) {
      mindEnds.push(Object.assign({ side: target.side }, damageResult.mindEnd));
    }
    if (isMindCharacter(actor)) {
      if (skill.enterMind && target.hp > 0 && actor.hp > 0 && state.phase !== 'finished') {
        mindEntry = enterMindState(state, side, { source: 'ultimate' });
      }
      if (actor.flags.mindActive) {
        if (skill.endMind) {
          actor.flags.mindAltUsed = true;
          const endInfo = endMindState(state, actor, 'altUlt', { auto: false });
          if (endInfo) mindEnds.push(Object.assign({ side: side }, endInfo));
        } else if (getMark(actor, 'qingming') <= 0) {
          const endInfo = endMindState(state, actor, 'exhausted', { auto: true });
          if (endInfo) mindEnds.push(Object.assign({ side: side }, endInfo));
        }
      }
    }

    // 叶瞬光：每使用 3 次普通技能，剑势 +1（明心境期间不增加；普通技能·改不计）
    let swordGain = 0;
    if (isMindCharacter(actor) && skill.slot === 'normal' && !skill.variant && !actor.flags.mindActive) {
      actor.flags.normalProgress = (actor.flags.normalProgress || 0) + 1;
      if (actor.flags.normalProgress >= 3) {
        actor.flags.normalProgress = 0;
        swordGain = addMark(actor, 'sword', 1);
        if (swordGain > 0) {
          pushLog(state, actorLabel + '的【剑势】达到 ' + getMark(actor, 'sword') + ' 层（每 3 次普通技能 +1）。', 'buff');
        }
      }
    }

    // 结算胜负：明心境自动终结技/反击可能已在结算中结束战斗；否则按双方生命判定。
    let finished = state.phase === 'finished';
    if (!finished && target.hp <= 0) {
      finishBattle(state, side, 'ko');
      finished = true;
    } else if (!finished && actor.hp <= 0) {
      finishBattle(state, target.side, 'ko');
      finished = true;
    }

    state.blockDecision = null;
    const forcedEnd = state.pendingForcedEnd === true;
    if (forcedEnd) state.pendingForcedEnd = false;

    return {
      type: 'action',
      side: side,
      actorId: actor.id,
      targetId: target.id,
      skill: skill,
      skillId: skill.id,
      skillName: skill.name,
      skillType: skill.type,
      skillTypeLabel: typeLabel,
      cost: cost,
      baseCost: skill.cost,
      useIndex: useIndex,
      escalation: useIndex - 1,
      pointsSpent: paid.fromBase || 0,
      fromBase: paid.fromBase || 0,
      fromInherit: 0,
      marksConsumed: consumed.details.reduce(function (sum, item) { return sum + item.count; }, 0),
      markBonus: consumed.damage,
      markDetails: consumed.details,
      spentMarkBonus: spentMarkBonus,
      spentMarkCount: spentMarkCount,
      bonusDamage: damageResult.bonusDamage || 0,
      roundCapAbsorbed: damageResult.roundCapAbsorbed || 0,
      roundCapBefore: damageResult.roundCapBefore || 0,
      marksAdded: marksAdded.reduce(function (sum, item) { return sum + item.count; }, 0),
      markAddedDetails: marksAdded,
      autoUlt: autoUlt,
      hpCost: hpCost,
      mindEntry: mindEntry,
      mindEnds: mindEnds,
      mindBlocked: !!damageResult.mindBlocked,
      blockedAmount: damageResult.blockedAmount || 0,
      mindBlockType: damageResult.mindBlockType || null,
      mindBlockDeclined: !!damageResult.mindBlockDeclined,
      counterDamage: damageResult.counterDamage || 0,
      counterAbsorbed: damageResult.counterAbsorbed || 0,
      counterBlocked: damageResult.counterBlocked || null,
      counterKilled: !!damageResult.counterKilled,
      swordGain: swordGain,
      normalProgress: actor.flags.normalProgress || 0,
      targetMarks: Object.assign({}, target.marks),
      shieldBefore: shieldBefore,
      shieldAbsorbed: shieldAbsorbed,
      targetShieldBefore: targetShieldBefore,
      effectDmgTaken: effectDmgTaken,
      forcedCrit: false,
      critCount: critCount,
      flagApplied: flagApplied,
      hits: hits,
      damage: totalDamage,
      actualDamage: actualDamage,
      skillHeal: healAmount,
      heal: healAmount,
      tagDamageApplied: tagDamageApplied,
      tagTakenApplied: tagTakenApplied,
      actorHpBefore: actorHpBefore,
      actorHpAfter: actor.hp,
      targetHpBefore: targetHpBefore,
      targetHpAfter: target.hp,
      poolBefore: poolBefore,
      poolAfter: state.pools[side],
      baseBefore: poolBefore,
      baseAfter: state.pools[side],
      finished: finished,
      forceEndTurn: forcedEnd,
      result: state.result
    };
  }

  /* ------------------------------------------------------------------ */
  /* AI                                                                  */
  /* ------------------------------------------------------------------ */

  /** 估算招式期望值，供 AI 规划使用（不消耗随机数、不改动状态）。 */
  function estimateSkill(state, side, skill) {
    const pair = currentActorTarget(state, side);
    const actor = pair.actor;
    const target = pair.target;
    const cost = getSkillCost(state, side, skill);
    const pointsSpent = skill.cost === 'all' ? (state.pools[side] || 0) : cost;

    let expected = 0;
    if (!skill.noDamage) {
      if (skill.clones) {
        const count = ceilInt(pointsSpent * (skill.clones.perPoints || 0.5));
        expected = count * ((skill.clones.min + skill.clones.max) / 2);
      } else if (skill.damagePerSpentMark) {
        const owned = skill.damagePerSpentMark.id === 'chakra'
          ? getMark(actor, 'chakra')
          : getMark(actor, skill.damagePerSpentMark.id);
        expected = (skill.damage || 0) + owned * (skill.damagePerSpentMark.ratio || 0);
      } else {
        expected = skill.damage || 0;
      }

      (skill.consumeTargetMarks || []).forEach(function (consume) {
        expected += getMark(target, consume.id) * (consume.perStack || 0);
      });
      if (skill.flagMultiplier && getMark(actor, skill.flagMultiplier.id) >= (skill.flagMultiplier.consume || 1)) {
        expected *= skill.flagMultiplier.multiplier || 2;
      }
      expected += state.permSkillDmg[side] || 0;
      if (skill.critChance) {
        expected = expected * (1 - skill.critChance) + (skill.critDamage || expected) * skill.critChance;
      }

      let multiplier = 1 + getEffectStat(state, side, 'skillDmg');
      const nextDmg = getNextEffectValue(state, side, 'nextDamage');
      if (nextDmg) multiplier *= Math.max(0, 1 + nextDmg);
      multiplier *= 1 + getNextTypeBonus(state, side, skill.type);
      if (side === 'player' && state.tag && state.tag.dmgBonus) multiplier *= 1 + state.tag.dmgBonus;
      if (target.side === 'player' && state.tag && state.tag.dmgTaken) multiplier *= 1 + state.tag.dmgTaken;
      multiplier *= 1 + getEffectStat(state, target.side, 'dmgTaken');
      expected = ceilInt(expected * multiplier);
    }

    let heal = 0;
    if (skill.heal) {
      const scale = skill.healPerTargetMark
        ? 1 + (skill.healPerTargetMark.pct || 0) * getMark(target, skill.healPerTargetMark.id)
        : 1;
      heal = ceilInt(skill.heal * scale * getHealingMultiplier(state, side));
      heal = Math.min(heal, Math.max(0, actor.maxHp - actor.hp));
    }

    // 长线收益：回合末生效的印记按剩余回合数（最多看 3 回合）估值；
    // 资源/印记按“还差多少到关键阈值”给予铺垫价值，避免 AI 只会看即时伤害。
    const roundsLeft = Math.max(0, (state.maxRounds || 25) - (state.roundIndex || 0));
    const horizon = Math.min(roundsLeft, 3);
    let setup = 0;
    let followUp = 0;
    (skill.applyMarks || []).forEach(function (apply) {
      const def = getMarkDef(actor.char, apply.id);
      if (!def) return;
      const holder = def.target === 'self' ? actor : target;
      let gainCount = apply.count || 1;
      if (def.id === 'clockbullet' && actor.char.passive && actor.char.passive.type === 'timeBullet') {
        gainCount = ceilInt(gainCount * (state.bulletGainMult[side] || 1));
      }
      const current = getMark(holder, def.id);
      let gain = gainCount;
      if (!def.unlimited && def.max != null) gain = Math.max(0, Math.min(gain, def.max - current));

      if (def.id === 'clockbullet') {
        // 时之弹：每层按 2 点估值；从 <12 第一次叠满额外 +4；已满 12 再用普通/强化会带出自动终结技
        if (current >= 12) {
          followUp += 15;
        } else if (gain > 0) {
          setup += gain * 0.3;
          if (current + gain >= 12) setup += 1;
        }
        return;
      }
      if (def.roundEnd) {
        const perRound = (def.roundEnd.damage || 0) + (def.roundEnd.heal || 0) * 0.5;
        setup += perRound * gain * horizon;
      }
      if (def.onTakingDamage || def.gainAtPoints) setup += gain;
      if (def.id === 'bloodprint') setup += 2 * gain;
      if (def.id === 'wish') setup += 1.5 * gain;
      if (def.id === 'banner') setup += 2 * gain;
      if (def.id === 'ember') setup += 1.2 * gain;
      if (def.id === 'chakra') setup += 1.5 * gain;
      if (def.id === 'sword') setup += 1.2 * gain;
      if (def.id === 'qingming') setup += 2 * gain;
    });

    // 鸣人：影分身会消耗 3 层查克拉，按查克拉的铺垫价值计入机会成本，避免低点数乱分身
    if (skill.clones && skill.chakraCost) setup -= skill.chakraCost * 1.5;

    // 挽昼：有旗令时使用终结技会进阶，下一动可接 0 费终结技·改
    if (skill.switchAlt && getMark(actor, skill.switchAlt.id) >= (skill.switchAlt.consume || 1)) {
      const alt = (actor.char.skills || []).find(function (s) { return s.slot === 'ultimate' && s.variant; });
      if (alt && typeof alt.damage === 'number') followUp += alt.damage;
    }

    return {
      expectedDamage: expected,
      heal: heal,
      setup: setup,
      followUp: followUp,
      cost: pointsSpent
    };
  }

  /* ------------------------------------------------------------------ */
  /* 挽昼专用 AI：旗令 / 烬痕 / 终结技循环 + 对手锁血处理（2026-12-15）    */
  /* ------------------------------------------------------------------ */

  function targetLockInfo(state, target) {
    const passive = target && target.char && target.char.passive;
    if (!passive) return { available: false, kind: null };
    if (passive.type === 'substitution') {
      return { available: !target.flags.substitutionUsed, kind: 'substitution' };
    }
    if (passive.type === 'timeBullet') {
      const layers = getMark(target, 'clockbullet');
      return { available: !target.flags.timeBulletUsed && layers >= 1, kind: 'timeBullet', layers: layers };
    }
    return { available: false, kind: null };
  }

  function lockTriggeredThisRound(state, target) {
    if (!state || !target) return false;
    const roundNo = state.round ? state.round.number : null;
    if (roundNo != null && target.flags && target.flags.lockTriggeredRound === roundNo) return true;
    if (target.immuneRound != null && state.round && target.immuneRound >= state.round.number) return true;
    return false;
  }

  function planWanqingTurn(state, side) {
    if (!state || state.phase !== side) return [];
    const pair = currentActorTarget(state, side);
    const actor = pair.actor;
    const target = pair.target;
    const skills = getAvailableSkills(state, side);
    if (!skills.length) return [];
    // 对手的锁血已在本回合触发/当前免伤生效：别把后续技能和终结技浪费在免疫上，结束回合保留资源。
    if (lockTriggeredThisRound(state, target)) return [];

    const byId = {};
    skills.forEach(function (skill) { byId[skill.id] = skill; });
    const normal = byId.wanqing_flag || null;              // 执旌·聚锋（3 点，5 伤，烬痕+1、愿火+1）
    const altNormal = byId.wanqing_flag_alt || null;       // 聚锋·燎原（0 点，13 伤，旗令+2）
    const torch = byId.wanqing_torch || null;              // 燃灯（强化，5 点，7+2×烬痕，有旗令翻倍）
    const ultimate = byId.wanqing_rebirth || null;         // 此愿，重塑万象（终结技，8 点）
    const altUltimate = byId.wanqing_rebirth_alt || null;  // 万象归烬（终结技·改，0 点）
    const banner = getMark(actor, 'banner');
    const ember = getMark(target, 'ember');
    const points = state.pools[side] || 0;
    const shield = state.shields[target.side] || 0;
    const effectiveHp = target.hp + shield;

    function dmgOf(skill) {
      return skill ? estimateSkill(state, side, skill).expectedDamage : 0;
    }
    function totalOf(skill) {
      if (!skill) return 0;
      const est = estimateSkill(state, side, skill);
      return est.expectedDamage + (est.followUp || 0);
    }
    const normalDmg = dmgOf(normal);
    const altNormalDmg = dmgOf(altNormal);
    const torchDmg = dmgOf(torch);
    const ultDmg = dmgOf(ultimate);
    const altUltDmg = dmgOf(altUltimate);
    const maxSingle = Math.max(normalDmg, altNormalDmg, torchDmg, ultDmg, altUltDmg);

    const lock = targetLockInfo(state, target);
    // 对手有锁血：只有进入“能被当前任一技能击败”的血量区间时才需要特殊处理；
    // 血量还高时照常运转旗令/终结技循环，等打进区间再改用低伤害触发锁血。
    const inLockRange = lock.available && effectiveHp <= maxSingle;

    // 1) 锁血处理：用最低伤害的普通技能/普通技·改触发锁血，不拿终结技、终结技·改、强化技能去撞。
    //    触发后（lockTriggeredThisRound）会直接结束回合，保住终结技/旗令/资源，下一回合收掉。
    if (inLockRange) {
      if (normal && normalDmg >= effectiveHp) return [normal];
      if (altNormal && altNormalDmg >= effectiveHp) return [altNormal];
      if (altNormal) return [altNormal];
      if (normal) return [normal];
      return [];
    }

    // 2) 对手无锁血（或锁血已用过/无时之弹）：可以直接击败时什么也不考虑，优先斩杀。
    if (!lock.available) {
      const killOrder = [altNormal, altUltimate, normal, torch, ultimate];
      for (let i = 0; i < killOrder.length; i += 1) {
        const sk = killOrder[i];
        if (sk && totalOf(sk) >= effectiveHp) return [sk];
      }
    }

    // 3) 愿火满 3 层：聚锋·燎原 0 费、+2 旗令，不耗点也不消耗旗令，几乎总是先打。
    if (altNormal) return [altNormal];

    // 4) 终结技·改：尽量打在烬痕上；烬痕未满 3 层且点数 ≥3 时先普通技补烬痕，再打终结技·改。
    //    满 3 层直接打出，清空烬痕，让后续普通技能重新叠层（普通技能收益最大化）。
    if (altUltimate) {
      if (ember >= 3) return [altUltimate];
      if (normal && points >= 3) return [normal];
      return [altUltimate];
    }

    // 5) 终结技（未冷却且 8 点可用）：
    if (ultimate) {
      if (banner >= 1) {
        // 尽量让终结技打在烬痕上：点数 ≥11 且烬痕为 0 时，先普通技补 1 层再终结技。
        if (ember === 0 && points >= 11 && normal) return [normal];
        return [ultimate];
      }
      // 没有旗令时优先叠旗令：先愿火→聚锋·燎原拿旗令，不裸打终结技。
      if (normal) return [normal];
      return [];
    }

    // 6) 强化技能：只在“不影响终结技/旗令/烬痕循环”时使用：
    //    - 至少 2 层旗令（用 1 层后仍留 1 层给下一次终结技进阶）；
    //    - 至少 1 层烬痕（打在烬痕上）；
    //    - 当前开不出终结技（上面已处理可用终结技）；
    //    - 烬痕未满且点数 ≥8 时先普通技补烬痕，再强化。
    if (torch && banner >= 2 && ember >= 1 && points >= 5) {
      if (ember < 3 && points >= 8 && normal) return [normal];
      return [torch];
    }

    // 7) 普通技能：叠愿火/烬痕，为旗令与终结技循环做准备。
    if (normal) return [normal];

    // 8) 兜底：残局或异常状态下按低风险方式处理（不裸打终结技，不浪费旗令）。
    if (torch && ember >= 1 && banner === 0) return [torch];
    if (altUltimate) return [altUltimate];
    return [];
  }

  /* ------------------------------------------------------------------ */
  /* 叶瞬光专用 AI：剑势积层 → 长按/终结技进入明心境 → 青溟循环/格挡     */
  /* ------------------------------------------------------------------ */

  function planYeshunguangTurn(state, side) {
    if (!state || state.phase !== side) return [];
    const pair = currentActorTarget(state, side);
    const actor = pair.actor;
    const target = pair.target;
    if (!isMindCharacter(actor) || actor.hp <= 0 || target.hp <= 0) return [];
    const skills = getAvailableSkills(state, side);
    const byId = {};
    skills.forEach(function (skill) { byId[skill.id] = skill; });
    const effectiveHp = target.hp + (state.shields[target.side] || 0);
    const normal = byId.yeshunguang_normal || null;
    const normalAlt = byId.yeshunguang_normal_alt || null;
    const enhanced = byId.yeshunguang_enhanced || null;
    const enhancedAlt = byId.yeshunguang_enhanced_alt || null;
    const ultimate = byId.yeshunguang_ultimate || null;
    const ultimateAlt = byId.yeshunguang_ultimate_alt || null;

    if (actor.flags.mindActive) {
      // 明心境：0 费技能优先；尽量把青溟剑势用于格挡/终结技·改，避免无意义耗尽。
      if (normalAlt && estimateSkill(state, side, normalAlt).expectedDamage >= effectiveHp) return [normalAlt];
      if (ultimateAlt && estimateSkill(state, side, ultimateAlt).expectedDamage >= effectiveHp) return [ultimateAlt];
      if (normalAlt) return [normalAlt];
      if (ultimateAlt) {
        if ((actor.flags.mindRoundsLeft || 0) <= 1) return [ultimateAlt];
        if (getMark(actor, 'qingming') >= 2 && enhancedAlt) return [enhancedAlt];
        return [ultimateAlt];
      }
      // 长按进入的明心境：用普通技能·改与强化技能·改
      if (enhancedAlt) return [enhancedAlt];
      return [];
    }

    // 明心境外
    if (normal && estimateSkill(state, side, normal).expectedDamage >= effectiveHp) return [normal];
    if (enhanced && estimateSkill(state, side, enhanced).expectedDamage >= effectiveHp) return [enhanced];
    if (ultimate) return [ultimate];
    if (canEnterMindState(state, side)) return [mindEntryPseudoSkill()];
    // 剑势 5 层时优先用「定风波」补到 6 层，随后长按进入明心境
    if (enhanced && getMark(actor, 'sword') >= 5) return [enhanced];
    if (normal) return [normal];
    if (enhanced) return [enhanced];
    return [];
  }

  /** 贪心选择当前点数下收益最高的一招。 */
  function planAiTurn(state, side) {
    if (!state || state.phase !== side) return [];
    const actor = side === 'player' ? state.player : state.enemy;
    // 挽昼使用专用规划：旗令→终结技→终结技·改→烬痕循环，以及对手锁血处理。
    if (actor && actor.char && actor.char.id === 'wanqing') {
      return planWanqingTurn(state, side);
    }
    // 叶瞬光使用专用规划：剑势积层、长按/终结技进入明心境、青溟剑势与格挡。
    if (actor && actor.char && actor.char.id === 'yeshunguang') {
      return planYeshunguangTurn(state, side);
    }
    const target = side === 'player' ? state.enemy : state.player;
    const skills = getAvailableSkills(state, side);
    if (!skills.length) return [];
    let best = null;
    let bestScore = -Infinity;
    skills.forEach(function (skill) {
      const est = estimateSkill(state, side, skill);
      // followUp：本招之后可自动/免费接出的伤害（自动终结技、终结技·改）
      const totalDamage = est.expectedDamage + (est.followUp || 0);
      const usefulDamage = Math.min(totalDamage, target.hp);
      let score = usefulDamage + est.heal * 0.7 + est.setup;
      if (totalDamage >= target.hp) score += 1000;
      score -= (est.cost || 0) * 0.02;
      if (score > bestScore) {
        bestScore = score;
        best = skill;
      }
    });
    return best ? [best] : [];
  }

  function chooseAiSkill(state) {
    const plan = planAiTurn(state, state.phase);
    return plan.length ? plan[0] : null;
  }

  function getFirstPlannedSkill(state, side) {
    const plan = planAiTurn(state, side);
    return plan.length ? plan[0] : null;
  }

  /** 平衡测试用中性签运：不提供任何点数/伤害/混沌加成。 */
  function neutralTag() {
    return {
      id: 'neutral',
      name: '平',
      seal: '平',
      tone: 'ink',
      weight: 1,
      cellMod: 0,
      dmgBonus: 0,
      dmgTaken: 0,
      chaosBuffBonus: 0,
      chaosDebuffBonus: 0,
      effectHtml: '平衡测试：无签运加成',
      short: '无加成',
      flavor: ''
    };
  }

  /** 用于平衡测试的自动对局。 */
  function autoBattle(config) {
    const options = config || {};
    const rng = options.rng || createRng(Date.now() & 0xffffffff);
    const neutral = !!options.neutral;
    const fixedPoints = options.fixedPoints != null ? options.fixedPoints : 8;
    let routes = null;
    if (neutral) {
      // 平衡测试：双方每回合固定相同点数，且取消签运/混沌影响。
      const flat = [];
      for (let i = 0; i < ROUTE_LENGTH; i += 1) flat.push(fixedPoints);
      routes = [flat.slice(), flat.slice()];
    } else if (!options.playerRoute || !options.enemyRoute) {
      routes = generateRoutes(rng);
    }
    const tag = neutral ? neutralTag() : (options.tag || DATA.getTag(options.tagId) || drawTag(rng));
    const state = createBattle({
      playerChar: options.playerChar,
      playerCharId: options.playerCharId,
      enemyChar: options.enemyChar,
      enemyCharId: options.enemyCharId,
      playerRoute: options.playerRoute || (routes ? routes[0] : null),
      enemyRoute: options.enemyRoute || (neutral ? routes[1] : (routes ? routes[Math.floor(rng() * DATA.ROUTE_COUNT)] : null)),
      tag: tag,
      rng: rng,
      maxRounds: options.maxRounds
    });

    startNextRound(state);
    let guard = 0;
    while (state.phase !== 'finished' && guard < 4000) {
      guard += 1;
      const side = state.phase;
      if (side !== 'player' && side !== 'enemy') break;
      if (neutral || options.noChaos) {
        // 平衡测试：让混沌值永远达不到阈值，避免混沌效果影响结果。
        state.chaos.player = -1000000;
        state.chaos.enemy = -1000000;
      }
      const skill = chooseAiSkill(state);
      if (skill) {
        const acted = performAction(state, side, skill.id);
        if (acted) {
          if (state.phase === 'finished') break;
          if (acted.forceEndTurn) {
            endTurn(state, side);
            continue;
          }
          continue;
        }
      }
      endTurn(state, side);
    }
    return {
      state: state,
      winner: state.winner,
      result: state.result,
      rounds: roundNumber(state),
      logs: state.logs,
      tag: state.tag
    };
  }

  return {
    createRng: createRng,
    randomInt: randomInt,
    ceilInt: ceilInt,
    drawTag: drawTag,
    generateRoutes: generateRoutes,
    generateAbyssRoute: generateAbyssRoute,
    rollDice: rollDice,
    effectiveCellPoints: effectiveCellPoints,
    createBattle: createBattle,
    startNextRound: startNextRound,
    getActiveSkills: getActiveSkills,
    getSkills: getSkills,
    getSkillAvailability: getSkillAvailability,
    getAvailableSkills: getAvailableSkills,
    getSkillCost: getSkillCost,
    getSkillUseCount: getSkillUseCount,
    getPointInfo: getPointInfo,
    spendPoints: spendPoints,
    getActiveEffects: getActiveEffects,
    getEffectStat: getEffectStat,
    getNextEffectValue: getNextEffectValue,
    effectRemainingText: effectRemainingText,
    getShield: getShield,
    getChaosBuffChance: getChaosBuffChance,
    getChaosThreshold: getChaosThreshold,
    getChaosHarmThreshold: getChaosHarmThreshold,
    gainChaos: gainChaos,
    gainHarmChaos: gainHarmChaos,
    applyChaosEffect: applyChaosEffect,
    getMark: getMark,
    findMarkDef: findMarkDef,
    setMark: setMark,
    addMark: addMark,
    getMarkDef: getMarkDef,
    performAction: performAction,
    endTurn: endTurn,
    surrender: surrender,
    finishBattle: finishBattle,
    planAiTurn: planAiTurn,
    chooseAiSkill: chooseAiSkill,
    canEnterMindState: canEnterMindState,
    enterMindState: enterMindState,
    getBlockPrompt: getBlockPrompt,
    MIND_ENTRY_ID: MIND_ENTRY_ID,
    getFirstPlannedSkill: getFirstPlannedSkill,
    autoBattle: autoBattle,
    roundNumber: roundNumber,
    estimateSkill: estimateSkill,
    MIN_ACTION_COST: MIN_ACTION_COST,
    CHAOS_THRESHOLD: CHAOS_THRESHOLD
  };
});
