import test from "node:test";
import assert from "node:assert/strict";

import { makeBayerMatrix, bayerAt } from "../src/bayer.js";
import { BAYER_SIZES } from "../src/params.js";

test("matrices de Bayer 2 et 4 conformes à la récursion M_2n", () => {
  assert.deepEqual(makeBayerMatrix(2), [
    [0, 2],
    [3, 1],
  ]);
  assert.deepEqual(makeBayerMatrix(4), [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
  ]);
  assert.deepEqual(makeBayerMatrix(1), [[0]]);
});

test("n² valeurs uniques 0..n²−1 pour n ∈ {2,4,8,16}", () => {
  for (const n of BAYER_SIZES) {
    const m = makeBayerMatrix(n);
    assert.equal(m.length, n, `n=${n} lignes`);
    const flat = [];
    for (let y = 0; y < n; y++) {
      assert.equal(m[y].length, n, `n=${n} colonnes ligne ${y}`);
      for (let x = 0; x < n; x++) {
        const v = m[y][x];
        assert.ok(Number.isInteger(v), `n=${n} (${x},${y}) entier`);
        assert.ok(v >= 0 && v < n * n, `n=${n} (${x},${y}) ∈ [0,${n * n - 1}]`);
        flat.push(v);
      }
    }
    assert.equal(new Set(flat).size, n * n, `n=${n} unicité`);
    assert.deepEqual([...flat].sort((a, b) => a - b), Array.from({ length: n * n }, (_, i) => i), `n=${n} bijection`);
  }
});

test("la taille 2n se déduit de la taille n", () => {
  for (const n of [2, 4, 8]) {
    const size = n * 2;
    const small = makeBayerMatrix(n);
    const big = makeBayerMatrix(size);
    const quadrant = [
      [0, 2],
      [3, 1],
    ];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const expected = 4 * small[y % n][x % n] + quadrant[y < n ? 0 : 1][x < n ? 0 : 1];
        assert.equal(big[y][x], expected, `n=${n} (${x},${y})`);
      }
    }
  }
});

test("bayerAt : valeurs normalisées (v+0.5)/n² dans (0,1), moyenne exactement 0.5", () => {
  for (const n of BAYER_SIZES) {
    const m = makeBayerMatrix(n);
    const values = [];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const v = bayerAt(m, n, x, y);
        assert.ok(v > 0 && v < 1, `n=${n} (${x},${y}) ∈ (0,1) — reçu ${v}`);
        values.push(v);
      }
    }
    assert.equal(new Set(values).size, n * n, `n=${n} valeurs uniques`);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    assert.ok(Math.abs(mean - 0.5) < 1e-12, `n=${n} moyenne ${mean}`);
    const min = Math.min(...values);
    const max = Math.max(...values);
    assert.ok(Math.abs(min - 0.5 / (n * n)) < 1e-12, `n=${n} min`);
    assert.ok(Math.abs(max - (n * n - 0.5) / (n * n)) < 1e-12, `n=${n} max`);
  }
  const m2 = makeBayerMatrix(2);
  assert.equal(bayerAt(m2, 2, 0, 0), 0.125);
  assert.equal(bayerAt(m2, 2, 1, 0), 0.625);
  assert.equal(bayerAt(m2, 2, 0, 1), 0.875);
  assert.equal(bayerAt(m2, 2, 1, 1), 0.375);
});

test("bayerAt est périodique modulo la taille", () => {
  for (const n of BAYER_SIZES) {
    const m = makeBayerMatrix(n);
    for (const [x, y] of [[0, 0], [1, 0], [3, 5], [n - 1, n - 1]]) {
      assert.equal(bayerAt(m, n, x + n, y), bayerAt(m, n, x, y), `n=${n} (${x},${y}) +n en x`);
      assert.equal(bayerAt(m, n, x, y + n), bayerAt(m, n, x, y), `n=${n} (${x},${y}) +n en y`);
      assert.equal(bayerAt(m, n, x + 3 * n, y + 2 * n), bayerAt(m, n, x, y), `n=${n} (${x},${y}) +kn`);
    }
    assert.equal(bayerAt(m, n, -1, 0), bayerAt(m, n, n - 1, 0), `n=${n} x négatif`);
    assert.equal(bayerAt(m, n, 0, -1), bayerAt(m, n, 0, n - 1), `n=${n} y négatif`);
  }
});

test("bayerAt sans size explicite utilise la taille de la matrice", () => {
  const m = makeBayerMatrix(8);
  assert.equal(bayerAt(m, undefined, 5, 2), bayerAt(m, 8, 5, 2));
});

test("taille invalide rejetée", () => {
  for (const bad of [0, 3, 5, 6, 12, -4, 2.5, "8", null]) {
    assert.throws(() => makeBayerMatrix(bad), RangeError, `taille ${bad}`);
  }
  assert.throws(() => bayerAt([[0, 2]], 4, 0, 0), RangeError);
});
