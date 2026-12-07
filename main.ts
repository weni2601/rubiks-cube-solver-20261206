// Rubik's Cube solver V4 entry point.
// Reads MAKEFUN_INPUT_DIR/<id>/cube.txt, writes
// MAKEFUN_OUTPUT_DIR/<id>/solution.txt. Node budgets only (no clocks),
// so two runs produce byte-identical output.
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildTables, parseFacelets, solveCube, applyMoves, isSolved, moveName } from "./solver.mjs";

const inputDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";

// 12 search variants: 6 orientations x {normal, inverse}, interleaved,
// sharing one best-length bound per cube. Budgets are node counts.
const BUDGETS = [4, 4, 4, 3, 2, 2].map((n) => n * 1000000);
const specs = [];
for (let o = 0; o < 6; o++) {
  specs.push([o, 0, BUDGETS[o]]);
  specs.push([o, 1, BUDGETS[o]]);
}

buildTables();
const ids = readdirSync(inputDir).sort();
for (const id of ids) {
  let cubeText;
  try {
    cubeText = readFileSync(join(inputDir, id, "cube.txt"), "utf8").trim();
  } catch {
    continue;
  }
  const state = parseFacelets(cubeText);
  const res = solveCube(state, specs, {});
  if (!res.moves || !isSolved(applyMoves(state, res.moves))) {
    throw new Error("no verified solution for " + id);
  }
  mkdirSync(join(outputDir, id), { recursive: true });
  writeFileSync(join(outputDir, id, "solution.txt"), res.moves.map(moveName).join(" ") + "\n");
}
