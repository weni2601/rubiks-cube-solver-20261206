// Rubik's Cube solver V2 — fresh two-phase (Kociemba) implementation.
// Written from the algorithm's description (cubie model, coordinates,
// runtime-generated move/pruning tables, IDA* two-phase search) plus the
// V2 plan in the research log: several cube orientations, deeper phase-2
// search, adaptive node budgets. No kit code, no baseline code, and no
// V1 source read or copied: every table below is Kociemba's published
// cubie model, re-derived here, and every search table is generated at
// runtime. Plain JavaScript in main.ts (no TypeScript-only syntax);
// Node 22 runs it.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// makefun anchor 46adb661c8eef170cf8a391d7f8e58326f6bf788 round 34574672

// ---------- constants ----------
// corner indices: 0=URF 1=UFL 2=ULB 3=UBR 4=DFR 5=DLF 6=DBL 7=DRB
// edge indices:   0=UR 1=UF 2=UL 3=UB 4=DR 5=DF 6=DL 7=DB 8=FR 9=FL 10=BL 11=BR
// faces: 0=U 1=R 2=F 3=D 4=L 5=B
// moves: 0=U 1=U2 2=U' 3=R 4=R2 5=R' 6=F 7=F2 8=F' 9=D 10=D2 11=D' 12=L 13=L2 14=L' 15=B 16=B2 17=B'
const MOVE_NAMES = ['U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];
const MOVE_FACE = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5];
// phase-2 moves only: U U2 U' D D2 D' R2 L2 F2 B2
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
// opposite face pairs, for the redundant-sequence skip
const OPP_FACE = [3, 4, 5, 0, 1, 2];

// Quarter-turn cubie tables per face (Kociemba's published move cubes).
// CP[f][i] = position the cubie now at i came from; CO/EO the orientation deltas.
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F (flips UF DF FR FL)
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B (flips UB DB BL BR)
];

// Facelet slots (Kociemba order: U 0-8, R 9-17, F 18-26, D 27-35, L 36-44, B 45-53).
// First slot of each corner is its U/D face; first slot of each edge is its
// orientation slot (the primary-colour sticker sits there when eo == 0).
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
// Face colours of each corner cubie (home position), in slot order.
const CORNER_FACE = [['U', 'R', 'F'], ['U', 'F', 'L'], ['U', 'L', 'B'], ['U', 'B', 'R'], ['D', 'F', 'R'], ['D', 'L', 'F'], ['D', 'B', 'L'], ['D', 'R', 'B']];
// Face colours of each edge cubie (home position), in slot order.
const EDGE_FACE = [['U', 'R'], ['U', 'F'], ['U', 'L'], ['U', 'B'], ['D', 'R'], ['D', 'F'], ['D', 'L'], ['D', 'B'], ['F', 'R'], ['F', 'L'], ['B', 'L'], ['B', 'R']];
// Face index per letter.
const FACE_IDX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

// ---------- cubie helpers ----------
function solvedCubie() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCubie(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
// Apply one quarter turn of face f (0..5) to a cubie, returning a new cubie.
function applyFace(c, f) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[CP[f][i]]; co[i] = (c.co[CP[f][i]] + CO[f][i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[EP[f][i]]; eo[i] = (c.eo[EP[f][i]] + EO[f][i]) % 2; }
  return { cp, co, ep, eo };
}
// Composed 18-move tables: MOVE_CP[m][i] etc. Move m = face*3 + power (0,1,2 = cw,2x,ccw).
const MOVE_CP = [], MOVE_CO = [], MOVE_EP = [], MOVE_EO = [];
for (let f = 0; f < 6; f++) {
  // identity tables
  let cp = [0, 1, 2, 3, 4, 5, 6, 7], co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let p = 0; p < 3; p++) {
    // compose current tables with one more quarter turn of f:
    // new = turn AFTER current, so newCp[i] = cp[CP[f][i]] etc.
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let i = 0; i < 8; i++) { ncp[i] = cp[CP[f][i]]; nco[i] = (co[CP[f][i]] + CO[f][i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = ep[EP[f][i]]; neo[i] = (eo[EP[f][i]] + EO[f][i]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
    MOVE_CP.push(cp.slice()); MOVE_CO.push(co.slice()); MOVE_EP.push(ep.slice()); MOVE_EO.push(eo.slice());
  }
}
function applyMove(c, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[MOVE_CP[m][i]]; co[i] = (c.co[MOVE_CP[m][i]] + MOVE_CO[m][i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[MOVE_EP[m][i]]; eo[i] = (c.eo[MOVE_EP[m][i]] + MOVE_EO[m][i]) % 2; }
  return { cp, co, ep, eo };
}
function applyMoves(c, moves) {
  let cur = c;
  for (const m of moves) cur = applyMove(cur, m);
  return cur;
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function cubieToFacelet(c) {
  const f = new Array(54).fill('?');
  for (let i = 0; i < 8; i++) {
    const cubie = c.cp[i], o = c.co[i];
    for (let k = 0; k < 3; k++) f[CORNER_FACELET[i][(k + o) % 3]] = CORNER_FACE[cubie][k];
  }
  for (let i = 0; i < 12; i++) {
    const cubie = c.ep[i], o = c.eo[i];
    for (let k = 0; k < 2; k++) f[EDGE_FACELET[i][(k + o) % 2]] = EDGE_FACE[cubie][k];
  }
  // centres
  f[4] = 'U'; f[13] = 'R'; f[22] = 'F'; f[31] = 'D'; f[40] = 'L'; f[49] = 'B';
  return f.join('');
}
function parseFacelets(str) {
  if (typeof str !== 'string' || str.length !== 54) throw new Error('facelet string must be 54 chars');
  const counts = {};
  for (const ch of str) counts[ch] = (counts[ch] || 0) + 1;
  for (const ch of 'URFDLB') if (counts[ch] !== 9) throw new Error('bad colour counts: ' + ch + '=' + (counts[ch] || 0));
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const slots = CORNER_FACELET[i];
    const cols = [str[slots[0]], str[slots[1]], str[slots[2]]];
    let cubie = -1;
    for (let c = 0; c < 8; c++) {
      const set = CORNER_FACE[c];
      if (set.every((col) => cols.includes(col))) { cubie = c; break; }
    }
    if (cubie < 0) throw new Error('unmatched corner at position ' + i);
    cp[i] = cubie;
    // orientation = slot index holding the U/D colour
    const ud = CORNER_FACE[cubie][0];
    co[i] = cols.indexOf(ud);
    if (co[i] < 0) throw new Error('corner orientation not found at ' + i);
  }
  for (let i = 0; i < 12; i++) {
    const slots = EDGE_FACELET[i];
    const cols = [str[slots[0]], str[slots[1]]];
    let cubie = -1;
    for (let e = 0; e < 12; e++) {
      const set = EDGE_FACE[e];
      if (set.every((col) => cols.includes(col))) { cubie = e; break; }
    }
    if (cubie < 0) throw new Error('unmatched edge at position ' + i);
    ep[i] = cubie;
    // orientation = slot index holding the primary colour (U/D for UD edges, F/B for slice edges)
    const prim = EDGE_FACE[cubie][0];
    eo[i] = cols.indexOf(prim);
    if (eo[i] < 0) throw new Error('edge orientation not found at ' + i);
  }
  return { cp, co, ep, eo };
}

// ---------- coordinates ----------
// twist: 3^7, flip: 2^11, slice: C(12,4)=495 (0 = slice edges in the slice),
// cornerPerm: 8!, edgePerm (UD edges): 8!, slicePerm: 4!
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];
function binom(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
function twistOf(c) {
  let t = 0;
  for (let i = 0; i < 7; i++) t += c.co[i] * POW3[i];
  return t;
}
function flipOf(c) {
  let f = 0;
  for (let i = 0; i < 11; i++) f += c.eo[i] * (1 << i);
  return f;
}
function sliceOf(c) {
  // positions of the 4 slice edges (cubies 8..11), sorted ascending
  const pos = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  let s = 0;
  for (let k = 0; k < 4; k++) s += binom(pos[k], k + 1);
  return 494 - s; // solved (8,9,10,11) -> 0
}
function permCode(arr, n) {
  // Lehmer code over the first n entries of arr (values 0..n-1)
  let code = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) smaller++;
    code += smaller * FACT[n - 1 - i];
  }
  return code;
}
function cornerPermOf(c) { return permCode(c.cp, 8); }
function edgePermOf(c) { return permCode(c.ep.slice(0, 8), 8); }
function slicePermOf(c) { return permCode(c.ep.slice(8, 12).map((e) => e - 8), 4); }

// ---------- decodes (for building move tables) ----------
function decodeTwist(t) {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 0; i < 7; i++) { c.co[i] = Math.floor(t / POW3[i]) % 3; sum += c.co[i]; }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}
function decodeFlip(f) {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 0; i < 11; i++) { c.eo[i] = (f >> i) & 1; sum += c.eo[i]; }
  c.eo[11] = (2 - (sum % 2)) % 2;
  return c;
}
function decodeSlice(s) {
  // inverse of sliceOf: find the 4-subset with rank 494-s
  let rem = 494 - s;
  const pos = [];
  let prev = 12;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (p + 1 < prev && binom(p + 1, k + 1) <= rem) p++;
    pos.unshift(p);
    rem -= binom(p, k + 1);
    prev = p;
  }
  const c = solvedCubie();
  // slice edges (cubies 8..11) occupy `pos`; UD edges fill the rest in order
  const ud = [0, 1, 2, 3, 4, 5, 6, 7];
  let ui = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) c.ep[i] = 8 + pos.indexOf(i);
    else c.ep[i] = ud[ui++];
  }
  return c;
}
function decodePerm(code, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const perm = [];
  let rest = code;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = Math.floor(rest / f);
    rest %= f;
    perm.push(avail.splice(idx, 1)[0]);
  }
  return perm;
}
function decodeCornerPerm(code) {
  const c = solvedCubie();
  c.cp = decodePerm(code, 8);
  return c;
}
function decodeEdgePerm(code) {
  const c = solvedCubie();
  c.ep = decodePerm(code, 8).concat([8, 9, 10, 11]);
  return c;
}
function decodeSlicePerm(code) {
  const c = solvedCubie();
  const p = decodePerm(code, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}

// ---------- move tables (built at runtime from decoded coordinates) ----------
let twistMove, flipMove, sliceMove, cornerMove, edgeMove, sliceMove2;
function buildMoveTables() {
  twistMove = new Int32Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const c = decodeTwist(t);
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(applyMove(c, m));
  }
  flipMove = new Int32Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const c = decodeFlip(f);
    for (let m = 0; m < 18; m++) flipMove[f * 18 + m] = flipOf(applyMove(c, m));
  }
  sliceMove = new Int32Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const c = decodeSlice(s);
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = sliceOf(applyMove(c, m));
  }
  cornerMove = new Int32Array(40320 * 18);
  for (let p = 0; p < 40320; p++) {
    const c = decodeCornerPerm(p);
    for (let m = 0; m < 18; m++) cornerMove[p * 18 + m] = cornerPermOf(applyMove(c, m));
  }
  edgeMove = new Int32Array(40320 * 18);
  for (let p = 0; p < 40320; p++) {
    const c = decodeEdgePerm(p);
    for (let m = 0; m < 18; m++) edgeMove[p * 18 + m] = edgePermOf(applyMove(c, m));
  }
  sliceMove2 = new Int32Array(24 * 18);
  for (let p = 0; p < 24; p++) {
    const c = decodeSlicePerm(p);
    for (let m = 0; m < 18; m++) sliceMove2[p * 18 + m] = slicePermOf(applyMove(c, m));
  }
}

// ---------- pruning tables (BFS from solved) ----------
let twistFlipPrun, sliceTwistPrun, sliceFlipPrun, sliceCornerPrun, sliceEdgePrun;
function bfsPrune(size, moves, nextFn) {
  const table = new Int8Array(size).fill(-1);
  table[0] = 0;
  const queue = [0];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const d = table[cur];
    for (const m of moves) {
      const nxt = nextFn(cur, m);
      if (table[nxt] < 0) { table[nxt] = d + 1; queue.push(nxt); }
    }
  }
  return table;
}
function buildPruneTables() {
  twistFlipPrun = bfsPrune(2187 * 2048, [...Array(18).keys()], (cur, m) => {
    const t = Math.floor(cur / 2048), f = cur % 2048;
    return twistMove[t * 18 + m] * 2048 + flipMove[f * 18 + m];
  });
  sliceTwistPrun = bfsPrune(495 * 2187, [...Array(18).keys()], (cur, m) => {
    const s = Math.floor(cur / 2187), t = cur % 2187;
    return sliceMove[s * 18 + m] * 2187 + twistMove[t * 18 + m];
  });
  sliceFlipPrun = bfsPrune(495 * 2048, [...Array(18).keys()], (cur, m) => {
    const s = Math.floor(cur / 2048), f = cur % 2048;
    return sliceMove[s * 18 + m] * 2048 + flipMove[f * 18 + m];
  });
  sliceCornerPrun = bfsPrune(24 * 40320, P2_MOVES, (cur, m) => {
    const s = Math.floor(cur / 40320), p = cur % 40320;
    return sliceMove2[s * 18 + m] * 40320 + cornerMove[p * 18 + m];
  });
  sliceEdgePrun = bfsPrune(24 * 40320, P2_MOVES, (cur, m) => {
    const s = Math.floor(cur / 40320), p = cur % 40320;
    return sliceMove2[s * 18 + m] * 40320 + edgeMove[p * 18 + m];
  });
}
function buildTables() {
  buildMoveTables();
  buildPruneTables();
}

// ---------- search (IDA* two-phase) ----------
let nodes = 0;
let NODE_BUDGET = 6000000;
let bestLen = 31;
let bestMoves = null;

function skipMove(m, lastFace, prevFace) {
  const f = MOVE_FACE[m];
  if (f === lastFace) return true;
  if (f === prevFace && OPP_FACE[f] === lastFace) return true;
  return false;
}
function phase1Heuristic(t, f, s) {
  const a = twistFlipPrun[t * 2048 + f];
  const b = sliceTwistPrun[s * 2187 + t];
  const c = sliceFlipPrun[s * 2048 + f];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}
function phase2Heuristic(c, e, sl) {
  const a = sliceCornerPrun[sl * 40320 + c];
  const b = sliceEdgePrun[sl * 40320 + e];
  return a > b ? a : b;
}
// Phase-2 IDA*: shortest completion of the phase-1 state, or null.
function phase2(c, e, sl, maxDepth) {
  const h = phase2Heuristic(c, e, sl);
  for (let d = h; d <= maxDepth; d++) {
    const path = [];
    if (dfs2(c, e, sl, 0, d, -1, -1, path)) return path;
    if (nodes >= NODE_BUDGET) return null;
  }
  return null;
}
function dfs2(c, e, sl, depth, limit, lastFace, prevFace, path) {
  if (++nodes > NODE_BUDGET) return false;
  if (depth === limit) return c === 0 && e === 0 && sl === 0;
  if (phase2Heuristic(c, e, sl) > limit - depth) return false;
  for (const m of P2_MOVES) {
    if (skipMove(m, lastFace, prevFace)) continue;
    path.push(m);
    if (dfs2(cornerMove[c * 18 + m], edgeMove[e * 18 + m], sliceMove2[sl * 18 + m], depth + 1, limit, MOVE_FACE[m], lastFace, path)) return true;
    path.pop();
    if (nodes >= NODE_BUDGET) return false;
  }
  return false;
}
function dfs1(t, f, s, depth, limit, lastFace, prevFace, moves, initCubie) {
  if (++nodes > NODE_BUDGET) return;
  const h = phase1Heuristic(t, f, s);
  if (depth + h > limit) return;
  if (depth === limit) {
    if (t === 0 && f === 0 && s === 0) {
      // Phase-1 solution: replay the moves to get phase-2 coordinates.
      const cubie = applyMoves(initCubie, moves);
      const c = cornerPermOf(cubie), e = edgePermOf(cubie), sl = slicePermOf(cubie);
      const maxP2 = bestLen - 1 - limit;
      if (maxP2 >= 0 && phase2Heuristic(c, e, sl) <= maxP2) {
        const p2 = phase2(c, e, sl, maxP2);
        if (p2 !== null) {
          bestLen = limit + p2.length;
          bestMoves = moves.concat(p2);
        }
      }
    }
    return;
  }
  for (let m = 0; m < 18; m++) {
    if (skipMove(m, lastFace, prevFace)) continue;
    moves.push(m);
    dfs1(twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m], depth + 1, limit, MOVE_FACE[m], lastFace, moves, initCubie);
    moves.pop();
    if (nodes >= NODE_BUDGET) return;
  }
}
// maxLen (optional): only accept solutions strictly shorter than maxLen.
// Used across orientations: once an orientation found a solution of length L,
// later orientations only need to beat L, so their search is capped at L.
function solveCube(initCubie, budget, maxLen) {
  const t0 = twistOf(initCubie), f0 = flipOf(initCubie), s0 = sliceOf(initCubie);
  const b = budget === undefined ? NODE_BUDGET : budget;
  const cap = maxLen === undefined ? 31 : maxLen;
  const attempts = maxLen === undefined ? 2 : 1; // capped: a solution already exists, no retry needed
  let best = null;
  let bl = 31;
  for (let attempt = 0; attempt < attempts; attempt++) {
    NODE_BUDGET = attempt === 0 ? b : b * 4; // safety net: a cube that found nothing gets a bigger budget
    nodes = 0;
    bestLen = cap;
    bestMoves = null;
    const h1 = phase1Heuristic(t0, f0, s0);
    for (let d1 = h1; d1 <= 12 && d1 < bestLen; d1++) {
      dfs1(t0, f0, s0, 0, d1, -1, -1, [], initCubie);
      if (nodes >= NODE_BUDGET) break;
    }
    if (bestMoves !== null) { best = bestMoves; bl = bestLen; break; }
  }
  NODE_BUDGET = b;
  return best === null ? [] : best;
}

// ---------- whole-cube rotations (for multi-orientation solving) ----------
// Multi-orientation solving works by CONJUGATION: relabel the cube by a
// whole-cube rotation R, solve the relabelled cube, and map the moves back.
// A physical rotation R(C) alone is wrong: it moves the centres, so the
// result leaves the face-turn group (corner/edge parity mismatch) and the
// solver cannot solve it. Conjugation keeps the state inside the group:
//   newStr[p] = R_color(oldStr[R^-1(p)])
// i.e. permute facelet positions by R^-1 AND rename colours by R.
// A face turn of face f in the relabelled frame maps back to a turn of
// face R^-1(f) in the original frame (same power).
// Facelet geometry: each facelet is (normal n, in-face offset t), both 3D
// vectors; slot (r,c) offsets per face (r,c in 0..2, net layout):
//   U: (-1+c, 0, -1+r)   F: (-1+c, +1-r, 0)   R: (0, +1-r, +1-c)
//   D: (-1+c, 0, +1-r)   L: (0, +1-r, -1+c)   B: (+1-c, +1-r, 0)
const FACE_LETTERS = ['U', 'R', 'F', 'D', 'L', 'B'];
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceletOffset(face, r, c) {
  if (face === 0) return [-1 + c, 0, -1 + r];
  if (face === 1) return [0, 1 - r, 1 - c];
  if (face === 2) return [-1 + c, 1 - r, 0];
  if (face === 3) return [-1 + c, 0, 1 - r];
  if (face === 4) return [0, 1 - r, -1 + c];
  return [1 - c, 1 - r, 0];
}
const FACELET_GEO = []; // per facelet index: { n, t }
const FACELET_LOOKUP = new Map();
for (let f = 0; f < 6; f++) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const idx = f * 9 + r * 3 + c;
      const geo = { n: FACE_NORMAL[f], t: faceletOffset(f, r, c) };
      FACELET_GEO.push(geo);
      FACELET_LOOKUP.set(geo.n.join(',') + '|' + geo.t.join(','), idx);
    }
  }
}
function relabelFacelets(str, rot) {
  const inv = rot.rotInvFn;
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const g = FACELET_GEO[i];
    const sn = inv(g.n), st = inv(g.t);
    const src = FACELET_LOOKUP.get(sn.join(',') + '|' + st.join(','));
    if (src === undefined) throw new Error('relabel: no source facelet for ' + i);
    const oldLetter = str[src];
    out[i] = FACE_LETTERS[rot.faceMap[FACE_IDX[oldLetter]]];
  }
  return out.join('');
}
// A rotation: rotFn maps a 3D vector by R; rotInvFn by R^-1; faceMap maps each
// face to the face it moves to; invFaceMap is its inverse (for move mapping).
function makeRotation(rotFn, rotInvFn, faceMap) {
  const invFaceMap = [0, 0, 0, 0, 0, 0];
  for (let f = 0; f < 6; f++) invFaceMap[faceMap[f]] = f;
  return { rotFn, rotInvFn, faceMap, invFaceMap };
}
// rotA: rotation about the R-L axis, U->F, F->D, D->B, B->U (x-axis +90deg).
// rotB: rotation about the F-B axis, U->R, R->D, D->L, L->U (z-axis -90deg).
// O3-O5 complete the six choices of which face is up (U, F, R, D, B, L):
// O3: 180deg about x, U->D. O4: x-axis -90deg, U->B. O5: z-axis +90deg, U->L.
const ROTATIONS = [
  { name: 'O0', rot: null, invFace: null },
  { name: 'O1', rot: makeRotation((v) => [v[0], -v[2], v[1]], (v) => [v[0], v[2], -v[1]], [2, 1, 3, 5, 4, 0]), invFace: null },
  { name: 'O2', rot: makeRotation((v) => [v[1], -v[0], v[2]], (v) => [-v[1], v[0], v[2]], [1, 3, 2, 4, 0, 5]), invFace: null },
  { name: 'O3', rot: makeRotation((v) => [v[0], -v[1], -v[2]], (v) => [v[0], -v[1], -v[2]], [3, 1, 5, 0, 4, 2]), invFace: null },
  { name: 'O4', rot: makeRotation((v) => [v[0], v[2], -v[1]], (v) => [v[0], -v[2], v[1]], [5, 1, 0, 2, 4, 3]), invFace: null },
  { name: 'O5', rot: makeRotation((v) => [-v[1], v[0], v[2]], (v) => [v[1], -v[0], v[2]], [4, 0, 2, 1, 3, 5]), invFace: null },
];
for (const o of ROTATIONS) if (o.rot) o.invFace = o.rot.invFaceMap;
// Relabel a cubie state by a whole-cube rotation (conjugation).
function rotateCubie(c, rot) {
  return parseFacelets(relabelFacelets(cubieToFacelet(c), rot));
}
// Map a move from a rotated frame back to the original frame:
// a turn of face f in the rotated frame is a turn of face invFace[f] originally.
function mapMoveBack(m, invFace) {
  if (!invFace) return m;
  return invFace[MOVE_FACE[m]] * 3 + (m % 3);
}

// ---------- driver ----------
// Node budgets per orientation (O0 first, O1..O5): the three original
// orientations keep the full 6M (cutting O1/O2 to 3M cost 2 moves in testing);
// the three added orientations get 3M each. Total worst case ~27M nodes per
// cube; measured wall stays well under the 60 s limit.
// Node budgets per orientation (O0 first, O1..O5): the three original
// orientations keep the full 6M (cutting O1/O2 to 3M cost 2 moves in testing);
// the three added orientations get 3M each. A bigger set (10M/6M) saved only
// 2 more moves but pushed wall to ~37 s, past the ~15-20 s target, so the
// 6M/3M set is kept. Total worst case ~27M nodes per cube.
const BUDGETS_PER_ORIENTATION = [6000000, 6000000, 6000000, 3000000, 3000000, 3000000];
function solveAllOrientations(initCubie) {
  let best = null;
  const perOrientation = [];
  for (let oi = 0; oi < ROTATIONS.length; oi++) {
    const o = ROTATIONS[oi];
    const rotated = o.rot ? rotateCubie(initCubie, o.rot) : initCubie;
    // Later orientations only need to beat the best length found so far.
    const cap = best === null ? undefined : best.length;
    const moves = solveCube(rotated, BUDGETS_PER_ORIENTATION[oi], cap);
    let mapped = moves;
    if (o.rot && moves.length > 0) mapped = moves.map((m) => mapMoveBack(m, o.invFace));
    perOrientation.push({ name: o.name, len: mapped.length });
    if (mapped.length > 0 && (best === null || mapped.length < best.length)) best = mapped;
  }
  return { best: best === null ? [] : best, perOrientation };
}
function main() {
  buildTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const str = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const state = parseFacelets(str);
    const { best } = solveAllOrientations(state);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), best.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}

// Run the driver only when this file is the entry point (so tests can import
// the solver without running it).
let __isMain = false;
try {
  __isMain = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
} catch { __isMain = false; }
if (__isMain) main();

export { parseFacelets, cubieToFacelet, solvedCubie, applyMove, applyFace, applyMoves, isSolved, twistOf, flipOf, sliceOf, cornerPermOf, edgePermOf, slicePermOf, decodeTwist, decodeFlip, decodeSlice, decodePerm, buildTables, solveCube, solveAllOrientations, rotateCubie, relabelFacelets, mapMoveBack, ROTATIONS, MOVE_NAMES, MOVE_CP, MOVE_CO, MOVE_EP, MOVE_EO, P2_MOVES };
export function tables() { return { twistMove, flipMove, sliceMove, cornerMove, edgeMove, sliceMove2, twistFlipPrun, sliceTwistPrun, sliceFlipPrun, sliceCornerPrun, sliceEdgePrun }; }
