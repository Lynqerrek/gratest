import * as THREE from 'three';
import { SurfaceType, WorldBoxCollider } from '../types';
import {
  CameraObstacleHit,
  KickObstacleHit,
  PHYSICS_CONSTANTS,
  PhysicsWorldData,
  WallBlockInfo,
} from './types';

type HitNorm = { t: number; nx: number; ny: number; nz: number };
const _aabbOut: HitNorm = { t: 0, nx: 0, ny: 0, nz: 0 };
const _cylOut: HitNorm = { t: 0, nx: 0, ny: 0, nz: 0 };
const _orientOut = { t: 0, nx: 0, ny: 0, nz: 0, ox: 0, vx: 0, oz: 0 };
const DIVE_PROBE_DISTS = [0.42, 0.64] as const;
const DIVE_PROBE_HEIGHTS = [0.36, 0.54, 1.05] as const;

let _slabTMin = 0;
let _slabTMax = 1;
let _slabNx = 0;
let _slabNy = 0;
let _slabNz = 0;

function stepSlab(
  o: number,
  v: number,
  lo: number,
  hi: number,
  ax: number,
  ay: number,
  az: number
): boolean {
  if (Math.abs(v) < 1e-7) return o >= lo && o <= hi;
  const inv = 1 / v;
  let t1 = (lo - o) * inv;
  let t2 = (hi - o) * inv;
  let nSign = -1;
  if (t1 > t2) {
    const tmp = t1;
    t1 = t2;
    t2 = tmp;
    nSign = 1;
  }
  if (t1 > _slabTMin) {
    _slabTMin = t1;
    _slabNx = ax * nSign;
    _slabNy = ay * nSign;
    _slabNz = az * nSign;
  }
  if (t2 < _slabTMax) _slabTMax = t2;
  return _slabTMin <= _slabTMax;
}

function testExpandedAabb(
  ox: number,
  oy: number,
  oz: number,
  vx: number,
  vy: number,
  vz: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number
): HitNorm | null {
  _slabTMin = 0;
  _slabTMax = 1;
  _slabNx = 0;
  _slabNy = 0;
  _slabNz = 0;

  if (
    !stepSlab(ox, vx, minX, maxX, 1, 0, 0) ||
    !stepSlab(oy, vy, minY, maxY, 0, 1, 0) ||
    !stepSlab(oz, vz, minZ, maxZ, 0, 0, 1)
  ) {
    return null;
  }

  // Segment starts inside expanded box: pick outward normal of closest face only if moving deeper
  if (_slabTMin === 0 && _slabNx === 0 && _slabNy === 0 && _slabNz === 0) {
    const dLeft = Math.abs(ox - minX);
    const dRight = Math.abs(maxX - ox);
    const dBot = Math.abs(oy - minY);
    const dTop = Math.abs(maxY - oy);
    const dFront = Math.abs(oz - minZ);
    const dBack = Math.abs(maxZ - oz);
    const minD = Math.min(dLeft, dRight, dBot, dTop, dFront, dBack);
    if (minD === dLeft) _slabNx = -1;
    else if (minD === dRight) _slabNx = 1;
    else if (minD === dBot) _slabNy = -1;
    else if (minD === dTop) _slabNy = 1;
    else if (minD === dFront) _slabNz = -1;
    else _slabNz = 1;
    if (vx * _slabNx + vy * _slabNy + vz * _slabNz >= -1e-4) {
      return null;
    }
  }

  _aabbOut.t = _slabTMin;
  _aabbOut.nx = _slabNx;
  _aabbOut.ny = _slabNy;
  _aabbOut.nz = _slabNz;
  return _aabbOut;
}

function sweepOrientedBox(
  relFromX: number,
  oy: number,
  relFromZ: number,
  dx: number,
  dy: number,
  dz: number,
  axX: number,
  axZ: number,
  nrmX: number,
  nrmZ: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number
) {
  const ox = relFromX * axX + relFromZ * axZ;
  const oz = relFromX * nrmX + relFromZ * nrmZ;
  const vx = dx * axX + dz * axZ;
  const vz = dx * nrmX + dz * nrmZ;
  const hit = testExpandedAabb(ox, oy, oz, vx, dy, vz, minX, maxX, minY, maxY, minZ, maxZ);
  if (!hit) return null;
  _orientOut.t = hit.t;
  _orientOut.nx = hit.nx * axX + hit.nz * nrmX;
  _orientOut.ny = hit.ny;
  _orientOut.nz = hit.nx * axZ + hit.nz * nrmZ;
  _orientOut.ox = ox;
  _orientOut.vx = vx;
  _orientOut.oz = oz;
  return _orientOut;
}

function testExpandedVerticalCylinder(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cz: number,
  minY: number,
  maxY: number,
  radius: number
): HitNorm | null {
  let tY0 = 0;
  let tY1 = 1;
  let nySign = 0;
  if (Math.abs(dy) < 1e-7) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const invY = 1 / dy;
    tY0 = (minY - oy) * invY;
    tY1 = (maxY - oy) * invY;
    nySign = -1;
    if (tY0 > tY1) {
      const tmp = tY0;
      tY0 = tY1;
      tY1 = tmp;
      nySign = 1;
    }
  }

  const fx = ox - cx;
  const fz = oz - cz;
  const a = dx * dx + dz * dz;
  const c = fx * fx + fz * fz - radius * radius;
  let tC0 = 0;
  let tC1 = 1;
  if (a < 1e-8) {
    if (c > 0) return null;
  } else {
    const bHalf = fx * dx + fz * dz;
    const disc = bHalf * bHalf - a * c;
    if (disc < 0) return null;
    const sqrtD = Math.sqrt(disc);
    tC0 = (-bHalf - sqrtD) / a;
    tC1 = (-bHalf + sqrtD) / a;
  }

  const tMin = Math.max(0, tY0, tC0);
  const tMax = Math.min(1, tY1, tC1);
  if (tMin > tMax) return null;

  if (tMin === 0) {
    const distXZ = Math.hypot(fx, fz);
    const dSide = Math.max(0, radius - distXZ);
    const dBot = Math.max(0, oy - minY);
    const dTop = Math.max(0, maxY - oy);
    let nx = 0;
    let ny = 0;
    let nz = 0;
    if (dSide <= dBot && dSide <= dTop) {
      if (distXZ > 1e-5) {
        nx = fx / distXZ;
        nz = fz / distXZ;
      } else {
        nx = 1;
      }
    } else if (dTop < dBot) {
      ny = 1;
    } else {
      ny = -1;
    }
    if (dx * nx + dy * ny + dz * nz >= -1e-4) {
      return null;
    }
    _cylOut.t = 0;
    _cylOut.nx = nx;
    _cylOut.ny = ny;
    _cylOut.nz = nz;
    return _cylOut;
  }

  if (tMin === tY0 && tY0 > tC0) {
    _cylOut.t = tMin;
    _cylOut.nx = 0;
    _cylOut.ny = nySign;
    _cylOut.nz = 0;
    return _cylOut;
  }

  const hx = fx + dx * tMin;
  const hz = fz + dz * tMin;
  const hLen = Math.hypot(hx, hz) || 1;
  _cylOut.t = tMin;
  _cylOut.nx = hx / hLen;
  _cylOut.ny = 0;
  _cylOut.nz = hz / hLen;
  return _cylOut;
}

export function sampleSupportGroundHeight(
  colliders: WorldBoxCollider[],
  getBaseSurfaceAt: (x: number, z: number) => SurfaceType,
  x: number,
  z: number,
  refY: number,
  supportRadius: number = PHYSICS_CONSTANTS.SUPPORT_RADIUS
): number {
  let maxFloor = getBaseSurfaceAt(x, z) === 'asphalt' ? 0.022 : 0.0;
  const rSq = supportRadius * supportRadius;
  for (let i = 0; i < colliders.length; i++) {
    const box = colliders[i];
    const cx = THREE.MathUtils.clamp(x, box.minX, box.maxX);
    const cz = THREE.MathUtils.clamp(z, box.minZ, box.maxZ);
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz <= rSq) {
      // Reject vertical walls/crates rising above stair step height (0.36m covers both 0.14m and 0.28m stairs)
      if (box.maxY <= refY + 0.36 && box.maxY > maxFloor) {
        maxFloor = box.maxY;
      }
    }
  }
  return maxFloor;
}

export function sampleWorldGroundHeight(
  colliders: WorldBoxCollider[],
  getBaseSurfaceAt: (x: number, z: number) => SurfaceType,
  x: number,
  z: number,
  refY: number
): number {
  return sampleSupportGroundHeight(
    colliders,
    getBaseSurfaceAt,
    x,
    z,
    refY,
    PHYSICS_CONSTANTS.SUPPORT_RADIUS
  );
}

/**
 * Handles spatial world queries: ground/support height sampling, overhead clearance,
 * point occlusion, wall-contact probing, jump obstruction, and climb-path obstruction.
 */
export class WorldQuerySolver {
  private readonly wallBlockOut: WallBlockInfo = {
    blockedHeadOn: false,
    hasContact: false,
    nx: 0,
    nz: 0,
    maxBoxY: 0,
    minBoxY: 0,
  };
  private readonly ragSphereTmp = { t: 1, nx: 0, ny: 1, nz: 0 };
  private readonly floorOut: { y: number; surface: SurfaceType } = { y: 0, surface: 'asphalt' };

  public getBaseFloorY(world: PhysicsWorldData, x: number, z: number): number {
    return world.getBaseSurfaceAt(x, z) === 'asphalt' ? 0.022 : 0.0;
  }

  public circleOverlapsBox(x: number, z: number, r: number, box: WorldBoxCollider): boolean {
    const cx = THREE.MathUtils.clamp(x, box.minX, box.maxX);
    const cz = THREE.MathUtils.clamp(z, box.minZ, box.maxZ);
    const dx = x - cx;
    const dz = z - cz;
    return dx * dx + dz * dz <= r * r;
  }

  public getFloorHeightUnder(
    world: PhysicsWorldData,
    x: number,
    z: number,
    currentY: number,
    stepAllowance: number,
    out: { y: number; surface: SurfaceType } = this.floorOut
  ): { y: number; surface: SurfaceType } {
    let maxFloor = 0.0;
    let surface: SurfaceType = world.getBaseSurfaceAt(x, z);
    if (surface === 'asphalt') maxFloor = 0.022;

    for (const box of world.colliders) {
      const checkRadius = box.isStairStep
        ? PHYSICS_CONSTANTS.PLAYER_RADIUS * 0.85
        : PHYSICS_CONSTANTS.SUPPORT_RADIUS;
      if (this.circleOverlapsBox(x, z, checkRadius, box)) {
        if (box.maxY <= currentY + stepAllowance + 0.02 && box.maxY > maxFloor) {
          maxFloor = box.maxY;
          surface = box.surface;
        }
      }
    }
    for (const dummy of world.dummies) {
      const rag = dummy.getActiveRagdoll?.();
      if (rag && (rag.mode === 'LIMP' || rag.mode === 'GET_UP')) {
        const bodyTop = rag.sampleBodySupportHeight(
          x,
          z,
          PHYSICS_CONSTANTS.SUPPORT_RADIUS + 0.04,
          currentY + stepAllowance + 0.06
        );
        if (bodyTop > maxFloor) {
          maxFloor = bodyTop;
        }
      }
    }
    out.y = maxFloor;
    out.surface = surface;
    return out;
  }

  public sampleSurfaceAtFoot(
    world: PhysicsWorldData,
    x: number,
    z: number,
    refY: number,
    supportRadius: number = PHYSICS_CONSTANTS.SUPPORT_RADIUS
  ): number {
    return sampleSupportGroundHeight(world.colliders, world.getBaseSurfaceAt, x, z, refY, supportRadius);
  }

  /**
   * Pushes a foot/shin world XZ point horizontally out of solid walls, stair curbs, crates,
   * and doors that rise meaningfully above `footFloorY`, always biasing push-out toward the
   * character root's side so thin walls (e.g. 0.16m stair curbs) never pop feet across to the far side.
   */
  public resolveFootClearance(
    world: PhysicsWorldData,
    rootX: number,
    rootZ: number,
    footFloorY: number,
    radius: number,
    target: THREE.Vector3,
    outNormalXZ?: THREE.Vector2
  ): boolean {
    let pushed = false;
    let accumNx = 0;
    let accumNz = 0;
    const minWallTopY = footFloorY + 0.38;
    const maxWallBotY = footFloorY + 0.85;

    for (let pass = 0; pass < 2; pass++) {
      let passMoved = false;
      for (let i = 0; i < world.colliders.length; i++) {
        const box = world.colliders[i];
        if (box.isStairStep) continue;
        if (box.maxY <= minWallTopY || box.minY >= maxWallBotY) continue;

        const minX = box.minX - radius;
        const maxX = box.maxX + radius;
        const minZ = box.minZ - radius;
        const maxZ = box.maxZ + radius;
        if (target.x <= minX || target.x >= maxX || target.z <= minZ || target.z >= maxZ) {
          continue;
        }

        const toMinX = minX - target.x; // negative
        const toMaxX = maxX - target.x; // positive
        const toMinZ = minZ - target.z; // negative
        const toMaxZ = maxZ - target.z; // positive

        const rootLeft = rootX < box.minX;
        const rootRight = rootX > box.maxX;
        const rootBack = rootZ < box.minZ;
        const rootFront = rootZ > box.maxZ;

        let bestDx = 0;
        let bestDz = 0;
        let bestDist = Infinity;
        let nx = 0;
        let nz = 0;

        if (rootLeft || rootRight || rootBack || rootFront) {
          if (rootLeft && -toMinX < bestDist) {
            bestDist = -toMinX;
            bestDx = toMinX;
            bestDz = 0;
            nx = -1;
            nz = 0;
          } else if (rootRight && toMaxX < bestDist) {
            bestDist = toMaxX;
            bestDx = toMaxX;
            bestDz = 0;
            nx = 1;
            nz = 0;
          }
          if (rootBack && -toMinZ < bestDist) {
            bestDist = -toMinZ;
            bestDx = 0;
            bestDz = toMinZ;
            nx = 0;
            nz = -1;
          } else if (rootFront && toMaxZ < bestDist) {
            bestDist = toMaxZ;
            bestDx = 0;
            bestDz = toMaxZ;
            nx = 0;
            nz = 1;
          }
        } else {
          bestDist = -toMinX;
          bestDx = toMinX;
          nx = -1;
          if (toMaxX < bestDist) {
            bestDist = toMaxX;
            bestDx = toMaxX;
            bestDz = 0;
            nx = 1;
            nz = 0;
          }
          if (-toMinZ < bestDist) {
            bestDist = -toMinZ;
            bestDx = 0;
            bestDz = toMinZ;
            nx = 0;
            nz = -1;
          }
          if (toMaxZ < bestDist) {
            bestDist = toMaxZ;
            bestDx = 0;
            bestDz = toMaxZ;
            nx = 0;
            nz = 1;
          }
        }

        if (bestDist < Infinity) {
          target.x += bestDx;
          target.z += bestDz;
          accumNx += nx;
          accumNz += nz;
          pushed = true;
          passMoved = true;
        }
      }

      for (let i = 0; i < world.doors.length; i++) {
        const door = world.doors[i];
        if (door.height <= minWallTopY || footFloorY >= door.height) continue;
        const c = Math.cos(door.angle);
        const s = Math.sin(door.angle);
        const leafX = door.closedDirX * c + door.closedDirZ * s;
        const leafZ = -door.closedDirX * s + door.closedDirZ * c;
        const normX = -leafZ;
        const normZ = leafX;

        const relX = target.x - door.hingeX;
        const relZ = target.z - door.hingeZ;
        const along = relX * leafX + relZ * leafZ;
        const perp = relX * normX + relZ * normZ;
        const halfThick = door.thickness * 0.5 + radius;
        if (along <= -radius || along >= door.width + radius || Math.abs(perp) >= halfThick) {
          continue;
        }

        const rootRelX = rootX - door.hingeX;
        const rootRelZ = rootZ - door.hingeZ;
        const rootPerp = rootRelX * normX + rootRelZ * normZ;
        const sign = rootPerp >= 0 ? 1 : -1;
        const pushPerp = sign * halfThick - perp;
        target.x += normX * pushPerp;
        target.z += normZ * pushPerp;
        accumNx += normX * sign;
        accumNz += normZ * sign;
        pushed = true;
        passMoved = true;
      }

      if (!passMoved) break;
    }

    if (outNormalXZ) {
      const len = Math.hypot(accumNx, accumNz);
      if (len > 1e-4) {
        outNormalXZ.set(accumNx / len, accumNz / len);
      } else {
        outNormalXZ.set(0, 0);
      }
    }
    return pushed;
  }

  public hasOverheadClearance(
    world: PhysicsWorldData,
    x: number,
    y: number,
    z: number,
    targetHeight: number
  ): boolean {
    const r = PHYSICS_CONSTANTS.PLAYER_RADIUS * 0.86;
    for (const box of world.colliders) {
      if (this.circleOverlapsBox(x, z, r, box)) {
        if (box.minY >= y + 0.32 && box.minY < y + targetHeight) {
          return false;
        }
      }
    }
    return true;
  }

  public isPointBlockedByCollider(
    world: PhysicsWorldData,
    x: number,
    y: number,
    z: number,
    pad = 0.18
  ): boolean {
    for (const box of world.colliders) {
      if (
        x >= box.minX - pad &&
        x <= box.maxX + pad &&
        y >= box.minY - pad &&
        y <= box.maxY + pad &&
        z >= box.minZ - pad &&
        z <= box.maxZ + pad
      ) {
        return true;
      }
    }
    return false;
  }

  public getWallBlockInfo(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    dirX: number,
    dirZ: number,
    height: number,
    stepAllowance: number
  ): WallBlockInfo {
    const probeDist = 0.045;
    const probeX = pos.x + dirX * probeDist;
    const probeZ = pos.z + dirZ * probeDist;
    const checkRadius = PHYSICS_CONSTANTS.PLAYER_RADIUS + 0.015;
    const checkRadiusSq = checkRadius * checkRadius;

    let minDot = 1;
    let bestNx = 0;
    let bestNz = 0;
    let bestMaxY = 0;
    let bestMinY = 0;
    let hasContact = false;

    for (const box of world.colliders) {
      if (box.maxY <= pos.y + stepAllowance || box.minY >= pos.y + height) {
        continue;
      }

      const closestX = THREE.MathUtils.clamp(probeX, box.minX, box.maxX);
      const closestZ = THREE.MathUtils.clamp(probeZ, box.minZ, box.maxZ);
      const dx = probeX - closestX;
      const dz = probeZ - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < checkRadiusSq) {
        let nx = 0;
        let nz = 0;
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          nx = dx / dist;
          nz = dz / dist;
        } else {
          const penLeft = Math.abs(pos.x - box.minX);
          const penRight = Math.abs(box.maxX - pos.x);
          const penFront = Math.abs(pos.z - box.minZ);
          const penBack = Math.abs(box.maxZ - pos.z);
          const minPen = Math.min(penLeft, penRight, penFront, penBack);
          if (minPen === penLeft) nx = -1;
          else if (minPen === penRight) nx = 1;
          else if (minPen === penFront) nz = -1;
          else nz = 1;
        }

        const dot = dirX * nx + dirZ * nz;
        if (dot < -0.15) {
          hasContact = true;
          if (dot < minDot) {
            minDot = dot;
            bestNx = nx;
            bestNz = nz;
            bestMaxY = box.maxY;
            bestMinY = box.minY;
          }
        }
      }
    }

    this.wallBlockOut.blockedHeadOn = hasContact && minDot < -0.78;
    this.wallBlockOut.hasContact = hasContact;
    this.wallBlockOut.nx = bestNx;
    this.wallBlockOut.nz = bestNz;
    this.wallBlockOut.maxBoxY = bestMaxY;
    this.wallBlockOut.minBoxY = bestMinY;
    return this.wallBlockOut;
  }

  public isJumpBlockedAhead(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    currentRotation: number
  ): boolean {
    const fwdX = Math.sin(currentRotation);
    const fwdZ = Math.cos(currentRotation);
    const px = pos.x + fwdX * 0.42;
    const pz = pos.z + fwdZ * 0.42;
    const py = pos.y + 1.05;

    for (const box of world.colliders) {
      if (
        px >= box.minX - 0.18 &&
        px <= box.maxX + 0.18 &&
        pz >= box.minZ - 0.18 &&
        pz <= box.maxZ + 0.18 &&
        py >= box.minY &&
        py <= box.maxY
      ) {
        return true;
      }
    }
    return false;
  }

  public isDiveBlockedAhead(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    diveYaw: number
  ): boolean {
    const fwdX = Math.sin(diveYaw);
    const fwdZ = Math.cos(diveYaw);
    const blockInfo = this.getWallBlockInfo(
      world,
      pos,
      fwdX,
      fwdZ,
      PHYSICS_CONSTANTS.STAND_HEIGHT,
      PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED
    );
    if (blockInfo.blockedHeadOn) {
      return true;
    }

    const pad = 0.2;

    for (let d = 0; d < DIVE_PROBE_DISTS.length; d++) {
      const px = pos.x + fwdX * DIVE_PROBE_DISTS[d];
      const pz = pos.z + fwdZ * DIVE_PROBE_DISTS[d];
      for (const box of world.colliders) {
        if (box.isStairStep && box.maxY <= pos.y + PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED + 0.04) {
          continue;
        }
        if (
          px >= box.minX - pad &&
          px <= box.maxX + pad &&
          pz >= box.minZ - pad &&
          pz <= box.maxZ + pad
        ) {
          for (let h = 0; h < DIVE_PROBE_HEIGHTS.length; h++) {
            if (h === 0 && !box.isStairStep) continue;
            const py = pos.y + DIVE_PROBE_HEIGHTS[h];
            if (py >= box.minY && py <= box.maxY) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  public isClimbPathBlocked(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    targetBox: WorldBoxCollider,
    targetX: number,
    targetZ: number
  ): boolean {
    const steps = 6;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = pos.x + (targetX - pos.x) * t;
      const sz = pos.z + (targetZ - pos.z) * t;
      for (const other of world.colliders) {
        if (other === targetBox) continue;
        // A taller wall between the player and the target ledge blocks climbing through it.
        if (
          other.maxY > targetBox.maxY + 0.05 &&
          other.maxY > pos.y + 0.35 &&
          other.minY < targetBox.maxY + 0.5 &&
          sx >= other.minX - 0.05 &&
          sx <= other.maxX + 0.05 &&
          sz >= other.minZ - 0.05 &&
          sz <= other.maxZ + 0.05
        ) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Sweeps a sphere of `radius` along segment [from -> to] against world box colliders
   * and swinging doors, returning the earliest wall/obstacle/door contact and outward normal.
   */
  public sweepKickObstacle(
    world: PhysicsWorldData,
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    floorIgnoreY: number,
    out: KickObstacleHit
  ): KickObstacleHit {
    out.hit = false;
    out.t = 1;
    out.pointX = to.x;
    out.pointY = to.y;
    out.pointZ = to.z;
    out.normalX = 0;
    out.normalY = 1;
    out.normalZ = 0;
    out.surface = 'concrete';
    out.door = undefined;
    out.doorProj = undefined;
    out.doorNormSign = undefined;

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    if (dx * dx + dy * dy + dz * dz < 1e-8) {
      return out;
    }

    let bestT = 1.0001;

    for (const box of world.colliders) {
      // Skip ground-level support slabs beneath kickable obstacle height
      if (box.maxY <= floorIgnoreY + 0.12) continue;

      const hit = testExpandedAabb(
        from.x,
        from.y,
        from.z,
        dx,
        dy,
        dz,
        box.minX - radius,
        box.maxX + radius,
        box.minY - radius,
        box.maxY + radius,
        box.minZ - radius,
        box.maxZ + radius
      );
      if (!hit || hit.t >= bestT) continue;
      // Ignore grazing top-down ground-step contact if box is low
      if (hit.ny > 0.65 && box.maxY <= floorIgnoreY + 0.18) continue;

      bestT = hit.t;
      out.hit = true;
      out.t = hit.t;
      out.pointX = from.x + dx * hit.t;
      out.pointY = from.y + dy * hit.t;
      out.pointZ = from.z + dz * hit.t;
      out.normalX = hit.nx;
      out.normalY = hit.ny;
      out.normalZ = hit.nz;
      out.surface = box.surface;
      out.door = undefined;
      out.doorProj = undefined;
      out.doorNormSign = undefined;
    }

    for (const door of world.doors) {
      const c = Math.cos(door.angle);
      const s = Math.sin(door.angle);
      const leafX = door.closedDirX * c + door.closedDirZ * s;
      const leafZ = -door.closedDirX * s + door.closedDirZ * c;
      const halfThick = door.thickness * 0.5;
      const hit = sweepOrientedBox(
        from.x - door.hingeX,
        from.y,
        from.z - door.hingeZ,
        dx,
        dy,
        dz,
        leafX,
        leafZ,
        leafZ,
        -leafX,
        -radius,
        door.width + radius,
        door.baseY - radius,
        door.baseY + door.height + radius,
        -halfThick - radius,
        halfThick + radius
      );
      if (!hit || hit.t >= bestT) continue;

      bestT = hit.t;
      out.hit = true;
      out.t = hit.t;
      out.pointX = from.x + dx * hit.t;
      out.pointY = from.y + dy * hit.t;
      out.pointZ = from.z + dz * hit.t;
      out.normalX = hit.nx;
      out.normalY = hit.ny;
      out.normalZ = hit.nz;
      out.surface = 'door';
      out.door = door;
      out.doorProj = THREE.MathUtils.clamp(hit.ox + hit.vx * hit.t, 0.05, door.width);
      out.doorNormSign = hit.oz >= 0 ? 1 : -1;
    }

    return out;
  }

  private recordCamHit(
    out: CameraObstacleHit,
    from: THREE.Vector3,
    dx: number,
    dy: number,
    dz: number,
    t: number,
    nx: number,
    ny: number,
    nz: number,
    isGround = false
  ): number {
    out.hit = true;
    out.t = t;
    out.pointX = from.x + dx * t;
    out.pointY = from.y + dy * t;
    out.pointZ = from.z + dz * t;
    out.normalX = nx;
    out.normalY = ny;
    out.normalZ = nz;
    out.isGround = isGround;
    return t;
  }

  /**
   * Continuous sphere-swept camera collision check against ALL world geometry:
   * base ground plane, walls/steps/crates/towers/palms/ladders (`colliders`),
   * swinging doors (`doors`), rotating sweeper arms (`sweepers`), and all dummies (`dummies`, including ragdolls).
   */
  public sweepCameraObstacle(
    world: PhysicsWorldData,
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    out: CameraObstacleHit
  ): CameraObstacleHit {
    out.hit = false;
    out.t = 1;
    out.pointX = to.x;
    out.pointY = to.y;
    out.pointZ = to.z;
    out.normalX = 0;
    out.normalY = 1;
    out.normalZ = 0;
    out.isGround = false;

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    if (dx * dx + dy * dy + dz * dz < 1e-9) {
      return out;
    }

    let bestT = 1.0001;

    // 1. Base terrain floor plane (asphalt 0.022 / grass 0.0)
    if (dy < -1e-6) {
      const tEst = THREE.MathUtils.clamp((0.022 + radius - from.y) / dy, 0, 1);
      const baseFloor = this.getBaseFloorY(world, from.x + dx * tEst, from.z + dz * tEst);
      const tGround = Math.max(0, (baseFloor + radius - from.y) / dy);
      if (tGround < bestT) bestT = this.recordCamHit(out, from, dx, dy, dz, tGround, 0, 1, 0, true);
    }

    // 2. All static box colliders
    for (let i = 0; i < world.colliders.length; i++) {
      const box = world.colliders[i];
      const hit = testExpandedAabb(
        from.x,
        from.y,
        from.z,
        dx,
        dy,
        dz,
        box.minX - radius,
        box.maxX + radius,
        box.minY - radius,
        box.maxY + radius,
        box.minZ - radius,
        box.maxZ + radius
      );
      if (hit && hit.t < bestT) {
        bestT = this.recordCamHit(out, from, dx, dy, dz, hit.t, hit.nx, hit.ny, hit.nz, hit.ny > 0.7 && from.y >= box.maxY);
      }
    }

    // 3. All swinging doors (oriented slabs at live door.angle)
    for (let i = 0; i < world.doors.length; i++) {
      const door = world.doors[i];
      const c = Math.cos(door.angle);
      const s = Math.sin(door.angle);
      const leafX = door.closedDirX * c + door.closedDirZ * s;
      const leafZ = -door.closedDirX * s + door.closedDirZ * c;
      const halfThick = door.thickness * 0.5;
      const hit = sweepOrientedBox(
        from.x - door.hingeX,
        from.y,
        from.z - door.hingeZ,
        dx,
        dy,
        dz,
        leafX,
        leafZ,
        leafZ,
        -leafX,
        -radius,
        door.width + radius,
        door.baseY - radius,
        door.baseY + door.height + radius,
        -halfThick - radius,
        halfThick + radius
      );
      if (hit && hit.t < bestT) {
        bestT = this.recordCamHit(out, from, dx, dy, dz, hit.t, hit.nx, hit.ny, hit.nz);
      }
    }

    // 4. All rotating sweeper machines (bumper bar + rotor + counterweight)
    if (world.sweepers) {
      for (let i = 0; i < world.sweepers.length; i++) {
        const sw = world.sweepers[i];
        const armDirX = Math.cos(sw.angle);
        const armDirZ = -Math.sin(sw.angle);
        const armPerpX = Math.sin(sw.angle);
        const armPerpZ = Math.cos(sw.angle);
        const relX = from.x - sw.x;
        const relY = from.y - (sw.baseY + sw.armHeight);
        const relZ = from.z - sw.z;

        const armHalf = sw.armRadius + 0.02;
        const hitArm = sweepOrientedBox(
          relX,
          relY,
          relZ,
          dx,
          dy,
          dz,
          armDirX,
          armDirZ,
          armPerpX,
          armPerpZ,
          -radius,
          sw.armLength + radius,
          -armHalf - radius,
          armHalf + radius,
          -armHalf - radius,
          armHalf + radius
        );
        if (hitArm && hitArm.t < bestT) {
          bestT = this.recordCamHit(out, from, dx, dy, dz, hitArm.t, hitArm.nx, hitArm.ny, hitArm.nz);
        }

        const cwHalfZ = Math.max(0.15, sw.postRadius + 0.05);
        const hitCounter = sweepOrientedBox(
          relX,
          relY,
          relZ,
          dx,
          dy,
          dz,
          armDirX,
          armDirZ,
          armPerpX,
          armPerpZ,
          -(sw.postRadius + 0.48) - radius,
          sw.postRadius + 0.05 + radius,
          -0.13 - radius,
          0.13 + radius,
          -cwHalfZ - radius,
          cwHalfZ + radius
        );
        if (hitCounter && hitCounter.t < bestT) {
          bestT = this.recordCamHit(out, from, dx, dy, dz, hitCounter.t, hitCounter.nx, hitCounter.ny, hitCounter.nz);
        }
      }
    }

    // 5. All dummies (standing cylinders and 11-segment articulated ragdolls)
    for (let i = 0; i < world.dummies.length; i++) {
      const dummy = world.dummies[i];
      const rag = dummy.getActiveRagdoll?.();
      if (rag && rag.mode !== 'CALM') {
        if (rag.sweepSphereAgainstBodies(from.x, from.y, from.z, dx, dy, dz, radius, bestT, this.ragSphereTmp)) {
          bestT = this.recordCamHit(out, from, dx, dy, dz, this.ragSphereTmp.t, this.ragSphereTmp.nx, this.ragSphereTmp.ny, this.ragSphereTmp.nz);
        }
        continue;
      }

      if (dummy.health <= 0) continue;
      const hitCyl = testExpandedVerticalCylinder(
        from.x,
        from.y,
        from.z,
        dx,
        dy,
        dz,
        dummy.x,
        dummy.z,
        dummy.baseY - radius * 0.4,
        dummy.baseY + dummy.height + radius,
        dummy.radius + radius
      );
      if (hitCyl && hitCyl.t < bestT) {
        bestT = this.recordCamHit(out, from, dx, dy, dz, hitCyl.t, hitCyl.nx, hitCyl.ny, hitCyl.nz);
      }
    }

    return out;
  }
}
