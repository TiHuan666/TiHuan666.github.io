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
      effectHtml: '每个格子点数 <span class="num">+2</span>；最终攻击伤害 <span class="num">+30%</span>；混沌增益概率 <span class="num">+30%</span>（相对 50%）',
      short: '每格 +2 · 终伤 +30% · 混沌增益 +30%（相对）',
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
      effectHtml: '最终攻击伤害 <span class="num">+15%</span>；混沌增益概率 <span class="num">+10%</span>（相对 50%）',
      short: '终伤 +15% · 混沌增益 +10%（相对）',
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
      effectHtml: '受到的伤害 <span class="num">+10%</span>；混沌减益概率 <span class="num">+5%</span>（相对 50%）',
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
      effectHtml: '受到的伤害 <span class="num">+30%</span>；混沌减益概率 <span class="num">+10%</span>（相对 50%）',
      short: '受伤 +30% · 混沌减益 +10%（相对）',
      flavor: '墨云压城，亦可破局。'
    }
  ];

  /** 混沌效果：全部只作用于获得该效果的自己。 */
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
      id: 'b_atk',
      kind: 'buff',
      name: '战意',
      glyph: '战',
      descHtml: '攻击力提高 <span class="num">18%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'atkPct', value: 0.18, duration: 3 }
    },
    {
      id: 'b_crit',
      kind: 'buff',
      name: '锐目',
      glyph: '锐',
      descHtml: '暴击率提高 <span class="num">15%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'critRate', value: 15, duration: 3 }
    },
    {
      id: 'b_critdmg',
      kind: 'buff',
      name: '凶星',
      glyph: '星',
      descHtml: '暴击伤害提高 <span class="num">30%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'critDmg', value: 30, duration: 3 }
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
      id: 'b_lifesteal',
      kind: 'buff',
      name: '虹吸',
      glyph: '吸',
      descHtml: '吸血提高 <span class="num">12%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'lifesteal', value: 0.12, duration: 3 }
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
      id: 'b_next_damage',
      kind: 'buff',
      name: '蓄势',
      glyph: '蓄',
      descHtml: '下一次技能伤害提高 <span class="num">35%</span>。',
      effect: { type: 'nextDamage', value: 0.35 }
    },
    {
      id: 'b_next_cost',
      kind: 'buff',
      name: '巧手',
      glyph: '巧',
      descHtml: '下一次技能费用降低 <span class="num">2</span> 点（最低 1 点）。',
      effect: { type: 'nextCost', value: -2 }
    },
    {
      id: 'b_cleanse',
      kind: 'buff',
      name: '净化',
      glyph: '净',
      descHtml: '立即清除自身 1 个负面效果；若没有，则回复 <span class="num">8%</span> 最大生命。',
      effect: { type: 'cleanse' }
    },

    // ---------------- debuff 10 ----------------
    {
      id: 'd_atk',
      kind: 'debuff',
      name: '衰弱',
      glyph: '弱',
      descHtml: '攻击力降低 <span class="num">18%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'atkPct', value: -0.18, duration: 3 }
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
      id: 'd_crit',
      kind: 'debuff',
      name: '迟滞',
      glyph: '迟',
      descHtml: '暴击率降低 <span class="num">12%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'critRate', value: -12, duration: 3 }
    },
    {
      id: 'd_critdmg',
      kind: 'debuff',
      name: '钝锋',
      glyph: '钝',
      descHtml: '暴击伤害降低 <span class="num">25%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'critDmg', value: -25, duration: 3 }
    },
    {
      id: 'd_heal',
      kind: 'debuff',
      name: '断疗',
      glyph: '断',
      descHtml: '受到的治疗效果降低 <span class="num">40%</span>，持续 3 回合。',
      effect: { type: 'stat', stat: 'healing', value: -0.40, duration: 3 }
    },
    {
      id: 'd_next_damage',
      kind: 'debuff',
      name: '乱心',
      glyph: '乱',
      descHtml: '下一次技能伤害降低 <span class="num">30%</span>。',
      effect: { type: 'nextDamage', value: -0.30 }
    },
    {
      id: 'd_next_cost',
      kind: 'debuff',
      name: '重负',
      glyph: '重',
      descHtml: '下一次技能费用提高 <span class="num">2</span> 点。',
      effect: { type: 'nextCost', value: 2 }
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
      id: 'd_weak',
      kind: 'debuff',
      name: '失衡',
      glyph: '衡',
      descHtml: '攻击力降低 <span class="num">10%</span>，受到的伤害提高 <span class="num">10%</span>，持续 2 回合。',
      effect: { type: 'stat', stat: 'mixed', value: 0.10, duration: 2 }
    }
  ];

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
      difficulty: '续航 · 血印',
      quote: '“别紧张，我只是想借一点月光——和你的血。”',
      lore: '古老血族的末裔，在月下经营着一座只招待亡者的蔷薇庭园。她喜欢优雅的猎物，也喜欢在最后一刻把猎物的生命据为己有。',
      stats: { hp: 305, atk: 19, critRate: 10, critDmg: 50 },
      passive: {
        type: 'lifesteal',
        value: 0.03,
        name: '血之飨宴',
        descHtml: '每次造成伤害后，额外回复本次实际伤害的 <span class="num">3%</span> 生命。',
        short: '造成伤害时额外吸血 3%'
      },
      marks: [
        {
          id: 'blood',
          name: '血印',
          glyph: '血',
          target: 'enemy',
          max: 3,
          color: '#d84f74',
          descHtml: '笼罩猎物的血色印记，最多 3 层。夜蔷薇的终结技会消耗全部血印，每层提高伤害并回复生命。'
        },
        {
          id: 'moon',
          name: '血月',
          glyph: '月',
          target: 'self',
          max: 1,
          color: '#a13d5b',
          descHtml: '自身积攒的血月之力。终结技会消耗血月，额外提高本次伤害。'
        }
      ],
      skills: [
        {
          id: 'vampire_blood_kiss',
          type: 'normal',
          name: '血吻',
          cost: 2,
          hits: [{ mult: 70 }],
          healPct: 12,
          applyMarks: [{ id: 'blood', count: 1 }],
          brief: '70% 伤害 · 吸血 12% · 血印 +1',
          descHtml: '轻吻指尖，对敌方造成 <span class="num">70%</span> 攻击力的伤害，并回复本次实际伤害 <span class="num">12%</span> 的生命。命中后叠加 <span class="num">1</span> 层血印。'
        },
        {
          id: 'vampire_crimson_waltz',
          type: 'enhanced',
          name: '猩红圆舞',
          cost: 4,
          hits: [{ mult: 150 }],
          healPct: 8,
          applyMarks: [{ id: 'blood', count: 1 }, { id: 'moon', count: 1 }],
          brief: '150% 伤害 · 吸血 8% · 血印 +1 · 血月',
          descHtml: '踏着猩红的节拍旋身斩出，造成 <span class="num">150%</span> 攻击力的伤害，并回复本次实际伤害 <span class="num">8%</span> 的生命。命中后叠加 <span class="num">1</span> 层血印，并获得 <span class="num">1</span> 层血月。'
        },
        {
          id: 'vampire_blood_moon',
          type: 'ultimate',
          name: '血月葬歌',
          cost: 7,
          hits: [{ mult: 280 }],
          healPct: 20,
          lowHpBonus: { threshold: 0.5, bonus: 0.30 },
          consumeMarks: [
            { id: 'blood', damagePerStack: 0.18, healMaxHpPerStack: 0.02 },
            { id: 'moon', damagePerStack: 0.60, healMaxHpPerStack: 0.03 }
          ],
          brief: '280% 伤害 · 消耗血印与血月',
          descHtml: '唤来一轮血月，造成 <span class="num">280%</span> 攻击力的伤害。消耗全部血印，每层额外造成 <span class="num">18%</span> 攻击力伤害并回复 <span class="num">2%</span> 最大生命；消耗血月，额外造成 <span class="num">60%</span> 攻击力伤害并回复 <span class="num">3%</span> 最大生命。自身生命低于 <span class="num">50%</span> 时，本次伤害额外提高 <span class="num">30%</span>。'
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
      difficulty: '连击 · 逆境',
      quote: '“我从来不会在规则里认输，更不会在自己这里认输！”',
      lore: '木叶的吊车尾忍者，体内封印着九尾。越是被逼入绝境，他越能爆发出惊人的查克拉与意志。',
      stats: { hp: 360, atk: 19, critRate: 10, critDmg: 50 },
      passive: {
        type: 'lowHpAtk',
        threshold: 0.44,
        value: 0.22,
        name: '火之意志',
        descHtml: '自身生命低于 <span class="num">44%</span> 时，攻击力提高 <span class="num">22%</span>。',
        short: '生命低于 44% 时攻击 +22%'
      },
      marks: [
        {
          id: 'chakra',
          name: '查克拉',
          glyph: '查',
          target: 'self',
          max: 3,
          color: '#e9a23f',
          descHtml: '鸣人积蓄的查克拉，最多 3 层。强化技会消耗查克拉，每层提高本次伤害。'
        },
        {
          id: 'clone',
          name: '影分身',
          glyph: '影',
          target: 'self',
          max: 2,
          color: '#d66e22',
          descHtml: '留在场上的影分身，最多 2 层。终结技会消耗影分身，每层提高本次伤害。'
        }
      ],
      skills: [
        {
          id: 'naruto_combo_kick',
          type: 'normal',
          name: '体术·连踢',
          cost: 2,
          hits: [{ mult: 36 }, { mult: 36 }],
          applyMarks: [{ id: 'chakra', count: 1 }],
          brief: '2 段 · 共 72% 伤害 · 查克拉 +1',
          descHtml: '连续 <span class="num">2</span> 段踢击，每段造成 <span class="num">36%</span> 攻击力的伤害（合计 <span class="num">72%</span>）。每段独立判定暴击，命中后获得 <span class="num">1</span> 层查克拉。'
        },
        {
          id: 'naruto_rasengan_barrage',
          type: 'enhanced',
          name: '影分身·螺旋连弹',
          cost: 4,
          hits: [{ mult: 57 }, { mult: 57 }, { mult: 57 }],
          critBonus: 13,
          consumeMarks: [{ id: 'chakra', damagePerStack: 0.32 }],
          applyMarks: [{ id: 'clone', count: 1 }],
          brief: '3 段 · 消耗查克拉 · 影分身 +1',
          descHtml: '影分身同时攻上，连续 <span class="num">3</span> 段，每段造成 <span class="num">57%</span> 攻击力的伤害（合计 <span class="num">171%</span>）。本次攻击暴击率提高 <span class="num">13%</span>。消耗全部查克拉，每层额外造成 <span class="num">32%</span> 攻击力伤害；命中后获得 <span class="num">1</span> 层影分身。'
        },
        {
          id: 'naruto_rasenshuriken',
          type: 'ultimate',
          name: '风遁·螺旋手里剑',
          cost: 7,
          hits: [{ mult: 290 }],
          critBonus: 23,
          consumeMarks: [{ id: 'clone', damagePerStack: 0.80 }],
          brief: '290% 伤害 · 消耗影分身',
          descHtml: '掷出高速旋转的风遁手里剑，造成 <span class="num">290%</span> 攻击力的伤害。本次攻击暴击率提高 <span class="num">23%</span>。消耗全部影分身，每层额外造成 <span class="num">80%</span> 攻击力伤害。'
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
      difficulty: '爆发 · 首击',
      quote: '“我只是一个路过的影之实力者，给我记好了。”',
      lore: '白天是看似普通的学生，夜里则扮演暗中守护世界的秘密强者。为了演好这场中二又浪漫的戏，他练就了一击定胜负的可怕爆发。',
      stats: { hp: 317, atk: 20, critRate: 10, critDmg: 72 },
      passive: {
        type: 'firstCrit',
        name: '影之实力者',
        descHtml: '每场战斗的第一次攻击必定暴击（多段攻击则全部段数暴击）。',
        short: '首击必定暴击'
      },
      marks: [
        {
          id: 'shadow',
          name: '影势',
          glyph: '势',
          target: 'self',
          max: 3,
          color: '#7768e8',
          descHtml: '暗影积攒的影之势，最多 3 层。强化技会消耗影势，每层提高本次伤害。'
        },
        {
          id: 'core',
          name: '核印',
          glyph: '核',
          target: 'enemy',
          max: 2,
          color: '#4f3e9e',
          descHtml: '刻在目标身上的核印，最多 2 层。终结技会消耗核印，每层提高本次伤害。'
        }
      ],
      skills: [
        {
          id: 'shadow_flash',
          type: 'normal',
          name: '暗影一闪',
          cost: 2,
          hits: [{ mult: 87 }],
          critBonus: 5,
          applyMarks: [{ id: 'shadow', count: 1 }],
          brief: '87% 伤害 · 暴击 +5% · 影势 +1',
          descHtml: '自阴影中递出一闪，造成 <span class="num">87%</span> 攻击力的伤害。本次攻击暴击率提高 <span class="num">5%</span>，命中后获得 <span class="num">1</span> 层影势。'
        },
        {
          id: 'shadow_silent_execution',
          type: 'enhanced',
          name: '无声处刑',
          cost: 4,
          hits: [{ mult: 175 }],
          critBonus: 30,
          consumeMarks: [{ id: 'shadow', damagePerStack: 0.28 }],
          applyMarks: [{ id: 'core', count: 1 }],
          brief: '175% 伤害 · 消耗影势 · 核印 +1',
          descHtml: '无声地切入死角，造成 <span class="num">175%</span> 攻击力的伤害。本次攻击暴击率提高 <span class="num">30%</span>。消耗全部影势，每层额外造成 <span class="num">28%</span> 攻击力伤害；命中后为目标叠加 <span class="num">1</span> 层核印。'
        },
        {
          id: 'shadow_atomic',
          type: 'ultimate',
          name: 'I AM ATOMIC',
          cost: 7,
          hits: [{ mult: 311 }],
          critBonus: 10,
          consumeMarks: [{ id: 'core', damagePerStack: 0.70 }],
          brief: '311% 伤害 · 消耗核印',
          descHtml: '将全部魔力压缩于剑尖，造成 <span class="num">311%</span> 攻击力的伤害。本次攻击暴击率提高 <span class="num">10%</span>。消耗全部核印，每层额外造成 <span class="num">70%</span> 攻击力伤害。'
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
      difficulty: '烬痕 · 爆发',
      quote: '“「挽昼」——这个名字是世界的期许，也是我们三人并肩的承诺。”',
      lore: '初代虚狩之一，玛瑟尔集团时任首席执行官，也是邦布的发明者。林德薇恩、艾尔妲、德蕾琪娜三位一体，在长日将尽的战场上共同点亮燎源。',
      stats: { hp: 340, atk: 20, critRate: 10, critDmg: 55 },
      passive: {
        type: 'emberMark',
        name: '三面一体·烬痕',
        descHtml: '普通攻击或强化技命中后，为目标叠加 <span class="num">1</span> 层「烬痕」（最多 <span class="num">3</span> 层）。终结技消耗全部烬痕，每层额外造成 <span class="num">32%</span> 攻击力的伤害。',
        short: '技能叠烬痕，终结技引爆'
      },
      marks: [
        {
          id: 'ember',
          name: '烬痕',
          glyph: '烬',
          target: 'enemy',
          max: 3,
          color: '#c98236',
          descHtml: '挽昼留在目标身上的烬痕，最多 3 层。终结技会消耗全部烬痕，每层额外提高伤害。'
        },
        {
          id: 'day',
          name: '昼印',
          glyph: '昼',
          target: 'self',
          max: 2,
          color: '#6e74d8',
          descHtml: '三位一体共同留下的昼印，最多 2 层。终结技会消耗昼印，每层提高伤害并回复生命。'
        }
      ],
      skills: [
        {
          id: 'wanqing_flag',
          type: 'normal',
          name: '执旌·聚锋',
          cost: 2,
          hits: [{ mult: 45 }, { mult: 45 }],
          applyMarks: [{ id: 'ember', count: 1 }, { id: 'day', count: 1 }],
          brief: '2 段 · 共 90% · 烬痕 / 昼印 +1',
          descHtml: '林德薇恩挥旗聚锋，连续 <span class="num">2</span> 段攻击，每段造成 <span class="num">45%</span> 攻击力伤害（合计 <span class="num">90%</span>）。命中后叠加 <span class="num">1</span> 层烬痕与 <span class="num">1</span> 层昼印。'
        },
        {
          id: 'wanqing_torch',
          type: 'enhanced',
          name: '燃灯·永昼之炬',
          cost: 4,
          hits: [{ mult: 90 }, { mult: 90 }],
          critBonus: 10,
          applyMarks: [{ id: 'ember', count: 1 }, { id: 'day', count: 1 }],
          brief: '2 段 · 共 180% · 烬痕 / 昼印 +1',
          descHtml: '艾尔妲点燃永昼之炬，连续 <span class="num">2</span> 段攻击，每段造成 <span class="num">90%</span> 攻击力伤害（合计 <span class="num">180%</span>）。本次攻击暴击率提高 <span class="num">10%</span>，命中后叠加 <span class="num">1</span> 层烬痕与 <span class="num">1</span> 层昼印。'
        },
        {
          id: 'wanqing_rebirth',
          type: 'ultimate',
          name: '此愿，重塑万象',
          cost: 7,
          hits: [{ mult: 255 }],
          critBonus: 10,
          consumeMarks: [
            { id: 'ember', damagePerStack: 0.32 },
            { id: 'day', damagePerStack: 0.20, healMaxHpPerStack: 0.03 }
          ],
          brief: '255% 伤害 · 引爆烬痕 / 昼印',
          descHtml: '三人并肩，令万象重塑。造成 <span class="num">255%</span> 攻击力伤害；消耗全部烬痕，每层额外造成 <span class="num">32%</span> 攻击力伤害；消耗全部昼印，每层额外造成 <span class="num">20%</span> 攻击力伤害并回复 <span class="num">3%</span> 最大生命。本次攻击暴击率提高 <span class="num">10%</span>。'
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
      difficulty: '刻印 · 连射',
      quote: '“「精灵」？不，我是……时崎狂三。请多指教。”',
      lore: '出现在来禅高中的神秘转学生，左眼是时钟，右眼是绯红。她以刻刻帝操纵时间，收集时间、玩弄时间，也在时间的尽头等待某个答案。',
      stats: { hp: 335, atk: 20, critRate: 12, critDmg: 55 },
      passive: {
        type: 'timeEye',
        name: '刻刻帝·时之瞳',
        descHtml: '攻击带有「时之刻印」的目标时，暴击伤害提高 <span class="num">25%</span>。',
        short: '对时之刻印目标爆伤 +25%'
      },
      marks: [
        {
          id: 'time',
          name: '时之刻印',
          glyph: '刻',
          target: 'enemy',
          max: 3,
          color: '#b43b4d',
          descHtml: '刻刻帝留在目标身上的时间刻印，最多 3 层。终结技会消耗全部刻印，每层提高本次伤害。'
        },
        {
          id: 'bullet',
          name: '刻刻帝子弹',
          glyph: '弹',
          target: 'self',
          max: 3,
          color: '#8b2b3a',
          descHtml: '刻刻帝装填的时间子弹，最多 3 层。终结技会消耗全部子弹，每层提高伤害并回复生命。'
        }
      ],
      skills: [
        {
          id: 'kurumi_first_bullet',
          type: 'normal',
          name: '一之弹·刻刻帝',
          cost: 2,
          hits: [{ mult: 45 }, { mult: 45 }],
          applyMarks: [{ id: 'time', count: 1 }, { id: 'bullet', count: 1 }],
          brief: '2 段 · 共 90% · 刻印 / 子弹 +1',
          descHtml: '刻刻帝的一之弹加速时间，连续 <span class="num">2</span> 段攻击，每段造成 <span class="num">45%</span> 攻击力伤害（合计 <span class="num">90%</span>）。命中后为目标叠加 <span class="num">1</span> 层时之刻印，并装填 <span class="num">1</span> 枚刻刻帝子弹。'
        },
        {
          id: 'kurumi_seventh_bullet',
          type: 'enhanced',
          name: '七之弹·时停',
          cost: 4,
          hits: [{ mult: 170 }],
          critBonus: 10,
          applyMarks: [{ id: 'time', count: 1 }, { id: 'bullet', count: 1 }],
          brief: '170% 伤害 · 暴击 +10% · 刻印 / 子弹 +1',
          descHtml: '以七之弹短暂冻结时间，造成 <span class="num">170%</span> 攻击力伤害。本次攻击暴击率提高 <span class="num">10%</span>，命中后叠加 <span class="num">1</span> 层时之刻印并装填 <span class="num">1</span> 枚刻刻帝子弹。'
        },
        {
          id: 'kurumi_twelfth_bullet',
          type: 'ultimate',
          name: '十二之弹·刻刻帝',
          cost: 7,
          hits: [{ mult: 260 }],
          critBonus: 10,
          consumeMarks: [
            { id: 'time', damagePerStack: 0.32 },
            { id: 'bullet', damagePerStack: 0.17, healMaxHpPerStack: 0.03 }
          ],
          brief: '260% 伤害 · 消耗刻印 / 子弹',
          descHtml: '十二之弹贯穿时间，造成 <span class="num">260%</span> 攻击力伤害。本次攻击暴击率提高 <span class="num">10%</span>。消耗全部时之刻印，每层额外造成 <span class="num">32%</span> 攻击力伤害；消耗全部刻刻帝子弹，每层额外造成 <span class="num">17%</span> 攻击力伤害并回复 <span class="num">3%</span> 最大生命。'
        }
      ]
    }
  ];

  const SKILL_TYPE_LABEL = {
    normal: '普通攻击',
    enhanced: '强化技',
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
    VERSION: '2.0.0',
    ROUTE_COUNT: ROUTE_COUNT,
    ROUTE_LENGTH: ROUTE_LENGTH,
    CHAOS_THRESHOLD: CHAOS_THRESHOLD,
    ROUTE_NUMERALS: ROUTE_NUMERALS,
    ROUTE_NAMES: ROUTE_NAMES,
    TAGS: TAGS,
    CHAOS_EFFECTS: CHAOS_EFFECTS,
    CHARACTERS: CHARACTERS,
    SKILL_TYPE_LABEL: SKILL_TYPE_LABEL,
    getCharacter: getCharacter,
    getTag: getTag,
    getChaosEffect: getChaosEffect
  };
});


