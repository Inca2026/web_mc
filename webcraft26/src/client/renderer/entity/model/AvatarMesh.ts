// PlayerModel.java#createMesh + HumanoidModel.java#createMesh supply the six shells.
// Our extension closes the cut edges of each shell down to the matching base face.
// Work once on skin changes, not once per frame; flat interiors stay a single quad.
import { bakeModel, type BakedModel, type BoxDef, type ModelAnimator, type PartDef } from './ModelBox.js';

export const LAYERS = ['hat', 'jacket', 'right_sleeve', 'left_sleeve', 'right_pants', 'left_pants'] as const;
export const ALL_LAYERS = (1 << LAYERS.length) - 1;

export function bakeAvatar(slim: boolean, enabled: number, animate: ModelAnimator, pixels?: Uint8ClampedArray): BakedModel {
  function limb(name: string, index: number, x: number, y: number, box: BoxDef, u: number, v: number): PartDef {
    const layer = { ...box, u, v, grow: index === 0 ? 0.5 : 0.25 };
    const children = enabled & (1 << index) ? [{ name: LAYERS[index], boxes: [layer] }] : [];
    return { name, pose: { x, y, z: 0 }, boxes: [box], children };
  }
  const arm = { y: -2, z: -2, w: slim ? 3 : 4, h: 12, d: 4 };
  const leg = { x: -2, y: 0, z: -2, w: 4, h: 12, d: 4 };
  const model = bakeModel({ texW: 64, texH: 64, children: [
    limb('head', 0, 0, 0, { x: -4, y: -8, z: -4, w: 8, h: 8, d: 8, u: 0, v: 0 }, 32, 0),
    limb('body', 1, 0, 0, { ...leg, x: -4, w: 8, u: 16, v: 16 }, 16, 32),
    limb('right_arm', 2, -5, 2, { ...arm, x: 1 - arm.w, u: 40, v: 16 }, 40, 32),
    limb('left_arm', 3, 5, 2, { ...arm, x: -1, u: 32, v: 48 }, 48, 48),
    limb('right_leg', 4, -1.9, 12, { ...leg, u: 0, v: 16 }, 0, 32),
    limb('left_leg', 5, 1.9, 12, { ...leg, u: 16, v: 48 }, 0, 48),
  ] });
  model.animate = animate;
  model.handOffsetX = slim ? 0.5 : 0;
  if (pixels) for (const part of model.parts) {
    if (part.parent < 0) continue;
    const old = part.verts;
    part.verts = relief(old, model.parts[part.parent].verts, pixels);
    model.vertexCount += (part.verts.length - old.length) / 6;
  }
  return model;
}

function relief(shell: Float32Array, base: Float32Array, pixels: Uint8ClampedArray): Float32Array {
  const result: number[] = [];
  // ModelBox.emitQuad writes corners 0,1,2,0,2,3, each (xyz,uv,shade).
  for (let f = 0; f < shell.length; f += 36) {
    const u = shell[f + 3], v = shell[f + 4];
    const du = shell[f + 9] - u, dv = shell[f + 34] - v;
    const w = Math.abs(du * 64), h = Math.abs(dv * 64);
    const solid = (x: number, y: number) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return false;
      const col = Math.floor(64 * (u + du * (x + 0.5) / w));
      const row = Math.floor(64 * (v + dv * (y + 0.5) / h));
      return pixels[(row * 64 + col) * 4 + 3] >= 26; // EntityShaders alpha cut 0.1
    };
    let visible = false;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!solid(x, y)) continue;
      if (!visible) { result.push(...shell.subarray(f, f + 36)); visible = true; }
      const corner = (a: Float32Array, i: number, j: number) => {
        for (let k = f; k < f + 3; k++) result.push(a[k] + (a[k + 6] - a[k]) * i / w + (a[k + 30] - a[k]) * j / h);
        result.push(u + du * (x + 0.5) / w, v + dv * (y + 0.5) / h, shell[f + 5]);
      };
      const wall = (i: number, j: number, k: number, l: number) => {
        corner(shell, k, l); corner(shell, i, j); corner(base, i, j);
        corner(shell, k, l); corner(base, i, j); corner(base, k, l);
      };
      if (!solid(x, y - 1)) wall(x, y, x + 1, y);
      if (!solid(x + 1, y)) wall(x + 1, y, x + 1, y + 1);
      if (!solid(x, y + 1)) wall(x + 1, y + 1, x, y + 1);
      if (!solid(x - 1, y)) wall(x, y + 1, x, y);
    }
  }
  return Float32Array.from(result);
}
