// main.ts — Rubik's Cube solver V3 (hybrid: two-phase + optimal-finish IDA*)
// Bounty: rubiks-cube-solver-01-run-20261206. Plain JavaScript in a .ts file
// (Node type-stripping: erasable syntax only — this file uses no type syntax).
// Fresh code, written from the research/build-log strategy prose. No kit
// algorithm file, no baseline source, no V1/V2 main.ts was read or copied.
// Deterministic: node budgets only, no clock, no randomness, no environment
// reads except MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR (the I/O contract).

import * as fs from "node:fs";
import * as path from "node:path";

// ---------------- Faces / moves ----------------
const U = 0, R = 1, F = 2, D = 3, L = 4, B = 5;
const FACE_LETTER = ["U", "R", "F", "D", "L", "B"];
const OPP = [3, 4, 5, 0, 1, 2];
// move index = face*3 + turn (0 = cw 90, 1 = half, 2 = ccw 90)
const MOVE_FACE = [];
const MOVE_TURN = [];
for (let f = 0; f < 6; f++) for (let t = 0; t < 3; t++) { MOVE_FACE.push(f); MOVE_TURN.push(t); }
const MOVE_NAME = [];
for (let f = 0; f < 6; f++) for (let t = 0; t < 3; t++) MOVE_NAME.push(FACE_LETTER[f] + (t === 0 ? "" : t === 1 ? "2" : "'"));
function moveIndex(face, turn) { return face * 3 + turn; }
// phase-2 moves: U/D quarter turns + R/L/F/B half turns
const P2_MOVES = [
  moveIndex(U, 0), moveIndex(U, 2), moveIndex(U, 1),
  moveIndex(D, 0), moveIndex(D, 2), moveIndex(D, 1),
  moveIndex(R, 1), moveIndex(L, 1), moveIndex(F, 1), moveIndex(B, 1),
];

// ---------------- 3D geometry of facelets ----------------
// Facelet i: position FPOS[i] = [x,y,z], normal FNORM[i]. Face grids (row-major):
// U: row = z+1 (B edge top), col = x+1; R: row = 1-y, col = 1-z;
// F: row = 1-y, col = x+1; D: row = z+1 (F edge top), col = x+1;
// L: row = 1-y, col = z+1; B: row = 1-y, col = 1-x.
const FPOS = new Array(54);
const FNORM = new Array(54);
(function buildFacelets() {
  const defs = [
    [U, [0, 1, 0], (r, c) => [c - 1, 1, r - 1]],
    [R, [1, 0, 0], (r, c) => [1, 1 - r, 1 - c]],
    [F, [0, 0, 1], (r, c) => [c - 1, 1 - r, 1]],
    [D, [0, -1, 0], (r, c) => [c - 1, -1, 1 - r]],
    [L, [-1, 0, 0], (r, c) => [-1, 1 - r, c - 1]],
    [B, [0, 0, -1], (r, c) => [1 - c, 1 - r, -1]],
  ];
  for (const [f, n, fn] of defs) {
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const idx = f * 9 + r * 3 + c;
      FPOS[idx] = fn(r, c);
      FNORM[idx] = n;
    }
  }
})();
const FACELET_KEY = new Map();
for (let i = 0; i < 54; i++) FACELET_KEY.set(FPOS[i].join(",") + "|" + FNORM[i].join(","), i);
function faceletIndexAt(pos, nor) { return FACELET_KEY.get(pos.join(",") + "|" + nor.join(",")); }

// -90/+90 degree rotations about the coordinate axes (right-hand rule).
function rotXm(p) { return [p[0], p[2], -p[1]]; }
function rotXp(p) { return [p[0], -p[2], p[1]]; }
function rotYm(p) { return [-p[2], p[1], p[0]]; }
function rotYp(p) { return [p[2], p[1], -p[0]]; }
function rotZm(p) { return [p[1], -p[0], p[2]]; }
function rotZp(p) { return [-p[1], p[0], p[2]]; }
// Clockwise as seen from outside the face = -90 deg about the outward axis.
const FACE_CW_ROT = [rotYm, rotXm, rotZm, rotYp, rotXp, rotZp];
const FACE_AXIS_COORD = [1, 0, 2, 1, 0, 2];
const FACE_AXIS_SIGN = [1, 1, 1, -1, -1, -1];

// FACELET_PERM[m][i] = destination slot of facelet i under move m.
const FACELET_PERM = [];
for (let m = 0; m < 18; m++) {
  const f = MOVE_FACE[m], t = MOVE_TURN[m];
  const rot = FACE_CW_ROT[f];
  const times = t + 1;
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    let pos = FPOS[i], nor = FNORM[i];
    if (pos[FACE_AXIS_COORD[f]] === FACE_AXIS_SIGN[f]) {
      for (let k = 0; k < times; k++) { pos = rot(pos); nor = rot(nor); }
    }
    perm[i] = faceletIndexAt(pos, nor);
  }
  FACELET_PERM.push(perm);
}
const FACELET_PERM_INV = FACELET_PERM.map((p) => {
  const inv = new Array(54);
  for (let i = 0; i < 54; i++) inv[p[i]] = i;
  return inv;
});

// ---------------- Cubie model ----------------
// Corners (Kociemba order): URF UFL ULB UBR DFR DLF DBL DRB.
// Triples ordered [U/D slot, ...] so the twist is the index of the U/D sticker.
const CORNER_TRIPLE = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
// Edges (Kociemba order): UR UF UL UB DR DF DL DB FR FL BL BR.
// Pairs ordered [primary slot, secondary slot]; primary = U/D for UD edges,
// F/B for slice edges.
const EDGE_PAIR = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLORS = ["URF", "UFL", "ULB", "UBR", "DFR", "DLF", "DBL", "DRB"];
const EDGE_COLORS = ["UR", "UF", "UL", "UB", "DR", "DF", "DL", "DB", "FR", "FL", "BL", "BR"];
const SLOT_TO_CORNER = new Array(54).fill(-1);
for (let q = 0; q < 8; q++) for (const s of CORNER_TRIPLE[q]) SLOT_TO_CORNER[s] = q;
const SLOT_TO_EDGE = new Array(54).fill(-1);
for (let q = 0; q < 12; q++) for (const s of EDGE_PAIR[q]) SLOT_TO_EDGE[s] = q;

// cornerMove[m][c] = q: after move m, the corner at position c is the piece
// that was at position q. cornerDelta[m][c]: twist added (mod 3).
// edgeMove / edgeDelta: same for edges (delta mod 2).
const cornerMove = [];
const cornerDelta = [];
const edgeMove = [];
const edgeDelta = [];
for (let m = 0; m < 18; m++) {
  const p = FACELET_PERM[m], pinv = FACELET_PERM_INV[m];
  const cm = new Array(8), cd = new Array(8), em = new Array(12), ed = new Array(12);
  for (let c = 0; c < 8; c++) {
    const T = CORNER_TRIPLE[c];
    const q = SLOT_TO_CORNER[pinv[T[0]]];
    cm[c] = q;
    // The U/D sticker of piece q sits at T_q[0]; it lands at p[T_q[0]].
    const landed = p[CORNER_TRIPLE[q][0]];
    cd[c] = T.indexOf(landed);
  }
  for (let e = 0; e < 12; e++) {
    const P = EDGE_PAIR[e];
    const q = SLOT_TO_EDGE[pinv[P[0]]];
    em[e] = q;
    // The primary sticker of piece q sits at pair_q[0]; delta = 1 if it lands
    // on the secondary slot of the destination pair.
    ed[e] = p[EDGE_PAIR[q][0]] === P[0] ? 0 : 1;
  }
  cornerMove.push(cm); cornerDelta.push(cd); edgeMove.push(em); edgeDelta.push(ed);
}
// Inverse cubie permutations (where a piece goes): invCornerMove[m][q] = c.
const invCornerMove = cornerMove.map((cm) => { const inv = new Array(8); for (let c = 0; c < 8; c++) inv[cm[c]] = c; return inv; });
const invEdgeMove = edgeMove.map((em) => { const inv = new Array(12); for (let e = 0; e < 12; e++) inv[em[e]] = e; return inv; });

// A cubie state: { cp[8], co[8], ep[12], eo[12] }.
// cp[c] = corner piece at position c; co[c] = its twist (0..2).
// ep[e] = edge piece at position e; eo[e] = its flip (0..1).
function solvedState() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneState(s) { return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() }; }
function applyMoveToState(s, m) {
  const cm = cornerMove[m], cd = cornerDelta[m], em = edgeMove[m], ed = edgeDelta[m];
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let c = 0; c < 8; c++) { const q = cm[c]; ncp[c] = s.cp[q]; nco[c] = (s.co[q] + cd[c]) % 3; }
  for (let e = 0; e < 12; e++) { const q = em[e]; nep[e] = s.ep[q]; neo[e] = (s.eo[q] + ed[e]) % 2; }
  return { cp: ncp, co: nco, ep: nep, eo: neo };
}
function applyMovesToState(s, moves) { let cur = s; for (const m of moves) cur = applyMoveToState(cur, m); return cur; }
function isSolved(s) {
  for (let c = 0; c < 8; c++) if (s.cp[c] !== c || s.co[c] !== 0) return false;
  for (let e = 0; e < 12; e++) if (s.ep[e] !== e || s.eo[e] !== 0) return false;
  return true;
}

// ---------------- Facelet parse / serialize ----------------
function parseFacelets(str) {
  if (str.length !== 54) throw new Error("facelet string must be 54 chars");
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const usedC = new Array(8).fill(false), usedE = new Array(12).fill(false);
  for (let c = 0; c < 8; c++) {
    const T = CORNER_TRIPLE[c];
    const cols = [str[T[0]], str[T[1]], str[T[2]]];
    const key = cols.slice().sort().join("");
    const q = CORNER_COLORS.findIndex((cc) => cc.split("").sort().join("") === key);
    if (q < 0) throw new Error("unknown corner at position " + c);
    if (usedC[q]) throw new Error("duplicate corner piece " + q);
    usedC[q] = true;
    cp[c] = q;
    const ud = cols[0] === "U" || cols[0] === "D" ? 0 : cols[1] === "U" || cols[1] === "D" ? 1 : 2;
    // orientation = index of the U/D color within the triple
    let ori = -1;
    for (let j = 0; j < 3; j++) if (cols[j] === "U" || cols[j] === "D") ori = j;
    if (ori < 0) throw new Error("corner without U/D color at " + c);
    co[c] = ori;
    void ud;
  }
  for (let e = 0; e < 12; e++) {
    const P = EDGE_PAIR[e];
    const cols = [str[P[0]], str[P[1]]];
    const key = cols.slice().sort().join("");
    const q = EDGE_COLORS.findIndex((ec) => ec.split("").sort().join("") === key);
    if (q < 0) throw new Error("unknown edge at position " + e);
    if (usedE[q]) throw new Error("duplicate edge piece " + q);
    usedE[q] = true;
    ep[e] = q;
    // primary color: U/D for UD pieces (q < 8), F/B for slice pieces (q >= 8)
    const prim = q < 8 ? ["U", "D"] : ["F", "B"];
    eo[e] = prim.includes(cols[0]) ? 0 : 1;
  }
  let sumCo = 0; for (let c = 0; c < 8; c++) sumCo += co[c];
  if (sumCo % 3 !== 0) throw new Error("corner twist sum != 0 mod 3");
  let sumEo = 0; for (let e = 0; e < 12; e++) sumEo += eo[e];
  if (sumEo % 2 !== 0) throw new Error("edge flip sum != 0 mod 2");
  const parC = permParity(cp), parE = permParity(ep);
  if (parC !== parE) throw new Error("corner/edge parity mismatch");
  return { cp, co, ep, eo };
}
function permParity(a) {
  let inv = 0;
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) if (a[i] > a[j]) inv++;
  return inv % 2;
}
function serializeState(s) {
  const out = new Array(54);
  // Centers never move.
  out[4] = "U"; out[13] = "R"; out[22] = "F"; out[31] = "D"; out[40] = "L"; out[49] = "B";
  for (let c = 0; c < 8; c++) {
    const q = s.cp[c], t = s.co[c];
    const T = CORNER_TRIPLE[c], TQ = CORNER_TRIPLE[q];
    // home colors of piece q in home-triple order; twist t rotates them
    // cyclically into the destination triple.
    for (let j = 0; j < 3; j++) out[T[(j + t) % 3]] = FACE_LETTER[Math.floor(TQ[j] / 9)];
  }
  for (let e = 0; e < 12; e++) {
    const q = s.ep[e], f = s.eo[e];
    const P = EDGE_PAIR[e], PQ = EDGE_PAIR[q];
    for (let j = 0; j < 2; j++) out[P[(j + f) % 2]] = FACE_LETTER[Math.floor(PQ[j] / 9)];
  }
  return out.join("");
}

// ---------------- Coordinates ----------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function Cnk(n, k) {
  if (n < k || k < 0) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t += co[i] * Math.pow(3, i); return t; }
function coOf(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = Math.floor(t / 3); sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipOf(eo) { let t = 0; for (let i = 0; i < 11; i++) t += eo[i] * Math.pow(2, i); return t; }
function eoOf(t) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = t % 2; t = Math.floor(t / 2); sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
// slice: positions of the 4 slice pieces (8..11) among the 12 edge slots.
function sliceOf(ep) {
  const pos = [];
  for (let e = 0; e < 12; e++) if (ep[e] >= 8) pos.push(e);
  return 494 - (Cnk(pos[3], 4) + Cnk(pos[2], 3) + Cnk(pos[1], 2) + Cnk(pos[0], 1));
}
function slicePositions(slice) {
  let r = 494 - slice;
  const pos = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (Cnk(n + 1, k) <= r) n++;
    pos[k - 1] = n;
    r -= Cnk(n, k);
  }
  return pos;
}
// corner permutation: Lehmer code of cp.
function cpOf(cp) {
  let code = 0;
  for (let i = 0; i < 8; i++) {
    let cnt = 0;
    for (let j = i + 1; j < 8; j++) if (cp[j] < cp[i]) cnt++;
    code += cnt * FACT[7 - i];
  }
  return code;
}
function cpArrayOf(code) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  const cp = new Array(8);
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const d = Math.floor(code / f);
    code -= d * f;
    cp[i] = avail.splice(d, 1)[0];
  }
  return cp;
}
// UD-edge permutation (phase 2 only, slice == 0): Lehmer code of the 8 UD
// pieces in UD-slot order [UR,UF,UL,UB,DR,DF,DL,DB].
function udPermOf(ep) {
  const seq = [];
  for (let e = 0; e < 8; e++) seq.push(ep[e]);
  let code = 0;
  for (let i = 0; i < 8; i++) {
    let cnt = 0;
    for (let j = i + 1; j < 8; j++) if (seq[j] < seq[i]) cnt++;
    code += cnt * FACT[7 - i];
  }
  return code;
}
function udPermArrayOf(code) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  const seq = new Array(8);
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const d = Math.floor(code / f);
    code -= d * f;
    seq[i] = avail.splice(d, 1)[0];
  }
  return seq;
}
// Slice-edge permutation (phase 2 only, slice == 0): Lehmer code of the 4
// slice pieces in slice-slot order [FR,FL,BL,BR], values 0..3 (piece - 8).
function slicePermOf(ep) {
  const seq = [];
  for (let e = 8; e < 12; e++) seq.push(ep[e] - 8);
  let code = 0;
  for (let i = 0; i < 4; i++) {
    let cnt = 0;
    for (let j = i + 1; j < 4; j++) if (seq[j] < seq[i]) cnt++;
    code += cnt * FACT[3 - i];
  }
  return code;
}
function slicePermArrayOf(code) {
  const avail = [0, 1, 2, 3];
  const seq = new Array(4);
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const d = Math.floor(code / f);
    code -= d * f;
    seq[i] = avail.splice(d, 1)[0];
  }
  return seq;
}

// ---------------- Coordinate move tables (runtime-generated) ----------------
// twistMove[twist][m], flipMove[flip][m], sliceMove[slice][m], cpMove[cp][m]:
// flat Int32Array, index value*18 + m.
function buildCoordMoveTables() {
  const twistMove = new Int32Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = coOf(t);
    for (let m = 0; m < 18; m++) {
      const cm = cornerMove[m], cd = cornerDelta[m];
      const nco = new Array(8);
      for (let c = 0; c < 8; c++) nco[c] = (co[cm[c]] + cd[c]) % 3;
      twistMove[t * 18 + m] = twistOf(nco);
    }
  }
  const flipMove = new Int32Array(2048 * 18);
  for (let t = 0; t < 2048; t++) {
    const eo = eoOf(t);
    for (let m = 0; m < 18; m++) {
      const em = edgeMove[m], ed = edgeDelta[m];
      const neo = new Array(12);
      for (let e = 0; e < 12; e++) neo[e] = (eo[em[e]] + ed[e]) % 2;
      flipMove[t * 18 + m] = flipOf(neo);
    }
  }
  const sliceMove = new Int32Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const pos = slicePositions(s); // slots holding slice pieces
    for (let m = 0; m < 18; m++) {
      // slice pieces move: piece at slot x goes to invEdgeMove[m][x]
      const npos = pos.map((x) => invEdgeMove[m][x]).sort((a, b) => a - b);
      sliceMove[s * 18 + m] = 494 - (Cnk(npos[3], 4) + Cnk(npos[2], 3) + Cnk(npos[1], 2) + Cnk(npos[0], 1));
    }
  }
  const cpMove = new Int32Array(40320 * 18);
  for (let v = 0; v < 40320; v++) {
    const cp = cpArrayOf(v);
    for (let m = 0; m < 18; m++) {
      const cm = cornerMove[m];
      const ncp = new Array(8);
      for (let c = 0; c < 8; c++) ncp[c] = cp[cm[c]];
      cpMove[v * 18 + m] = cpOf(ncp);
    }
  }
  return { twistMove, flipMove, sliceMove, cpMove };
}
// Phase-2 move tables for udPerm / slicePerm (10 phase-2 moves only).
// udPermMove[ep][k], slicePermMove[sp][k], k = index into P2_MOVES.
function buildP2MoveTables() {
  const udPermMove = new Int32Array(40320 * 10);
  for (let v = 0; v < 40320; v++) {
    const seq = udPermArrayOf(v); // pieces in UD slots 0..7
    for (let k = 0; k < 10; k++) {
      const m = P2_MOVES[k];
      const em = edgeMove[m];
      // new piece at UD slot e = old piece at em[e] (em[e] is a UD slot here)
      const nseq = new Array(8);
      for (let e = 0; e < 8; e++) nseq[e] = seq[em[e]];
      let code = 0;
      for (let i = 0; i < 8; i++) {
        let cnt = 0;
        for (let j = i + 1; j < 8; j++) if (nseq[j] < nseq[i]) cnt++;
        code += cnt * FACT[7 - i];
      }
      udPermMove[v * 10 + k] = code;
    }
  }
  const slicePermMove = new Int32Array(24 * 10);
  for (let v = 0; v < 24; v++) {
    const seq = slicePermArrayOf(v); // pieces-8 in slice slots 8..11
    for (let k = 0; k < 10; k++) {
      const m = P2_MOVES[k];
      const em = edgeMove[m];
      const nseq = new Array(4);
      for (let e = 0; e < 4; e++) nseq[e] = seq[em[8 + e] - 8];
      let code = 0;
      for (let i = 0; i < 4; i++) {
        let cnt = 0;
        for (let j = i + 1; j < 4; j++) if (nseq[j] < nseq[i]) cnt++;
        code += cnt * FACT[3 - i];
      }
      slicePermMove[v * 10 + k] = code;
    }
  }
  return { udPermMove, slicePermMove };
}

// ---------------- Pruning tables (BFS, runtime-generated) ----------------
// All tables are Int8Array distances (-1 = unvisited), built by BFS from the
// solved coordinate. A table value is the exact distance to solve that
// coordinate (ignoring the rest), hence an admissible lower bound.

// Generic BFS over a combined state index, with a move function.
// nextFn(s, k) -> next state index, or -1 to skip the move.
function bfsGeneric(size, numMoves, nextFn) {
  const dist = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0, tail = 0, maxD = 0;
  dist[0] = 0; queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s];
    for (let k = 0; k < numMoves; k++) {
      const ns = nextFn(s, k);
      if (ns >= 0 && dist[ns] < 0) { dist[ns] = d + 1; if (d + 1 > maxD) maxD = d + 1; queue[tail++] = ns; }
    }
  }
  return { dist, maxD };
}

// twistFlip: index twist*2048 + flip (4,479,936 states).
function buildTwistFlip(twistMove, flipMove) {
  const N = 2187 * 2048;
  const dist = new Int8Array(N).fill(-1);
  const queue = new Int32Array(N);
  let head = 0, tail = 0, maxD = 0;
  dist[0] = 0; queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s];
    const tw = (s / 2048) | 0, fl = s % 2048;
    const twBase = tw * 18, flBase = fl * 18;
    for (let m = 0; m < 18; m++) {
      const ns = twistMove[twBase + m] * 2048 + flipMove[flBase + m];
      if (dist[ns] < 0) { dist[ns] = d + 1; if (d + 1 > maxD) maxD = d + 1; queue[tail++] = ns; }
    }
  }
  return { dist, maxD };
}
// sliceTwist: index slice*2187 + twist (1,082,565 states).
function buildSliceTwist(sliceMove, twistMove) {
  const N = 495 * 2187;
  const dist = new Int8Array(N).fill(-1);
  const queue = new Int32Array(N);
  let head = 0, tail = 0, maxD = 0;
  dist[0] = 0; queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s];
    const sl = (s / 2187) | 0, tw = s % 2187;
    const slBase = sl * 18, twBase = tw * 18;
    for (let m = 0; m < 18; m++) {
      const ns = sliceMove[slBase + m] * 2187 + twistMove[twBase + m];
      if (dist[ns] < 0) { dist[ns] = d + 1; if (d + 1 > maxD) maxD = d + 1; queue[tail++] = ns; }
    }
  }
  return { dist, maxD };
}
// sliceFlip: index slice*2048 + flip (1,013,760 states).
function buildSliceFlip(sliceMove, flipMove) {
  const N = 495 * 2048;
  const dist = new Int8Array(N).fill(-1);
  const queue = new Int32Array(N);
  let head = 0, tail = 0, maxD = 0;
  dist[0] = 0; queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s];
    const sl = (s / 2048) | 0, fl = s % 2048;
    const slBase = sl * 18, flBase = fl * 18;
    for (let m = 0; m < 18; m++) {
      const ns = sliceMove[slBase + m] * 2048 + flipMove[flBase + m];
      if (dist[ns] < 0) { dist[ns] = d + 1; if (d + 1 > maxD) maxD = d + 1; queue[tail++] = ns; }
    }
  }
  return { dist, maxD };
}
// sliceCorner: index slice*40320 + cp (19,958,400 states). Biggest table.
function buildSliceCorner(sliceMove, cpMove) {
  const N = 495 * 40320;
  const dist = new Int8Array(N).fill(-1);
  const queue = new Int32Array(N);
  let head = 0, tail = 0, maxD = 0;
  dist[0] = 0; queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s];
    const sl = (s / 40320) | 0, cp = s % 40320;
    const slBase = sl * 18, cpBase = cp * 18;
    for (let m = 0; m < 18; m++) {
      const ns = sliceMove[slBase + m] * 40320 + cpMove[cpBase + m];
      if (dist[ns] < 0) { dist[ns] = d + 1; if (d + 1 > maxD) maxD = d + 1; queue[tail++] = ns; }
    }
  }
  return { dist, maxD };
}
// Phase-2 tables: BFS over the 10 phase-2 moves only. These give EXACT
// phase-2 distances for the sub-coordinates, which dominate the full-graph
// bounds (sliceCorner/sliceEdge at slice=0) inside phase 2.
function buildP2Tables(cpMove, udPermMove, slicePermMove) {
  // cpP2: corner permutation under P2 moves (40,320 states).
  const cpP2 = bfsGeneric(40320, 10, (s, k) => cpMove[s * 18 + P2_MOVES[k]]);
  // epP2: UD-edge permutation under P2 moves (40,320 states).
  const epP2 = bfsGeneric(40320, 10, (s, k) => udPermMove[s * 10 + k]);
  // spP2: slice-edge permutation under P2 moves (24 states).
  const spP2 = bfsGeneric(24, 10, (s, k) => slicePermMove[s * 10 + k]);
  // cpSpP2: (corner perm, slice perm) under P2 moves (967,680 states).
  const cpSpP2 = bfsGeneric(40320 * 24, 10, (s, k) => {
    const cp = (s / 24) | 0, sp = s % 24;
    return cpMove[cp * 18 + P2_MOVES[k]] * 24 + slicePermMove[sp * 10 + k];
  });
  // epSpP2: (UD-edge perm, slice perm) under P2 moves (967,680 states).
  const epSpP2 = bfsGeneric(40320 * 24, 10, (s, k) => {
    const ep = (s / 24) | 0, sp = s % 24;
    return udPermMove[ep * 10 + k] * 24 + slicePermMove[sp * 10 + k];
  });
  return { cpP2, epP2, spP2, cpSpP2, epSpP2 };
}

// Build every table. Returns an object with all tables + max depths.
function buildAllTables() {
  const cm = buildCoordMoveTables();
  const p2m = buildP2MoveTables();
  const twistFlip = buildTwistFlip(cm.twistMove, cm.flipMove);
  const sliceTwist = buildSliceTwist(cm.sliceMove, cm.twistMove);
  const sliceFlip = buildSliceFlip(cm.sliceMove, cm.flipMove);
  const sliceCorner = buildSliceCorner(cm.sliceMove, cm.cpMove);
  const p2 = buildP2Tables(cm.cpMove, p2m.udPermMove, p2m.slicePermMove);
  return {
    twistMove: cm.twistMove, flipMove: cm.flipMove, sliceMove: cm.sliceMove, cpMove: cm.cpMove,
    udPermMove: p2m.udPermMove, slicePermMove: p2m.slicePermMove,
    twistFlip, sliceTwist, sliceFlip, sliceCorner, p2,
  };
}

// ---------------- Rotations (cube orientations, via conjugation) ----------------
// A rotation R of the cube permutes facelets (rho) and faces (gamma).
// Relabelling (conjugation): newStr[p] = gamma(oldStr[rho^-1(p)]), which fixes
// the solved string. A move of face f in the relabelled frame maps back to
// face gamma^-1(f) (same turn direction).
function makeRotation(rotFn) {
  const rho = new Array(54), rhoInv = new Array(54);
  for (let i = 0; i < 54; i++) {
    const pos = rotFn(FPOS[i]), nor = rotFn(FNORM[i]);
    rho[i] = faceletIndexAt(pos, nor);
  }
  for (let i = 0; i < 54; i++) rhoInv[rho[i]] = i;
  // gamma: face f (normal n_f) goes to the face with normal rotFn(n_f).
  const normals = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
  const gamma = new Array(6), gammaInv = new Array(6);
  for (let f = 0; f < 6; f++) {
    const rn = rotFn(normals[f]);
    for (let g = 0; g < 6; g++) {
      if (normals[g][0] === rn[0] && normals[g][1] === rn[1] && normals[g][2] === rn[2]) gamma[f] = g;
    }
  }
  for (let f = 0; f < 6; f++) gammaInv[gamma[f]] = f;
  return { rho, rhoInv, gamma, gammaInv };
}
function rotX180(p) { return [p[0], -p[1], -p[2]]; }
function rotY180(p) { return [-p[0], p[1], -p[2]]; }
function rotZ180(p) { return [-p[0], -p[1], p[2]]; }
// The 6 orientations: which face is up (identity, U->F, U->R, U->D, U->B, U->L).
const ORIENTATIONS = [
  makeRotation((p) => p),
  makeRotation(rotXp), // +90 about X: U -> F
  makeRotation(rotZm), // -90 about Z: U -> R
  makeRotation(rotX180), // 180 about X: U -> D
  makeRotation(rotXm), // -90 about X: U -> B
  makeRotation(rotZp), // +90 about Z: U -> L
];
function relabelFacelets(str, rot) {
  const out = new Array(54);
  for (let p = 0; p < 54; p++) {
    const c = str[rot.rhoInv[p]];
    const f = FACE_LETTER.indexOf(c);
    out[p] = FACE_LETTER[rot.gamma[f]];
  }
  return out.join("");
}
function mapBackMove(m, rot) {
  return moveIndex(rot.gammaInv[MOVE_FACE[m]], MOVE_TURN[m]);
}
function mapBackMoves(moves, rot) { return moves.map((m) => mapBackMove(m, rot)); }

// ---------------- Search ----------------
// Shared node counter (deterministic budgets, never the clock).
function makeCounter(limit) { return { n: 0, limit }; }

// Phase-1 heuristic: max of the three pairwise pruning tables.
function h1(twist, flip, slice, T) {
  const a = T.twistFlip.dist[twist * 2048 + flip];
  const b = T.sliceTwist.dist[slice * 2187 + twist];
  const c = T.sliceFlip.dist[slice * 2048 + flip];
  let m = a; if (b > m) m = b; if (c > m) m = c;
  return m;
}
// Phase-2 heuristic: max of the phase-2-exact tables and the full-graph
// sliceCorner bound. (The P2-exact tables dominate sliceCorner at slice=0,
// but the max is cheap and safe.)
function h2(cp, ep, sp, T) {
  const p2 = T.p2;
  let m = p2.cpP2.dist[cp];
  const v = p2.epP2.dist[ep]; if (v > m) m = v;
  const w = p2.spP2.dist[sp]; if (w > m) m = w;
  const x = p2.cpSpP2.dist[cp * 24 + sp]; if (x > m) m = x;
  const y = p2.epSpP2.dist[ep * 24 + sp]; if (y > m) m = y;
  const z = T.sliceCorner.dist[cp]; if (z > m) m = z; // slice == 0 here
  return m;
}

// Phase-2 IDA*: solve the G1 state (cp, ep, sp) within `bound` moves.
// Returns the move list (phase-2 move indices) or null. Iterative deepening:
// the first solution found is the shortest for this endpoint.
function phase2Search(cp0, ep0, sp0, bound, T, ctr) {
  const h0 = h2(cp0, ep0, sp0, T);
  if (h0 > bound) return null;
  const path = [];
  for (let limit = h0; limit <= bound; limit++) {
    const res = phase2DFS(cp0, ep0, sp0, 0, limit, -1, path, T, ctr);
    if (ctr.aborted) return null;
    if (res) return res;
  }
  return null;
}
function phase2DFS(cp, ep, sp, depth, limit, prevFace, path, T, ctr) {
  if (++ctr.n > ctr.limit) { ctr.aborted = true; return null; }
  if (cp === 0 && ep === 0 && sp === 0) return path.slice();
  if (depth === limit) return null;
  const h = h2(cp, ep, sp, T);
  if (depth + h > limit) return null;
  const cm = T.cpMove, em = T.udPermMove, sm = T.slicePermMove;
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    const f = MOVE_FACE[m];
    if (f === prevFace) continue;
    if (OPP[f] === prevFace && f < prevFace) continue;
    const ncp = cm[cp * 18 + m];
    const nep = em[ep * 10 + k];
    const nsp = sm[sp * 10 + k];
    path.push(m);
    const res = phase2DFS(ncp, nep, nsp, depth + 1, limit, f, path, T, ctr);
    path.pop();
    if (res) return res;
    if (ctr.aborted) return null;
  }
  return null;
}

// Phase-1 DFS (one depth limit). Enumerates phase-1 endpoints; at each
// endpoint it attempts phase 2. `onSolution` is called with (path, depth).
function phase1DFS(twist, flip, slice, depth, limit, prevFace, path, T, ctr, onSolution) {
  if (++ctr.n > ctr.limit) { ctr.aborted = true; return; }
  if (twist === 0 && flip === 0 && slice === 0 && depth > 0) {
    onSolution(path.slice(), depth);
    if (ctr.aborted) return;
    // Continue deeper: longer phase-1 prefixes can still give shorter totals.
  }
  if (depth === limit) return;
  const h = h1(twist, flip, slice, T);
  if (depth + h > limit) return;
  const tm = T.twistMove, fm = T.flipMove, sm = T.sliceMove;
  for (let m = 0; m < 18; m++) {
    const f = MOVE_FACE[m];
    if (f === prevFace) continue;
    if (OPP[f] === prevFace && f < prevFace) continue;
    const ntw = tm[twist * 18 + m];
    const nfl = fm[flip * 18 + m];
    const nsl = sm[slice * 18 + m];
    path.push(m);
    phase1DFS(ntw, nfl, nsl, depth + 1, limit, f, path, T, ctr, onSolution);
    path.pop();
    if (ctr.aborted) return;
  }
}

// Two-phase solve of one cubie state (single orientation frame).
// Returns { moves, len } or null. `bestLen` caps the search (only strictly
// shorter totals are accepted). `maxP1` = max phase-1 depth (12 or 13).
function solveTwoPhaseFrame(state, T, ctr, bestLen, maxP1, p2NodeCap) {
  const twist = twistOf(state.co), flip = flipOf(state.eo), slice = sliceOf(state.ep);
  let best = null;
  let bestLocal = bestLen;
  const h0 = h1(twist, flip, slice, T);
  // Already in G1: phase-1 length 0.
  const onSolution = (path, depth) => {
    if (depth >= bestLocal) return;
    const end = applyMovesToState(state, path);
    const cp = cpOf(end.cp), ep = udPermOf(end.ep), sp = slicePermOf(end.ep);
    const bound = bestLocal - depth - 1;
    if (bound < 0) return;
    const savedLimit = ctr.limit;
    // Cap the phase-2 spend per endpoint so one bad endpoint cannot eat the
    // whole budget; the global counter still bounds the total.
    const sub = { n: 0, limit: p2NodeCap, aborted: false };
    const p2 = phase2Search(cp, ep, sp, bound, T, sub);
    ctr.n += sub.n;
    if (ctr.n > savedLimit) { ctr.aborted = true; return; }
    if (p2) {
      const total = depth + p2.length;
      if (total < bestLocal) {
        bestLocal = total;
        best = { moves: path.concat(p2), len: total };
      }
    }
  };
  if (twist === 0 && flip === 0 && slice === 0) onSolution([], 0);
  if (ctr.aborted) return best;
  for (let L = Math.max(h0, 1); L <= maxP1; L++) {
    if (ctr.aborted) break;
    if (L >= bestLocal) break; // phase-1 alone already too long
    phase1DFS(twist, flip, slice, 0, L, -1, [], T, ctr, onSolution);
  }
  return best;
}

// Two-phase solve across all 6 orientations. Budgets are per-orientation node
// counts. Returns { moves, len } in the ORIGINAL frame, or null.
function solveTwoPhase(state, T, budgets, maxP1, p2NodeCap) {
  const str = serializeState(state);
  let best = null;
  let bestLen = Infinity;
  for (let o = 0; o < 6; o++) {
    const rot = ORIENTATIONS[o];
    const rstr = relabelFacelets(str, rot);
    const rstate = parseFacelets(rstr);
    const ctr = makeCounter(budgets[o]);
    const res = solveTwoPhaseFrame(rstate, T, ctr, bestLen, maxP1, p2NodeCap);
    if (res) {
      const mapped = mapBackMoves(res.moves, rot);
      if (res.len < bestLen) { bestLen = res.len; best = { moves: mapped, len: res.len }; }
    }
  }
  return best;
}

// ---------------- Optimal-finish IDA* (the V3 addition) ----------------
// Single-phase IDA* search for a solution strictly shorter than the
// two-phase result, driven by the pattern-database heuristic
//   hF = max(twistFlip, sliceTwist, sliceFlip, sliceCorner)
// (each table is an exact distance for its coordinate, hence admissible).
// Moves are ordered best-first by h(child); a transposition table prunes
// states already reached at an equal-or-shallower depth. Any solution found
// is verified by replay before it is accepted (see solveCube).
function hFinish(twist, flip, slice, cp, T) {
  let m = T.twistFlip.dist[twist * 2048 + flip];
  const b = T.sliceTwist.dist[slice * 2187 + twist]; if (b > m) m = b;
  const c = T.sliceFlip.dist[slice * 2048 + flip]; if (c > m) m = c;
  const d = T.sliceCorner.dist[slice * 40320 + cp]; if (d > m) m = d;
  return m;
}
// Finish state: coordinates maintained incrementally + the edge array
// (needed for the solved check, since the coordinates alone do not pin the
// UD-edge permutation).
function finishDFS(twist, flip, slice, cp, ep, depth, target, prevFace, path, T, ctr, seen) {
  if (++ctr.n > ctr.limit) { ctr.aborted = true; return null; }
  if (twist === 0 && flip === 0 && slice === 0 && cp === 0) {
    let id = true;
    for (let e = 0; e < 12; e++) if (ep[e] !== e) { id = false; break; }
    if (id) return path.slice();
  }
  if (depth === target) return null;
  const h = hFinish(twist, flip, slice, cp, T);
  if (depth + h > target) return null;
  // Transposition pruning: skip states reached before at <= depth.
  let epHash = 0;
  for (let e = 0; e < 12; e++) epHash = (epHash * 13 + ep[e] + 1) % 1000003;
  const key = twist + "," + flip + "," + slice + "," + cp + "," + epHash;
  const prev = seen.get(key);
  if (prev !== undefined && prev <= depth) return null;
  seen.set(key, depth);
  // Order the 18 moves best-first by h(child).
  const tm = T.twistMove, fm = T.flipMove, sm = T.sliceMove, cm = T.cpMove;
  const order = [];
  for (let m = 0; m < 18; m++) {
    const f = MOVE_FACE[m];
    if (f === prevFace) continue;
    if (OPP[f] === prevFace && f < prevFace) continue;
    const ntw = tm[twist * 18 + m];
    const nfl = fm[flip * 18 + m];
    const nsl = sm[slice * 18 + m];
    const ncp = cm[cp * 18 + m];
    order.push([hFinish(ntw, nfl, nsl, ncp, T), m, ntw, nfl, nsl, ncp]);
  }
  order.sort((a, b) => a[0] - b[0]);
  for (const entry of order) {
    const m = entry[1];
    const ntw = entry[2], nfl = entry[3], nsl = entry[4], ncp = entry[5];
    const em = edgeMove[m];
    const nep = new Array(12);
    for (let e = 0; e < 12; e++) nep[e] = ep[em[e]];
    path.push(m);
    const res = finishDFS(ntw, nfl, nsl, ncp, nep, depth + 1, target, MOVE_FACE[m], path, T, ctr, seen);
    path.pop();
    if (res) return res;
    if (ctr.aborted) return null;
  }
  return null;
}
// Try to shorten `bestMoves` for `state` by searching for solutions of
// length bestLen-1, bestLen-2, ... while the node budget lasts.
// Returns the best verified move list found (never longer than bestMoves).
function finishImprove(state, bestMoves, T, nodeBudget) {
  let best = bestMoves;
  let bestLen = bestMoves.length;
  const ctr = makeCounter(nodeBudget);
  const seen = new Map();
  const twist = twistOf(state.co), flip = flipOf(state.eo), slice = sliceOf(state.ep), cp = cpOf(state.cp);
  while (bestLen > 1 && !ctr.aborted) {
    const target = bestLen - 1;
    ctr.limit = nodeBudget; // shared budget across the shortening rounds
    const res = finishDFS(twist, flip, slice, cp, state.ep.slice(), 0, target, -1, [], T, ctr, seen);
    if (ctr.aborted || !res) break;
    // Verify by replay before accepting.
    const solved = applyMovesToState(state, res);
    if (!isSolved(solved)) break; // heuristic bug: never accept unverified
    best = res;
    bestLen = res.length;
  }
  return { moves: best, len: bestLen, nodesUsed: ctr.n, aborted: ctr.aborted };
}

// ---------------- Driver ----------------
// Production configuration (tuned by the experiments in the build log).
// E1 budgets reproduce V2's verified 697,332 exactly; depth 13 (E3),
// bigger budgets (E5), reweighting (E6) and a 5x phase-2 cap all measured
// identical, so the balanced E1 budgets are kept for robustness on the
// unseen final set. The optimal-finish IDA* (E4) found nothing in 5M
// nodes/cube and cost +21 s, so it is disabled (0 nodes) — the code stays
// in place, measured, with the result documented in the build log.
const CONFIG = {
  budgets: [10000000, 10000000, 10000000, 6000000, 6000000, 6000000], // per orientation
  maxP1: 12,
  p2NodeCap: 200000,
  finishNodesPerCube: 0,
};

function solveCube(state, T, cfg) {
  const two = solveTwoPhase(state, T, cfg.budgets, cfg.maxP1, cfg.p2NodeCap);
  if (!two) return null;
  // Verify the two-phase solution by replay; never emit an unverified one.
  if (!isSolved(applyMovesToState(state, two.moves))) return null;
  const fin = finishImprove(state, two.moves, T, cfg.finishNodesPerCube);
  if (fin.len < two.len && isSolved(applyMovesToState(state, fin.moves))) {
    return { moves: fin.moves, len: fin.len, twoLen: two.len, finishNodes: fin.nodesUsed };
  }
  return { moves: two.moves, len: two.len, twoLen: two.len, finishNodes: fin.nodesUsed };
}

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR || "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  const ids = fs.readdirSync(inputDir).filter((n) => /^i\d+$/.test(n)).sort();
  const T = buildAllTables();
  for (const id of ids) {
    const str = fs.readFileSync(path.join(inputDir, id, "cube.txt"), "utf8").trim();
    const state = parseFacelets(str);
    const res = solveCube(state, T, CONFIG);
    const outDir = path.join(outputDir, id);
    fs.mkdirSync(outDir, { recursive: true });
    const text = res ? res.moves.map((m) => MOVE_NAME[m]).join(" ") : "";
    fs.writeFileSync(path.join(outDir, "solution.txt"), text + (text ? "\n" : ""));
  }
}

// Run the driver only when executed directly (not when imported by tests).
const isMain = process.argv[1] && (process.argv[1].endsWith("main.ts") || process.argv[1].endsWith("main.js"));
if (isMain) main();

export {
  parseFacelets, serializeState, solvedState, cloneState, applyMoveToState,
  applyMovesToState, isSolved, twistOf, coOf, flipOf, eoOf, sliceOf,
  slicePositions, cpOf, cpArrayOf, udPermOf, udPermArrayOf,
  slicePermOf, slicePermArrayOf, buildAllTables, solveTwoPhase, solveTwoPhaseFrame,
  finishImprove, solveCube, CONFIG, MOVE_NAME, MOVE_FACE, MOVE_TURN,
  FACELET_PERM, cornerMove, cornerDelta, edgeMove, edgeDelta,
  CORNER_TRIPLE, EDGE_PAIR, ORIENTATIONS, relabelFacelets, mapBackMoves,
  h1, h2, hFinish,
};
