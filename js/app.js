/* ============================================================
   24点大冒险 · 游戏逻辑
   模式：闯关（24 关 / 4 章） + 2-4 人同屏轮流对战
   ============================================================ */
(function () {
  "use strict";

  const M24 = window.M24;
  const DATA = window.PUZZLE_DATA;
  const TIERS = DATA.tiers;

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));

  const OP_SYM = { "+": "+", "-": "−", "*": "×", "/": "÷" };
  const SAVE_KEY = "m24_campaign_v1";
  const SOUND_KEY = "m24_sound_v1";
  const LEVELS_PER_CHAPTER = 6;
  const TOTAL_LEVELS = 24;

  const CHAPTERS = [
    { tier: 1, name: "加减热身", emoji: "🌱", desc: "只用加减也能凑出 24" },
    { tier: 2, name: "乘法出击", emoji: "⚡", desc: "乘号登场，先算括号" },
    { tier: 3, name: "四则混合", emoji: "🎯", desc: "加减乘除一起上" },
    { tier: 4, name: "分数挑战", emoji: "🔥", desc: "分数中间值，高手的舞台" },
  ];

  /* ---------------- 小工具 ---------------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleWith(arr, rnd) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function shuffle(arr) {
    return shuffleWith(arr, Math.random);
  }

  /* ---------------- 关卡表 ---------------- */
  const LEVELS = [];
  CHAPTERS.forEach(function (ch, ci) {
    const pool = shuffleWith(TIERS[ch.tier].slice(), mulberry32(20261223 + ch.tier * 131));
    pool.slice(0, LEVELS_PER_CHAPTER).forEach(function (p) {
      const num = LEVELS.length + 1;
      LEVELS.push({
        id: "L" + num,
        num: num,
        chapter: ci,
        chapterName: ch.name,
        emoji: ch.emoji,
        tier: ch.tier,
        puzzle: p,
      });
    });
  });

  /* ---------------- 全局状态 ---------------- */
  const state = {
    screen: "home",
    sound: true,
    campaign: { unlocked: 1, stars: {}, best: {} },
    game: null,
    battle: null,
  };

  const battleSetup = {
    count: 2,
    names: ["", "", "", ""],
    difficulty: "normal",
    rounds: 2,
  };

  const DIFF_TIPS = {
    easy: "加减与简单乘法，适合热身（限时 60 秒）",
    normal: "四则混合运算，动动脑筋（限时 60 秒）",
    hard: "含分数中间值，高手过招（限时 90 秒）",
  };

  /* ---------------- 存档 ---------------- */
  function persist() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state.campaign));
    } catch (e) {
      /* 忽略隐私模式等异常 */
    }
  }

  function sanitizeCampaign(raw) {
    const out = { unlocked: 1, stars: {}, best: {} };
    if (!raw || typeof raw !== "object") return out;
    let unlocked = Number(raw.unlocked);
    if (!isFinite(unlocked)) unlocked = 1;
    out.unlocked = Math.max(1, Math.min(TOTAL_LEVELS, Math.floor(unlocked)));
    if (raw.stars && typeof raw.stars === "object") {
      LEVELS.forEach(function (l) {
        const v = Number(raw.stars[l.id]);
        if (v >= 1 && v <= 3) out.stars[l.id] = Math.floor(v);
      });
    }
    if (raw.best && typeof raw.best === "object") {
      LEVELS.forEach(function (l) {
        const v = Number(raw.best[l.id]);
        if (isFinite(v) && v >= 0) out.best[l.id] = v;
      });
    }
    return out;
  }

  function loadAll() {
    state.sound = true;
    try {
      if (localStorage.getItem(SOUND_KEY) === "0") state.sound = false;
      const raw = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
      state.campaign = sanitizeCampaign(raw);
    } catch (e) {
      /* 忽略 */
    }
  }

  /* ---------------- 音效（WebAudio 合成，无外部资源） ---------------- */
  let audioCtx = null;

  function getAudio() {
    if (!state.sound) return null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume();
      return audioCtx;
    } catch (e) {
      return null;
    }
  }

  function tone(freq, start, dur, type, vol) {
    const ctx = getAudio();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime + (start || 0);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.07, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    } catch (e) {
      /* 忽略 */
    }
  }

  function sfx(name) {
    if (!state.sound) return;
    switch (name) {
      case "select":
        tone(560, 0, 0.07, "triangle", 0.05);
        break;
      case "op":
        tone(660, 0, 0.07, "triangle", 0.06);
        break;
      case "merge":
        tone(620, 0, 0.08, "sine", 0.07);
        tone(930, 0.06, 0.1, "sine", 0.06);
        break;
      case "hint":
        tone(500, 0, 0.09, "sine", 0.06);
        tone(700, 0.09, 0.12, "sine", 0.05);
        break;
      case "start":
        tone(520, 0, 0.08, "triangle", 0.06);
        tone(780, 0.08, 0.14, "triangle", 0.06);
        break;
      case "success":
        [523, 659, 784, 1046].forEach(function (f, i) {
          tone(f, i * 0.09, 0.18, "triangle", 0.07);
        });
        break;
      case "fail":
        tone(200, 0, 0.16, "sawtooth", 0.05);
        tone(150, 0.14, 0.22, "sawtooth", 0.05);
        break;
      default:
        break;
    }
  }

  /* ---------------- 提示条 / 彩带 / 弹层 ---------------- */
  let toastTimer = null;

  function showToast(msg) {
    const t = $("#toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      t.classList.remove("show");
    }, 2000);
  }

  function burstConfetti(count) {
    const layer = $("#confetti");
    if (!layer) return;
    const glyphs = ["⭐", "✨", "🎉", "🎈", "🌟", "💫", "🏅"];
    const colors = ["#ff6b6b", "#ffb703", "#2ec4a6", "#4cc9f0", "#7c5cff", "#ff8fa3"];
    const total = count || 24;
    for (let i = 0; i < total; i++) {
      const s = document.createElement("span");
      s.className = "confetti";
      if (Math.random() < 0.62) {
        s.textContent = glyphs[Math.floor(Math.random() * glyphs.length)];
      } else {
        s.textContent = "■";
        s.style.color = colors[Math.floor(Math.random() * colors.length)];
        s.style.fontSize = 12 + Math.random() * 12 + "px";
      }
      s.style.left = Math.random() * 100 + "%";
      s.style.setProperty("--dur", (1.7 + Math.random() * 1.3).toFixed(2) + "s");
      s.style.setProperty("--delay", (Math.random() * 0.35).toFixed(2) + "s");
      s.style.setProperty("--drift", (Math.random() * 160 - 80).toFixed(0) + "px");
      s.style.setProperty("--rot", (Math.random() * 720 - 360).toFixed(0) + "deg");
      layer.appendChild(s);
      (function (node) {
        setTimeout(function () {
          node.remove();
        }, 3400);
      })(s);
    }
  }

  function openModal(html, opts) {
    opts = opts || {};
    const ov = $("#overlay");
    const box = $("#modal-box");
    if (!ov || !box) return;
    box.className = "modal" + (opts.wide ? " wide" : "");
    box.innerHTML = html;
    ov.dataset.dismissible = opts.dismissible ? "1" : "0";
    ov.hidden = false;
    document.body.classList.add("modal-open");
    // 重新触发入场动画
    box.style.animation = "none";
    void box.offsetWidth;
    box.style.animation = "";
  }

  function closeModal() {
    const ov = $("#overlay");
    const box = $("#modal-box");
    if (!ov || !box) return;
    ov.hidden = true;
    ov.dataset.dismissible = "0";
    box.innerHTML = "";
    document.body.classList.remove("modal-open");
  }

  function showScreen(name) {
    state.screen = name;
    $$(".screen").forEach(function (s) {
      s.classList.toggle("active", s.id === "screen-" + name);
    });
    window.scrollTo(0, 0);
  }

  /* ---------------- 计时器 ---------------- */
  let timerId = null;

  function stopTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function startTimer() {
    stopTimer();
    tick();
    timerId = setInterval(tick, 200);
  }

  function clockText(sec, ceilMode) {
    const s = ceilMode ? Math.ceil(sec) : Math.floor(sec);
    const m = Math.floor(s / 60);
    return m + ":" + String(s % 60).padStart(2, "0");
  }

  function tick() {
    const g = state.game;
    if (!g || g.done) return;
    const box = $("#timer-box");
    const txt = $("#timer-text");
    if (!box || !txt) return;
    const elapsed = (Date.now() - g.startTs) / 1000;
    if (g.mode === "campaign") {
      txt.textContent = clockText(elapsed, false);
      box.classList.toggle("over", elapsed > g.puzzle.par);
      box.classList.remove("urgent");
    } else {
      const rem = Math.max(0, g.timeLimit - elapsed);
      txt.textContent = clockText(rem, true);
      box.classList.toggle("urgent", rem <= 10);
      box.classList.remove("over");
      if (rem <= 0.0001) {
        g.done = true;
        stopTimer();
        finishBattleTurn({ solved: false, timedOut: true, elapsed: g.timeLimit });
      }
    }
  }

  /* ---------------- 首页 / 闯关地图 ---------------- */
  function getNextLevel() {
    for (let i = 0; i < LEVELS.length; i++) {
      const l = LEVELS[i];
      if (!state.campaign.stars[l.id] && l.num <= state.campaign.unlocked) return l;
    }
    return null;
  }

  function renderHome() {
    const doneCount = LEVELS.filter(function (l) {
      return !!state.campaign.stars[l.id];
    }).length;
    const starCount = LEVELS.reduce(function (s, l) {
      return s + (state.campaign.stars[l.id] || 0);
    }, 0);
    const progressEl = $("#campaign-progress-text");
    if (progressEl) {
      progressEl.textContent = "已通过 " + doneCount + "/" + TOTAL_LEVELS + " 关 · ⭐ " + starCount + "/" + TOTAL_LEVELS * 3;
    }
    const next = getNextLevel();
    const cta = $("#go-campaign-cta");
    if (cta) {
      if (!next) cta.textContent = "全部通关，再玩一遍 →";
      else cta.textContent = doneCount > 0 ? "继续闯关（第 " + next.num + " 关）→" : "开始闯关 →";
    }
  }

  function renderCampaign() {
    const totalStars = LEVELS.reduce(function (s, l) {
      return s + (state.campaign.stars[l.id] || 0);
    }, 0);
    const bank = $("#campaign-stars");
    if (bank) bank.textContent = String(totalStars);
    const wrap = $("#chapter-list");
    if (!wrap) return;
    const next = getNextLevel();

    const html = CHAPTERS.map(function (ch, ci) {
      const lvs = LEVELS.filter(function (l) {
        return l.chapter === ci;
      });
      const chStars = lvs.reduce(function (s, l) {
        return s + (state.campaign.stars[l.id] || 0);
      }, 0);
      const nodes = lvs
        .map(function (l) {
          const stars = state.campaign.stars[l.id] || 0;
          const locked = l.num > state.campaign.unlocked;
          const isNext = next && next.id === l.id;
          const starHtml = locked
            ? '<span class="level-lock-text">未解锁</span>'
            : '<span class="level-stars" aria-label="' +
              stars +
              ' 星">' +
              [0, 1, 2]
                .map(function (i) {
                  return '<span class="' + (i < stars ? "on" : "") + '">★</span>';
                })
                .join("") +
              "</span>";
          return (
            '<button class="level-node ' +
            (locked ? "locked " : "") +
            (stars ? "done " : "") +
            (isNext ? "current" : "") +
            '" ' +
            (locked ? "disabled " : "") +
            'data-action="start-level" data-level="' +
            l.num +
            '" aria-label="第 ' +
            l.num +
            " 关" +
            (locked ? "，未解锁" : "") +
            '">' +
            '<span class="level-circle">' +
            (locked ? "🔒" : l.num) +
            "</span>" +
            starHtml +
            "</button>"
          );
        })
        .join("");
      return (
        '<div class="chapter-card">' +
        '<div class="chapter-head">' +
        '<span class="chapter-emoji">' +
        ch.emoji +
        "</span>" +
        '<div class="chapter-info"><h3>第 ' +
        (ci + 1) +
        " 章 · " +
        ch.name +
        "</h3><p>" +
        ch.desc +
        "</p></div>" +
        '<span class="chapter-stars">⭐ ' +
        chStars +
        "/18</span>" +
        "</div>" +
        '<div class="level-grid">' +
        nodes +
        "</div>" +
        "</div>"
      );
    }).join("");

    wrap.innerHTML = html;
  }

  /* ---------------- 对战设置 ---------------- */
  function syncNamesFromInputs() {
    $$("#player-names .name-input").forEach(function (inp) {
      const i = Number(inp.dataset.index);
      if (!isNaN(i)) battleSetup.names[i] = inp.value;
    });
  }

  function renderBattleSetup() {
    $$("#player-count-seg .seg-btn").forEach(function (b) {
      b.classList.toggle("active", Number(b.dataset.count) === battleSetup.count);
      b.setAttribute("aria-pressed", Number(b.dataset.count) === battleSetup.count ? "true" : "false");
    });
    $$("#battle-diff-seg .seg-btn").forEach(function (b) {
      b.classList.toggle("active", b.dataset.diff === battleSetup.difficulty);
      b.setAttribute("aria-pressed", b.dataset.diff === battleSetup.difficulty ? "true" : "false");
    });
    $$("#battle-rounds-seg .seg-btn").forEach(function (b) {
      b.classList.toggle("active", Number(b.dataset.rounds) === battleSetup.rounds);
      b.setAttribute("aria-pressed", Number(b.dataset.rounds) === battleSetup.rounds ? "true" : "false");
    });
    const tip = $("#diff-tip");
    if (tip) tip.textContent = DIFF_TIPS[battleSetup.difficulty];
    const names = $("#player-names");
    if (names) {
      let html = "";
      for (let i = 0; i < battleSetup.count; i++) {
        html +=
          '<input class="name-input" type="text" maxlength="8" data-index="' +
          i +
          '" placeholder="玩家' +
          (i + 1) +
          '" value="' +
          esc(battleSetup.names[i] || "") +
          '" aria-label="玩家' +
          (i + 1) +
          ' 的昵称">';
      }
      names.innerHTML = html;
    }
  }

  function setPlayerCount(n) {
    if (n < 2 || n > 4) return;
    syncNamesFromInputs();
    battleSetup.count = n;
    renderBattleSetup();
  }

  function setDifficulty(d) {
    if (!DIFF_TIPS[d]) return;
    battleSetup.difficulty = d;
    renderBattleSetup();
  }

  function setRounds(r) {
    if ([1, 2, 3].indexOf(r) < 0) return;
    battleSetup.rounds = r;
    renderBattleSetup();
  }

  /* ---------------- 游戏会话 ---------------- */
  let uidSeq = 0;

  function newUid(prefix) {
    uidSeq += 1;
    return prefix + uidSeq + "_" + Math.random().toString(36).slice(2, 6);
  }

  function initialCards(puzzle) {
    return puzzle.nums.map(function (n) {
      return { uid: newUid("c"), n: n, d: 1, expr: String(n), raw: true };
    });
  }

  function cloneCards(cards) {
    return cards.map(function (c) {
      return { uid: c.uid, n: c.n, d: c.d, expr: c.expr, raw: !!c.raw };
    });
  }

  function createGame(opts) {
    return {
      mode: opts.mode,
      puzzle: opts.puzzle,
      level: opts.level || null,
      cards: initialCards(opts.puzzle),
      selected: null,
      op: null,
      history: [],
      hintUsed: false,
      mergedUid: null,
      done: false,
      finishTs: 0,
      startTs: Date.now(),
      timeLimit: 0,
      playerIndex: 0,
      roundNo: 0,
    };
  }

  function isWrapped(s) {
    if (!s || s[0] !== "(" || s[s.length - 1] !== ")") return false;
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "(") depth += 1;
      else if (s[i] === ")") {
        depth -= 1;
        if (depth === 0) return i === s.length - 1;
      }
    }
    return false;
  }

  // 拼接算式时决定要不要给子算式加括号
  function partExpr(card) {
    if (card.raw) return card.expr;
    if (isWrapped(card.expr)) return card.expr;
    return "(" + card.expr + ")";
  }

  function shakeCards() {
    const el = $("#cards");
    if (!el) return;
    el.classList.remove("shake");
    void el.offsetWidth;
    el.classList.add("shake");
    setTimeout(function () {
      el.classList.remove("shake");
    }, 460);
  }

  function startLevel(num) {
    const lv = LEVELS[num - 1];
    if (!lv) return;
    if (num > state.campaign.unlocked) {
      showToast("先通过前面的关卡才能解锁哦～");
      return;
    }
    closeModal();
    stopTimer();
    state.battle = null;
    state.game = createGame({ mode: "campaign", puzzle: lv.puzzle, level: lv });
    showScreen("game");
    renderGame();
    startTimer();
    sfx("start");
  }

  /* ---------------- 点选合并交互 ---------------- */
  function onCardClick(uid) {
    const g = state.game;
    if (!g || g.done) return;
    if (g.selected === uid) {
      g.selected = null;
      g.op = null;
      sfx("select");
      renderGame();
      return;
    }
    if (g.selected == null) {
      g.selected = uid;
      sfx("select");
      renderGame();
      return;
    }
    if (!g.op) {
      // 还没选运算符，切换第一张牌
      g.selected = uid;
      sfx("select");
      renderGame();
      return;
    }
    mergeCards(g.selected, uid, g.op);
  }

  function onOpClick(op) {
    const g = state.game;
    if (!g || g.done) return;
    if (!g.selected) {
      showToast("先点一张数字牌，再选运算符哦～");
      sfx("fail");
      return;
    }
    g.op = op;
    sfx("op");
    renderGame();
  }

  function mergeCards(uidA, uidB, op) {
    const g = state.game;
    if (!g || g.done) return;
    const ia = g.cards.findIndex(function (c) {
      return c.uid === uidA;
    });
    const ib = g.cards.findIndex(function (c) {
      return c.uid === uidB;
    });
    if (ia < 0 || ib < 0 || ia === ib) return;
    const a = g.cards[ia];
    const b = g.cards[ib];
    const res = M24.apply(op, { n: a.n, d: a.d }, { n: b.n, d: b.d });
    if (!res.ok) {
      if (res.reason === "zero") showToast("不能除以 0 哦，换一张牌试试～");
      else showToast("这个运算做不了，换一种试试～");
      sfx("fail");
      shakeCards();
      g.op = null;
      g.selected = null;
      renderGame();
      return;
    }
    g.history.push(cloneCards(g.cards));
    const merged = {
      uid: newUid("m"),
      n: res.value.n,
      d: res.value.d,
      expr: partExpr(a) + OP_SYM[op] + partExpr(b),
      raw: false,
    };
    const next = [];
    g.cards.forEach(function (c, idx) {
      if (idx === ia || idx === ib) return;
      next.push(c);
    });
    next.splice(Math.min(ia, ib), 0, merged);
    g.cards = next;
    g.selected = null;
    g.op = null;
    g.mergedUid = merged.uid;
    g.done = g.cards.length === 1;
    if (g.done) g.finishTs = Date.now();
    sfx("merge");
    renderGame();

    if (g.done) {
      const snapshot = g;
      setTimeout(function () {
        if (state.game !== snapshot || !snapshot.done) return;
        checkFinal(snapshot);
      }, 520);
    }
  }

  function checkFinal(g) {
    const c = g.cards[0];
    if (!c) return;
    const value = M24.frac(c.n, c.d);
    if (!M24.is24(value)) {
      g.done = false;
      g.finishTs = 0;
      sfx("fail");
      shakeCards();
      showToast("合起来是 " + M24.fmt(value) + "，不是 24，再想想～");
      renderGame();
      return;
    }
    const elapsed = ((g.finishTs || Date.now()) - g.startTs) / 1000;
    if (g.mode === "campaign") finishCampaignLevel(elapsed);
    else finishBattleTurn({ solved: true, elapsed: elapsed });
  }

  function undoMove() {
    const g = state.game;
    if (!g || g.done || !g.history.length) return;
    g.cards = g.history.pop();
    g.selected = null;
    g.op = null;
    g.mergedUid = null;
    g.done = false;
    g.finishTs = 0;
    sfx("select");
    renderGame();
  }

  function resetCards() {
    const g = state.game;
    if (!g || g.done) return;
    const isInitial =
      g.history.length === 0 &&
      g.cards.length === 4 &&
      g.cards.every(function (c) {
        return c.raw;
      });
    if (isInitial) return;
    g.history.push(cloneCards(g.cards));
    g.cards = initialCards(g.puzzle);
    g.selected = null;
    g.op = null;
    g.mergedUid = null;
    g.done = false;
    g.finishTs = 0;
    sfx("select");
    renderGame();
  }

  function useHint() {
    const g = state.game;
    if (!g || g.done || g.hintUsed) return;
    g.hintUsed = true;
    sfx("hint");
    renderGame();
  }

  function skipTurn() {
    const g = state.game;
    if (!g || g.done || g.mode !== "battle") return;
    g.done = true;
    stopTimer();
    const elapsed = Math.min(g.timeLimit, (Date.now() - g.startTs) / 1000);
    finishBattleTurn({ solved: false, skipped: true, timedOut: false, elapsed: elapsed });
  }

  /* ---------------- 渲染游戏界面 ---------------- */
  function renderBattleStrip(activeIdx) {
    const b = state.battle;
    const strip = $("#battle-strip");
    if (!strip) return;
    if (!b) {
      strip.innerHTML = "";
      return;
    }
    const html = b.players
      .map(function (p, i) {
        return (
          '<div class="p-chip' +
          (i === activeIdx ? " active" : "") +
          '">' +
          '<span class="p-name">' +
          esc(p.name) +
          "</span>" +
          '<span class="p-score">' +
          p.score +
          "</span>" +
          "</div>"
        );
      })
      .join("");
    strip.innerHTML = html;
  }

  function renderGame() {
    const g = state.game;
    if (!g) return;
    const scr = $("#screen-game");
    if (!scr) return;
    scr.classList.remove("is-idle");
    const isBattle = g.mode === "battle";

    if (isBattle) {
      const b = state.battle;
      const p = b.players[g.playerIndex];
      $("#game-title").textContent = "第 " + g.roundNo + " 回合 · " + p.name;
      $("#game-sub").textContent = "对战 · 每人 " + b.roundsPerPlayer + " 回合 · 限时 " + g.timeLimit + " 秒";
      $("#battle-strip").hidden = false;
      renderBattleStrip(g.playerIndex);
      $("#par-hint").textContent = "⏱ 限时 " + g.timeLimit + " 秒 · 答对得 100 分 + 速度奖励（最高 50 分）";
    } else {
      $("#game-title").textContent = "第 " + g.level.num + " 关";
      $("#game-sub").textContent = g.level.chapterName + " " + g.level.emoji;
      $("#battle-strip").hidden = true;
      $("#par-hint").textContent = "⏱ 参考时间 " + g.puzzle.par + " 秒内完成（不用提示）可得 3 ⭐";
    }

    // 数字牌
    const cardsEl = $("#cards");
    const flashUid = g.mergedUid;
    cardsEl.innerHTML = g.cards
      .map(function (c) {
        const val = M24.fmt(M24.frac(c.n, c.d));
        const isFrac = c.d !== 1;
        const cls = ["card"];
        if (g.selected === c.uid) cls.push("selected");
        if (flashUid === c.uid) cls.push("merged");
        const label = c.raw ? "数字牌 " + val : "数字牌 " + val + "，算式 " + c.expr;
        return (
          '<button class="' +
          cls.join(" ") +
          '" data-action="card" data-uid="' +
          c.uid +
          '"' +
          (g.done ? " disabled" : "") +
          ' aria-label="' +
          esc(label) +
          '">' +
          '<span class="card-num' +
          (isFrac ? " small" : "") +
          '">' +
          esc(val) +
          "</span>" +
          (c.raw ? "" : '<span class="card-expr">' + esc(c.expr) + "</span>") +
          "</button>"
        );
      })
      .join("");
    g.mergedUid = null;

    // 运算符
    $$("#op-bar .op-btn").forEach(function (btn) {
      btn.classList.toggle("active", g.op === btn.dataset.op);
      btn.disabled = g.done;
    });

    // 操作提示
    const tip = $("#merge-tip");
    if (g.op && g.selected) tip.textContent = "再点另一张牌，把它们合起来！";
    else if (g.selected) tip.textContent = "选一个运算符（+ − × ÷）";
    else tip.textContent = "先点一张数字牌，再选运算符，最后点另一张牌";

    // 提示框
    const hb = $("#hint-box");
    if (g.hintUsed) {
      hb.hidden = false;
      hb.innerHTML =
        "💡 参考答案：<strong>" +
        esc(g.puzzle.sol) +
        " = 24</strong>" +
        '<span class="hint-note">' +
        (isBattle ? "（使用提示，本回合得分减半）" : "（使用提示，最高可得 2 ⭐）") +
        "</span>";
    } else {
      hb.hidden = true;
      hb.innerHTML = "";
    }

    // 按钮状态
    $("#btn-undo").disabled = g.done || g.history.length === 0;
    const isInitial =
      g.history.length === 0 &&
      g.cards.length === 4 &&
      g.cards.every(function (c) {
        return c.raw;
      });
    $("#btn-reset").disabled = g.done || isInitial;
    const hintBtn = $("#btn-hint");
    hintBtn.disabled = g.done || g.hintUsed;
    hintBtn.textContent = g.hintUsed ? "💡 已用提示" : "💡 提示";
    const skipBtn = $("#btn-skip");
    skipBtn.hidden = !isBattle;
    skipBtn.disabled = g.done;
  }

  function renderIdleGame(activeIdx, roundNo) {
    const b = state.battle;
    if (!b) return;
    const scr = $("#screen-game");
    scr.classList.add("is-idle");
    if (roundNo) {
      $("#game-title").textContent = "第 " + roundNo + " 回合";
      $("#game-sub").textContent = "对战模式 · 每人 " + b.roundsPerPlayer + " 回合 · 限时 " + b.timeLimit + " 秒";
    } else {
      $("#game-title").textContent = "对战模式";
      $("#game-sub").textContent = "每人 " + b.roundsPerPlayer + " 回合 · 限时 " + b.timeLimit + " 秒";
    }
    $("#battle-strip").hidden = false;
    renderBattleStrip(activeIdx == null ? -1 : activeIdx);
    const txt = $("#timer-text");
    if (txt) txt.textContent = "--:--";
    const box = $("#timer-box");
    if (box) box.classList.remove("over", "urgent");
    $("#cards").innerHTML = "";
    $("#hint-box").hidden = true;
  }

  /* ---------------- 闯关结算 ---------------- */
  function finishCampaignLevel(elapsed) {
    const g = state.game;
    if (!g || g.mode !== "campaign") return;
    const lv = g.level;
    const par = lv.puzzle.par;
    const hint = g.hintUsed;
    g.done = true;
    stopTimer();
    elapsed = Math.max(0, elapsed);

    let stars;
    if (!hint && elapsed <= par) stars = 3;
    else if ((!hint && elapsed <= par * 2) || (hint && elapsed <= par)) stars = 2;
    else stars = 1;

    const prev = state.campaign.stars[lv.id] || 0;
    state.campaign.stars[lv.id] = Math.max(prev, stars);
    if (state.campaign.best[lv.id] == null || elapsed < state.campaign.best[lv.id]) {
      state.campaign.best[lv.id] = Math.round(elapsed * 10) / 10;
    }
    if (lv.num < TOTAL_LEVELS) {
      state.campaign.unlocked = Math.max(state.campaign.unlocked, lv.num + 1);
    }
    persist();

    sfx("success");
    burstConfetti(stars === 3 ? 34 : 22);

    const next = lv.num < TOTAL_LEVELS ? LEVELS[lv.num] : null;
    const allDone = lv.num === TOTAL_LEVELS;
    const starHTML = [0, 1, 2]
      .map(function (i) {
        return (
          '<span class="star' + (i < stars ? " on" : "") + '" style="animation-delay:' + (0.15 + i * 0.18).toFixed(2) + 's">★</span>'
        );
      })
      .join("");

    let msg;
    if (stars === 3) msg = "没用提示，速度还这么快，太厉害了！";
    else if (stars === 2) msg = hint ? "用了提示，但手速在线，继续保持！" : "稳稳完成，再快一点就能拿 3 星！";
    else msg = hint ? "完成啦！下次试着自己想、不用提示～" : "完成啦！再练一练，速度还能更快～";

    const primary = next
      ? '<button class="btn btn-primary btn-xl" data-action="next-level" data-level="' +
        next.num +
        '">下一关：第 ' +
        next.num +
        " 关 →</button>"
      : '<button class="btn btn-primary btn-xl" data-action="back-map">返回闯关地图 🗺️</button>';

    openModal(
      '<div class="modal-emoji">' +
        (allDone ? "🏆" : "🎉") +
        "</div>" +
        '<h3 class="modal-title">' +
        (allDone ? "全部通关！你是 24 点小达人！" : "太棒了，过关！") +
        "</h3>" +
        '<p class="modal-sub">' +
        msg +
        "</p>" +
        '<div class="star-row">' +
        starHTML +
        "</div>" +
        '<div class="stat-line">用时 ' +
        elapsed.toFixed(1) +
        " 秒 · 参考时间 " +
        par +
        " 秒" +
        (hint ? " · 已用提示" : "") +
        "</div>" +
        '<div class="answer-line">参考答案：<strong>' +
        esc(g.puzzle.sol) +
        " = 24</strong></div>" +
        '<div class="modal-actions">' +
        primary +
        '<div class="modal-actions-row">' +
        '<button class="btn" data-action="retry-level" data-level="' +
        lv.num +
        '">再玩一次</button>' +
        '<button class="btn" data-action="back-map">返回地图</button>' +
        "</div></div>",
      { dismissible: false }
    );
  }

  /* ---------------- 对战流程 ---------------- */
  function buildPool(tierNums) {
    const lists = tierNums.map(function (t) {
      return shuffle(TIERS[t].slice());
    });
    const out = [];
    let maxLen = 0;
    lists.forEach(function (l) {
      if (l.length > maxLen) maxLen = l.length;
    });
    for (let i = 0; i < maxLen; i++) {
      lists.forEach(function (l) {
        if (l[i]) out.push(l[i]);
      });
    }
    return out;
  }

  function pickBattlePuzzle(b) {
    let avail = [];
    b.pool.forEach(function (p, i) {
      if (!b.used.has(p.id)) avail.push(i);
    });
    if (!avail.length) {
      b.used.clear();
      avail = b.pool.map(function (_, i) {
        return i;
      });
    }
    const idx = avail[Math.floor(Math.random() * avail.length)];
    const p = b.pool[idx];
    b.used.add(p.id);
    return p;
  }

  function startBattleFromSetup() {
    syncNamesFromInputs();
    const names = [];
    const seen = {};
    for (let i = 0; i < battleSetup.count; i++) {
      const base = String(battleSetup.names[i] || "").trim().slice(0, 8) || "玩家" + (i + 1);
      let name = base;
      let k = 2;
      while (seen[name]) {
        name = base + k;
        k += 1;
      }
      seen[name] = true;
      names.push(name);
    }
    if (!names.length) return;

    const diff = battleSetup.difficulty;
    const tiers = diff === "easy" ? [1, 2] : diff === "normal" ? [2, 3] : [3, 4];
    const timeLimit = diff === "hard" ? 90 : 60;

    stopTimer();
    state.game = null;
    state.battle = {
      players: names.map(function (n) {
        return { name: n, score: 0, solved: 0, attempts: 0, totalTime: 0 };
      }),
      roundsPerPlayer: battleSetup.rounds,
      difficulty: diff,
      tiers: tiers,
      timeLimit: timeLimit,
      turn: 0,
      totalTurns: names.length * battleSetup.rounds,
      pool: buildPool(tiers),
      used: new Set(),
    };
    showScreen("game");
    sfx("start");
    showHandoff();
  }

  function showHandoff() {
    const b = state.battle;
    if (!b) return;
    if (b.turn >= b.totalTurns) {
      showFinal();
      return;
    }
    const pIdx = b.turn % b.players.length;
    const roundNo = Math.floor(b.turn / b.players.length) + 1;
    const p = b.players[pIdx];
    renderIdleGame(pIdx, roundNo);
    const board = b.players
      .map(function (pl, i) {
        return (
          '<div class="mini-row' +
          (i === pIdx ? " cur" : "") +
          '"><span>' +
          (i === pIdx ? "🎤 " : "") +
          esc(pl.name) +
          '</span><span class="mini-score">' +
          pl.score +
          " 分</span></div>"
        );
      })
      .join("");
    openModal(
      '<div class="modal-emoji">🤝</div>' +
        '<h3 class="modal-title">第 ' +
        roundNo +
        " 回合 · 轮到 " +
        esc(p.name) +
        "</h3>" +
        '<p class="modal-sub">请把设备交给 ' +
        esc(p.name) +
        "，准备好再点开始～</p>" +
        '<div class="mini-board">' +
        board +
        "</div>" +
        '<div class="modal-actions"><button class="btn btn-primary btn-xl" data-action="handoff-start">我准备好了，开始答题！</button></div>',
      { dismissible: false }
    );
  }

  function startTurn() {
    const b = state.battle;
    if (!b) return;
    const pIdx = b.turn % b.players.length;
    const roundNo = Math.floor(b.turn / b.players.length) + 1;
    const puzzle = pickBattlePuzzle(b);
    closeModal();
    const g = createGame({ mode: "battle", puzzle: puzzle });
    g.timeLimit = b.timeLimit;
    g.playerIndex = pIdx;
    g.roundNo = roundNo;
    state.game = g;
    renderGame();
    startTimer();
  }

  function finishBattleTurn(outcome) {
    const g = state.game;
    const b = state.battle;
    if (!g || !b || g.mode !== "battle") return;
    g.done = true;
    stopTimer();
    const p = b.players[g.playerIndex];
    const solved = !!outcome.solved;
    const elapsed = Math.min(g.timeLimit, Math.max(0, outcome.elapsed));
    let base = 0;
    let bonus = 0;
    let pts = 0;

    if (solved) {
      const remaining = Math.max(0, g.timeLimit - elapsed);
      bonus = Math.round((50 * remaining) / g.timeLimit);
      base = 100 + bonus;
      pts = g.hintUsed ? Math.round(base * 0.5) : base;
      p.solved += 1;
      p.totalTime += elapsed;
      sfx("success");
      if (pts >= 100) burstConfetti(16);
    } else {
      sfx("fail");
    }
    p.score += pts;
    p.attempts += 1;
    renderBattleStrip(g.playerIndex);

    const isLast = b.turn + 1 >= b.totalTurns;
    const nextIdx = (b.turn + 1) % b.players.length;
    const nextName = b.players[nextIdx].name;

    let emoji, title, sub;
    if (solved) {
      emoji = "🎉";
      title = esc(p.name) + " 答对啦！";
      sub = "用时 " + elapsed.toFixed(1) + " 秒，真棒！";
    } else if (outcome.timedOut) {
      emoji = "⏰";
      title = "时间到！";
      sub = esc(p.name) + " 本回合没有答出来，下次加油～";
    } else {
      emoji = "🙈";
      title = "已跳过本回合";
      sub = esc(p.name) + " 跳过了这道题，看看答案吧～";
    }

    let scoreHTML;
    if (solved) {
      const remainSec = Math.max(0, Math.ceil(g.timeLimit - elapsed));
      scoreHTML =
        '<div class="score-lines">' +
        '<div class="score-row"><span>答对基础分</span><span>+100</span></div>' +
        '<div class="score-row"><span>速度奖励（剩余 ' +
        remainSec +
        " 秒）</span><span>+" +
        bonus +
        "</span></div>" +
        '<div class="score-row"><span>小计</span><span>' +
        base +
        "</span></div>" +
        (g.hintUsed
          ? '<div class="score-row minus"><span>使用了提示，得分 ×0.5</span><span>−' + (base - pts) + "</span></div>"
          : "") +
        '<div class="score-row total"><span>本回合得分</span><span>+' +
        pts +
        "</span></div></div>";
    } else {
      scoreHTML = '<div class="score-lines"><div class="score-row total"><span>本回合得分</span><span>+0</span></div></div>';
    }

    const board = b.players
      .map(function (pl, i) {
        return (
          '<div class="mini-row' +
          (i === g.playerIndex ? " cur" : "") +
          '"><span>' +
          esc(pl.name) +
          '</span><span class="mini-score">' +
          pl.score +
          " 分</span></div>"
        );
      })
      .join("");

    const btn = isLast
      ? '<button class="btn btn-primary btn-xl" data-action="battle-next">查看最终排名 🏆</button>'
      : '<button class="btn btn-primary btn-xl" data-action="battle-next">下一位：' + esc(nextName) + " →</button>";

    openModal(
      '<div class="modal-emoji">' +
        emoji +
        "</div>" +
        '<h3 class="modal-title">' +
        title +
        "</h3>" +
        '<p class="modal-sub">' +
        sub +
        "</p>" +
        scoreHTML +
        '<div class="answer-line">参考答案：<strong>' +
        esc(g.puzzle.sol) +
        " = 24</strong></div>" +
        '<div class="mini-board">' +
        board +
        "</div>" +
        '<div class="modal-actions">' +
        btn +
        "</div>",
      { dismissible: false }
    );
  }

  function onBattleNext() {
    const b = state.battle;
    if (!b) return;
    b.turn += 1;
    if (b.turn >= b.totalTurns) showFinal();
    else showHandoff();
  }

  function showFinal() {
    const b = state.battle;
    if (!b) return;
    renderIdleGame(null, 0);
    $("#game-title").textContent = "对战结束 🏆";

    const ranked = b.players
      .map(function (p) {
        return {
          name: p.name,
          score: p.score,
          solved: p.solved,
          attempts: p.attempts,
          totalTime: p.totalTime,
          avg: p.solved ? p.totalTime / p.solved : 999,
        };
      })
      .sort(function (x, y) {
        return y.score - x.score || y.solved - x.solved || x.avg - y.avg;
      });

    const topTie = ranked.length > 1 && ranked[0].score === ranked[1].score;
    const medals = ["🥇", "🥈", "🥉"];
    const rows = ranked
      .map(function (p, i) {
        const medal = i < 3 ? medals[i] : '<span class="rank-medal-num">' + (i + 1) + "</span>";
        const avgText = p.solved ? "均用时 " + (p.totalTime / p.solved).toFixed(1) + " 秒" : "未答对";
        return (
          '<div class="rank-row' +
          (i === 0 ? " top" : "") +
          '">' +
          '<span class="rank-medal">' +
          medal +
          "</span>" +
          '<div class="rank-info"><div class="rank-name">' +
          esc(p.name) +
          '</div><div class="rank-sub">答对 ' +
          p.solved +
          "/" +
          b.roundsPerPlayer +
          " 回合 · " +
          avgText +
          "</div></div>" +
          '<span class="rank-score">' +
          p.score +
          "<small> 分</small></span>" +
          "</div>"
        );
      })
      .join("");

    const title = topTie ? "平分秋色，并列第一！" : esc(ranked[0].name) + " 获胜！";
    sfx("success");
    burstConfetti(34);
    openModal(
      '<div class="modal-emoji">🏆</div>' +
        '<h3 class="modal-title">' +
        title +
        "</h3>" +
        '<p class="modal-sub">对战结束 · 共 ' +
        b.totalTurns +
        " 回合</p>" +
        '<div class="rank-list">' +
        rows +
        "</div>" +
        '<div class="modal-actions">' +
        '<button class="btn btn-primary btn-xl" data-action="battle-rematch">再来一局（原班人马）🔄</button>' +
        '<div class="modal-actions-row">' +
        '<button class="btn" data-action="go-battle-setup">调整设置</button>' +
        '<button class="btn" data-action="go-home">返回首页</button>' +
        "</div></div>",
      { dismissible: false, wide: true }
    );
  }

  function rematchBattle() {
    const b = state.battle;
    if (!b) return;
    b.players.forEach(function (p) {
      p.score = 0;
      p.solved = 0;
      p.attempts = 0;
      p.totalTime = 0;
    });
    b.turn = 0;
    b.used = new Set();
    b.pool = buildPool(b.tiers);
    sfx("start");
    showHandoff();
  }

  /* ---------------- 退出 / 首页 ---------------- */
  function goHome() {
    stopTimer();
    closeModal();
    state.game = null;
    state.battle = null;
    const scr = $("#screen-game");
    if (scr) scr.classList.remove("is-idle");
    const strip = $("#battle-strip");
    if (strip) strip.hidden = true;
    showScreen("home");
    renderHome();
  }

  function requestQuit() {
    if (state.screen !== "game") {
      goHome();
      return;
    }
    if (!state.game && !state.battle) {
      goHome();
      return;
    }
    const isBattle = !!state.battle;
    openModal(
      '<div class="modal-emoji">🤔</div>' +
        '<h3 class="modal-title">' +
        (isBattle ? "要退出这场对战吗？" : "要退出这一关吗？") +
        "</h3>" +
        '<p class="modal-sub">' +
        (isBattle ? "退出后本场比分不会保留哦。" : "退出后本关进度不会保存哦。") +
        "</p>" +
        '<div class="modal-actions">' +
        '<button class="btn btn-primary btn-xl" data-action="close-modal">继续答题</button>' +
        '<button class="btn btn-warn btn-xl" data-action="confirm-quit">退出</button>' +
        "</div>",
      { dismissible: false }
    );
  }

  function doQuit() {
    const inBattle = !!state.battle;
    const inCampaign = !!(state.game && state.game.mode === "campaign");
    stopTimer();
    closeModal();
    if (inBattle) {
      goHome();
    } else if (inCampaign) {
      state.game = null;
      showScreen("campaign");
      renderCampaign();
    } else {
      goHome();
    }
  }

  function toggleSound() {
    state.sound = !state.sound;
    try {
      localStorage.setItem(SOUND_KEY, state.sound ? "1" : "0");
    } catch (e) {
      /* 忽略 */
    }
    updateSoundBtn();
    if (state.sound) sfx("select");
  }

  function updateSoundBtn() {
    const b = $("#btn-sound");
    if (!b) return;
    b.textContent = state.sound ? "🔊" : "🔇";
    b.title = state.sound ? "音效：开" : "音效：关";
    b.setAttribute("aria-label", state.sound ? "关闭音效" : "开启音效");
  }

  /* ---------------- 规则说明 ---------------- */
  const RULES_HTML =
    '<div class="modal-emoji">📖</div>' +
    '<h3 class="modal-title">玩法说明</h3>' +
    '<div class="rules">' +
    "<h3>🎯 怎么玩</h3>" +
    "<ul>" +
    "<li>桌上有 4 张数字牌，每张牌都要用上，而且只能用一次。</li>" +
    "<li>用加（+）、减（−）、乘（×）、除（÷）和括号，把 4 个数算成 <strong>24</strong>。</li>" +
    "<li>点第一张牌 → 点运算符 → 点第二张牌，两张牌会合成一张新牌；重复操作，直到只剩一张牌。</li>" +
    "<li>最后的结果正好是 24 就过关！算错了可以「撤销」或「重置」。</li>" +
    "</ul>" +
    '<div class="rule-example"><small>举个例子</small>用 1、3、4、6 算出 24：<br>6 ÷ (1 − 3 ÷ 4) = 24</div>' +
    "<h3>🗺️ 闯关模式</h3>" +
    "<ul>" +
    "<li>共 4 章 24 关：加减热身 → 乘法出击 → 四则混合 → 分数挑战，通过一关解锁下一关。</li>" +
    "<li><span class=\"tag\">3 ★</span> 不用提示，且用时不超过参考时间。</li>" +
    "<li><span class=\"tag\">2 ★</span> 不用提示但用时不超过 2 倍参考时间；或用了提示但用时不超过参考时间。</li>" +
    "<li><span class=\"tag\">1 ★</span> 顺利完成本关的其他情况。</li>" +
    "<li>进度和星星会自动保存在本机浏览器里；清除浏览器数据或换设备前，点顶栏的 💾 复制存档码备份，在新设备粘贴导入即可恢复。</li>" +
    "</ul>" +
    "<h3>⚔️ 对战模式（2-4 人同屏轮流）</h3>" +
    "<ul>" +
    "<li>每位玩家轮流答题，每人回答相同回合数；轮到自己前，请先把设备交给对应玩家。</li>" +
    "<li>每题限时 60 秒（挑战难度 90 秒）。答对得 100 分 + 速度奖励（最高 50 分）。</li>" +
    "<li>使用提示，本回合得分减半；时间到或跳过本回合得 0 分。</li>" +
    "<li>全部回合结束后按总分排名，平分时依次比较答对题数和平均用时。</li>" +
    "</ul>" +
    "<h3>💡 小贴士</h3>" +
    "<ul>" +
    "<li>先想想 3×8、4×6、12×2、24×1 这些常见组合。</li>" +
    "<li>遇到 1，可以试试「乘 1 不变」或「除以 1 不变」。</li>" +
    "<li>分数也是好帮手：1÷3、3÷4 这样的中间结果往往能派上大用场。</li>" +
    "</ul>" +
    "</div>" +
    '<div class="modal-actions"><button class="btn btn-primary btn-xl" data-action="close-modal">知道啦，开始玩！</button></div>';

  function openRules() {
    openModal(RULES_HTML, { dismissible: true, wide: true });
  }

  /* ---------------- 存档码：导出 / 导入 ---------------- */
  const SAVE_CODE_TAG = "M24-1";
  let pendingImport = null;

  function b64urlEncode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function b64urlDecode(str) {
    let s = String(str).replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    const bin = atob(s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  // 4 位 36 进制校验码，防止复制漏字导致的“看起来能导入”的坏存档
  function codeHash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    const out = (h >>> 0).toString(36);
    return ("0000" + out).slice(-4);
  }

  function campaignStats(c) {
    let done = 0;
    let stars = 0;
    LEVELS.forEach(function (l) {
      const s = (c && c.stars && c.stars[l.id]) || 0;
      if (s >= 1) done++;
      stars += s;
    });
    return {
      done: done,
      stars: stars,
      unlocked: Math.max(1, Math.min(TOTAL_LEVELS, Number(c && c.unlocked) || 1)),
      maxStars: TOTAL_LEVELS * 3,
    };
  }

  function encodeSaveCode(c) {
    const pack = {
      v: 1,
      u: c.unlocked,
      s: LEVELS.map(function (l) {
        return String(c.stars[l.id] || 0);
      }).join(""),
      b: LEVELS.map(function (l) {
        const t = c.best[l.id];
        const ok = c.stars[l.id] && typeof t === "number" && isFinite(t) && t > 0;
        return ok ? Math.max(1, Math.round(t * 10)) : 0;
      }).join(","),
    };
    const body = b64urlEncode(JSON.stringify(pack));
    return SAVE_CODE_TAG + "-" + body + "-" + codeHash(body);
  }

  function decodeSaveCode(input) {
    const text = String(input == null ? "" : input).replace(/[\s\u200b-\u200d\ufeff]+/g, "");
    const m = text.match(/M24-1-([A-Za-z0-9_-]+)-([0-9a-z]{4})/);
    if (!m) return { ok: false, error: "没找到存档码，确认一下是不是复制完整了。" };
    if (codeHash(m[1]) !== m[2]) {
      return { ok: false, error: "存档码校验没通过，可能复制时漏了字符，请重新复制完整的一整串。" };
    }
    let pack;
    try {
      pack = JSON.parse(b64urlDecode(m[1]));
    } catch (e) {
      return { ok: false, error: "存档码解析失败，请确认用的是本站导出的存档码。" };
    }
    if (!pack || typeof pack !== "object" || Number(pack.v) !== 1) {
      return { ok: false, error: "这个存档码的版本不支持。" };
    }
    const raw = { unlocked: pack.u, stars: {}, best: {} };
    const sStr = typeof pack.s === "string" ? pack.s : "";
    const bArr = typeof pack.b === "string" ? pack.b.split(",") : [];
    LEVELS.forEach(function (l, i) {
      const sv = Number(sStr.charAt(i));
      if (sv >= 1 && sv <= 3) raw.stars[l.id] = Math.floor(sv);
      const bv = Number(bArr[i]);
      if (raw.stars[l.id] && isFinite(bv) && bv > 0) raw.best[l.id] = Math.round((bv / 10) * 10) / 10;
    });
    return { ok: true, campaign: sanitizeCampaign(raw) };
  }

  function openSaveCode() {
    if (state.game && !state.game.done) {
      showToast("先答完或退出当前这一题，再来管理存档码～");
      return;
    }
    pendingImport = null;
    const st = campaignStats(state.campaign);
    const code = encodeSaveCode(state.campaign);
    const html =
      '<div class="modal-emoji">💾</div>' +
      '<h3 class="modal-title">存档码</h3>' +
      '<p class="modal-sub">把闯关进度变成一串文字。清缓存、换设备前先复制保存，要用时粘贴导入。</p>' +
      '<div class="save-sec">' +
      '<div class="save-sec-title">📤 我的存档码</div>' +
      '<div class="save-sum" id="save-current-sum">当前：已通过 ' +
      st.done +
      "/" +
      TOTAL_LEVELS +
      " 关 · ⭐ " +
      st.stars +
      "/" +
      st.maxStars +
      " · 已解锁到第 " +
      st.unlocked +
      " 关</div>" +
      '<textarea class="code-box" id="save-export-text" rows="3" readonly spellcheck="false" aria-label="我的存档码">' +
      esc(code) +
      "</textarea>" +
      '<div class="modal-actions-row"><button class="btn btn-sky" type="button" data-action="copy-save-code">📋 复制存档码</button></div>' +
      "</div>" +
      '<div class="save-sec">' +
      '<div class="save-sec-title">📥 导入存档</div>' +
      '<textarea class="code-box" id="save-import-text" rows="3" placeholder="把存档码粘贴到这里" spellcheck="false" aria-label="粘贴存档码"></textarea>' +
      '<div class="save-msg" id="save-msg" hidden></div>' +
      '<div class="save-confirm" id="save-confirm" hidden></div>' +
      '<div class="modal-actions-row" id="save-import-row"><button class="btn btn-primary" type="button" data-action="import-save-code">导入并恢复进度</button></div>' +
      "</div>" +
      '<div class="modal-actions"><button class="btn" type="button" data-action="close-modal">关闭</button></div>';
    openModal(html, { dismissible: true });
    autoGrowCode($("#save-export-text"), 6);
    autoGrowCode($("#save-import-text"), 6);
  }

  function copySaveCode() {
    const ta = $("#save-export-text");
    if (!ta) return;
    const code = ta.value;
    const ok = function () {
      showToast("存档码已复制，粘贴到备忘录或微信里就能保存");
    };
    const fallback = function () {
      try {
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, code.length);
        if (document.execCommand("copy")) {
          ok();
          return;
        }
      } catch (e) {
        /* 走下面的手动提示 */
      }
      showToast("没能自动复制，请长按文字全选后手动复制");
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(ok, fallback);
    } else {
      fallback();
    }
  }

  function showSaveMsg(text, kind) {
    const msg = $("#save-msg");
    if (!msg) return;
    msg.hidden = false;
    msg.className = "save-msg " + (kind === "ok" ? "ok" : "err");
    msg.textContent = text;
  }

  // 让文本框按内容自动增高，最多显示 maxLines 行，超出再内部滚动；按整行取整避免底部裁出半行
  function autoGrowCode(ta, maxLines) {
    if (!ta) return;
    const cs = window.getComputedStyle(ta);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const border = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
    ta.style.height = "auto";
    const contentH = Math.max(0, ta.scrollHeight - pad - border);
    const lines = Math.max(3, Math.ceil((contentH - 2) / lh));
    const limit = maxLines || 6;
    const shown = Math.min(lines, limit);
    ta.style.height = Math.ceil(shown * lh + pad + border) + "px";
    ta.style.overflowY = lines > limit ? "auto" : "hidden";
  }

  function clearImportPreview() {
    pendingImport = null;
    const cf = $("#save-confirm");
    if (cf) {
      cf.hidden = true;
      cf.innerHTML = "";
    }
    const row = $("#save-import-row");
    if (row) row.hidden = false;
  }

  function onImportSaveCode() {
    const ta = $("#save-import-text");
    const msg = $("#save-msg");
    clearImportPreview();
    if (msg) msg.hidden = true;
    if (!ta) return;
    const res = decodeSaveCode(ta.value);
    if (!res.ok) {
      showSaveMsg(res.error, "err");
      return;
    }
    const cur = campaignStats(state.campaign);
    const inc = campaignStats(res.campaign);
    if (cur.done === 0 && cur.unlocked <= 1) {
      applyImport(res.campaign);
      return;
    }
    if (inc.done === 0 && inc.unlocked <= 1) {
      showSaveMsg("这个存档码里还没有闯关进度（等于从头开始），已取消导入。", "err");
      return;
    }
    pendingImport = res.campaign;
    const row = $("#save-import-row");
    if (row) row.hidden = true;
    const cf = $("#save-confirm");
    if (!cf) return;
    cf.hidden = false;
    cf.innerHTML =
      '<div class="save-compare">' +
      "<div><span>当前进度</span><b>已通过 " +
      cur.done +
      "/" +
      TOTAL_LEVELS +
      " · ⭐ " +
      cur.stars +
      "/" +
      cur.maxStars +
      "</b></div>" +
      "<div><span>存档码进度</span><b>已通过 " +
      inc.done +
      "/" +
      TOTAL_LEVELS +
      " · ⭐ " +
      inc.stars +
      "/" +
      inc.maxStars +
      "</b></div>" +
      "</div>" +
      '<div class="save-confirm-tip">' +
      (inc.done < cur.done || inc.stars < cur.stars
        ? "注意：存档码的进度比当前少。导入会覆盖当前进度，且无法撤销。"
        : "导入会用存档码覆盖当前进度，且无法撤销。") +
      "</div>" +
      '<div class="modal-actions-row">' +
      '<button class="btn btn-warn" type="button" data-action="cancel-import-save">取消</button>' +
      '<button class="btn btn-primary" type="button" data-action="confirm-import-save">确认覆盖导入</button>' +
      "</div>";
  }

  function cancelImportSave() {
    clearImportPreview();
    const msg = $("#save-msg");
    if (msg) msg.hidden = true;
  }

  function applyImport(campaign) {
    state.campaign = sanitizeCampaign(campaign);
    persist();
    renderHome();
    if (state.screen === "campaign") renderCampaign();
    pendingImport = null;
    sfx("success");
    closeModal();
    showToast("导入成功，闯关进度已恢复！");
  }

  /* ---------------- 全局事件 ---------------- */
  document.addEventListener("click", function (e) {
    const el = e.target.closest ? e.target.closest("[data-action]") : null;
    if (!el || el.disabled) return;
    const action = el.dataset.action;
    switch (action) {
      case "card":
        onCardClick(el.dataset.uid);
        break;
      case "op":
        onOpClick(el.dataset.op);
        break;
      case "undo":
        undoMove();
        break;
      case "reset":
        resetCards();
        break;
      case "hint":
        useHint();
        break;
      case "skip":
        skipTurn();
        break;
      case "quit-game":
        requestQuit();
        break;
      case "confirm-quit":
        doQuit();
        break;
      case "close-modal":
        closeModal();
        break;
      case "start-level":
      case "next-level":
      case "retry-level":
        startLevel(Number(el.dataset.level));
        break;
      case "back-map":
        closeModal();
        stopTimer();
        state.game = null;
        state.battle = null;
        showScreen("campaign");
        renderCampaign();
        break;
      case "handoff-start":
        startTurn();
        break;
      case "battle-next":
        onBattleNext();
        break;
      case "battle-rematch":
        rematchBattle();
        break;
      case "go-home":
        goHome();
        break;
      case "go-battle-setup":
        closeModal();
        stopTimer();
        state.game = null;
        state.battle = null;
        showScreen("battle");
        renderBattleSetup();
        break;
      case "go-campaign":
        closeModal();
        state.battle = null;
        state.game = null;
        showScreen("campaign");
        renderCampaign();
        break;
      case "go-battle":
        closeModal();
        state.battle = null;
        state.game = null;
        showScreen("battle");
        renderBattleSetup();
        break;
      case "brand":
        requestQuit();
        break;
      case "sound":
        toggleSound();
        break;
      case "rules":
        openRules();
        break;
      case "save-code":
        openSaveCode();
        break;
      case "copy-save-code":
        copySaveCode();
        break;
      case "import-save-code":
        onImportSaveCode();
        break;
      case "confirm-import-save":
        if (pendingImport) applyImport(pendingImport);
        break;
      case "cancel-import-save":
        cancelImportSave();
        break;
      case "set-count":
        setPlayerCount(Number(el.dataset.count));
        break;
      case "set-diff":
        setDifficulty(el.dataset.diff);
        break;
      case "set-rounds":
        setRounds(Number(el.dataset.rounds));
        break;
      case "start-battle":
        startBattleFromSetup();
        break;
      default:
        break;
    }
  });

  document.addEventListener("input", function (e) {
    const target = e.target;
    if (target && target.id === "save-import-text") {
      clearImportPreview();
      const msg = $("#save-msg");
      if (msg) msg.hidden = true;
      autoGrowCode(target, 6);
      return;
    }
    const inp = e.target.closest ? e.target.closest(".name-input") : null;
    if (!inp) return;
    const idx = Number(inp.dataset.index);
    if (!isNaN(idx)) battleSetup.names[idx] = inp.value;
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      const ov = $("#overlay");
      if (ov && !ov.hidden && ov.dataset.dismissible === "1") closeModal();
    }
  });

  /* ---------------- 初始化 ---------------- */
  function init() {
    loadAll();
    updateSoundBtn();
    renderHome();
    renderBattleSetup();
    showScreen("home");

    const ov = $("#overlay");
    if (ov) {
      ov.addEventListener("click", function (e) {
        if (e.target === ov && ov.dataset.dismissible === "1") closeModal();
      });
    }
  }

  // 供调试/自动化检查使用
  window.__M24_DEBUG__ = {
    LEVELS: LEVELS,
    state: state,
    battleSetup: battleSetup,
    TIERS: TIERS,
    saveCodec: { encode: encodeSaveCode, decode: decodeSaveCode, stats: campaignStats },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
