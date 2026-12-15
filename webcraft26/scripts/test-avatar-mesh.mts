// npx tsx scripts/test-avatar-mesh.mts — dimensions from PlayerModel.createMesh (26.2).
import assert from 'node:assert/strict';
import { ALL_LAYERS, LAYERS } from '../src/client/renderer/entity/model/AvatarMesh.ts';
import { createPlayerModel } from '../src/client/renderer/entity/model/EntityModels.ts';
import { armFromAvatar } from '../src/client/renderer/hand/Mesh.ts';
import { LocalAvatar } from '../src/client/renderer/entity/LocalAvatar.ts';
import { Player } from '../src/vanilla/world/entity/player/Player.ts';
import type { BakedModel } from '../src/client/renderer/entity/model/ModelBox.ts';

const vertices = (model: BakedModel, name: string) => model.parts[model.byName.get(name)!].verts;
const parents = ['head', 'body', 'right_arm', 'left_arm', 'right_leg', 'left_leg'];
for (const slim of [false, true]) {
  const model = createPlayerModel(slim, ALL_LAYERS);
  assert.equal(model.parts.length, 12);
  for (const side of ['right', 'left']) {
    const x = vertices(model, `${side}_arm`).filter((_, i) => i % 6 === 0);
    assert.equal((Math.max(...x) - Math.min(...x)) * 16, slim ? 3 : 4);
  }
  for (const [i, layer] of LAYERS.entries()) {
    const part = model.parts[model.byName.get(layer)!];
    assert.equal(part.parent, model.byName.get(parents[i]));
    const off = createPlayerModel(slim, ALL_LAYERS ^ (1 << i));
    assert.equal(off.parts.length, 11);
    assert.ok(!off.byName.has(layer));
    const outer = Math.max(...part.verts.filter((_, j) => j % 6 === 2));
    const inner = Math.max(...vertices(model, parents[i]).filter((_, j) => j % 6 === 2));
    assert.equal((outer - inner) * 16, i === 0 ? 0.5 : 0.25);
  }
  const rgba = new Uint8ClampedArray(64*64*4);
  rgba[(38*64+45)*4+3] = 255;
  const dot = createPlayerModel(slim, ALL_LAYERS, rgba);
  // One visible sleeve island: face + four side walls. No matching left sleeve.
  assert.equal(vertices(dot, 'right_sleeve').length, 5 * 36);
  assert.equal(vertices(dot, 'left_sleeve').length, 0);
  assert.equal(armFromAvatar(dot, 'right').indices.length, (6 + 5) * 6);
  assert.equal(armFromAvatar(dot, 'left').indices.length, 6 * 6);
  rgba[(39*64+45)*4+3] = 255;
  assert.equal(vertices(createPlayerModel(slim, ALL_LAYERS, rgba), 'right_sleeve').length, 7 * 36);
  console.log('PASS independent layer masks, UV, thickness, side walls, no interior seam:', slim ? 'slim' : 'wide');
}
const local = new LocalAvatar();
const p = new Player(0, 70, 0);
p.pos = p.pos.add(0.2, 0, 0);
local.tick(p);
assert.ok(local.walkAnimSpeed > 0 && local.walkAnimPos > 0);
const model = createPlayerModel(false, ALL_LAYERS);
model.animate!(model, { ageInTicks: 1, limbSwing: local.walkAnimPos, limbSwingAmount: local.walkAnimSpeed,
  headYaw: 0, headPitch: 0 } as Parameters<NonNullable<typeof model.animate>>[1]);
assert.ok(model.poses[model.byName.get('right_leg')!].rx * model.poses[model.byName.get('left_leg')!].rx < 0);
console.log('PASS walking legs swing in opposite directions');
