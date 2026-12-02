/* 建设工程项目管理刷题 */
(function () {
  "use strict";

  var STORAGE_KEY = "jzgc-pm-quiz-v2";
  var LEGACY_STORAGE_KEY = "jzgc-pm-quiz-v1";
  var BRAND_ICON = "img/grok-bot-icon.png";
  var appEl = document.getElementById("app");
  var DATA = null;
  var QUESTIONS = [];
  var META = null;

  var state = {
    view: "home", // home | quiz
    theme: "system", // system | light | dark
    autoCheck: false,
    // quiz
    mode: "all", // all | random | wrong | source | type
    filterSource: null,
    filterType: null,
    order: [], // question ids
    optionOrder: {}, // id -> original option letters in display order, stable for this sitting
    index: 0,
    selected: [], // original letters, or fill strings
    submitted: false,
    lastResult: null, // {correct, noAnswer}
  };

  var store = {
    answered: {}, // id -> {correct, pick, at}
    wrong: {}, // id -> true
    lastSession: null,
    autoCheck: false,
    theme: "system",
  };

  /* ---------- storage ---------- */
  function loadStore() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var s = JSON.parse(raw);
        store.answered = s.answered || {};
        store.wrong = s.wrong || {};
        store.lastSession = s.lastSession || null;
        store.autoCheck = !!s.autoCheck;
        store.theme = s.theme || "system";
      } else {
        // First run of the preview: keep previous correct-rate / wrong book
        // for question ids that still exist, but do not resume the old sitting
        // (chapter filters have changed).
        var legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
        if (legacy) {
          var s0 = JSON.parse(legacy);
          store.answered = s0.answered || {};
          store.wrong = s0.wrong || {};
          store.autoCheck = !!s0.autoCheck;
          store.theme = s0.theme || "system";
          store.lastSession = null;
        }
      }
    } catch (e) {}
    state.autoCheck = store.autoCheck;
    state.theme = store.theme;
    applyTheme();
  }
  function saveStore() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          answered: store.answered,
          wrong: store.wrong,
          lastSession: store.lastSession,
          autoCheck: store.autoCheck,
          theme: store.theme,
        })
      );
    } catch (e) {}
  }
  function applyTheme() {
    if (store.theme === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", store.theme);
    var dark =
      store.theme === "dark" ||
      (store.theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    var meta = document.querySelector('meta[name="theme-color"]:not([media])');
    // update both if present
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    // keep media-specific; also set a default
  }

  /* ---------- data helpers ---------- */
  function byId(id) {
    for (var i = 0; i < QUESTIONS.length; i++) if (QUESTIONS[i].id === id) return QUESTIONS[i];
    return null;
  }
  function matchesChapter(q, cid) {
    return q && q.chapterId === cid;
  }
  function sourceLabel(q) {
    return q.chapterName || q.sourceName || "";
  }
  function typeLabel(t) {
    return t === "single" ? "单选" : t === "multi" ? "多选" : "填空";
  }
  function filterCount(sid) {
    var n = 0;
    for (var i = 0; i < QUESTIONS.length; i++) if (matchesChapter(QUESTIONS[i], sid)) n++;
    return n;
  }
  function typeCount(t) {
    var n = 0;
    for (var i = 0; i < QUESTIONS.length; i++) if (QUESTIONS[i].type === t) n++;
    return n;
  }
  function stats() {
    var answered = Object.keys(store.answered).length;
    var correct = 0;
    var scored = 0;
    for (var id in store.answered) {
      if (!store.answered[id]) continue;
      if (store.answered[id].noAnswer) continue;
      scored++;
      if (store.answered[id].correct) correct++;
    }
    var rate = scored ? Math.round((correct / scored) * 100) + "%" : "—";
    var wrong = Object.keys(store.wrong).length;
    return { answered: answered, correct: correct, scored: scored, rate: rate, wrong: wrong, total: QUESTIONS.length };
  }

  /* ---------- fill matching ---------- */
  function normFill(s) {
    return String(s || "")
      .replace(/\s+/g, "")
      .replace(/[（）()【】\[\]“”"、，,。；;：:．.·]/g, "")
      .toLowerCase();
  }
  var GENERIC = {
    计划: 1,
    进度计划: 1,
    工程: 1,
    事故: 1,
    合同: 1,
    文件: 1,
    资料: 1,
  };
  function fillAccepts(blank, user) {
    var u = normFill(user);
    if (!u) return false;
    var list = (blank && blank.accept) || [blank.canonical];
    for (var i = 0; i < list.length; i++) {
      if (u === normFill(list[i])) return true;
    }
    var can = normFill(blank.canonical);
    if (u === can) return true;
    // distinctive substring: 控制性 vs 控制性进度计划; reject generic-only
    if (GENERIC[u]) return false;
    if (u.length >= 2 && (can.indexOf(u) !== -1 || u.indexOf(can) !== -1)) return true;
    return false;
  }
  function gradeFill(q, picks) {
    var blanks = q.blanks || [];
    var n = blanks.length;
    var used = [];
    var okEach = [];
    var any = q.anyOrder !== false;
    for (var i = 0; i < n; i++) {
      okEach[i] = false;
      used[i] = false;
    }
    if (!any) {
      for (var j = 0; j < n; j++) okEach[j] = fillAccepts(blanks[j], picks[j] || "");
    } else {
      // assign each user answer to at most one blank
      var taken = [];
      for (var u = 0; u < n; u++) taken[u] = false;
      for (var p = 0; p < n; p++) {
        var matched = -1;
        for (var b = 0; b < n; b++) {
          if (taken[b]) continue;
          if (fillAccepts(blanks[b], picks[p] || "")) {
            matched = b;
            break;
          }
        }
        if (matched >= 0) {
          taken[matched] = true;
          okEach[p] = true;
        } else {
          okEach[p] = false;
        }
      }
    }
    var all = okEach.every(Boolean);
    return { okEach: okEach, correct: all };
  }

  /* ---------- quiz start ---------- */
  function collectIds(opts) {
    var ids = [];
    for (var i = 0; i < QUESTIONS.length; i++) {
      var q = QUESTIONS[i];
      if (opts.source && !matchesChapter(q, opts.source)) continue;
      if (opts.type && q.type !== opts.type) continue;
      if (opts.wrongOnly && !store.wrong[q.id]) continue;
      ids.push(q.id);
    }
    return ids;
  }
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }
  function optionKeys(q) {
    return Object.keys((q && q.options) || {});
  }
  function validPerm(q, perm) {
    var keys = optionKeys(q);
    if (!perm || perm.length !== keys.length) return false;
    var seen = {};
    for (var i = 0; i < perm.length; i++) {
      if (seen[perm[i]] || keys.indexOf(perm[i]) < 0) return false;
      seen[perm[i]] = 1;
    }
    return true;
  }
  // Fresh starts shuffle choice options. A saved permutation is reused so
  // previous/next and resume keep the same order. Fill-ins are skipped.
  function buildOptionOrder(ids, reuse) {
    var map = {};
    for (var i = 0; i < ids.length; i++) {
      var q = byId(ids[i]);
      if (!q || q.type === "fill") continue;
      var keys = optionKeys(q);
      if (reuse && validPerm(q, reuse[q.id])) map[q.id] = reuse[q.id].slice();
      else map[q.id] = keys.length > 1 ? shuffle(keys) : keys.slice();
    }
    return map;
  }
  function canonicalOptionOrder(ids) {
    var map = {};
    for (var i = 0; i < ids.length; i++) {
      var q = byId(ids[i]);
      if (!q || q.type === "fill") continue;
      map[q.id] = optionKeys(q).slice();
    }
    return map;
  }
  function rowsFor(q) {
    var originals = state.optionOrder && validPerm(q, state.optionOrder[q.id])
      ? state.optionOrder[q.id]
      : optionKeys(q);
    var rows = [];
    for (var i = 0; i < originals.length; i++) {
      rows.push({
        display: String.fromCharCode(65 + i),
        original: originals[i],
        text: q.options[originals[i]],
      });
    }
    return rows;
  }
  function originalOf(q, displayLetter) {
    var rows = rowsFor(q);
    for (var i = 0; i < rows.length; i++) if (rows[i].display === displayLetter) return rows[i].original;
    return null;
  }
  function displayOf(q, originalLetter) {
    var rows = rowsFor(q);
    for (var i = 0; i < rows.length; i++) if (rows[i].original === originalLetter) return rows[i].display;
    return null;
  }
  function displayAnswerText(q) {
    var ans = q.answer || [];
    var letters = [];
    for (var i = 0; i < ans.length; i++) {
      var d = displayOf(q, ans[i]);
      if (d) letters.push(d);
    }
    if (letters.length !== ans.length) return ans.join("");
    letters.sort();
    return letters.join("");
  }
  function displayAnswerDetail(q) {
    if (q.type === "fill") return "参考答案：" + (q.answer || []).join("；");
    var ans = (q.answer || []).slice();
    var parts = [];
    for (var i = 0; i < ans.length; i++) {
      var d = displayOf(q, ans[i]);
      var text = q.options && q.options[ans[i]] != null ? q.options[ans[i]] : "";
      if (d && text) parts.push(d + "　" + text);
      else if (d) parts.push(d);
      else parts.push(String(ans[i]));
    }
    return "正确答案：" + (parts.length ? parts.join("；") : "（未给出）");
  }
  function startQuiz(opts) {
    var ids = collectIds(opts);
    if (opts.random) ids = shuffle(ids);
    if (!ids.length) {
      alert(opts.wrongOnly ? "还没有错题。做题判错后会收录到这里。" : "这个分类里暂时没有题目。");
      return;
    }
    state.view = "quiz";
    state.mode = opts.mode;
    state.filterSource = opts.source || null;
    state.filterType = opts.type || null;
    state.order = ids;
    state.optionOrder = buildOptionOrder(ids, null);
    state.index = 0;
    state.selected = [];
    state.submitted = false;
    state.lastResult = null;
    persistSession();
    render();
    window.scrollTo(0, 0);
  }
  function persistSession() {
    store.lastSession = {
      mode: state.mode,
      filterSource: state.filterSource,
      filterType: state.filterType,
      order: state.order,
      index: state.index,
      optionOrder: state.optionOrder || {},
    };
    saveStore();
  }
  function resumeSession() {
    var s = store.lastSession;
    if (!s || !s.order || !s.order.length) return;
    state.view = "quiz";
    state.mode = s.mode;
    state.filterSource = s.filterSource;
    state.filterType = s.filterType;
    state.order = s.order;
    state.index = Math.min(s.index || 0, s.order.length - 1);
    // Sessions saved before option shuffle had a fixed A–E order. Keep that
    // order for the rest of the sitting instead of reshuffling on resume.
    if (s.optionOrder) state.optionOrder = buildOptionOrder(s.order, s.optionOrder);
    else state.optionOrder = canonicalOptionOrder(s.order);
    state.selected = [];
    state.submitted = false;
    state.lastResult = null;
    // if this question was already answered in this sitting we still start fresh UI,
    // but user can re-answer. Fine.
    persistSession();
    render();
    window.scrollTo(0, 0);
  }

  /* ---------- answer flow ---------- */
  function currentQ() {
    return byId(state.order[state.index]);
  }
  function toggleSelect(letter) {
    var q = currentQ();
    if (!q || state.submitted || q.type === "fill") return;
    var orig = originalOf(q, letter);
    if (!orig) return;
    if (q.type === "single") {
      state.selected = [orig];
      render();
      if (state.autoCheck) submit();
      return;
    }
    var i = state.selected.indexOf(orig);
    if (i >= 0) state.selected.splice(i, 1);
    else state.selected.push(orig);
    state.selected.sort();
    render();
  }
  function sameSet(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    var aa = a.slice().sort().join("");
    var bb = b.slice().sort().join("");
    return aa === bb;
  }
  function submit() {
    var q = currentQ();
    if (!q || state.submitted) return;
    if (q.type === "fill") {
      var inputs = appEl.querySelectorAll(".blank-input");
      var picks = [];
      for (var i = 0; i < inputs.length; i++) picks.push(inputs[i].value);
      state.selected = picks;
      if (picks.every(function (x) { return !String(x).trim(); })) return;
      var g = gradeFill(q, picks);
      state.submitted = true;
      state.lastResult = { correct: g.correct, noAnswer: false, okEach: g.okEach };
      record(q, g.correct, false, picks);
      render();
      return;
    }
    if (!state.selected.length) return;
    var noAns = !q.answer || !q.answer.length || q.noAnswer;
    if (noAns) {
      state.submitted = true;
      state.lastResult = { correct: null, noAnswer: true };
      store.answered[q.id] = { correct: false, noAnswer: true, pick: state.selected.slice(), at: Date.now() };
      saveStore();
      persistSession();
      render();
      return;
    }
    var ok = sameSet(state.selected, q.answer);
    state.submitted = true;
    state.lastResult = { correct: ok, noAnswer: false };
    record(q, ok, false, state.selected.slice());
    render();
  }
  function record(q, correct, noAnswer, pick) {
    store.answered[q.id] = { correct: !!correct, noAnswer: !!noAnswer, pick: pick, at: Date.now() };
    if (correct) delete store.wrong[q.id];
    else if (!noAnswer) store.wrong[q.id] = true;
    saveStore();
    persistSession();
  }
  function go(delta) {
    var n = state.index + delta;
    if (n < 0 || n >= state.order.length) {
      if (n >= state.order.length) {
        state.view = "home";
        store.lastSession = store.lastSession; // keep, but at end
        state.index = state.order.length - 1;
        persistSession();
        render();
        return;
      }
      return;
    }
    state.index = n;
    state.selected = [];
    state.submitted = false;
    state.lastResult = null;
    persistSession();
    render();
    window.scrollTo(0, 0);
  }

  /* ---------- render helpers ---------- */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function iconBack() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  }
  function iconSun() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M3 12h2M19 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  }
  function iconMoon() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3a8 8 0 1 0 5 13 7 7 0 0 1-5-13z"/></svg>';
  }

  function renderHome() {
    var st = stats();
    var chapters = ((META && META.chapters) || []).slice();
    var resume = store.lastSession && store.lastSession.order && store.lastSession.order.length;
    var resumeIdx = resume ? Math.min(store.lastSession.index || 0, store.lastSession.order.length - 1) : 0;
    var resumeTxt = resume
      ? "第 " + (resumeIdx + 1) + " / " + store.lastSession.order.length + " 题"
      : "";

    var themeIcon = store.theme === "dark" ? iconSun() : iconMoon();
    // if system, show the opposite of current appearance as "toggle hint"
    var isDark =
      store.theme === "dark" ||
      (store.theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    themeIcon = isDark ? iconSun() : iconMoon();

    var html = "";
    html += '<div class="page">';
    html += '<header class="topbar">';
    html += '<img class="brand-icon" src="' + BRAND_ICON + '" width="36" height="36" alt="" />';
    html += '<div><div class="brand-title">建设工程项目管理刷题</div>';
    html += '<div class="brand-sub"><span class="preview-tag">解析试用版</span> · 共 ' + st.total + " 题</div></div>";
    html += '<div class="topbar-actions">';
    html += '<button class="icon-btn" type="button" data-act="theme" aria-label="切换外观">' + themeIcon + "</button>";
    html += "</div></header>";

    html += '<div class="exam-chip"><span class="dot"></span>闭卷考试　12 月 3 日（周四）10:00–12:00</div>';

    html += '<div class="stats">';
    html += '<div class="stat"><div class="n">' + st.answered + '</div><div class="l">已作答</div></div>';
    html += '<div class="stat"><div class="n">' + esc(st.rate) + '</div><div class="l">正确率</div></div>';
    html += '<div class="stat"><div class="n">' + st.wrong + '</div><div class="l">错题本</div></div>';
    html += "</div>";

    if (resume) {
      html += '<button class="resume" type="button" data-act="resume"><div><div class="t">继续上次练习</div><div class="s">' +
        esc(resumeTxt) + '</div></div><div class="arrow">→</div></button>';
    }

    html += '<section class="sec"><h2 class="sec-h">练习方式</h2><div class="mode-grid">';
    html += '<button class="mode-card" type="button" data-act="start-all"><div class="t">全部顺序</div><div class="s">按章节依次刷完</div></button>';
    html += '<button class="mode-card" type="button" data-act="start-random"><div class="t">随机练习</div><div class="s">打乱顺序重新练</div></button>';
    html += '<button class="mode-card" type="button" data-act="start-wrong"><div class="t">只刷错题</div><div class="s">' + st.wrong + " 道待复习</div></button>";
    html += '<button class="mode-card" type="button" data-act="toggle-auto"><div class="t">单选选完即判</div><div class="s">' +
      (state.autoCheck ? "已开启" : "已关闭，需点确定") + "</div></button>";
    html += "</div></section>";

    html += '<section class="sec"><h2 class="sec-h">按题型</h2><div class="type-row">';
    html += typeRow("single", "单选题", typeCount("single"));
    html += typeRow("multi", "多选题", typeCount("multi"));
    html += typeRow("fill", "填空题", typeCount("fill"));
    html += "</div></section>";

    html += '<section class="sec"><h2 class="sec-h">按章节</h2><div class="chap-list">';
    for (var i = 0; i < chapters.length; i++) {
      var ch = chapters[i];
      var n = typeof ch.filterCount === "number" ? ch.filterCount : filterCount(ch.id);
      var sub = "";
      if (ch.single || ch.multi || ch.fill) {
        var bits = [];
        if (ch.single) bits.push("单选 " + ch.single);
        if (ch.multi) bits.push("多选 " + ch.multi);
        if (ch.fill) bits.push("填空 " + ch.fill);
        sub = bits.join(" · ");
      }
      html +=
        '<button class="chap-card" type="button" data-act="start-source" data-id="' +
        esc(ch.id) +
        '"><span class="t">' +
        esc(ch.name) +
        (sub ? '<span class="s" style="display:block;font-weight:400;color:var(--muted);font-size:12px;margin-top:2px">' + esc(sub) + "</span>" : "") +
        '</span><span class="count">' +
        n +
        "</span></button>";
    }
    html += "</div></section>";

    html += '<div class="foot-actions">';
    html += '<button class="linkish" type="button" data-act="clear">清空本地进度</button>';
    html += "</div>";
    html += '<p class="fine-print">选完并提交后显示解析。题目已去重，并按章节重新归类。<br>作答记录只保存在这台设备的浏览器里。本页是试用版，尚未发布到仓库。</p>';
    html += "</div>";
    appEl.innerHTML = html;
  }
  function typeRow(t, label, n) {
    return (
      '<button class="type-card" type="button" data-act="start-type" data-type="' +
      t +
      '"><span class="t">' +
      label +
      '</span><span class="count">' +
      n +
      "</span></button>"
    );
  }

  function renderQuiz() {
    var q = currentQ();
    var total = state.order.length;
    var i = state.index;
    if (!q) {
      appEl.innerHTML = '<div class="page"><p class="empty">没有题目。</p></div>';
      return;
    }
    var pct = Math.round(((i + (state.submitted ? 1 : 0)) / total) * 100);
    var st = stats();

    var html = "";
    html += '<div class="page page-quiz">';
    html += '<div class="q-nav">';
    html += '<button class="back" type="button" data-act="home" aria-label="返回">' + iconBack() + "</button>";
    html += '<div class="progress-wrap"><div class="progress-meta"><span>' + (i + 1) + " / " + total + "</span>";
    html += "<span>正确率 " + esc(st.rate) + "</span></div>";
    html += '<div class="progress-bar"><span style="width:' + pct + '%"></span></div></div>';
    html += "</div>";

    html += '<div class="tags">';
    html += '<span class="tag muted-fill">' + typeLabel(q.type) + "</span>";
    html += '<span class="tag">' + esc(q.chapterName || q.sourceName || "") + "</span>";
    if (q.flagged) html += '<span class="tag warn">待核</span>';
    if (q.noAnswer || !((q.answer && q.answer.length) || q.type === "never")) {
      if (q.type !== "fill" && (!q.answer || !q.answer.length)) html += '<span class="tag warn">无答案</span>';
    }
    html += "</div>";

    if (q.stemHtml) {
      html += '<div class="stem">' + q.stemHtml + "</div>";
    } else if (q.type === "fill") {
      html += renderFillStem(q);
    } else {
      html += '<p class="stem">' + esc(q.stem) + "</p>";
    }
    if (q.image) {
      html +=
        '<div class="q-img-wrap"><img src="' +
        esc(q.image) +
        '" alt="题目附图：矩阵式组织结构示意" /></div>';
    }
    var notes = q.displayNotes || [];
    for (var n = 0; n < notes.length; n++) {
      html += '<div class="notes">' + esc(notes[n]) + "</div>";
    }

    if (q.type !== "fill") {
      html += '<div class="opts" role="group">';
      var rows = rowsFor(q);
      for (var k = 0; k < rows.length; k++) {
        var row = rows[k];
        var L = row.display;
        var cls = "opt";
        var sel = state.selected.indexOf(row.original) >= 0;
        if (!state.submitted && sel) cls += " selected";
        if (state.submitted) {
          var noAns = state.lastResult && state.lastResult.noAnswer;
          if (noAns) {
            if (sel) cls += " selected";
          } else {
            var isAns = (q.answer || []).indexOf(row.original) >= 0;
            if (isAns) cls += " correct";
            else if (sel) cls += " wrong";
          }
        }
        html +=
          '<button class="' +
          cls +
          '" type="button" data-act="opt" data-letter="' +
          L +
          '"' +
          (state.submitted ? " disabled" : "") +
          '><span class="letter">' +
          L +
          '</span><span class="txt">' +
          esc(row.text) +
          "</span></button>";
      }
      html += "</div>";
    }

    if (state.submitted) html += renderFeedback(q);

    html += '<div class="actions">';
    if (i > 0) html += '<button class="btn btn-ghost" type="button" data-act="prev">上一题</button>';
    if (!state.submitted) {
      html += '<button class="btn btn-primary" type="button" data-act="submit">确定</button>';
    } else if (i < total - 1) {
      html += '<button class="btn btn-primary" type="button" data-act="next">下一题</button>';
    } else {
      html += '<button class="btn btn-primary" type="button" data-act="home">完成，返回</button>';
    }
    html += "</div></div>";
    appEl.innerHTML = html;
  }

  function renderFillStem(q) {
    var parts = String(q.stem || "").split("____");
    var html = '<p class="fill-stem">';
    var n = (q.blanks && q.blanks.length) || parts.length - 1;
    for (var i = 0; i < parts.length; i++) {
      html += esc(parts[i]);
      if (i < n) {
        var val = (state.selected && state.selected[i]) || "";
        var cls = "blank-input";
        if (state.submitted && state.lastResult && state.lastResult.okEach) {
          cls += state.lastResult.okEach[i] ? " ok" : " bad";
        }
        html +=
          '<input class="' +
          cls +
          '" type="text" inputmode="text" autocomplete="off" autocorrect="off" spellcheck="false" data-blank="' +
          i +
          '" value="' +
          esc(val) +
          '" aria-label="第 ' +
          (i + 1) +
          ' 空"' +
          (state.submitted ? " disabled" : "") +
          " />";
      }
    }
    html += "</p>";
    return html;
  }

  function renderFeedback(q) {
    var r = state.lastResult || {};
    var cls = "feedback";
    var title = "";
    var answerLine = "";
    if (r.noAnswer) {
      cls += " na";
      title = "原文件未给出答案";
      answerLine = "本题不记分，也没有写入错题本。下面只讲解考点，不作为正式答案。";
    } else if (r.correct) {
      cls += " ok";
      title = "回答正确";
      answerLine = displayAnswerDetail(q);
    } else {
      cls += " bad";
      title = "回答错误";
      answerLine = displayAnswerDetail(q);
    }
    var html = '<div class="' + cls + '"><div class="h">' + title + "</div>";
    if (answerLine) html += '<div class="b answer-line">' + esc(answerLine) + "</div>";
    if (q.explanation) {
      html +=
        '<div class="explain"><div class="explain-h">解析</div><div class="explain-b">' +
        esc(q.explanation) +
        "</div></div>";
    }
    var flags = q.flagReason || [];
    if (flags.length) {
      html += '<div class="flag-note">待核说明：' + flags.map(esc).join("；") + "</div>";
    }
    html += '<div class="src">' + esc(sourceLabel(q)) + "</div></div>";
    return html;
  }

  function render() {
    if (state.view === "quiz") renderQuiz();
    else renderHome();
  }

  /* ---------- events ---------- */
  function onClick(e) {
    var t = e.target.closest("[data-act]");
    if (!t) return;
    var act = t.getAttribute("data-act");
    if (act === "theme") {
      var isDark =
        store.theme === "dark" ||
        (store.theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
      store.theme = isDark ? "light" : "dark";
      state.theme = store.theme;
      applyTheme();
      saveStore();
      render();
      return;
    }
    if (act === "start-all") return startQuiz({ mode: "all" });
    if (act === "start-random") return startQuiz({ mode: "random", random: true });
    if (act === "start-wrong") return startQuiz({ mode: "wrong", wrongOnly: true, random: true });
    if (act === "start-type") return startQuiz({ mode: "type", type: t.getAttribute("data-type") });
    if (act === "start-source") return startQuiz({ mode: "source", source: t.getAttribute("data-id") });
    if (act === "toggle-auto") {
      state.autoCheck = !state.autoCheck;
      store.autoCheck = state.autoCheck;
      saveStore();
      render();
      return;
    }
    if (act === "resume") return resumeSession();
    if (act === "clear") {
      if (confirm("确定清空本机作答记录、错题本和上次进度？题目本身不会被删除。")) {
        store.answered = {};
        store.wrong = {};
        store.lastSession = null;
        saveStore();
        render();
      }
      return;
    }
    if (act === "home") {
      state.view = "home";
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (act === "opt") return toggleSelect(t.getAttribute("data-letter"));
    if (act === "submit") return submit();
    if (act === "next") return go(1);
    if (act === "prev") return go(-1);
  }

  function onKey(e) {
    if (state.view !== "quiz") return;
    var q = currentQ();
    if (!q) return;
    if (e.key === "Enter" && !state.submitted) {
      if (document.activeElement && document.activeElement.classList.contains("blank-input")) {
        // stay, or submit if last blank?
      }
      submit();
      return;
    }
    if (state.submitted && (e.key === "Enter" || e.key === "ArrowRight")) {
      go(1);
      return;
    }
    if (e.key === "ArrowLeft") {
      go(-1);
      return;
    }
    if (state.submitted || q.type === "fill") return;
    var k = e.key.toUpperCase();
    if (originalOf(q, k)) toggleSelect(k);
  }

  /* ---------- boot ---------- */
  function boot(data) {
    DATA = data;
    QUESTIONS = data.questions || [];
    META = data.meta || {};
    loadStore();
    document.title = (META.title || "建设工程项目管理刷题");
    appEl.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () {
      if (store.theme === "system") render();
    });

    var params = new URLSearchParams(location.search);
    var qa = params.get("qa");
    var start = params.get("start");
    var qid = params.get("qid");
    if (qa === "question" || start === "all" || qid) {
      startQuiz({ mode: "all" });
      if (qid) {
        var ix = state.order.indexOf(qid);
        if (ix >= 0) {
          state.index = ix;
          persistSession();
          render();
        }
      } else if (qa === "question") {
        // a representative question with the org-chart image
        var ix2 = state.order.indexOf("q021");
        if (ix2 >= 0) {
          state.index = ix2;
          persistSession();
          render();
        }
      }
      return;
    }
    render();
  }

  function start() {
    if (window.QUIZ_DATA && window.QUIZ_DATA.questions) {
      boot(window.QUIZ_DATA);
      return;
    }
    fetch("questions.json")
      .then(function (r) { return r.json(); })
      .then(boot)
      .catch(function () {
        appEl.innerHTML =
          '<div class="page"><p class="empty">题库加载失败。请用本地服务器打开，或确认 questions.js 与本页在同一目录。</p></div>';
      });
  }
  start();
})();
