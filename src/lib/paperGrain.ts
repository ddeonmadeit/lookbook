/**
 * The paper of the Knots 3rd Space poster, in close-up: fine grain, clumps, a faint diagonal
 * weave, dust specks and the odd fibre. The browser draws it at the screen's own resolution, so
 * it's as sharp on a phone as on a big monitor, and there's nothing to download.
 *
 * The strength matches the poster's paper (measured from it: grain ≈ 8 levels either way at the
 * finest scale, about 0.5% dust specks). The soft lighting underneath (patches, creases) is a
 * separate image, src/assets/k3s/paper.webp.
 */

/**
 * RGBA pixels for a seamless square tile `size` device pixels across. Each pixel lightens
 * (warm cream) or darkens (near black) whatever's under it. `dpr` is the screen's pixel ratio:
 * fibres keep the same length on any screen, and at 1x the grain is a little gentler.
 */
export function paperGrainPixels(size: number, dpr: number, seed = 7): Uint8ClampedArray {
  const N = size & ~1; // even, for the half-resolution clumps
  const NN = N * N;
  let s = seed | 0 || 1;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  // Normal-distributed values, looked up rather than worked out per pixel.
  const G = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) G[i] = (rnd() + rnd() + rnd() + rnd() - 2) * 1.7320508;
  const k = dpr >= 2 ? 1 : 0.8;
  const d = new Float32Array(NN);

  // Fine grain, one value per pixel.
  const fine = 9.5 * k;
  for (let i = 0; i < NN; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    d[i] = G[s & 4095] * fine;
  }

  // Clumps: half-resolution noise, smoothly enlarged (wrapping round, so the tile is seamless).
  const M = N >> 1;
  const low = new Float32Array(M * M);
  for (let i = 0; i < M * M; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    low[i] = G[s & 4095];
  }
  const clump = 7 * k;
  for (let y = 0; y < N; y++) {
    const r0 = (y >> 1) * M;
    const r1 = ((y >> 1) + 1 === M ? 0 : (y >> 1) + 1) * M;
    const ty = (y & 1) * 0.5;
    const row = y * N;
    for (let x = 0; x < N; x++) {
      const x0 = x >> 1;
      const x1 = x0 + 1 === M ? 0 : x0 + 1;
      const tx = (x & 1) * 0.5;
      const top = low[r0 + x0] + (low[r0 + x1] - low[r0 + x0]) * tx;
      const bottom = low[r1 + x0] + (low[r1 + x1] - low[r1 + x0]) * tx;
      d[row + x] += (top + (bottom - top) * ty) * clump;
    }
  }

  // The weave: fresh noise smeared a few pixels along both diagonals. A running sum, row by row:
  // a pixel's diagonal sum is its upper neighbour's plus the pixel entering minus the one leaving.
  const w = new Float32Array(NN);
  for (let i = 0; i < NN; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    w[i] = G[s & 4095];
  }
  const run = Math.max(2, Math.round(2 * dpr));
  const gain = (3.2 * k) / (2 * run + 1);
  const wrap = (v: number) => ((v % N) + N) % N;
  for (const dir of [1, -1]) {
    let prev = new Float32Array(N);
    let cur = new Float32Array(N);
    for (let x = 0; x < N; x++) {
      let a = 0;
      for (let t = -run; t <= run; t++) a += w[wrap(t) * N + wrap(x + dir * t)];
      prev[x] = a;
      d[x] += a * gain;
    }
    for (let y = 1; y < N; y++) {
      const rowIn = wrap(y + run) * N;
      const rowOut = wrap(y - run - 1) * N;
      const row = y * N;
      for (let x = 0; x < N; x++) {
        // dir 1: S(y,x) = S(y-1,x-1) + w(y+r, x+r) - w(y-r-1, x-r-1); dir -1 mirrors it.
        let xp = x - dir;
        if (xp < 0) xp += N;
        else if (xp >= N) xp -= N;
        let xin = x + dir * run;
        if (xin < 0) xin += N;
        else if (xin >= N) xin -= N;
        let xout = x - dir * (run + 1);
        if (xout < 0) xout += N;
        else if (xout >= N) xout -= N;
        const v = prev[xp] + w[rowIn + xin] - w[rowOut + xout];
        cur[x] = v;
        d[row + x] += v * gain;
      }
      const swap = prev;
      prev = cur;
      cur = swap;
    }
  }

  const at = (x: number, y: number) => wrap(y) * N + wrap(x);
  // Dust: light specks of one or two pixels, and a few dark ones.
  const specks = Math.round(NN * 0.005);
  for (let i = 0; i < specks; i++) {
    const x = Math.floor(rnd() * N);
    const y = Math.floor(rnd() * N);
    const v = 30 + rnd() * 40;
    d[at(x, y)] += v;
    if (rnd() < 0.45) d[at(x + 1, y)] += v * 0.6;
    if (rnd() < 0.3) d[at(x, y + 1)] += v * 0.5;
  }
  const darks = Math.round(NN * 0.0015);
  for (let i = 0; i < darks; i++) d[at(Math.floor(rnd() * N), Math.floor(rnd() * N))] -= 20 + rnd() * 24;
  // Fibres: short, faint, gently curving light hairs.
  const fibres = Math.round(NN / (3000 * dpr * dpr));
  for (let f = 0; f < fibres; f++) {
    let x = rnd() * N;
    let y = rnd() * N;
    let a = rnd() * Math.PI * 2;
    const len = (8 + rnd() * 34) * dpr;
    const bend = ((rnd() - 0.5) * 0.12) / dpr;
    const v = 9 + rnd() * 15;
    for (let t = 0; t < len; t += 0.7) {
      x += Math.cos(a) * 0.7;
      y += Math.sin(a) * 0.7;
      a += bend;
      d[at(Math.round(x), Math.round(y))] += v * Math.sin((t / len) * Math.PI);
    }
  }

  // Lighten with warm cream, darken with near black: alpha in proportion to how far each pixel
  // strays (cream adds about a level per 0.8 alpha-step over the paper; black takes ~0.09).
  const px = new Uint8ClampedArray(NN * 4);
  for (let i = 0, o = 0; i < NN; i++, o += 4) {
    const v = d[i];
    if (v >= 0) {
      px[o] = 238;
      px[o + 1] = 222;
      px[o + 2] = 204;
      px[o + 3] = v * 1.25;
    } else {
      px[o] = 10;
      px[o + 1] = 6;
      px[o + 2] = 5;
      px[o + 3] = -v * 11;
    }
  }
  return px;
}
