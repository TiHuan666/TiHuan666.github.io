(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PaperWarLadder = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STORAGE_KEY = 'paperwar_ladder_v1';
  const REGULAR_TIERS = 10;
  const GOD_TIER = 11;
  const TIER_NAMES = ['', '一阶', '二阶', '三阶', '四阶', '五阶', '六阶', '七阶', '八阶', '九阶', '十阶'];

  function maxStars(tier) {
    if (tier >= 1 && tier <= REGULAR_TIERS) return tier * 10;
    return Infinity;
  }

  function isGod(profile) {
    return !!profile && profile.tier >= GOD_TIER;
  }

  function createDefaultProfile() {
    return {
      version: 1,
      tier: 1,
      stars: 1,
      streak: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      total: 0,
      bestTier: 1,
      bestStars: 1,
      penaltyPending: false,
      routeActive: false,
      updatedAt: 0
    };
  }

  function normalize(profile) {
    const base = createDefaultProfile();
    const source = profile && typeof profile === 'object' ? profile : {};
    const result = Object.assign(base, source);
    result.tier = Math.max(1, Math.min(GOD_TIER, Math.floor(Number(result.tier) || 1)));
    result.stars = Math.max(1, Math.floor(Number(result.stars) || 1));
    if (result.tier <= REGULAR_TIERS) {
      result.stars = Math.min(maxStars(result.tier), result.stars);
    }
    result.streak = Math.max(0, Math.floor(Number(result.streak) || 0));
    result.wins = Math.max(0, Math.floor(Number(result.wins) || 0));
    result.losses = Math.max(0, Math.floor(Number(result.losses) || 0));
    result.draws = Math.max(0, Math.floor(Number(result.draws) || 0));
    result.total = Math.max(0, Math.floor(Number(result.total) || 0));
    result.bestTier = Math.max(1, Math.min(result.tier, Math.floor(Number(result.bestTier) || result.tier)));
    result.bestStars = Math.max(1, Math.floor(Number(result.bestStars) || result.stars));
    result.penaltyPending = result.penaltyPending === true;
    result.routeActive = result.routeActive === true;
    result.updatedAt = Number(result.updatedAt) || 0;
    return result;
  }

  function tierName(tier) {
    if (tier >= GOD_TIER) return '神阶';
    return TIER_NAMES[tier] || '一阶';
  }

  function rankLabel(profile) {
    const data = normalize(profile);
    return tierName(data.tier) + ' ' + data.stars + ' 星';
  }

  function progress(profile) {
    const data = normalize(profile);
    if (isGod(data)) {
      return {
        isGod: true,
        current: data.stars,
        max: null,
        percent: 100,
        remaining: null,
        text: '星数无上限'
      };
    }
    const max = maxStars(data.tier);
    return {
      isGod: false,
      current: data.stars,
      max: max,
      percent: Math.max(0, Math.min(100, data.stars / max * 100)),
      remaining: Math.max(0, max - data.stars),
      text: data.stars + ' / ' + max + ' 星'
    };
  }

  /**
   * 连胜结算：2-3 局 +1，4-9 局 +3，10 局及以上 +5。
   * 原始需求中“4~10”与“10局以上”在 10 局处重叠，这里取更高档 +5。
   */
  function streakBonus(streak) {
    if (streak >= 10) return 5;
    if (streak >= 4) return 3;
    if (streak >= 2) return 1;
    return 0;
  }

  function streakText(streak) {
    if (streak <= 1) return '尚无连胜加成';
    const bonus = streakBonus(streak);
    return '当前连胜 ' + streak + ' 局 · 本场额外 +' + bonus + ' 星';
  }

  function nextWinPreview(profile) {
    const data = normalize(profile);
    if (data.penaltyPending) {
      return {
        base: 0,
        bonus: 0,
        total: 0,
        promotion: false,
        penalty: true,
        text: '下一场天梯不计星（逃避惩罚）'
      };
    }
    const bonus = streakBonus(data.streak + 1);
    if (!isGod(data) && data.stars >= maxStars(data.tier)) {
      return {
        base: 3,
        bonus: bonus,
        total: 0,
        promotion: true,
        text: data.tier >= 10 ? '本场胜利将晋入神阶 1 星' : '本场胜利将晋级下一阶 1 星'
      };
    }
    return {
      base: 3,
      bonus: bonus,
      total: 3 + bonus,
      promotion: false,
      text: '本场胜利预计 +' + (3 + bonus) + ' 星' + (bonus ? '（含连胜 +' + bonus + '）' : '')
    };
  }

  function compareRank(tierA, starsA, tierB, starsB) {
    if (tierA !== tierB) return tierA > tierB ? 1 : -1;
    if (starsA === starsB) return 0;
    return starsA > starsB ? 1 : -1;
  }

  /**
   * 结算一场天梯对局。
   * @param {object} profile 赛前档案
   * @param {'win'|'loss'|'draw'} result
   * @returns {object} 包含赛前/赛后、星级变化、保护、晋级与连胜信息
   */
  function applyResult(profile, result) {
    const beforeProfile = normalize(profile);
    const next = normalize(profile);
    const hadPenalty = next.penaltyPending === true;
    const before = {
      tier: beforeProfile.tier,
      stars: beforeProfile.stars,
      streak: beforeProfile.streak,
      label: rankLabel(beforeProfile)
    };

    const details = {
      profile: null,
      before: before,
      after: null,
      result: result,
      baseStars: 0,
      bonusStars: 0,
      starDelta: 0,
      protected: false,
      promotion: null,
      capped: false,
      streakBefore: before.streak,
      streakAfter: before.streak,
      penaltyBefore: hadPenalty,
      penaltyApplied: false,
      penaltyConsumed: false,
      note: ''
    };

    if (result === 'win') {
      next.wins += 1;
      next.total += 1;
      next.streak += 1;
      details.streakAfter = next.streak;

      if (hadPenalty) {
        // 逃避惩罚场次：胜利不加星、不晋级；胜场与连胜仍计。
        details.baseStars = 0;
        details.bonusStars = 0;
        details.starDelta = 0;
        details.capped = false;
        details.note = '逃避惩罚：本局胜利不计星、不晋级（胜场与连胜仍计）。';
      } else {
      details.baseStars = 3;
      details.bonusStars = streakBonus(next.streak);

      if (!isGod(next) && next.stars >= maxStars(next.tier)) {
        const fromTier = next.tier;
        if (next.tier >= REGULAR_TIERS) {
          next.tier = GOD_TIER;
          next.stars = 1;
          details.promotion = {
            type: 'god',
            fromTier: fromTier,
            toTier: GOD_TIER,
            fromLabel: tierName(fromTier) + ' ' + before.stars + ' 星',
            toLabel: '神阶 1 星'
          };
        } else {
          next.tier += 1;
          next.stars = 1;
          details.promotion = {
            type: 'tier',
            fromTier: fromTier,
            toTier: next.tier,
            fromLabel: tierName(fromTier) + ' ' + before.stars + ' 星',
            toLabel: tierName(next.tier) + ' 1 星'
          };
        }
        details.note = details.promotion.toLabel + '，晋级奖励已替代本场加星。';
      } else {
        const totalGain = details.baseStars + details.bonusStars;
        if (isGod(next)) {
          next.stars += totalGain;
          details.starDelta = totalGain;
        } else {
          const beforeStars = next.stars;
          next.stars = Math.min(maxStars(next.tier), next.stars + totalGain);
          details.starDelta = next.stars - beforeStars;
          details.capped = next.stars === maxStars(next.tier) && details.starDelta < totalGain;
        }
        details.note = '胜利 +3 星' +
          (details.bonusStars ? '，连胜 ' + next.streak + ' 局额外 +' + details.bonusStars + ' 星' : '') +
          '，共 +' + details.starDelta + ' 星' +
          (details.capped ? '（已达本阶最高星级，等待下一场胜利进阶）' : '') + '。';
      }
      }
    } else if (result === 'loss') {
      next.losses += 1;
      next.total += 1;
      next.streak = 0;
      details.streakAfter = 0;

      if (next.stars < 10) {
        details.protected = true;
        details.note = '段位保护：本阶未达到 10 星，失败不掉星。';
      } else {
        const beforeStars = next.stars;
        const floor = isGod(next) ? 0 : 1;
        next.stars = Math.max(floor, next.stars - 2);
        details.starDelta = next.stars - beforeStars;
        details.note = '失败 -2 星，连胜清空。';
      }
      if (hadPenalty) {
        details.note += '（逃避惩罚场次：失败仍按正常失败结算，惩罚已消耗）';
      }
    } else if (result === 'draw') {
      next.draws += 1;
      next.total += 1;
      if (hadPenalty) {
        details.starDelta = 0;
        details.note = '逃避惩罚：本局平局不计星（连胜保留）。';
      } else if (isGod(next)) {
        next.stars += 1;
        details.starDelta = 1;
        details.note = '平局 +1 星，连胜保留。';
      } else if (next.stars >= maxStars(next.tier)) {
        details.capped = true;
        details.note = '已达本阶最高星级，平局奖励不再加星；下一场胜利可进阶。';
      } else {
        next.stars += 1;
        details.starDelta = 1;
        details.note = '平局 +1 星，连胜保留。';
      }
    } else {
      throw new Error('未知的天梯结算结果：' + result);
    }

    if (hadPenalty) {
      next.penaltyPending = false;
      details.penaltyApplied = true;
      details.penaltyConsumed = true;
    }
    next.updatedAt = Date.now();
    const bestComparison = compareRank(next.tier, next.stars, next.bestTier, next.bestStars);
    if (bestComparison > 0) {
      next.bestTier = next.tier;
      next.bestStars = next.stars;
    }

    details.profile = next;
    details.after = {
      tier: next.tier,
      stars: next.stars,
      streak: next.streak,
      label: rankLabel(next)
    };
    return details;
  }

  function resultToKey(winner) {
    if (winner === 'player') return 'win';
    if (winner === 'draw') return 'draw';
    return 'loss';
  }

  /** 标记“逃避惩罚”：下一场天梯结算不计星；同时结束本局路线活动标记。 */
  function markPenalty(profile) {
    const next = normalize(profile);
    next.penaltyPending = true;
    next.routeActive = false;
    next.updatedAt = Date.now();
    return next;
  }

  /** 进入路线界面（已看到对手角色）：记录“路线进行中”，用于识别直接关闭/刷新页面逃避。 */
  function beginRoute(profile) {
    const next = normalize(profile);
    next.routeActive = true;
    next.updatedAt = Date.now();
    return next;
  }

  /** 正常进入对局：结束路线活动标记，不影响已有/待执行的逃避惩罚。 */
  function clearActiveRoute(profile) {
    const next = normalize(profile);
    next.routeActive = false;
    next.updatedAt = Date.now();
    return next;
  }

  /** 启动时恢复：上次在路线界面直接关闭/刷新页面（未进入对局）→ 记为逃避惩罚。 */
  function recoverAbandonedRoute(profile) {
    const next = normalize(profile);
    if (!next.routeActive) return next;
    next.routeActive = false;
    next.penaltyPending = true;
    next.updatedAt = Date.now();
    return next;
  }

  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined') return localStorage;
    } catch (e) { /* 隐私模式或 file:// 限制 */ }
    return null;
  }

  function loadProfile() {
    const storage = getStorage();
    if (!storage) return createDefaultProfile();
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultProfile();
      return normalize(JSON.parse(raw));
    } catch (e) {
      return createDefaultProfile();
    }
  }

  function saveProfile(profile) {
    const storage = getStorage();
    if (!storage) return normalize(profile);
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(normalize(profile)));
    } catch (e) { /* 忽略存储失败 */ }
    return normalize(profile);
  }

  function resetProfile() {
    const storage = getStorage();
    try {
      if (storage) storage.removeItem(STORAGE_KEY);
    } catch (e) { /* 忽略 */ }
    return createDefaultProfile();
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    GOD_TIER: GOD_TIER,
    createDefaultProfile: createDefaultProfile,
    normalize: normalize,
    maxStars: maxStars,
    tierName: tierName,
    rankLabel: rankLabel,
    progress: progress,
    streakBonus: streakBonus,
    streakText: streakText,
    nextWinPreview: nextWinPreview,
    applyResult: applyResult,
    markPenalty: markPenalty,
    beginRoute: beginRoute,
    clearActiveRoute: clearActiveRoute,
    recoverAbandonedRoute: recoverAbandonedRoute,
    resultToKey: resultToKey,
    loadProfile: loadProfile,
    saveProfile: saveProfile,
    resetProfile: resetProfile
  };
});
