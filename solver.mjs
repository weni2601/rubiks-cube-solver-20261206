// Rubik's Cube solver V4 — fresh implementation.
// Design: Kociemba two-phase search (phase 1 to the <U,D,R2,L2,F2,B2>
// subgroup, phase 2 inside it), all move/pruning tables generated at
// runtime from a 3D geometric cubie model. The V4 lever over a plain
// two-phase solver is search diversity: the same cube is searched in
// 6 orientations (choice of up axis, by conjugation) and as its inverse
// cube, sharing one best-length bound, with node budgets (never clocks)
// so output is deterministic.
//
// Axes: 0=x (R+), 1=y (U+), 2=z (F+).
// Faces: 0=U 1=R 2=F 3=D 4=L 5=B. Move index = face*3 + (power-1),
// power 1=clockwise, 2=half, 3=counter-clockwise (seen from outside).

export const FACE_AXIS = [1, 0, 2, 1, 0, 2];
export const FACE_SIGN = [1, 1, 1, -1, -1, -1];
export const FACE_LETTER = "URFDLB";
const AXIS_FACE = [ // [axis][sign>0?1:0] -> face
  [4, 1], // x: L,R
  [3, 0], // y: D,U
  [5, 2], // z: B,F
];

export const CORNER_POS = [
  [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1],
];
// Slice edges first (indices 0..3), then UD edges (4..11).
export const EDGE_POS = [
  [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1],
  [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1],
  [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1],
];
const cornerIndexByPos = new Map(CORNER_POS.map((p, i) => [p.join(","), i]));
const edgeIndexByPos = new Map(EDGE_POS.map((p, i) => [p.join(","), i]));

// Rotate integer vector about +axis by q quarter turns (right-hand rule).
function rotVec(v, axis, q) {
  q = ((q % 4) + 4) % 4;
  let [x, y, z] = v;
  for (let i = 0; i < q; i++) {
    if (axis === 0) { const t = y; y = -z; z = t; }
    else if (axis === 1) { const t = x; x = z; z = -t; }
    else { const t = x; x = -y; y = t; }
  }
  return [x, y, z];
}
// Rotation applied by a face move to vectors in its layer.
function moveRotation(face, power) {
  // Clockwise seen from outside = -90 deg about the outward normal.
  return { axis: FACE_AXIS[face], q: -FACE_SIGN[face] * power };
}
function inLayer(pos, face) {
  return pos[FACE_AXIS[face]] === FACE_SIGN[face];
}

// Precomputed per-move cubie transitions.
// cornerDest[move][pos], cornerAxisTrans[move][pos][axis] -> new primary axis
// edgeDest[move][pos], edgeEoTrans[move][pos][eo] -> new eo
const cornerDest = [], cornerAxisTrans = [], edgeDest = [], edgeEoTrans = [];
function edgeRefAxis(posIdx) { return posIdx < 4 ? 2 : 1; }
function edgeOtherAxis(posIdx) {
  const p = EDGE_POS[posIdx];
  for (let a = 0; a < 3; a++) if (p[a] !== 0 && a !== edgeRefAxis(posIdx)) return a;
  throw new Error("edge axis");
}
for (let face = 0; face < 6; face++) {
  for (let power = 1; power <= 3; power++) {
    const { axis, q } = moveRotation(face, power);
    const cd = [], cat = [], ed = [], eet = [];
    for (let i = 0; i < 8; i++) {
      const p = CORNER_POS[i];
      const np = inLayer(p, face) ? rotVec(p, axis, q) : p;
      cd.push(cornerIndexByPos.get(np.join(",")));
      const trans = [];
      for (let a = 0; a < 3; a++) {
        const dir = [0, 0, 0]; dir[a] = p[a];
        const nd = inLayer(p, face) ? rotVec(dir, axis, q) : dir;
        trans.push(nd.findIndex((c) => c !== 0));
      }
      cat.push(trans);
    }
    for (let i = 0; i < 12; i++) {
      const p = EDGE_POS[i];
      const np = inLayer(p, face) ? rotVec(p, axis, q) : p;
      const dest = edgeIndexByPos.get(np.join(","));
      ed.push(dest);
      const trans = [];
      for (let eo = 0; eo < 2; eo++) {
        const pa = eo === 0 ? edgeRefAxis(i) : edgeOtherAxis(i);
        const dir = [0, 0, 0]; dir[pa] = p[pa];
        const nd = inLayer(p, face) ? rotVec(dir, axis, q) : dir;
        const na = nd.findIndex((c) => c !== 0);
        trans.push(na === edgeRefAxis(dest) ? 0 : 1);
      }
      eet.push(trans);
    }
    cornerDest.push(cd); cornerAxisTrans.push(cat);
    edgeDest.push(ed); edgeEoTrans.push(eet);
  }
}

export function solvedState() {
  return {
    cp: Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Int8Array(8).fill(1), // primary sticker axis (1=y when solved)
    ep: Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Int8Array(12),
  };
}
export function applyMove(st, move) {
  const out = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
  for (let i = 0; i < 8; i++) {
    const d = cornerDest[move][i];
    out.cp[d] = st.cp[i];
    out.co[d] = cornerAxisTrans[move][i][st.co[i]];
  }
  for (let i = 0; i < 12; i++) {
    const d = edgeDest[move][i];
    out.ep[d] = st.ep[i];
    out.eo[d] = edgeEoTrans[move][i][st.eo[i]];
  }
  return out;
}
export function applyMoves(st, moves) {
  let s = st;
  for (const m of moves) s = applyMove(s, m);
  return s;
}
export function isSolved(st) {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 1) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}
export function moveName(m) {
  const p = (m % 3) + 1;
  return FACE_LETTER[(m / 3) | 0] + (p === 2 ? "2" : p === 3 ? "'" : "");
}
export function parseMoveName(tok) {
  const face = FACE_LETTER.indexOf(tok[0]);
  const power = tok.length === 1 ? 1 : tok[1] === "2" ? 2 : 3;
  return face * 3 + power - 1;
}

// ---------- facelets ----------
// Slot order U,R,F,D,L,B, row-major viewed from outside each face.
const FACE_FRAME = [ // normal, right (col+), down (row+)
  [[0, 1, 0], [1, 0, 0], [0, 0, 1]],   // U
  [[1, 0, 0], [0, 0, -1], [0, -1, 0]], // R
  [[0, 0, 1], [1, 0, 0], [0, -1, 0]],  // F
  [[0, -1, 0], [1, 0, 0], [0, 0, -1]], // D
  [[-1, 0, 0], [0, 0, 1], [0, -1, 0]], // L
  [[0, 0, -1], [-1, 0, 0], [0, -1, 0]],// B
];
export const SLOTS = [];
for (let f = 0; f < 6; f++) {
  const [n, r, d] = FACE_FRAME[f];
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
    const pos = [0, 1, 2].map((a) => n[a] + r[a] * (col - 1) + d[a] * (row - 1));
    SLOTS.push({ pos, normal: n, face: f });
  }
}
const slotIndex = new Map(SLOTS.map((s, i) => [s.pos.join(",") + "|" + s.normal.join(","), i]));
const COLOR_AXIS_SIGN = { U: [1, 1], D: [1, -1], R: [0, 1], L: [0, -1], F: [2, 1], B: [2, -1] };

export function parseFacelets(str) {
  if (str.length !== 54) throw new Error("facelet length " + str.length);
  const colorAt = new Map();
  for (let i = 0; i < 54; i++) {
    const s = SLOTS[i];
    colorAt.set(s.pos.join(",") + "|" + s.normal.join(","), str[i]);
  }
  const st = solvedState();
  for (let i = 0; i < 8; i++) {
    const p = CORNER_POS[i];
    const cubie = [0, 0, 0];
    let primaryAxis = -1;
    for (let a = 0; a < 3; a++) {
      const normal = [0, 0, 0]; normal[a] = p[a];
      const col = colorAt.get(p.join(",") + "|" + normal.join(","));
      const [ca, cs] = COLOR_AXIS_SIGN[col];
      cubie[ca] = cs;
      if (col === "U" || col === "D") primaryAxis = a;
    }
    const ci = cornerIndexByPos.get(cubie.join(","));
    if (ci === undefined || primaryAxis < 0) throw new Error("bad corner " + i);
    st.cp[i] = ci; st.co[i] = primaryAxis;
  }
  for (let i = 0; i < 12; i++) {
    const p = EDGE_POS[i];
    const cubie = [0, 0, 0];
    const slotColors = [];
    for (let a = 0; a < 3; a++) {
      if (p[a] === 0) continue;
      const normal = [0, 0, 0]; normal[a] = p[a];
      const col = colorAt.get(p.join(",") + "|" + normal.join(","));
      const [ca, cs] = COLOR_AXIS_SIGN[col];
      cubie[ca] = cs;
      slotColors.push([a, col]);
    }
    const ei = edgeIndexByPos.get(cubie.join(","));
    if (ei === undefined) throw new Error("bad edge " + i);
    st.ep[i] = ei;
    const primaryColors = ei < 4 ? "FB" : "UD";
    const prim = slotColors.find(([, c]) => primaryColors.includes(c));
    if (!prim) throw new Error("bad edge primary " + i);
    st.eo[i] = prim[0] === edgeRefAxis(i) ? 0 : 1;
  }
  // validate permutations
  if (new Set(st.cp).size !== 8 || new Set(st.ep).size !== 12) throw new Error("duplicate cubie");
  return st;
}

// All 24 rotations as vector transforms (axis perm + signs, det +1).
export const ROTATIONS = [];
for (let px = 0; px < 3; px++) for (let py = 0; py < 3; py++) for (let pz = 0; pz < 3; pz++) {
  if (new Set([px, py, pz]).size !== 3) continue;
  for (let sx = -1; sx <= 1; sx += 2) for (let sy = -1; sy <= 1; sy += 2) for (let sz = -1; sz <= 1; sz += 2) {
    // image of basis: ex -> sx*e_px etc. det = sign(perm)*sx*sy*sz
    const perm = [px, py, pz];
    let inv = 0;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (perm[i] > perm[j]) inv++;
    const det = (inv % 2 === 0 ? 1 : -1) * sx * sy * sz;
    if (det !== 1) continue;
    const img = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    img[0][px] = sx; img[1][py] = sy; img[2][pz] = sz;
    ROTATIONS.push((v) => [0, 1, 2].map((a) => v[0] * img[0][a] + v[1] * img[1][a] + v[2] * img[2][a]));
  }
}
function rotationInverse(R) {
  return ROTATIONS.find((S) => {
    const e = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    return e.every((v) => S(R(v)).join(",") === v.join(","));
  });
}

export function stateToFacelets(st) {
  const out = new Array(54);
  // corner colours by axis at each position
  const cornerColorByAxis = [];
  for (let i = 0; i < 8; i++) {
    const cubiePos = CORNER_POS[st.cp[i]];
    const primarySolvedDir = [0, cubiePos[1], 0];
    const primaryDir = [0, 0, 0]; primaryDir[st.co[i]] = CORNER_POS[i][st.co[i]];
    const R = ROTATIONS.find((rot) =>
      rot(cubiePos).join(",") === CORNER_POS[i].join(",") &&
      rot(primarySolvedDir).join(",") === primaryDir.join(","));
    if (!R) throw new Error("corner rotation not found");
    const byAxis = [null, null, null];
    for (let a = 0; a < 3; a++) {
      const solvedDir = [0, 0, 0]; solvedDir[a] = cubiePos[a];
      const dir = R(solvedDir);
      const axis = dir.findIndex((c) => c !== 0);
      byAxis[axis] = FACE_LETTER[AXIS_FACE[a][cubiePos[a] > 0 ? 1 : 0]];
    }
    cornerColorByAxis.push(byAxis);
  }
  const edgeColorByAxis = [];
  for (let i = 0; i < 12; i++) {
    const cubiePos = EDGE_POS[st.ep[i]];
    const primAxisSolved = st.ep[i] < 4 ? 2 : 1;
    const primColor = FACE_LETTER[AXIS_FACE[primAxisSolved][cubiePos[primAxisSolved] > 0 ? 1 : 0]];
    const otherAxisSolved = [0, 1, 2].find((a) => cubiePos[a] !== 0 && a !== primAxisSolved);
    const otherColor = FACE_LETTER[AXIS_FACE[otherAxisSolved][cubiePos[otherAxisSolved] > 0 ? 1 : 0]];
    const primAxisHere = st.eo[i] === 0 ? edgeRefAxis(i) : edgeOtherAxis(i);
    const byAxis = [null, null, null];
    byAxis[primAxisHere] = primColor;
    byAxis[edgeOtherAxis(i) === primAxisHere ? edgeRefAxis(i) : edgeOtherAxis(i)] = otherColor;
    edgeColorByAxis.push(byAxis);
  }
  for (let i = 0; i < 54; i++) {
    const s = SLOTS[i];
    const zeros = s.pos.filter((c) => c === 0).length;
    if (zeros === 2) { out[i] = FACE_LETTER[s.face]; continue; }
    const axis = s.normal.findIndex((c) => c !== 0);
    if (zeros === 0) out[i] = cornerColorByAxis[cornerIndexByPos.get(s.pos.join(","))][axis];
    else out[i] = edgeColorByAxis[edgeIndexByPos.get(s.pos.join(","))][axis];
  }
  return out.join("");
}

// Inverse cube state (group inverse), via the facelet permutation.
export function inverseState(st) {
  const P = new Array(54); // P[solved slot] = current slot of that sticker
  const str = stateToFacelets(st);
  for (let i = 0; i < 54; i++) {
    const s = SLOTS[i];
    const zeros = s.pos.filter((c) => c === 0).length;
    let cubiePos;
    const color = str[i];
    if (zeros === 2) cubiePos = s.pos;
    else if (zeros === 0) cubiePos = CORNER_POS[st.cp[cornerIndexByPos.get(s.pos.join(","))]];
    else cubiePos = EDGE_POS[st.ep[edgeIndexByPos.get(s.pos.join(","))]];
    const [ca, cs] = COLOR_AXIS_SIGN[color];
    const normal = [0, 0, 0]; normal[ca] = cs;
    const solvedSlot = slotIndex.get(cubiePos.join(",") + "|" + normal.join(","));
    P[solvedSlot] = i;
  }
  const inv = new Array(54);
  for (let t = 0; t < 54; t++) inv[t] = FACE_LETTER[SLOTS[P[t]].face];
  return parseFacelets(inv.join(""));
}

// Conjugation by rotation R: relabelled cube whose UD axis is R^-1(y).
// Returns {state, mapBackFace} where a solution move face f in the
// relabelled frame corresponds to original face mapBackFace[f].
export function conjugateState(st, R) {
  const Rinv = rotationInverse(R);
  const str = stateToFacelets(st);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const s = SLOTS[i];
    const srcPos = Rinv(s.pos), srcNormal = Rinv(s.normal);
    const src = slotIndex.get(srcPos.join(",") + "|" + srcNormal.join(","));
    const [ca, cs] = COLOR_AXIS_SIGN[str[src]];
    const dir = [0, 0, 0]; dir[ca] = cs;
    const nd = R(dir);
    const na = nd.findIndex((c) => c !== 0);
    out[i] = FACE_LETTER[AXIS_FACE[na][nd[na] > 0 ? 1 : 0]];
  }
  const mapBackFace = [];
  for (let f = 0; f < 6; f++) {
    const dir = [0, 0, 0]; dir[FACE_AXIS[f]] = FACE_SIGN[f];
    const od = Rinv(dir);
    const oa = od.findIndex((c) => c !== 0);
    mapBackFace.push(AXIS_FACE[oa][od[oa] > 0 ? 1 : 0]);
  }
  return { state: parseFacelets(out.join("")), mapBackFace };
}
// 6 rotations, one per choice of which original face becomes "up".
export const ORIENTATION_ROTATIONS = (() => {
  const seen = new Map();
  for (const R of ROTATIONS) {
    const Rinv = rotationInverse(R);
    const up = Rinv([0, 1, 0]).join(",");
    if (!seen.has(up)) seen.set(up, R);
  }
  // identity first
  const list = [...seen.values()];
  list.sort((a, b) => {
    const ai = a([0, 1, 0]).join(",") === "0,1,0" ? 0 : 1;
    const bi = b([0, 1, 0]).join(",") === "0,1,0" ? 0 : 1;
    return ai - bi;
  });
  return list;
})();

// ---------- coordinates ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const COMB = [];
for (let n = 0; n <= 12; n++) { COMB.push([]); for (let k = 0; k <= 12; k++) COMB[n][k] = (k < 0 || k > n) ? 0 : (k === 0 || k === n) ? 1 : COMB[n - 1][k - 1] + COMB[n - 1][k]; }

// twist digit: index of primary axis in per-corner cyclic order starting at y.
const TWIST_ORDER = CORNER_POS.map((p) => (p[0] * p[1] * p[2] > 0 ? [1, 2, 0] : [1, 0, 2]));
export function twistCoord(st) {
  let c = 0;
  for (let i = 0; i < 7; i++) c = c * 3 + TWIST_ORDER[i].indexOf(st.co[i]);
  return c;
}
export function flipCoord(st) {
  let c = 0;
  for (let i = 0; i < 11; i++) c = c * 2 + st.eo[i];
  return c;
}
export function sliceCoord(st) {
  let c = 0, k = 0;
  for (let i = 0; i < 12; i++) if (st.ep[i] < 4) { c += COMB[i][k + 1]; k++; }
  return c;
}
function permCoord(arr) { // Lehmer
  const n = arr.length;
  let c = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) smaller++;
    c += smaller * FACT[n - 1 - i];
  }
  return c;
}
function permCoordArr(arr, offset, n, subtract) {
  let c = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    const v = arr[offset + i] - subtract;
    for (let j = i + 1; j < n; j++) if (arr[offset + j] - subtract < v) smaller++;
    c += smaller * FACT[n - 1 - i];
  }
  return c;
}
function permDecode(coord, n) {
  const avail = [...Array(n).keys()];
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = Math.floor(coord / f);
    coord -= idx * f;
    out.push(avail.splice(idx, 1)[0]);
  }
  return out;
}
export function cornerPermCoord(st) { return permCoord([...st.cp]); }
export function udEdgePermCoord(st) { return permCoord([...st.ep.slice(4)].map((e) => e - 4)); }
export function slicePermCoord(st) { return permCoord([...st.ep.slice(0, 4)]); }

function decodeTwist(c) {
  const st = solvedState();
  const digits = new Array(8);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { digits[i] = c % 3; c = Math.floor(c / 3); sum += digits[i]; }
  digits[7] = (3 - (sum % 3)) % 3;
  for (let i = 0; i < 8; i++) st.co[i] = TWIST_ORDER[i][digits[i]];
  return st;
}
function decodeFlip(c) {
  const st = solvedState();
  let sum = 0;
  for (let i = 10; i >= 0; i--) { st.eo[i] = c % 2; c = Math.floor(c / 2); sum += st.eo[i]; }
  st.eo[11] = sum % 2;
  return st;
}
function decodeSlice(c) {
  const st = solvedState();
  const positions = [];
  let k = 4;
  for (let i = 11; i >= 0 && k > 0; i--) {
    if (COMB[i][k] <= c) { c -= COMB[i][k]; positions.unshift(i); k--; }
  }
  const sliceSet = new Set(positions);
  let s = 0, u = 4;
  for (let i = 0; i < 12; i++) st.ep[i] = sliceSet.has(i) ? s++ : u++;
  return st;
}
function decodeCornerPerm(c) {
  const st = solvedState();
  st.cp = Int8Array.from(permDecode(c, 8));
  return st;
}
function decodeUdEdgePerm(c) {
  const st = solvedState();
  const p = permDecode(c, 8);
  for (let i = 0; i < 8; i++) st.ep[4 + i] = p[i] + 4;
  return st;
}
function decodeSlicePerm(c) {
  const st = solvedState();
  const p = permDecode(c, 4);
  for (let i = 0; i < 4; i++) st.ep[i] = p[i];
  return st;
}

export const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U,U2,U',D,D2,D',R2,F2,L2,B2
const PHASE2_SET = new Set(PHASE2_MOVES);

function buildMoveTable(size, decode, encode, movesOnly) {
  const table = new Int32Array(size * 18);
  for (let c = 0; c < size; c++) {
    const st = decode(c);
    for (let m = 0; m < 18; m++) {
      if (movesOnly && !movesOnly.has(m)) continue;
      table[c * 18 + m] = encode(applyMove(st, m));
    }
  }
  return table;
}

function buildPruning(sizeA, moveA, sizeB, moveB, moves) {
  const dist = new Int8Array(sizeA * sizeB).fill(-1);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  dist[0] = 0; queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const a = Math.floor(cur / sizeB), b = cur - a * sizeB;
    const d = dist[cur] + 1;
    const aBase = a * 18, bBase = b * 18;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const nxt = moveA[aBase + m] * sizeB + moveB[bBase + m];
      if (dist[nxt] === -1) { dist[nxt] = d; queue[tail++] = nxt; }
    }
  }
  return dist;
}

export let TABLES = null;
export function buildTables() {
  if (TABLES) return TABLES;
  const allMoves = [...Array(18).keys()];
  const twistMove = buildMoveTable(2187, decodeTwist, twistCoord);
  const flipMove = buildMoveTable(2048, decodeFlip, flipCoord);
  const sliceMove = buildMoveTable(495, decodeSlice, sliceCoord);
  const cpMove = buildMoveTable(40320, decodeCornerPerm, cornerPermCoord);
  const udMove = buildMoveTable(40320, decodeUdEdgePerm, udEdgePermCoord, PHASE2_SET);
  const spMove = buildMoveTable(24, decodeSlicePerm, slicePermCoord, PHASE2_SET);
  const pruneSliceTwist = buildPruning(495, sliceMove, 2187, twistMove, allMoves);
  const pruneSliceFlip = buildPruning(495, sliceMove, 2048, flipMove, allMoves);
  const pruneTwistFlip = buildPruning(2187, twistMove, 2048, flipMove, allMoves);
  const pruneCornerSlice = buildPruning(40320, cpMove, 24, spMove, PHASE2_MOVES);
  const pruneEdgeSlice = buildPruning(40320, udMove, 24, spMove, PHASE2_MOVES);
  // exact phase-2 corner distance with slice perm free (endpoint pre-filter)
  const cpDist = new Int8Array(40320);
  for (let cp = 0; cp < 40320; cp++) {
    let best = 99;
    for (let s = 0; s < 24; s++) best = Math.min(best, pruneCornerSlice[cp * 24 + s]);
    cpDist[cp] = best;
  }
  TABLES = { twistMove, flipMove, sliceMove, cpMove, udMove, spMove,
    pruneSliceTwist, pruneSliceFlip, pruneTwistFlip, pruneCornerSlice, pruneEdgeSlice, cpDist };
  return TABLES;
}

// ---------- search ----------
const FACE_ORDER = [0, 3, 1, 4, 2, 5];
function allowedMoves(prevFace, phase2Only) {
  const out = [];
  for (const f of FACE_ORDER) {
    if (f === prevFace) continue;
    if (prevFace >= 3 && f === prevFace - 3) continue; // canonical opposite order
    for (let p = 1; p <= 3; p++) {
      const m = f * 3 + p - 1;
      if (phase2Only && !PHASE2_SET.has(m)) continue;
      out.push(m);
    }
  }
  return Int8Array.from(out);
}
const ALLOWED1 = [], ALLOWED2 = [];
for (let pf = -1; pf < 6; pf++) { ALLOWED1.push(allowedMoves(pf, false)); ALLOWED2.push(allowedMoves(pf, true)); }

export function searchVariant(variantState, budget, best, opts, convertMoves) {
  const T = TABLES;
  const maxD1 = opts.maxPhase1Depth ?? 12;
  const phase2Cap = opts.phase2Cap ?? 200000;
  const useTwistFlip = opts.useTwistFlip ?? true;
  const trackCp = opts.trackCp ?? true;
  const stats = { nodes: 0, endpoints: 0, phase2Searches: 0, exhausted: false };
  const tw0 = twistCoord(variantState), fl0 = flipCoord(variantState);
  const sl0 = sliceCoord(variantState), cp0 = cornerPermCoord(variantState);
  const path1 = new Int8Array(16), path2 = new Int8Array(16);
  const scratch = {
    cpA: new Int8Array(8), coA: new Int8Array(8), epA: new Int8Array(12), eoA: new Int8Array(12),
    cpB: new Int8Array(8), coB: new Int8Array(8), epB: new Int8Array(12), eoB: new Int8Array(12),
  };
  let endpointNodes = 0, endpointCapped = false;

  function h1(tw, fl, sl, remaining) {
    let h = T.pruneSliceTwist[sl * 2187 + tw];
    if (h > remaining) return h;
    const h2v = T.pruneSliceFlip[sl * 2048 + fl];
    if (h2v > h) { h = h2v; if (h > remaining) return h; }
    if (useTwistFlip && remaining < 9) {
      const h3 = T.pruneTwistFlip[tw * 2048 + fl];
      if (h3 > h) h = h3;
    }
    return h;
  }

  function phase2Dfs(depth, bound, cp, ud, sp, prevFace) {
    stats.nodes++; endpointNodes++;
    if (stats.nodes > budget) { stats.exhausted = true; return false; }
    if (endpointNodes > phase2Cap) { endpointCapped = true; return false; }
    if (cp === 0 && ud === 0 && sp === 0) return depth === bound;
    const remaining = bound - depth;
    if (remaining === 0) return false;
    let h = T.pruneCornerSlice[cp * 24 + sp];
    const he = T.pruneEdgeSlice[ud * 24 + sp];
    if (he > h) h = he;
    if (h > remaining) return false;
    const allowed = ALLOWED2[prevFace + 1];
    const cpBase = cp * 18, udBase = ud * 18, spBase = sp * 18;
    for (let i = 0; i < allowed.length; i++) {
      const m = allowed[i];
      path2[depth] = m;
      if (phase2Dfs(depth + 1, bound, T.cpMove[cpBase + m], T.udMove[udBase + m], T.spMove[spBase + m], (m / 3) | 0)) return true;
      if (stats.exhausted || endpointCapped) return false;
    }
    return false;
  }

  function endpoint(depth1, cpTracked) {
    stats.endpoints++;
    if (trackCp && depth1 + T.cpDist[cpTracked] >= best.len) return;
    // reconstruct cubie state at endpoint into scratch buffers
    let cpA = scratch.cpA, coA = scratch.coA, epA = scratch.epA, eoA = scratch.eoA;
    let cpB = scratch.cpB, coB = scratch.coB, epB = scratch.epB, eoB = scratch.eoB;
    cpA.set(variantState.cp); coA.set(variantState.co);
    epA.set(variantState.ep); eoA.set(variantState.eo);
    for (let i = 0; i < depth1; i++) {
      const m = path1[i];
      const cd = cornerDest[m], cat = cornerAxisTrans[m];
      const ed = edgeDest[m], eet = edgeEoTrans[m];
      for (let j = 0; j < 8; j++) { const d = cd[j]; cpB[d] = cpA[j]; coB[d] = cat[j][coA[j]]; }
      for (let j = 0; j < 12; j++) { const d = ed[j]; epB[d] = epA[j]; eoB[d] = eet[j][eoA[j]]; }
      [cpA, cpB] = [cpB, cpA]; [coA, coB] = [coB, coA];
      [epA, epB] = [epB, epA]; [eoA, eoB] = [eoB, eoA];
    }
    const cp = trackCp ? cpTracked : permCoordArr(cpA, 0, 8, 0);
    if (!trackCp && depth1 + T.cpDist[cp] >= best.len) return;
    const ud = permCoordArr(epA, 4, 8, 4), sp = permCoordArr(epA, 0, 4, 0);
    let h = T.pruneCornerSlice[cp * 24 + sp];
    const he = T.pruneEdgeSlice[ud * 24 + sp];
    if (he > h) h = he;
    const maxBound2 = Math.min(12, best.len - depth1 - 1);
    if (h > maxBound2) return;
    stats.phase2Searches++;
    endpointNodes = 0; endpointCapped = false;
    for (let bound2 = h; bound2 <= maxBound2; bound2++) {
      if (phase2Dfs(0, bound2, cp, ud, sp, depth1 > 0 ? (path1[depth1 - 1] / 3) | 0 : -1)) {
        const moves = [];
        for (let i = 0; i < depth1; i++) moves.push(path1[i]);
        for (let i = 0; i < bound2; i++) moves.push(path2[i]);
        const total = depth1 + bound2;
        if (total < best.len) { best.len = total; best.moves = convertMoves(moves); }
        return;
      }
      if (stats.exhausted || endpointCapped) return;
      // bound may have tightened via other endpoints; recheck
      if (bound2 >= best.len - depth1 - 1) return;
    }
  }

  function phase1Dfs(depth, depth1, tw, fl, sl, cp, prevFace) {
    stats.nodes++;
    if (stats.nodes > budget) { stats.exhausted = true; return; }
    const remaining = depth1 - depth;
    if (h1(tw, fl, sl, remaining) > remaining) return;
    if (remaining === 0) {
      if (tw === 0 && fl === 0 && sl === 0) endpoint(depth1, cp);
      return;
    }
    const allowed = ALLOWED1[prevFace + 1];
    const twBase = tw * 18, flBase = fl * 18, slBase = sl * 18, cpBase = cp * 18;
    for (let i = 0; i < allowed.length; i++) {
      const m = allowed[i];
      path1[depth] = m;
      phase1Dfs(depth + 1, depth1, T.twistMove[twBase + m], T.flipMove[flBase + m],
        T.sliceMove[slBase + m], trackCp ? T.cpMove[cpBase + m] : 0, (m / 3) | 0);
      if (stats.exhausted) return;
    }
  }

  const hInit = h1(tw0, fl0, sl0, 8);
  for (let depth1 = hInit; depth1 <= maxD1; depth1++) {
    if (depth1 >= best.len) break;
    phase1Dfs(0, depth1, tw0, fl0, sl0, cp0, -1);
    if (stats.exhausted) break;
  }
  return stats;
}

// Variant spec: list of [orientationIndex, inverseFlag, budget]
export function solveCube(state, variantSpecs, opts = {}) {
  buildTables();
  const best = { len: opts.initialBest ?? 100, moves: null };
  const allStats = [];
  for (const [orientIdx, inv, budget] of variantSpecs) {
    if (best.len <= (opts.stopAt ?? 0)) break;
    const base = inv ? inverseState(state) : state;
    const { state: vState, mapBackFace } = conjugateState(base, ORIENTATION_ROTATIONS[orientIdx]);
    const convert = (moves) => {
      let mapped = moves.map((m) => mapBackFace[(m / 3) | 0] * 3 + (m % 3));
      if (inv) mapped = mapped.reverse().map((m) => ((m / 3) | 0) * 3 + (2 - (m % 3)));
      return mapped;
    };
    const stats = searchVariant(vState, budget, best, opts, convert);
    allStats.push({ orientIdx, inv, budget, ...stats, bestAfter: best.len });
  }
  return { moves: best.moves, len: best.len, stats: allStats };
}
