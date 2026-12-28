// A square of ground heights that follows the car, for particles to land on.
//
// Every height has a fixed place in the texture, its grid position modulo the size, so
// that moving only means working out the rows and columns that have come in.

export const mod = (a, n) => ((a % n) + n) % n;

// `heightAt(x, z)` gives metres. `data` holds size x size heights, `cell` metres apart:
// the height at (ix, iz) * cell is at mod(iz, size) * size + mod(ix, size).
export function createHeightWindow(size, cell, heightAt) {
  const data = new Float32Array(size * size);
  let x0 = NaN, z0 = NaN; // the first grid column and row held
  const read = (ix, iz) => { data[mod(iz, size) * size + mod(ix, size)] = heightAt(ix * cell, iz * cell); };
  return {
    data,
    // Centres the window on a point. Returns how many heights were worked out.
    follow(x, z) {
      const nx = Math.round(x / cell) - size / 2, nz = Math.round(z / cell) - size / 2;
      if (nx === x0 && nz === z0) return 0;
      const held = (ix, iz) => ix >= x0 && ix < x0 + size && iz >= z0 && iz < z0 + size;
      let count = 0;
      for (let iz = nz; iz < nz + size; iz++) for (let ix = nx; ix < nx + size; ix++) {
        if (held(ix, iz)) continue;
        read(ix, iz);
        count++;
      }
      x0 = nx;
      z0 = nz;
      return count;
    },
  };
}
