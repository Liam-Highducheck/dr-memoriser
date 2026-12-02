// DR Memoriser. Cases come from data/cases.json (every DR with optimal length <= 6, one per shape). Progress lives in
// Store (SQLite on this device). The cube is cubing.js's twisty-player, the same viewer the drm doc page uses.
(async () => {
  const $ = (id) => document.getElementById(id);
  const MIN = 60000;
  // review gaps by level. A miss goes back to level 0, a fast optimal answer moves up one.
  const STEPS = [1, 10, 60, 480, 1440, 4320, 10080, 23040, 50400].map((m) => m * MIN);
  const LEARNING_AT_ONCE = 8;
  const DEFAULTS = { cls: "4c4e", len: 4, type: "all", upto: false, mode: "review", target: 10, showLen: false, auto: false, back: false, showScr: false, tap: false, randDR: true, randMirror: false, randUD: false,
    app: "custom", algs: "", finish: "", after: "", order: "shuffle", tps: 10, tpsCustom: false };
  const S = { ...DEFAULTS };

  // ---- load cases, open storage
  const [CASES, st] = await Promise.all([
    fetch("data/cases.json").then((r) => r.json()),
    Store.open().then(() => Store.load()),
  ]);
  const loaded = st.settings.s || {};
  Object.assign(S, loaded);
  if ((loaded.v || 0) < 2) { S.randDR = true; S.showScr = false; }   // v2: random DR moves on by default, scramble text hidden
  if ((loaded.v || 0) < 3) S.auto = false;   // v3: no automatic next case after a fast answer
  if ((loaded.v || 0) < 4) S.showLen = false;   // v4: the hint bar starts closed
  if (loaded.v && loaded.v < 5) S.app = "dr";   // v5: custom alg sets. Someone already using the app stays on DR.
  S.v = 5;
  const isDR = () => S.app === "dr";
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  let prog = st.progress;
  // k.t = 1: some optimal solution is class-keeping setup moves then the class's shortest trigger. k.t = 0: every optimal
  // solution has an R/L quarter turn before that, which changes the class (the rzp breaks).
  const counter = new Map(), minLen = {}, trigMemo = {};
  for (const k of CASES) {
    const key = `${k.c}/${k.m}/${k.t}`;
    k.no = (counter.get(key) || 0) + 1; counter.set(key, k.no);
    k.id = String(k.id);
    minLen[k.c] = Math.min(minLen[k.c] ?? 99, k.m);
  }
  const label = (k) => (k.alg ? `#${k.no}` : `${k.t ? "T" : "B"}${k.no}`);
  const isTrigger = (moves, min) => { const i = moves.findIndex((t) => /^[RL]'?$/.test(t)); return i >= moves.length - min; };
  const classes = [...new Set(CASES.map((k) => k.c))];
  const caseById = new Map(CASES.map((k) => [k.id, k]));
  if (!classes.includes(S.cls)) S.cls = DEFAULTS.cls;
  const saveSettings = () => Store.setting("s", S).catch(() => {});

  // ---- cube model (only to list optimal solutions for the exact scramble shown)
  $("case-name").textContent = "Loading cases…";
  await new Promise((r) => setTimeout(r, 30));
  const C = Cube, D = DR(C);

  // ---- 3D cube
  // Turn speed. cubing.js takes 500 ms / tempoScale for a move added by hand and 1000 ms / tempoScale for a quarter turn
  // of a played alg, so each gets its own scale. tps 0 = instant.
  const tempo = (kind) => (!(S.tps > 0) ? 1e4 : kind === "add" ? S.tps / 2 : S.tps);
  const player = new window.__cubing.TwistyPlayer({
    puzzle: "3x3x3", visualization: "3D", controlPanel: "none", background: "none", hintFacelets: "none",
    backView: S.back ? "top-right" : "none", experimentalDragInput: "auto", tempoScale: tempo("add"),
  });
  $("cube").appendChild(player);

  // ---- settings drawer
  const bind = (id, key, num) => {
    const el = $(id);
    if (el.type === "checkbox") el.checked = !!S[key]; else el.value = S[key];
    el.addEventListener("change", () => {
      S[key] = el.type === "checkbox" ? el.checked : num ? Math.max(2, +el.value || DEFAULTS[key]) : el.value;
      saveSettings();
      if (key === "back") player.backView = S.back ? "top-right" : "none";
      if (key === "showLen") showCase();
      if (key === "target") renderSet();
    });
  };
  bind("target", "target", true); bind("show-len", "showLen"); bind("auto", "auto"); bind("back", "back");
  bind("rand-dr", "randDR"); bind("rand-mirror", "randMirror"); bind("rand-ud", "randUD");
  const target = () => S.target * 1000;
  function syncTps() {
    const preset = !S.tpsCustom && [5, 10, 20, 0].includes(S.tps);
    $("tps").value = preset ? String(S.tps) : "custom";
    $("tps-custom-row").hidden = preset;
    $("tps-custom").value = S.tps > 0 ? S.tps : 10;
  }
  $("tps").addEventListener("change", () => {
    const v = $("tps").value;
    if (v === "custom") { S.tpsCustom = true; if (!(S.tps > 0)) S.tps = 10; }
    else { S.tpsCustom = false; S.tps = +v; }
    saveSettings(); syncTps(); player.tempoScale = tempo("add");
    if (v === "custom") $("tps-custom").focus();
  });
  $("tps-custom").addEventListener("change", () => {
    const v = +$("tps-custom").value;
    S.tps = v > 0 ? Math.min(100, Math.max(0.5, v)) : 10;
    saveSettings(); syncTps(); player.tempoScale = tempo("add");
  });
  syncTps();
  const openDrawer = () => { $("scrim").hidden = false; $("drawer").hidden = false; $("close-settings").focus(); };
  const closeDrawer = () => { $("scrim").hidden = true; $("drawer").hidden = true; };
  $("open-settings").addEventListener("click", openDrawer);
  $("close-settings").addEventListener("click", closeDrawer);
  $("scrim").addEventListener("click", closeDrawer);
  const storeText = {
    sqlite: () => `Progress is kept in a SQLite database on this device (${Store.detail}). It stays when you close the app. Back it up before deleting the app or clearing site data.`,
    local: () => `SQLite is not available here (${Store.detail}), so progress is kept in the browser's local storage instead.`,
    locked: () => `The progress database is open in another tab or window. Close the other one and reload. Nothing is saved from this one.`,
  };
  const storeNote = () => (storeText[Store.mode] ? storeText[Store.mode]() : "");
  $("store-note").textContent = storeNote();
  $("open-info").addEventListener("click", () => { $("info-store").textContent = storeNote(); $("info").showModal(); });

  // ---- the chosen set
  let set = [];
  function fillClasses() {
    $("cls").innerHTML = classes.map((c) => `<option value="${c}">${c} (${CASES.filter((k) => k.c === c).length})</option>`).join("");
    $("cls").value = S.cls;
  }
  const typeOk = (k) => S.type === "all" || (S.type === "trig" ? k.t === 1 : k.t === 0);
  const pool = () => CASES.filter((k) => k.c === S.cls && typeOk(k));
  // How people write the class's shortest trigger: of its mirror images, the one with the fewest L, D and B turns, then the fewest primes.
  function trigText(cls) {
    if (trigMemo[cls]) return trigMemo[cls];
    const cost = (a) => {
      const t = a.split(" "), iu = t.findIndex((x) => x[0] === "U"), id = t.findIndex((x) => x[0] === "D");
      return t.reduce((n, x) => n + ("LDB".includes(x[0]) ? 10 : 0) + (x.endsWith("'") ? 1 : 0), t[0][0] === "R" ? 0 : 5) + (iu >= 0 && id >= 0 && id < iu ? 1 : 0);
    };
    let best = null;
    for (const k of CASES) {
      if (k.c !== cls || k.m !== minLen[cls]) continue;
      for (let m = 0; m < 8; m++) {
        const a = mirrorAlg(k.s, [m & 1, m & 2, m & 4].map(Boolean)), c = cost(a);
        if (!best || c < best.c || (c === best.c && a < best.a)) best = { a, c };
      }
    }
    return (trigMemo[cls] = best.a);
  }
  function fillTypes() {
    const n = CASES.filter((k) => k.c === S.cls), t = n.filter((k) => k.t).length;
    $("type").innerHTML = `<option value="all">All (${n.length})</option><option value="trig">Ends in trigger (${t})</option><option value="brk">Breaks rzp (${n.length - t})</option>`;
    if (S.type === "trig" && !t) S.type = "all";
    if (S.type === "brk" && t === n.length) S.type = "all";
    $("type").value = S.type;
    const tg = trigText(S.cls);
    $("trig-line").innerHTML = `Standard trigger: <b>${tg}</b>`;
    $("trig-detail").textContent = `The shortest way to finish DR from ${S.cls} is ${tg}. Its mirror images count as the same trigger, so R, R', L and L' are interchangeable. "Ends in trigger" cases are setup moves that keep the class, then the trigger. "Breaks rzp" cases need an earlier quarter turn that changes the class first.`;
  }
  function fillLengths() {
    const cnt = {};
    for (const k of pool()) cnt[k.m] = (cnt[k.m] || 0) + 1;
    const ls = Object.keys(cnt).map(Number).sort((a, b) => a - b);
    if (!ls.includes(S.len)) S.len = ls.find((m) => cnt[m] >= 5) || ls[0];
    $("len").innerHTML = ls.map((m) => `<option value="${m}">${m} (${cnt[m]})</option>`).join("");
    $("len").value = S.len;
  }
  function buildSet() {
    if (!isDR()) { set = CUSTOM; $("c-count").textContent = `${set.length} alg${set.length === 1 ? "" : "s"}`; return; }
    set = pool().filter((k) => (S.upto ? k.m <= S.len : k.m === S.len));
    $("set-count").textContent = `${set.length} case${set.length === 1 ? "" : "s"}`;
  }

  // ---- custom alg sets. A case's id comes from its moves, so progress follows an alg through edits of the list.
  let CUSTOM = [], customById = new Map(), FIN = null, AFT = null, deck = [], dpos = 0, opos = 0;
  const hashId = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return "a:" + (h >>> 0).toString(36); };
  function compileCustom(algs, finish, after) {
    const errors = [], cases = [], ids = new Set();
    algs.split("\n").forEach((line, i) => {
      const cut = line.indexOf("//"), moves = (cut < 0 ? line : line.slice(0, cut)).trim(), name = cut < 0 ? "" : line.slice(cut + 2).trim();
      if (!moves) return;
      const seq = Cube3.parseSeq(moves);
      if (seq.error) return errors.push(`Line ${i + 1}: ${seq.error}`);
      if (!seq.length) return errors.push(`Line ${i + 1}: the moves cancel out`);
      const alg = Cube3.text(seq), id = hashId(alg);
      if (ids.has(id)) return;
      ids.add(id); cases.push({ id, alg, seq, name, no: cases.length + 1 });
    });
    const fin = Cube3.compile(finish), aft = Cube3.compile(after);
    if (fin.error) errors.push(`Finish state: ${fin.error}`);
    if (aft.error) errors.push(`After the case: ${aft.error}`);
    return { errors, cases, fin, aft };
  }
  function useCustom(r) { CUSTOM = r.cases; customById = new Map(CUSTOM.map((k) => [k.id, k])); FIN = r.fin; AFT = r.aft; deck = []; dpos = 0; opos = 0; }
  // Named sets: S.sets holds each set's name, algs, finish state and after moves. S.setId is the one being trained.
  if (!Array.isArray(S.sets) || !S.sets.length) S.sets = [{ id: "s1", name: "My algs", algs: S.algs || "", finish: S.finish || "", after: S.after || "" }];
  delete S.algs; delete S.finish; delete S.after;
  if (!S.sets.some((x) => x.id === S.setId)) S.setId = S.sets[0].id;
  const cs = () => S.sets.find((x) => x.id === S.setId);
  function loadSet() {
    const x = cs(), r = compileCustom(x.algs, x.finish, x.after);
    if (r.errors.length) { r.fin = r.fin.error ? Cube3.compile("") : r.fin; r.aft = r.aft.error ? Cube3.compile("") : r.aft; }
    useCustom(r);
  }
  loadSet();
  function fillSets() {
    $("set-pick").innerHTML = S.sets.map((x) => `<option value="${esc(x.id)}">${esc(x.name || "Untitled")}</option>`).join("");
    $("set-pick").value = S.setId;
  }
  const finishNote = (fin) => !(cs().finish || "").trim() ? "Finish state: solved." : fin.exact
    ? `Finish state: ${fin.size} position${fin.size === 1 ? "" : "s"}, any of them counts as done.`
    : "Finish state: too many positions to list, so only the one drawn for each case counts as done when you turn the cube.";
  function openEditor(open) {
    $("editor").hidden = !open; $("edit-algs").setAttribute("aria-expanded", String(open));
    delArmed = false; $("delete-set").textContent = "Delete set"; $("delete-set").disabled = S.sets.length < 2;
    if (open) { const x = cs(); $("set-name").value = x.name; $("algs").value = x.algs; $("finish").value = x.finish; $("after").value = x.after; $("editor-msg").textContent = CUSTOM.length ? finishNote(FIN) : ""; $("editor-msg").className = "note"; }
  }
  $("edit-algs").addEventListener("click", () => openEditor($("editor").hidden));
  $("cancel-algs").addEventListener("click", () => openEditor(false));
  $("save-algs").addEventListener("click", () => {
    const msg = $("editor-msg");
    msg.textContent = "Checking…"; msg.className = "note";
    setTimeout(() => {
      const r = compileCustom($("algs").value, $("finish").value, $("after").value);
      if (r.errors.length) { msg.textContent = r.errors.slice(0, 6).join(" · "); msg.className = "note err"; return; }
      if (!r.cases.length) { msg.textContent = "Add at least one algorithm."; msg.className = "note err"; return; }
      Object.assign(cs(), { name: $("set-name").value.trim() || "Untitled", algs: $("algs").value, finish: $("finish").value, after: $("after").value });
      useCustom(r); openEditor(false); fillSets(); changeSet();
      status(`Saved ${r.cases.length} alg${r.cases.length === 1 ? "" : "s"}. ${finishNote(FIN)}`, "info");
    }, 20);
  });
  $("set-pick").addEventListener("change", () => { S.setId = $("set-pick").value; loadSet(); openEditor(!CUSTOM.length); changeSet(); renderStats(); });
  $("new-set").addEventListener("click", () => {
    let n = S.sets.length + 1; while (S.sets.some((x) => x.name === `Set ${n}`)) n++;
    const id = "s" + Date.now().toString(36);
    S.sets.push({ id, name: `Set ${n}`, algs: "", finish: "", after: "" });
    S.setId = id; loadSet(); fillSets(); changeSet(); openEditor(true); $("set-name").focus(); $("set-name").select();
  });
  let delArmed = false;
  $("delete-set").addEventListener("click", () => {
    if (S.sets.length < 2) return;
    if (!delArmed) { delArmed = true; $("delete-set").textContent = `Press again to delete "${cs().name}"`; return; }
    S.sets = S.sets.filter((x) => x.id !== S.setId); S.setId = S.sets[0].id;
    loadSet(); fillSets(); openEditor(false); changeSet(); renderStats();
    status("Set deleted. Progress on its algs is kept, in case they are in another set.", "info");
  });
  function pickCustom() {
    const n = set.length, last = cur && cur.k;
    if (S.order === "review") return pickReview();
    if (S.order === "order") return set[opos++ % n];
    if (S.order === "random") { let k; do k = set[Math.floor(Math.random() * n)]; while (n > 1 && k === last); return k; }
    if (dpos >= deck.length) {   // shuffle: every alg once, then a new order that doesn't start with the one just shown
      deck = shuffle(set.slice()); dpos = 0;
      if (n > 1 && deck[0] === last) [deck[0], deck[n - 1]] = [deck[n - 1], deck[0]];
    }
    return deck[dpos++];
  }
  const stateOf = (k) => { const r = prog[k.id]; return !r ? "new" : r.box <= 1 ? "learn" : r.box <= 3 ? "young" : "known"; };

  // ---- choosing the next case
  let queue = [], qpos = 0, misses = [], recent = [], ahead = false, ended = false;
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  function startRecap(list) { queue = shuffle(list.slice()); qpos = 0; misses = []; }
  function pickReview() {
    const now = Date.now();
    const skip = new Set(recent.slice(-Math.min(3, set.length - 1)));
    const pool = set.filter((k) => !skip.has(k.id));
    const due = pool.filter((k) => prog[k.id] && prog[k.id].due <= now).sort((a, b) => prog[a.id].due - prog[b.id].due);
    ahead = false;
    if (due.length) return due[0];
    const fresh = pool.filter((k) => !prog[k.id]);
    const learning = set.filter((k) => prog[k.id] && prog[k.id].box <= 1).length;
    if (fresh.length && learning < LEARNING_AT_ONCE) return fresh[Math.floor(Math.random() * fresh.length)];
    const seen = pool.filter((k) => prog[k.id]).sort((a, b) => prog[a.id].due - prog[b.id].due);
    if (seen.length) { ahead = true; return seen[0]; }
    return fresh.length ? fresh[0] : set[0];
  }

  // ---- scrambles
  const MIRRORS = [["R", "L"], ["U", "D"], ["F", "B"]];
  function mirrorAlg(s, which) {
    const sw = {}; let odd = 0;
    which.forEach((on, i) => { if (on) { const [a, b] = MIRRORS[i]; sw[a] = b; sw[b] = a; odd ^= 1; } });
    return s.split(" ").map((t) => {
      const f = sw[t[0]] || t[0], suf = t.slice(1);
      return f + (odd && suf !== "2" ? (suf === "'" ? "" : "'") : suf);
    }).join(" ");
  }
  const DRNAMES = ["U", "U2", "U'", "D", "D2", "D'", "R2", "L2", "F2", "B2"];
  const axisOf = (x) => ("UD".includes(x[0]) ? 0 : "RL".includes(x[0]) ? 1 : 2);
  function randomDR(n) {
    const out = [];
    while (out.length < n) {
      const m = DRNAMES[Math.floor(Math.random() * DRNAMES.length)], c = out.length;
      if (c && out[c - 1][0] === m[0]) continue;
      if (c > 1 && axisOf(out[c - 1]) === axisOf(m) && axisOf(out[c - 2]) === axisOf(m)) continue;
      out.push(m);
    }
    return out.join(" ");
  }

  // ---- the case on screen. phase: idle | solve | confirm | done
  let cur = null, phase = "idle", t0 = 0, frozen = 0, advance = 0, log = [], mine = [];
  const elapsed = () => (phase === "solve" ? performance.now() - t0 : frozen);

  let hintOpen = false;
  function setup(k) {
    clearTimeout(advance);
    if (k.alg) {   // custom: a random finish state, the alg undone, then the "after" moves
      const F = FIN.draw().seq, seq = Cube3.simplify([...F, ...Cube3.invert(k.seq), ...AFT.draw().seq]);
      const scr = Cube3.text(seq), g = Cube3.applySeq(Cube3.SOLVED, seq);
      const home = Cube3.keyOf(Cube3.applySeq(Cube3.SOLVED, F));
      const goal = FIN.exact ? FIN.has : (s) => Cube3.keyOf(s) === home;
      cur = { k, g, scr, goal, fromList: false };
      player.experimentalSetupAlg = scr; player.alg = ""; player.jumpToStart();
      mine = []; renderMoves(); hintOpen = S.showLen;
      $("scramble").textContent = scr;
      $("sols").innerHTML = ""; status("", "");
      return;
    }
    let alg = k.s;
    if (S.randMirror) alg = mirrorAlg(alg, [0, 1, 2].map(() => Math.random() < 0.5));
    let setup = C.names(C.invertSeq(C.parse(alg)));
    if (S.randUD) setup += " " + ["U", "U2", "U'", "D", "D2", "D'"][Math.floor(Math.random() * 6)];
    const scr = (S.randDR ? randomDR(12) + " " : "") + setup;
    const g = C.applySeq(C.solved(), C.parse(scr));
    const sols = D.solve(g, 7);
    cur = { k, g, scr, sols, d: sols[0].length, fromList: false };
    player.experimentalSetupAlg = scr; player.alg = ""; player.jumpToStart();
    mine = []; renderMoves(); hintOpen = S.showLen;
    $("scramble").textContent = scr;
    $("sols").innerHTML = ""; status("", "");
  }
  function show(k) {   // a timed attempt
    setup(k);
    recent.push(k.id); if (recent.length > 8) recent.shift();
    phase = "solve"; ended = false; t0 = performance.now(); frozen = 0;
    showCase(); renderActions(); renderSet();
  }
  function study(k) {   // a case picked from the list: shown on the cube, not timed, not graded
    setup(k); cur.fromList = true;
    phase = "study"; ended = false; frozen = 0;
    status("Not timed. Solve it on the cube, then press Time it to try it against the clock, or Show solutions.", "info");
    showCase(); renderActions(); renderSet();
  }
  function timeIt() {
    if (phase !== "study") return;
    resetMoves(); $("sols").innerHTML = ""; status("", "");
    phase = "solve"; t0 = performance.now(); frozen = 0;
    showCase(); renderActions(); renderSet();
  }
  function studySolutions() { if (phase === "study") { showSolutions(); status(isDR() ? "Optimal solutions. Tap one to play it on the cube." : "Tap the alg to play it on the cube.", "info"); } }
  // Nothing is shown or timed until Start (or Next) is pressed, e.g. after changing the class, length or mode.
  function idle() {
    clearTimeout(advance);
    cur = null; phase = "idle"; ended = false; mine = []; renderMoves();
    player.experimentalSetupAlg = ""; player.alg = ""; player.jumpToStart();
    $("timer").textContent = "0.0s"; $("timer").classList.remove("over");
    $("hintbar").disabled = true; $("hintbar").setAttribute("aria-expanded", "false");
    $("case-name").textContent = "Ready";
    $("case-opt").textContent = isDR() ? `${set.length} case${set.length === 1 ? "" : "s"}, press Start`
      : set.length ? `${set.length} alg${set.length === 1 ? "" : "s"}, press Start` : "add algorithms with Edit algs";
    $("scramble").textContent = ""; $("sols").innerHTML = ""; status("", "");
    renderActions(); renderSet();
  }
  function nextCase() {
    if (!set.length) { if (!isDR()) openEditor(true); return; }
    if (!isDR()) return show(pickCustom());
    if (S.mode === "recap") { if (qpos >= queue.length) return recapDone(); show(queue[qpos]); }
    else show(pickReview());
  }
  function recapDone() {
    clearTimeout(advance);
    cur = null; phase = "idle"; ended = true;
    const n = queue.length, miss = misses.length;
    $("hintbar").disabled = true;
    $("case-name").textContent = "Recap finished"; $("case-opt").textContent = "";
    status(miss ? `${n - miss} of ${n} optimal. ${miss} missed.` : `All ${n} cases optimal.`, miss ? "warn" : "hit");
    $("sols").innerHTML = "";
    renderActions(); renderSet();
  }
  function showCase() {
    if (!cur) return;
    const open = hintOpen || phase === "done" || phase === "confirm";   // the answer is in: nothing left to hide
    $("hintbar").disabled = false; $("hintbar").setAttribute("aria-expanded", String(open));
    if (cur.k.alg) {
      $("case-name").textContent = open ? cur.k.name || `#${cur.k.no}` : "Hint";
      $("case-opt").textContent = open ? cur.k.alg : "tap to show the alg";
      $("case-opt").classList.toggle("casealg", open);
      return;
    }
    $("case-opt").classList.remove("casealg");
    $("case-name").textContent = open ? `${cur.k.c} · ${cur.k.m} · ${label(cur.k)}` : "Hint";
    $("case-opt").textContent = open ? `DR in ${cur.d} · ${cur.k.t ? "ends in trigger" : "breaks rzp"}` : "tap to show the case, its length and type";
  }
  $("hintbar").addEventListener("click", () => { if (!cur) return; hintOpen = !hintOpen; showCase(); $("hintbar").blur(); });
  $("trig-info").addEventListener("click", () => { const h = $("trig-detail").hidden = !$("trig-detail").hidden; $("trig-info").setAttribute("aria-expanded", String(!h)); $("trig-info").blur(); });
  function status(msg, cls) { const t = $("status"); t.textContent = msg; t.className = cls; }
  function showSolutions(mine) {
    if (cur.k.alg) { $("sols").innerHTML = `<button data-alg="${esc(cur.k.alg)}">${esc(cur.k.alg)}</button>`; return; }
    const list = cur.sols.map((s) => C.names(s));
    const min = minLen[cur.k.c];
    const tag = (s) => (isTrigger(s.split(" "), min) ? "trig" : "brk");
    const shown = list.slice().sort((a, b) => (tag(a) === "trig" ? 0 : 1) - (tag(b) === "trig" ? 0 : 1)).slice(0, 12);
    $("sols").innerHTML = shown.map((s) => `<button data-alg="${s}" class="${tag(s)}${s === mine ? " mine" : ""}">${s}</button>`).join("")
      + (list.length > 12 ? `<span class="more">+${list.length - 12} more</span>` : "")
      + `<p class="key"><i class="trig"></i>ends in the trigger <i class="brk"></i>breaks the rzp</p>`;
  }
  $("sols").addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-alg]");
    if (b) { player.alg = b.dataset.alg; player.jumpToStart(); player.tempoScale = tempo("play"); player.play(); mine = b.dataset.alg.split(" "); renderMoves(); }
  });

  // ---- optional: turn the cube by swiping across a face, or tap a centre for a clockwise turn
  // Swiping pushes the layer under your finger the way it moves: near an edge it is a face turn, along the line between
  // two layers a wide turn, through the middle a slice. Dragging from outside the cube still turns the view.
  const FACES = [["R", 0, 1], ["L", 0, -1], ["U", 1, 1], ["D", 1, -1], ["F", 2, 1], ["B", 2, -1]];   // face, axis, side (cube spans +-0.5)
  let cam = null;
  // The camera exists only once the player has drawn, so keep asking until it does. Hit tests need it synchronously.
  const getCam = async (tries = 20) => {
    try { const v = [...(await player.experimentalCurrentVantages())][0]; if (v) cam = await v.camera(); } catch {}
    if (!cam && tries > 0) setTimeout(() => getCam(tries - 1), 250);
  };
  getCam();
  function rayAt(cx, cy) {
    cam.updateMatrixWorld(true);
    const r = player.getBoundingClientRect();
    const x = ((cx - r.left) / r.width) * 2 - 1, y = -(((cy - r.top) / r.height) * 2 - 1);
    const a = new cam.position.constructor(x, y, 0.5).unproject(cam), o = cam.position;
    return { o: [o.x, o.y, o.z], d: [a.x - o.x, a.y - o.y, a.z - o.z] };
  }
  const onPlane = ({ o, d }, ax, sg) => {   // where the ray meets the plane of a face, or null
    const dn = d[ax] * sg; if (dn >= 0) return null;   // facing away from the camera
    const t = (0.5 - o[ax] * sg) / dn; if (t <= 0) return null;
    return { t, pt: [0, 1, 2].map((i) => o[i] + t * d[i]) };
  };
  // The face under the pointer: { m, ax, sg, pt, centre }. A swipe may start a little outside the cube (a flick from a
  // corner often does), so take the visible face the point is most inside, up to a margin of a fifth of a sticker.
  function hitAt(cx, cy) {
    if (!cam) return null;
    const ray = rayAt(cx, cy);
    let best = null;
    for (const [m, ax, sg] of FACES) {
      const h = onPlane(ray, ax, sg); if (!h) continue;
      const others = [0, 1, 2].filter((i) => i !== ax), over = Math.max(...others.map((i) => Math.abs(h.pt[i])));
      if (over > 0.57) continue;
      if (!best || over < best.over) best = { m, ax, sg, over, pt: h.pt, centre: over <= 1 / 6 };
    }
    return best;
  }
  const PLUS = "RUF", MINUS = "LDB", SLICE = "MES";
  function swipeMove(h, cx, cy) {
    const end = onPlane(rayAt(cx, cy), h.ax, h.sg); if (!end) return null;
    const d = end.pt.map((v, i) => v - h.pt[i]);
    const [a, b] = [0, 1, 2].filter((i) => i !== h.ax);
    const dir = Math.abs(d[a]) >= Math.abs(d[b]) ? a : b;
    if (Math.abs(d[dir]) < 0.06) return null;
    // the layer turns about normal x direction; R, U and F are clockwise about -x, -y, -z
    const A = 3 - h.ax - dir, s = h.sg * Math.sign(d[dir]) * ((dir - h.ax + 3) % 3 === 1 ? 1 : -1);
    // layers meet at +-1/6. A band around each meeting line is a wide turn, the middle of the centre column a slice.
    const c = (h.pt[A] + end.pt[A]) / 2, zone = Math.abs(c) > 0.245 ? "" : Math.abs(c) > 0.09 ? "w" : "slice";
    let name, cw;
    if (zone === "slice") { name = SLICE[A]; cw = A === 2 ? -1 : 1; }   // M follows L, E follows D, S follows F
    else if (c > 0) { name = PLUS[A] + zone; cw = -1; }
    else { name = MINUS[A] + zone; cw = 1; }
    return name + (s === cw ? "" : "'");
  }
  const cubeEl = $("cube");
  let sw = null;
  cubeEl.addEventListener("pointerdown", (ev) => {
    sw = null;
    if (!cam) getCam(0);
    if (!ev.isPrimary || !S.tap || !cur) return;
    const h = hitAt(ev.clientX, ev.clientY);
    if (!h) return;   // off the cube: the drag turns the view
    ev.stopPropagation(); ev.preventDefault();
    try { cubeEl.setPointerCapture(ev.pointerId); } catch {}
    sw = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: performance.now(), h, fired: false };
  }, true);
  const fire = (s, cx, cy) => { const m = swipeMove(s.h, cx, cy); if (m && cur) { s.fired = true; turn(m); } };
  cubeEl.addEventListener("pointermove", (ev) => {
    if (!sw || ev.pointerId !== sw.id) return;
    ev.stopPropagation();
    if (!sw.fired && Math.hypot(ev.clientX - sw.x, ev.clientY - sw.y) >= 28) fire(sw, ev.clientX, ev.clientY);
  }, true);
  cubeEl.addEventListener("pointerup", (ev) => {
    if (!sw || ev.pointerId !== sw.id) return;
    ev.stopPropagation();
    const s = sw; sw = null;
    if (s.fired) return;
    const dist = Math.hypot(ev.clientX - s.x, ev.clientY - s.y);
    if (dist >= 10) fire(s, ev.clientX, ev.clientY);
    else if (performance.now() - s.t < 600 && s.h.centre && cur) turn(s.h.m);
  }, true);
  cubeEl.addEventListener("pointercancel", () => { sw = null; }, true);

  const canonMine = () => C.canon(C.parse(mine.join(" ")));
  const netCustom = () => Cube3.simplify(Cube3.parseSeq(mine.join(" ")));
  function renderMoves() {
    let shown = "", n = 0;
    if (mine.length) { if (cur && cur.k.alg) { const q = netCustom(); n = q.length; shown = Cube3.text(q); } else { const q = canonMine(); n = q.length; shown = C.names(q); } }
    $("mymoves").innerHTML = mine.length ? `<b>${shown || "no net moves"}</b> <span>${n} move${n === 1 ? "" : "s"}</span>`
      : `<span>Swipe across a face: near an edge for a face turn, between two layers for a wide turn, through the middle for a slice. Tap a centre for a clockwise turn.</span>`;
  }
  function resetMoves() { mine = []; player.alg = ""; player.jumpToStart(); renderMoves(); if (phase === "solve") status("", ""); }
  function turn(m) {
    if (!cur.k.alg && !/^[URFDLB]'?$/.test(m)) { status("Only face turns count in DR.", "info"); return; }
    mine.push(m); player.tempoScale = tempo("add"); player.experimentalAddMove(m); renderMoves();
    if (cur.k.alg) return turnCustom();
    if (phase === "study") {   // not timed: just say whether the moves reach DR
      if (!D.isDR(C.applySeq(cur.g, C.parse(mine.join(" "))))) { status("", ""); return; }
      const n = canonMine().length;
      status(n <= cur.d ? `DR in ${n}, optimal.` : `DR in ${n}, optimal is ${cur.d}.`, n <= cur.d ? "hit" : "warn");
      return;
    }
    if (phase !== "solve") return;   // after the answer is in, moves are just for looking around
    status("", "");
    if (!D.isDR(C.applySeq(cur.g, C.parse(mine.join(" "))))) return;
    const sol = canonMine(), text = C.names(sol), ms = performance.now() - t0;
    if (sol.length > cur.d) {   // DR, but longer than optimal: the timer keeps running so you can reset and try again
      status(`DR in ${sol.length}, optimal is ${cur.d}. Reset to try again, or keep turning.`, "warn");
      return;
    }
    const fast = ms <= target();   // optimal DR: found, the timer stops
    finish(fast ? "fast" : "slow", text, ms);
    status(fast ? `DR in ${sol.length}, optimal, ${fmt(ms)}` : `DR in ${sol.length}, optimal, but ${fmt(ms)} is over the ${fmt(target())} target`, fast ? "hit" : "info");
  }
  function turnCustom() {
    const reached = cur.goal(Cube3.applySeq(cur.g, Cube3.parseSeq(mine.join(" "))));
    const n = netCustom().length, word = (cs().finish || "").trim() ? "Finish state reached" : "Solved";
    if (phase === "study") { status(reached ? `${word} in ${n} moves.` : "", reached ? "hit" : ""); return; }
    if (phase !== "solve") return;
    status("", "");
    if (!reached) return;
    const ms = performance.now() - t0, fast = ms <= target();
    finish(fast ? "fast" : "slow", cur.k.alg, ms);
    status(fast ? `${word} in ${n} moves, ${fmt(ms)}` : `${word} in ${n} moves, but ${fmt(ms)} is over the ${fmt(target())} target`, fast ? "hit" : "info");
  }
  const syncAuto = () => { $("toggle-auto").textContent = S.auto ? "Auto-next: on" : "Auto-next: off"; $("auto").checked = S.auto; };
  $("toggle-auto").addEventListener("click", () => { S.auto = !S.auto; saveSettings(); syncAuto(); });
  $("auto").addEventListener("change", syncAuto);
  const syncTap = () => { $("toggle-tap").textContent = S.tap ? "Swipe to turn: on" : "Swipe to turn: off"; $("moverow").hidden = !S.tap; if (S.tap) getCam(); };
  $("toggle-tap").addEventListener("click", () => { S.tap = !S.tap; saveSettings(); resetMoves(); syncTap(); });
  $("reset-moves").addEventListener("click", resetMoves);

  // ---- actions and grading
  function renderActions() {
    const btn = (act, label, key, cls = "") => `<button data-act="${act}" class="${cls}">${label}<kbd>${key}</kbd></button>`;
    $("actions").innerHTML =
      phase === "solve" ? btn("found", "Found it", "Space", "primary") + btn("giveup", "Give up", "Esc")
      : phase === "confirm" ? btn("yes", "Yes, optimal", "Y", "primary") + btn("no", "No", "N")
      : phase === "done" ? btn("next", "Next", "Space", "primary")
      : phase === "study" ? btn("timeit", "Time it", "Space", "primary") + btn("sols", "Show solutions", "/") + btn("next", "Next", "Enter")
      : ended ? btn("again", "Shuffle again", "") + (misses.length ? btn("redo", "Repeat the misses", "") : "")
      : btn("next", "Start", "Space", "primary");
  }
  function record(k, result, ms) {
    const now = Date.now();
    const r = prog[k.id] || { id: k.id, box: 0, due: 0, n: 0, fails: 0, last: 0, avg: 0, best: 0, ts: 0 };
    const early = r.n > 0 && now < r.due && now - r.ts < STEPS[r.box] / 2;
    if (result === "miss") { r.box = 0; r.fails++; }
    else if (result === "slow") r.box = Math.min(r.box, 2);
    else if (!early) r.box = Math.min(r.box + 1, STEPS.length - 1);
    r.due = now + STEPS[r.box]; r.n++; r.ts = now;
    if (result !== "miss") {
      r.last = Math.round(ms); r.avg = Math.round(r.avg ? 0.6 * r.avg + 0.4 * ms : ms);
      r.best = r.best ? Math.min(r.best, r.last) : r.last;
    }
    prog[k.id] = r;
    return r;
  }
  function finish(result, text, ms) {
    phase = "done"; frozen = ms;
    const row = record(cur.k, result, ms);
    const attempt = { ts: Date.now(), id: cur.k.id, result, ms: Math.round(ms), sol: text };
    Store.record({ ...row }, attempt).catch(() => status("Could not save this result on the device.", "warn"));
    log.unshift({ ...attempt });
    if (isDR() && S.mode === "recap" && !cur.fromList) { if (result === "miss") misses.push(cur.k); qpos++; }
    showCase(); showSolutions(text); renderActions(); renderStats(); renderSet();
    const id = cur.k.id;
    if (result === "fast" && S.auto) advance = setTimeout(() => { if (phase === "done" && cur && cur.k.id === id) nextCase(); }, 1100);
  }
  function found() {
    if (phase !== "solve") return;
    if (cur.k.alg) {   // custom: no check against a list, the time is the result
      const ms = performance.now() - t0, fast = ms <= target();
      finish(fast ? "fast" : "slow", cur.k.alg, ms);
      status(fast ? `Done in ${fmt(ms)}` : `${fmt(ms)}, over the ${fmt(target())} target`, fast ? "hit" : "info");
      return;
    }
    frozen = performance.now() - t0; phase = "confirm";
    showCase(); showSolutions(); renderActions();
    status("Was your solution one of these?", "info");
  }
  function answer(yes) {
    if (phase !== "confirm") return;
    const ms = frozen;
    if (yes) {
      const fast = ms <= target();
      finish(fast ? "fast" : "slow", "yours", ms);
      status(fast ? `Optimal in ${fmt(ms)}` : `Optimal, but ${fmt(ms)} is over the ${fmt(target())} target`, fast ? "hit" : "info");
    } else { finish("miss", "", ms); status("Counted as a miss.", "warn"); }
  }
  function giveUp() {
    if (phase !== "solve" && phase !== "confirm") return;
    const ms = phase === "confirm" ? frozen : performance.now() - t0;
    finish("miss", cur.k.alg || "", ms); status(cur.k.alg ? "This is the alg. Counted as a miss." : "These are the optimal ones. Counted as a miss.", "info");
  }
  $("actions").addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-act]"); if (!b) return;
    ({ found, giveup: giveUp, yes: () => answer(true), no: () => answer(false), next: nextCase, timeit: timeIt, sols: studySolutions,
       again: () => { startRecap(set); nextCase(); }, redo: () => { startRecap(misses.slice()); nextCase(); } })[b.dataset.act]();
  });

  // ---- panels
  const fmt = (ms) => { const s = ms / 1000; return s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}:${(s % 60).toFixed(0).padStart(2, "0")}`; };
  const gap = (ms) => ms < 90 * MIN ? `${Math.max(1, Math.round(ms / MIN))} min` : ms < 36 * 60 * MIN ? `${Math.round(ms / (60 * MIN))} h` : `${Math.round(ms / (1440 * MIN))} d`;
  function renderSet() {
    const now = Date.now(), n = { new: 0, learn: 0, young: 0, known: 0 };
    let fast = 0, dueN = 0;
    for (const k of set) { n[stateOf(k)]++; const r = prog[k.id]; if (r && r.last && r.last <= target() && r.box > 0) fast++; if (r && r.due <= now) dueN++; }
    const col = { new: "var(--chip)", learn: "var(--miss)", young: "var(--warn)", known: "var(--hit)" };
    $("bar").innerHTML = ["known", "young", "learn", "new"].map((s) => n[s] ? `<i style="flex:${n[s]};background:${col[s]}"></i>` : "").join("");
    $("l-new").textContent = `${n.new} new`; $("l-learn").textContent = `${n.learn} learning`;
    $("l-young").textContent = `${n.young} settling`; $("l-known").textContent = `${n.known} known`;
    $("l-fast").textContent = `${fast} of ${set.length} last solved within ${fmt(target())}`;
    $("chips").innerHTML = set.map((k) => {
      const r = prog[k.id], st = stateOf(k);
      const cls = [`s-${st}`, cur && cur.k === k ? "cur" : "", r && r.due <= now ? "due" : "", r && r.last > target() ? "slow" : ""].join(" ");
      const sub = !r ? "new" : r.last ? fmt(r.last) : "missed";
      const tip = !r ? "Not seen yet" : `Seen ${r.n}×, missed ${r.fails}×, ${r.due <= now ? "due now" : "due in " + gap(r.due - now)}`;
      const name = k.alg ? esc(`${k.name ? k.name + ": " : ""}${k.alg}. `) : "";
      return `<button class="${cls}" data-id="${k.id}" title="${name}${tip}">${S.upto && !k.alg ? `${k.m}·` : ""}${label(k)}<em>${sub}</em></button>`;
    }).join("");
    if (!isDR()) {
      const n = set.length;
      $("q-pos").textContent = !n ? "–" : S.order === "review" ? dueN : S.order === "order" ? `${((opos - 1 + n) % n) + 1} / ${n}` : S.order === "shuffle" ? `${dpos} / ${deck.length || n}` : n;
      $("q-label").textContent = S.order === "review" ? "due" : S.order === "random" ? "algs" : S.order === "order" ? "in order" : "this round";
      $("mode-note").textContent = {
        shuffle: "Every alg once in a random order, then a new order.", order: "The algs in the order you entered them, then from the top again.",
        random: "Any alg each time, never the same one twice in a row.", review: `Due algs first, then new ones, at most ${LEARNING_AT_ONCE} being learned at a time. A miss comes back in a minute.`,
      }[S.order];
      return;
    }
    if (S.mode === "recap") {
      $("q-pos").textContent = queue.length ? `${Math.min(qpos + (phase === "solve" || phase === "confirm" ? 1 : 0), queue.length)} / ${queue.length}` : "–";
      $("q-label").textContent = "recap";
      $("mode-note").textContent = "Every case in the set once, in a random order. Results still feed the spaced review.";
    } else {
      $("q-pos").textContent = dueN; $("q-label").textContent = "due";
      const next = set.filter((k) => prog[k.id] && prog[k.id].due > now).sort((a, b) => prog[a.id].due - prog[b.id].due)[0];
      $("mode-note").textContent = ahead ? `Nothing is due, so this one is early. Next due in ${next ? gap(prog[next.id].due - now) : "–"}.`
        : `Due cases first, then new ones, at most ${LEARNING_AT_ONCE} being learned at a time. A miss comes back in a minute.`;
    }
    $("mode-review").setAttribute("aria-pressed", S.mode === "review");
    $("mode-recap").setAttribute("aria-pressed", S.mode === "recap");
  }
  function renderStats() {
    const rows = log.filter((r) => String(r.id).startsWith("a:") !== isDR()).slice(0, 60), good = rows.filter((r) => r.result !== "miss");
    $("s-cases").textContent = rows.length;
    $("s-opt").textContent = rows.length ? `${Math.round((100 * good.length) / rows.length)}%` : "–";
    $("s-time").textContent = good.length ? fmt(good.reduce((t, r) => t + r.ms, 0) / good.length) : "–";
    $("hist").innerHTML = rows.map((r) => {
      if (String(r.id).startsWith("a:")) {
        const k = customById.get(String(r.id)), alg = k ? k.alg : r.sol || "";
        return `<div class="${r.result === "fast" ? "ok" : r.result}"><span>${k ? esc(label(k)) : "old"}</span><span>${alg ? alg.split(" ").length : ""}</span><span title="${esc(alg)}">${esc(k && k.name ? k.name : alg)}</span><em>${fmt(r.ms)}</em></div>`;
      }
      const k = caseById.get(String(r.id)); if (!k) return "";
      return `<div class="${r.result === "fast" ? "ok" : r.result}"><span>${k.c} #${k.no}</span><span>${k.m}</span><span>${r.result === "miss" ? "missed" : r.result === "slow" ? "slow" : "fast"}</span><em>${fmt(r.ms)}</em></div>`;
    }).join("") || `<div class="empty">Answered cases show up here, newest first.</div>`;
  }

  // ---- controls
  function changeSet() {
    buildSet(); saveSettings(); recent = [];
    if (isDR() && S.mode === "recap") startRecap(set);
    wipeArmed = false; $("wipe-note").textContent = "";
    idle();
  }
  $("cls").addEventListener("change", () => { S.cls = $("cls").value; fillTypes(); fillLengths(); changeSet(); });
  $("type").addEventListener("change", () => { S.type = $("type").value; fillLengths(); changeSet(); });
  const syncScr = () => { $("scramble").hidden = !S.showScr; $("toggle-scr").textContent = S.showScr ? "Hide scramble" : "Show scramble"; };
  $("toggle-scr").addEventListener("click", () => { S.showScr = !S.showScr; saveSettings(); syncScr(); });
  $("len").addEventListener("change", () => { S.len = +$("len").value; changeSet(); });
  $("upto").checked = S.upto;
  $("upto").addEventListener("change", () => { S.upto = $("upto").checked; changeSet(); });
  $("mode-review").addEventListener("click", () => { S.mode = "review"; saveSettings(); idle(); });
  $("mode-recap").addEventListener("click", () => { S.mode = "recap"; saveSettings(); startRecap(set); idle(); });
  $("order").value = S.order;
  $("order").addEventListener("change", () => { S.order = $("order").value; deck = []; dpos = 0; opos = 0; saveSettings(); idle(); });
  function syncApp() {
    $("app-mode").value = S.app;
    $("dr-pane").hidden = !isDR(); $("custom-pane").hidden = isDR();
    $("mode-seg").hidden = !isDR(); $("dr-settings").hidden = !isDR();
    if (isDR()) openEditor(false); else if (!CUSTOM.length) openEditor(true);
  }
  $("app-mode").addEventListener("change", () => { S.app = $("app-mode").value; syncApp(); changeSet(); renderStats(); });
  $("chips").addEventListener("click", (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    b.blur();
    const up = () => window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    if (phase === "solve" || phase === "confirm") { status("Finish or give up this case before opening another from the list.", "info"); up(); return; }
    study(caseById.get(b.dataset.id) || customById.get(b.dataset.id)); up();
  });

  let wipeArmed = false;
  $("wipe").addEventListener("click", () => {
    if (!wipeArmed) { wipeArmed = true; $("wipe-note").textContent = `Press again to forget all ${set.length} cases in this set.`; return; }
    wipeArmed = false;
    const ids = set.filter((k) => prog[k.id]).map((k) => k.id);
    for (const id of ids) delete prog[id];
    Store.forget(ids).then(() => { $("wipe-note").textContent = "Progress for this set was reset."; renderSet(); },
      () => { $("wipe-note").textContent = "Could not reset on the device."; });
    renderSet();
  });
  $("backup").addEventListener("click", async () => {
    try {
      const data = await Store.dump();
      const text = JSON.stringify({ app: "dr-memoriser", version: 1, saved: new Date().toISOString(), ...data });
      const name = `dr-memoriser-${new Date().toISOString().slice(0, 10)}.json`;
      const file = new File([text], name, { type: "application/json" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); }
      else { const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }
      $("backup-note").textContent = `Backed up ${data.progress.length} cases and ${data.attempts.length} attempts.`;
    } catch (e) { if (e && e.name !== "AbortError") $("backup-note").textContent = "Could not make a backup: " + (e.message || e); }
  });
  $("restore").addEventListener("click", () => $("restore-file").click());
  $("restore-file").addEventListener("change", async () => {
    const f = $("restore-file").files[0]; $("restore-file").value = "";
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.app !== "dr-memoriser" || !Array.isArray(d.progress) || !Array.isArray(d.attempts)) throw new Error("This is not a DR Memoriser backup.");
      const rows = d.progress.filter((r) => (caseById.has(String(r.id)) || String(r.id).startsWith("a:")) && (!prog[r.id] || r.ts > prog[r.id].ts)).map((r) => ({ ...r, id: String(r.id) }));
      await Store.restore({ progress: rows, attempts: d.attempts.filter((a) => caseById.has(String(a.id)) || String(a.id).startsWith("a:")) });
      for (const r of rows) prog[r.id] = r;
      log = (await Store.recent(300)).map((a) => ({ ...a }));
      renderStats(); renderSet();
      $("backup-note").textContent = `Restored ${rows.length} cases (newer than what is on this device).`;
    } catch (e) { $("backup-note").textContent = "Could not restore: " + (e.message || e); }
  });

  setInterval(() => {
    if (!cur && phase === "idle") return;
    const ms = elapsed(), t = $("timer");
    t.textContent = fmt(ms); t.classList.toggle("over", phase === "solve" && ms > target());
  }, 100);

  document.addEventListener("keydown", (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (!$("drawer").hidden) { if (ev.key === "Escape") closeDrawer(); return; }
    if ($("info").open) return;
    const tag = ev.target.tagName;
    if (tag === "SELECT" || tag === "TEXTAREA" || (tag === "INPUT" && ev.target.type !== "checkbox") || (tag === "BUTTON" && ev.key === " ")) return;
    const k = ev.key.toLowerCase();
    if (ev.key === " ") { ev.preventDefault(); phase === "solve" ? found() : phase === "study" ? timeIt() : phase === "done" || phase === "idle" ? nextCase() : 0; }
    else if (ev.key === "Enter") { if (phase === "done" || phase === "idle" || phase === "study") { ev.preventDefault(); nextCase(); } }
    else if (k === "y") answer(true);
    else if (k === "n") answer(false);
    else if (ev.key === "Escape" || ev.key === "/") { ev.preventDefault(); phase === "study" ? studySolutions() : giveUp(); }
  });

  // ---- start
  fillClasses(); fillTypes(); fillLengths(); fillSets(); syncApp(); buildSet(); syncScr(); syncTap(); syncAuto();
  if (S.mode === "recap") startRecap(set);
  log = (await Store.recent(300)).map((a) => ({ ...a }));
  renderStats();
  idle();

  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
