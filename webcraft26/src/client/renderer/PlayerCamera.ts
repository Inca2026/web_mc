// CameraType.cycle, Camera.setup/getMaxZoom (26.2). Only the render camera moves:
// game controls, block picking and attack reach still originate at the player's eyes.
import { Vec3 } from '../../vanilla/core/Geometry.js';
import type { ClientLevel } from '../../vanilla/world/level/ClientLevel.js';
import type { Camera } from './LevelRenderer.js';
import { cameraBasis } from './gl/Gl.js';

export type Perspective = 'first' | 'back' | 'front';
export function cycleView(view: Perspective): Perspective {
  return view === 'first' ? 'back' : view === 'back' ? 'front' : 'first';
}

export function detachCamera(camera: Camera, view: Perspective, level: ClientLevel): number {
  if (view === 'first') return 0;
  if (view === 'front') { camera.yaw += 180; camera.pitch = -camera.pitch; }
  const [dx, dy, dz] = cameraBasis(camera.yaw * Math.PI / 180, camera.pitch * Math.PI / 180).forward;
  const { x, y, z } = camera;
  let distance = 4;
  // Collect the short swept volume once instead of querying the same state for each
  // corner. The web state table exposes collision boxes, not a distinct VISUAL shape.
  const r = 0.1;
  const x1 = x - dx * distance, y1 = y - dy * distance, z1 = z - dz * distance;
  const boxes = [];
  for (let bx = Math.floor(Math.min(x, x1) - r); bx <= Math.floor(Math.max(x, x1) + r); bx++) {
    for (let by = Math.floor(Math.min(y, y1) - r) - 1; by <= Math.floor(Math.max(y, y1) + r); by++) {
      for (let bz = Math.floor(Math.min(z, z1) - r); bz <= Math.floor(Math.max(z, z1) + r); bz++) {
        const state = level.getBlockState(bx, by, bz);
        if (!state || level.mc.isLiquid(state)) continue;
        for (const shape of level.mc.collision(state)) boxes.push(shape.move(bx, by, bz));
      }
    }
  }
  for (let i = 0; boxes.length && i < 8; ++i) {
    const from = new Vec3(x + (i & 1 ? r : -r), y + (i & 2 ? r : -r), z + (i & 4 ? r : -r));
    const to = from.add(-dx * distance, -dy * distance, -dz * distance);
    for (const box of boxes) {
      const hit = box.clip(from, to);
      // Measure travel from the translated corner. Measuring from the centre instead
      // put the near plane inside a wall at 1.50665 blocks for a 1.5-block gap.
      if (hit) distance = Math.min(distance, Math.sqrt(hit.distanceToSqr(from)));
    }
  }
  camera.x -= dx * distance; camera.y -= dy * distance; camera.z -= dz * distance;
  return distance;
}
