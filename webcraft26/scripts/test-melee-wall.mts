// MeleeAttackGoal.java:142 requires an unobstructed line of sight even in reach.
import assert from 'node:assert/strict';
import { Zombie } from '../src/vanilla/world/entity/monster/Zombie.ts';
import { Villager } from '../src/vanilla/world/entity/npc/Villager.ts';
import { EntityManager } from '../src/vanilla/world/entity/EntityManager.ts';
import { AABB } from '../src/vanilla/core/Geometry.ts';
import type { ClientLevel } from '../src/vanilla/world/level/ClientLevel.ts';

let wall = true;
const level = {
  getBlockState: (x: number, y: number, z: number) => y < 64 || (wall && x === 1 && z === 0 && y < 66) ? 1 : 0,
  mc: {collision: () => [new AABB(0,0,0,1,1,1)]},
} as unknown as ClientLevel;
const mob = new Zombie(level), target = new Villager(level);
mob.world = new EntityManager(level, null, 12345);
mob.setPos(0.5,64,0.5); target.setPos(2.5,64,0.5);
mob.setTarget(target);
const hp = target.health;
mob.serverAiStep();
assert.equal(target.health, hp, 'solid wall must prevent hits at two-block range');
assert.ok(mob.getMoveControl().hasWanted(), 'keep navigating instead of idling inside attack range');
wall = false;
mob.serverAiStep();
assert.ok(target.health < hp, 'opening the wall permits a hit');
const after = target.health;
mob.serverAiStep();
assert.equal(target.health, after, 'normal cooldown applies');
console.log('PASS melee visibility, continued navigation, opening and cooldown');
