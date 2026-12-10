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
  const MIN_ACTION_COST = 2;
  const CHAOS_THRESHOLD = DATA.CHAOS_THRESHOLD || 12;
  /** 全局伤害系数：让对局节奏更长，同时保留技能倍率展示数值。 */
  const DAMAGE_SCALE = 0.72;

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

  function roundInt(value) {
    return Math.round(value);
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
    const source = defaultRng;
    const random = rng || source;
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

  function rollDice(rng) {
    return randomInt(rng || defaultRng, 1, DATA.ROUTE_COUNT);
  }

  function effectiveCellPoints(initial, tag) {
    const mod = tag && typeof tag.cellMod === 'number' ? tag.cellMod : 0;
    return Math.max(0, initial + mod);
  }

  function makeMarks(character) {
    const marks = {};
    (character.marks || []).forEach(function (mark) {
      marks[mark.id] = 0;
    });
    return marks;
  }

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
      atk: character.stats.atk,
      critRate: character.stats.critRate,
      critDmg: character.stats.critDmg,
      route: route.slice(),
      firstAttackUsed: false,
      marks: makeMarks(character)
    };
  }

  function createBattle(config) {
    const options = config || {};
    const rng = options.rng || defaultRng;
    const playerRoute = options.playerRoute || generateRoutes(rng)[0];
    const enemyRoute = options.enemyRoute || generateRoutes(rng)[0];
    if (!Array.isArray(playerRoute) || playerRoute.length < ROUTE_LENGTH) {
      throw new Error('玩家路线数据不完整');
    }
    if (!Array.isArray(enemyRoute) || enemyRoute.length < ROUTE_LENGTH) {
      throw new Error('对手路线数据不完整');
    }
    const playerChar = options.playerChar ||
      DATA.getCharacter(options.playerCharId) ||
      DATA.CHARACTERS[0];
    const enemyChar = options.enemyChar ||
      DATA.getCharacter(options.enemyCharId) ||
      DATA.CHARACTERS[1];
    let tag = options.tag || DATA.getTag(options.tagId);
    if (!tag) tag = drawTag(rng);
    const maxRounds = options.maxRounds || DEFAULT_MAX_ROUNDS;

    const state = {
      rng: rng,
      tag: tag,
      maxRounds: maxRounds,
      player: makeFighter('player', playerChar, playerRoute),
      enemy: makeFighter('enemy', enemyChar, enemyRoute),
      roundIndex: -1,
      round: null,
      phase: 'ready',
      turn: null,
      acted: { player: false, enemy: false },
      basePools: { player: 0, enemy: 0 },
      inheritPools: { player: 0, enemy: 0 },
      pools: { player: 0, enemy: 0 },
      carry: { player: 0, enemy: 0 },
      uses: { player: {}, enemy: {} },
      chaos: { player: 0, enemy: 0 },
      effects: { player: [], enemy: [] },
      shields: { player: 0, enemy: 0 },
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

    pushLog(state, '签运已落定：' + tag.name + ' · ' + stripHtml(tag.effectHtml), 'tag');
    pushLog(state, playerChar.name + ' 对阵 ' + enemyChar.name + '，二十五格签途开始。', 'system');
    return state;
  }

  function stripHtml(html) {
    return String(html || '').replace(/<[^>]*>/g, '');
  }

  function fighterName(state, side) {
    return side === 'player' ? state.player.name : state.enemy.name;
  }

  function sideLabel(side) {
    return side === 'player' ? '你' : '对手';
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
    if (state.logs.length > 100) state.logs.shift();
  }

  function getMarkDef(character, markId) {
    return (character.marks || []).find(function (mark) { return mark.id === markId; }) || null;
  }

  function findMarkDef(markId) {
    for (let i = 0; i < DATA.CHARACTERS.length; i += 1) {
      const def = getMarkDef(DATA.CHARACTERS[i], markId);
      if (def) return def;
    }
    return null;
  }

  function getMark(fighter, markId) {
    if (!fighter || !fighter.marks) return 0;
    return fighter.marks[markId] || 0;
  }

  function setMark(fighter, markId, value, maxValue) {
    if (!fighter || !fighter.marks) return 0;
    const def = getMarkDef(fighter.char, markId);
    const max = maxValue || (def ? def.max : 3);
    fighter.marks[markId] = clamp(Math.round(value), 0, max);
    return fighter.marks[markId];
  }

  function addMark(fighter, markId, count, markDef) {
    const def = markDef || getMarkDef(fighter.char, markId);
    if (!def) return 0;
    const before = getMark(fighter, markId);
    const after = setMark(fighter, markId, before + count, def.max);
    return after - before;
  }

  function markHolder(actor, target, markDef) {
    return markDef && markDef.target === 'self' ? actor : target;
  }

  function getActiveEffects(state, side) {
    if (!state || !state.effects) return [];
    return state.effects[side].filter(function (effect) {
      return isEffectActive(state, effect);
    });
  }

  function isEffectActive(state, effect) {
    if (!effect) return false;
    if (effect.expiresAt != null && state.round && state.round.number > effect.expiresAt) return false;
    if (effect.uses != null && effect.uses <= 0) return false;
    return true;
  }

  function cleanupEffects(state) {
    if (!state || !state.effects) return;
    ['player', 'enemy'].forEach(function (side) {
      state.effects[side] = state.effects[side].filter(function (effect) {
        return isEffectActive(state, effect) || effect.expiresAt == null;
      });
    });
  }

  function getEffectStat(state, side, stat) {
    let total = 0;
    getActiveEffects(state, side).forEach(function (effect) {
      if (!effect.effect || effect.effect.type !== 'stat') return;
      if (effect.effect.stat === stat) total += effect.effect.value || 0;
      if (effect.effect.stat === 'mixed' && (stat === 'atkPct' || stat === 'dmgTaken')) {
        total += effect.effect.value || 0;
      }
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

  function consumeEffectsOfType(state, side, type) {
    if (!state || !state.effects) return 0;
    state.effects[side] = state.effects[side].filter(function (effect) {
      return !(effect.effect && effect.effect.type === type);
    });
    return 1;
  }

  function addEffect(state, side, def) {
    const effect = {
      defId: def.id,
      kind: def.kind,
      name: def.name,
      glyph: def.glyph,
      descHtml: def.descHtml,
      effect: Object.assign({}, def.effect),
      expiresAt: null,
      uses: null
    };
    if (def.effect.duration) {
      effect.expiresAt = (state.round ? state.round.number : 1) + def.effect.duration - 1;
    }
    if (def.effect.type === 'nextDamage' || def.effect.type === 'nextCost') {
      effect.uses = 1;
    }
    state.effects[side].push(effect);
    return effect;
  }

  function getHealingMultiplier(state, side) {
    return Math.max(0, 1 + getEffectStat(state, side, 'healing'));
  }

  function applyHealing(state, actor, rawAmount, source) {
    if (!actor || rawAmount <= 0) return 0;
    const multiplied = roundInt(rawAmount * getHealingMultiplier(state, actor.side));
    const before = actor.hp;
    actor.hp = Math.min(actor.maxHp, actor.hp + multiplied);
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
    if (!state || !state.basePools) return 0;
    let left = Math.max(0, amount);
    const base = state.basePools[side] || 0;
    const takeBase = Math.min(base, left);
    state.basePools[side] = base - takeBase;
    left -= takeBase;
    const inherit = state.inheritPools[side] || 0;
    const takeInherit = Math.min(inherit, left);
    state.inheritPools[side] = inherit - takeInherit;
    left -= takeInherit;
    state.pools[side] = state.basePools[side] + state.inheritPools[side];
    return amount - left;
  }

  function getChaosBuffChance(state, side) {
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

  function applyChaosEffect(state, side, def) {
    const actor = side === 'player' ? state.player : state.enemy;
    const effect = def.effect;
    let detail = '';
    if (effect.type === 'heal') {
      const healed = applyHealing(state, actor, roundInt(actor.maxHp * effect.value), null);
      detail = '回复 ' + healed + ' 点生命';
    } else if (effect.type === 'points') {
      state.basePools[side] += effect.value;
      state.pools[side] = state.basePools[side] + state.inheritPools[side];
      detail = '获得 ' + effect.value + ' 点行动点';
    } else if (effect.type === 'shield') {
      const shield = roundInt(actor.maxHp * effect.value);
      state.shields[side] += shield;
      detail = '获得 ' + shield + ' 点护盾';
    } else if (effect.type === 'cleanse') {
      const debuffs = state.effects[side].filter(function (item) {
        return item.kind === 'debuff' && isEffectActive(state, item);
      });
      if (debuffs.length) {
        const remove = debuffs[0];
        state.effects[side] = state.effects[side].filter(function (item) { return item !== remove; });
        detail = '清除了「' + remove.name + '」';
      } else {
        const healed = applyHealing(state, actor, roundInt(actor.maxHp * 0.08), null);
        detail = '没有负面效果，改为回复 ' + healed + ' 点生命';
      }
    } else if (effect.type === 'drainPoints') {
      const lost = removePoints(state, side, effect.value);
      detail = '失去 ' + lost + ' 点行动点';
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
      }
    } else {
      addEffect(state, side, def);
      if (effect.type === 'nextDamage' || effect.type === 'nextCost') {
        detail = '下一次技能生效';
      } else {
        detail = '持续 ' + effect.duration + ' 回合';
      }
    }
    state.stats.chaosEffects += 1;
    pushLog(
      state,
      sideLabel(side) + '的混沌涌动：获得' + (def.kind === 'buff' ? '增益' : '减益') +
        '「' + def.name + '」——' + detail + '。',
      def.kind === 'buff' ? 'buff' : 'debuff'
    );
    return def;
  }

  function rollChaosEffect(state, side) {
    const buffChance = getChaosBuffChance(state, side);
    const kind = state.rng() < buffChance ? 'buff' : 'debuff';
    const pool = DATA.CHAOS_EFFECTS.filter(function (effect) { return effect.kind === kind; });
    const def = pool[Math.min(pool.length - 1, Math.floor(state.rng() * pool.length))];
    return applyChaosEffect(state, side, def);
  }

  function gainChaos(state, side, amount) {
    if (!state || amount <= 0) return [];
    state.chaos[side] = (state.chaos[side] || 0) + amount;
    const triggered = [];
    let guard = 0;
    while (state.chaos[side] >= CHAOS_THRESHOLD && guard < 10) {
      guard += 1;
      state.chaos[side] -= CHAOS_THRESHOLD;
      triggered.push(rollChaosEffect(state, side));
    }
    return triggered;
  }

  function getShield(state, side) {
    return state && state.shields ? (state.shields[side] || 0) : 0;
  }

  function startNextRound(state) {
    if (state.phase === 'finished') return null;
    const nextIndex = state.roundIndex + 1;
    if (nextIndex >= state.maxRounds) {
      finishBattle(state, 'draw', 'rounds');
      return null;
    }

    state.roundIndex = nextIndex;
    cleanupEffects(state);
    const playerInitial = state.player.route[nextIndex];
    const enemyInitial = state.enemy.route[nextIndex];
    const playerCellPoints = effectiveCellPoints(playerInitial, state.tag);
    const enemyCellPoints = effectiveCellPoints(enemyInitial, null);
    const playerCarry = state.carry.player || 0;
    const enemyCarry = state.carry.enemy || 0;
    const playerPoints = playerCellPoints + playerCarry;
    const enemyPoints = enemyCellPoints + enemyCarry;

    let first;
    let tie = false;
    // 先手只比较“初始点数”，不受签运的格子加值影响。
    if (playerInitial > enemyInitial) {
      first = 'player';
    } else if (enemyInitial > playerInitial) {
      first = 'enemy';
    } else {
      tie = true;
      first = state.rng() < 0.5 ? 'player' : 'enemy';
    }

    state.round = {
      index: nextIndex,
      number: nextIndex + 1,
      playerInitial: playerInitial,
      enemyInitial: enemyInitial,
      playerCellPoints: playerCellPoints,
      enemyCellPoints: enemyCellPoints,
      playerCarry: playerCarry,
      enemyCarry: enemyCarry,
      playerPoints: playerPoints,
      enemyPoints: enemyPoints,
      first: first,
      tie: tie
    };
    state.acted = { player: false, enemy: false };
    state.basePools = { player: playerCellPoints, enemy: enemyCellPoints };
    state.inheritPools = { player: playerCarry, enemy: enemyCarry };
    state.pools = { player: playerPoints, enemy: enemyPoints };
    state.carry = { player: 0, enemy: 0 };
    state.uses = { player: {}, enemy: {} };
    state.turn = first;
    state.phase = first;

    pushLog(
      state,
      '第 ' + state.round.number + ' 回合：你 基础 ' + playerCellPoints +
        (playerCarry ? ' + 继承 ' + playerCarry : '') +
        ' = ' + playerPoints + ' 点 / 对手 基础 ' + enemyCellPoints +
        (enemyCarry ? ' + 继承 ' + enemyCarry : '') +
        ' = ' + enemyPoints + ' 点，' +
        (first === 'player' ? '你先手' : '对手先手') + '。',
      'round'
    );
    if (tie) {
      pushLog(state, '双方初始点数相同，掷硬币决定先手：' + (first === 'player' ? '你' : '对手') + '先手。', 'system');
    }
    return state.round;
  }

  function getSkillUseCount(state, side, skill) {
    if (!state || !state.uses || !state.uses[side]) return 0;
    return state.uses[side][skill.id] || 0;
  }

  function getSkillCost(state, side, skill) {
    const escalation = getSkillUseCount(state, side, skill);
    const nextCost = getNextEffectValue(state, side, 'nextCost');
    return Math.max(1, skill.cost + escalation + nextCost);
  }

  function getPointInfo(state, side) {
    if (!state) return { base: 0, inherit: 0, total: 0 };
    const base = state.basePools ? (state.basePools[side] || 0) : 0;
    const inherit = state.inheritPools ? (state.inheritPools[side] || 0) : 0;
    return { base: base, inherit: inherit, total: base + inherit };
  }

  function spendPoints(state, side, cost) {
    const base = state.basePools[side] || 0;
    const inherit = state.inheritPools[side] || 0;
    if (base + inherit < cost) return null;
    const fromBase = Math.min(base, cost);
    const fromInherit = cost - fromBase;
    state.basePools[side] = base - fromBase;
    state.inheritPools[side] = inherit - fromInherit;
    state.pools[side] = state.basePools[side] + state.inheritPools[side];
    gainChaos(state, side, cost);
    return { fromBase: fromBase, fromInherit: fromInherit };
  }

  function getSkillAvailability(state, side, skill) {
    if (!state || state.phase === 'finished') {
      return { ok: false, reason: 'finished', text: '对局已结束', cost: 0, baseCost: 0, useCount: 0 };
    }
    if (state.phase !== side) {
      return { ok: false, reason: 'notTurn', text: '不是你的回合', cost: 0, baseCost: 0, useCount: 0 };
    }
    if (!skill) {
      return { ok: false, reason: 'none', text: '技能不存在', cost: 0, baseCost: 0, useCount: 0 };
    }
    const useCount = getSkillUseCount(state, side, skill);
    const cost = getSkillCost(state, side, skill);
    if (state.pools[side] < cost) {
      return {
        ok: false,
        reason: 'points',
        text: '行动点不足',
        cost: cost,
        baseCost: skill.cost,
        useCount: useCount,
        escalation: useCount
      };
    }
    return {
      ok: true,
      reason: '',
      text: '可使用',
      cost: cost,
      baseCost: skill.cost,
      useCount: useCount,
      escalation: useCount
    };
  }

  function getAvailableSkills(state, side) {
    if (!state || state.phase !== side || state.phase === 'finished') return [];
    const actor = side === 'player' ? state.player : state.enemy;
    return actor.char.skills.filter(function (skill) {
      return getSkillAvailability(state, side, skill).ok;
    });
  }

  function currentActorTarget(state, side) {
    return side === 'player'
      ? { actor: state.player, target: state.enemy }
      : { actor: state.enemy, target: state.player };
  }

  function getActionAttack(state, actor, skill) {
    const passive = actor.char.passive;
    let atk = actor.atk * (1 + getEffectStat(state, actor.side, 'atkPct'));
    let lowHpAttack = false;
    if (passive && passive.type === 'lowHpAtk' && actor.hp / actor.maxHp < passive.threshold) {
      const bonus = typeof passive.bonus === 'number' ? passive.bonus : (passive.value || 0);
      atk = atk * (1 + bonus);
      lowHpAttack = true;
    }
    return { atk: roundInt(atk), lowHpAttack: lowHpAttack };
  }

  function hasPassive(actor, type) {
    return !!(actor.char.passive && actor.char.passive.type === type);
  }

  function getCritDamageValue(state, actor, target) {
    let critDmg = actor.critDmg + getEffectStat(state, actor.side, 'critDmg');
    if (hasPassive(actor, 'timeEye') && getMark(target, 'time') > 0) {
      critDmg += 20;
    }
    return critDmg;
  }

  function consumeSkillMarks(state, actor, target, skill, attack) {
    let damage = 0;
    let heal = 0;
    const details = [];
    (skill.consumeMarks || []).forEach(function (consume) {
      const def = getMarkDef(actor.char, consume.id);
      if (!def) return;
      const holder = markHolder(actor, target, def);
      const count = getMark(holder, def.id);
      if (count <= 0) return;
      const extraDamage = roundInt(attack.atk * (consume.damagePerStack || 0) * count);
      const extraHeal = roundInt(actor.maxHp * (consume.healMaxHpPerStack || 0) * count);
      damage += extraDamage;
      heal += extraHeal;
      setMark(holder, def.id, 0, def.max);
      details.push({
        id: def.id,
        name: def.name,
        glyph: def.glyph,
        count: count,
        damage: extraDamage,
        heal: extraHeal
      });
    });
    if (details.length) {
      const text = details.map(function (item) {
        return item.name + '×' + item.count;
      }).join('、');
      pushLog(state, '印记引爆：消耗 ' + text + '。', 'buff');
    }
    return { damage: damage, heal: heal, details: details };
  }

  function applySkillMarks(state, actor, target, skill) {
    const added = [];
    (skill.applyMarks || []).forEach(function (apply) {
      const def = getMarkDef(actor.char, apply.id);
      if (!def) return;
      const holder = markHolder(actor, target, def);
      if (def.target !== 'self' && holder.hp <= 0) return;
      const increase = addMark(holder, def.id, apply.count || 1, def);
      if (increase > 0) {
        added.push({
          id: def.id,
          name: def.name,
          glyph: def.glyph,
          count: increase,
          total: getMark(holder, def.id),
          max: def.max
        });
      }
    });
    if (added.length) {
      const text = added.map(function (item) {
        return item.name + ' +' + item.count + '（' + item.total + '/' + item.max + '）';
      }).join('、');
      pushLog(state, '印记凝结：' + text + '。', 'buff');
    }
    return added;
  }

  function performAction(state, side, skillId) {
    if (!state || state.phase === 'finished' || state.phase !== side) return null;
    const pair = currentActorTarget(state, side);
    const actor = pair.actor;
    const target = pair.target;
    const skill = actor.char.skills.find(function (item) { return item.id === skillId; });
    if (!skill) return null;
    const check = getSkillAvailability(state, side, skill);
    if (!check.ok) return null;

    const cost = getSkillCost(state, side, skill);
    const useIndex = getSkillUseCount(state, side, skill) + 1;
    const poolBefore = state.pools[side];
    const pointInfoBefore = getPointInfo(state, side);
    const actorHpBefore = actor.hp;
    const targetHpBefore = target.hp;
    const shieldBefore = state.shields[side] || 0;
    const targetShieldBefore = state.shields[target.side] || 0;
    const preNextEffects = getActiveEffects(state, side).filter(function (effect) {
      return effect.effect && (effect.effect.type === 'nextDamage' || effect.effect.type === 'nextCost');
    });
    const preNextDamageBonus = preNextEffects.reduce(function (sum, effect) {
      return sum + (effect.effect.type === 'nextDamage' ? (effect.effect.value || 0) : 0);
    }, 0);
    const paid = spendPoints(state, side, cost);
    if (!paid) return null;
    state.uses[side][skill.id] = useIndex;
    state.stats.actions += 1;

    const attack = getActionAttack(state, actor, skill);
    const forcedCrit = hasPassive(actor, 'firstCrit') && !actor.firstAttackUsed;
    if (forcedCrit) actor.firstAttackUsed = true;

    const effectCritRate = getEffectStat(state, side, 'critRate');
    const baseCritChance = clamp(actor.critRate + (skill.critBonus || 0) + effectCritRate, 0, 100);
    const critMultiplier = 1 + getCritDamageValue(state, actor, target) / 100;
    let totalDamage = 0;
    let critCount = 0;
    const hits = [];

    for (let i = 0; i < skill.hits.length; i += 1) {
      const hit = skill.hits[i];
      const isCrit = forcedCrit || state.rng() * 100 < baseCritChance;
      let hitDamage = attack.atk * (hit.mult / 100);
      if (isCrit) hitDamage *= critMultiplier;
      const rounded = roundInt(hitDamage);
      totalDamage += rounded;
      if (isCrit) critCount += 1;
      hits.push({ damage: rounded, crit: isCrit, mult: hit.mult });
    }

    const consumed = consumeSkillMarks(state, actor, target, skill, attack);
    totalDamage += consumed.damage;

    let lowHpBonusApplied = false;
    if (skill.lowHpBonus && actor.hp / actor.maxHp < skill.lowHpBonus.threshold) {
      totalDamage = roundInt(totalDamage * (1 + skill.lowHpBonus.bonus));
      lowHpBonusApplied = true;
    }

    const nextDamageBonus = preNextDamageBonus;
    if (nextDamageBonus !== 0) {
      totalDamage = Math.max(0, roundInt(totalDamage * (1 + nextDamageBonus)));
    }

    let tagDamageApplied = false;
    if (side === 'player' && state.tag && state.tag.dmgBonus) {
      totalDamage = roundInt(totalDamage * (1 + state.tag.dmgBonus));
      tagDamageApplied = true;
    }

    let tagTakenApplied = false;
    if (target.side === 'player' && state.tag && state.tag.dmgTaken) {
      totalDamage = roundInt(totalDamage * (1 + state.tag.dmgTaken));
      tagTakenApplied = true;
    }

    const effectDmgTaken = getEffectStat(state, target.side, 'dmgTaken');
    if (effectDmgTaken) {
      totalDamage = Math.max(0, roundInt(totalDamage * (1 + effectDmgTaken)));
    }

    totalDamage = Math.max(0, roundInt(totalDamage * DAMAGE_SCALE));

    let shieldAbsorbed = 0;
    if (targetShieldBefore > 0) {
      shieldAbsorbed = Math.min(targetShieldBefore, totalDamage);
      state.shields[target.side] = targetShieldBefore - shieldAbsorbed;
      totalDamage -= shieldAbsorbed;
    }

    const actualDamage = Math.min(target.hp, totalDamage);
    target.hp = Math.max(0, target.hp - actualDamage);

    let skillHeal = 0;
    let passiveHeal = 0;
    let markHeal = consumed.heal;
    if (skill.healPct) skillHeal = roundInt(actualDamage * (skill.healPct / 100));
    if (hasPassive(actor, 'lifesteal')) {
      passiveHeal = roundInt(actualDamage * (actor.char.passive.value + getEffectStat(state, side, 'lifesteal')));
    } else {
      passiveHeal = roundInt(actualDamage * getEffectStat(state, side, 'lifesteal'));
    }
    const rawHeal = skillHeal + passiveHeal + markHeal;
    const healAmount = applyHealing(state, actor, rawHeal, null);

    const marksAdded = applySkillMarks(state, actor, target, skill);

    if (preNextEffects.length) {
      state.effects[side] = state.effects[side].filter(function (effect) {
        return preNextEffects.indexOf(effect) === -1;
      });
    }

    if (side === 'player') {
      state.stats.playerDamage += actualDamage;
    } else {
      state.stats.enemyDamage += actualDamage;
    }
    state.stats.crits += critCount;

    const typeLabel = DATA.SKILL_TYPE_LABEL[skill.type] || skill.type;
    const actorLabel = side === 'player' ? '你' : '对手';
    const useText = useIndex > 1 ? '（第 ' + useIndex + ' 次使用，费用 +' + (useIndex - 1) + '）' : '';
    pushLog(
      state,
      actorLabel + '使用' + typeLabel + '「' + skill.name + '」' + useText +
        '，消耗 ' + cost + ' 点，造成 ' + actualDamage + ' 点伤害。',
      side
    );
    if (shieldAbsorbed > 0) {
      pushLog(state, '护盾抵挡了 ' + shieldAbsorbed + ' 点伤害。', 'buff');
    }
    if (forcedCrit) {
      pushLog(state, '影之实力者发动：本场首次攻击必定暴击！', 'crit');
    }
    if (critCount > 0) {
      pushLog(
        state,
        '暴击！' + critCount + ' / ' + skill.hits.length + ' 段命中要害，暴击伤害 +' +
          getCritDamageValue(state, actor, target) + '%。',
        'crit'
      );
    }
    if (lowHpBonusApplied) {
      pushLog(state, '血月低语：低血线增伤 ' + Math.round(skill.lowHpBonus.bonus * 100) + '%。', 'buff');
    }
    if (healAmount > 0) {
      pushLog(state, actorLabel + '回复 ' + healAmount + ' 点生命。', 'heal');
    }

    let finished = false;
    if (target.hp <= 0) {
      finished = true;
      finishBattle(state, side, 'ko');
    }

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
      fromBase: paid.fromBase,
      fromInherit: paid.fromInherit,
      marksConsumed: consumed.details.reduce(function (sum, item) { return sum + item.count; }, 0),
      markBonus: consumed.damage,
      markHeal: consumed.heal,
      markDetails: consumed.details,
      marksAdded: marksAdded.reduce(function (sum, item) { return sum + item.count; }, 0),
      markAddedDetails: marksAdded,
      targetMarks: Object.assign({}, target.marks),
      shieldBefore: shieldBefore,
      shieldAbsorbed: shieldAbsorbed,
      targetShieldBefore: targetShieldBefore,
      nextDamageBonus: nextDamageBonus,
      effectCritRate: effectCritRate,
      effectDmgTaken: effectDmgTaken,
      attackValue: attack.atk,
      lowHpAttack: attack.lowHpAttack,
      forcedCrit: forcedCrit,
      critCount: critCount,
      hits: hits,
      damage: totalDamage,
      actualDamage: actualDamage,
      skillHeal: skillHeal,
      passiveHeal: passiveHeal,
      markHeal: markHeal,
      heal: healAmount,
      lowHpBonusApplied: lowHpBonusApplied,
      tagDamageApplied: tagDamageApplied,
      tagTakenApplied: tagTakenApplied,
      actorHpBefore: actorHpBefore,
      actorHpAfter: actor.hp,
      targetHpBefore: targetHpBefore,
      targetHpAfter: target.hp,
      poolBefore: poolBefore,
      poolAfter: state.pools[side],
      baseBefore: pointInfoBefore.base,
      inheritBefore: pointInfoBefore.inherit,
      baseAfter: state.basePools[side],
      inheritAfter: state.inheritPools[side],
      finished: finished,
      result: state.result
    };
  }

  function endTurn(state, side) {
    if (!state || state.phase === 'finished' || state.phase !== side) return null;
    state.acted[side] = true;
    const baseLeft = Math.max(0, state.basePools[side] || 0);
    const inheritedLeft = Math.max(0, state.inheritPools[side] || 0);
    const baseCarry = Math.min(2, baseLeft);
    const totalCarry = inheritedLeft + baseCarry;
    state.carry[side] = totalCarry;
    pushLog(state, sideLabel(side) + '结束了本回合。', 'system');
    if (baseCarry > 0 || inheritedLeft > 0) {
      let carryText = '';
      if (baseCarry > 0) {
        carryText += '保留基础点 ' + baseCarry + ' 点（上限 2）';
      }
      if (inheritedLeft > 0) {
        carryText += (carryText ? '，' : '') + '继承池剩余 ' + inheritedLeft + ' 点';
      }
      pushLog(
        state,
        sideLabel(side) + carryText + '，共 ' + totalCarry + ' 点将带入下一回合。',
        'carry'
      );
      if (baseLeft > 2) {
        pushLog(state, '基础点最多继承 2 点，超出部分不保留。', 'carry');
      }
    }

    if (state.acted.player && state.acted.enemy) {
      if (state.roundIndex + 1 >= state.maxRounds) {
        finishBattle(state, 'draw', 'rounds');
        return { type: 'finished', result: state.result };
      }
      const round = startNextRound(state);
      return { type: 'newRound', round: round, phase: state.phase };
    }

    const next = side === 'player' ? 'enemy' : 'player';
    state.turn = next;
    state.phase = next;
    pushLog(state, sideLabel(next) + '开始行动。', 'system');
    return { type: 'turn', next: next, phase: state.phase };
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
      enemyMaxHp: state.enemy.maxHp
    };
    const resultLog = winner === 'draw'
      ? '二十五格走尽，双方均存活，本局平局。'
      : winner === 'player'
        ? '对手倒下，你赢下了这场六道签局！'
        : '你已倒下，本局告负。';
    pushLog(state, resultLog, 'result');
    return state.result;
  }

  function surrender(state) {
    if (!state || state.phase === 'finished') return null;
    return finishBattle(state, 'enemy', 'surrender');
  }

  /** 估算招式期望值，供 AI 规划使用（不消耗随机数）。 */
  function estimateSkill(state, side, skill, assumeForcedCrit) {
    const pair = currentActorTarget(state, side);
    const actor = pair.actor;
    const target = pair.target;
    const attack = getActionAttack(state, actor, skill);
    const forcedCrit = typeof assumeForcedCrit === 'boolean'
      ? assumeForcedCrit
      : hasPassive(actor, 'firstCrit') && !actor.firstAttackUsed;
    const effectCritRate = getEffectStat(state, side, 'critRate');
    const critChance = forcedCrit
      ? 1
      : clamp(actor.critRate + (skill.critBonus || 0) + effectCritRate, 0, 100) / 100;
    const critMultiplier = 1 + getCritDamageValue(state, actor, target) / 100;
    let expected = 0;
    for (let i = 0; i < skill.hits.length; i += 1) {
      const raw = attack.atk * (skill.hits[i].mult / 100);
      expected += raw * (1 + critChance * (critMultiplier - 1));
    }
    let markDamage = 0;
    let markHeal = 0;
    (skill.consumeMarks || []).forEach(function (consume) {
      const def = getMarkDef(actor.char, consume.id);
      if (!def) return;
      const holder = markHolder(actor, target, def);
      const count = getMark(holder, def.id);
      markDamage += attack.atk * (consume.damagePerStack || 0) * count;
      markHeal += actor.maxHp * (consume.healMaxHpPerStack || 0) * count;
    });
    expected += markDamage;
    if (skill.lowHpBonus && actor.hp / actor.maxHp < skill.lowHpBonus.threshold) {
      expected *= 1 + skill.lowHpBonus.bonus;
    }
    const nextDamage = getNextEffectValue(state, side, 'nextDamage');
    if (nextDamage) expected *= Math.max(0, 1 + nextDamage);
    if (side === 'player' && state.tag && state.tag.dmgBonus) {
      expected *= 1 + state.tag.dmgBonus;
    }
    if (target.side === 'player' && state.tag && state.tag.dmgTaken) {
      expected *= 1 + state.tag.dmgTaken;
    }
    const dmgTaken = getEffectStat(state, target.side, 'dmgTaken');
    if (dmgTaken) expected *= Math.max(0, 1 + dmgTaken);
    expected *= DAMAGE_SCALE;

    const shield = getShield(state, target.side);
    const afterShield = Math.max(0, expected - shield);
    const effectiveDamage = Math.min(afterShield, target.hp);
    let healPct = skill.healPct || 0;
    if (hasPassive(actor, 'lifesteal')) healPct += actor.char.passive.value * 100;
    healPct += getEffectStat(state, side, 'lifesteal') * 100;
    const potentialHeal = effectiveDamage * (healPct / 100) + markHeal;
    const heal = Math.min(
      potentialHeal * getHealingMultiplier(state, side),
      Math.max(0, actor.maxHp - actor.hp)
    );
    return {
      expectedDamage: expected,
      effectiveDamage: effectiveDamage,
      heal: heal
    };
  }

  /** 穷举当前行动点内的招式组合。 */
  function planAiTurn(state, side) {
    if (!state || state.phase !== side) return [];
    const actor = side === 'player' ? state.player : state.enemy;
    const target = side === 'player' ? state.enemy : state.player;
    const startingPool = state.pools[side];
    const firstAttackAvailable = hasPassive(actor, 'firstCrit') && !actor.firstAttackUsed;
    const firstNextCost = getNextEffectValue(state, side, 'nextCost');
    let best = { score: -1, sequence: [] };

    function search(pool, counts, depth, score, expectedTotal, sequence) {
      if (score > best.score + 1e-9) {
        best = { score: score, sequence: sequence.slice() };
      }
      if (expectedTotal >= target.hp) return;
      if (depth >= 9 || pool < MIN_ACTION_COST) return;

      for (let i = 0; i < actor.char.skills.length; i += 1) {
        const skill = actor.char.skills[i];
        const useCount = counts[skill.id] || 0;
        const cost = Math.max(1, skill.cost + useCount + (depth === 0 ? firstNextCost : 0));
        if (pool < cost) continue;
        const assumeForced = depth === 0 && firstAttackAvailable;
        const real = estimateSkill(state, side, skill, assumeForced);
        const remainingTargetHp = Math.max(0, target.hp - expectedTotal);
        const usefulDamage = Math.min(real.expectedDamage, remainingTargetHp);
        const lethal = real.expectedDamage >= remainingTargetHp;
        const value = usefulDamage + real.heal * 0.65 + (lethal ? 1000 : 0);
        const nextCounts = Object.assign({}, counts);
        nextCounts[skill.id] = useCount + 1;
        search(
          pool - cost,
          nextCounts,
          depth + 1,
          score + value,
          expectedTotal + real.expectedDamage,
          sequence.concat([skill])
        );
      }
    }

    search(startingPool, {}, 0, 0, 0, []);
    return best.sequence;
  }

  function chooseAiSkill(state) {
    const side = state.phase;
    const plan = planAiTurn(state, side);
    return plan.length ? plan[0] : null;
  }

  function getFirstPlannedSkill(state, side) {
    const plan = planAiTurn(state, side);
    return plan.length ? plan[0] : null;
  }

  /** 用于平衡测试的自动对局。 */
  function autoBattle(config) {
    const options = config || {};
    const rng = options.rng || createRng(Date.now() & 0xffffffff);
    let routes = null;
    if (!options.playerRoute || !options.enemyRoute) routes = generateRoutes(rng);
    const tag = options.tag || DATA.getTag(options.tagId) || drawTag(rng);
    const state = createBattle({
      playerChar: options.playerChar,
      playerCharId: options.playerCharId,
      enemyChar: options.enemyChar,
      enemyCharId: options.enemyCharId,
      playerRoute: options.playerRoute || (routes ? routes[0] : null),
      enemyRoute: options.enemyRoute || (routes ? routes[Math.floor(rng() * DATA.ROUTE_COUNT)] : null),
      tag: tag,
      rng: rng,
      maxRounds: options.maxRounds
    });

    startNextRound(state);
    let guard = 0;
    while (state.phase !== 'finished' && guard < 2000) {
      guard += 1;
      const side = state.phase;
      const skill = chooseAiSkill(state);
      if (skill) {
        const acted = performAction(state, side, skill.id);
        if (!acted) endTurn(state, side);
      } else {
        endTurn(state, side);
      }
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
    drawTag: drawTag,
    generateRoutes: generateRoutes,
    rollDice: rollDice,
    effectiveCellPoints: effectiveCellPoints,
    createBattle: createBattle,
    startNextRound: startNextRound,
    getSkillAvailability: getSkillAvailability,
    getAvailableSkills: getAvailableSkills,
    getSkillCost: getSkillCost,
    getSkillUseCount: getSkillUseCount,
    getPointInfo: getPointInfo,
    spendPoints: spendPoints,
    getActiveEffects: getActiveEffects,
    getEffectStat: getEffectStat,
    getNextEffectValue: getNextEffectValue,
    getShield: getShield,
    getChaosBuffChance: getChaosBuffChance,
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
    getFirstPlannedSkill: getFirstPlannedSkill,
    autoBattle: autoBattle,
    roundNumber: roundNumber,
    estimateSkill: estimateSkill,
    MIN_ACTION_COST: MIN_ACTION_COST,
    CHAOS_THRESHOLD: CHAOS_THRESHOLD
  };
});
