// A 3x3 sticker model for custom alg sets: face, wide, slice and rotation moves, finish-state specs in Batch Solver
// notation (moves, <generators> and [paths]), and comparing states regardless of how the whole cube is held.
// Axes match cubing.js: x points to R, y to U, z to F. A state is 54 colours, 0..5 = U R F D L B.
const Cube3 = (() => {
  const NORMALS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];   // U R F D L B
  const POS = [], NRM = [];
  NORMALS.forEach((n, f) => {
    const ax = n.findIndex((v) => v !== 0), [a, b] = [0, 1, 2].filter((i) => i !== ax);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const p = [0, 0, 0]; p[ax] = n[ax]; p[a] = i; p[b] = j;
      POS.push(p); NRM.push(f);
    }
  });
  const key3 = (p, f) => p.join(",") + "/" + f;
  const INDEX = new Map(POS.map((p, i) => [key3(p, NRM[i]), i]));
  const faceOf = (n) => NORMALS.findIndex((m) => m[0] === n[0] && m[1] === n[1] && m[2] === n[2]);
  // right-handed quarter turn about +axis
  const rot = (v, ax) => { const [a, b] = [[1, 2], [2, 0], [0, 1]][ax], r = v.slice(); r[a] = -v[b]; r[b] = v[a]; return r; };
  // a gather array g for "turn layers L of axis ax, k right-handed quarter turns about +ax": new[i] = old[g[i]]
  function layerTurn(ax, layers, k) {
    const g = new Array(54);
    for (let i = 0; i < 54; i++) {
      let p = POS[i], n = NORMALS[NRM[i]];
      if (layers.includes(p[ax])) for (let t = 0; t < ((k % 4) + 4) % 4; t++) { p = rot(p, ax); n = rot(n, ax); }
      g[INDEX.get(key3(p, faceOf(n)))] = i;
    }
    return g;
  }
  // name -> [axis, sign of the clockwise turn's axis, layers]. R is clockwise seen from +x, a right-handed turn about -x.
  const BASE = {
    R: [0, -1, [1]], L: [0, 1, [-1]], U: [1, -1, [1]], D: [1, 1, [-1]], F: [2, -1, [1]], B: [2, 1, [-1]],
    M: [0, 1, [0]], E: [1, 1, [0]], S: [2, -1, [0]],
    Rw: [0, -1, [0, 1]], Lw: [0, 1, [-1, 0]], Uw: [1, -1, [0, 1]], Dw: [1, 1, [-1, 0]], Fw: [2, -1, [0, 1]], Bw: [2, 1, [-1, 0]],
    x: [0, -1, [-1, 0, 1]], y: [1, -1, [-1, 0, 1]], z: [2, -1, [-1, 0, 1]],
  };
  const GATHER = {};
  for (const [name, [ax, sg, layers]] of Object.entries(BASE)) GATHER[name] = [1, 2, 3].map((q) => layerTurn(ax, layers, sg * q));
  const SOLVED = Uint8Array.from(NRM);
  const applyG = (s, g) => { const t = new Uint8Array(54); for (let i = 0; i < 54; i++) t[i] = s[g[i]]; return t; };

  // ---- notation. A token is a name and a count of clockwise quarter turns, 1..3.
  const TOKEN = /^(?:([URFDLB])(w?)|([urfdlb])|([MES])|([xyz]))(\d*)('?)$/;
  function parseToken(t0) {
    const t = t0.replace(/[’`′]/g, "'").replace(/^(.+?)'(\d+)$/, "$1$2'");   // R'2 -> R2'
    const m = TOKEN.exec(t);
    if (!m) return null;
    const name = m[1] ? m[1] + (m[2] ? "w" : "") : m[3] ? m[3].toUpperCase() + "w" : m[4] || m[5];
    let q = m[6] === "" ? 1 : +m[6];
    if (m[7]) q = -q;
    q = ((q % 4) + 4) % 4;
    return { name, q };
  }
  const tokText = (m) => m.name + (m.q === 2 ? "2" : m.q === 3 ? "'" : "");
  // "R U (R' U')" -> tokens, or { error } naming the bad token
  function parseSeq(text) {
    const out = [];
    for (const raw of text.replace(/[()]/g, " ").split(/\s+/).filter(Boolean)) {
      if (/[[\],:]/.test(raw)) return { error: `Commutator and conjugate brackets are not supported: "${raw}"` };
      const m = parseToken(raw);
      if (!m) return { error: `Unknown move "${raw}"` };
      if (m.q) out.push(m);
    }
    return out;
  }
  const invert = (seq) => seq.slice().reverse().map((m) => ({ name: m.name, q: (4 - m.q) % 4 }));
  // merge neighbouring turns of the same layer
  function simplify(seq) {
    const out = [];
    for (const m of seq) {
      const last = out[out.length - 1];
      if (last && last.name === m.name) { last.q = (last.q + m.q) % 4; if (!last.q) out.pop(); }
      else out.push({ ...m });
    }
    return out;
  }
  const text = (seq) => seq.map(tokText).join(" ");
  const applySeq = (s, seq) => { for (const m of seq) s = applyG(s, GATHER[m.name][m.q - 1]); return s; };
  const gatherOf = (seq) => applySeq(Uint8Array.from({ length: 54 }, (_, i) => i), seq);

  // ---- the same state however the cube is held: turn the whole cube so U and F centres are in place
  const CU = 4, CF = 22;   // centre sticker indexes of U and F
  const ROTS = new Map();   // "colour at U,colour at F" -> gather that brings it home
  {
    const gens = [GATHER.x[0], GATHER.y[0]];
    let frontier = [Uint8Array.from({ length: 54 }, (_, i) => i)], seen = new Map();
    while (frontier.length) {
      const next = [];
      for (const g of frontier) {
        const k = g.join(",");
        if (seen.has(k)) continue;
        seen.set(k, g);
        for (const h of gens) next.push(applyG(g, h));
      }
      frontier = next;
    }
    for (const g of seen.values()) {
      const s = applyG(SOLVED, g);
      const inv = new Array(54); for (let i = 0; i < 54; i++) inv[g[i]] = i;
      ROTS.set(s[CU] + "," + s[CF], inv);
    }
  }
  const canon = (s) => applyG(s, ROTS.get(s[CU] + "," + s[CF]));
  const keyOf = (s) => String.fromCharCode(...canon(s));
  const isSolved = (s) => keyOf(s) === keyOf(SOLVED);

  // ---- finish-state specs, as in Batch Solver and vct: plain moves, <a, b, c> = any combination of these sequences,
  // [a, b] = one of these. Segments run left to right. Text after # is ignored.
  function segments(spec) {
    const input = spec.split("#")[0].replace(/\n/g, " ");
    const segs = [];
    let close = "", buf = "";
    for (const ch of input) {
      if (close) {
        if (ch === close) { segs.push({ kind: close === ">" ? "gen" : "path", text: buf }); close = ""; buf = ""; }
        else if (ch === "<" || ch === "[") return { error: "Brackets cannot be nested" };
        else buf += ch;
      } else if (ch === "<" || ch === "[") { if (buf.trim()) segs.push({ kind: "moves", text: buf }); buf = ""; close = ch === "<" ? ">" : "]"; }
      else if (ch === ">" || ch === "]") return { error: `Unexpected "${ch}"` };
      else buf += ch;
    }
    if (close) return { error: `Missing "${close}"` };
    if (buf.trim()) segs.push({ kind: "moves", text: buf });
    return segs;
  }
  const CAP = 60000;
  // -> { exact: true, size, keys:Set, draw() } when every state could be listed, else { exact: false, draw() } that
  // samples a random walk. draw() returns { seq } whose moves reach a state in the set from solved.
  function compile(spec) {
    const segs = segments(spec || "");
    if (segs.error) return segs;
    const parsed = [];
    for (const s of segs) {
      if (s.kind === "moves") { const q = parseSeq(s.text); if (q.error) return q; parsed.push({ kind: "moves", seq: q }); continue; }
      const parts = s.text.split(",").map((p) => p.trim());
      const seqs = [];
      for (const p of parts) { const q = parseSeq(p); if (q.error) return q; seqs.push(q); }
      if (s.kind === "gen" && !seqs.some((q) => q.length)) continue;
      parsed.push({ kind: s.kind, seqs, g: seqs.map(gatherOf) });
    }
    // list every state: nodes carry a parent pointer and the sequence that led there
    let nodes = [{ s: SOLVED, up: -1, seq: [] }], level = [0], exact = true;
    const all = [nodes[0]];
    const add = (s, up, seq) => { const n = { s, up, seq }; all.push(n); return all.length - 1; };
    for (const seg of parsed) {
      if (!exact) break;
      if (seg.kind === "moves") { const g = gatherOf(seg.seq); level = level.map((i) => add(applyG(all[i].s, g), i, seg.seq)); continue; }
      const seen = new Map(), next = [];
      const push = (s, up, seq) => { const k = keyOf(s); if (seen.has(k)) return; const i = add(s, up, seq); seen.set(k, i); next.push(i); };
      if (seg.kind === "path") for (const i of level) seg.seqs.forEach((q, j) => push(applyG(all[i].s, seg.g[j]), i, q));
      else {
        for (const i of level) { const k = keyOf(all[i].s); if (!seen.has(k)) { seen.set(k, i); next.push(i); } }
        for (let h = 0; h < next.length && exact; h++) {
          const i = next[h];
          seg.seqs.forEach((q, j) => push(applyG(all[i].s, seg.g[j]), i, q));
          if (seen.size > CAP) exact = false;
        }
      }
      if (seen.size > CAP) exact = false;
      level = next;
    }
    const pathTo = (i) => { const out = []; while (i > 0) { out.unshift(...all[i].seq); i = all[i].up; } return out; };
    if (exact) {
      const keys = new Set(level.map((i) => keyOf(all[i].s)));
      return { exact: true, size: keys.size, keys, has: (s) => keys.has(keyOf(s)), draw: () => ({ seq: pathTo(level[Math.floor(Math.random() * level.length)]) }) };
    }
    const rnd = (n) => Math.floor(Math.random() * n);
    return {
      exact: false,
      draw() {
        const seq = [];
        for (const seg of parsed) {
          if (seg.kind === "moves") seq.push(...seg.seq);
          else if (seg.kind === "path") seq.push(...seg.seqs[rnd(seg.seqs.length)]);
          else for (let t = 0; t < 30; t++) seq.push(...seg.seqs[rnd(seg.seqs.length)]);
        }
        return { seq };
      },
    };
  }

  return { SOLVED, parseSeq, parseToken, invert, simplify, text, applySeq, keyOf, isSolved, compile, segments };
})();
if (typeof module !== "undefined") module.exports = Cube3;
