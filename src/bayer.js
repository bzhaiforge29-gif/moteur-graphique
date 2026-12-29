// Matrices de Bayer récursives et lecture normalisée.
// M_1 = [0] ; M_{2n} = [ 4M_n, 4M_n+2 ; 4M_n+3, 4M_n+1 ]
// Normalisation : (v + 0.5) / n² -> valeurs dans (0,1), moyenne exactement 0.5.

export function makeBayerMatrix(size) {
  if (!Number.isInteger(size) || size < 1 || (size & (size - 1)) !== 0) {
    throw new RangeError(`makeBayerMatrix : taille invalide (${size}), attendu une puissance de 2 >= 1`);
  }
  if (size === 1) return [[0]];
  const halfSize = size >> 1;
  const half = makeBayerMatrix(halfSize);
  const quadrant = [
    [0, 2],
    [3, 1],
  ];
  const out = [];
  for (let y = 0; y < size; y++) {
    const row = new Array(size);
    const qy = y < halfSize ? 0 : 1;
    const sy = y % halfSize;
    for (let x = 0; x < size; x++) {
      const qx = x < halfSize ? 0 : 1;
      row[x] = 4 * half[sy][x % halfSize] + quadrant[qy][qx];
    }
    out.push(row);
  }
  return out;
}

// Valeur normalisée du seuil de Bayer au pixel (x, y), indexée modulo la taille.
export function bayerAt(matrix, size, x, y) {
  const n = Number.isInteger(size) ? size : matrix.length;
  if (!matrix || matrix.length !== n) {
    throw new RangeError(`bayerAt : matrice absente ou de taille ${matrix && matrix.length} ≠ ${n}`);
  }
  const mx = ((Math.trunc(x) % n) + n) % n;
  const my = ((Math.trunc(y) % n) + n) % n;
  return (matrix[my][mx] + 0.5) / (n * n);
}

// Index de palette après dithering ordonné — même formule que la passe finale du shader
// (ALGORITHMES.md §3, k = 1.0) :
//   i = clamp(floor(t · (N−1) + (B − ½) · amount), 0, N−1)
// threshold ∈ (0,1) est la valeur renvoyée par bayerAt ; amount = ditherAmount.
// amount = 0 → postérisation franche ; amount = 1 → trame pleine. La moyenne spatiale de
// l'index vaut t · (N−1) − ½ : le demi-pas est le biais propre au floor.
export function ditherIndex(t, threshold, amount, count) {
  const n = Math.max(1, Math.trunc(count) || 1);
  if (n === 1) return 0;
  const tt = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  const B = Number.isFinite(threshold) ? threshold : 0.5;
  const amount01 = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : 0));
  const raw = Math.floor(tt * (n - 1) + (B - 0.5) * amount01);
  return Math.min(n - 1, Math.max(0, raw));
}
