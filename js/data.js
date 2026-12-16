(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PaperWarData = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ROUTE_COUNT = 6;
  const ROUTE_LENGTH = 25;
  const CHAOS_THRESHOLD = 12;

  /** 深渊模式：每 24 小时一期；BOSS 生命固定 400；玩家只能获得有益混沌（6 点触发）。 */
  const ABYSS = {
    id: 'abyss',
    BOSS_HP: 400,
    ROUND_LIMIT: 25,
    SCORE_THRESHOLD: 1200,
    ROUND_BLOCK: 25,
    CHAOS_THRESHOLD: 6,
    LIMITED_COUNT: 3,
    // 深渊专属：同一组 25 格内，格子越靠后，大点数权重越高（0=均匀）；不影响普通/天梯。
    ROUTE_LATE_BIAS: 1,
    // 前 N 回合易伤，第 N+1 回合起暴走。
    EXPOSE_ROUNDS: 10,
    CORE_VULNERABILITY: 1.2,
    ENRAGE_DAMAGE_BONUS: 0.5,
    // 渊主通用机制参数（2026-12-15 平衡；全部是通用规则，不针对具体角色）：
    // - 星核稳固：每回合最多承受 ROUND_DAMAGE_CAP 点伤害；
    // - 星核吸收：每次技能行动最多造成 ACTION_DAMAGE_CAP 点伤害；
    // - 噬能：不消耗行动点（0 费）的技能伤害降低 ZERO_COST_DAMAGE_REDUCTION；
    // - 噬击：渊主攻击不可格挡/反击（技能 unblockable）。
    ROUND_DAMAGE_CAP: 62,
    ACTION_DAMAGE_CAP: 24,
    ZERO_COST_DAMAGE_REDUCTION: 0.55,
    TROPHY_STARS: { silver: 3, gold: 6, red: 9 },
    SCORE_STAGES: [
      { from: 1, to: 5, mult: 5 },
      { from: 6, to: 10, mult: 3 },
      { from: 11, to: 15, mult: 1.5 },
      { from: 16, to: 25, mult: 1 },
      { from: 26, to: null, mult: 0.75 }
    ]
  };

  /**
   * 深渊·绝境：打满 9 星后解锁；当期 3 名限定角色任选其一。
   * - 与深渊普通模式同一套流程（无签运/自动路线/仅有益混沌/无混沌BOSS），但 BOSS 固定 1000 生命；
   * - 50 回合上限；没有星星/奖杯，只显示分数与分数颜色档位；
   * - 数值与机制为绝境单独配置，不影响普通深渊。
   */
  const ABYSS_HARD = {
    id: 'abyss_hard',
    BOSS_HP: 1000,
    MAX_ROUNDS: 50,
    ROUND_BLOCK: 25,
    ROUND_LIMIT: 50,
    SCORE_THRESHOLD: 1200,
    CHAOS_THRESHOLD: 6,
    // 绝境双混沌：有益混沌（消耗点数+1，6点触发有益效果）；有害混沌（被攻击+1，6点触发有害效果）。
    HARM_CHAOS_THRESHOLD: 6,
    LIMITED_COUNT: 3,
    ROUTE_LATE_BIAS: 0.9,
    EXPOSE_ROUNDS: 10,
    CORE_VULNERABILITY: 1.5,
    ENRAGE_DAMAGE_BONUS: 0.5,
    ROUND_DAMAGE_CAP: 110,
    ACTION_DAMAGE_CAP: 24,
    ZERO_COST_DAMAGE_REDUCTION: 0.6,
    HIGH_COST_BONUS_THRESHOLD: 8,
    HIGH_COST_DAMAGE_BONUS: 0.2,
    // 绝境高分段计分压缩（仅最终得分，不影响基础计分公式）：
    // 原始分 ≤1500 原样；1500~2000 区间按 50% 计入；>2000 部分按 80% 计入。
    SCORE_COMPRESSION: { firstCap: 1500, midCap: 2000, midFactor: 0.6, highFactor: 0.57 },
    // 绝境专属：击败渊主后最终得分额外 +200（先算高分段压缩，再加击败奖励）。
    DEFEAT_BONUS: 200,
    SCORE_TIERS: [
      { key: 'gray', label: '未达标', min: -Infinity, max: 1199.999 },
      { key: 'silver', label: '银色', min: 1200, max: 1500 },
      { key: 'gold', label: '金色', min: 1500.001, max: 1800 },
      { key: 'red', label: '红色', min: 1800.001, max: 2000 },
      { key: 'rainbow', label: '彩色', min: 2000.001, max: Infinity }
    ]
  };

  const ROUTE_NUMERALS = ['壹', '贰', '叁', '肆', '伍', '陆'];
  const ROUTE_NAMES = ['云间道', '落樱径', '青岚坡', '赤霞关', '听雨廊', '星垂原'];

  /** 签运：效果只对玩家生效，持续整场对局。 */
  const TAGS = [
    {
      id: 'daiji',
      name: '大吉',
      seal: '大吉',
      tone: 'gold',
      weight: 10,
      cellMod: 2,
      dmgBonus: 0.30,
      dmgTaken: 0,
      chaosBuffBonus: 0.30,
      chaosDebuffBonus: 0,
      effectHtml: '每个格子点数 <span class="num">+2</span>；你造成的伤害 <span class="num">+30%</span>；混沌增益概率 <span class="num">+30%</span>（相对 50%）',
      short: '每格 +2 · 伤害 +30% · 混沌增益 +30%（相对）',
      flavor: '朱笔落纸，万事皆宜。'
    },
    {
      id: 'ji',
      name: '吉',
      seal: '吉',
      tone: 'jade',
      weight: 25,
      cellMod: 0,
      dmgBonus: 0.15,
      dmgTaken: 0,
      chaosBuffBonus: 0.10,
      chaosDebuffBonus: 0,
      effectHtml: '你造成的伤害 <span class="num">+15%</span>；混沌增益概率 <span class="num">+10%</span>（相对 50%）',
      short: '伤害 +15% · 混沌增益 +10%（相对）',
      flavor: '风送好音，剑意正酣。'
    },
    {
      id: 'ping',
      name: '平',
      seal: '平',
      tone: 'ink',
      weight: 30,
      cellMod: 0,
      dmgBonus: 0,
      dmgTaken: 0,
      chaosBuffBonus: 0,
      chaosDebuffBonus: 0,
      effectHtml: '无额外加成，静心应战。',
      short: '无加成',
      flavor: '心如止水，胜负在己。'
    },
    {
      id: 'xiong',
      name: '凶',
      seal: '凶',
      tone: 'amber',
      weight: 25,
      cellMod: 0,
      dmgBonus: 0,
      dmgTaken: 0.10,
      chaosBuffBonus: 0,
      chaosDebuffBonus: 0.05,
      effectHtml: '你受到的伤害 <span class="num">+10%</span>；混沌减益概率 <span class="num">+5%</span>（相对 50%）',
      short: '受伤 +10% · 混沌减益 +5%（相对）',
      flavor: '逆风翻盘，方显本色。'
    },
    {
      id: 'daxiong',
      name: '大凶',
      seal: '大凶',
      tone: 'crimson',
      weight: 10,
      cellMod: 0,
      dmgBonus: 0,
      dmgTaken: 0.30,
      chaosBuffBonus: 0,
      chaosDebuffBonus: 0.10,
      effectHtml: '你受到的伤害 <span class="num">+30%</span>；混沌减益概率 <span class="num">+10%</span>（相对 50%）',
      short: '受伤 +30% · 混沌减益 +10%（相对）',
      flavor: '墨云压城，亦可破局。'
    }
  ];

  /**
   * 混沌效果：全部只作用于获得该效果的自己。
   * effect.type 说明：
   *  heal          立即回复 value 比例最大生命
   *  shield        获得 value 比例最大生命的护盾
   *  points        立即获得 value 点行动点
   *  drainPoints   立即失去最多 value 点行动点
   *  cleanse       清除全部负面效果；没有则回复 10% 最大生命
   *  stat          属性修正（stat + value），持续 duration 回合
   *  cellPoints    回合开始时格子点数修正，timing:'next' 表示从下回合生效
   *  skillCost     所有技能费用修正（最低 0），timing:'next'
   *  normalCostMult 普通技能费用倍率，timing:'next'
   *  nextDamage    下一次技能伤害修正（用一次即消耗）
   *  nextTypeDamage 下一次强化技/终结技伤害修正（用一次即消耗，普通技不触发）
   *  resetCooldown 终结技立即冷却
   *  breakShield   清除护盾；没有护盾则获得易伤
   *  skipTurn      当前回合立即结束，下回合自动结束
   */
  const CHAOS_EFFECTS = [
    // ---------------- buff 10 ----------------
    {
      id: 'b_heal',
      kind: 'buff',
      name: '血偿',
      glyph: '愈',
      descHtml: '立即回复 <span class="num">18%</span> 最大生命。',
      effect: { type: 'heal', value: 0.18 }
    },
    {
      id: 'b_skill_dmg',
      kind: 'buff',
      name: '战意',
      glyph: '战',
      descHtml: '所有技能造成的伤害提高 <span class="num">20%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'skillDmg', value: 0.20, duration: 3 }
    },
    {
      id: 'b_cell_points',
      kind: 'buff',
      name: '先机',
      glyph: '机',
      descHtml: '下回合开始时格子点数 <span class="num">+2</span>，持续 3 回合。',
      effect: { type: 'cellPoints', value: 2, duration: 3, timing: 'next' }
    },
    {
      id: 'b_reset_cd',
      kind: 'buff',
      name: '回锋',
      glyph: '锋',
      descHtml: '终结技立即冷却（清除当前冷却，本回合即可再次使用）。',
      effect: { type: 'resetCooldown' }
    },
    {
      id: 'b_shield',
      kind: 'buff',
      name: '护体',
      glyph: '盾',
      descHtml: '获得相当于 <span class="num">20%</span> 最大生命的护盾。',
      effect: { type: 'shield', value: 0.20 }
    },
    {
      id: 'b_heal_boost',
      kind: 'buff',
      name: '虹吸',
      glyph: '吸',
      descHtml: '回复效果提高 <span class="num">15%</span>，持续 2 回合。',
      effect: { type: 'stat', stat: 'healing', value: 0.15, duration: 2 }
    },
    {
      id: 'b_points',
      kind: 'buff',
      name: '余裕',
      glyph: '点',
      descHtml: '立即获得 <span class="num">3</span> 点行动点。',
      effect: { type: 'points', value: 3 }
    },
    {
      id: 'b_charge',
      kind: 'buff',
      name: '蓄势',
      glyph: '蓄',
      descHtml: '下一次强化技伤害 <span class="num">+35%</span>、终结技伤害 <span class="num">+40%</span>（普通技能不触发，用一次即消耗）。',
      effect: { type: 'nextTypeDamage', enhanced: 0.35, ultimate: 0.40 }
    },
    {
      id: 'b_cheap',
      kind: 'buff',
      name: '巧手',
      glyph: '巧',
      descHtml: '下回合开始时所有技能费用 <span class="num">-2</span>（最低 1 点），持续 2 回合。',
      effect: { type: 'skillCost', value: -2, duration: 2, timing: 'next' }
    },
    {
      id: 'b_cleanse',
      kind: 'buff',
      name: '净化',
      glyph: '净',
      descHtml: '立即清除自身全部负面效果；若没有负面效果，则回复 <span class="num">10%</span> 最大生命。',
      effect: { type: 'cleanse' }
    },

    // ---------------- debuff 10 ----------------
    {
      id: 'd_skill_dmg',
      kind: 'debuff',
      name: '衰弱',
      glyph: '弱',
      descHtml: '所有技能造成的伤害降低 <span class="num">15%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'skillDmg', value: -0.15, duration: 3 }
    },
    {
      id: 'd_vulnerable',
      kind: 'debuff',
      name: '破绽',
      glyph: '破',
      descHtml: '受到的伤害提高 <span class="num">18%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'dmgTaken', value: 0.18, duration: 3 }
    },
    {
      id: 'd_cell_points',
      kind: 'debuff',
      name: '逆风',
      glyph: '逆',
      descHtml: '下回合开始时格子点数 <span class="num">-1</span>。',
      effect: { type: 'cellPoints', value: -1, duration: 1, timing: 'next' }
    },
    {
      id: 'd_normal_cost',
      kind: 'debuff',
      name: '壅塞',
      glyph: '塞',
      descHtml: '下回合普通技能所需点数 <span class="num">翻倍</span>。',
      effect: { type: 'normalCostMult', value: 2, duration: 1, timing: 'next' }
    },
    {
      id: 'd_heal',
      kind: 'debuff',
      name: '断疗',
      glyph: '断',
      descHtml: '回复效果降低 <span class="num">40%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'healing', value: -0.40, duration: 3 }
    },
    {
      id: 'd_next_damage',
      kind: 'debuff',
      name: '乱心',
      glyph: '乱',
      descHtml: '下一次技能伤害降低 <span class="num">30%</span>（用一次即消耗）。',
      effect: { type: 'nextDamage', value: -0.30 }
    },
    {
      id: 'd_cell_points_down',
      kind: 'debuff',
      name: '重负',
      glyph: '重',
      descHtml: '从下回合开始，格子点数 <span class="num">-2</span>，持续 2 回合。',
      effect: { type: 'cellPoints', value: -2, duration: 2, timing: 'next' }
    },
    {
      id: 'd_drain',
      kind: 'debuff',
      name: '失财',
      glyph: '失',
      descHtml: '立即失去最多 <span class="num">2</span> 点行动点。',
      effect: { type: 'drainPoints', value: 2 }
    },
    {
      id: 'd_break',
      kind: 'debuff',
      name: '破盾',
      glyph: '裂',
      descHtml: '立即清除自身护盾；若没有护盾，则受到的伤害提高 <span class="num">10%</span>，持续 3 回合。',
      effect: { type: 'breakShield' }
    },
    {
      id: 'd_skip',
      kind: 'debuff',
      name: '失衡',
      glyph: '衡',
      descHtml: '当前回合无法继续行动（立即结束回合），下回合也无法行动（自动结束回合）。',
      effect: { type: 'skipTurn' }
    }
  ];

  /**
   * 角色：属性只有生命值。技能数值为固定点数，不再依赖攻击力/暴击属性。
   * skill 字段说明：
   *  slot: normal / enhanced / ultimate
   *  cost: 数字或 'all'（消耗全部行动点）
   *  cd: 使用后冷却回合数（第 R 回合使用，R+1..R+cd 冷却，R+cd+1 起可用）
   *  requires: [{ id, count }] 释放所需的印记/资源
   *  chakraCost: 释放额外消耗的查克拉层数
   *  spendMarks: [{ id, count }] 释放时固定消耗
   *  spendAllMarks: ['chakra'] 释放时消耗全部
   *  consumeSelfMarks: ['wish'] 释放时消耗自身全部
   *  consumeTargetMarks: [{ id, perStack }] 消耗目标全部该印记，每层额外 perStack 伤害
   *  healPerTargetMark: { id, pct } 回血量按目标印记层数提升
   *  damagePerSpentMark: { id, ratio } 伤害 = 消耗层数 × ratio
   *  clones: { perPoints, min, max } 影分身：每 perPoints 点生成 1 个，每个随机 min~max 伤害
   *  critChance / critDamage: 概率暴击，暴击时伤害取 critDamage
   *  flagMultiplier: { id, consume, multiplier } 拥有印记时消耗并倍化伤害
   *  switchAlt: { id, consume, altId } 使用后消耗印记并切换到变体技能
   *  revertAlt: true 使用后从变体切回本体
   */
  const CHARACTERS = [
    {
      id: 'vampire',
      name: '夜蔷薇',
      alias: '吸血鬼',
      title: '月下蔷薇',
      glyph: '血',
      portrait: 'assets/characters/vampire_full.png',
      avatar: 'assets/characters/vampire_avatar.png',
      color: '#d84f74',
      colorSoft: '#f8e0e7',
      colorDeep: '#8e2f4d',
      element: '月 / 血',
      difficulty: '血痕 · 续航',
      quote: '“别紧张，我只是想借一点月光——和你的血。”',
      lore: '古老血族的末裔，在月下经营着一座只招待亡者的蔷薇庭园。她喜欢优雅的猎物，也喜欢在最后一刻把猎物的生命据为己有。',
      stats: { hp: 200 },
      passive: {
        type: 'bloodFeast',
        name: '血裔之宴',
        descHtml: '每层【血痕】在回合结束后对目标造成 <span class="num">1</span> 点伤害，可无限叠加，回合结束后保留。每层【血印】使终结技的回血效果提高 <span class="num">50%</span>，【血印】最多 <span class="num">3</span> 层。',
        short: '血痕回合末持续伤害 · 血印强化终结技回血'
      },
      marks: [
        {
          id: 'scar',
          name: '血痕',
          glyph: '痕',
          target: 'enemy',
          max: 999,
          unlimited: true,
          color: '#d84f74',
          descHtml: '留在猎物身上的血色裂痕，可无限叠加。每层在回合结束后造成 <span class="num">1</span> 点伤害；回合结束后保留。',
          roundEnd: { damage: 1 }
        },
        {
          id: 'bloodprint',
          name: '血印',
          glyph: '印',
          target: 'enemy',
          max: 3,
          color: '#a13d5b',
          descHtml: '刻在猎物身上的血之印记，最多 <span class="num">3</span> 层。终结技会引爆全部血印，每层使终结技回血提高 <span class="num">50%</span>。'
        }
      ],
      skills: [
        {
          id: 'vampire_blood_kiss',
          slot: 'normal',
          type: 'normal',
          name: '血吻',
          cost: 3,
          damage: 4,
          applyMarks: [{ id: 'scar', count: 1 }],
          brief: '4 伤害 · 血痕 +1',
          descHtml: '覆着血色的轻轻一吻。消耗 <span class="num">3</span> 点，造成 <span class="num">4</span> 点伤害，并为敌人叠加 <span class="num">1</span> 层【血痕】。'
        },
        {
          id: 'vampire_crimson_waltz',
          slot: 'enhanced',
          type: 'enhanced',
          name: '猩红圆舞',
          cost: 5,
          damage: 6,
          heal: 4,
          applyMarks: [{ id: 'bloodprint', count: 1 }],
          brief: '6 伤害 · 回复 4 · 血印 +1',
          descHtml: '踏着猩红的节拍旋身斩出。消耗 <span class="num">5</span> 点，造成 <span class="num">6</span> 点伤害，回复 <span class="num">4</span> 点生命，并为敌人叠加 <span class="num">1</span> 层【血印】。'
        },
        {
          id: 'vampire_blood_moon',
          slot: 'ultimate',
          type: 'ultimate',
          name: '血月葬歌',
          cost: 8,
          cd: 1,
          damage: 12,
          heal: 8,
          healPerTargetMark: { id: 'bloodprint', pct: 0.5 },
          consumeTargetMarks: [{ id: 'bloodprint' }],
          brief: '12 伤害 · 回复 8 · 引爆血印',
          descHtml: '唤来一轮血月。消耗 <span class="num">8</span> 点，造成 <span class="num">12</span> 点伤害并回复 <span class="num">8</span> 点生命；引爆全部【血印】，每层【血印】使本次回血提高 <span class="num">50%</span>。使用后冷却 <span class="num">1</span> 回合。'
        }
      ]
    },
    {
      id: 'shadow',
      name: '暗影大人',
      alias: '影之实力者',
      title: 'I AM ATOMIC',
      glyph: '影',
      portrait: 'assets/characters/shadow_full.png',
      avatar: 'assets/characters/shadow_avatar.png',
      avatarFilter: 'brightness(1.38) contrast(1.08) saturate(1.05)',
      color: '#7768e8',
      colorSoft: '#e8e4ff',
      colorDeep: '#44338f',
      element: '影 / 核',
      difficulty: '七影 · 累积',
      quote: '“我只是一个路过的影之实力者，给我记好了。”',
      lore: '白天是看似普通的学生，夜里则扮演暗中守护世界的秘密强者。为了演好这场中二又浪漫的戏，他练就了一击定胜负的可怕爆发。',
      stats: { hp: 170 },
      passive: {
        type: 'sevenShadows',
        name: '影之实力者',
        descHtml: '【七影】最多 <span class="num">7</span> 层，每层在回合结束后对敌方造成 <span class="num">3</span> 点伤害，并为自身回复 <span class="num">2</span> 点生命，回合结束后保留。每回合开始时若格子点数达到 <span class="num">7</span> 点，获得 <span class="num">1</span> 层【金币】；自身受到伤害时消耗 <span class="num">1</span> 层【金币】，使自身造成伤害的技能永久 <span class="num">+1</span>（整场战斗可叠加）；强化技「七影凝形」不造成伤害，金币与一切增伤对其无效。',
        short: '七影回合末伤害/回复 · 金币累积增伤（强化技无效）'
      },
      marks: [
        {
          id: 'seven',
          name: '七影',
          glyph: '影',
          target: 'self',
          max: 7,
          color: '#7768e8',
          descHtml: '暗影身后的七道虚影，最多 <span class="num">7</span> 层。每层在回合结束后对敌方造成 <span class="num">3</span> 点伤害，并为自身回复 <span class="num">2</span> 点生命。',
          roundEnd: { damage: 3, heal: 2 }
        },
        {
          id: 'coin',
          name: '金币',
          glyph: '币',
          target: 'self',
          max: 999,
          unlimited: true,
          color: '#c9a227',
          descHtml: '当格子点数达到 <span class="num">7</span> 点及以上时获得 <span class="num">1</span> 层。自身受到伤害时消耗 <span class="num">1</span> 层，使自身造成伤害的技能永久 <span class="num">+1</span>（整场可叠加）；强化技「七影凝形」不造成伤害，金币与一切增伤对其无效。',
          gainAtPoints: { min: 7, count: 1 },
          onTakingDamage: { consume: 1, skillDamage: 1 }
        }
      ],
      skills: [
        {
          id: 'shadow_flash',
          slot: 'normal',
          type: 'normal',
          name: '暗影一闪',
          cost: 3,
          damage: 5,
          brief: '5 伤害',
          descHtml: '自阴影中递出一闪。消耗 <span class="num">3</span> 点，造成 <span class="num">5</span> 点伤害。'
        },
        {
          id: 'shadow_silent_execution',
          slot: 'enhanced',
          type: 'enhanced',
          name: '七影凝形',
          cost: 8,
          noDamage: true,
          applyMarks: [{ id: 'seven', count: 1 }],
          brief: '获得 1 层七影（不造成伤害）',
          descHtml: '于无声处唤出虚影。消耗 <span class="num">8</span> 点，自身获得 <span class="num">1</span> 层【七影】，<b>不造成任何伤害</b>；金币与一切增伤效果对其无效。'
        },
        {
          id: 'shadow_atomic',
          slot: 'ultimate',
          type: 'ultimate',
          name: 'I AM ATOMIC',
          cost: 8,
          cd: 2,
          damage: 12,
          critChance: 0.30,
          critDamage: 24,
          brief: '12 伤害 · 30% 暴击 24',
          descHtml: '将全部魔力压缩于剑尖。消耗 <span class="num">8</span> 点，造成 <span class="num">12</span> 点伤害；有 <span class="num">30%</span> 概率触发暴击，造成 <span class="num">24</span> 点伤害。使用后冷却 <span class="num">2</span> 回合。'
        }
      ]
    },
    {
      id: 'naruto',
      name: '漩涡鸣人',
      alias: '忍者',
      title: '不灭的火之意志',
      glyph: '旋',
      portrait: 'assets/characters/naruto_full.png',
      avatar: 'assets/characters/naruto_avatar.png',
      color: '#ee9137',
      colorSoft: '#fde7cb',
      colorDeep: '#b55d12',
      element: '风 / 火',
      difficulty: '查克拉 · 分身',
      quote: '“我从来不会在规则里认输，更不会在自己这里认输！”',
      lore: '木叶的吊车尾忍者，体内封印着九尾。越是被逼入绝境，他越能爆发出惊人的查克拉与意志。',
      stats: { hp: 240 },
      passive: {
        type: 'substitution',
        name: '替身之术',
        descHtml: '整场战斗仅触发一次：受到致命伤害时发动【替身】，免疫该次伤害，且当前回合不再受到任何伤害。',
        short: '整场一次 · 致命伤害免疫并当回合免伤'
      },
      marks: [
        {
          id: 'chakra',
          name: '查克拉',
          glyph: '查',
          target: 'self',
          max: 999,
          unlimited: true,
          color: '#e9a23f',
          descHtml: '鸣人体内积蓄的查克拉，无上限。强化技需要 <span class="num">3</span> 层，终结技会消耗全部查克拉。',
          startingValue: 0
        }
      ],
      skills: [
        {
          id: 'naruto_combo_kick',
          slot: 'normal',
          type: 'normal',
          name: '体术·连踢',
          cost: 3,
          damage: 5,
          applyMarks: [{ id: 'chakra', count: 2 }],
          brief: '5 伤害 · 查克拉 +2',
          descHtml: '连续踢击。消耗 <span class="num">3</span> 点，造成 <span class="num">5</span> 点伤害，并获得 <span class="num">2</span> 层【查克拉】。'
        },
        {
          id: 'naruto_shadow_clone',
          slot: 'enhanced',
          type: 'enhanced',
          name: '影分身之术',
          cost: 'all',
          chakraCost: 3,
          clones: { perPoints: 1, min: 2, max: 5 },
          brief: '全部点数 + 3 查克拉 · 分身群袭',
          descHtml: '消耗全部行动点与 <span class="num">3</span> 层【查克拉】，生成（全部点数）个影分身；每个分身对敌方随机造成 <span class="num">2~5</span> 点伤害（攻击后分身消失）。'
        },
        {
          id: 'naruto_rasenshuriken',
          slot: 'ultimate',
          type: 'ultimate',
          name: '风遁·螺旋手里剑',
          cost: 8,
          cd: 2,
          spendAllMarks: ['chakra'],
          damage: 10,
          damagePerSpentMark: { id: 'chakra', ratio: 2 },
          brief: '8 点 + 全部查克拉 · 10 + 2×查克拉伤害',
          descHtml: '消耗 <span class="num">8</span> 点与全部【查克拉】，召唤【九尾】，对敌方造成（<span class="num">10</span> + 查克拉层数 × <span class="num">2</span>）点伤害。使用后冷却 <span class="num">2</span> 回合。'
        }
      ]
    },
    {
      id: 'wanqing',
      name: '挽昼',
      alias: '三面一体',
      title: '长日终尽',
      glyph: '昼',
      portrait: 'assets/characters/wanqing_full.png',
      avatar: 'assets/characters/wanqing_avatar.png',
      color: '#6e74d8',
      colorSoft: '#e4e3fb',
      colorDeep: '#3e4397',
      element: '燎源 / 昼',
      difficulty: '愿火 · 旗令',
      quote: '“「挽昼」——这个名字是世界的期许，也是我们三人并肩的承诺。”',
      lore: '初代虚狩之一，玛瑟尔集团时任首席执行官，也是邦布的发明者。林德薇恩、艾尔妲、德蕾琪娜三位一体，在长日将尽的战场上共同点亮燎源。',
      stats: { hp: 210 },
      passive: {
        type: 'threeInOne',
        name: '三面一体',
        descHtml: '【愿火】最多 <span class="num">3</span> 层，叠满时普通技能变为【普通技能·改】，使用后变回普通技能。【旗令】最多 <span class="num">3</span> 层，存在时强化技消耗 <span class="num">1</span> 层使本次伤害翻倍（+100%）；终结技后消耗 <span class="num">1</span> 层，使终结技变为【终结技·改】，使用后变回。【烬痕】最多 <span class="num">3</span> 层，被强化技/终结技/终结技·改消耗，每层额外造成 <span class="num">2</span> 点伤害。',
        short: '愿火进阶普攻 · 旗令强化技能 · 烬痕引爆'
      },
      marks: [
        {
          id: 'ember',
          name: '烬痕',
          glyph: '烬',
          target: 'enemy',
          max: 3,
          color: '#c98236',
          descHtml: '挽昼留在目标身上的烬痕，最多 <span class="num">3</span> 层。强化技、终结技、终结技·改会消耗全部烬痕，每层额外造成 <span class="num">2</span> 点伤害。'
        },
        {
          id: 'wish',
          name: '愿火',
          glyph: '愿',
          target: 'self',
          max: 3,
          color: '#6e74d8',
          descHtml: '三位一体共同点燃的愿火，最多 <span class="num">3</span> 层。叠满时普通技能变为【普通技能·改】。'
        },
        {
          id: 'banner',
          name: '旗令',
          glyph: '旗',
          target: 'self',
          max: 3,
          color: '#3e4397',
          descHtml: '挽昼的军旗号令，最多 <span class="num">3</span> 层。强化技消耗 <span class="num">1</span> 层使本次伤害翻倍；终结技后消耗 <span class="num">1</span> 层使终结技变为【终结技·改】。'
        }
      ],
      skills: [
        {
          id: 'wanqing_flag',
          slot: 'normal',
          type: 'normal',
          name: '执旌·聚锋',
          cost: 3,
          damage: 5,
          applyMarks: [{ id: 'ember', count: 1 }, { id: 'wish', count: 1 }],
          brief: '5 伤害 · 烬痕 +1 · 愿火 +1',
          descHtml: '林德薇恩挥旗聚锋。消耗 <span class="num">3</span> 点，造成 <span class="num">5</span> 点伤害；给敌人叠加 <span class="num">1</span> 层【烬痕】，自身获得 <span class="num">1</span> 层【愿火】。'
        },
        {
          id: 'wanqing_flag_alt',
          slot: 'normal',
          type: 'normal',
          variant: true,
          variantOf: 'wanqing_flag',
          name: '聚锋·燎原',
          cost: 0,
          damage: 13,
          consumeSelfMarks: ['wish'],
          applyMarks: [{ id: 'banner', count: 2 }],
          brief: '不耗点 · 13 伤害 · 旗令 +2',
          descHtml: '【普通技能·改】不消耗行动点；消耗自身全部【愿火】，造成 <span class="num">13</span> 点伤害，并为自身叠加 <span class="num">2</span> 层【旗令】。使用后变回普通技能。'
        },
        {
          id: 'wanqing_torch',
          slot: 'enhanced',
          type: 'enhanced',
          name: '燃灯·永昼之炬',
          cost: 5,
          damage: 7,
          consumeTargetMarks: [{ id: 'ember', perStack: 2 }],
          flagMultiplier: { id: 'banner', consume: 1, multiplier: 2 },
          brief: '7 伤害 · 引爆烬痕 · 旗令增伤',
          descHtml: '艾尔妲点燃永昼之炬。消耗 <span class="num">5</span> 点，造成 <span class="num">7</span> 点伤害；消耗目标全部【烬痕】，每层额外造成 <span class="num">2</span> 点伤害；若自身拥有【旗令】，消耗 <span class="num">1</span> 层使本次伤害提高 <span class="num">100%</span>。'
        },
        {
          id: 'wanqing_rebirth',
          slot: 'ultimate',
          type: 'ultimate',
          name: '此愿，重塑万象',
          cost: 8,
          cd: 2,
          damage: 12,
          consumeTargetMarks: [{ id: 'ember', perStack: 2 }],
          switchAlt: { id: 'banner', consume: 1, altId: 'wanqing_rebirth_alt' },
          brief: '12 伤害 · 引爆烬痕 · 终结技进阶',
          descHtml: '三人并肩，令万象重塑。消耗 <span class="num">8</span> 点，造成 <span class="num">12</span> 点伤害；消耗目标全部【烬痕】，每层额外造成 <span class="num">2</span> 点伤害；若自身拥有【旗令】，消耗 <span class="num">1</span> 层，终结技变为【终结技·改】。使用后冷却 <span class="num">2</span> 回合。'
        },
        {
          id: 'wanqing_rebirth_alt',
          slot: 'ultimate',
          type: 'ultimate',
          variant: true,
          variantOf: 'wanqing_rebirth',
          name: '万象归烬',
          cost: 0,
          damage: 17,
          consumeTargetMarks: [{ id: 'ember', perStack: 2 }],
          revertAlt: true,
          brief: '不耗点 · 17 伤害 · 引爆烬痕 · 无冷却',
          descHtml: '【终结技·改】不消耗行动点，造成 <span class="num">17</span> 点伤害；消耗目标全部【烬痕】，每层额外造成 <span class="num">2</span> 点伤害。无冷却，使用后变回【终结技】。'
        }
      ]
    },
    {
      id: 'kurumi',
      name: '时崎狂三',
      alias: '梦魇',
      title: '刻刻帝',
      glyph: '时',
      portrait: 'assets/characters/kurumi_full.png',
      avatar: 'assets/characters/kurumi_avatar.png',
      color: '#b43b4d',
      colorSoft: '#f4dfe2',
      colorDeep: '#6d1e2b',
      element: '时 / 影',
      difficulty: '时之弹 · 免死',
      quote: '“「精灵」？不，我是……时崎狂三。请多指教。”',
      lore: '出现在来禅高中的神秘转学生，左眼是时钟，右眼是绯红。她以刻刻帝操纵时间，收集时间、玩弄时间，也在时间的尽头等待某个答案。',
      stats: { hp: 225 },
      passive: {
        type: 'timeBullet',
        name: '刻刻帝',
        descHtml: '【时之弹】最多 <span class="num">12</span> 层。达到 <span class="num">12</span> 层后再获得标记时不再叠加，并自动发动【终结技】（伤害减半，无需冷却）。拥有至少 <span class="num">1</span> 层【时之弹】时，受到致命伤害会消耗全部层数并免疫该次伤害，按消耗层数获得对应效果：<br><b>1</b> 下回合必定先手；<b>2</b> 敌人下回合点数变为 1；<b>3</b> 立刻获得等同于下回合的点数；<b>4</b> 回复 8 点生命；<b>5</b> 立刻获得等同于敌人下回合的点数；<b>6</b> 回复 20% 最大生命；<b>7</b> 敌人自动结束本回合且下回合无法行动；<b>8</b> 【时之弹】获取数量翻倍；<b>9</b> 回复 30% 最大生命；<b>10</b> 获得等同于本回合的点数；<b>11</b> 本回合不再受到伤害、下回合点数翻倍；<b>12</b> 回复 50% 最大生命。免疫致命伤害的免死机制<b>整场战斗仅触发一次</b>；<b>11</b> 层效果的“本回合不再受到伤害”是该次免死附带的余韵，不是第二次免死。',
        short: '时之弹满 12 自动终结技 · 致命伤害消耗全部层数免死（整场一次）并触发效果'
      },
      marks: [
        {
          id: 'clockbullet',
          name: '时之弹',
          glyph: '弹',
          target: 'self',
          max: 12,
          color: '#b43b4d',
          descHtml: '刻刻帝装填的时间子弹，最多 <span class="num">12</span> 层。达到 12 层后再获得标记会触发自动终结技；受到致命伤害时消耗全部层数免死（与被动【刻刻帝】为同一机制，整场仅触发一次），并按层数触发对应效果。'
        }
      ],
      skills: [
        {
          id: 'kurumi_first_bullet',
          slot: 'normal',
          type: 'normal',
          name: '一之弹·刻刻帝',
          cost: 3,
          damage: 7,
          applyMarks: [{ id: 'clockbullet', count: 1 }],
          brief: '7 伤害 · 时之弹 +1',
          descHtml: '刻刻帝的一之弹加速时间。消耗 <span class="num">3</span> 点，造成 <span class="num">7</span> 点伤害，自身获得 <span class="num">1</span> 层【时之弹】。'
        },
        {
          id: 'kurumi_seventh_bullet',
          slot: 'enhanced',
          type: 'enhanced',
          name: '七之弹·时停',
          cost: 5,
          heal: 8,
          applyMarks: [{ id: 'clockbullet', count: 4 }],
          brief: '回复 8 · 时之弹 +4',
          descHtml: '以七之弹短暂冻结时间。消耗 <span class="num">5</span> 点，回复 <span class="num">8</span> 点生命，自身获得 <span class="num">4</span> 层【时之弹】。'
        },
        {
          id: 'kurumi_twelfth_bullet',
          slot: 'ultimate',
          type: 'ultimate',
          name: '十二之弹·刻刻帝',
          cost: 0,
          cd: 2,
          requires: [{ id: 'clockbullet', count: 12 }],
          spendMarks: [{ id: 'clockbullet', count: 12 }],
          damage: 30,
          brief: '不耗点 · 12 时之弹 · 30 伤害',
          descHtml: '十二之弹贯穿时间。不消耗行动点，消耗 <span class="num">12</span> 层【时之弹】，造成 <span class="num">30</span> 点伤害。使用后冷却 <span class="num">2</span> 回合。'
        }
      ]
    },
    {
      id: 'yeshunguang',
      name: '叶瞬光',
      alias: '虚狩',
      title: '青溟司命',
      glyph: '光',
      portrait: 'assets/characters/yeshunguang_full.png',
      avatar: 'assets/characters/yeshunguang_avatar.png',
      color: '#3f8f86',
      colorSoft: '#dff4f0',
      colorDeep: '#225f5a',
      element: '凛刃 / 青溟',
      difficulty: '剑势 · 明心境',
      quote: '“那是令我流连忘返的梦。”',
      lore: '云岿山至宝青溟剑的剑主，天资卓绝的少女，被授予“虚狩·青溟司命”之名。她背负着青溟剑的秘密与代价，独自承受恐惧与孤独，内心却依然相信人性的美好。',
      stats: { hp: 220 },
      passive: {
        type: 'mindState',
        name: '照破无明',
        descHtml: '【剑势】上限 <span class="num">9</span> 层，每使用 <span class="num">3</span> 次【普通技能】获得 <span class="num">1</span> 层；【明心境】期间不再增加（【明心境·分水行】不计入）。<br>当【剑势】达到 <span class="num">6</span> 层时，长按【普通技能】<span class="num">1.5</span> 秒，展开【以太帷幕·决裁】并进入【明心境】：消耗 <span class="num">6</span> 层【剑势】与 <span class="num">10%</span> 当前生命（向上取整，至少保留 <span class="num">1</span> 点生命），造成 <span class="num">6</span> 点伤害，并获得 <span class="num">6</span> 层【青溟剑势】。<br>【明心境】最多持续 <span class="num">6</span> 回合（从进入的当前回合算起）：普通技能变为【明心境·分水行】，强化技能变为【明心境·飞光】，且无法使用终结技；【青溟剑势】耗尽时提前结束。<br>在【明心境】中受到敌方技能攻击时，可消耗 <span class="num">1</span> 层【青溟剑势】格挡并反击 <span class="num">3</span> 点伤害：<span class="num">12</span> 点及以下伤害完全免疫；<span class="num">12</span> 点以上伤害减免 <span class="num">50%</span>（向上取整）。<br>通过【逐云惊霆】进入【明心境】时，终结技变为【斩妄开天】；若直到明心境结束仍未使用，将自动发动【斩妄开天】，伤害降为 <span class="num">12</span> 点（此自动版本不再受增伤/签运影响）。<br>通过长按【普通技能】进入【明心境】时，状态结束后自动对敌方造成 <span class="num">10</span> 点伤害。',
        short: '照破无明 · 剑势积层 · 明心境 · 青溟格挡反击'
      },
      marks: [
        {
          id: 'sword',
          name: '剑势',
          glyph: '势',
          target: 'self',
          max: 9,
          color: '#4b9b8d',
          descHtml: '叶瞬光蓄积的剑势，最多 <span class="num">9</span> 层。每使用 <span class="num">3</span> 次普通技能获得 <span class="num">1</span> 层（【明心境】期间不增加）。达到 <span class="num">6</span> 层后可长按普通技能 <span class="num">1.5</span> 秒进入【明心境】，消耗 <span class="num">6</span> 层。',
          startingValue: 0
        },
        {
          id: 'qingming',
          name: '青溟剑势',
          glyph: '溟',
          target: 'self',
          max: 6,
          color: '#3f7fb8',
          descHtml: '青溟剑的剑势，最多 <span class="num">6</span> 层。进入【明心境】时获得 <span class="num">6</span> 层；格挡或【明心境·飞光】消耗 <span class="num">1</span> 层；【斩妄开天】消耗全部，每层额外造成 <span class="num">6</span> 点伤害；耗尽时提前结束【明心境】。<br>深渊/绝境中：【斩妄开天】的这部分青溟额外伤害不参与渊主的星核吸收与噬能，单独结算，但仍计入每回合承伤上限。',
          startingValue: 0
        }
      ],
      skills: [
        {
          id: 'yeshunguang_normal',
          slot: 'normal',
          type: 'normal',
          name: '快剑',
          cost: 1,
          damage: 2,
          brief: '1 点 · 2 伤害',
          descHtml: '向前方进行至多四段斩击。消耗 <span class="num">1</span> 点，造成 <span class="num">2</span> 点伤害；每使用 <span class="num">3</span> 次普通技能，获得 <span class="num">1</span> 层【剑势】。'
        },
        {
          id: 'yeshunguang_normal_alt',
          slot: 'normal',
          type: 'normal',
          variant: true,
          variantOf: 'yeshunguang_normal',
          name: '明心境·分水行',
          cost: 0,
          damage: 8,
          oncePerTurn: true,
          noEscalation: true,
          brief: '不耗点 · 8 伤害 · 每回合一次',
          descHtml: '在【明心境】状态下踏地挥剑，向前方进行至多三段斩击。不消耗行动点，造成 <span class="num">8</span> 点伤害；每回合最多使用 <span class="num">1</span> 次。'
        },
        {
          id: 'yeshunguang_enhanced',
          slot: 'enhanced',
          type: 'enhanced',
          name: '定风波',
          cost: 5,
          damage: 6,
          applyMarks: [{ id: 'sword', count: 1 }],
          brief: '5 点 · 6 伤害 · 剑势 +1',
          descHtml: '凝神定势，引剑斩出。消耗 <span class="num">5</span> 点，造成 <span class="num">6</span> 点伤害，自身获得 <span class="num">1</span> 层【剑势】。'
        },
        {
          id: 'yeshunguang_enhanced_alt',
          slot: 'enhanced',
          type: 'enhanced',
          variant: true,
          variantOf: 'yeshunguang_enhanced',
          name: '明心境·飞光',
          cost: 0,
          damage: 6,
          noEscalation: true,
          requires: [{ id: 'qingming', count: 1 }],
          spendMarks: [{ id: 'qingming', count: 1 }],
          brief: '不耗点 · 6 伤害 · 消耗1层青溟剑势',
          descHtml: '在【明心境】中引【青溟剑势】化光斩出。不消耗行动点，消耗 <span class="num">1</span> 层【青溟剑势】，造成 <span class="num">6</span> 点伤害；可连续使用，直至青溟剑势耗尽。'
        },
        {
          id: 'yeshunguang_ultimate',
          slot: 'ultimate',
          type: 'ultimate',
          name: '逐云惊霆',
          cost: 10,
          cd: 3,
          damage: 12,
          selfHpCostPct: 0.15,
          enterMind: true,
          brief: '10 点 · 当前生命15% · 12 伤害 · 进入明心境 · 冷却3',
          descHtml: '召唤剑阵，展开【以太帷幕·决裁】并进入【明心境】。消耗 <span class="num">10</span> 点与 <span class="num">15%</span> 当前生命（向上取整，至少保留 <span class="num">1</span> 点生命），造成 <span class="num">12</span> 点伤害，获得 <span class="num">6</span> 层【青溟剑势】；终结技变为【终结技·改】。使用后冷却 <span class="num">3</span> 回合（从下回合算起）。【明心境】期间无法再次使用终结技。'
        },
        {
          id: 'yeshunguang_ultimate_alt',
          slot: 'ultimate',
          type: 'ultimate',
          variant: true,
          variantOf: 'yeshunguang_ultimate',
          name: '斩妄开天',
          cost: 0,
          damage: 24,
          noEscalation: true,
          requires: [{ id: 'qingming', count: 1 }],
          spendAllMarks: ['qingming'],
          damagePerSpentMark: { id: 'qingming', ratio: 6 },
          endMind: true,
          brief: '不耗点 · 24 伤害 + 每层青溟+6 · 结束明心境',
          descHtml: '在【明心境】中召唤巨剑斩落。不消耗行动点，造成 <span class="num">24</span> 点伤害，消耗全部【青溟剑势】，每层额外造成 <span class="num">6</span> 点伤害；使用后退出【明心境】并关闭【以太帷幕·决裁】。<br>深渊/绝境中：青溟剑势的额外伤害不参与星核吸收与噬能，单独结算，但仍计入每回合承伤上限。'
        }
      ]
    }
  ];

  /**
   * 深渊 BOSS：噬星渊主。不进入普通角色池/选角，只用于深渊挑战。
   * 设计要点（经 6 名角色模拟验证，满星率均 >= 30%，得分条件保持 1200）：
   * - 生命固定 400；
   * - 无回合上限；每打完 25 回合且双方存活，就再次随机分配 25 格路线（双方）。
   * - 每组 25 格内，格子越靠后，大点数的权重越高（ROUTE_LATE_BIAS=1）；前 25 格在战斗前一次性随机完成并显示。
   * - 星核稳固：每回合最多受到 62 点伤害（超出部分被吸收），跨回合不累计；
   * - 星核吸收：每次技能行动最多造成 24 点伤害（单次行动超出部分被吸收）；
   * - 噬能：不消耗行动点（0 费）的技能伤害降低 55%；
   * - 噬击：渊主的所有攻击无法被格挡或反击。
   * - 前 10 回合「渊核裸露」：玩家对其造成的技能伤害 +120%；
   * - 第 11 回合起「核心闭合/暴走」：不再易伤，自身造成的伤害 +50%；
   * - 技能：蚀星爪 3费8伤+星蚀；暗潮噬 5费12伤+引爆星蚀(每层+2)；万渊归寂 9费18伤+引爆星蚀(每层+3)，冷却2；
   * - 【星蚀】由普通技叠加，强化技/终结技引爆（每层 +2 / +3）；
   * - BOSS 不获得混沌，只使用普通/强化/终结技。
   */
  const ABYSS_BOSS = {
    id: 'abyss_boss',
    name: '噬星渊主',
    alias: '深渊',
    title: '渊核之主',
    glyph: '渊',
    color: '#6b4c9a',
    colorSoft: '#ece4f7',
    colorDeep: '#2f2350',
    element: '深渊',
    difficulty: '400 生命 · 10 回合输出窗口',
    quote: '“星辰坠入深渊，连回声也被吞没。”',
    lore: '沉眠于六道签途尽头的巨大造物，以坠落的星辰为食。它的核心在最初十个回合裸露在外；一旦核心闭合，渊主便会带着暴走的暗潮碾碎来者。',
    stats: { hp: 400 },
    passive: {
      type: 'abyssBoss',
      name: '渊核裸露',
      descHtml: '战斗开始后的前 <span class="num">10</span> 回合，渊主的核心裸露在外：你对其造成的技能伤害提高 <span class="num">120%</span>（固定伤害不额外乘算）。<br>第 <span class="num">11</span> 回合起，核心闭合：不再易伤，渊主进入【暴走】，造成的伤害提高 <span class="num">50%</span>，持续到战斗结束。<br><b>星核稳固</b>：每回合最多受到 <span class="num">62</span> 点伤害，超出的伤害被渊核吸收（跨回合不累计）。<br><b>星核吸收</b>：每次技能行动最多造成 <span class="num">24</span> 点伤害，单次行动的溢出伤害被吸收（先按此上限截断）；<br><b>噬能</b>：不消耗行动点（0 费）的技能，其伤害降低 <span class="num">60%</span>（在星核吸收之后结算）。<br><b>噬击</b>：渊主的所有攻击都无法被格挡或反击。<br>渊主不会获得混沌值，也不会受到任何混沌效果影响。',
      short: '前10回合易伤 · 第11回合起暴走 · 星核稳固62/回合 · 星核吸收24/行动 · 噬能克0费 · 攻击不可格挡'
    },
    marks: [
      {
        id: 'abyss_star',
        name: '星蚀',
        glyph: '蚀',
        target: 'enemy',
        max: 3,
        color: '#9a6bd8',
        descHtml: '渊主留在目标身上的星蚀，最多 <span class="num">3</span> 层。渊主的强化技【暗潮噬】与终结技【万渊归寂】会消耗全部星蚀，每层分别额外造成 <span class="num">2</span> / <span class="num">3</span> 点伤害。',
        startingValue: 0
      }
    ],
    skills: [
      {
        id: 'abyss_claw',
        slot: 'normal',
        type: 'normal',
        name: '蚀星爪',
        cost: 3,
        damage: 8,
        unblockable: true,
        applyMarks: [{ id: 'abyss_star', count: 1 }],
        brief: '3 点 · 8 伤害 · 星蚀 +1',
        descHtml: '向前方挥出蚀星之爪。消耗 <span class="num">3</span> 点，造成 <span class="num">8</span> 点伤害，并在目标身上留下 <span class="num">1</span> 层【星蚀】。'
      },
      {
        id: 'abyss_tide',
        slot: 'enhanced',
        type: 'enhanced',
        name: '暗潮噬',
        cost: 5,
        damage: 12,
        unblockable: true,
        consumeTargetMarks: [{ id: 'abyss_star', perStack: 2 }],
        brief: '5 点 · 12 伤害 · 引爆星蚀（每层+2）',
        descHtml: '引暗潮吞噬目标。消耗 <span class="num">5</span> 点，造成 <span class="num">12</span> 点伤害，消耗目标全部【星蚀】，每层额外造成 <span class="num">2</span> 点伤害。'
      },
      {
        id: 'abyss_ruin',
        slot: 'ultimate',
        type: 'ultimate',
        name: '万渊归寂',
        cost: 9,
        damage: 18,
        unblockable: true,
        cd: 2,
        consumeTargetMarks: [{ id: 'abyss_star', perStack: 3 }],
        brief: '9 点 · 18 伤害 · 引爆星蚀（每层+3）· 冷却2',
        descHtml: '深渊之门洞开，万籁归于寂灭。消耗 <span class="num">9</span> 点，造成 <span class="num">18</span> 点伤害，消耗目标全部【星蚀】，每层额外造成 <span class="num">3</span> 点伤害；冷却 <span class="num">2</span> 回合（从下回合算起）。'
      }
    ]
  };

  /** 绝境 BOSS：同一渊主，生命固定 1000；机制/数值可独立于深渊普通模式调整（不写角色名/角色专属状态）。 */
  const ABYSS_HARD_BOSS = JSON.parse(JSON.stringify(ABYSS_BOSS));
  ABYSS_HARD_BOSS.stats.hp = 1000;
  ABYSS_HARD_BOSS.title = '绝境渊主';
  ABYSS_HARD_BOSS.difficulty = '1000 生命 · 50 回合上限';
  ABYSS_HARD_BOSS.passive.descHtml = '战斗开始后的前 <span class="num">10</span> 回合，渊主的核心裸露在外：你对其造成的技能伤害提高 <span class="num">150%</span>（固定伤害不额外乘算）。<br>第 <span class="num">11</span> 回合起，核心闭合：不再易伤，渊主进入【暴走】，造成的伤害提高 <span class="num">50%</span>，持续到战斗结束。<br><b>星核稳固</b>：每回合最多受到 <span class="num">110</span> 点伤害，超出的伤害被渊核吸收（跨回合不累计）。<br><b>星核吸收</b>：每次技能行动最多造成 <span class="num">24</span> 点伤害，单次行动的溢出伤害被吸收（先按此上限截断）；<br><b>噬能</b>：不消耗行动点（0 费）的技能，其伤害降低 <span class="num">55%</span>（在星核吸收之后结算）。<br><b>重击破绽</b>：消耗 <span class="num">8</span> 点及以上行动点的技能，本次伤害提高 <span class="num">20%</span>（在星核吸收之后结算）。<br><b>噬击</b>：渊主的所有攻击都无法被格挡或反击。<br>绝境中渊主生命固定 <span class="num">1000</span>，50 回合内未分出胜负则按当前得分结算；渊主不会获得混沌值，也不会受到任何混沌效果影响。';
  ABYSS_HARD_BOSS.passive.short = '绝境：HP1000 · 前10回合易伤+150% · 第11回合起暴走 · 星核稳固110/行动24 · 噬能 · 重击破绽 · 噬击';
  // 绝境专属技能数值：蚀星爪 10 / 暗潮噬 14 / 万渊归寂 20（普通深渊仍为 8 / 12 / 18）。
  ABYSS_HARD_BOSS.skills.forEach(function (sk) {
    if (sk.id === 'abyss_claw') {
      sk.damage = 10;
      sk.brief = '3 点 · 10 伤害 · 星蚀 +1';
      sk.descHtml = '向前方挥出蚀星之爪。消耗 <span class="num">3</span> 点，造成 <span class="num">10</span> 点伤害，并在目标身上留下 <span class="num">1</span> 层【星蚀】。';
    } else if (sk.id === 'abyss_tide') {
      sk.damage = 14;
      sk.brief = '5 点 · 14 伤害 · 引爆星蚀（每层+2）';
      sk.descHtml = '引暗潮吞噬目标。消耗 <span class="num">5</span> 点，造成 <span class="num">14</span> 点伤害，消耗目标全部【星蚀】，每层额外造成 <span class="num">2</span> 点伤害。';
    } else if (sk.id === 'abyss_ruin') {
      sk.damage = 20;
      sk.brief = '9 点 · 20 伤害 · 引爆星蚀（每层+3）· 冷却2';
      sk.descHtml = '深渊之门洞开，万籁归于寂灭。消耗 <span class="num">9</span> 点，造成 <span class="num">20</span> 点伤害，消耗目标全部【星蚀】，每层额外造成 <span class="num">3</span> 点伤害；冷却 <span class="num">2</span> 回合（从下回合算起）。';
    }
  });

  const SKILL_TYPE_LABEL = {
    normal: '普通技能',
    enhanced: '强化技能',
    ultimate: '终结技'
  };

  function getCharacter(id) {
    return CHARACTERS.find(function (c) { return c.id === id; }) || null;
  }

  function getTag(id) {
    return TAGS.find(function (t) { return t.id === id; }) || null;
  }

  function getChaosEffect(id) {
    return CHAOS_EFFECTS.find(function (e) { return e.id === id; }) || null;
  }

  return {
    VERSION: '2.3.10',
    ROUTE_COUNT: ROUTE_COUNT,
    ROUTE_LENGTH: ROUTE_LENGTH,
    CHAOS_THRESHOLD: CHAOS_THRESHOLD,
    ABYSS: ABYSS,
    ABYSS_HARD: ABYSS_HARD,
    ABYSS_BOSS: ABYSS_BOSS,
    ABYSS_HARD_BOSS: ABYSS_HARD_BOSS,
    ROUTE_NUMERALS: ROUTE_NUMERALS,
    ROUTE_NAMES: ROUTE_NAMES,
    TAGS: TAGS,
    CHAOS_EFFECTS: CHAOS_EFFECTS,
    CHARACTERS: CHARACTERS,
    SKILL_TYPE_LABEL: SKILL_TYPE_LABEL,
    getCharacter: getCharacter,
    getAbyssBoss: function () { return ABYSS_BOSS; },
    getAbyssHardBoss: function () { return ABYSS_HARD_BOSS; },
    getTag: getTag,
    getChaosEffect: getChaosEffect
  };
});
