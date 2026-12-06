// Rubik's Cube solver V1 — fresh two-phase (Kociemba) implementation.
// Written from the algorithm's description (cubie model, phase-1 subgroup,
// coordinate pruning tables, IDA* with a fixed node budget). No kit code read
// or copied: the move tables below are Kociemba's published cubie tables,
// re-derived here, and every search table is generated at runtime.
// Plain JavaScript in main.ts (no TypeScript-only syntax); Node 22 runs it.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// makefun anchor e750a507880cf8f908f9f0c1f3ce12d04e010546 round 34571194

// ---------- constants ----------
// corner indices: 0=URF 1=UFL 2=ULB 3=UBR 4=DFR 5=DLF 6=DBL 7=DRB
// edge indices:   0=UR 1=UF 2=UL 3=UB 4=DR 5=DF 6=DL 7=DB 8=FR 9=FL 10=BL 11=BR
// faces: 0=U 1=R 2=F 3=D 4=L 5=B
// moves: 0=U 1=U2 2=U' 3=R 4=R2 5=R' 6=F 7=F2 8=F' 9=D 10=D2 11=D' 12=L 13=L2 14=L' 15=B 16=B2 17=B'
const MOVE_NAMES = ['U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];
// phase-2 moves only: U U2 U' D D2 D' R2 L2 F2 B2
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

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
// Solved colours of each piece; [0] is the primary colour (U/D for UD pieces,
// F/B for E-slice pieces).
const CORNER_COLOR = [[0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1], [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5]];
const EDGE_COLOR = [[0, 1], [0, 2], [0, 4], [0, 5], [3, 1], [3, 2], [3, 4], [3, 5], [2, 1], [2, 4], [5, 4], [5, 1]];
const CHAR_FACE = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
const FACE_CHAR = 'URFDLB';

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = [];
  for (let k = 0; k <= 12; k++) {
    if (k === 0) CNK[n][k] = 1;
    else if (k > n) CNK[n][k] = 0;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

// ---------- cubie state ----------
// state = { cp:[8], co:[8], ep:[12], eo:[12] }
function solvedCubie() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCubie(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function applyFace(c, f) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[CP[f][i]]; co[i] = (c.co[CP[f][i]] + CO[f][i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[EP[f][i]]; eo[i] = (c.eo[EP[f][i]] + EO[f][i]) % 2; }
  return { cp, co, ep, eo };
}
function applyMove(c, m) {
  let s = c;
  const times = (m % 3) + 1, f = (m / 3) | 0;
  for (let i = 0; i < times; i++) s = applyFace(s, f);
  return s;
}
function applyMoves(c, moves) {
  let s = c;
  for (const m of moves) s = applyMove(s, m);
  return s;
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------- facelet <-> cubie ----------
function parseFacelets(str) {
  if (str.length !== 54) throw new Error('facelet string must be 54 chars, got ' + str.length);
  const f = new Array(54);
  for (let i = 0; i < 54; i++) f[i] = CHAR_FACE[str[i]];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const slots = CORNER_FACELET[i];
    let ori = 2;
    if (f[slots[0]] === 0 || f[slots[0]] === 3) ori = 0;
    else if (f[slots[1]] === 0 || f[slots[1]] === 3) ori = 1;
    const col0 = f[slots[ori]], col1 = f[slots[(ori + 1) % 3]], col2 = f[slots[(ori + 2) % 3]];
    let j = 0;
    for (; j < 8; j++) if (CORNER_COLOR[j][0] === col0 && CORNER_COLOR[j][1] === col1 && CORNER_COLOR[j][2] === col2) break;
    if (j === 8) throw new Error('no corner piece matches colours ' + col0 + ',' + col1 + ',' + col2 + ' at position ' + i);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const slots = EDGE_FACELET[i];
    const c0 = f[slots[0]], c1 = f[slots[1]];
    let j = 0;
    for (; j < 12; j++) {
      if ((EDGE_COLOR[j][0] === c0 && EDGE_COLOR[j][1] === c1) || (EDGE_COLOR[j][0] === c1 && EDGE_COLOR[j][1] === c0)) break;
    }
    if (j === 12) throw new Error('no edge piece matches colours ' + c0 + ',' + c1 + ' at position ' + i);
    ep[i] = j;
    eo[i] = (c0 === EDGE_COLOR[j][0]) ? 0 : 1;
  }
  return { cp, co, ep, eo };
}
function cubieToFacelet(c) {
  const f = new Array(54);
  // centres never move: U5 R5 F5 D5 L5 B5
  f[4] = 0; f[13] = 1; f[22] = 2; f[31] = 3; f[40] = 4; f[49] = 5;
  for (let i = 0; i < 8; i++) {
    const ori = c.co[i], piece = c.cp[i];
    for (let k = 0; k < 3; k++) f[CORNER_FACELET[i][(ori + k) % 3]] = CORNER_COLOR[piece][k];
  }
  for (let i = 0; i < 12; i++) {
    const piece = c.ep[i];
    f[EDGE_FACELET[i][0]] = EDGE_COLOR[piece][c.eo[i] ^ 0];
    f[EDGE_FACELET[i][1]] = EDGE_COLOR[piece][c.eo[i] ^ 1];
  }
  return f.map((x) => FACE_CHAR[x]).join('');
}

// ---------- coordinates ----------
function twistOfCo(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function flipOfEo(eo) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; }
function sliceOfEp(ep) {
  // Kociemba's slice coordinate: 0 when the E-slice edges are home.
  let coord = 0, k = 4;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { coord += CNK[11 - i][k]; k--; }
  return coord;
}
function permIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    idx += cnt * FACT[n - 1 - i];
  }
  return idx;
}
function twistOf(c) { return twistOfCo(c.co); }
function flipOf(c) { return flipOfEo(c.eo); }
function sliceOf(c) { return sliceOfEp(c.ep); }
function cornerPermOf(c) { return permIndex(c.cp, 8); }
function edgePermOf(c) { return permIndex(c.ep.slice(0, 8), 8); }
function slicePermOf(c) { return permIndex(c.ep.slice(8, 12).map((x) => x - 8), 4); }

function decodeTwist(t) {
  const co = new Array(8).fill(0);
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function decodeFlip(f) {
  const eo = new Array(12).fill(0);
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f & 1; s += eo[i]; f >>= 1; }
  eo[11] = s % 2;
  return eo;
}
function decodeSlice(coord) {
  // Inverse of sliceOfEp: for j = 0..3 pick the smallest p_j > p_{j-1} with
  // C(11 - p_j, 4 - j) <= remaining.
  const pos = [];
  let c = coord, prev = -1;
  for (let j = 0; j < 4; j++) {
    const k = 4 - j;
    for (let p = prev + 1; p <= 11; p++) {
      if (CNK[11 - p][k] <= c) { c -= CNK[11 - p][k]; pos.push(p); prev = p; break; }
    }
  }
  return pos;
}
function decodePerm(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx %= f;
    out[i] = avail.splice(q, 1)[0];
  }
  return out;
}

// ---------- move tables (generated at runtime from the cubie tables) ----------
let twistMove, flipMove, sliceMove, cornerMove, edgeMove, sliceMove2;
let twistFlipPrun, sliceTwistPrun, sliceFlipPrun, sliceCornerPrun, sliceEdgePrun;

function composeFacePerm(f, times) {
  // permutation P with out[i] = P applied: applying face f `times` times sends
  // position i's cubie from P[i]; P built by composing CP[f] with itself.
  let P = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let t = 0; t < times; t++) {
    const Q = new Array(8);
    for (let i = 0; i < 8; i++) Q[i] = P[CP[f][i]];
    P = Q;
  }
  return P;
}
function composeFacePerm12(f, times) {
  let P = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let t = 0; t < times; t++) {
    const Q = new Array(12);
    for (let i = 0; i < 12; i++) Q[i] = P[EP[f][i]];
    P = Q;
  }
  return P;
}
function applyPermArr(arr, P) {
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) out[i] = arr[P[i]];
  return out;
}

function buildMoveTables() {
  // twistMove[2187][18], flipMove[2048][18]
  twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co0 = decodeTwist(t);
    for (let f = 0; f < 6; f++) {
      let cur = co0.slice();
      for (let p = 0; p < 3; p++) {
        const nc = new Array(8);
        for (let i = 0; i < 8; i++) nc[i] = (cur[CP[f][i]] + CO[f][i]) % 3;
        cur = nc;
        twistMove[t * 18 + f * 3 + p] = twistOfCo(cur);
      }
    }
  }
  flipMove = new Uint16Array(2048 * 18);
  for (let f0 = 0; f0 < 2048; f0++) {
    const eo0 = decodeFlip(f0);
    for (let f = 0; f < 6; f++) {
      let cur = eo0.slice();
      for (let p = 0; p < 3; p++) {
        const ne = new Array(12);
        for (let i = 0; i < 12; i++) ne[i] = (cur[EP[f][i]] + EO[f][i]) % 2;
        cur = ne;
        flipMove[f0 * 18 + f * 3 + p] = flipOfEo(cur);
      }
    }
  }
  // sliceMove[495][18]
  sliceMove = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const pos = decodeSlice(s);
    const ep0 = new Array(12);
    let e = 8, o = 0;
    for (let i = 0; i < 12; i++) { if (pos.indexOf(i) >= 0) ep0[i] = e++; else ep0[i] = o++; }
    for (let f = 0; f < 6; f++) {
      let cur = ep0.slice();
      for (let p = 0; p < 3; p++) {
        cur = applyPermArr(cur, EP[f]);
        sliceMove[s * 18 + f * 3 + p] = sliceOfEp(cur);
      }
    }
  }
  // phase-2 move tables over the 10 moves in P2_MOVES
  cornerMove = new Uint16Array(40320 * 10);
  edgeMove = new Uint16Array(40320 * 10);
  sliceMove2 = new Uint16Array(24 * 10);
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    const f = (m / 3) | 0, times = (m % 3) + 1;
    const p8 = composeFacePerm(f, times);
    const p12 = composeFacePerm12(f, times);
    for (let c = 0; c < 40320; c++) {
      cornerMove[c * 10 + k] = permIndex(applyPermArr(decodePerm(c, 8), p8), 8);
    }
    for (let e = 0; e < 40320; e++) {
      const ep0 = decodePerm(e, 8).concat([8, 9, 10, 11]);
      edgeMove[e * 10 + k] = permIndex(applyPermArr(ep0, p12).slice(0, 8), 8);
    }
    for (let s = 0; s < 24; s++) {
      const ep0 = [0, 1, 2, 3, 4, 5, 6, 7].concat(decodePerm(s, 4).map((x) => x + 8));
      sliceMove2[s * 10 + k] = permIndex(applyPermArr(ep0, p12).slice(8, 12).map((x) => x - 8), 4);
    }
  }
}

// ---------- pruning tables (BFS at startup, deterministic) ----------
function buildPrun(sizeA, sizeB, moveA, moveB, nMoves) {
  const total = sizeA * sizeB;
  const prun = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  prun[0] = 0;
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const idx = queue[head++];
    const a = (idx / sizeB) | 0, b = idx % sizeB;
    const d = prun[idx];
    const baseA = a * nMoves, baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ni = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (prun[ni] === -1) { prun[ni] = d + 1; queue[tail++] = ni; }
    }
  }
  return prun;
}

function buildPruningTables() {
  twistFlipPrun = buildPrun(2187, 2048, twistMove, flipMove, 18);
  sliceTwistPrun = buildPrun(495, 2187, sliceMove, twistMove, 18);
  sliceFlipPrun = buildPrun(495, 2048, sliceMove, flipMove, 18);
  sliceCornerPrun = buildPrun(24, 40320, sliceMove2, cornerMove, 10);
  sliceEdgePrun = buildPrun(24, 40320, sliceMove2, edgeMove, 10);
}

function buildTables() {
  buildMoveTables();
  buildPruningTables();
}

// ---------- search ----------
// Fixed node budget per cube (counted work, never the clock) so two runs are
// byte-identical. V1 budget: 8M nodes per cube.
let NODE_BUDGET = 10000000;
let nodes = 0;
let bestLen = 31;
let bestMoves = null;

function skipMove(m, lastFace, prevFace) {
  const f = (m / 3) | 0;
  if (f === lastFace) return true; // same face twice in a row
  // Opposite face right after, when the move before that was on the same axis
  // (U D U == U2 D, so the longer form is redundant).
  if (prevFace !== -1 && f === ((lastFace + 3) % 6) && (prevFace % 3) === (lastFace % 3)) return true;
  return false;
}

function phase2Heuristic(c, e, s) {
  const a = sliceCornerPrun[s * 40320 + c];
  const b = sliceEdgePrun[s * 40320 + e];
  return a > b ? a : b;
}

function dfs2(c, e, s, depth, limit, lastFace, prevFace, moves) {
  if (++nodes > NODE_BUDGET) return false;
  const h = phase2Heuristic(c, e, s);
  if (depth + h > limit) return false;
  if (depth === limit) return h === 0;
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    if (skipMove(m, lastFace, prevFace)) continue;
    moves.push(m);
    if (dfs2(cornerMove[c * 10 + k], edgeMove[e * 10 + k], sliceMove2[s * 10 + k], depth + 1, limit, (m / 3) | 0, lastFace, moves)) return true;
    moves.pop();
    if (nodes >= NODE_BUDGET) return false;
  }
  return false;
}

// IDA* over phase 2: first solution found at the smallest limit is optimal
// for this phase-1 state.
function phase2(corner, edge, slice, maxDepth, outMoves) {
  const h0 = phase2Heuristic(corner, edge, slice);
  if (h0 > maxDepth) return false;
  for (let L = h0; L <= maxDepth; L++) {
    if (nodes >= NODE_BUDGET) return false;
    outMoves.length = 0;
    if (dfs2(corner, edge, slice, 0, L, -1, -1, outMoves)) return true;
  }
  return false;
}

function phase1Heuristic(t, f, s) {
  const a = twistFlipPrun[t * 2048 + f];
  const b = sliceTwistPrun[s * 2187 + t];
  const c = sliceFlipPrun[s * 2048 + f];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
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
        const p2 = [];
        if (phase2(c, e, sl, maxP2, p2)) {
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
    dfs1(twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m], depth + 1, limit, (m / 3) | 0, lastFace, moves, initCubie);
    moves.pop();
    if (nodes >= NODE_BUDGET) return;
  }
}

function solveCube(initCubie, budget) {
  const t0 = twistOf(initCubie), f0 = flipOf(initCubie), s0 = sliceOf(initCubie);
  let b = budget === undefined ? NODE_BUDGET : budget;
  for (let attempt = 0; attempt < 2; attempt++) {
    NODE_BUDGET = b;
    nodes = 0;
    bestLen = 31;
    bestMoves = null;
    const h1 = phase1Heuristic(t0, f0, s0);
    for (let d1 = h1; d1 <= 12 && d1 < bestLen; d1++) {
      dfs1(t0, f0, s0, 0, d1, -1, -1, [], initCubie);
      if (nodes >= NODE_BUDGET) break;
    }
    if (bestMoves !== null) return bestMoves;
    b *= 4; // safety net: a cube that found nothing gets a bigger budget
  }
  return [];
}

// ---------- driver ----------
function main() {
  buildTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const str = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const state = parseFacelets(str);
    const moves = solveCube(state);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}

// Run the driver only when this file is the entry point (so tests can import
// the solver without running it).
let __isMain = false;
try {
  __isMain = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
} catch { __isMain = false; }
if (__isMain) main();

export { parseFacelets, cubieToFacelet, solvedCubie, applyMove, applyMoves, isSolved, twistOf, flipOf, sliceOf, cornerPermOf, edgePermOf, slicePermOf, decodeTwist, decodeFlip, decodeSlice, decodePerm, buildTables, solveCube, MOVE_NAMES, P2_MOVES };
export function tables() { return { twistMove, flipMove, sliceMove, cornerMove, edgeMove, sliceMove2, twistFlipPrun, sliceTwistPrun, sliceFlipPrun, sliceCornerPrun, sliceEdgePrun }; }
