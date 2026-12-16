(function () {
  'use strict';

  const DATA = window.PaperWarData;
  const Core = window.PaperWarCore;
  const Ladder = window.PaperWarLadder;
  const Abyss = window.PaperWarAbyss;

  const App = {
    screen: 'home',
    mode: null,
    pendingMode: null,
    routeMode: null,
    ladderProfile: null,
    ladderAwarded: false,
    ladderResult: null,
    abyssState: null,
    abyssPeriod: null,
    playerChar: null,
    enemyChar: null,
    routes: null,
    playerDie: 0,
    enemyDie: 0,
    battle: null,
    tag: null,
    inputLocked: false,
    rolling: false,
    aiPicking: false,
    botScheduled: false,
    soundOn: true
  };

  const dom = {};
  const pendingTimeouts = new Set();
  let uiGeneration = 0;
  let diceTimer = null;
  let routeCountdownTimer = null;
  let abyssTimer = null;
  let activeOverlay = null;
  let suppressSkillClickUntil = 0;

  /* ------------------------------------------------------------------ */
  /* 基础工具                                                            */
  /* ------------------------------------------------------------------ */

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $all(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function later(fn, delay) {
    const gen = uiGeneration;
    const id = setTimeout(function () {
      pendingTimeouts.delete(id);
      if (gen !== uiGeneration) return;
      fn();
    }, delay);
    pendingTimeouts.add(id);
    return id;
  }

  function clearTimers() {
    uiGeneration += 1;
    pendingTimeouts.forEach(function (id) { clearTimeout(id); });
    pendingTimeouts.clear();
    if (diceTimer) {
      clearInterval(diceTimer);
      diceTimer = null;
    }
    if (routeCountdownTimer) {
      clearInterval(routeCountdownTimer);
      routeCountdownTimer = null;
    }
    if (abyssTimer) {
      clearInterval(abyssTimer);
      abyssTimer = null;
    }
    App.botScheduled = false;
  }

  function randomIndex(length) {
    return Math.floor(Math.random() * length);
  }

  function randomInt(min, max) {
    return min + Math.floor(Math.random() * (max - min + 1));
  }

  function charStyle(char) {
    return '--accent:' + char.color + ';--accent-soft:' + char.colorSoft + ';--accent-deep:' + char.colorDeep + ';';
  }

  function stripHtml(html) {
    return String(html || '').replace(/<[^>]*>/g, '');
  }

  function skillTypeLabel(type) {
    return DATA.SKILL_TYPE_LABEL[type] || type;
  }

  function skillPointText(skill) {
    if (!skill) return '—';
    if (skill.cost === 'all') return '全部点数';
    return skill.cost + ' 点';
  }

  function skillExtraTags(skill) {
    let text = '';
    if (skill.cd) text += '<span class="skill-cd-tag">冷却 ' + skill.cd + ' 回合（从下回合算起）</span>';
    if (skill.variant) text += '<span class="skill-variant-tag">变体</span>';
    if (skill.oncePerTurn) text += '<span class="skill-once-tag">每回合一次</span>';
    if (skill.selfHpCostPct) text += '<span class="skill-cd-tag">消耗 ' + Math.round(skill.selfHpCostPct * 100) + '% 当前生命</span>';
    if (skill.enterMind) text += '<span class="skill-cd-tag">进入明心境</span>';
    if (skill.endMind) text += '<span class="skill-cd-tag">结束明心境</span>';
    return text;
  }

  function markLimitText(mark) {
    if (!mark) return '';
    return mark.unlimited ? '无上限' : '最多 ' + mark.max + ' 层';
  }

  function avatarGlyph(element) {
    if (!element) return null;
    const explicit = element.querySelector('.avatar-glyph');
    if (explicit) return explicit;
    return Array.prototype.find.call(element.children, function (child) {
      return child.tagName === 'SPAN' && !child.classList.contains('avatar-art');
    }) || null;
  }

  function setAvatar(element, char) {
    if (!element) return;
    element.style.setProperty('--accent', char.color);
    element.style.setProperty('--accent-soft', char.colorSoft);
    element.style.setProperty('--accent-deep', char.colorDeep);
    let wrap = element.querySelector('.avatar-art');
    if (char.portrait) {
      const source = char.avatar || char.portrait;
      if (!wrap) {
        wrap = document.createElement('span');
        wrap.className = 'avatar-art';
        element.insertBefore(wrap, element.firstChild);
      }
      let img = wrap.querySelector('.avatar-portrait');
      if (!img) {
        img = document.createElement('img');
        img.className = 'avatar-portrait';
        img.decoding = 'async';
        wrap.appendChild(img);
      }
      img.src = source;
      img.alt = char.name + ' 形象';
      img.style.filter = char.avatarFilter || '';
      element.classList.add('has-portrait');
    } else {
      if (wrap) wrap.remove();
      element.classList.remove('has-portrait');
    }
    const glyph = avatarGlyph(element);
    if (glyph) glyph.textContent = char.glyph;
  }

  function clearAvatar(element) {
    if (!element) return;
    const wrap = element.querySelector('.avatar-art');
    if (wrap) wrap.remove();
    element.classList.remove('has-portrait');
    const glyph = avatarGlyph(element);
    if (glyph) glyph.textContent = '?';
  }

  function portraitImg(char, className, alt) {
    if (!char) return '';
    if (!char.portrait) {
      return '<span class="portrait-glyph" aria-hidden="true">' + char.glyph + '</span>';
    }
    return '<img class="' + (className || 'avatar-portrait') + '" src="' + (char.avatar || char.portrait) + '" alt="' + (alt || char.name + ' 形象') + '"' + (char.avatarFilter ? ' style="filter:' + char.avatarFilter + '"' : '') + ' loading="eager">';
  }

  function setStageArt(selector, char) {
    const el = $(selector);
    if (!el) return;
    if (!char) {
      el.innerHTML = '';
      return;
    }
    if (!char.portrait) {
      el.innerHTML = '<span class="stage-glyph-art" aria-hidden="true">' + char.glyph + '</span>';
      return;
    }
    el.innerHTML = '<img src="' + char.portrait + '" alt="" aria-hidden="true">';
  }

  function renderPetalField() {
    const field = $('#petal-field');
    if (!field) return;
    const count = 18;
    for (let i = 0; i < count; i += 1) {
      const petal = document.createElement('span');
      petal.className = 'petal petal-' + (i % 3);
      petal.style.left = (Math.random() * 100).toFixed(2) + '%';
      petal.style.setProperty('--size', (6 + Math.random() * 10).toFixed(1) + 'px');
      petal.style.setProperty('--duration', (11 + Math.random() * 12).toFixed(1) + 's');
      petal.style.setProperty('--delay', (-Math.random() * 18).toFixed(1) + 's');
      petal.style.setProperty('--drift', (Math.random() * 120 - 60).toFixed(0) + 'px');
      field.appendChild(petal);
    }
  }

  function showToast(message, tone) {
    const root = $('#toast-root');
    if (!root) return;
    const toast = document.createElement('div');
    toast.className = 'toast ' + (tone ? 'toast-' + tone : '');
    toast.textContent = message;
    root.appendChild(toast);
    setTimeout(function () {
      toast.classList.add('is-leaving');
      setTimeout(function () { toast.remove(); }, 260);
    }, 2200);
  }

  /* ------------------------------------------------------------------ */
  /* 音效：全部用 WebAudio 合成，无外部素材                              */
  /* ------------------------------------------------------------------ */

  const Sound = {
    ctx: null,
    master: null,
    init: function () {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.22;
        this.master.connect(this.ctx.destination);
      } catch (e) {
        this.ctx = null;
      }
    },
    tone: function (freq, duration, type, volume, delay) {
      if (!App.soundOn) return;
      this.init();
      if (!this.ctx || !this.master) return;
      const start = this.ctx.currentTime + (delay || 0);
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume == null ? 0.12 : volume, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(start);
      osc.stop(start + duration + 0.03);
    },
    click: function () { this.tone(660, 0.06, 'sine', 0.05); },
    hover: function () { this.tone(880, 0.035, 'sine', 0.02); },
    diceTick: function () { this.tone(randomInt(540, 880), 0.035, 'triangle', 0.028); },
    diceStop: function () {
      this.tone(320, 0.1, 'triangle', 0.11);
      this.tone(520, 0.16, 'sine', 0.08, 0.08);
    },
    tag: function () {
      this.tone(392, 0.28, 'sine', 0.08);
      this.tone(523, 0.34, 'sine', 0.08, 0.12);
      this.tone(659, 0.42, 'sine', 0.06, 0.24);
    },
    round: function () {
      this.tone(523, 0.1, 'sine', 0.045);
      this.tone(784, 0.18, 'sine', 0.035, 0.07);
    },
    hit: function (crit) {
      this.tone(crit ? 140 : 190, 0.13, 'sawtooth', crit ? 0.12 : 0.07);
      this.tone(crit ? 73 : 110, 0.18, 'triangle', crit ? 0.13 : 0.08, 0.02);
      if (crit) this.tone(1046, 0.12, 'square', 0.045, 0.03);
    },
    heal: function () {
      this.tone(659, 0.16, 'sine', 0.055);
      this.tone(880, 0.22, 'sine', 0.04, 0.08);
    },
    win: function () {
      this.tone(523, 0.22, 'sine', 0.08);
      this.tone(659, 0.24, 'sine', 0.08, 0.13);
      this.tone(784, 0.3, 'sine', 0.08, 0.26);
      this.tone(1046, 0.6, 'sine', 0.06, 0.4);
    },
    lose: function () {
      this.tone(392, 0.26, 'triangle', 0.06);
      this.tone(330, 0.3, 'triangle', 0.06, 0.2);
      this.tone(262, 0.5, 'sine', 0.05, 0.42);
    },
    draw: function () {
      this.tone(440, 0.22, 'sine', 0.05);
      this.tone(523, 0.28, 'sine', 0.05, 0.15);
    }
  };

  function updateSoundButtons() {
    $all('[aria-label="开关音效"]').forEach(function (button) {
      button.classList.toggle('is-muted', !App.soundOn);
      button.setAttribute('title', App.soundOn ? '关闭音效' : '开启音效');
      const glyph = $('.sound-glyph', button);
      if (glyph) glyph.textContent = App.soundOn ? '♪' : '∅';
      else button.textContent = App.soundOn ? '♪' : '∅';
    });
    try {
      localStorage.setItem('paperwar_sound', App.soundOn ? 'on' : 'off');
    } catch (e) { /* 忽略本地存储限制 */ }
  }

  function toggleSound() {
    App.soundOn = !App.soundOn;
    if (App.soundOn) Sound.init();
    updateSoundButtons();
    if (App.soundOn) Sound.click();
  }

  /* ------------------------------------------------------------------ */
  /* 界面切换与遮罩                                                      */
  /* ------------------------------------------------------------------ */

  function goScreen(name) {
    clearTimers();
    closeOverlay();
    $all('.screen').forEach(function (screen) {
      screen.classList.toggle('is-active', screen.id === 'screen-' + name);
    });
    App.screen = name;
    window.scrollTo(0, 0);
  }

  function showOverlay(html, className) {
    closeOverlay();
    const backdrop = document.createElement('div');
    backdrop.className = 'overlay-backdrop ' + (className || '');
    backdrop.innerHTML = html;
    $('#overlay-root').appendChild(backdrop);
    activeOverlay = backdrop;
    return backdrop;
  }

  function closeOverlay() {
    const root = $('#overlay-root');
    if (root) root.innerHTML = '';
    activeOverlay = null;
  }

  /* ------------------------------------------------------------------ */
  /* 首页 / 角色图鉴 / 选角                                              */
  /* ------------------------------------------------------------------ */

  function goHome() {
    App.battle = null;
    App.aiPicking = false;
    App.mode = null;
    App.pendingMode = null;
    App.routeMode = null;
    App.ladderAwarded = false;
    App.ladderResult = null;
    goScreen('home');
    Sound.click();
  }

  function goCharacters() {
    goScreen('characters');
    Sound.click();
  }

  function openModeSelect() {
    App.mode = null;
    App.pendingMode = null;
    App.routeMode = null;
    App.battle = null;
    App.ladderAwarded = false;
    App.ladderResult = null;
    renderModeScreen();
    goScreen('mode');
    Sound.click();
  }

  function renderModeScreen() {
    const profile = Ladder.loadProfile();
    App.ladderProfile = profile;
    const rank = Ladder.rankLabel(profile);
    const progress = Ladder.progress(profile);
    const next = Ladder.nextWinPreview(profile);
    const medal = $('#ladder-medal');
    const rankEl = $('#mode-ladder-rank');
    if (!rankEl) return;
    rankEl.textContent = rank;
    $('#mode-ladder-progress').textContent = progress.isGod ? '星数无上限' : progress.text;
    $('#mode-ladder-fill').style.width = (progress.isGod ? 100 : progress.percent) + '%';
    $('#mode-ladder-wins').textContent = profile.wins;
    $('#mode-ladder-losses').textContent = profile.losses;
    $('#mode-ladder-draws').textContent = profile.draws;
    $('#mode-ladder-streak').textContent = profile.streak > 0 ? '连胜 ' + profile.streak : '连胜 0';
    $('#mode-ladder-streak').classList.toggle('is-hot', profile.streak >= 2);
    $('#mode-ladder-next').textContent = next.text;
    if (medal) {
      medal.textContent = progress.isGod ? '神' : Ladder.tierName(profile.tier).charAt(0);
      medal.classList.toggle('is-god', progress.isGod);
    }
    const cast = $('#mode-cast');
    if (cast) {
      cast.innerHTML = '<span class="mode-cast-label">初始角色</span>' +
        DATA.CHARACTERS.map(function (char) {
          return '<span class="mode-cast-item" style="' + charStyle(char) + '">' +
            '<span class="mode-cast-avatar"><img src="' + (char.avatar || char.portrait) + '" alt="' + char.name + ' 形象"' + (char.avatarFilter ? ' style="filter:' + char.avatarFilter + '"' : '') + '></span>' +
            '<span>' + char.name + '</span>' +
          '</span>';
        }).join('');
    }
  }

  function chooseMode(mode) {
    if (mode === 'abyss') {
      openAbyss();
      return;
    }
    if (mode !== 'normal' && mode !== 'ladder') return;
    App.mode = mode;
    App.pendingMode = mode;
    App.ladderProfile = Ladder.loadProfile();
    Sound.click();
    openSelect();
  }

  function openLadderRules() {
    const profile = App.ladderProfile || Ladder.loadProfile();
    const preview = Ladder.nextWinPreview(profile);
    const overlay = showOverlay(
      '<div class="modal-card ladder-rule-card">' +
        '<p class="eyebrow">LADDER RULES</p>' +
        '<h3>天梯规则</h3>' +
        '<div class="ladder-rule-scroll">' +
          '<div class="ladder-rule-current"><span>当前段位</span><strong>' + Ladder.rankLabel(profile) + '</strong><small>' + preview.text + '</small></div>' +
          '<div class="guide-step"><b>01</b><div><strong>段位结构</strong><p>1–10 阶：第 N 阶有 1–' + 'N×10 星；达到本阶最高星级后，再获胜一场即可晋级到下一阶 1 星。10 阶 100 星之后再获胜，进入「神阶」，神阶星数无上限。</p></div></div>' +
          '<div class="guide-step"><b>02</b><div><strong>星级结算</strong><p>胜利 +3 星，失败 -2 星，平局 +1 星。平局不会清空连胜；失败会清空连胜。</p></div></div>' +
          '<div class="guide-step"><b>03</b><div><strong>段位保护</strong><p>每阶 10 星之前失败不掉星。达到 10 星后失败才会扣星；不会因失败而降阶。</p></div></div>' +
          '<div class="guide-step"><b>04</b><div><strong>连胜加成</strong><p>连胜 2–3 局：胜利额外 +1 星；连胜 4–9 局：额外 +3 星；连胜 10 局及以上：额外 +5 星。晋级场次的星级奖励会被晋级替代。</p></div></div>' +
          '<div class="guide-step"><b>05</b><div><strong>晋级与上限</strong><p>达到本阶最高星级时，下一场胜利晋级；普通对局不计入天梯。投降按失败结算。</p></div></div>' +
          '<div class="guide-step"><b>06</b><div><strong>逃避惩罚</strong><p>进入路线界面、看到对手角色后再退出，视为逃避本场：下一场天梯赛不计星（胜利/平局不加星、不晋级；失败仍按正常失败结算；胜场与连胜仍计）。退出时会弹出二次确认；直接关闭或刷新页面也会被视为退出，重开游戏后补记惩罚。</p></div></div>' +
          '<p class="guide-note">天梯进度保存在本机浏览器中，清理浏览器数据会一并清除。</p>' +
        '</div>' +
        '<div class="modal-actions"><button class="primary-button" data-close-overlay type="button"><span>知道了</span></button></div>' +
      '</div>',
      'modal-backdrop'
    );
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) closeOverlay();
    });
  }

  /* ------------------------------------------------------------------ */
  /* 深渊模式                                                            */
  /* ------------------------------------------------------------------ */

  function abyssTrophySvg() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 3h10v2h3v2.6c0 2.2-1.5 4-3.6 4.4A4.8 4.8 0 0 1 13 16.5V19h3v2H8v-2h3v-2.5a4.8 4.8 0 0 1-3.4-4.5C5.5 11.6 4 9.8 4 7.6V5h3V3zm0 4H6v.6c0 1.1.8 2 1.7 2.2C7.4 9 7.2 8 7.1 7H7zm10 0h-.1c-.1 1-.3 2-.6 2.8.9-.2 1.7-1.1 1.7-2.2V7h-1z"/></svg>';
  }

  function abyssTrophyMarkup(kind, count, label) {
    return '<span class="abyss-trophy is-' + kind + '" title="' + label + '：每期累计 ' + (kind === 'red' ? 9 : kind === 'gold' ? 6 : 3) + ' 星获得">' +
      abyssTrophySvg() + '<b>' + (count || 0) + '</b><small>' + label + '</small></span>';
  }

  function renderAbyssTrophies(trophies) {
    const el = $('#abyss-trophies');
    if (!el) return;
    el.innerHTML =
      abyssTrophyMarkup('red', trophies.red, '红') +
      abyssTrophyMarkup('gold', trophies.gold, '金') +
      abyssTrophyMarkup('silver', trophies.silver, '银');
  }

  function abyssPendingTrophyText(totalStars) {
    const t = Abyss.trophiesForStars(totalStars);
    const parts = [];
    if (t.red) parts.push('红奖杯');
    if (t.gold) parts.push('金奖杯');
    if (t.silver) parts.push('银奖杯');
    if (parts.length) return '本期结束时将发放：' + parts.join(' + ');
    return '再获得 ' + Math.max(0, 3 - totalStars) + ' 星可获银奖杯';
  }

  function renderAbyssScreen() {
    if (!App.abyssState) {
      const ensure = Abyss.ensureCurrent(Date.now());
      App.abyssState = ensure.state;
      App.abyssPeriod = ensure.period;
    }
    const period = Abyss.periodInfo(Date.now());
    App.abyssPeriod = period;
    const state = App.abyssState;
    const trophies = Abyss.getTrophies(state);
    renderAbyssTrophies(trophies);
    const periodLabel = $('#abyss-period-label');
    if (periodLabel) periodLabel.textContent = '本期 · ' + period.label + ' · 每日 00:00 更新';
    const countdown = $('#abyss-countdown-time');
    if (countdown) countdown.textContent = Abyss.formatRemaining(period.remainingMs);

    const boss = Abyss.getBoss();
    const bossCard = $('#abyss-boss-card');
    if (bossCard && boss) {
      bossCard.innerHTML =
        '<span class="abyss-boss-glyph">' + boss.glyph + '</span>' +
        '<span class="abyss-boss-name">' + boss.name + '</span>' +
        '<span class="abyss-boss-title">' + boss.title + ' · HP ' + boss.stats.hp + ' · 无混沌</span>' +
        '<span class="abyss-boss-tags"><span>前 10 回合易伤 +' + Math.round(DATA.ABYSS.CORE_VULNERABILITY * 100) + '%</span><span>第 11 回合起暴走 +' + Math.round(DATA.ABYSS.ENRAGE_DAMAGE_BONUS * 100) + '%</span><span>星核稳固 ' + DATA.ABYSS.ROUND_DAMAGE_CAP + '/回合 · 吸收 ' + DATA.ABYSS.ACTION_DAMAGE_CAP + '/行动</span><span class="is-danger">噬能 · 0费 -' + Math.round(DATA.ABYSS.ZERO_COST_DAMAGE_REDUCTION * 100) + '%</span><span class="is-danger">噬击 · 不可格挡</span></span>' +
        '<span class="abyss-boss-cta">查看渊主技能 →</span>';
    }

    const container = $('#abyss-characters');
    if (container) {
      const chars = period.limitedIds.map(function (id) { return DATA.getCharacter(id); }).filter(Boolean);
      container.innerHTML = chars.map(function (char) {
        const rec = Abyss.getRecord(state, char.id);
        const stars = [1, 2, 3].map(function (n) {
          return '<button class="abyss-star' + (rec.stars >= n ? ' is-earned' : '') + '" type="button" data-abyss-star="' + n + '" data-abyss-star-char="' + char.id + '" aria-label="查看' + char.name + '第 ' + n + ' 颗星条件" title="点击查看第 ' + n + ' 颗星条件">★</button>';
        }).join('');
        const bestText = rec.at
          ? '最佳 ' + rec.stars + '/3 星 · 最高分 ' + Abyss.formatScore(rec.score) + ' · ' + rec.rounds + ' 回合'
          : '尚未挑战 · 点击头像开始';
        return '<div class="abyss-char-card" style="' + charStyle(char) + '">' +
          '<button class="abyss-char-pick" type="button" data-abyss-char="' + char.id + '" aria-label="使用' + char.name + '挑战渊主">' +
            '<span class="abyss-char-portrait"><img src="' + (char.avatar || char.portrait) + '" alt="' + char.name + ' 形象" loading="eager"></span>' +
            '<span class="abyss-char-name">' + char.name + '</span>' +
            '<span class="abyss-char-title">' + char.title + '</span>' +
          '</button>' +
          '<div class="abyss-stars" role="group" aria-label="' + char.name + '的星星">' + stars + '</div>' +
          '<span class="abyss-char-best">' + bestText + '</span>' +
        '</div>';
      }).join('');
    }
    const total = Abyss.getStarsTotal(state);
    const progress = $('#abyss-progress-line');
    if (progress) {
      progress.innerHTML = '本期累计 <b>' + total + '</b> / 9 星 · ' + abyssPendingTrophyText(total) +
        ' <span class="abyss-progress-note">（3星银 / 6星金 / 9星红，可同时获得）</span>';
    }
    // 绝境入口：本期打满 9 星后出现在深渊界面最下方。
    const hardEntry = $('#abyss-hard-entry');
    if (hardEntry) hardEntry.hidden = !Abyss.canEnterHard(state);
    // 绝境 UI：只显示当期最高的 1 个分数（不分角色），颜色沿用绝境分数档。
    const hardBest = Abyss.getHardBest(state);
    const hardBestScore = $('#abyss-hard-best-score');
    const hardBestWrap = $('#abyss-hard-best');
    if (hardBestScore) {
      const bestTier = hardBest.recorded ? Abyss.hardScoreTier(hardBest.score) : { key: 'gray', label: '未达标' };
      hardBestScore.textContent = hardBest.recorded ? Abyss.formatScore(hardBest.score) : '—';
      hardBestScore.className = 'abyss-hard-best-score hard-tier-' + bestTier.key;
      hardBestScore.title = hardBest.recorded
        ? '本期绝境最高分（不分角色）· ' + bestTier.label
        : '本期尚未完成绝境挑战';
    }
    if (hardBestWrap) {
      hardBestWrap.setAttribute('aria-label', hardBest.recorded
        ? '当期绝境最高分 ' + Abyss.formatScore(hardBest.score) + '，' + Abyss.hardScoreTier(hardBest.score).label
        : '当期绝境最高分：暂无');
    }
  }

  function updateAbyssCountdown() {
    if (App.screen !== 'abyss') return;
    const period = Abyss.periodInfo(Date.now());
    if (!App.abyssPeriod || period.key !== App.abyssPeriod.key) {
      syncAbyssPeriod(true);
      return;
    }
    const el = $('#abyss-countdown-time');
    if (el) el.textContent = Abyss.formatRemaining(period.remainingMs);
    if (period.remainingMs <= 0) syncAbyssPeriod(true);
  }

  function startAbyssTimer() {
    if (abyssTimer) {
      clearInterval(abyssTimer);
      abyssTimer = null;
    }
    updateAbyssCountdown();
    abyssTimer = setInterval(updateAbyssCountdown, 1000);
  }

  function syncAbyssPeriod(showModal) {
    const ensure = Abyss.ensureCurrent(Date.now());
    App.abyssState = ensure.state;
    App.abyssPeriod = ensure.period;
    if (App.screen === 'abyss') renderAbyssScreen();
    const settlement = ensure.settlement;
    if (settlement && settlement.stars > 0) {
      if (showModal) later(function () { showAbyssSettlementModal(settlement); }, 120);
      else later(function () { showToast(Abyss.settlementText(settlement), settlement.trophyTotal > 0 ? 'success' : 'info'); }, 550);
    }
    return ensure;
  }

  function openAbyss() {
    clearTimers();
    closeOverlay();
    const ensure = Abyss.ensureCurrent(Date.now());
    App.abyssState = ensure.state;
    App.abyssPeriod = ensure.period;
    App.mode = 'abyss';
    App.pendingMode = null;
    App.routeMode = null;
    App.battle = null;
    goScreen('abyss');
    renderAbyssScreen();
    startAbyssTimer();
    Sound.click();
    if (ensure.settlement && ensure.settlement.stars > 0) {
      later(function () { showAbyssSettlementModal(ensure.settlement); }, 380);
    }
  }

  function showAbyssSettlementModal(settlement) {
    if (!settlement) return;
    const t = settlement.trophies || Abyss.emptyTrophies();
    const awardHtml = [];
    if (t.red) awardHtml.push(abyssTrophyMarkup('red', t.red, '红'));
    if (t.gold) awardHtml.push(abyssTrophyMarkup('gold', t.gold, '金'));
    if (t.silver) awardHtml.push(abyssTrophyMarkup('silver', t.silver, '银'));
    Sound.tag();
    showOverlay(
      '<div class="modal-card abyss-settle-card">' +
        '<p class="eyebrow">ABYSS SETTLEMENT</p>' +
        '<h3>上期深渊结算</h3>' +
        '<p class="abyss-settle-stars">上期累计获得 <b>' + settlement.stars + '</b> / 9 星</p>' +
        '<div class="abyss-settle-trophies">' + (awardHtml.length ? awardHtml.join('') : '<span class="abyss-settle-none">未达到奖杯线（3 星）</span>') + '</div>' +
        '<p class="abyss-settle-note">' + (awardHtml.length ? '奖杯已计入你的收藏；新一期深渊已开启，星数与限定角色重置。' : '新一期深渊已开启，星数与限定角色重置。') + '</p>' +
        '<div class="modal-actions"><button class="primary-button" data-close-overlay type="button"><span>知道了</span></button></div>' +
      '</div>',
      'modal-backdrop'
    );
  }

  function openAbyssBossInfo() {
    const boss = Abyss.getBoss();
    if (!boss) return;
    Sound.click();
    const passive = boss.passive || {};
    const marks = (boss.marks || []).map(function (mark) {
      return '<div class="abyss-info-block"><strong>专属印记 · ' + mark.name + '（最多 ' + mark.max + ' 层）</strong><p>' + mark.descHtml + '</p></div>';
    }).join('');
    const skills = (boss.skills || []).map(function (skill) {
      const cd = skill.cd ? ' · 冷却 ' + skill.cd + ' 回合' : '';
      return '<div class="abyss-boss-skill">' +
        '<div class="abyss-boss-skill-head"><b>' + skill.name + '</b><span>' + (skill.brief || '') + cd + '</span></div>' +
        '<p>' + skill.descHtml + '</p>' +
      '</div>';
    }).join('');
    showOverlay(
      '<div class="modal-card abyss-modal-card boss-info-card">' +
        '<p class="eyebrow">BOSS DETAIL · ABYSS</p>' +
        '<div class="abyss-boss-info-head">' +
          '<span class="abyss-boss-glyph">' + boss.glyph + '</span>' +
          '<div><h3>' + boss.name + '</h3><p>' + boss.title + ' · HP ' + boss.stats.hp + ' · 无混沌 · 不参与抽签</p></div>' +
        '</div>' +
        '<div class="abyss-info-block"><strong>核心被动 · ' + passive.name + '</strong><p>' + passive.descHtml + '</p></div>' +
        marks +
        '<div class="abyss-info-block"><strong>渊主技能</strong>' + skills + '</div>' +
        '<div class="abyss-info-block"><strong>挑战提示</strong><p>前 10 回合渊核裸露，是主要输出窗口；第 11 回合起核心闭合、渊主暴走。渊主会用自己的方式消化你的攻势：<b>星核稳固</b>每回合最多承受 ' + DATA.ABYSS.ROUND_DAMAGE_CAP + ' 点伤害；<b>星核吸收</b>每次技能行动最多造成 ' + DATA.ABYSS.ACTION_DAMAGE_CAP + ' 点伤害；<b>噬能</b>使不消耗行动点的技能伤害降低 ' + Math.round(DATA.ABYSS.ZERO_COST_DAMAGE_REDUCTION * 100) + '%；<b>噬击</b>使渊主的攻击无法被格挡或反击。挑战没有次数限制，且没有回合上限；每打完 25 回合、双方都存活时会再次随机分配 25 格路线。结算只保留获得星星最多的一次成绩（同星数保留分数更高的一次）。</p></div>' +
        '<div class="modal-actions"><button class="primary-button" data-close-overlay type="button"><span>关闭</span></button></div>' +
      '</div>',
      'modal-backdrop'
    );
  }

  function openAbyssStarInfo(charId, starNumber) {
    const char = DATA.getCharacter(charId);
    if (!char) return;
    const ensure = Abyss.ensureCurrent(Date.now());
    App.abyssState = ensure.state;
    const rec = Abyss.getRecord(ensure.state, charId);
    const templates = Abyss.starConditions(DATA.ABYSS.SCORE_THRESHOLD, DATA.ABYSS.ROUND_LIMIT);
    const rows = templates.map(function (item, index) {
      const n = index + 1;
      const earned = rec.conditions.length ? !!(rec.conditions[index] && rec.conditions[index].earned) : rec.stars >= n;
      const text = rec.conditions.length && rec.conditions[index] && rec.conditions[index].text
        ? rec.conditions[index].text
        : item.desc;
      const target = n === starNumber;
      return '<div class="abyss-cond-row' + (earned ? ' is-earned' : '') + (target ? ' is-target' : '') + '">' +
        '<span class="abyss-star' + (earned ? ' is-earned' : '') + '">★</span>' +
        '<div><strong>第 ' + n + ' 颗星 · ' + item.title + '</strong><p>' + text + '</p></div>' +
      '</div>';
    }).join('');
    const scoreRows = Abyss.scoreTable().map(function (stage) {
      return '<tr><td>' + stage.label + '</td><td>' + stage.text + '</td></tr>';
    }).join('');
    Sound.click();
    showOverlay(
      '<div class="modal-card abyss-modal-card abyss-star-card">' +
        '<p class="eyebrow">STAR CONDITIONS · 第 ' + starNumber + ' 颗星</p>' +
        '<div class="abyss-star-modal-head">' +
          '<span class="abyss-char-portrait"><img src="' + (char.avatar || char.portrait) + '" alt="' + char.name + ' 形象"></span>' +
          '<div><strong>' + char.name + '</strong><small>' + char.title + ' · 当前最佳 ' + rec.stars + ' / 3 星' +
            (rec.at ? ' · 最高分 ' + Abyss.formatScore(rec.score) + ' · ' + rec.rounds + ' 回合' : ' · 尚未挑战') + '</small></div>' +
        '</div>' +
        '<p class="abyss-star-desc">每达成一个条件获得 1 颗星，三个条件彼此独立。挑战无次数限制；多次挑战时只保留星数最多的一次成绩（同星数保留分数更高的一次）。</p>' +
        '<div class="abyss-cond-list">' + rows + '</div>' +
        '<table class="abyss-score-table"><thead><tr><th>计分阶段（按回合）</th><th>每点伤害得分</th></tr></thead><tbody>' + scoreRows + '</tbody></table>' +
        '<p class="abyss-star-note">总分为各回合“你对渊主造成的伤害 × 该回合系数”之和，保留 1 位小数；击败渊主时结算。</p>' +
        '<div class="modal-actions"><button class="primary-button" data-close-overlay type="button"><span>知道了</span></button></div>' +
      '</div>',
      'modal-backdrop'
    );
  }

  function openAbyssRules() {
    const conditions = Abyss.starConditions(DATA.ABYSS.SCORE_THRESHOLD, DATA.ABYSS.ROUND_LIMIT);
    const scoreRows = Abyss.scoreTable().map(function (stage) {
      return '<tr><td>' + stage.label + '</td><td>' + stage.text + '</td></tr>';
    }).join('');
    const condRows = conditions.map(function (item, index) {
      return '<div class="abyss-cond-row"><span class="abyss-star">★</span><div><strong>第 ' + (index + 1) + ' 颗星 · ' + item.title + '</strong><p>' + item.desc + '</p></div></div>';
    }).join('');
    Sound.click();
    showOverlay(
      '<div class="modal-card abyss-modal-card abyss-rules-card">' +
        '<p class="eyebrow">ABYSS RULES</p>' +
        '<h3>深渊规则</h3>' +
        '<ul class="abyss-rules-list">' +
          '<li><b>每期 24 小时</b>：本地时间每日 00:00 更新一期；每期一位渊主 + 随机 3 名限定角色，只能用当期限定角色挑战。</li>' +
          '<li><b>挑战方式</b>：无抽签、无选路线；进入战斗时自动随机生成双方前 25 格路线与每回合点数；每打完 25 回合且双方存活，会再次随机分配 25 格（本模式没有回合上限）。渊主无混沌，玩家只能获得有益混沌（每消耗 1 点行动点 +1，6 点触发一次）。</li>' +
          '<li><b>渊主</b>：生命固定 400；前 10 回合【渊核裸露】，你对其造成的技能伤害 +' + Math.round(DATA.ABYSS.CORE_VULNERABILITY * 100) + '%；第 11 回合起核心闭合并【暴走】，造成的伤害 +' + Math.round(DATA.ABYSS.ENRAGE_DAMAGE_BONUS * 100) + '%。</li>' +
          '<li><b>渊主特性</b>：<b>星核稳固</b>——每回合最多承受 ' + DATA.ABYSS.ROUND_DAMAGE_CAP + ' 点伤害；<b>星核吸收</b>——每次技能行动最多造成 ' + DATA.ABYSS.ACTION_DAMAGE_CAP + ' 点伤害；<b>噬能</b>——不消耗行动点（0 费）的技能伤害降低 ' + Math.round(DATA.ABYSS.ZERO_COST_DAMAGE_REDUCTION * 100) + '%；<b>噬击</b>——渊主攻击无法被格挡或反击。</li>' +
          '<li><b>星星</b>：每个角色最多 3 颗星，三个条件彼此独立；挑战不限次数，只保留星数最多的一次成绩（同星数保留分数更高的一次）。</li>' +
          '<li><b>奖杯</b>：每期结束时按本期累计星数发放——3 星银杯、6 星金杯、9 星红杯；可同时获得（9 星同时获得红、金、银奖杯）。奖杯累计保留。</li>' +
          '<li><b>计分</b>：按每回合你对渊主造成的实际伤害 × 阶段系数求和，保留 1 位小数；25 回合后仍可继续挑战且没有回合上限，但系数降为 ×0.75。</li>' +
        '</ul>' +
        '<div class="abyss-cond-list">' + condRows + '</div>' +
        '<table class="abyss-score-table"><thead><tr><th>阶段</th><th>系数</th></tr></thead><tbody>' + scoreRows + '</tbody></table>' +
        '<p class="abyss-star-note">“25 回合内完成”要求击败渊主且用时不超过 25 回合；“达到 ' + DATA.ABYSS.SCORE_THRESHOLD + ' 分”只看总分。满星 = 击败 + 25 回合内 + 总分达标。</p>' +
        '<div class="modal-actions"><button class="primary-button" data-close-overlay type="button"><span>知道了</span></button></div>' +
      '</div>',
      'modal-backdrop'
    );
  }

  function hardTierLegendHtml() {
    const tiers = (DATA.ABYSS_HARD && DATA.ABYSS_HARD.SCORE_TIERS) || [];
    return tiers.map(function (t) {
      let range;
      if (t.key === 'gray') range = '未达标 &lt;1200';
      else if (t.key === 'rainbow') range = '2000+';
      else if (t.key === 'silver') range = '1200–1500';
      else if (t.key === 'gold') range = '1501–1800';
      else range = '1801–2000';
      return '<span class="hard-tier-chip hard-tier-' + t.key + '"><i></i>' + range + '</span>';
    }).join('');
  }

  /** 绝境角色选择界面：只有当期 3 名限定角色，任选其一进入。 */
  function openAbyssHardSelect() {
    const ensure = Abyss.ensureCurrent(Date.now());
    App.abyssState = ensure.state;
    App.abyssPeriod = ensure.period;
    if (!Abyss.canEnterHard(App.abyssState)) {
      showToast('需要本期打满 9 星才能进入绝境。', 'info');
      renderAbyssScreen();
      return;
    }
    const period = Abyss.periodInfo(Date.now());
    const chars = period.limitedIds.map(function (id) { return DATA.getCharacter(id); }).filter(Boolean);
    const boss = DATA.getAbyssHardBoss ? DATA.getAbyssHardBoss() : DATA.ABYSS_BOSS;
    const overlay = showOverlay(
      '<div class="modal-card abyss-hard-select-card">' +
        '<p class="eyebrow">ABYSS · DESPERATE</p>' +
        '<h3>绝境 · 选择角色</h3>' +
        '<p class="abyss-hard-intro">挑战绝境的当期渊主：<b>渊主 HP 固定 1000</b>，<b>50 回合上限</b>；无签运、自动随机路线；双混沌：<b>有益混沌</b>（消耗点数 +1，6 点得有益效果）、<b>有害混沌</b>（被攻击 +1，6 点得有害效果），两者分开计算；流程与深渊普通模式一致。绝境没有星星与奖杯，<b>只按本局分数结算</b>；高分段采用压缩计分（原始分 ≤1500 原样，1500~2000 按 60%，超过 2000 部分按 57%）；<b>击败渊主额外 +200 分</b>（先压缩再加奖励）；渊主 HP 1000、技能 10/14/20、星核稳固 110/回合、噬能 0 费 -60%、前 10 回合易伤 +150%。</p>' +
        '<div class="abyss-hard-boss-line"><span class="abyss-boss-glyph">' + boss.glyph + '</span><div><strong>' + boss.name + ' · ' + boss.title + '</strong><small>前 10 回合易伤 +' + Math.round(DATA.ABYSS_HARD.CORE_VULNERABILITY * 100) + '% · 第 11 回合起暴走 +' + Math.round(DATA.ABYSS_HARD.ENRAGE_DAMAGE_BONUS * 100) + '% · 星核稳固 ' + DATA.ABYSS_HARD.ROUND_DAMAGE_CAP + '/回合 · 吸收 ' + DATA.ABYSS_HARD.ACTION_DAMAGE_CAP + '/行动 · 噬能 · 重击破绽 · 噬击</small></div></div>' +
        '<div class="abyss-hard-char-grid">' + chars.map(function (char) {
          return '<button class="abyss-hard-char" type="button" data-hard-char="' + char.id + '" style="' + charStyle(char) + '" aria-label="使用' + char.name + '进入绝境">' +
            '<span class="abyss-hard-char-portrait"><img src="' + (char.avatar || char.portrait) + '" alt="' + char.name + ' 形象" loading="eager"></span>' +
            '<strong>' + char.name + '</strong><small>' + char.title + '</small>' +
            '<span class="abyss-hard-char-cta">进入绝境 →</span>' +
          '</button>';
        }).join('') + '</div>' +
        '<div class="abyss-hard-tier-legend"><span class="abyss-hard-tier-title">分数颜色</span>' + hardTierLegendHtml() + '</div>' +
        '<div class="modal-actions"><button class="ghost-button" id="abyss-hard-back" type="button">返回</button></div>' +
      '</div>',
      'modal-backdrop'
    );
    overlay.querySelectorAll('[data-hard-char]').forEach(function (btn) {
      btn.addEventListener('click', function () { startAbyssHardBattle(btn.getAttribute('data-hard-char')); });
    });
    const backBtn = $('#abyss-hard-back', overlay);
    if (backBtn) {
      backBtn.addEventListener('click', function () {
        closeOverlay();
        // 从已结束的绝境战斗点“更换角色/返回”时，回到深渊主界面；从深渊界面进入则仅关闭选角。
        if (App.screen === 'battle') {
          App.battle = null;
          openAbyss();
        }
      });
    }
    Sound.click();
  }

  function startAbyssHardBattle(charId) {
    const ensure = Abyss.ensureCurrent(Date.now());
    App.abyssState = ensure.state;
    App.abyssPeriod = ensure.period;
    if (!Abyss.canEnterHard(App.abyssState)) {
      showToast('需要本期打满 9 星才能进入绝境。', 'info');
      return;
    }
    const period = Abyss.periodInfo(Date.now());
    if (period.limitedIds.indexOf(charId) < 0) return;
    const char = DATA.getCharacter(charId);
    const boss = DATA.getAbyssHardBoss ? DATA.getAbyssHardBoss() : DATA.ABYSS_BOSS;
    if (!char || !boss) return;
    clearTimers();
    closeOverlay();
    App.mode = 'abyss';
    App.pendingMode = null;
    App.routeMode = null;
    App.playerChar = char;
    App.enemyChar = boss;
    App.routes = null;
    App.playerDie = 0;
    App.enemyDie = 0;
    App.tag = null;
    App.battle = Core.createBattle({
      mode: 'abyss',
      hard: true,
      playerChar: char,
      enemyChar: boss,
      rng: Math.random,
      periodKey: period.key
    });
    App.battle.abyssMode = true;
    App.battle.hardMode = true;
    App.battle.abyssCharId = charId;
    App.battle.abyssPeriodKey = period.key;
    App.battle.abyssRecorded = false;
    App.battle.ladderMode = false;
    App.battle.ladderAwarded = false;
    App.tag = App.battle.tag;
    App.inputLocked = true;
    App.botScheduled = false;
    App.ladderAwarded = false;
    App.ladderResult = null;
    goScreen('battle');
    setupBattleScreen();
    playBattleIntro();
  }

  function showAbyssHardResult(battle) {
    const result = battle.result;
    if (!result) return;
    const charId = battle.abyssCharId || (battle.player && battle.player.id);
    const char = DATA.getCharacter(charId) || battle.player.char;
    const rawScore = Abyss.computeScore(battle.damageByRound, result.rounds);
    const defeated = result.winner === 'player';
    const compressedScore = Abyss.compressHardScore(rawScore);
    const defeatBonus = Abyss.hardDefeatBonus(defeated);
    const score = Abyss.computeHardScore(battle.damageByRound, result.rounds, defeated);
    const tier = Abyss.hardScoreTier(score);
    // 记录当期绝境最高分（只保留 1 个、不分角色；不写星星/奖杯/角色最佳）。
    let hardBestRecord = battle.hardBestRecord || null;
    if (!battle.hardRecorded) {
      hardBestRecord = Abyss.recordHardScore(score, Date.now());
      App.abyssState = hardBestRecord.state;
      App.abyssPeriod = hardBestRecord.period;
      battle.hardRecorded = true;
      battle.hardBestRecord = hardBestRecord;
    }
    const isWin = defeated;
    const isDraw = result.winner === 'draw';
    const title = isWin ? '绝境突破' : isDraw ? '绝境结束' : '绝境止步';
    const kicker = isWin ? 'DESPERATE CLEARED' : isDraw ? 'DESPERATE ENDED' : 'DESPERATE FAILED';
    const reason = result.reason === 'surrender'
      ? '你选择中止本次挑战，成绩按当前得分结算。'
      : result.reason === 'rounds'
        ? '50 回合上限已到，双方均存活，按当前得分结算。'
        : isWin
          ? '渊主在绝境中倒下，本局分数已结算（含击败奖励 +' + defeatBonus + '）。'
          : '你倒在了绝境渊主面前，本局分数已结算。';
    const resultClass = isWin ? 'is-win' : isDraw ? 'is-draw' : 'is-lose';
    clearTimers();
    updateBattleUI();
    App.inputLocked = true;
    const overlay = showOverlay(
      '<div class="result-panel abyss-result abyss-hard-result ' + resultClass + ' hard-tier-' + tier.key + '">' +
        '<div class="result-petals" aria-hidden="true"></div>' +
        '<p class="eyebrow">' + kicker + ' · 第 ' + result.rounds + ' 回合</p>' +
        '<h2 class="result-title">' + title + '</h2>' +
        '<p class="result-reason">' + reason + '</p>' +
        '<div class="abyss-result-boss">' +
          '<span class="abyss-boss-glyph">' + (DATA.ABYSS_HARD_BOSS.glyph || '渊') + '</span>' +
          '<div><strong>' + DATA.ABYSS_HARD_BOSS.name + ' · 绝境</strong><small>HP 1000 · 50 回合上限 · 前10回合易伤 +' + Math.round(DATA.ABYSS_HARD.CORE_VULNERABILITY * 100) + '% / 第11回合起暴走</small></div>' +
        '</div>' +
        '<div class="abyss-hard-score-wrap"><span class="abyss-hard-score-label">绝境得分</span><strong class="abyss-hard-score">' + Abyss.formatScore(score) + '</strong><span class="abyss-hard-tier-label">' + tier.label + '</span></div>' +
        '<div class="abyss-hard-legend">' + hardTierLegendHtml() + '</div>' +
        '<div class="result-stats abyss-result-stats">' +
          '<div><span>本局伤害</span><strong>' + battle.stats.playerDamage + '</strong></div>' +
          '<div><span>用时回合</span><strong>' + result.rounds + ' / 50</strong></div>' +
          '<div><span>混沌触发</span><strong>' + battle.stats.chaosEffects + ' 次</strong></div>' +
          '<div><span>使用角色</span><strong>' + char.name + '</strong></div>' +
        '</div>' +
        '<div class="abyss-hard-note">绝境没有星星与奖杯，只按本局分数结算；不改变普通深渊的星数、最佳成绩与奖杯。50 回合内未击败渊主也按当前得分结算。<br>本局原始分 <b>' + Abyss.formatScore(rawScore) + '</b>；高分段压缩后为 <b>' + Abyss.formatScore(compressedScore) + '</b>；' + (defeated ? '击败渊主额外 <b>+' + defeatBonus + '</b>；' : '未击败渊主无额外奖励；') + '最终得分 <b>' + Abyss.formatScore(score) + '</b>。压缩规则：≤1500 原样，1500~2000 按 60%，超过 2000 部分按 57%。</div>' +
        '<div class="result-mode-row"><span class="result-mode-chip">绝境试炼 · 50 回合上限 · 渊主 HP 1000 · 击败渊主 +200 · 仅计分数</span></div>' +
        '<div class="result-actions has-abyss">' +
          '<button class="primary-button" id="result-hard-again" type="button"><span>再次挑战</span><small>同角色 · 新随机路线</small></button>' +
          '<button class="ghost-button result-home" id="result-hard-select" type="button">更换角色</button>' +
          '<button class="ghost-button result-home" id="result-abyss-back" type="button">返回深渊</button>' +
        '</div>' +
        '<p class="result-footnote">绝境分数档：1200–1500 银 · 1501–1800 金 · 1801–2000 红 · 2000+ 彩 · 未到 1200 灰</p>' +
      '</div>',
      'result-backdrop'
    );
    if (isWin) createResultPetals(overlay);
    if (isWin) Sound.win();
    else if (isDraw) Sound.draw();
    else Sound.lose();
    $('#result-hard-again', overlay).addEventListener('click', function () {
      App.battle = null;
      closeOverlay();
      startAbyssHardBattle(charId);
    });
    $('#result-hard-select', overlay).addEventListener('click', function () {
      App.battle = null;
      closeOverlay();
      openAbyssHardSelect();
    });
    $('#result-abyss-back', overlay).addEventListener('click', function () {
      App.battle = null;
      closeOverlay();
      openAbyss();
    });
  }

  function startAbyssBattle(charId) {
    const char = DATA.getCharacter(charId);
    if (!char) return;
    clearTimers();
    closeOverlay();
    const ensure = Abyss.ensureCurrent(Date.now());
    App.abyssState = ensure.state;
    App.abyssPeriod = ensure.period;
    const boss = Abyss.getBoss();
    if (!boss) return;
    const period = ensure.period;
    App.mode = 'abyss';
    App.pendingMode = null;
    App.routeMode = null;
    App.playerChar = char;
    App.enemyChar = boss;
    App.routes = null;
    App.playerDie = 0;
    App.enemyDie = 0;
    App.tag = null;
    App.battle = Core.createBattle({
      mode: 'abyss',
      playerChar: char,
      enemyChar: boss,
      rng: Math.random,
      periodKey: period.key
    });
    App.battle.abyssMode = true;
    App.battle.abyssCharId = charId;
    App.battle.abyssPeriodKey = period.key;
    App.battle.abyssRecorded = false;
    App.battle.abyssRecord = null;
    App.battle.abyssEvaluation = null;
    App.battle.ladderMode = false;
    App.battle.ladderAwarded = false;
    App.tag = App.battle.tag;
    App.inputLocked = true;
    App.botScheduled = false;
    App.ladderAwarded = false;
    App.ladderResult = null;
    goScreen('battle');
    setupBattleScreen();
    playBattleIntro();
  }

  function showAbyssResult(battle) {
    const result = battle.result;
    if (!result) return;
    const charId = battle.abyssCharId || (battle.player && battle.player.id);
    const char = DATA.getCharacter(charId) || battle.player.char;
    let evaluation = battle.abyssEvaluation;
    let recordInfo = battle.abyssRecord;
    if (!battle.abyssRecorded) {
      evaluation = Abyss.evaluateRun({
        winner: result.winner,
        rounds: result.rounds,
        damageByRound: battle.damageByRound
      }, { threshold: DATA.ABYSS.SCORE_THRESHOLD, roundLimit: DATA.ABYSS.ROUND_LIMIT });
      recordInfo = Abyss.recordRun(charId, evaluation, Date.now());
      battle.abyssRecorded = true;
      battle.abyssEvaluation = evaluation;
      battle.abyssRecord = recordInfo;
      App.abyssState = recordInfo.state;
      App.abyssPeriod = recordInfo.period;
    }
    const record = recordInfo.record;
    const improved = recordInfo.improved;
    const isWin = result.winner === 'player';
    const isDraw = result.winner === 'draw';
    const title = isWin ? '挑战成功' : isDraw ? '挑战结束' : '挑战失败';
    const kicker = isWin ? 'ABYSS CLEARED' : isDraw ? 'ABYSS ENDED' : 'ABYSS FAILED';
    const reason = result.reason === 'surrender'
      ? '你选择中止本次挑战，成绩按当前进度结算。'
      : isWin
        ? '渊主的核心归于沉寂，本次深渊挑战完成。'
        : isDraw
          ? '本局未能分出胜负，成绩按当前进度结算。'
          : '你倒在了渊主面前，本次挑战失败。';
    const resultClass = isWin ? 'is-win' : isDraw ? 'is-draw' : 'is-lose';
    const conditionTitles = {};
    Abyss.starConditions(DATA.ABYSS.SCORE_THRESHOLD, DATA.ABYSS.ROUND_LIMIT).forEach(function (c) { conditionTitles[c.id] = c.title; });
    const conditionHtml = evaluation.conditions.map(function (c) {
      return '<div class="abyss-cond-row' + (c.earned ? ' is-earned' : '') + '">' +
        '<span class="abyss-star' + (c.earned ? ' is-earned' : '') + '">★</span>' +
        '<div><strong>' + (conditionTitles[c.id] || c.id) + (c.earned ? ' · 已达成' : ' · 未达成') + '</strong><p>' + c.text + '</p></div>' +
      '</div>';
    }).join('');
    const starline = evaluation.conditions.map(function (c) {
      return '<span class="abyss-star' + (c.earned ? ' is-earned' : '') + '">★</span>';
    }).join('');
    const total = Abyss.getStarsTotal(recordInfo.state);
    const pending = Abyss.trophiesForStars(total);
    const pendingParts = [];
    if (pending.red) pendingParts.push('红奖杯');
    if (pending.gold) pendingParts.push('金奖杯');
    if (pending.silver) pendingParts.push('银奖杯');
    const pendingText = pendingParts.length
      ? '本期结束时将发放：' + pendingParts.join(' + ')
      : '本期尚未达到奖杯线（再获得 ' + Math.max(0, 3 - total) + ' 星可获银奖杯）';
    const bestText = '该角色最佳：<b>' + record.stars + ' / 3 星</b> · 最高分 ' + Abyss.formatScore(record.score) + ' · 用时 ' + record.rounds + ' 回合' +
      (improved ? ' · <em>已刷新最佳成绩</em>' : ' · <em>保留此前更佳成绩</em>');
    clearTimers();
    updateBattleUI();
    App.inputLocked = true;
    const overlay = showOverlay(
      '<div class="result-panel abyss-result ' + resultClass + '">' +
        '<div class="result-petals" aria-hidden="true"></div>' +
        '<p class="eyebrow">' + kicker + ' · 第 ' + result.rounds + ' 回合</p>' +
        '<h2 class="result-title">' + title + '</h2>' +
        '<p class="result-reason">' + reason + '</p>' +
        '<div class="abyss-result-boss">' +
          '<span class="abyss-boss-glyph">' + DATA.ABYSS_BOSS.glyph + '</span>' +
          '<div><strong>' + DATA.ABYSS_BOSS.name + '</strong><small>' + DATA.ABYSS_BOSS.title + ' · HP 400 · 前10回合易伤 / 第11回合暴走</small></div>' +
        '</div>' +
        '<div class="abyss-result-starline" aria-label="本次获得 ' + evaluation.stars + ' 颗星">' + starline + '</div>' +
        '<div class="abyss-result-conditions">' + conditionHtml + '</div>' +
        '<div class="result-stats abyss-result-stats">' +
          '<div><span>本局伤害</span><strong>' + battle.stats.playerDamage + '</strong></div>' +
          '<div><span>本局得分</span><strong>' + Abyss.formatScore(evaluation.score) + '</strong></div>' +
          '<div><span>用时回合</span><strong>' + result.rounds + '</strong></div>' +
          '<div><span>混沌涌动</span><strong>' + battle.stats.chaosEffects + ' 次</strong></div>' +
        '</div>' +
        '<div class="abyss-result-best">' + bestText + '</div>' +
        '<div class="abyss-result-progress">本期限定挑战累计 <b>' + total + ' / 9 星</b> · ' + pendingText + '<br>奖杯在每期结束时发放；3星银 / 6星金 / 9星红，可同时获得。</div>' +
        '<div class="result-mode-row"><span class="result-mode-chip">深渊试炼 · 无签运 · 仅有益混沌</span></div>' +
        '<div class="result-actions has-abyss">' +
          '<button class="primary-button" id="result-again" type="button"><span>再次挑战</span><small>同角色 · 新随机路线</small></button>' +
          '<button class="ghost-button result-home" id="result-abyss-back" type="button">返回深渊</button>' +
          '<button class="ghost-button result-home" id="result-home" type="button">返回主页</button>' +
        '</div>' +
        '<p class="result-footnote">挑战不限次数 · 保留星数最多的一次成绩 · 无回合上限（每25回合重随机） · 奖杯每期结束发放</p>' +
      '</div>',
      'result-backdrop'
    );
    if (isWin) createResultPetals(overlay);
    if (isWin) Sound.win();
    else if (isDraw) Sound.draw();
    else Sound.lose();
    if (recordInfo && recordInfo.settlement && recordInfo.settlement.stars > 0) {
      later(function () {
        showToast(Abyss.settlementText(recordInfo.settlement), recordInfo.settlement.trophyTotal > 0 ? 'success' : 'info');
      }, 700);
    }
    $('#result-again', overlay).addEventListener('click', function () {
      App.battle = null;
      closeOverlay();
      startAbyssBattle(charId);
    });
    $('#result-abyss-back', overlay).addEventListener('click', function () {
      App.battle = null;
      closeOverlay();
      openAbyss();
    });
    $('#result-home', overlay).addEventListener('click', function () {
      App.battle = null;
      closeOverlay();
      goHome();
    });
  }

  function renderHomeCast() {
    const cast = $('#home-cast');
    if (!cast) return;
    cast.innerHTML = DATA.CHARACTERS.map(function (char) {
      return '' +
        '<button class="home-cast-card" type="button" data-action="go-characters" style="' + charStyle(char) + '">' +
          '<span class="home-cast-portrait"><img src="' + (char.avatar || char.portrait) + '" alt="' + char.name + ' 形象" loading="lazy"' + (char.avatarFilter ? ' style="filter:' + char.avatarFilter + '"' : '') + '></span>' +
          '<span class="home-cast-name">' + char.name + '</span>' +
          '<span class="home-cast-alias">' + char.alias + '</span>' +
        '</button>';
    }).join('');
  }

  function renderCharacterGallery() {
    const grid = $('#character-grid');
    if (!grid) return;
    grid.innerHTML = DATA.CHARACTERS.map(function (char, index) {
      const stats = char.stats;
      const skills = char.skills.map(function (skill) {
        return '' +
          '<div class="skill-detail skill-type-' + skill.type + (skill.variant ? ' is-variant' : '') + '">' +
            '<div class="skill-detail-head">' +
              '<span class="skill-type-pill">' + skillTypeLabel(skill.type) + '</span>' +
              '<strong>' + skill.name + '</strong>' +
              skillExtraTags(skill) +
              '<span class="skill-point-cost"><b>' + (skill.cost === 'all' ? '全部' : skill.cost) + '</b>' + (skill.cost === 'all' ? '' : ' 点') + '</span>' +
            '</div>' +
            '<p>' + skill.descHtml + '</p>' +
          '</div>';
      }).join('');
      return '' +
        '<article class="character-card" data-char-id="' + char.id + '" style="' + charStyle(char) + '">' +
          '<div class="char-card-glow"></div>' +
          '<span class="char-watermark" aria-hidden="true">' + char.glyph + '</span>' +
          '<img class="char-card-portrait" src="' + char.portrait + '" alt="' + char.name + ' 角色形象" loading="eager">' +
          '<span class="char-art-label">角色形象</span>' +
          '<div class="char-card-top">' +
            '<div class="char-emblem"><span>' + char.glyph + '</span><i class="char-emblem-ring"></i></div>' +
            '<div class="char-identity">' +
              '<span class="char-index">NO.0' + (index + 1) + ' · ' + char.alias + '</span>' +
              '<h3>' + char.name + '</h3>' +
              '<p class="char-title">' + char.title + '</p>' +
              '<span class="char-element">' + char.element + '</span>' +
            '</div>' +
          '</div>' +
          '<p class="char-quote">' + char.quote + '</p>' +
          '<div class="char-stat-grid is-hp-only">' +
            '<div><span>生命</span><strong>' + stats.hp + '</strong></div>' +
            '<div><span>定位</span><strong class="stat-text">' + char.difficulty + '</strong></div>' +
          '</div>' +
          '<div class="char-passive">' +
            '<span class="passive-label">被动</span>' +
            '<div><strong>' + char.passive.name + '</strong><p>' + char.passive.descHtml + '</p></div>' +
          '</div>' +
          '<div class="char-marks">' +
            '<span class="passive-label">印记</span>' +
            (char.marks || []).map(function (mark) {
              return '<span class="char-mark-chip" style="--mark-color:' + mark.color + '" title="' +
                stripHtml(mark.descHtml) + '"><i>' + mark.glyph + '</i>' + mark.name +
                '<small>' + (mark.target === 'self' ? '自身' : '目标') + ' · ' + markLimitText(mark) + '</small></span>';
            }).join('') +
          '</div>' +
          '<div class="char-skills">' + skills + '</div>' +
          '<div class="char-bottom"><span>' + char.difficulty + '</span><span>' + char.lore + '</span></div>' +
        '</article>';
    }).join('');

    $all('.character-card', grid).forEach(function (card) {
      card.addEventListener('click', function () {
        openCharacterDetail(card.getAttribute('data-char-id'));
      });
      card.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openCharacterDetail(card.getAttribute('data-char-id'));
        }
      });
    });
  }

  function openCharacterDetail(charId) {
    const char = DATA.getCharacter(charId);
    if (!char) return;
    Sound.click();
    const marks = (char.marks || []).map(function (mark) {
      return '<div class="detail-mark-row">' +
        '<span class="detail-mark-glyph" style="--mark-color:' + mark.color + '">' + mark.glyph + '</span>' +
        '<div><strong>' + mark.name + '</strong><p>' + mark.descHtml + '</p></div>' +
      '</div>';
    }).join('');
    const skills = char.skills.map(function (skill) {
      return '<div class="detail-skill-row' + (skill.variant ? ' is-variant' : '') + '">' +
        '<div class="detail-skill-head"><span>' + skillTypeLabel(skill.type) + '</span><strong>' + skill.name + '</strong>' +
          skillExtraTags(skill) + '<b>' + skillPointText(skill) + '</b></div>' +
        '<p>' + skill.descHtml + '</p>' +
      '</div>';
    }).join('');
    showOverlay(
      '<div class="modal-card detail-card character-detail-card" style="' + charStyle(char) + '">' +
        '<div class="detail-hero">' +
          '<img src="' + char.portrait + '" alt="' + char.name + ' 角色形象">' +
          '<div><p class="eyebrow">CHARACTER DETAIL</p><h3>' + char.name + '</h3>' +
            '<p class="detail-subtitle">' + char.title + ' · ' + char.alias + '</p>' +
            '<span class="char-element">' + char.element + '</span></div>' +
        '</div>' +
        '<div class="detail-stat-row is-hp-only">' +
          '<span>生命 <b>' + char.stats.hp + '</b></span>' +
          '<span>定位 <b class="stat-text">' + char.difficulty + '</b></span>' +
        '</div>' +
        '<section class="detail-section"><h4>被动</h4><div class="detail-passive"><strong>' + char.passive.name + '</strong><p>' + char.passive.descHtml + '</p></div></section>' +
        '<section class="detail-section"><h4>专属印记</h4>' + marks + '</section>' +
        '<section class="detail-section"><h4>技能</h4>' + skills + '</section>' +
        '<p class="detail-flavor">' + char.quote + '</p>' +
        '<button class="primary-button" data-close-overlay type="button"><span>关闭</span></button>' +
      '</div>',
      'modal-backdrop detail-backdrop'
    );
  }

  function renderSelectGrid() {
    const grid = $('#select-grid');
    if (!grid) return;
    grid.innerHTML = DATA.CHARACTERS.map(function (char) {
      return '' +
        '<button class="select-card" type="button" data-char-id="' + char.id + '" style="' + charStyle(char) + '">' +
          '<span class="select-card-index">' + char.alias + '</span>' +
          '<span class="select-card-emblem">' +
            '<img class="select-card-portrait" src="' + char.portrait + '" alt="' + char.name + ' 角色形象" loading="eager">' +
            '<b class="select-card-glyph">' + char.glyph + '</b>' +
          '</span>' +
          '<span class="select-card-name">' + char.name + '</span>' +
          '<span class="select-card-title">' + char.title + '</span>' +
          '<span class="select-card-quote">' + char.quote + '</span>' +
          '<span class="select-card-stats">' +
            '<span>生命 <b>' + char.stats.hp + '</b></span>' +
            '<span>定位 <b class="stat-text">' + char.difficulty + '</b></span>' +
          '</span>' +
          '<span class="select-card-skills">' + char.skills.filter(function (skill) { return !skill.variant; }).map(function (skill) {
            return '<i class="mini-skill mini-skill-' + skill.type + '">' + skill.name + '</i>';
          }).join('') + '</span>' +
          '<span class="select-card-check">✓</span>' +
        '</button>';
    }).join('');

    $all('.select-card', grid).forEach(function (card) {
      card.addEventListener('click', function () {
        if (App.aiPicking) return;
        selectCharacter(card.getAttribute('data-char-id'));
      });
      card.addEventListener('mouseenter', function () { Sound.hover(); });
    });
  }

  function openSelect() {
    // 从路线界面返回时保留天梯/普通模式；pendingMode 记录本次选择的模式。
    if (App.routeMode === 'ladder' || App.pendingMode === 'ladder') App.mode = 'ladder';
    else if (App.routeMode === 'normal' || App.pendingMode === 'normal') App.mode = 'normal';
    if (App.mode !== 'ladder') App.mode = 'normal';
    App.battle = null;
    App.routeMode = null;
    App.playerChar = null;
    App.enemyChar = null;
    App.routes = null;
    App.playerDie = 0;
    App.enemyDie = 0;
    App.aiPicking = false;
    App.ladderAwarded = false;
    App.ladderResult = null;
    renderSelectGrid();
    updateSelectUI();
    goScreen('select');
    Sound.click();
  }

  function selectCharacter(charId) {
    const char = DATA.getCharacter(charId);
    if (!char) return;
    App.playerChar = char;
    $all('.select-card').forEach(function (card) {
      card.classList.toggle('is-selected', card.getAttribute('data-char-id') === char.id);
    });
    updateSelectUI();
    Sound.click();
  }

  function updateSelectUI() {
    const playerAvatar = $('#select-player-avatar');
    const playerName = $('#select-player-name');
    const enemyAvatar = $('#select-enemy-avatar');
    const enemyName = $('#select-enemy-name');
    const confirm = $('#confirm-character');
    const note = $('#select-note');
    const modeLabelEl = $('#select-mode-label');
    const modeIndicator = $('#select-mode-indicator');
    if (modeLabelEl) {
      if (App.mode === 'ladder') {
        const profile = Ladder.loadProfile();
        modeLabelEl.textContent = '天梯赛 · ' + Ladder.rankLabel(profile) +
          (profile.penaltyPending ? ' · 下一场不计星' : '');
      } else {
        modeLabelEl.textContent = '普通对战';
      }
      modeIndicator.classList.toggle('is-ladder', App.mode === 'ladder');
    }
    if (App.playerChar) {
      setAvatar(playerAvatar, App.playerChar);
      playerName.textContent = App.playerChar.name;
      playerAvatar.classList.add('is-filled');
      note.textContent = '已选择「' + App.playerChar.name + '」。确认后，人机会从余下卡牌中锁定自己的角色。';
      confirm.disabled = false;
    } else {
      playerAvatar.style.removeProperty('--accent');
      playerAvatar.style.removeProperty('--accent-soft');
      playerAvatar.style.removeProperty('--accent-deep');
      playerAvatar.classList.remove('is-filled');
      clearAvatar(playerAvatar);
      playerName.textContent = '待选择';
      note.textContent = '先选一位角色吧。骰子会决定你和人机各自踏上哪条路线。';
      confirm.disabled = true;
    }
    if (App.enemyChar) {
      setAvatar(enemyAvatar, App.enemyChar);
      enemyName.textContent = App.enemyChar.name;
      enemyAvatar.classList.add('is-filled');
    } else {
      enemyAvatar.classList.remove('is-filled');
      clearAvatar(enemyAvatar);
      enemyName.textContent = '等待中';
    }
  }

  function confirmCharacter() {
    if (!App.playerChar || App.aiPicking) return;
    App.aiPicking = true;
    Sound.click();
    const candidate = DATA.CHARACTERS[randomIndex(DATA.CHARACTERS.length)];
    const overlay = showOverlay(
      '<div class="pick-panel">' +
        '<p class="eyebrow">OPPONENT\'S CHOICE</p>' +
        '<h3>人机正在挑选角色</h3>' +
        '<div class="pick-avatar" id="pick-avatar"><span>?</span></div>' +
        '<p class="pick-name" id="pick-name">……</p>' +
        '<p class="pick-hint">命运的天平正在倾斜</p>' +
      '</div>',
      'pick-overlay'
    );
    const avatarEl = $('#pick-avatar', overlay);
    const nameEl = $('#pick-name', overlay);
    let ticks = 8;

    function cycle() {
      if (!App.aiPicking) return;
      if (ticks > 0) {
        const randomChar = DATA.CHARACTERS[randomIndex(DATA.CHARACTERS.length)];
        setAvatar(avatarEl, randomChar);
        nameEl.textContent = randomChar.name;
        Sound.diceTick();
        ticks -= 1;
        later(cycle, 105);
      } else {
        setAvatar(avatarEl, candidate);
        nameEl.textContent = candidate.name;
        avatarEl.classList.add('is-settled');
        overlay.classList.add('is-settled');
        App.enemyChar = candidate;
        updateSelectUI();
        Sound.tag();
        later(function () {
          App.aiPicking = false;
          prepareRoute();
        }, 880);
      }
    }
    cycle();
  }

  /* ------------------------------------------------------------------ */
  /* 六道签途 / 骰子                                                     */
  /* ------------------------------------------------------------------ */

  function openRouteExitConfirm() {
    const profile = Ladder.loadProfile();
    const already = !!profile.penaltyPending;
    const overlay = showOverlay(
      '<div class="modal-card surrender-card exit-penalty-card">' +
        '<span class="modal-seal">退</span>' +
        '<p class="eyebrow">LEAVE RANKED MATCH</p>' +
        '<h3>退出本场天梯？</h3>' +
        '<p>你已看到对手角色。此时退出将视为<strong>逃避本场对局</strong>：<strong>下一局天梯赛不计星</strong>——胜利/平局不加星、不晋级；失败仍按正常失败结算；胜场与连胜仍会记录。</p>' +
        '<p>直接关闭或刷新页面也会被视为退出，重开游戏后自动补记为下一场不计星。</p>' +
        (already ? '<p class="exit-penalty-warn">你已有待执行的逃避惩罚：下一场天梯仍不会加星（重复退出不会叠加）。</p>' : '') +
        '<div class="modal-actions">' +
          '<button class="ghost-button" id="route-exit-cancel" type="button">继续对局</button>' +
          '<button class="danger-button" id="route-exit-confirm" type="button">确认退出</button>' +
        '</div>' +
      '</div>',
      'modal-backdrop'
    );
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) closeOverlay();
    });
    $('#route-exit-cancel', overlay).addEventListener('click', function () {
      closeOverlay();
      Sound.click();
    });
    $('#route-exit-confirm', overlay).addEventListener('click', function () {
      const next = Ladder.markPenalty(Ladder.loadProfile());
      Ladder.saveProfile(next);
      App.ladderProfile = next;
      closeOverlay();
      Sound.click();
      openSelect();
    });
  }

  function prepareRoute() {
    // 在本局开始时锁定模式，避免中途退出路线界面后丢失天梯标记。
    App.routeMode = (App.pendingMode === 'ladder' || App.mode === 'ladder') ? 'ladder' : 'normal';
    App.mode = App.routeMode;
    if (App.mode === 'ladder') {
      // 记录“已进入路线界面（对手已可见）”：若直接关闭/刷新页面，启动时补记逃避惩罚。
      const routeProfile = Ladder.beginRoute(Ladder.loadProfile());
      Ladder.saveProfile(routeProfile);
      App.ladderProfile = routeProfile;
    }
    App.routes = Core.generateRoutes(Math.random);
    App.playerDie = 0;
    App.enemyDie = 0;
    const routeBack = document.querySelector('#screen-route [data-action="back-select"]');
    if (routeBack) {
      routeBack.innerHTML = '<span>←</span> ' + (App.mode === 'ladder' ? '退出本场' : '重选角色');
    }
    setAvatar($('#route-player-avatar'), App.playerChar);
    setAvatar($('#route-enemy-avatar'), App.enemyChar);
    $('#route-player-name').textContent = App.playerChar.name;
    $('#route-player-title').textContent = App.playerChar.title;
    $('#route-enemy-name').textContent = App.enemyChar.name;
    $('#route-enemy-title').textContent = App.enemyChar.title;
    setDieValue($('#player-die'), 0);
    setDieValue($('#enemy-die'), 0);
    $('#player-dice-result').textContent = '?';
    $('#enemy-dice-result').textContent = '?';
    $('#player-dice-result').classList.remove('is-revealed');
    $('#enemy-dice-result').classList.remove('is-revealed');
    const roll = $('#roll-dice');
    roll.disabled = false;
    roll.classList.remove('is-rolling');
    renderRouteBoard(false);
    goScreen('route');
    later(function () { $('#roll-dice').focus(); }, 250);
  }

  function renderRouteBoard(revealed) {
    const board = $('#route-board');
    if (!board || !App.routes) return;
    const playerIndex = App.playerDie ? App.playerDie - 1 : -1;
    const enemyIndex = App.enemyDie ? App.enemyDie - 1 : -1;
    board.innerHTML = App.routes.map(function (route, index) {
      const isPlayer = index === playerIndex;
      const isEnemy = index === enemyIndex;
      const show = revealed && (isPlayer || isEnemy);
      const cells = route.map(function (value, cellIndex) {
        if (!show) {
          return '<span class="route-mini-cell is-hidden" style="animation-delay:' + (cellIndex * 12) + 'ms">·</span>';
        }
        return '<span class="route-mini-cell is-number" style="animation-delay:' + (cellIndex * 18) + 'ms">' + value + '</span>';
      }).join('');
      const badges = '' +
        (isPlayer ? '<span class="route-badge badge-player">你</span>' : '') +
        (isEnemy ? '<span class="route-badge badge-enemy">人机</span>' : '');
      let status = '点数未揭示';
      if (isPlayer && isEnemy) status = '双方共同选中';
      else if (isPlayer) status = '你的路线';
      else if (isEnemy) status = '人机路线';
      const sum = show ? route.reduce(function (a, b) { return a + b; }, 0) : '—';
      return '' +
        '<article class="route-card' +
          (isPlayer ? ' is-player-route' : '') +
          (isEnemy ? ' is-enemy-route' : '') +
          (show ? ' is-revealed' : '') +
          '" data-route-index="' + index + '" style="--card-delay:' + (index * 55) + 'ms">' +
          '<header class="route-card-head">' +
            '<span class="route-number">' + DATA.ROUTE_NUMERALS[index] + '</span>' +
            '<div class="route-name-wrap"><strong>' + DATA.ROUTE_NAMES[index] + '</strong><small>骰面 ' + (index + 1) + ' 对应路线</small></div>' +
            '<div class="route-badges">' + badges + '</div>' +
          '</header>' +
          '<div class="route-mini-line">' + cells + '</div>' +
          '<footer class="route-card-foot"><span>' + status + '</span><span>总点数 ' + sum + '</span></footer>' +
        '</article>';
    }).join('');
  }

  function setDieValue(die, value) {
    if (!die) return;
    const pips = $all('.die-face i', die);
    const map = {
      0: [],
      1: [4],
      2: [0, 8],
      3: [0, 4, 8],
      4: [0, 2, 6, 8],
      5: [0, 2, 4, 6, 8],
      6: [0, 2, 3, 5, 6, 8]
    };
    const active = map[value] || [];
    pips.forEach(function (pip, index) {
      pip.classList.toggle('is-on', active.indexOf(index) !== -1);
    });
    die.classList.toggle('is-idle', value === 0);
  }

  function rollDice() {
    if (App.rolling || !App.routes) return;
    App.rolling = true;
    Sound.click();
    const rollButton = $('#roll-dice');
    rollButton.disabled = true;
    rollButton.classList.add('is-rolling');
    const playerDieEl = $('#player-die');
    const enemyDieEl = $('#enemy-die');
    playerDieEl.classList.add('is-rolling');
    enemyDieEl.classList.add('is-rolling');
    $('#player-dice-result').classList.remove('is-revealed');
    $('#enemy-dice-result').classList.remove('is-revealed');
    $('#player-dice-result').textContent = '…';
    $('#enemy-dice-result').textContent = '…';

    diceTimer = setInterval(function () {
      setDieValue(playerDieEl, randomInt(1, 6));
      setDieValue(enemyDieEl, randomInt(1, 6));
      Sound.diceTick();
    }, 72);

    later(function () {
      if (diceTimer) {
        clearInterval(diceTimer);
        diceTimer = null;
      }
      App.playerDie = Core.rollDice(Math.random);
      App.enemyDie = Core.rollDice(Math.random);
      setDieValue(playerDieEl, App.playerDie);
      setDieValue(enemyDieEl, App.enemyDie);
      playerDieEl.classList.remove('is-rolling');
      enemyDieEl.classList.remove('is-rolling');
      $('#player-dice-result').textContent = App.playerDie;
      $('#enemy-dice-result').textContent = App.enemyDie;
      $('#player-dice-result').classList.add('is-revealed');
      $('#enemy-dice-result').classList.add('is-revealed');
      renderRouteBoard(true);
      App.rolling = false;
      Sound.diceStop();
      later(showRouteReveal, 420);
    }, 1250);
  }

  function buildRevealRouteCells(route) {
    return route.map(function (value, index) {
      return '<span class="reveal-cell" style="animation-delay:' + (index * 26) + 'ms">' + value + '</span>';
    }).join('');
  }

  function showRouteReveal() {
    if (!App.playerChar || !App.enemyChar) return;
    const playerRoute = App.routes[App.playerDie - 1];
    const enemyRoute = App.routes[App.enemyDie - 1];
    const overlay = showOverlay(
      '<div class="reveal-panel">' +
        '<header class="reveal-head">' +
          '<p class="eyebrow">FATE HAS BEEN SEALED</p>' +
          '<h2>命运已定</h2>' +
          '<p>两条签途在骰子落下的瞬间显现，五秒后进入对局。</p>' +
        '</header>' +
        '<div class="reveal-duel">' +
          '<div class="reveal-side reveal-player" style="' + charStyle(App.playerChar) + '">' +
            '<div class="reveal-char">' +
              '<div class="reveal-avatar">' + portraitImg(App.playerChar, 'reveal-portrait') + '<b>' + App.playerChar.glyph + '</b></div>' +
              '<div><span class="reveal-side-label">你的角色</span><strong>' + App.playerChar.name + '</strong><small>骰面 ' + App.playerDie + ' · ' + DATA.ROUTE_NUMERALS[App.playerDie - 1] + ' · ' + DATA.ROUTE_NAMES[App.playerDie - 1] + '</small></div>' +
            '</div>' +
            '<div class="reveal-route"><div class="reveal-route-head"><span>路线点数</span><span>总点数 ' + playerRoute.reduce(function (a, b) { return a + b; }, 0) + '</span></div><div class="reveal-cells">' + buildRevealRouteCells(playerRoute) + '</div></div>' +
          '</div>' +
          '<div class="reveal-vs"><span>VS</span><i></i></div>' +
          '<div class="reveal-side reveal-enemy" style="' + charStyle(App.enemyChar) + '">' +
            '<div class="reveal-char">' +
              '<div class="reveal-avatar">' + portraitImg(App.enemyChar, 'reveal-portrait') + '<b>' + App.enemyChar.glyph + '</b></div>' +
              '<div><span class="reveal-side-label">人机角色</span><strong>' + App.enemyChar.name + '</strong><small>骰面 ' + App.enemyDie + ' · ' + DATA.ROUTE_NUMERALS[App.enemyDie - 1] + ' · ' + DATA.ROUTE_NAMES[App.enemyDie - 1] + '</small></div>' +
            '</div>' +
            '<div class="reveal-route"><div class="reveal-route-head"><span>路线点数</span><span>总点数 ' + enemyRoute.reduce(function (a, b) { return a + b; }, 0) + '</span></div><div class="reveal-cells">' + buildRevealRouteCells(enemyRoute) + '</div></div>' +
          '</div>' +
        '</div>' +
        '<p class="reveal-note">进入对局后，人机的完整路线会隐藏；只会公开每回合用于判定先手的当前点数。</p>' +
        '<div class="countdown"><span class="countdown-number" id="countdown-number">5</span><div><strong>秒后进入对局</strong><i class="countdown-bar"><b id="countdown-bar"></b></i></div></div>' +
      '</div>',
      'reveal-backdrop'
    );
    overlay.classList.add('is-revealing');
    Sound.tag();
    let remaining = 5;
    const numberEl = $('#countdown-number', overlay);
    const barEl = $('#countdown-bar', overlay);
    if (barEl) barEl.style.width = '100%';
    routeCountdownTimer = setInterval(function () {
      remaining -= 1;
      if (numberEl) {
        numberEl.textContent = String(Math.max(remaining, 0));
        numberEl.classList.remove('is-pulse');
        void numberEl.offsetWidth;
        numberEl.classList.add('is-pulse');
      }
      if (barEl) barEl.style.width = (Math.max(remaining, 0) / 5 * 100) + '%';
      if (remaining <= 0) {
        clearInterval(routeCountdownTimer);
        routeCountdownTimer = null;
        closeOverlay();
        startBattle();
      }
    }, 1000);
  }

  /* ------------------------------------------------------------------ */
  /* 对局：初始化与渲染                                                  */
  /* ------------------------------------------------------------------ */

  function startBattle() {
    clearTimers();
    closeOverlay();
    const playerRoute = App.routes[App.playerDie - 1];
    const enemyRoute = App.routes[App.enemyDie - 1];
    const battleMode = (App.routeMode === 'ladder' || App.pendingMode === 'ladder' || App.mode === 'ladder') ? 'ladder' : 'normal';
    App.mode = battleMode;
    App.pendingMode = null;
    App.routeMode = null;
    if (battleMode === 'ladder') {
      // 正常进入对局：结束路线活动标记；已有的逃避惩罚（上一场退出造成）仍然保留给本场结算。
      const routeProfile = Ladder.clearActiveRoute(Ladder.loadProfile());
      Ladder.saveProfile(routeProfile);
      App.ladderProfile = routeProfile;
    }
    App.tag = Core.drawTag(Math.random);
    App.battle = Core.createBattle({
      playerChar: App.playerChar,
      enemyChar: App.enemyChar,
      playerRoute: playerRoute,
      enemyRoute: enemyRoute,
      tag: App.tag
    });
    // 模式随战斗对象保存：即使中途页面状态被切换，本场仍按开局时的模式结算。
    App.battle.ladderMode = battleMode === 'ladder';
    App.battle.ladderAwarded = false;
    App.inputLocked = true;
    App.botScheduled = false;
    App.ladderAwarded = false;
    App.ladderResult = null;
    goScreen('battle');
    setupBattleScreen();
    playBattleIntro();
  }

  function setupBattleScreen() {
    const battle = App.battle;
    if (!battle) return;
    const screen = $('#screen-battle');
    const isAbyssBattle = !!battle.abyssMode;
    const isHardBattle = isAbyssBattle && !!(battle.abyss && battle.abyss.hard);
    screen.classList.toggle('is-abyss', isAbyssBattle);
    screen.classList.toggle('is-hard', isHardBattle);
    const roundTotal = $('#battle-round-total');
    if (roundTotal) roundTotal.textContent = isHardBattle ? '/ ' + (battle.maxRounds || 50) : (isAbyssBattle ? '/ ∞' : '/ ' + (battle.maxRounds || 25));
    const abyssScoreCard = $('#abyss-score-card');
    if (abyssScoreCard) abyssScoreCard.hidden = !isAbyssBattle;
    const abyssScoreTarget = $('#abyss-score-target');
    if (abyssScoreTarget) abyssScoreTarget.textContent = isHardBattle ? '未达标' : '/ ' + DATA.ABYSS.SCORE_THRESHOLD + ' 分';
    const enemySideTag = $('#battle-enemy-side-tag');
    if (enemySideTag) enemySideTag.textContent = isHardBattle ? '绝境渊主' : (isAbyssBattle ? '渊主' : '人机');
    const playerChaosMax = $('#player-chaos-max');
    const enemyChaosMax = $('#enemy-chaos-max');
    if (playerChaosMax) playerChaosMax.textContent = '/ ' + Core.getChaosThreshold(battle);
    if (enemyChaosMax) enemyChaosMax.textContent = '/ ' + Core.getChaosThreshold(battle);
    const harmChaosMax = $('#player-harm-chaos-max');
    const harmThresholdSetup = Core.getChaosHarmThreshold(battle);
    if (harmChaosMax) harmChaosMax.textContent = '/ ' + (harmThresholdSetup || 6);
    const harmBadgeSetup = $('#player-harm-chaos-badge');
    if (harmBadgeSetup) harmBadgeSetup.hidden = harmThresholdSetup <= 0;
    screen.style.setProperty('--player-accent', battle.player.color);
    screen.style.setProperty('--player-accent-soft', battle.player.char.colorSoft);
    screen.style.setProperty('--enemy-accent', battle.enemy.color);
    screen.style.setProperty('--enemy-accent-soft', battle.enemy.char.colorSoft);

    setAvatar($('#battle-player-avatar'), battle.player.char);
    setAvatar($('#battle-enemy-avatar'), battle.enemy.char);
    setStageArt('#stage-art-player', battle.player.char);
    setStageArt('#stage-art-enemy', battle.enemy.char);
    $('#battle-player-name').textContent = battle.player.name;
    $('#battle-enemy-name').textContent = battle.enemy.name;
    $('#battle-player-title').textContent = battle.player.char.title;
    $('#battle-enemy-title').textContent = battle.enemy.char.title;

    $('#player-passive-chip').textContent = battle.player.char.passive.name;
    $('#player-passive-chip').title = stripHtml(battle.player.char.passive.descHtml);
    $('#enemy-passive-chip').textContent = battle.enemy.char.passive.name;
    $('#enemy-passive-chip').title = stripHtml(battle.enemy.char.passive.descHtml);

    const modeBadge = $('#battle-mode-badge');
    if (modeBadge) {
      const isLadderBattle = !!(battle && battle.ladderMode);
      const ladderProfile = isLadderBattle ? Ladder.loadProfile() : null;
      const penalty = !!(ladderProfile && ladderProfile.penaltyPending);
      const isHardBattleBadge = isAbyssBattle && !!(battle.abyss && battle.abyss.hard);
      modeBadge.textContent = isHardBattleBadge ? '绝境' : (isAbyssBattle ? '深渊' : (isLadderBattle ? (penalty ? '天梯·惩罚' : '天梯') : '普通'));
      modeBadge.classList.toggle('is-abyss', isAbyssBattle);
      modeBadge.classList.toggle('is-hard', isHardBattleBadge);
      modeBadge.classList.toggle('is-ladder', isLadderBattle);
      if (isHardBattleBadge) {
        modeBadge.title = '绝境试炼 · 50 回合上限 · 渊主 HP 1000 · 击败渊主 +200 · 双混沌 · 仅计分数 · 无星无杯';
      } else if (isAbyssBattle) {
        modeBadge.title = '深渊试炼 · 无签运 · 仅有益混沌 · 不参与天梯';
      } else if (isLadderBattle) {
        modeBadge.title = '天梯赛 · ' + Ladder.rankLabel(ladderProfile) +
          (penalty ? ' · 本场为逃避惩罚场次：不计星' : '');
      } else {
        modeBadge.title = '普通对战 · 不计天梯段位';
      }
    }

    setTagDisplay();
    $('#surrender-button').disabled = false;
    $('#end-turn-button').disabled = true;
    $('#battle-log').innerHTML = '';
    updateBattleLog();
    updateBattleUI();
  }

  function setTagDisplay() {
    const tag = App.battle ? App.battle.tag : null;
    if (!tag) return;
    const banner = $('#battle-tag-banner');
    banner.className = 'battle-tag-banner tone-' + tag.tone;
    $('#tag-banner-seal').textContent = tag.name;
    $('#tag-banner-name').textContent = tag.name + '签';
    $('#tag-banner-effect').innerHTML = tag.effectHtml;
    const detail = $('#tag-detail-card');
    detail.className = 'tag-detail-card tone-' + tag.tone;
    $('#tag-detail-name').textContent = tag.name + '签';
    $('#tag-detail-effect').innerHTML = tag.effectHtml;
    const inline = $('#route-tag-inline');
    if (App.battle && App.battle.abyssMode) {
      inline.textContent = '无签运 · 后段点数更高';
      inline.className = 'route-tag-inline tone-text-ink';
    } else {
      inline.textContent = tag.name + ' · ' + tag.short;
      inline.className = 'route-tag-inline tone-text-' + tag.tone;
    }
  }

  function playBattleIntro() {
    const battle = App.battle;
    const isAbyssBattle = !!battle.abyssMode;
    const isHardBattle = isAbyssBattle && !!(battle.abyss && battle.abyss.hard);
    const overlay = showOverlay(
      '<div class="duel-intro">' +
        '<div class="intro-fighter intro-player" style="' + charStyle(battle.player.char) + '">' +
          '<div class="intro-orbit">' + portraitImg(battle.player.char, 'intro-portrait') + '<span class="intro-glyph">' + battle.player.glyph + '</span></div>' +
          '<span class="intro-label">你</span>' +
          '<strong>' + battle.player.name + '</strong>' +
          '<small>' + battle.player.char.title + '</small>' +
        '</div>' +
        '<div class="intro-center"><span class="intro-vs">VS</span><p>' + (isHardBattle ? '50 回合上限 · 渊主 HP 1000' : (isAbyssBattle ? '无回合限制 · 每 25 回合重随机' : '第 1 / 25 回合')) + '</p><em>' + (isHardBattle ? '绝境试炼' : (isAbyssBattle ? '深渊试炼' : '签途对弈')) + '</em></div>' +
        '<div class="intro-fighter intro-enemy" style="' + charStyle(battle.enemy.char) + '">' +
          '<div class="intro-orbit">' + portraitImg(battle.enemy.char, 'intro-portrait') + '<span class="intro-glyph">' + battle.enemy.glyph + '</span></div>' +
          '<span class="intro-label">' + (isHardBattle ? '绝境渊主' : (isAbyssBattle ? '渊主' : '人机')) + '</span>' +
          '<strong>' + battle.enemy.name + '</strong>' +
          '<small>' + battle.enemy.char.title + '</small>' +
        '</div>' +
        '<p class="intro-caption">' + (isHardBattle ? '绝境 · 50 回合 · 只计分数' : (isAbyssBattle ? '深渊 · 三星试炼' : '六道签华 · 一局定签途')) + '</p>' +
      '</div>',
      'duel-intro-backdrop'
    );
    overlay.classList.add('is-intro');
    Sound.round();
    later(function () {
      if (isAbyssBattle) {
        if (!App.battle || App.battle !== battle) return;
        closeOverlay();
        Core.startNextRound(battle);
        updateBattleUI();
        animateRoundEnter();
        App.inputLocked = false;
        later(handleTurnState, 700);
        return;
      }
      showTagReveal();
    }, 980);
  }

  function showTagReveal() {
    const tag = App.tag;
    if (!tag || !App.battle) return;
    const overlay = showOverlay(
      '<div class="tag-reveal-wrap tone-' + tag.tone + '">' +
        '<div class="tag-reveal-glow"></div>' +
        '<div class="tag-scroll">' +
          '<span class="tag-scroll-top">开局抽签 · 只对你生效</span>' +
          '<div class="tag-seal"><span>' + tag.name + '</span><i></i></div>' +
          '<h2>' + tag.name + '签</h2>' +
          '<p class="tag-effect">' + tag.effectHtml + '</p>' +
          '<p class="tag-flavor">' + tag.flavor + '</p>' +
          '<span class="tag-persist">效果持续整局</span>' +
        '</div>' +
      '</div>',
      'tag-reveal-backdrop'
    );
    overlay.classList.add('is-flipping');
    Sound.tag();
    later(function () {
      if (!App.battle) return;
      closeOverlay();
      Core.startNextRound(App.battle);
      updateBattleUI();
      animateRoundEnter();
      App.inputLocked = false;
      later(handleTurnState, 700);
    }, 2250);
  }

  function animateRoundEnter() {
    const arena = $('#battle-arena');
    if (!arena) return;
    arena.classList.remove('is-round-enter');
    void arena.offsetWidth;
    arena.classList.add('is-round-enter');
    Sound.round();
  }

  function updateBattleUI() {
    const battle = App.battle;
    if (!battle) return;
    const round = battle.round;

    $('#battle-round-number').textContent = round ? round.number : '1';
    updateHp('player');
    updateHp('enemy');

    const playerPoints = Core.getPointInfo(battle, 'player');
    const enemyPoints = Core.getPointInfo(battle, 'enemy');
    $('#player-action-points').textContent = round ? playerPoints.total : '?';
    $('#enemy-action-points').textContent = round ? enemyPoints.total : '?';
    const isAbyssBattle = !!battle.abyssMode;
    if (round) {
      $('#player-points-note').textContent = '本回合点数';
      $('#player-points-note').title = isAbyssBattle
        ? '第 ' + round.number + ' 回合初始 ' + round.playerInitial + ' 点（深渊自动随机路线）；本回合用不完即作废。'
        : '第 ' + round.number + ' 格初始 ' + round.playerInitial +
          ' 点，结算签运与混沌后为 ' + round.playerPoints + ' 点；本回合用不完即作废。';
      $('#enemy-points-note').textContent = '本回合点数 · 隐藏';
    } else {
      $('#player-points-note').textContent = '本回合可用';
      $('#enemy-points-note').textContent = '隐藏路线';
    }

    $('#round-player-point').textContent = round ? round.playerPoints : '?';
    $('#round-enemy-point').textContent = round ? round.enemyPoints : '?';
    if (round) {
      $('#round-player-initial').textContent = '格点 ' + round.playerInitial +
        (round.playerCellPoints !== round.playerInitial ? ' → ' + round.playerCellPoints : '');
      $('#round-enemy-initial').textContent = '格点 ' + round.enemyInitial +
        (round.enemyCellPoints !== round.enemyInitial ? ' → ' + round.enemyCellPoints : '');
    } else {
      $('#round-player-initial').textContent = '初始 —';
      $('#round-enemy-initial').textContent = '初始 —';
    }
    $('#round-first-mark').textContent = round ? (round.first === 'player' ? '你先手' : '对手先手') : '先手';
    $('#initiative-text').textContent = round
      ? (round.tie ? '点数相同 · 硬币决定先手' : '初始点数高者先手')
      : '等待开局';

    const prompt = $('#turn-prompt-text');
    const battlePrompt = $('#turn-prompt');
    battlePrompt.classList.remove('is-player', 'is-enemy');
    if (battle.phase === 'finished') {
      prompt.textContent = '对局结束';
    } else if (battle.phase === 'player') {
      prompt.textContent = '轮到你行动';
      battlePrompt.classList.add('is-player');
    } else if (battle.phase === 'enemy') {
      prompt.textContent = isAbyssBattle ? '渊主正在行动…' : '人机正在行动…';
      battlePrompt.classList.add('is-enemy');
    } else {
      prompt.textContent = '准备中…';
    }

    $('#battle-arena').classList.toggle('is-player-turn', battle.phase === 'player');
    $('#battle-arena').classList.toggle('is-enemy-turn', battle.phase === 'enemy');
    $('#player-combatant').classList.toggle('is-turn', battle.phase === 'player');
    $('#enemy-combatant').classList.toggle('is-turn', battle.phase === 'enemy');

    updateStats('player');
    updateStats('enemy');
    updatePassiveStates();
    updateMarkChips();
    updateChaosUI();
    updateDuelStage();
    renderPlayerRoute();
    renderSkillBar();
    updateBattleLog();
    updateTurnOrder();
    updateHint();
    // 深渊/绝境：右侧实时显示本局当前得分（按已结算回合累计；结束后取最终回合数）。
    const scoreCard = $('#abyss-score-card');
    const hardBattle = isAbyssBattle && !!(battle.abyss && battle.abyss.hard);
    if (scoreCard) scoreCard.hidden = !isAbyssBattle;
    if (isAbyssBattle) {
      const scoreRounds = battle.phase === 'finished' && battle.result
        ? battle.result.rounds
        : (battle.round ? battle.round.number : 0);
      const liveDefeated = hardBattle && battle.winner === 'player';
      const liveScore = hardBattle
        ? Abyss.computeHardScore(battle.damageByRound || {}, scoreRounds, liveDefeated)
        : Abyss.computeScore(battle.damageByRound || {}, scoreRounds);
      const liveScoreEl = $('#abyss-live-score');
      if (liveScoreEl) liveScoreEl.textContent = Abyss.formatScore(liveScore);
      const scoreLabel = $('#abyss-score-label');
      const scoreTarget = $('#abyss-score-target');
      const scoreNote = $('#abyss-score-note');
      if (scoreCard) {
        scoreCard.classList.remove('hard-tier-gray', 'hard-tier-silver', 'hard-tier-gold', 'hard-tier-red', 'hard-tier-rainbow');
      }
      if (hardBattle) {
        const tier = Abyss.hardScoreTier(liveScore);
        if (scoreCard) scoreCard.classList.add('hard-tier-' + tier.key);
        if (scoreLabel) scoreLabel.textContent = '绝境得分';
        if (scoreTarget) scoreTarget.textContent = tier.label;
        if (scoreNote) scoreNote.textContent = '高分段压缩计分（≤1500原样 / 1500~2000×60% / >2000×57%） · 击败渊主额外 +200 · 银 1200–1500 · 金 1501–1800 · 红 1801–2000 · 彩 2000+';
      } else {
        if (scoreLabel) scoreLabel.textContent = '本局得分';
        if (scoreTarget) scoreTarget.textContent = '/ ' + DATA.ABYSS.SCORE_THRESHOLD + ' 分';
        if (scoreNote) scoreNote.textContent = '实时累计 · 25 回合内完成更易高分';
      }
    }
    $('#player-route-cells').classList.toggle('is-locked', battle.phase === 'enemy' || battle.phase === 'finished');

    $('#end-turn-button').disabled = battle.phase !== 'player' || App.inputLocked;
    $('#surrender-button').disabled = battle.phase === 'finished';
  }

  function updateHp(side) {
    const battle = App.battle;
    if (!battle) return;
    const fighter = side === 'player' ? battle.player : battle.enemy;
    const fill = $('#' + side + '-hp-fill');
    const text = $('#' + side + '-hp-text');
    const ratio = Math.max(0, Math.min(1, fighter.hp / fighter.maxHp));
    if (fill) {
      fill.style.width = (ratio * 100).toFixed(2) + '%';
      fill.classList.toggle('is-low', ratio <= 0.25);
    }
    if (text) text.textContent = fighter.hp + ' / ' + fighter.maxHp;
  }

  function updateDuelStage() {
    const battle = App.battle;
    const stage = $('#duel-stage');
    if (!battle || !stage) return;
    const sigil = $('#stage-sigil');
    const kicker = $('#stage-kicker');
    const line = $('#stage-line');
    const last = $('#stage-last');
    stage.classList.remove('is-player', 'is-enemy', 'is-finished');
    if (battle.phase === 'player') {
      stage.classList.add('is-player');
      sigil.textContent = battle.player.glyph;
      kicker.textContent = 'YOUR TURN';
      line.textContent = '轮到你行动 · 行动点 ' + battle.pools.player;
    } else if (battle.phase === 'enemy') {
      stage.classList.add('is-enemy');
      sigil.textContent = battle.enemy.glyph;
      kicker.textContent = 'OPPONENT TURN';
      line.textContent = '人机正在行动';
    } else if (battle.phase === 'finished') {
      stage.classList.add('is-finished');
      sigil.textContent = '终';
      kicker.textContent = 'BATTLE OVER';
      line.textContent = battle.winner === 'player' ? '胜负已定 · 你赢了' : battle.winner === 'draw' ? '二十五格走尽 · 平局' : '胜负已定';
    } else {
      sigil.textContent = '弈';
      kicker.textContent = 'INK DUEL';
      line.textContent = '等待开局';
    }
    const lastLog = battle.logs.length ? battle.logs[battle.logs.length - 1].text : '命运落笔之前，先看清手中的点数。';
    last.textContent = lastLog;
  }

  function updateStats(side) {
    const battle = App.battle;
    const fighter = side === 'player' ? battle.player : battle.enemy;
    const skillDmg = Core.getEffectStat(battle, side, 'skillDmg');
    const healMod = Core.getEffectStat(battle, side, 'healing');
    const perm = side === 'player' ? battle.permSkillDmg.player : battle.permSkillDmg.enemy;
    const passive = fighter.char.passive;
    const html = '' +
      '<span><em>技能增伤</em><b class="' + (skillDmg !== 0 ? 'is-boosted' : '') + '">' +
        (skillDmg > 0 ? '+' : '') + Math.round(skillDmg * 100) + '%</b></span>' +
      '<span><em>回血修正</em><b class="' + (healMod !== 0 ? 'is-boosted' : '') + '">' +
        (healMod > 0 ? '+' : '') + Math.round(healMod * 100) + '%</b></span>' +
      (perm > 0 ? '<span><em>金币增伤</em><b class="is-boosted">+' + perm + '</b></span>' : '') +
      '<span><em>被动</em><b class="stat-passive">' + passive.name + '</b></span>';
    const target = $('#' + side + '-stats');
    if (target) target.innerHTML = html;
  }

  function updatePassiveStates() {
    const battle = App.battle;
    if (!battle) return;
    const playerPassive = $('#player-passive-chip');
    const enemyPassive = $('#enemy-passive-chip');
    const pActive = isPassiveActive(battle.player);
    const eActive = isPassiveActive(battle.enemy);
    playerPassive.classList.toggle('is-active', pActive);
    enemyPassive.classList.toggle('is-active', eActive);
    playerPassive.title = passiveTitle(battle.player);
    enemyPassive.title = passiveTitle(battle.enemy);
  }

  function updateMarkChips() {
    const battle = App.battle;
    if (!battle) return;
    [['player', battle.player], ['enemy', battle.enemy]].forEach(function (entry) {
      const dock = $('#' + entry[0] + '-mark-row');
      if (!dock) return;
      const fighter = entry[1];
      const chips = [];
      Object.keys(fighter.marks || {}).forEach(function (markId) {
        const count = fighter.marks[markId] || 0;
        if (count <= 0) return;
        const def = Core.findMarkDef(markId);
        if (!def) return;
        chips.push(
          '<span class="mark-chip is-lit" data-mark-id="' + markId + '" style="--mark-color:' + def.color + '" title="' +
            stripHtml(def.descHtml) + '">' +
            '<i>' + def.glyph + '</i>' + def.name + ' ×' + count +
          '</span>'
        );
      });
      if (fighter.flags.mindActive) {
        chips.push(
          '<span class="mark-chip is-lit is-mind" title="【明心境】期间普通/强化技能变为·改；无法使用终结技；可消耗青溟剑势格挡并反击。">' +
            '<i>明</i>明心境 · 余 ' + (fighter.flags.mindRoundsLeft || 0) + ' 回合' +
          '</span>'
        );
      }
      dock.innerHTML = chips.join('');
      dock.hidden = chips.length === 0;
    });
  }

  function updateChaosUI() {
    const battle = App.battle;
    if (!battle) return;
    const threshold = Core.getChaosThreshold(battle);
    const isAbyssBattle = !!battle.abyssMode;
    const isHardBattle = isAbyssBattle && !!(battle.abyss && battle.abyss.hard);
    const harmThreshold = Core.getChaosHarmThreshold(battle);
    const playerChaosLabel = $('#player-chaos-label');
    if (playerChaosLabel) playerChaosLabel.textContent = isHardBattle ? '有益' : '混沌';
    [['player', battle.player], ['enemy', battle.enemy]].forEach(function (entry) {
      const side = entry[0];
      const value = (isAbyssBattle && side === 'enemy') ? 0 : (battle.chaos[side] || 0);
      const effects = Core.getActiveEffects(battle, side);
      const shield = Core.getShield(battle, side);
      const badge = $('#' + side + '-chaos-badge');
      const valueEl = $('#' + side + '-chaos-value');
      const fill = $('#' + side + '-chaos-fill');
      const chips = $('#' + side + '-effect-chips');
      const shieldEl = $('#' + side + '-shield-chip');
      if (valueEl) valueEl.textContent = value;
      if (fill) fill.style.width = clampPercent(value / threshold) + '%';
      if (badge) {
        badge.classList.toggle('is-beneficial', isHardBattle && side === 'player');
        badge.classList.toggle('is-charged', value >= threshold * 0.75);
        if (isHardBattle && side === 'player') {
          badge.title = '有益混沌 ' + value + ' / ' + threshold + ' · 每消耗 1 点行动点 +1 · 达到 ' + threshold + ' 获得一个有益效果 · 点击查看';
        } else if (isAbyssBattle && side === 'enemy') badge.title = '渊主不受混沌影响';
        else if (isAbyssBattle) badge.title = '深渊混沌 ' + value + ' / ' + threshold + ' · 仅有益效果 · 点击查看';
        else badge.title = '混沌 ' + value + ' / ' + threshold + ' · 点击查看当前效果';
      }
      if (shieldEl) {
        shieldEl.hidden = shield <= 0;
        shieldEl.textContent = '盾 ' + shield;
      }
      if (!chips) return;
      const shown = effects.slice(0, 4).map(function (effect) {
        const remaining = Core.effectRemainingText(battle, effect) || '下一次技能';
        return '<span class="chaos-effect-chip is-' + effect.kind + '" title="' +
          stripHtml(effect.descHtml) + '（' + remaining + '）">' +
          '<i>' + effect.glyph + '</i>' + effect.name +
        '</span>';
      });
      if (effects.length > 4) {
        shown.push('<span class="chaos-effect-chip is-more">+' + (effects.length - 4) + '</span>');
      }
      chips.innerHTML = shown.join('');
    });
    // 绝境有害混沌（红色）：仅在绝境显示第二个混沌值 UI，与有益混沌分开。
    const harmBadge = $('#player-harm-chaos-badge');
    const harmValueEl = $('#player-harm-chaos-value');
    const harmFill = $('#player-harm-chaos-fill');
    if (harmBadge) {
      harmBadge.hidden = !isHardBattle;
      if (isHardBattle) {
        const hv = (battle.chaosHarm && battle.chaosHarm.player) || 0;
        const ht = harmThreshold || 6;
        if (harmValueEl) harmValueEl.textContent = hv;
        if (harmFill) harmFill.style.width = clampPercent(hv / ht) + '%';
        harmBadge.classList.add('is-harmful');
        harmBadge.classList.toggle('is-charged', hv >= ht * 0.75);
        harmBadge.title = '有害混沌 ' + hv + ' / ' + ht + ' · 每次被渊主攻击 +1 · 达到 ' + ht + ' 获得一个有害效果 · 点击查看';
      }
    }
  }

  function clampPercent(value) {
    return Math.max(0, Math.min(100, value * 100)).toFixed(1);
  }

  function openChaosPanel(side) {
    const battle = App.battle;
    if (!battle) return;
    if (battle.abyssMode && side === 'enemy') return;
    const fighter = side === 'player' ? battle.player : battle.enemy;
    const effects = Core.getActiveEffects(battle, side);
    const shield = Core.getShield(battle, side);
    const threshold = Core.getChaosThreshold(battle);
    const isAbyssBattle = !!battle.abyssMode;
    const isHardBattle = isAbyssBattle && !!(battle.abyss && battle.abyss.hard);
    const harmThreshold = Core.getChaosHarmThreshold(battle);
    const harmValue = (battle.chaosHarm && battle.chaosHarm[side]) || 0;
    const currentRound = battle.round ? battle.round.number : 1;
    const list = effects.length
      ? effects.map(function (effect) {
          const remaining = Core.effectRemainingText(battle, effect) || '下一次技能';
          return '<div class="chaos-detail-row is-' + effect.kind + '">' +
            '<span class="chaos-detail-glyph">' + effect.glyph + '</span>' +
            '<div><strong>' + effect.name + '<em>' + (effect.kind === 'buff' ? '增益' : '减益') + '</em></strong>' +
            '<p>' + effect.descHtml + '</p><small>' + remaining + '</small></div>' +
          '</div>';
        }).join('')
      : '<p class="chaos-detail-empty">当前没有生效中的混沌效果。</p>';
    const shieldHtml = shield > 0
      ? '<p class="chaos-detail-shield">护盾：<b>' + shield + '</b> 点（优先抵挡伤害）</p>'
      : '';
    showOverlay(
      '<div class="modal-card chaos-detail-card">' +
        '<p class="eyebrow">CHAOS · ' + (side === 'player' ? 'YOU' : 'OPPONENT') + (isHardBattle ? ' · ABYSS HARD' : (isAbyssBattle ? ' · ABYSS' : '')) + '</p>' +
        '<h3>' + fighter.name + ' · 混沌' + (isHardBattle ? '（绝境 · 双混沌）' : (isAbyssBattle ? '（深渊）' : '')) + '</h3>' +
        (isHardBattle && side === 'player'
          ? '<div class="chaos-detail-head chaos-detail-head-dual">' +
              '<div class="chaos-dual-col is-beneficial"><span>有益混沌</span><div><b>' + (battle.chaos[side] || 0) + '</b><em>/ ' + threshold + '</em></div><small>每消耗 1 点行动点 +1；达到 ' + threshold + ' 随机获得一个<b>有益</b>效果</small></div>' +
              '<div class="chaos-dual-col is-harmful"><span>有害混沌</span><div><b>' + harmValue + '</b><em>/ ' + (harmThreshold || 6) + '</em></div><small>每次被渊主攻击 +1；达到 ' + (harmThreshold || 6) + ' 随机获得一个<b>有害</b>效果</small></div>' +
            '</div>'
          : '<div class="chaos-detail-head"><b>' + (battle.chaos[side] || 0) + '</b><span>/ ' + threshold + '</span>' +
              '<small>' + (isAbyssBattle
                ? '（深渊：每消耗 1 点行动点 +1；达到 ' + threshold + ' 随机获得一个<b>有益</b>混沌效果）'
                : '每消耗 1 点行动点 +1；达到 ' + threshold + ' 随机获得一个只作用于自己的效果') + '</small></div>') +
        shieldHtml +
        '<div class="chaos-detail-list">' + list + '</div>' +
        '<button class="primary-button" data-close-overlay type="button"><span>关闭</span></button>' +
      '</div>',
      'modal-backdrop chaos-backdrop'
    );
  }

  function isPassiveActive(fighter) {
    const passive = fighter.char.passive;
    if (!passive) return false;
    if (passive.type === 'substitution') return !fighter.flags.substitutionUsed;
    if (passive.type === 'timeBullet') {
      return !fighter.flags.timeBulletUsed && Core.getMark(fighter, 'clockbullet') >= 1;
    }
    if (passive.type === 'mindState') {
      return !!fighter.flags.mindActive || Core.getMark(fighter, 'sword') >= 6;
    }
    if (passive.type === 'abyssBoss') return true;
    return true;
  }

  function passiveTitle(fighter) {
    const passive = fighter.char.passive;
    if (!passive) return '';
    if (passive.type === 'substitution') {
      return passive.name + (fighter.flags.substitutionUsed ? '：本场已消耗' : '：替身待发');
    }
    if (passive.type === 'timeBullet') {
      const count = Core.getMark(fighter, 'clockbullet');
      if (fighter.flags.timeBulletUsed) {
        return passive.name + '：时之弹 ' + count + ' / 12 层（本场免死已触发）';
      }
      return passive.name + '：时之弹 ' + count + ' / 12 层' +
        (count >= 12 ? '（满层，下次获得将自动终结技）' : (count >= 1 ? '（致命伤害可触发免死效果，整场一次）' : '（尚无层数）'));
    }
    if (passive.type === 'mindState') {
      const sword = Core.getMark(fighter, 'sword');
      const qm = Core.getMark(fighter, 'qingming');
      if (fighter.flags.mindActive) {
        return passive.name + '：明心境（剩余 ' + (fighter.flags.mindRoundsLeft || 0) + ' 回合）· 青溟剑势 ' + qm + ' / 6 · 剑势 ' + sword + ' / 9';
      }
      return passive.name + '：剑势 ' + sword + ' / 9 · 普通技能进度 ' + (fighter.flags.normalProgress || 0) + ' / 3' +
        (sword >= 6 ? '（长按普通技能可进入明心境）' : '');
    }
    return passive.name + '：' + stripHtml(passive.descHtml);
  }

  function renderPlayerRoute() {
    const battle = App.battle;
    if (!battle) return;
    const isAbyss = !!battle.abyssMode;
    const blockSize = isAbyss ? ((battle.abyss && battle.abyss.roundBlock) || 25) : 25;
    const tag = battle.tag;
    // 深渊：一次只显示当前这一组 25 格（第 1-25 / 26-50 / 51-75… 格）；整组点数已在进入战斗/新一组时随机完成。
    const blockStart = isAbyss ? Math.floor(Math.max(0, battle.roundIndex) / blockSize) * blockSize : 0;
    const current = isAbyss
      ? (battle.roundIndex < 0 ? -1 : battle.roundIndex - blockStart)
      : battle.roundIndex;
    const route = isAbyss ? battle.player.route.slice(blockStart, blockStart + blockSize) : battle.player.route;
    const cells = route.map(function (initial, index) {
      const final = Core.effectiveCellPoints(initial, tag);
      const isCurrent = index === current;
      const stateClass = index < current ? 'is-passed' : isCurrent ? 'is-current' : 'is-future';
      const changed = !isAbyss && final !== initial;
      const labelIndex = isAbyss ? index + 1 : index + 1;
      const title = isAbyss
        ? '本组第 ' + labelIndex + ' 格' + (blockStart > 0 ? '（总第 ' + (blockStart + index + 1) + ' 格）' : '') + ' · 点数 ' + initial
        : '第 ' + labelIndex + ' 格 · 初始 ' + initial + (changed ? ' · 签运后 ' + final : '');
      return '' +
        '<div class="route-cell ' + stateClass + '" data-cell="' + labelIndex + '" title="' + title + '">' +
          '<span class="cell-index">' + labelIndex + '</span>' +
          '<span class="cell-base">' + initial + '</span>' +
          (changed ? '<span class="cell-final">' + final + '</span>' : '') +
          (index === current ? '<span class="cell-cursor"></span>' : '') +
        '</div>';
    }).join('');
    $('#player-route-cells').innerHTML = cells;
    const titleEl = document.querySelector('.route-strip-title');
    if (titleEl) {
      if (isAbyss) {
        titleEl.innerHTML = '<span class="route-dot"></span>渊途<span class="route-sub">第 ' + (blockStart + 1) + '–' + (blockStart + blockSize) + ' 格 · 每 25 格重随机</span>';
      } else {
        titleEl.innerHTML = '<span class="route-dot"></span>你的签途<span class="route-sub">六道之一 · 二十五格</span>';
      }
    }
    if (isAbyss) {
      const inline = $('#route-tag-inline');
      if (inline) {
        inline.textContent = '无签运 · 后段点数更高';
        inline.className = 'route-tag-inline tone-text-ink';
      }
    }
    const progressCell = current < 0 ? 0 : Math.max(1, Math.min(blockSize, current + 1));
    $('#route-progress-text').textContent = progressCell + ' / ' + blockSize;
  }

  function renderSkillBar() {
    const battle = App.battle;
    if (!battle) return;
    const skills = Core.getSkills(battle, 'player');
    const isYeling = battle.player.char.id === 'yeshunguang';
    const canMindEntry = Core.canEnterMindState(battle, 'player');
    const html = skills.map(function (skill) {
      const availability = Core.getSkillAvailability(battle, 'player', skill);
      // 叶瞬光：剑势≥6 时长按普通技能可进入明心境；即使点数不足也允许长按。
      const longPressEligible = isYeling && skill.slot === 'normal' && !skill.variant && canMindEntry;
      const disabled = App.inputLocked || (!availability.ok && !longPressEligible);
      const costMain = skill.cost === 'all'
        ? '全部'
        : String(availability.cost != null ? availability.cost : skill.cost);
      const costUnit = skill.cost === 'all' ? '' : '<small>点</small>';
      let lockText = availability.text;
      if (availability.ok && App.inputLocked) lockText = '结算中';
      if (availability.reason === 'cooldown' || availability.reason === 'resource') lockText = '';
      if (longPressEligible && !availability.ok) lockText = '长按 1.5 秒进入明心境';
      const tags = [];
      if (skill.variant) tags.push('<span class="skill-variant-tag">变体</span>');
      if (longPressEligible) tags.push('<span class="skill-longpress-tag">长按 1.5s · 明心境</span>');
      if (skill.oncePerTurn) tags.push('<span class="skill-once-tag">每回合一次</span>');
      const useCount = availability.useCount || 0;
      if (useCount > 0 && !skill.noEscalation) {
        tags.push('<span class="skill-escalation">本回合第 ' + (useCount + 1) + ' 次 · +' + useCount + '</span>');
      }
      if (availability.cdLeft > 0) {
        tags.push('<span class="skill-cd-tag is-cooling">冷却 ' + availability.cdLeft + '</span>');
      } else if (skill.cd) {
        tags.push('<span class="skill-cd-tag is-ready">冷却 ' + skill.cd + '</span>');
      }
      if (availability.requirements && availability.reason === 'resource') {
        tags.push('<span class="skill-req">' + availability.requirements + '</span>');
      }
      const titleText = skill.name + ' · ' + (availability.ok ? '本次消耗 ' + (skill.cost === 'all' ? '全部点数' : availability.cost + ' 点') : availability.text) +
        (longPressEligible ? '；长按 1.5 秒可进入【明心境】' : '');
      return '' +
        '<button class="skill-button skill-type-' + skill.type +
          (skill.variant ? ' is-variant' : '') +
          (disabled ? ' is-disabled' : '') +
          (availability.cdLeft > 0 ? ' is-cooling' : '') +
          (longPressEligible ? ' is-longpress-ready' : '') +
          (availability.reason === 'mind' ? ' is-mind-locked' : '') +
          '" type="button" data-skill-id="' + skill.id + '"' +
          (longPressEligible ? ' data-longpress="mind"' : '') +
          (disabled ? ' disabled' : '') +
          ' title="' + titleText + '">' +
          '<span class="skill-button-top"><span class="skill-kind">' + skillTypeLabel(skill.type) + '</span>' +
            '<span class="skill-cost"><b>' + costMain + '</b>' + costUnit + '</span></span>' +
          '<strong class="skill-name">' + skill.name + '</strong>' +
          '<span class="skill-brief">' + skill.brief + '</span>' +
          (tags.length ? '<span class="skill-tags">' + tags.join('') + '</span>' : '') +
          '<span class="skill-info-button" data-skill-info="' + skill.id + '" role="button" aria-label="查看技能详情">?</span>' +
          (!availability.ok ? '<span class="skill-lock">' + lockText + '</span>' : '') +
        '</button>';
    }).join('');
    $('#skill-bar').innerHTML = html;
    const endSmall = $('#end-turn-button small');
    if (endSmall) {
      endSmall.textContent = battle.phase === 'player'
        ? '点数不保留'
        : '将行动权交给对手';
    }
    const target = $('#battle-hint-text');
    if (battle.phase === 'player') {
      target.textContent = '行动点 ' + battle.pools.player +
        '（本回合有效，不保留）；技能按类型消耗点数与印记，终结技有冷却；混沌 ' +
        (battle.chaos.player || 0) + ' / ' + Core.CHAOS_THRESHOLD + '。';
    } else if (battle.phase === 'enemy') {
      target.textContent = '人机正在根据当前点数规划招式组合。';
    } else {
      target.textContent = '对局已经结束。';
    }
  }

  function openSkillInfo(skillId) {
    let skill = null;
    let owner = null;
    DATA.CHARACTERS.some(function (char) {
      const found = char.skills.find(function (item) { return item.id === skillId; });
      if (found) {
        skill = found;
        owner = char;
        return true;
      }
      return false;
    });
    if (!skill) return;
    Sound.click();
    const reqs = [];
    if (skill.requires) {
      skill.requires.forEach(function (req) {
        const def = Core.findMarkDef(req.id);
        reqs.push('需要 ' + (def ? def.name : req.id) + ' ' + req.count + ' 层');
      });
    }
    if (skill.chakraCost) reqs.push('需要 查克拉 ' + skill.chakraCost + ' 层');
    if (skill.cost === 'all') reqs.push('消耗当前全部行动点');
    if (skill.oncePerTurn) reqs.push('每回合最多使用 1 次');
    if (skill.selfHpCostPct) reqs.push('消耗 ' + Math.round(skill.selfHpCostPct * 100) + '% 当前生命（至少保留 1 点）');
    const consume = [];
    (skill.consumeTargetMarks || []).forEach(function (item) {
      const def = Core.findMarkDef(item.id);
      if (def) consume.push('目标全部【' + def.name + '】');
    });
    (skill.consumeSelfMarks || []).forEach(function (id) {
      const def = Core.findMarkDef(id);
      if (def) consume.push('自身全部【' + def.name + '】');
    });
    (skill.spendMarks || []).forEach(function (item) {
      const def = Core.findMarkDef(item.id);
      if (def) consume.push('【' + def.name + '】×' + item.count);
    });
    (skill.spendAllMarks || []).forEach(function (id) {
      const def = Core.findMarkDef(id);
      if (def) consume.push('自身全部【' + def.name + '】');
    });
    const notes = reqs.concat(consume);
    showOverlay(
      '<div class="modal-card detail-card skill-detail-card" style="' + charStyle(owner) + '">' +
        '<p class="eyebrow">SKILL DETAIL</p>' +
        '<div class="detail-skill-head"><span>' + skillTypeLabel(skill.type) + '</span><h3>' + skill.name + '</h3>' +
          skillExtraTags(skill) + '<b>' + skillPointText(skill) + '</b></div>' +
        '<p class="detail-subtitle">' + owner.name + ' · ' + owner.title + '</p>' +
        '<p class="detail-skill-brief">' + skill.brief + '</p>' +
        '<div class="detail-skill-desc">' + skill.descHtml + '</div>' +
        (notes.length ? '<p class="detail-note">' + notes.join(' · ') + '</p>' : '') +
        '<button class="primary-button" data-close-overlay type="button"><span>关闭</span></button>' +
      '</div>',
      'modal-backdrop detail-backdrop'
    );
  }

  function openPassiveInfo(side) {
    const battle = App.battle;
    if (!battle) return;
    const fighter = side === 'player' ? battle.player : battle.enemy;
    const passive = fighter.char.passive;
    if (!passive) return;
    Sound.click();
    showOverlay(
      '<div class="modal-card detail-card passive-detail-card" style="' + charStyle(fighter.char) + '">' +
        '<p class="eyebrow">PASSIVE DETAIL</p>' +
        '<h3>' + passive.name + '</h3>' +
        '<p class="detail-subtitle">' + fighter.name + '</p>' +
        '<div class="detail-skill-desc">' + passive.descHtml + '</div>' +
        '<button class="primary-button" data-close-overlay type="button"><span>关闭</span></button>' +
      '</div>',
      'modal-backdrop detail-backdrop'
    );
  }

  function openMarkInfo(markId) {
    const def = Core.findMarkDef(markId);
    if (!def) return;
    Sound.click();
    showOverlay(
      '<div class="modal-card detail-card mark-detail-card">' +
        '<p class="eyebrow">MARK DETAIL</p>' +
        '<div class="detail-mark-row is-large"><span class="detail-mark-glyph" style="--mark-color:' + def.color + '">' + def.glyph + '</span>' +
          '<div><h3>' + def.name + '</h3><p class="detail-subtitle">' + (def.target === 'self' ? '自身印记' : '目标印记') + ' · ' + markLimitText(def) + '</p></div></div>' +
        '<div class="detail-skill-desc">' + def.descHtml + '</div>' +
        '<button class="primary-button" data-close-overlay type="button"><span>关闭</span></button>' +
      '</div>',
      'modal-backdrop detail-backdrop'
    );
  }

  function openTagInfo() {
    const battle = App.battle;
    if (!battle || !battle.tag) return;
    const tag = battle.tag;
    Sound.click();
    showOverlay(
      '<div class="modal-card detail-card tag-detail-card tone-' + tag.tone + '">' +
        '<p class="eyebrow">SIGN DETAIL</p>' +
        '<div class="detail-tag-seal">' + tag.name + '</div>' +
        '<h3>' + tag.name + '签</h3>' +
        '<div class="detail-skill-desc">' + tag.effectHtml + '</div>' +
        '<p class="detail-flavor">' + tag.flavor + '</p>' +
        '<button class="primary-button" data-close-overlay type="button"><span>关闭</span></button>' +
      '</div>',
      'modal-backdrop detail-backdrop'
    );
  }

  function updateBattleLog() {
    const battle = App.battle;
    if (!battle) return;
    const log = $('#battle-log');
    const entries = battle.logs;
    log.innerHTML = entries.map(function (entry) {
      return '<div class="log-line tone-' + entry.tone + '"><span class="log-dot"></span><p>' + entry.text + '</p></div>';
    }).join('');
    log.scrollTop = log.scrollHeight;
  }

  function updateTurnOrder() {
    const battle = App.battle;
    if (!battle || !battle.round) {
      $('#turn-order-text').textContent = '等待开局';
      return;
    }
    const round = battle.round;
    const foe = battle.abyssMode ? '渊主' : '人机';
    const firstText = round.first === 'player' ? '你先手' : foe + '先手';
    const playerState = battle.acted.player ? '你已结束行动' : (battle.phase === 'player' ? '你行动中' : '你待行动');
    const enemyState = battle.acted.enemy ? foe + '已结束行动' : (battle.phase === 'enemy' ? foe + '行动中' : foe + '待行动');
    $('#turn-order-text').textContent = firstText + ' · ' + playerState + ' / ' + enemyState;
  }

  function updateHint() {
    const battle = App.battle;
    if (!battle) return;
    const hint = $('#battle-hint-text');
    if (!hint) return;
    const isAbyssBattle = !!battle.abyssMode;
    if (battle.phase === 'finished') {
      hint.textContent = '对局结束。';
    } else if (battle.phase === 'enemy') {
      hint.textContent = isAbyssBattle ? '渊主正在根据当前点数规划招式组合。' : '人机正在根据当前点数规划招式组合。';
    } else if (battle.phase === 'player') {
      // 深渊/绝境：星核稳固的回合承伤进度（叶瞬光明心境提示会提前 return，需显式追加）。
      const abyssCapText = function () {
        if (!isAbyssBattle || !battle.damageByRound || !battle.round) return '';
        const cap = (battle.abyss && battle.abyss.hard)
          ? (DATA.ABYSS_HARD.ROUND_DAMAGE_CAP || 110)
          : (DATA.ABYSS.ROUND_DAMAGE_CAP || 62);
        const dealt = battle.damageByRound[battle.round.number] || 0;
        return ' 本回合金核稳固 ' + dealt + ' / ' + cap + '（达到上限后本回合后续伤害为 0）。';
      };
      if (battle.player.char.id === 'yeshunguang') {
        if (battle.player.flags.mindActive) {
          hint.textContent = '【明心境】剩余 ' + (battle.player.flags.mindRoundsLeft || 0) +
            ' 回合 · 青溟剑势 ' + Core.getMark(battle.player, 'qingming') +
            ' 层：受到攻击时可格挡并反击；青溟剑势耗尽会提前结束；也可点击「结束回合」。' + abyssCapText();
          return;
        }
        if (Core.canEnterMindState(battle, 'player')) {
          hint.textContent = '【剑势】已有 ' + Core.getMark(battle.player, 'sword') +
            ' 层：长按普通技能 1.5 秒可进入【明心境】（消耗 6 层剑势与 10% 当前生命，造成 6 点伤害）；短按仍使用普通技能，也可点击「结束回合」。' + abyssCapText();
          return;
        }
      }
      const usable = Core.getAvailableSkills(battle, 'player');
      const chaos = battle.chaos.player || 0;
      const threshold = Core.getChaosThreshold(battle);
      if (!usable.length) {
        hint.textContent = '没有可发动的招式（可能是点数不足、冷却中或印记不足）；请点击「结束回合」。';
      } else if (isAbyssBattle && battle.abyss && battle.abyss.hard) {
        const hardRoundDealt = battle.damageByRound && battle.round ? (battle.damageByRound[battle.round.number] || 0) : 0;
        const hardRoundCap = DATA.ABYSS_HARD.ROUND_DAMAGE_CAP || 110;
        const harmChaos = (battle.chaosHarm && battle.chaosHarm.player) || 0;
        const harmThreshold = Core.getChaosHarmThreshold(battle) || 6;
        hint.textContent = '行动点 ' + battle.pools.player + '（本回合有效）；有益混沌 ' + chaos + ' / ' + threshold +
          '（消耗1点+1）；有害混沌 ' + harmChaos + ' / ' + harmThreshold + '（被攻击+1）；50 回合上限；本回合已造成 ' + hardRoundDealt + ' / ' + hardRoundCap + ' 点伤害（星核稳固，达到上限后本回合后续伤害为 0）；只计分数，无星无杯。';
      } else if (isAbyssBattle) {
        const abyssRoundDealt = battle.damageByRound && battle.round ? (battle.damageByRound[battle.round.number] || 0) : 0;
        const abyssRoundCap = DATA.ABYSS.ROUND_DAMAGE_CAP || 62;
        hint.textContent = '行动点 ' + battle.pools.player + '（本回合有效）；混沌 ' + chaos + ' / ' + threshold +
          '（每消耗 1 点 +1；仅有益效果）；无回合限制，每 25 回合重随机路线；本回合已造成 ' + abyssRoundDealt + ' / ' + abyssRoundCap + ' 点伤害（星核稳固，达到上限后本回合后续伤害为 0）；10 回合内击破渊主更易达成高分。';
      } else {
        hint.textContent = '行动点 ' + battle.pools.player + '（本回合有效，不保留）；混沌 ' + chaos + ' / ' + threshold +
          '（每消耗 1 点 +1）；技能冷却与印记条件可在技能栏查看。';
      }
    } else {
      hint.textContent = '准备中…';
    }
  }

  /* ------------------------------------------------------------------ */
  /* 对局：玩家行动 / 敌方 AI / 回合流转                                  */
  /* ------------------------------------------------------------------ */

  function triggerMindEntry() {
    const battle = App.battle;
    if (!battle || App.inputLocked || battle.phase !== 'player') return;
    if (!Core.canEnterMindState(battle, 'player')) return;
    const event = Core.performAction(battle, 'player', Core.MIND_ENTRY_ID);
    if (!event) {
      showToast('当前无法进入【明心境】。', 'warn');
      return;
    }
    App.inputLocked = true;
    Sound.click();
    updateBattleUI();
    playActionAnimation(event);
    if (event.finished) {
      later(function () {
        App.inputLocked = false;
        updateBattleUI();
        showResult();
      }, 1100);
      return;
    }
    later(function () {
      if (!App.battle || App.battle !== battle) return;
      App.inputLocked = false;
      updateBattleUI();
      // 不再自动结束玩家回合：由玩家点击「结束回合」。
    }, 850);
  }

  function onSkillClick(skillId) {
    const battle = App.battle;
    if (!battle || App.inputLocked || battle.phase !== 'player') return;
    if (Date.now() < suppressSkillClickUntil) return;
    const skill = battle.player.char.skills.find(function (item) { return item.id === skillId; });
    if (!skill) return;
    // 剑势足够时，普通技能可长按进明心境；短按若点数不足，提示长按而非报错。
    if (
      battle.player.char.id === 'yeshunguang' &&
      skillId === 'yeshunguang_normal' &&
      Core.canEnterMindState(battle, 'player')
    ) {
      const check = Core.getSkillAvailability(battle, 'player', skill);
      if (!check.ok) {
        showToast('剑势已满 6 层：长按普通技能 1.5 秒可进入【明心境】。', 'info');
        return;
      }
    }
    const event = Core.performAction(battle, 'player', skillId);
    if (!event) {
      showToast('当前无法发动这个招式。', 'warn');
      return;
    }
    App.inputLocked = true;
    Sound.click();
    updateBattleUI();
    playActionAnimation(event);
    if (event.finished) {
      later(function () {
        App.inputLocked = false;
        showResult();
      }, 1100);
      return;
    }
    if (event.forceEndTurn) {
      later(function () {
        App.inputLocked = false;
        updateBattleUI();
        endPlayerTurn(true);
      }, 900);
      return;
    }
    later(function () {
      App.inputLocked = false;
      updateBattleUI();
      // 不再自动结束玩家回合：即使没有可发动技能，也由玩家点击「结束回合」。
    }, 760);
  }

  function endPlayerTurn(auto) {
    const battle = App.battle;
    if (!battle || battle.phase !== 'player') return;
    if (App.inputLocked && !auto) return;
    App.inputLocked = true;
    const event = Core.endTurn(battle, 'player');
    updateBattleUI();
    Sound.click();
    if (!event) {
      App.inputLocked = false;
      return;
    }
    if (event.type === 'finished') {
      later(showResult, 600);
      return;
    }
    if (event.type === 'newRound') {
      animateRoundEnter();
      later(function () {
        App.inputLocked = false;
        handleTurnState();
      }, 900);
    } else {
      App.inputLocked = false;
      if (battle.phase === 'enemy') {
        later(handleTurnState, 650);
      } else {
        handleTurnState();
      }
    }
  }

  function handleTurnState() {
    const battle = App.battle;
    if (!battle || battle.phase === 'finished') {
      if (battle && battle.result) showResult();
      return;
    }
    App.inputLocked = battle.phase === 'enemy';
    updateBattleUI();
    if (battle.phase === 'enemy') {
      scheduleEnemyTurn(700);
    }
    // 玩家回合即使没有可发动技能也不自动结束；需玩家点击「结束回合」（除非技能/效果强制结束）。
  }

  function openBlockPrompt(battle, skill, prompt, onChoice) {
    const overlay = showOverlay(
      '<div class="modal-card block-card">' +
        '<span class="modal-seal">挡</span>' +
        '<p class="eyebrow">BLOCK</p>' +
        '<h3>是否格挡？</h3>' +
        '<p>对手即将使用「' + skill.name + '」。消耗 <span class="num">1</span> 层【青溟剑势】可格挡并自动反击 <span class="num">3</span> 点伤害：</p>' +
        '<p><b>12 点及以下伤害完全免疫；12 点以上伤害减免 50%。</b></p>' +
        '<p>当前【青溟剑势】：<b>' + prompt.layers + ' / 6</b> 层' +
          (prompt.layers <= 1 ? '（格挡后会耗尽并提前结束【明心境】）' : '') + '。</p>' +
        '<div class="modal-actions">' +
          '<button class="ghost-button" id="block-no" type="button">否 · 不格挡</button>' +
          '<button class="primary-button" id="block-yes" type="button"><span>是 · 格挡</span></button>' +
        '</div>' +
      '</div>',
      'modal-backdrop block-prompt'
    );
    // 必须明确选择：点击遮罩不关闭；Escape 视为“否”。
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) event.stopPropagation();
    });
    $('#block-no', overlay).addEventListener('click', function () {
      closeOverlay();
      Sound.click();
      onChoice('no');
    });
    $('#block-yes', overlay).addEventListener('click', function () {
      closeOverlay();
      Sound.click();
      onChoice('block');
    });
  }

  function executeEnemyAction(current, skill) {
    const event = Core.performAction(current, 'enemy', skill.id);
    current.blockDecision = null;
    if (!event) {
      finishEnemyTurn();
      return;
    }
    updateBattleUI();
    playActionAnimation(event);
    if (event.finished) {
      later(showResult, 1150);
      return;
    }
    if (event.forceEndTurn) {
      later(finishEnemyTurn, 900);
      return;
    }
    const remaining = Core.getAvailableSkills(current, 'enemy');
    if (remaining.length === 0) {
      later(finishEnemyTurn, 900);
    } else {
      later(function () { scheduleEnemyTurn(0); }, 900);
    }
  }

  function scheduleEnemyTurn(delay) {
    if (App.botScheduled) return;
    const battle = App.battle;
    if (!battle || battle.phase !== 'enemy') return;
    App.botScheduled = true;
    later(function () {
      App.botScheduled = false;
      const current = App.battle;
      if (!current || current.phase !== 'enemy') return;
      const skill = Core.chooseAiSkill(current);
      if (!skill) {
        finishEnemyTurn();
        return;
      }
      // 叶瞬光【明心境】：敌人攻击前弹出格挡确认（是/否），再执行敌方技能。
      const prompt = Core.getBlockPrompt(current, 'enemy', skill);
      if (prompt) {
        current.blockDecision = null;
        openBlockPrompt(current, skill, prompt, function (decision) {
          if (!App.battle || App.battle !== current || current.phase !== 'enemy') return;
          current.blockDecision = decision;
          executeEnemyAction(current, skill);
        });
        return;
      }
      current.blockDecision = null;
      executeEnemyAction(current, skill);
    }, delay || 0);
  }

  function finishEnemyTurn() {
    const battle = App.battle;
    if (!battle || battle.phase !== 'enemy') return;
    const event = Core.endTurn(battle, 'enemy');
    updateBattleUI();
    if (!event) return;
    if (event.type === 'finished') {
      later(showResult, 650);
      return;
    }
    if (event.type === 'newRound') {
      animateRoundEnter();
      later(handleTurnState, 900);
    } else {
      handleTurnState();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 特效与动画                                                          */
  /* ------------------------------------------------------------------ */

  function playActionAnimation(event) {
    const battle = App.battle;
    if (!battle) return;
    if (event.type === 'mindEntry') {
      const panel = event.side === 'player' ? $('#player-combatant') : $('#enemy-combatant');
      const arena = $('#battle-arena');
      arena.classList.remove('fx-vampire', 'fx-naruto', 'fx-shadow', 'fx-wanqing', 'fx-kurumi', 'fx-yeshunguang');
      arena.classList.add('fx-yeshunguang');
      if (panel) {
        panel.classList.remove('is-attacking');
        void panel.offsetWidth;
        panel.classList.add('is-attacking');
      }
      spawnCombatTag(arena, '进入【明心境】', event.side);
      if (event.swordCost > 0) spawnCombatTag(arena, '剑势 -' + event.swordCost, event.side);
      if (event.hpCost > 0) {
        spawnCombatTag(arena, '生命消耗 -' + event.hpCost, event.side);
        spawnDamageNumber($('#damage-layer'), event.hpCost, event.side, false, 0, '生命消耗');
      }
      const entryTargetSide = event.side === 'player' ? 'enemy' : 'player';
      const entryTargetPanel = entryTargetSide === 'player' ? $('#player-combatant') : $('#enemy-combatant');
      const entryLayer = $('#damage-layer');
      if (event.actualDamage != null) {
        if (entryTargetPanel) {
          entryTargetPanel.classList.remove('is-hit');
          void entryTargetPanel.offsetWidth;
          entryTargetPanel.classList.add('is-hit');
        }
        spawnCombatTag(arena, '明心境剑意 -' + event.actualDamage, entryTargetSide);
        spawnDamageNumber(entryLayer, event.actualDamage, entryTargetSide, false, 120, '剑意');
        const screenEl = $('#screen-battle');
        if (screenEl) {
          screenEl.classList.remove('is-shaking');
          void screenEl.offsetWidth;
          screenEl.classList.add('is-shaking');
        }
        Sound.hit(false);
      } else {
        Sound.click();
      }
      later(function () {
        if (panel) panel.classList.remove('is-attacking');
        if (entryTargetPanel) entryTargetPanel.classList.remove('is-hit');
        const screenEl = $('#screen-battle');
        if (screenEl) screenEl.classList.remove('is-shaking');
        arena.classList.remove('fx-yeshunguang');
      }, 700);
      return;
    }
    const attackerPanel = event.side === 'player' ? $('#player-combatant') : $('#enemy-combatant');
    const targetPanel = event.side === 'player' ? $('#enemy-combatant') : $('#player-combatant');
    const targetSide = event.side === 'player' ? 'enemy' : 'player';
    attackerPanel.classList.remove('is-attacking');
    void attackerPanel.offsetWidth;
    attackerPanel.classList.add('is-attacking');
    targetPanel.classList.remove('is-hit');
    void targetPanel.offsetWidth;
    targetPanel.classList.add('is-hit');
    const arena = $('#battle-arena');
    arena.classList.remove('fx-vampire', 'fx-naruto', 'fx-shadow', 'fx-wanqing', 'fx-kurumi', 'fx-yeshunguang');
    arena.classList.add('fx-' + battle[event.side].id);
    const stage = $('#duel-stage');
    if (stage) {
      stage.classList.remove('is-impact');
      void stage.offsetWidth;
      stage.classList.add('is-impact');
    }
    const screenEl = $('#screen-battle');
    screenEl.classList.remove('is-shaking', 'is-crit-flash');
    void screenEl.offsetWidth;
    if (event.critCount > 0 || event.forcedCrit) screenEl.classList.add('is-crit-flash');
    screenEl.classList.add('is-shaking');

    const damageLayer = $('#damage-layer');
    const hitCount = event.hits ? event.hits.length : 1;
    const totalShown = Math.min(hitCount, 6);
    for (let i = 0; i < totalShown; i += 1) {
      const hit = event.hits[i];
      spawnDamageNumber(damageLayer, hit.damage, targetSide, hit.crit, i * 80, hitCount > 1 ? '第 ' + (i + 1) + ' 段' : '');
    }
    if (event.heal > 0) {
      later(function () {
        spawnHealNumber(damageLayer, event.heal, event.side);
      }, 220);
    }
    if (event.skill && event.skill.noDamage) {
      spawnCombatTag(arena, '不造成伤害' + (event.skillName ? ' · ' + event.skillName : ''), event.side === 'player' ? 'player' : 'enemy');
    }
    if (event.flagApplied) {
      spawnCombatTag(arena, '旗令增伤', event.side === 'player' ? 'player' : 'enemy');
    }
    if (event.marksConsumed > 0) {
      spawnCombatTag(arena, '印记引爆 ×' + event.marksConsumed, event.side === 'player' ? 'player' : 'enemy');
    }
    if (event.autoUlt) {
      spawnCombatTag(arena, '时之弹满 · 自动终结技（半伤）', event.side === 'player' ? 'player' : 'enemy');
      later(function () {
        spawnDamageNumber(damageLayer, event.autoUlt.damage, event.side === 'player' ? 'enemy' : 'player', false, 0, '自动终结技');
      }, 140);
    }
    if (event.shieldAbsorbed > 0) {
      spawnCombatTag(arena, '护盾 -' + event.shieldAbsorbed, event.side === 'player' ? 'enemy' : 'player');
    }
    if (event.hpCost > 0) {
      spawnCombatTag(arena, '生命消耗 -' + event.hpCost, event.side === 'player' ? 'player' : 'enemy');
      spawnDamageNumber(damageLayer, event.hpCost, event.side, false, 0, '生命消耗');
    }
    if (event.swordGain > 0) {
      spawnCombatTag(arena, '剑势 +' + event.swordGain, event.side === 'player' ? 'player' : 'enemy');
    }
    if (event.mindEntry) {
      spawnCombatTag(arena, '进入【明心境】', event.side === 'player' ? 'player' : 'enemy');
    }
    if (event.mindBlocked) {
      spawnCombatTag(
        arena,
        event.mindBlockType === 'immune' ? '青溟格挡 · 完全免疫' : '青溟格挡 · 减免50%',
        targetSide
      );
    }
    if (event.counterDamage > 0) {
      spawnCombatTag(arena, '反击 ' + event.counterDamage, targetSide);
      later(function () {
        spawnDamageNumber(damageLayer, event.counterDamage, event.side, false, 0, '反击');
      }, 220);
    }
    (event.mindEnds || []).forEach(function (end) {
      spawnCombatTag(arena, '退出【明心境】', end.side);
      if (end.auto) {
        const autoTarget = end.side === 'player' ? 'enemy' : 'player';
        const isBurst = end.auto.kind === 'burst';
        spawnCombatTag(arena, isBurst ? '明心境结束 · 自动 10 伤害' : '自动终结技·改 12', end.side);
        later(function () {
          spawnDamageNumber(damageLayer, end.auto.damage || 0, autoTarget, false, 0, isBurst ? '明心境结束' : '自动终结技·改');
        }, 320);
      }
    });

    Sound.hit(event.critCount > 0 || event.forcedCrit);
    if (event.heal > 0) {
      later(function () { Sound.heal(); }, 220);
    }
    spawnImpact(targetSide, battle[event.side].color);

    later(function () {
      attackerPanel.classList.remove('is-attacking');
      targetPanel.classList.remove('is-hit');
      screenEl.classList.remove('is-shaking', 'is-crit-flash');
      arena.classList.remove('fx-vampire', 'fx-naruto', 'fx-shadow', 'fx-wanqing', 'fx-kurumi', 'fx-yeshunguang');
    }, 700);
  }

  function spawnDamageNumber(layer, amount, targetSide, crit, delay, label) {
    if (!layer) return;
    later(function () {
      const number = document.createElement('span');
      number.className = 'damage-number ' + (targetSide === 'enemy' ? 'on-enemy' : 'on-player') + (crit ? ' is-crit' : '');
      number.style.left = (42 + Math.random() * 22).toFixed(1) + '%';
      number.style.setProperty('--drift', (Math.random() * 50 - 25).toFixed(0) + 'px');
      number.innerHTML = (label ? '<small>' + label + '</small>' : '') + (crit ? '<em>暴击</em>' : '') + '<b>-' + amount + '</b>';
      layer.appendChild(number);
      setTimeout(function () { number.remove(); }, 1050);
    }, delay || 0);
  }

  function spawnHealNumber(layer, amount, side) {
    if (!layer) return;
    const number = document.createElement('span');
    number.className = 'damage-number is-heal ' + (side === 'player' ? 'on-player' : 'on-enemy');
    number.style.left = (46 + Math.random() * 14).toFixed(1) + '%';
    number.style.setProperty('--drift', (Math.random() * 30 - 15).toFixed(0) + 'px');
    number.innerHTML = '<em>回复</em><b>+' + amount + '</b>';
    layer.appendChild(number);
    setTimeout(function () { number.remove(); }, 1050);
  }

  function spawnCombatTag(arena, text, side) {
    const tag = document.createElement('span');
    tag.className = 'combat-fx-tag ' + (side === 'player' ? 'is-player' : 'is-enemy');
    tag.textContent = text;
    arena.appendChild(tag);
    setTimeout(function () { tag.remove(); }, 950);
  }

  function spawnImpact(targetSide, color) {
    const layer = $('#damage-layer');
    if (!layer) return;
    const burst = document.createElement('div');
    burst.className = 'impact-burst ' + (targetSide === 'enemy' ? 'on-enemy' : 'on-player');
    burst.style.left = (52 + Math.random() * 8).toFixed(1) + '%';
    for (let i = 0; i < 10; i += 1) {
      const dot = document.createElement('i');
      dot.style.setProperty('--angle', (i * 36 + Math.random() * 12).toFixed(0) + 'deg');
      dot.style.setProperty('--distance', (32 + Math.random() * 50).toFixed(0) + 'px');
      dot.style.setProperty('--color', color);
      burst.appendChild(dot);
    }
    layer.appendChild(burst);
    setTimeout(function () { burst.remove(); }, 800);
  }

  /* ------------------------------------------------------------------ */
  /* 结算 / 投降 / 玩法                                                  */
  /* ------------------------------------------------------------------ */

  function buildLadderResultHtml(details) {
    if (!details) return '';
    const isPromotion = !!details.promotion;
    const isPenalty = !!details.penaltyApplied;
    const penaltyLoss = isPenalty && details.result === 'loss';
    const delta = details.starDelta;
    let deltaClass = 'is-even';
    let deltaText = '±0';
    if (isPenalty && !penaltyLoss) {
      deltaClass = 'is-penalty';
      deltaText = '不计星';
    } else if (isPromotion) {
      deltaClass = 'is-promote';
      deltaText = '晋级';
    } else if (delta > 0) {
      deltaClass = 'is-up';
      deltaText = '+' + delta;
    } else if (delta < 0) {
      deltaClass = 'is-down';
      deltaText = String(delta);
    }
    const tags = [];
    if (isPenalty) {
      tags.push('<span class="ladder-tag is-penalty">' + (penaltyLoss ? '逃避惩罚场次' : '逃避惩罚 · 不计星') + '</span>');
    }
    if (details.result === 'win') {
      if (isPenalty) {
        tags.push('<span class="ladder-tag is-win">胜（不计星）</span>');
      } else {
        tags.push('<span class="ladder-tag is-win">胜 +3</span>');
        if (details.bonusStars > 0) tags.push('<span class="ladder-tag is-streak">连胜 +' + details.bonusStars + '</span>');
        if (isPromotion) tags.push('<span class="ladder-tag is-promote">晋级奖励</span>');
      }
    } else if (details.result === 'loss') {
      if (details.protected) tags.push('<span class="ladder-tag is-protect">段位保护</span>');
      else tags.push('<span class="ladder-tag is-lose">失败 -2</span>');
      tags.push('<span class="ladder-tag is-lose">连胜清空</span>');
    } else {
      if (isPenalty) {
        tags.push('<span class="ladder-tag is-draw">平（不计星）</span>');
      } else {
        tags.push('<span class="ladder-tag is-draw">平局 +' + (details.starDelta > 0 ? '1' : '0') + '</span>');
        if (details.capped) tags.push('<span class="ladder-tag is-protect">已达上限</span>');
      }
    }
    const promotionHtml = isPromotion
      ? '<div class="ladder-promotion">' +
          '<span class="ladder-promotion-burst"></span>' +
          '<strong>晋级成功</strong>' +
          '<p>' + details.promotion.fromLabel + ' → ' + details.promotion.toLabel + '</p>' +
        '</div>'
      : '';
    return '' +
      '<div class="ladder-result-card ' + (isPromotion ? 'is-promotion' : '') + '">' +
        '<div class="ladder-result-head"><span>天梯结算</span><small>' + Ladder.streakText(details.profile.streak) + '</small></div>' +
        '<div class="ladder-rank-change">' +
          '<div class="ladder-rank-box is-before"><span>赛前</span><strong>' + details.before.label + '</strong></div>' +
          '<div class="ladder-rank-arrow">→</div>' +
          '<div class="ladder-rank-box is-after"><span>赛后</span><strong>' + details.after.label + '</strong></div>' +
          '<div class="ladder-delta ' + deltaClass + '">' + deltaText + '</div>' +
        '</div>' +
        '<div class="ladder-tag-row">' + tags.join('') + '</div>' +
        '<p class="ladder-note">' + details.note + '</p>' +
        promotionHtml +
      '</div>';
  }

  function showResult() {
    const battle = App.battle;
    if (!battle || !battle.result) return;
    if (battle.abyssMode) {
      if (battle.abyss && battle.abyss.hard) showAbyssHardResult(battle);
      else showAbyssResult(battle);
      return;
    }
    clearTimers();
    updateBattleUI();
    App.inputLocked = true;
    const result = battle.result;
    const isWin = result.winner === 'player';
    const isDraw = result.winner === 'draw';
    const title = isWin ? '胜 利' : isDraw ? '平 局' : '败 北';
    const kicker = isWin ? 'VICTORY' : isDraw ? 'DRAW' : 'DEFEAT';
    const reason = result.reason === 'surrender'
      ? '你选择了投降，本局判负。'
      : result.reason === 'rounds'
        ? '二十五格签途走尽，双方均存活。'
        : isWin
          ? '对手的生命归零，这场六道签局由你写下结局。'
          : '你的生命归零，签途在此暂告一段落。';
    const resultClass = isWin ? 'is-win' : isDraw ? 'is-draw' : 'is-lose';
    const stats = battle.stats;

    // 以“这场战斗开局时锁定的模式”为准，避免退出路线等操作影响结算；
    // 结算标记挂在 battle 上，下一局（新的 battle 对象）一定重新结算，不会被上一局卡住。
    const isLadderBattle = !!(battle.ladderMode === true || (battle.ladderMode == null && App.mode === 'ladder'));
    let ladderDetails = App.ladderResult;
    if (isLadderBattle && !battle.ladderAwarded) {
      const profile = Ladder.loadProfile();
      ladderDetails = Ladder.applyResult(profile, Ladder.resultToKey(result.winner));
      Ladder.saveProfile(ladderDetails.profile);
      App.ladderProfile = ladderDetails.profile;
      App.ladderResult = ladderDetails;
      App.ladderAwarded = true;
      battle.ladderAwarded = true;
    }
    const ladderHtml = isLadderBattle ? buildLadderResultHtml(ladderDetails) : '';
    const modeNote = isLadderBattle
      ? '<span class="result-mode-chip is-ladder">天梯赛</span>'
      : '<span class="result-mode-chip">普通对战 · 不计天梯星数</span>';

    const overlay = showOverlay(
      '<div class="result-panel ' + resultClass + (isLadderBattle ? ' has-ladder' : '') + '">' +
        '<div class="result-petals" aria-hidden="true"></div>' +
        '<p class="eyebrow">' + kicker + (isLadderBattle ? ' · 天梯赛' : ' · 普通对战') + ' · 第 ' + result.rounds + ' 回合</p>' +
        '<h2 class="result-title">' + title + '</h2>' +
        '<p class="result-reason">' + reason + '</p>' +
        '<div class="result-duel">' +
          '<div class="result-fighter" style="' + charStyle(battle.player.char) + '"><span class="result-portrait">' + portraitImg(battle.player.char, 'result-portrait-img') + '<b>' + battle.player.glyph + '</b></span><strong>' + battle.player.name + '</strong><small>你 · HP ' + battle.player.hp + ' / ' + battle.player.maxHp + '</small></div>' +
          '<span class="result-vs">VS</span>' +
          '<div class="result-fighter" style="' + charStyle(battle.enemy.char) + '"><span class="result-portrait">' + portraitImg(battle.enemy.char, 'result-portrait-img') + '<b>' + battle.enemy.glyph + '</b></span><strong>' + battle.enemy.name + '</strong><small>人机 · HP ' + battle.enemy.hp + ' / ' + battle.enemy.maxHp + '</small></div>' +
        '</div>' +
        '<div class="result-stats">' +
          '<div><span>你的总伤害</span><strong>' + stats.playerDamage + '</strong></div>' +
          '<div><span>你的回复量</span><strong>' + stats.playerHealing + '</strong></div>' +
          '<div><span>混沌涌动</span><strong>' + stats.chaosEffects + ' 次</strong></div>' +
          '<div><span>本局签运</span><strong class="result-tag-name">' + battle.tag.name + '</strong></div>' +
        '</div>' +
        ladderHtml +
        '<div class="result-mode-row">' + modeNote + '</div>' +
        '<div class="result-actions">' +
          '<button class="primary-button" id="result-again" type="button"><span>再战一局</span><small>' + (isLadderBattle ? '继续天梯' : '重新选择角色') + '</small></button>' +
          '<button class="ghost-button result-home" id="result-home" type="button">返回主页</button>' +
        '</div>' +
        '<p class="result-footnote">签运只影响你 · 伤害与回复一律向上取整 · 行动点不跨回合保留</p>' +
      '</div>',
      'result-backdrop'
    );
    if (!isDraw) createResultPetals(overlay);
    if (isWin) Sound.win();
    else if (isDraw) Sound.draw();
    else Sound.lose();
    $('#result-again', overlay).addEventListener('click', function () {
      const wasLadder = !!(App.battle && App.battle.ladderMode);
      App.battle = null;
      App.mode = wasLadder ? 'ladder' : 'normal';
      App.pendingMode = App.mode;
      App.routeMode = null;
      openSelect();
    });
    $('#result-home', overlay).addEventListener('click', function () {
      App.battle = null;
      goHome();
    });
  }

  function createResultPetals(overlay) {
    const field = $('.result-petals', overlay);
    if (!field) return;
    for (let i = 0; i < 28; i += 1) {
      const petal = document.createElement('i');
      petal.style.left = (Math.random() * 100).toFixed(1) + '%';
      petal.style.setProperty('--delay', (Math.random() * 1.8).toFixed(2) + 's');
      petal.style.setProperty('--fall', (3.2 + Math.random() * 2.8).toFixed(2) + 's');
      petal.style.setProperty('--size', (5 + Math.random() * 8).toFixed(1) + 'px');
      field.appendChild(petal);
    }
  }

  function openSurrenderModal() {
    const battle = App.battle;
    if (!battle || battle.phase === 'finished') return;
    Sound.click();
    const overlay = showOverlay(
      '<div class="modal-card surrender-card">' +
        '<span class="modal-seal">降</span>' +
        '<p class="eyebrow">SURRENDER</p>' +
        '<h3>确认投降？</h3>' +
        '<p>' + (battle.abyssMode
          ? '投降后本局将按失败结算；已造成的伤害仍会计入本局得分，挑战记录按当前成绩保留。'
          : '投降后本局将直接判负，当前对局进度不会保留。') + '</p>' +
        '<div class="modal-actions">' +
          '<button class="ghost-button" id="surrender-cancel" type="button">取消</button>' +
          '<button class="danger-button" id="surrender-confirm" type="button">确认投降</button>' +
        '</div>' +
      '</div>',
      'modal-backdrop'
    );
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) closeOverlay();
    });
    $('#surrender-cancel', overlay).addEventListener('click', function () {
      closeOverlay();
      Sound.click();
    });
    $('#surrender-confirm', overlay).addEventListener('click', function () {
      if (!App.battle || App.battle.phase === 'finished') return;
      clearTimers();
      closeOverlay();
      Core.surrender(App.battle);
      updateBattleUI();
      App.inputLocked = true;
      Sound.lose();
      later(showResult, 420);
    });
  }

  /* ------------------------------------------------------------------ */
  /* 存档导入 / 导出                                                     */
  /* ------------------------------------------------------------------ */

  function savePayload() {
    return {
      app: '六道签华',
      saveVersion: 1,
      exportedAt: new Date().toISOString(),
      ladder: Ladder.loadProfile(),
      abyss: Abyss.loadState(),
      settings: { soundOn: !!App.soundOn }
    };
  }

  function encodeSavePayload(payload) {
    const json = JSON.stringify(payload);
    return 'LDJH1:' + btoa(unescape(encodeURIComponent(json)));
  }

  function decodeSaveText(text) {
    let value = String(text || '').trim();
    if (!value) throw new Error('存档码为空');
    if (value.indexOf('LDJH1:') === 0) value = value.slice(6);
    let json = value;
    if (value.charAt(0) !== '{') {
      json = decodeURIComponent(escape(atob(value)));
    }
    const payload = JSON.parse(json);
    if (!payload || typeof payload !== 'object') throw new Error('存档格式不正确');
    const rawLadder = payload.ladder || payload.profile || payload;
    if (!rawLadder || typeof rawLadder.tier !== 'number' || typeof rawLadder.stars !== 'number') {
      throw new Error('存档中没有可用的天梯数据');
    }
    return {
      payload: payload,
      profile: Ladder.normalize(rawLadder),
      abyss: payload.abyss ? Abyss.normalizeState(payload.abyss) : null
    };
  }

  function downloadSaveFile() {
    const payload = savePayload();
    const content = JSON.stringify(payload, null, 2);
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const date = new Date();
    const stamp = date.getFullYear() + String(date.getMonth() + 1).padStart(2, '0') + String(date.getDate()).padStart(2, '0');
    link.href = url;
    link.download = '六道签华_存档_' + stamp + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('存档文件已导出。', 'success');
  }

  function copySaveCode(button) {
    const textarea = $('#save-code');
    if (!textarea) return;
    const text = textarea.value;
    const done = function () {
      showToast('存档码已复制，可发送到新设备。', 'success');
      if (button) {
        const oldText = button.textContent;
        button.textContent = '已复制';
        setTimeout(function () { button.textContent = oldText; }, 1400);
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () {
        textarea.focus();
        textarea.select();
        try { document.execCommand('copy'); done(); } catch (e) { showToast('复制失败，请手动全选复制。', 'warn'); }
      });
    } else {
      textarea.focus();
      textarea.select();
      try { document.execCommand('copy'); done(); } catch (e) { showToast('复制失败，请手动全选复制。', 'warn'); }
    }
  }

  function importSaveText(text) {
    let decoded;
    try {
      decoded = decodeSaveText(text);
    } catch (error) {
      showToast('导入失败：' + error.message, 'warn');
      return false;
    }
    decoded.profile.updatedAt = Date.now();
    Ladder.saveProfile(decoded.profile);
    App.ladderProfile = decoded.profile;
    if (decoded.abyss) {
      const savedAbyss = Abyss.saveState(decoded.abyss);
      App.abyssState = savedAbyss;
      App.abyssPeriod = Abyss.periodInfo(Date.now());
    }
    if (decoded.payload.settings && typeof decoded.payload.settings.soundOn === 'boolean') {
      App.soundOn = decoded.payload.settings.soundOn;
      updateSoundButtons();
    }
    closeOverlay();
    showToast('存档已导入：' + Ladder.rankLabel(decoded.profile) + (decoded.abyss ? ' · 深渊奖杯与星数已恢复' : ''), 'success');
    return true;
  }

  function openSaveManager() {
    const profile = Ladder.loadProfile();
    App.ladderProfile = profile;
    const abyssState = Abyss.loadState();
    const abyssTrophies = Abyss.getTrophies(abyssState);
    const abyssStars = Abyss.getStarsTotal(abyssState);
    const code = encodeSavePayload(savePayload());
    const overlay = showOverlay(
      '<div class="modal-card save-card">' +
        '<p class="eyebrow">DATA TRANSFER</p>' +
        '<h3>存档管理</h3>' +
        '<div class="save-current">' +
          '<span class="save-current-seal">档</span>' +
          '<div><span>当前天梯数据</span><strong>' + Ladder.rankLabel(profile) + '</strong>' +
            '<small>胜 ' + profile.wins + ' · 负 ' + profile.losses + ' · 平 ' + profile.draws + ' · 连胜 ' + profile.streak + '</small></div>' +
        '</div>' +
        '<div class="save-current">' +
          '<span class="save-current-seal">渊</span>' +
          '<div><span>当前深渊收藏</span><strong>红杯 ' + abyssTrophies.red + ' · 金杯 ' + abyssTrophies.gold + ' · 银杯 ' + abyssTrophies.silver + '</strong>' +
            '<small>本期累计 ' + abyssStars + ' / 9 星 · 奖杯每期结束时发放</small></div>' +
        '</div>' +
        '<p class="save-desc">导出当前设备的天梯段位/星级/连胜、深渊奖杯与本期星数、设置；在新设备粘贴存档码或导入存档文件即可继承。</p>' +
        '<label class="save-label" for="save-code">存档码</label>' +
        '<textarea id="save-code" class="save-code" spellcheck="false" aria-label="存档码">' + code + '</textarea>' +
        '<div class="save-action-row">' +
          '<button class="ghost-button" id="save-copy" type="button">复制存档码</button>' +
          '<button class="ghost-button" id="save-download" type="button">下载存档文件</button>' +
          '<button class="primary-button save-import" id="save-import" type="button"><span>导入此存档码</span></button>' +
        '</div>' +
        '<label class="save-file-label">从文件导入<input id="save-file" type="file" accept=".json,.txt,application/json,text/plain"></label>' +
        '<p class="save-warning">导入会覆盖当前设备的天梯进度与深渊收藏；请确认存档码来自你自己的设备。</p>' +
        '<div class="modal-actions"><button class="ghost-button" data-close-overlay type="button">关闭</button></div>' +
      '</div>',
      'modal-backdrop'
    );
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) closeOverlay();
    });
    $('#save-copy', overlay).addEventListener('click', function () { copySaveCode(this); });
    $('#save-download', overlay).addEventListener('click', downloadSaveFile);
    $('#save-import', overlay).addEventListener('click', function () {
      importSaveText($('#save-code', overlay).value);
    });
    $('#save-file', overlay).addEventListener('change', function () {
      const file = this.files && this.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        const text = String(reader.result || '');
        const textarea = $('#save-code', overlay);
        if (textarea) textarea.value = text;
        importSaveText(text);
      };
      reader.onerror = function () { showToast('文件读取失败。', 'warn'); };
      reader.readAsText(file, 'utf-8');
    });
  }

  function openGuide() {
    Sound.click();
    const overlay = showOverlay(
      '<div class="modal-card guide-card">' +
        '<p class="eyebrow">HOW TO PLAY</p>' +
        '<h3>六道签华 · 玩法速览</h3>' +
        '<div class="guide-scroll">' +
          '<div class="guide-step"><b>01</b><div><strong>模式与选角</strong><p>战斗分为不计段位的普通对战、累计星数的天梯赛，以及每 24 小时更新的深渊试炼。普通/天梯由你和人机各选一名角色；六名角色的属性只有生命值（数值各不相同），各自拥有核心被动、普通技能、强化技能、终结技与专属印记。</p></div></div>' +
          '<div class="guide-step"><b>02</b><div><strong>掷骰入局</strong><p>六条路线各有 25 个隐藏点数。掷出 1–6 点，对应踏上第 1–6 条路线；双方路线随即展示 5 秒。</p></div></div>' +
          '<div class="guide-step"><b>03</b><div><strong>开局抽签</strong><p>大吉、吉、平、凶、大凶，效果只对你生效并持续整局。签运会改变每格点数、你造成的伤害，以及混沌增益/减益的出现概率。</p></div></div>' +
          '<div class="guide-step"><b>04</b><div><strong>回合对决</strong><p>每回合比较双方当前格子的初始点数，点数大者先手。本回合获得的行动点只在本回合有效，不会保留到下一回合；技能按类型消耗点数与印记，终结技有冷却，单回合最多行动 8 次。</p></div></div>' +
          '<div class="guide-step"><b>05</b><div><strong>混沌涌动</strong><p>每消耗 1 点行动点，自己获得 1 点混沌值。混沌值达到 12 时，随机获得一个只作用于自己的增益或减益，然后重新积累。双方都有这套机制；点击战斗 HUD 中的「混沌」可查看当前效果。</p></div></div>' +
          '<div class="guide-step"><b>06</b><div><strong>胜负</strong><p>将对手生命降至 0 即获胜；生命归零或投降则失败；走完 25 回合双方存活为平局。天梯赛会按胜负与连胜结算段位星数。</p></div></div>' +
          '<div class="guide-step"><b>07</b><div><strong>深渊试炼</strong><p>每 24 小时一期，每期一位渊主（生命固定 400）与随机 3 名限定角色；没有签运与路线选择，进入战斗时自动随机生成路线与点数。渊主无混沌，玩家只能获得有益混沌（每消耗 1 点行动点 +1，6 点触发一次）。渊主有星核稳固（每回合承伤上限）、星核吸收（每次行动承伤上限）、噬能（0费技能减伤）、噬击（攻击不可格挡）等特性。每名限定的 3 颗星条件：击败渊主、25 回合内完成、总分达到 ' + DATA.ABYSS.SCORE_THRESHOLD + ' 分；挑战不限次数、本模式没有回合上限（每 25 回合双方存活则重随机 25 格），只保留星数最多的一次成绩。计分按回合伤害 × 阶段系数（1-5 回合 ×5、6-10 ×3、11-15 ×1.5、16-25 ×1、25 回合后 ×0.75）。每期结束按本期累计星数发放奖杯：3 星银杯、6 星金杯、9 星红杯，可同时获得。</p></div></div>' +
          '<div class="guide-tags"><span class="sign-chip sign-gold">大吉 · 每格+2 / 伤害+30% / 混沌增益+30%（相对）</span><span class="sign-chip sign-jade">吉 · 伤害+15% / 混沌增益+10%（相对）</span><span class="sign-chip sign-ink">平 · 无加成</span><span class="sign-chip sign-amber">凶 · 受伤+10% / 混沌减益+5%（相对）</span><span class="sign-chip sign-crimson">大凶 · 受伤+30% / 混沌减益+10%（相对）</span></div>' +
          '<p class="guide-note">混沌达到 12 点触发；所有带小数的数值一律向个位进一（向上取整）。详细规则与角色数值请查看游戏目录旁的「规则」文件夹。</p>' +
        '</div>' +
        '<div class="modal-actions"><button class="primary-button" data-close-overlay type="button"><span>开始对弈</span></button></div>' +
      '</div>',
      'modal-backdrop'
    );
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) closeOverlay();
    });
  }

  /* ------------------------------------------------------------------ */
  /* 事件绑定与初始化                                                    */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    document.addEventListener('click', function (event) {
      const actionEl = event.target.closest('[data-action]');
      const modeEl = event.target.closest('[data-mode]');
      if (modeEl) {
        chooseMode(modeEl.getAttribute('data-mode'));
        return;
      }
      if (actionEl) {
        const action = actionEl.getAttribute('data-action');
        if (action === 'go-home') goHome();
        else if (action === 'go-characters') goCharacters();
        else if (action === 'go-modes') openModeSelect();
        else if (action === 'go-select') openSelect();
        else if (action === 'open-guide') openGuide();
        else if (action === 'open-save') openSaveManager();
        else if (action === 'open-ladder-rules') openLadderRules();
        else if (action === 'open-abyss-rules') openAbyssRules();
        else if (action === 'open-abyss-hard') openAbyssHardSelect();
        else if (action === 'back-modes') openModeSelect();
        else if (action === 'back-select') {
          if (App.rolling) return;
          if (App.mode === 'ladder' || App.routeMode === 'ladder' || App.pendingMode === 'ladder') {
            // 已看到对手角色：退出需二次确认，并给下一场天梯加“不计星”惩罚。
            openRouteExitConfirm();
            return;
          }
          if (App.routeMode === 'normal') App.mode = 'normal';
          openSelect();
        }
        return;
      }
      const closeEl = event.target.closest('[data-close-overlay]');
      if (closeEl) closeOverlay();
    });

    const abyssBossCard = $('#abyss-boss-card');
    if (abyssBossCard) abyssBossCard.addEventListener('click', openAbyssBossInfo);
    // 深渊：点击星星查看条件；点击头像直接开始挑战。
    document.addEventListener('click', function (event) {
      if (App.screen !== 'abyss') return;
      const star = event.target.closest('[data-abyss-star]');
      if (star) {
        event.preventDefault();
        event.stopPropagation();
        openAbyssStarInfo(star.getAttribute('data-abyss-star-char'), Number(star.getAttribute('data-abyss-star')));
        return;
      }
      const pick = event.target.closest('[data-abyss-char]');
      if (pick) {
        event.preventDefault();
        startAbyssBattle(pick.getAttribute('data-abyss-char'));
      }
    });

    $('#confirm-character').addEventListener('click', confirmCharacter);
    $('#roll-dice').addEventListener('click', rollDice);
    $('#skill-bar').addEventListener('click', function (event) {
      const info = event.target.closest('[data-skill-info]');
      if (info) {
        event.preventDefault();
        event.stopPropagation();
        openSkillInfo(info.getAttribute('data-skill-info'));
        return;
      }
      const button = event.target.closest('[data-skill-id]');
      if (button && !button.disabled) onSkillClick(button.getAttribute('data-skill-id'));
    });

    // 叶瞬光：长按普通技能 1.5 秒进入【明心境】。
    let longPressTimer = null;
    let longPressButton = null;
    function cancelLongPress() {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
      if (longPressButton) {
        longPressButton.classList.remove('is-pressing');
        longPressButton = null;
      }
    }
    $('#skill-bar').addEventListener('pointerdown', function (event) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (event.target.closest('[data-skill-info]')) return;
      const button = event.target.closest('[data-longpress="mind"]');
      if (!button || button.disabled) return;
      const battle = App.battle;
      if (!battle || App.inputLocked || battle.phase !== 'player') return;
      if (!Core.canEnterMindState(battle, 'player')) return;
      cancelLongPress();
      longPressButton = button;
      button.classList.add('is-pressing');
      longPressTimer = setTimeout(function () {
        longPressTimer = null;
        const current = App.battle;
        if (
          !current || current !== battle || App.inputLocked ||
          current.phase !== 'player' || !Core.canEnterMindState(current, 'player')
        ) {
          if (longPressButton) longPressButton.classList.remove('is-pressing');
          longPressButton = null;
          return;
        }
        if (longPressButton) longPressButton.classList.remove('is-pressing');
        longPressButton = null;
        suppressSkillClickUntil = Date.now() + 900;
        triggerMindEntry();
      }, 1500);
    });
    $('#skill-bar').addEventListener('pointerout', function (event) {
      if (!longPressButton) return;
      if (event.relatedTarget && longPressButton.contains(event.relatedTarget)) return;
      cancelLongPress();
    });
    window.addEventListener('pointerup', cancelLongPress);
    window.addEventListener('pointercancel', cancelLongPress);
    $('#skill-bar').addEventListener('contextmenu', function (event) {
      if (event.target.closest('[data-longpress="mind"]')) event.preventDefault();
    });
    $('#end-turn-button').addEventListener('click', function () {
      if (App.inputLocked) return;
      endPlayerTurn(false);
    });
    $('#surrender-button').addEventListener('click', openSurrenderModal);
    $('#home-sound-toggle').addEventListener('click', toggleSound);
    $('#battle-sound-toggle').addEventListener('click', toggleSound);
    document.addEventListener('click', function (event) {
      const chaosBadge = event.target.closest('[data-chaos-side]');
      if (chaosBadge && App.battle) {
        const chaosSide = chaosBadge.getAttribute('data-chaos-side');
        openChaosPanel(chaosSide === 'player-harm' ? 'player' : chaosSide);
        return;
      }
      const markChip = event.target.closest('[data-mark-id]');
      if (markChip) {
        openMarkInfo(markChip.getAttribute('data-mark-id'));
        return;
      }
      const passiveChip = event.target.closest('#player-passive-chip, #enemy-passive-chip');
      if (passiveChip && App.battle) {
        openPassiveInfo(passiveChip.id.indexOf('player') === 0 ? 'player' : 'enemy');
        return;
      }
      if (event.target.closest('#battle-tag-banner, #tag-detail-card')) {
        if (App.battle && App.battle.tag) openTagInfo();
      }
    });

    document.addEventListener('pointerdown', function once() {
      Sound.init();
      document.removeEventListener('pointerdown', once);
    }, { once: true });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        const overlay = $('#overlay-root').firstElementChild;
        if (overlay && overlay.classList.contains('modal-backdrop')) {
          // 格挡确认必须明确选择；Escape 视为“否 · 不格挡”，避免卡住敌方回合。
          if (overlay.classList.contains('block-prompt')) {
            const noBtn = $('#block-no', overlay);
            if (noBtn) noBtn.click();
            return;
          }
          closeOverlay();
        }
      }
    });
  }

  function init() {
    bindEvents();
    renderPetalField();
    renderHomeCast();
    renderCharacterGallery();
    try {
      const saved = localStorage.getItem('paperwar_sound');
      if (saved === 'off') App.soundOn = false;
    } catch (e) { /* 忽略 */ }
    updateSoundButtons();
    const loadedLadder = Ladder.loadProfile();
    const hadAbandonedRoute = loadedLadder.routeActive === true;
    const recoveredLadder = Ladder.recoverAbandonedRoute(loadedLadder);
    if (hadAbandonedRoute) {
      Ladder.saveProfile(recoveredLadder);
      App.ladderProfile = recoveredLadder;
    } else {
      App.ladderProfile = loadedLadder;
    }
    const abyssInit = Abyss.ensureCurrent(Date.now());
    App.abyssState = abyssInit.state;
    App.abyssPeriod = abyssInit.period;
    goScreen('home');
    if (hadAbandonedRoute) {
      later(function () {
        showToast('检测到上次在路线界面直接退出：已记入逃避惩罚，下一场天梯不计星。', 'warn');
      }, 500);
    }
    if (abyssInit.settlement && abyssInit.settlement.stars > 0) {
      later(function () {
        showToast(Abyss.settlementText(abyssInit.settlement), abyssInit.settlement.trophyTotal > 0 ? 'success' : 'info');
      }, hadAbandonedRoute ? 1500 : 600);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();







