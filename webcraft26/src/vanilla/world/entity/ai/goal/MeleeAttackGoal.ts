// Source: net.minecraft.world.entity.ai.goal.MeleeAttackGoal
//
// Approaches the current target (direct steering, with a periodically
// recomputed A* path) and attacks on a 20-tick cooldown once within reach.

import { Goal, GoalFlag } from './Goal.js';
import type { Mob } from '../../Mob.js';

export class MeleeAttackGoal extends Goal {
  private attackTicks = 0;
  private pathTicks = 0;

  constructor(
    private readonly mob: Mob,
    private readonly speedModifier: number,
    private readonly followingTargetEvenIfNotSeen = true,
  ) {
    super();
    this.setFlags(GoalFlag.MOVE, GoalFlag.LOOK);
  }

  canUse(): boolean {
    const t = this.mob.getTarget();
    return t !== null && this.mob.canAttackTarget(t);
  }

  // Never delegate to canUse(): vanilla's canUse has a cooldown and would stop
  // the goal on most ticks. A live, attackable target is enough.
  canContinueToUse(): boolean {
    const t = this.mob.getTarget();
    if (!t || !this.mob.canAttackTarget(t)) return false;
    if (!this.followingTargetEvenIfNotSeen && this.mob.getNavigation().isDone()) return false;
    return true;
  }

  start(): void {
    this.mob.setAggressive(true);
    this.attackTicks = 0;
    this.pathTicks = 0;
    const t = this.mob.getTarget();
    if (t) this.mob.getNavigation().moveToEntity(t, this.speedModifier);
  }

  requiresUpdateEveryTick(): boolean { return true; }

  tick(): void {
    const t = this.mob.getTarget();
    if (!t || !this.mob.canAttackTarget(t)) { this.mob.setTarget(null); return; }
    if (this.attackTicks > 0) this.attackTicks--;
    if (this.pathTicks > 0) this.pathTicks--;

    this.mob.lookAt(t, 30, 30);
    // MeleeAttackGoal.canPerformAttack (26.2): range alone is insufficient.
    // Keep following the path when a wall separates two nearby actors.
    const world = this.mob.getWorld();
    if (this.mob.isWithinMeleeAttackRange(t) && (world?.hasLineOfSight?.(
      this.mob.x, this.mob.getEyeY(), this.mob.z, t.getX(), t.getY() + t.getEyeHeight(), t.getZ(),
    ) ?? true)) {
      if (this.attackTicks <= 0) {
        this.mob.doHurtTarget(t);
        this.attackTicks = 20;
      }
    } else {
      // PathNavigation.tick resolves this destination after goal selection.
      this.mob.getMoveControl().setWantedPosition(t.getX(), t.getY(), t.getZ(), this.speedModifier);
      if (this.pathTicks <= 0) {
        this.mob.getNavigation().moveToEntity(t, this.speedModifier);
        this.pathTicks = 10;
      }
    }
  }

  stop(): void {
    this.mob.setAggressive(false);
    this.mob.getNavigation().stop();
  }
}
