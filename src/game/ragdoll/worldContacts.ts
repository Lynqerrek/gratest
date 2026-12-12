import * as THREE from 'three';
import { applyLimpEntryImpulses } from './impulses';
import { SwingingDoor } from '../types';
import { getGetUpVulnerability } from './getUpRecovery';
import { interruptGetUp, tryInterruptGetUp } from './impulses';
import {
  RagdollInternalContext,
  RigidSegment,
  SEG,
  SEG_COUNT,
} from './types';
import { applyBodyDeltaQuat, closestPointsSegmentSegment } from './xpbdSolver';

export function cacheNearbyColliders(ctx: RagdollInternalContext): void {
  const pel = ctx.bodies[SEG.PELVIS].pos;
  ctx.nearbyColliders.length = 0;
  const minX = pel.x - 3.8;
  const maxX = pel.x + 3.8;
  const minY = pel.y - 3.6;
  const maxY = pel.y + 3.4;
  const minZ = pel.z - 3.8;
  const maxZ = pel.z + 3.8;

  for (let i = 0; i < ctx.colliders.length; i++) {
    const b = ctx.colliders[i];
    if (
      b.maxX >= minX &&
      b.minX <= maxX &&
      b.maxY >= minY &&
      b.minY <= maxY &&
      b.maxZ >= minZ &&
      b.minZ <= maxZ
    ) {
      ctx.nearbyColliders.push(b);
    }
  }
}

export function sampleLocalGround(
  ctx: RagdollInternalContext,
  x: number,
  z: number,
  refY: number,
  maxStepUp = 0.36,
  supportRadius = 0.04,
  outSlopeNormal?: { ny: number; nz: number }
): number {
  let maxFloor = ctx.baseGroundSampler ? ctx.baseGroundSampler(x, z) : 0.02;
  if (outSlopeNormal) {
    outSlopeNormal.ny = 1;
    outSlopeNormal.nz = 0;
  }

  // Collide cleanly with real box colliders including physical stair steps (no hollow ramp sinking)
  const rSq = supportRadius * supportRadius;
  const stairTol = Math.max(maxStepUp, 0.095);
  for (let i = 0; i < ctx.nearbyColliders.length; i++) {
    const box = ctx.nearbyColliders[i];
    const cx = THREE.MathUtils.clamp(x, box.minX, box.maxX);
    const cz = THREE.MathUtils.clamp(z, box.minZ, box.maxZ);
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz <= rSq) {
      const tol = box.isStairStep ? stairTol : maxStepUp;
      if (box.maxY <= refY + tol && box.maxY > maxFloor) {
        maxFloor = box.maxY;
      }
    }
  }
  return maxFloor;
}

const _doorProbe = { rProj: 0, dist: 0, nx: 0, nz: 0, normX: 0, normZ: 0 };
const _segAxis = new THREE.Vector3();
const _segP0 = new THREE.Vector3();
const _segP1 = new THREE.Vector3();
const _segW0 = new THREE.Vector3();
const _segW1 = new THREE.Vector3();
const _doorP0 = new THREE.Vector3();
const _doorP1 = new THREE.Vector3();
const _cSeg = new THREE.Vector3();
const _cDoor = new THREE.Vector3();
const _doorRefPos = new THREE.Vector3();

function evalDoorProbeWithRef(
  door: SwingingDoor,
  px: number,
  pz: number,
  minDist: number,
  refX: number,
  refZ: number,
  hasRef: boolean
): boolean {
  const c = Math.cos(door.angle);
  const s = Math.sin(door.angle);
  const leafX = door.closedDirX * c + door.closedDirZ * s;
  const leafZ = -door.closedDirX * s + door.closedDirZ * c;
  const normX = leafZ;
  const normZ = -leafX;
  const relX = px - door.hingeX;
  const relZ = pz - door.hingeZ;
  const alongLeaf = relX * leafX + relZ * leafZ;
  const rProj = THREE.MathUtils.clamp(alongLeaf, 0, door.width);
  const dx = px - (door.hingeX + leafX * rProj);
  const dz = pz - (door.hingeZ + leafZ * rProj);
  const dist = Math.hypot(dx, dz);
  const signedDist = relX * normX + relZ * normZ;

  if (hasRef && rProj > 0.025 && rProj < door.width - 0.025) {
    const refSigned = (refX - door.hingeX) * normX + (refZ - door.hingeZ) * normZ;
    if (Math.abs(refSigned) > 0.015) {
      const refSign = refSigned >= 0 ? 1 : -1;
      const crossed = signedDist * refSign < 0 && Math.abs(signedDist) < minDist + 0.16;
      if (crossed) {
        _doorProbe.rProj = rProj;
        _doorProbe.dist = signedDist * refSign; // negative so minDist - dist pushes back past centerline
        _doorProbe.nx = normX * refSign;
        _doorProbe.nz = normZ * refSign;
        _doorProbe.normX = normX;
        _doorProbe.normZ = normZ;
        return true;
      }
      if (dist >= minDist) return false;
      _doorProbe.rProj = rProj;
      _doorProbe.dist = dist;
      _doorProbe.nx = dist > 1e-5 ? dx / dist : normX * refSign;
      _doorProbe.nz = dist > 1e-5 ? dz / dist : normZ * refSign;
      _doorProbe.normX = normX;
      _doorProbe.normZ = normZ;
      return true;
    }
  }

  if (dist >= minDist) return false;
  const sideSign = signedDist >= 0 ? 1 : -1;
  _doorProbe.rProj = rProj;
  _doorProbe.dist = dist;
  _doorProbe.nx = dist > 1e-5 ? dx / dist : normX * sideSign;
  _doorProbe.nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
  _doorProbe.normX = normX;
  _doorProbe.normZ = normZ;
  return true;
}

function evalDoorProbe(door: SwingingDoor, px: number, pz: number, minDist: number): boolean {
  return evalDoorProbeWithRef(door, px, pz, minDist, px, pz, false);
}

function getDoorSideReference(
  ctx: RagdollInternalContext,
  segIdx: number,
  b: RigidSegment,
  door: SwingingDoor,
  localPt: THREE.Vector3 | null,
  outRef: THREE.Vector3
): boolean {
  const c = Math.cos(door.angle);
  const s = Math.sin(door.angle);
  const leafX = door.closedDirX * c + door.closedDirZ * s;
  const leafZ = -door.closedDirX * s + door.closedDirZ * c;
  const normX = leafZ;
  const normZ = -leafX;
  const minClear = door.thickness * 0.5 + 0.015;

  if (localPt) {
    ctx._vWorkB.copy(localPt).applyQuaternion(b.prevQuat).add(b.prevPos);
  } else {
    ctx._vWorkB.copy(b.prevPos);
  }
  const prevRelX = ctx._vWorkB.x - door.hingeX;
  const prevRelZ = ctx._vWorkB.z - door.hingeZ;
  const prevAlong = prevRelX * leafX + prevRelZ * leafZ;
  const prevSigned = prevRelX * normX + prevRelZ * normZ;
  if (
    prevAlong >= -0.30 &&
    prevAlong <= door.width + 0.30 &&
    Math.abs(prevSigned) > minClear
  ) {
    outRef.copy(ctx._vWorkB);
    return true;
  }

  const isLeg =
    segIdx === SEG.L_THIGH ||
    segIdx === SEG.L_SHIN ||
    segIdx === SEG.L_FOOT ||
    segIdx === SEG.R_THIGH ||
    segIdx === SEG.R_SHIN ||
    segIdx === SEG.R_FOOT;
  const coreA = ctx.bodies[isLeg ? SEG.PELVIS : SEG.CHEST].pos;
  const coreB = ctx.bodies[isLeg ? SEG.CHEST : SEG.PELVIS].pos;

  const aRelX = coreA.x - door.hingeX;
  const aRelZ = coreA.z - door.hingeZ;
  const aAlong = aRelX * leafX + aRelZ * leafZ;
  const aSigned = aRelX * normX + aRelZ * normZ;
  if (aAlong >= -0.45 && aAlong <= door.width + 0.45 && Math.abs(aSigned) > 0.02) {
    outRef.copy(coreA);
    return true;
  }

  const bRelX = coreB.x - door.hingeX;
  const bRelZ = coreB.z - door.hingeZ;
  const bAlong = bRelX * leafX + bRelZ * leafZ;
  const bSigned = bRelX * normX + bRelZ * normZ;
  if (bAlong >= -0.45 && bAlong <= door.width + 0.45 && Math.abs(bSigned) > 0.02) {
    outRef.copy(coreB);
    return true;
  }

  return false;
}

const _standClearanceOut: [number, number] = [0, 0];

export function resolveHorizontalStandClearance(
  ctx: RagdollInternalContext,
  x: number,
  z: number,
  floorY: number,
  radius = 0.34,
  standHeight = 1.82
): [number, number] {
  let rx = THREE.MathUtils.clamp(x, -44, 44);
  let rz = THREE.MathUtils.clamp(z, -44, 44);

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < ctx.nearbyColliders.length; i++) {
      const box = ctx.nearbyColliders[i];
      if (box.isStairStep) continue;
      if (box.maxY <= floorY + 0.32 || box.minY >= floorY + standHeight) continue;
      const cx = THREE.MathUtils.clamp(rx, box.minX, box.maxX);
      const cz = THREE.MathUtils.clamp(rz, box.minZ, box.maxZ);
      const dx = rx - cx;
      const dz = rz - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < radius * radius) {
        if (dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const pen = radius - d;
          rx += (dx / d) * pen;
          rz += (dz / d) * pen;
        } else {
          const penL = Math.abs(rx - box.minX);
          const penR = Math.abs(box.maxX - rx);
          const penF = Math.abs(rz - box.minZ);
          const penB = Math.abs(box.maxZ - rz);
          const m = Math.min(penL, penR, penF, penB);
          if (m === penL) rx = box.minX - radius;
          else if (m === penR) rx = box.maxX + radius;
          else if (m === penF) rz = box.minZ - radius;
          else rz = box.maxZ + radius;
        }
      }
    }

    for (let i = 0; i < ctx.doors.length; i++) {
      const door = ctx.doors[i];
      if (door.baseY + door.height <= floorY + 0.16 || door.baseY >= floorY + 1.82) continue;
      const minD = radius + door.thickness * 0.5;
      if (evalDoorProbe(door, rx, rz, minD)) {
        rx += _doorProbe.nx * (minD - _doorProbe.dist);
        rz += _doorProbe.nz * (minD - _doorProbe.dist);
      }
    }
  }

  _standClearanceOut[0] = THREE.MathUtils.clamp(rx, -44, 44);
  _standClearanceOut[1] = THREE.MathUtils.clamp(rz, -44, 44);
  return _standClearanceOut;
}

export function sampleLocalCeilingHeight(
  ctx: RagdollInternalContext,
  x: number,
  z: number,
  floorY: number,
  radius = 0.28
): number {
  let minHeadroom = Infinity;
  const rSq = radius * radius;
  for (let i = 0; i < ctx.nearbyColliders.length; i++) {
    const box = ctx.nearbyColliders[i];
    if (box.isStairStep) continue;
    if (box.minY < floorY + 0.32) continue;
    const cx = THREE.MathUtils.clamp(x, box.minX, box.maxX);
    const cz = THREE.MathUtils.clamp(z, box.minZ, box.maxZ);
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz <= rSq) {
      const headroom = box.minY - floorY;
      if (headroom < minHeadroom) {
        minHeadroom = headroom;
      }
    }
  }
  return minHeadroom;
}

export interface CylinderObstaclePush {
  pushX: number;
  pushZ: number;
  speed: number;
}

const _cylPushOut: CylinderObstaclePush = { pushX: 0, pushZ: 0, speed: 0 };

export function resolveCylinderObstacle(
  ctx: RagdollInternalContext,
  cx: number,
  cz: number,
  cr: number,
  minY: number,
  maxY: number,
  softYield = 0
): CylinderObstaclePush | null {
  if (ctx.mode === 'CALM') return null;
  let pushX = 0;
  let pushZ = 0;
  let maxInto = 0;
  let hadHit = false;
  const bodyResScale = 1 - THREE.MathUtils.clamp(softYield, 0, 0.8);

  for (let k = 0; k < SEG_COUNT; k++) {
    const b = ctx.bodies[k];
    if (b.pos.y + b.radius < minY || b.pos.y - b.radius > maxY) continue;
    const dx = b.pos.x - cx;
    const dz = b.pos.z - cz;
    const minD = b.radius + cr;
    const d = Math.hypot(dx, dz);
    if (d < minD) {
      const nx = d > 1e-4 ? dx / d : 1;
      const nz = d > 1e-4 ? dz / d : 0;
      const pen = minD - d;
      b.pos.x += nx * pen * bodyResScale;
      b.pos.z += nz * pen * bodyResScale;
      b.touchedCollider = true;
      const into = b.vel.x * nx + b.vel.z * nz;
      if (into < 0) {
        b.vel.x -= (1.05 * bodyResScale) * into * nx;
        b.vel.z -= (1.05 * bodyResScale) * into * nz;
        if (-into > maxInto) {
          maxInto = -into;
        }
        recordRagdollImpact(ctx, b, -into, nx, 0, nz);
      }
      pushX -= nx * pen;
      pushZ -= nz * pen;
      hadHit = true;
    }
  }
  if (!hadHit) return null;
  _cylPushOut.pushX = pushX;
  _cylPushOut.pushZ = pushZ;
  _cylPushOut.speed = maxInto;
  return _cylPushOut;
}

function recordRagdollImpact(
  ctx: RagdollInternalContext,
  b: RigidSegment,
  inwardSpeed: number,
  nx: number,
  ny: number,
  nz: number,
  isExternalStrike = false
): void {
  // Never take self-inflicted world collision damage while standing up (GET_UP) or during initial entry settle
  if (!isExternalStrike) {
    if (ctx.mode !== 'LIMP') return;
    if (ctx.limpTimer < 0.08) return;
  } else if (ctx.mode !== 'LIMP' && ctx.mode !== 'GET_UP') {
    return;
  }

  const comInward = -(ctx._comVel.x * nx + ctx._comVel.y * ny + ctx._comVel.z * nz);
  const comMag = ctx._comVel.length();
  const isCore =
    b === ctx.bodies[SEG.PELVIS] ||
    b === ctx.bodies[SEG.SPINE] ||
    b === ctx.bodies[SEG.CHEST] ||
    b === ctx.bodies[SEG.HEAD];

  // Blend true COM kinetic velocity with damped segment velocity so limb-whip / XPBD snap never instakills
  const effectiveSpeed = isExternalStrike
    ? Math.max(0, inwardSpeed)
    : Math.min(
        Math.max(0, comInward * 0.72 + Math.max(0, inwardSpeed) * 0.28) * (isCore ? 1.0 : 0.88),
        comMag * 1.25 + 1.2
      );

  if (effectiveSpeed > 4.2 && effectiveSpeed > ctx.impactPeakSpeed) {
    ctx.impactPeakSpeed = effectiveSpeed;
  }
}

export function sampleBodySupportHeight(
  ctx: RagdollInternalContext,
  x: number,
  z: number,
  supportRadius: number,
  maxSupportY: number
): number {
  if (ctx.mode !== 'LIMP' && ctx.mode !== 'GET_UP') return -Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    if (b.radius < 0.044) continue;
    const topY = b.pos.y + b.radius * 0.88;
    if (topY > maxSupportY) continue;
    const dx = x - b.pos.x;
    const dz = z - b.pos.z;
    const r = b.radius + supportRadius + 0.05;
    if (dx * dx + dz * dz <= r * r && topY > maxH) {
      maxH = topY;
    }
  }
  return maxH;
}

export interface PlayerPushAirBangContact {
  nx: number;
  nz: number;
  relInto: number;
  preVx: number;
  preVy: number;
  preVz: number;
  contactX: number;
  contactY: number;
  contactZ: number;
}

const _playerPushAirBangOut: PlayerPushAirBangContact = {
  nx: 0,
  nz: 0,
  relInto: 0,
  preVx: 0,
  preVy: 0,
  preVz: 0,
  contactX: 0,
  contactY: 0,
  contactZ: 0,
};

function isArmSegmentIndex(segIdx: number): boolean {
  return (
    segIdx === SEG.L_UPPER_ARM ||
    segIdx === SEG.L_FORE_ARM ||
    segIdx === SEG.L_HAND ||
    segIdx === SEG.R_UPPER_ARM ||
    segIdx === SEG.R_FORE_ARM ||
    segIdx === SEG.R_HAND
  );
}

const STAND_OVER_CORE_INDICES = [
  SEG.PELVIS,
  SEG.SPINE,
  SEG.CHEST,
  SEG.HEAD,
  SEG.L_THIGH,
  SEG.R_THIGH,
] as const;

export function resolveStandingPlayerPush(
  ctx: RagdollInternalContext,
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  playerRadius: number,
  playerHeight: number,
  dt: number,
  airborne = false,
  preAirVy = vel.y
): PlayerPushAirBangContact | null {
  if (ctx.mode === 'CALM' || ctx.mode === 'ACTIVE_STAND') return null;

  const effVy = Math.min(vel.y, preAirVy);
  const pel = ctx.bodies[SEG.PELVIS];
  const chest = ctx.bodies[SEG.CHEST];
  const head = ctx.bodies[SEG.HEAD];
  const minCoreY = Math.min(pel.pos.y, chest.pos.y, head.pos.y);

  // 1. Check if player is standing ON or directly OVER the NPC (adds weight & probably ragdolls rising GET_UP)
  let standingOver = false;
  for (let k = 0; k < STAND_OVER_CORE_INDICES.length; k++) {
    const b = ctx.bodies[STAND_OVER_CORE_INDICES[k]];
    const dx = pos.x - b.pos.x;
    const dz = pos.z - b.pos.z;
    const overRadius = playerRadius + b.radius + (airborne ? 0.12 : 0.03);
    if (
      dx * dx + dz * dz <= overRadius * overRadius &&
      pos.y >= b.pos.y - (airborne ? 0.05 : 0.01) &&
      pos.y <= b.pos.y + b.radius + 0.45 &&
      pos.y + playerHeight >= minCoreY - 0.12
    ) {
      standingOver = true;
      break;
    }
  }

  if (standingOver) {
    ctx.pinnedByPlayerTimer = Math.max(ctx.pinnedByPlayerTimer, 0.25);
    if (ctx.mode === 'GET_UP') {
      const p = ctx.getUpTimer / Math.max(0.1, ctx.getUpDuration);
      if (ctx.getUpTimer >= 0.18 && p < 0.96 && ctx.pinCollapseCooldown <= 0) {
        ctx.pinCollapseCooldown = 0.24;
        const meter = getGetUpVulnerability(ctx);
        const pinRagdollProb = airborne && effVy < -0.55 ? 1.0 : THREE.MathUtils.lerp(0.38, 0.88, meter);
        if (Math.random() < pinRagdollProb) {
          interruptGetUp(ctx, vel.x * 0.4, -2.0, vel.z * 0.4, 2.2);
        } else {
          ctx.standBalanceDeficit = Math.min(1.5, ctx.standBalanceDeficit + 0.16);
        }
      }
    }
    if (airborne && (effVy < -0.35 || (Math.hypot(vel.x, vel.z) >= 3.0 && effVy < 1.8))) {
      _playerPushAirBangOut.nx = -Math.sin(ctx.currentYaw);
      _playerPushAirBangOut.nz = -Math.cos(ctx.currentYaw);
      _playerPushAirBangOut.relInto = Math.max(2.8, Math.hypot(vel.x, vel.z) + Math.max(0, -effVy) * 0.65);
      _playerPushAirBangOut.preVx = vel.x;
      _playerPushAirBangOut.preVy = effVy;
      _playerPushAirBangOut.preVz = vel.z;
      _playerPushAirBangOut.contactX = pel.pos.x;
      _playerPushAirBangOut.contactY = pel.pos.y + 0.12;
      _playerPushAirBangOut.contactZ = pel.pos.z;
      return _playerPushAirBangOut;
    }
    // Push down overlapped core segments into the ground under player's weight
    for (let k = 0; k < STAND_OVER_CORE_INDICES.length; k++) {
      const b = ctx.bodies[STAND_OVER_CORE_INDICES[k]];
      const dx = b.pos.x - pos.x;
      const dz = b.pos.z - pos.z;
      const r = playerRadius + b.radius + 0.14;
      if (dx * dx + dz * dz <= r * r && b.pos.y <= pos.y + 0.36) {
        const floorY = sampleLocalGround(ctx, b.pos.x, b.pos.z, b.pos.y + 0.15, 0.08);
        if (b.pos.y > floorY + b.radius + 0.025) {
          b.vel.y = Math.min(b.vel.y, -1.2) - 10.5 * dt;
          b.pos.y = Math.max(floorY + b.radius, b.pos.y - Math.min(0.03, 0.45 * dt));
        } else {
          b.vel.y = Math.min(b.vel.y, 0);
        }
        // Drag slightly if player walks/twists on top
        b.vel.x += vel.x * Math.min(1, 3.2 * dt);
        b.vel.z += vel.z * Math.min(1, 3.2 * dt);
      }
    }
  }

  // 2. Horizontal walking/sprinting/jumping push & collision across all 17 segments
  const playerSpeed = Math.hypot(vel.x, vel.z);
  let airBangContact: PlayerPushAirBangContact | null = null;
  const preVx = vel.x;
  const preVy = effVy;
  const preVz = vel.z;
  const preMode = ctx.mode;

  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    if (b.pos.y + b.radius <= pos.y || b.pos.y - b.radius >= pos.y + playerHeight) {
      continue;
    }
    const dx = b.pos.x - pos.x;
    const dz = b.pos.z - pos.z;
    const minD = playerRadius + b.radius + 0.03;
    const dist = Math.hypot(dx, dz);
    if (dist >= minD) continue;

    const nx = dist > 1e-4 ? dx / dist : Math.sin(ctx.currentYaw);
    const nz = dist > 1e-4 ? dz / dist : Math.cos(ctx.currentYaw);
    const pen = minD - dist;
    const isAtFootStepHeight = b.pos.y <= pos.y + 0.30;
    const isArmSeg = isArmSegmentIndex(i);

    if (isAtFootStepHeight) {
      // Player feet either step on top of torso OR nudge/kick lying limbs forward
      const footAboveCore = pos.y >= b.pos.y + b.radius * 0.45;
      if (!footAboveCore && playerSpeed > 0.18) {
        const pushScale = THREE.MathUtils.clamp(playerSpeed * 0.72, 0.55, 3.8);
        b.pos.x += nx * pen * 0.65;
        b.pos.z += nz * pen * 0.65;
        b.vel.x += nx * pushScale * Math.min(1, dt * 16) + vel.x * Math.min(0.45, dt * 9);
        b.vel.z += nz * pushScale * Math.min(1, dt * 16) + vel.z * Math.min(0.45, dt * 9);
        b.vel.y += Math.min(0.45, playerSpeed * 0.08);
        ctx.limpSettleTimer = 0;
      }
    } else if (isArmSeg) {
      // GTA 5 rule: clipping/brushing only an arm deflects the arm freely without triggering ragdoll
      b.pos.x += nx * pen * 0.92;
      b.pos.z += nz * pen * 0.92;
      const relInto = vel.x * nx + vel.z * nz - (b.vel.x * nx + b.vel.z * nz);
      if (relInto > 0) {
        b.vel.x += nx * relInto * 0.85 + vel.x * 0.15;
        b.vel.z += nz * relInto * 0.85 + vel.z * 0.15;
        ctx.limpSettleTimer = 0;
      }
    } else {
      // Mid/upper core obstacle (e.g. rising GET_UP body or airborne/against-wall ragdoll): true two-way push
      b.pos.x += nx * pen * 0.78;
      b.pos.z += nz * pen * 0.78;
      pos.x -= nx * pen * 0.22;
      pos.z -= nz * pen * 0.22;

      const relInto = vel.x * nx + vel.z * nz - (b.vel.x * nx + b.vel.z * nz);
      if (relInto > 0) {
        const imp = relInto * 0.92;
        b.vel.x += nx * imp + vel.x * 0.18;
        b.vel.z += nz * imp + vel.z * 0.18;
        vel.x -= nx * relInto * 0.28;
        vel.z -= nz * relInto * 0.28;
        ctx.limpSettleTimer = 0;

        if (airborne && relInto >= 2.2) {
          if (preMode === 'GET_UP' && ctx.getUpBumpCooldown <= 0) {
            ctx.getUpBumpCooldown = 0.25;
            tryInterruptGetUp(
              ctx,
              nx * relInto * 1.45,
              -0.4,
              nz * relInto * 1.45,
              Math.max(2.4, relInto * 1.2)
            );
          }
          if (!airBangContact || relInto > airBangContact.relInto) {
            _playerPushAirBangOut.nx = -nx;
            _playerPushAirBangOut.nz = -nz;
            _playerPushAirBangOut.relInto = relInto;
            _playerPushAirBangOut.preVx = preVx;
            _playerPushAirBangOut.preVy = preVy;
            _playerPushAirBangOut.preVz = preVz;
            _playerPushAirBangOut.contactX = b.pos.x - nx * b.radius;
            _playerPushAirBangOut.contactY = b.pos.y;
            _playerPushAirBangOut.contactZ = b.pos.z - nz * b.radius;
            airBangContact = _playerPushAirBangOut;
          }
        } else if (preMode === 'GET_UP' && relInto > 2.9 && ctx.getUpBumpCooldown <= 0) {
          ctx.getUpBumpCooldown = 0.25;
          tryInterruptGetUp(ctx, nx * relInto * 1.4, -0.4, nz * relInto * 1.4, relInto * 1.15);
        }
      }
    }
  }

  return airBangContact;
}

function applyWorldPushToPoint(
  ctx: RagdollInternalContext,
  b: RigidSegment,
  r: THREE.Vector3,
  nx: number,
  ny: number,
  nz: number,
  pen: number
): void {
  // Generalized inverse mass along normal n = (nx, ny, nz)
  const cx = r.y * nz - r.z * ny;
  const cy = r.z * nx - r.x * nz;
  const cz = r.x * ny - r.y * nx;
  const w = b.invMass + (cx * cx + cy * cy + cz * cz) * b.invInertia;
  if (w <= 1e-8) return;

  const corr = pen / w;
  b.pos.x += nx * corr * b.invMass;
  b.pos.y += ny * corr * b.invMass;
  b.pos.z += nz * corr * b.invMass;

  const iScale = corr * b.invInertia * 0.72;
  applyBodyDeltaQuat(ctx, b, cx * iScale, cy * iScale, cz * iScale);
}

function solveProbeWorldContact(
  ctx: RagdollInternalContext,
  segIdx: number,
  b: RigidSegment,
  localPt: THREE.Vector3,
  rad: number,
  recordImpact = true,
  allowDynamic = true
): void {
  ctx._rA.copy(localPt).applyQuaternion(b.quat);
  const wx = b.pos.x + ctx._rA.x;
  const wy = b.pos.y + ctx._rA.y;
  const wz = b.pos.z + ctx._rA.z;

  // 1. Floor & stair step tread support (measure from probe bottom so spheres rest cleanly on actual steps)
  const prevBottomY = b.prevPos.y + ctx._rA.y - rad;
  const curBottomY = wy - rad;
  const isStandFoot =
    ctx.mode === 'ACTIVE_STAND' &&
    (segIdx === SEG.L_SHIN ||
      segIdx === SEG.R_SHIN ||
      segIdx === SEG.L_FOOT ||
      segIdx === SEG.R_FOOT);
  const isGetUpIkFoot =
    ctx.mode === 'GET_UP' &&
    ctx.standStaggerTimer <= 0 &&
    ctx.pinnedByPlayerTimer <= 0 &&
    ctx.getUpTimer >= ctx.getUpDuration * 0.24 &&
    (segIdx === SEG.L_FOOT || segIdx === SEG.R_FOOT);
  const floorY = sampleLocalGround(
    ctx,
    wx,
    wz,
    Math.max(curBottomY, prevBottomY) + 0.04,
    isStandFoot ? 0.30 : isGetUpIkFoot ? 0.36 : 0.06,
    isStandFoot || isGetUpIkFoot ? 0.08 : Math.min(rad * 0.88, 0.11),
    ctx._floorNormalTmp
  );
  const distAboveFloorPlane = wy - floorY;
  if (distAboveFloorPlane < rad) {
    const pen = rad - distAboveFloorPlane;
    b.touchedGround = true;

    if (recordImpact && ctx.mode === 'LIMP') {
      const probeInward = -b.preVel.y;
      recordRagdollImpact(ctx, b, probeInward, 0, 1, 0);
    }

    applyWorldPushToPoint(ctx, b, ctx._rA, 0, 1, 0, pen);
  }

  // 2. Full 3D AABB contacts against walls, crates, overhead beams, hurdles, & stair risers (zero edge blindspots)
  const prevWx = b.prevPos.x + ctx._rA.x;
  const prevWz = b.prevPos.z + ctx._rA.z;
  for (let i = 0; i < ctx.nearbyColliders.length; i++) {
    const box = ctx.nearbyColliders[i];
    if (wy + rad <= box.minY || wy - rad >= box.maxY) continue;
    if (box.isStairStep && box.maxY <= floorY + 0.015) continue;
    if (!box.isStairStep && box.maxY <= floorY + 0.008 && wy - rad >= box.maxY - 0.015) continue;
    if (isStandFoot && box.maxY <= ctx.lastGroundCheckY + 0.32) continue;

    const cx = THREE.MathUtils.clamp(wx, box.minX, box.maxX);
    const cz = THREE.MathUtils.clamp(wz, box.minZ, box.maxZ);
    const cy = THREE.MathUtils.clamp(wy, box.minY, box.maxY);
    const dx = wx - cx;
    const dy = wy - cy;
    const dz = wz - cz;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < rad * rad) {
      let nx = 0;
      let ny = 0;
      let nz = 0;
      let pen = 0;
      if (dSq > 1e-8) {
        const d = Math.sqrt(dSq);
        nx = dx / d;
        ny = dy / d;
        nz = dz / d;
        pen = rad - d;
      } else {
        const penL = Math.abs(wx - box.minX);
        const penR = Math.abs(box.maxX - wx);
        const penB = Math.abs(wy - box.minY);
        const penT = Math.abs(box.maxY - wy);
        const penF = Math.abs(wz - box.minZ);
        const penBk = Math.abs(box.maxZ - wz);
        const m = Math.min(penL, penR, penB, penT, penF, penBk);
        if (m === penL) nx = -1;
        else if (m === penR) nx = 1;
        else if (m === penB) ny = -1;
        else if (m === penT) ny = 1;
        else if (m === penF) nz = -1;
        else nz = 1;
        pen = rad + m;
      }

      if (box.isStairStep && curBottomY >= box.maxY - 0.055 && ny > 0.12) {
        nx = 0;
        ny = 1;
        nz = 0;
        pen = Math.max(0.001, box.maxY + rad - wy);
      } else if (ny > 0.18 && curBottomY < box.maxY - 0.04) {
        const hL = Math.hypot(nx, nz);
        if (hL > (box.isStairStep ? 1e-4 : 0.22)) {
          // Keep side wall/box/stair-riser contacts horizontal & non-launching while never clipping into obstacles
          ny = 0;
          nx /= hL;
          nz /= hL;
        }
      }

      // Thin-wall side consistency: prevent fast limbs from popping to the back side of thin walls/fences
      if (!box.isStairStep && Math.abs(ny) < 0.30) {
        const sizeX = box.maxX - box.minX;
        const sizeZ = box.maxZ - box.minZ;
        if (sizeX <= 0.42 && prevWz >= box.minZ - 0.08 && prevWz <= box.maxZ + 0.08) {
          const midX = 0.5 * (box.minX + box.maxX);
          const prevSide = prevWx - midX;
          if (Math.abs(prevSide) > sizeX * 0.5 && (wx - midX) * prevSide < 0) {
            nx = prevSide >= 0 ? 1 : -1;
            ny = 0;
            nz = 0;
            pen = rad + (nx > 0 ? Math.max(0, box.maxX - wx) : Math.max(0, wx - box.minX));
          }
        } else if (sizeZ <= 0.42 && prevWx >= box.minX - 0.08 && prevWx <= box.maxX + 0.08) {
          const midZ = 0.5 * (box.minZ + box.maxZ);
          const prevSide = prevWz - midZ;
          if (Math.abs(prevSide) > sizeZ * 0.5 && (wz - midZ) * prevSide < 0) {
            nx = 0;
            ny = 0;
            nz = prevSide >= 0 ? 1 : -1;
            pen = rad + (nz > 0 ? Math.max(0, box.maxZ - wz) : Math.max(0, wz - box.minZ));
          }
        }
      }

      b.touchedCollider = true;
      if (recordImpact && ctx.mode === 'LIMP') {
        const inwardSpd = -(b.preVel.x * nx + b.preVel.y * ny + b.preVel.z * nz);
        recordRagdollImpact(ctx, b, inwardSpd, nx, ny, nz);
      }

      applyWorldPushToPoint(ctx, b, ctx._rA, nx, ny, nz, pen);
    }
  }

  // 2b. Swinging door contacts (side-consistent so fast limbs never tunnel to the far side)
  for (let i = 0; i < ctx.doors.length; i++) {
    const door = ctx.doors[i];
    if (wy + rad <= door.baseY || wy - rad >= door.baseY + door.height) continue;
    const minDist = rad + door.thickness * 0.5;
    const hasRef = getDoorSideReference(ctx, segIdx, b, door, localPt, _doorRefPos);
    if (!evalDoorProbeWithRef(door, wx, wz, minDist, _doorRefPos.x, _doorRefPos.z, hasRef)) continue;

    b.touchedCollider = true;
    const { rProj, dist, nx, nz, normX, normZ } = _doorProbe;
    const pen = minDist - dist;
    const pushAlongNorm = -(nx * normX + nz * normZ);
    const leverage = Math.max(0.28, rProj);
    const doorVelIntoBody = door.angularVel * rProj * (nx * normX + nz * normZ);

    if (recordImpact && ctx.mode === 'LIMP') {
      recordRagdollImpact(
        ctx,
        b,
        -(b.preVel.x * nx + b.preVel.z * nz) + Math.max(0, doorVelIntoBody),
        nx,
        0,
        nz
      );
    }

    let swung = false;
    if (allowDynamic && rProj > 0.12 && Math.abs(pushAlongNorm) > 0.2) {
      const prevAngle = door.angle;
      const massFactor = THREE.MathUtils.clamp(0.065 / Math.max(0.02, b.invMass), 0.18, 1.0);
      const swingStep = (pushAlongNorm * pen * 0.72 * massFactor) / leverage;
      door.angle = THREE.MathUtils.clamp(prevAngle + swingStep, door.minAngle, door.maxAngle);
      door.pivot.rotation.y = door.angle;
      swung = Math.abs(door.angle - prevAngle) > 1e-5;

      const inwardSpeed = -(b.preVel.x * nx + b.preVel.z * nz);
      if (inwardSpeed > 0.1) {
        const targetAngVel = (pushAlongNorm * inwardSpeed * 0.95 * massFactor) / leverage;
        door.angularVel = pushAlongNorm > 0 ? Math.max(door.angularVel, targetAngVel) : Math.min(door.angularVel, targetAngVel);
      }
    }

    if (allowDynamic && doorVelIntoBody > 1.8) {
      b.vel.x += nx * doorVelIntoBody * 0.55;
      b.vel.z += nz * doorVelIntoBody * 0.55;
      if (ctx.mode === 'GET_UP' && doorVelIntoBody > 2.4 && ctx.getUpBumpCooldown <= 0) {
        ctx.getUpBumpCooldown = 0.25;
        tryInterruptGetUp(ctx, nx * doorVelIntoBody * 1.4, 0.2, nz * doorVelIntoBody * 1.4, doorVelIntoBody * 1.1);
      }
    }

    if (evalDoorProbeWithRef(door, wx, wz, minDist, _doorRefPos.x, _doorRefPos.z, hasRef)) {
      const remPen = minDist - _doorProbe.dist;
      applyWorldPushToPoint(ctx, b, ctx._rA, _doorProbe.nx, 0, _doorProbe.nz, swung ? remPen * 0.85 : remPen);
    }
  }

  // 3. Arena perimeter bounds (matches world.ts perimeter walls at ±48, inner face ±47.4)
  const bound = 47.35 - rad;
  if (wx < -bound || wx > bound) {
    const sign = wx < 0 ? 1 : -1;
    b.touchedCollider = true;
    if (recordImpact) recordRagdollImpact(ctx, b, -b.preVel.x * sign, sign, 0, 0);
    applyWorldPushToPoint(ctx, b, ctx._rA, sign, 0, 0, Math.abs(wx) - bound);
  }
  if (wz < -bound || wz > bound) {
    const sign = wz < 0 ? 1 : -1;
    b.touchedCollider = true;
    if (recordImpact) recordRagdollImpact(ctx, b, -b.preVel.z * sign, 0, 0, sign);
    applyWorldPushToPoint(ctx, b, ctx._rA, 0, 0, sign, Math.abs(wz) - bound);
  }
}

const LIMB_SWEEPER_PROBE_COUNT = 1;

function getLimbLocalEndProbe(ctx: RagdollInternalContext, segIdx: number, probePass: number): THREE.Vector3 | null {
  if (probePass === 0) return null;
  if (segIdx === SEG.L_THIGH || segIdx === SEG.R_THIGH) return ctx._vecThighBot;
  if (segIdx === SEG.L_SHIN || segIdx === SEG.R_SHIN) return ctx._vecShinBot;
  if (segIdx === SEG.L_UPPER_ARM || segIdx === SEG.R_UPPER_ARM) return ctx._vecUpperArmBot;
  if (segIdx === SEG.L_FORE_ARM || segIdx === SEG.R_FORE_ARM) return ctx._vecForeArmBot;
  return null;
}

export function resolveSweeperGeometryContacts(ctx: RagdollInternalContext): void {
  if (ctx.sweepers.length === 0) return;
  for (let sIdx = 0; sIdx < ctx.sweepers.length; sIdx++) {
    const sw = ctx.sweepers[sIdx];
    const armDirX = Math.cos(sw.angle);
    const armDirZ = -Math.sin(sw.angle);
    const armY = sw.baseY + sw.armHeight;

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = ctx.bodies[i];
      for (let pass = 0; pass <= LIMB_SWEEPER_PROBE_COUNT; pass++) {
        const localOff = getLimbLocalEndProbe(ctx, i, pass);
        if (pass > 0 && !localOff) continue;

        if (localOff) {
          ctx._rA.copy(localOff).applyQuaternion(b.quat);
          ctx._vWorkA.copy(b.pos).add(ctx._rA);
        } else {
          ctx._rA.set(0, 0, 0);
          ctx._vWorkA.copy(b.pos);
        }

        const segRad = pass > 0 ? b.radius * 0.85 : b.radius;
        if (Math.abs(ctx._vWorkA.y - armY) > sw.armRadius + segRad + 0.04) continue;

        const relX = ctx._vWorkA.x - sw.x;
        const relZ = ctx._vWorkA.z - sw.z;
        const proj = THREE.MathUtils.clamp(relX * armDirX + relZ * armDirZ, -0.70, sw.armLength);
        const cx = sw.x + armDirX * proj;
        const cz = sw.z + armDirZ * proj;
        const barRad = proj < -0.25 ? 0.20 : proj < 0 ? 0.14 : sw.armRadius;
        const dx = ctx._vWorkA.x - cx;
        const dy = ctx._vWorkA.y - armY;
        const dz = ctx._vWorkA.z - cz;
        const dist = Math.hypot(dx, dy, dz);
        const minD = segRad + barRad;
        if (dist < minD) {
          b.touchedCollider = true;
          b.touchedSweeper = true;
          const tanSign = sw.angularSpeed >= 0 ? 1 : -1;
          const tanX = -Math.sin(sw.angle) * tanSign * (proj >= 0 ? 1 : -1);
          const tanZ = -Math.cos(sw.angle) * tanSign * (proj >= 0 ? 1 : -1);
          const nx = dist > 1e-4 ? dx / dist : tanX;
          const ny = dist > 1e-4 ? dy / dist : 0;
          const nz = dist > 1e-4 ? dz / dist : tanZ;
          const pen = minD - dist;
          const tipSpd = Math.abs(sw.angularSpeed * proj);
          const barVx = tanX * tipSpd;
          const barVz = tanZ * tipSpd;
          const relInward = -((b.preVel.x - barVx) * nx + b.preVel.y * ny + (b.preVel.z - barVz) * nz);
          recordRagdollImpact(ctx, b, relInward, nx, ny, nz, true);
          applyWorldPushToPoint(ctx, b, ctx._rA, nx, ny, nz, pen);
        }
      }
    }
  }
}

const _sweeperLaunchTmp = { x: 0, y: 0, z: 0 };

export function applySweeperImpulses(ctx: RagdollInternalContext): void {
  if (ctx.sweepers.length === 0) return;
  for (let sIdx = 0; sIdx < ctx.sweepers.length; sIdx++) {
    const sw = ctx.sweepers[sIdx];
    const armDirX = Math.cos(sw.angle);
    const armDirZ = -Math.sin(sw.angle);
    const armY = sw.baseY + sw.armHeight;
    let hitCount = 0;
    let contactCount = 0;
    let avgVelX = 0;
    let avgVelZ = 0;
    let maxTipSpd = 0;

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = ctx.bodies[i];
      let segHitThisBar = false;
      for (let pass = 0; pass <= LIMB_SWEEPER_PROBE_COUNT; pass++) {
        const localOff = getLimbLocalEndProbe(ctx, i, pass);
        if (pass > 0 && !localOff) continue;

        if (localOff) {
          ctx._vWorkA.copy(localOff).applyQuaternion(b.quat).add(b.pos);
        } else {
          ctx._vWorkA.copy(b.pos);
        }

        const segRad = pass > 0 ? b.radius * 0.85 : b.radius;
        const barRad = sw.armRadius + 0.035;
        if (Math.abs(ctx._vWorkA.y - armY) > barRad + segRad + 0.05) continue;
        const relX = ctx._vWorkA.x - sw.x;
        const relZ = ctx._vWorkA.z - sw.z;
        const proj = THREE.MathUtils.clamp(relX * armDirX + relZ * armDirZ, -0.70, sw.armLength);
        if (Math.abs(proj) < sw.postRadius * 0.7) continue;
        const cx = sw.x + armDirX * proj;
        const cz = sw.z + armDirZ * proj;
        const dist = Math.hypot(ctx._vWorkA.x - cx, ctx._vWorkA.y - armY, ctx._vWorkA.z - cz);
        if (dist < segRad + barRad || b.touchedSweeper) {
          const dirSign = proj >= 0 ? 1 : -1;
          const tanSign = (sw.angularSpeed >= 0 ? 1 : -1) * dirSign;
          const tanX = -Math.sin(sw.angle) * tanSign;
          const tanZ = -Math.cos(sw.angle) * tanSign;
          const tipSpd = Math.abs(sw.angularSpeed * proj);
          const intoArm = b.vel.x * tanX + b.vel.z * tanZ;
          contactCount++;
          avgVelX += tanX * Math.max(1.2, tipSpd);
          avgVelZ += tanZ * Math.max(1.2, tipSpd);
          if (tipSpd > maxTipSpd) maxTipSpd = tipSpd;

          if (dist < segRad + barRad) {
            recordRagdollImpact(ctx, b, tipSpd - intoArm, tanX, 0, tanZ, true);
            if (intoArm < tipSpd * 0.92) {
              const kick = tipSpd * 1.05 - intoArm;
              b.vel.x += tanX * kick * 0.65;
              b.vel.z += tanZ * kick * 0.65;
              b.vel.y += Math.min(1.4, tipSpd * 0.16);
              b.angVel.x += tanZ * tipSpd * 1.1;
              b.angVel.z -= tanX * tipSpd * 1.1;
              hitCount++;
            }
          }
          segHitThisBar = true;
          break; // one impulse per segment per step
        }
      }
      if (segHitThisBar) {
        b.touchedSweeper = false;
      }
    }

    if ((hitCount > 0 || (contactCount > 0 && (ctx.mode === 'ACTIVE_STAND' || ctx.mode === 'GET_UP'))) && maxTipSpd > 0.45) {
      ctx.limpSettleTimer = 0;
      if ((ctx.mode === 'ACTIVE_STAND' || ctx.mode === 'GET_UP') && ctx.sweeperHitCooldown <= 0) {
        ctx.sweeperHitCooldown = 0.85;
        const denom = Math.max(1, contactCount);
        const ax = avgVelX / denom;
        const az = avgVelZ / denom;
        const dirLen = Math.hypot(ax, az) || 1;
        const nx = ax / dirLen;
        const nz = az / dirLen;
        const minFootY = Math.min(ctx.bodies[SEG.L_FOOT].pos.y, ctx.bodies[SEG.R_FOOT].pos.y) - 0.08;
        const hitH = THREE.MathUtils.clamp(armY - minFootY, 0.12, 1.75);
        const launchHoriz = THREE.MathUtils.clamp(maxTipSpd * 0.88, 2.2, 5.2);
        _sweeperLaunchTmp.x = nx * launchHoriz;
        _sweeperLaunchTmp.y = THREE.MathUtils.clamp(maxTipSpd * 0.28, 0.85, 2.1);
        _sweeperLaunchTmp.z = nz * launchHoriz;
        applyLimpEntryImpulses(
          ctx,
          ctx._comVel.x,
          ctx._comVel.y,
          ctx._comVel.z,
          nx,
          nz,
          ctx.currentYaw,
          ctx.allowAutoGetUp,
          false,
          false,
          'SWEEPER_HIT',
          hitH,
          _sweeperLaunchTmp
        );
        return;
      }
    }
  }
}

const ARM_PROBE_CHAINS = [
  [SEG.L_UPPER_ARM, SEG.L_FORE_ARM, SEG.L_HAND],
  [SEG.R_UPPER_ARM, SEG.R_FORE_ARM, SEG.R_HAND],
] as const;

const LEG_PROBE_CHAINS = [
  [SEG.L_THIGH, SEG.L_SHIN, SEG.L_FOOT],
  [SEG.R_THIGH, SEG.R_SHIN, SEG.R_FOOT],
] as const;

const DOOR_CAPSULE_SEGS: ReadonlyArray<readonly [number, number, number]> = [
  [SEG.SPINE, 0.10, 0.122],
  [SEG.CHEST, 0.13, 0.136],
  [SEG.L_UPPER_ARM, 0.13, 0.052],
  [SEG.L_FORE_ARM, 0.125, 0.045],
  [SEG.L_HAND, 0.055, 0.039],
  [SEG.R_UPPER_ARM, 0.13, 0.052],
  [SEG.R_FORE_ARM, 0.125, 0.045],
  [SEG.R_HAND, 0.055, 0.039],
  [SEG.L_THIGH, 0.19, 0.072],
  [SEG.L_SHIN, 0.185, 0.058],
  [SEG.R_THIGH, 0.19, 0.072],
  [SEG.R_SHIN, 0.185, 0.058],
];

function solveSegmentDoorContacts(
  ctx: RagdollInternalContext,
  recordImpact: boolean,
  allowDynamic: boolean
): void {
  if (ctx.doors.length === 0) return;

  for (let dIdx = 0; dIdx < ctx.doors.length; dIdx++) {
    const door = ctx.doors[dIdx];
    const c = Math.cos(door.angle);
    const s = Math.sin(door.angle);
    const leafX = door.closedDirX * c + door.closedDirZ * s;
    const leafZ = -door.closedDirX * s + door.closedDirZ * c;
    const normX = leafZ;
    const normZ = -leafX;
    const midDoorX = door.hingeX + leafX * door.width * 0.5;
    const midDoorZ = door.hingeZ + leafZ * door.width * 0.5;
    const halfThick = door.thickness * 0.5;
    const broadRad = door.width * 0.5 + halfThick + 0.55;
    const broadRadSq = broadRad * broadRad;

    _doorP0.set(door.hingeX, 0, door.hingeZ);
    _doorP1.set(door.hingeX + leafX * door.width, 0, door.hingeZ + leafZ * door.width);

    for (let k = 0; k < DOOR_CAPSULE_SEGS.length; k++) {
      const [segIdx, span, rad] = DOOR_CAPSULE_SEGS[k];
      const b = ctx.bodies[segIdx];
      if (b.pos.y + span + rad <= door.baseY || b.pos.y - span - rad >= door.baseY + door.height) {
        continue;
      }
      const bdx = b.pos.x - midDoorX;
      const bdz = b.pos.z - midDoorZ;
      if (bdx * bdx + bdz * bdz > broadRadSq) continue;

      _segAxis.set(0, 1, 0).applyQuaternion(b.quat);
      _segW0.copy(b.pos).addScaledVector(_segAxis, -span);
      _segW1.copy(b.pos).addScaledVector(_segAxis, span);
      if (
        Math.max(_segW0.y, _segW1.y) + rad <= door.baseY ||
        Math.min(_segW0.y, _segW1.y) - rad >= door.baseY + door.height
      ) {
        continue;
      }

      _segP0.set(_segW0.x, 0, _segW0.z);
      _segP1.set(_segW1.x, 0, _segW1.z);
      closestPointsSegmentSegment(_segP0, _segP1, _doorP0, _doorP1, _cSeg, _cDoor);

      const segDx = _segP1.x - _segP0.x;
      const segDz = _segP1.z - _segP0.z;
      const segLenSq = segDx * segDx + segDz * segDz;
      const sFrac =
        segLenSq > 1e-6
          ? THREE.MathUtils.clamp(
              ((_cSeg.x - _segP0.x) * segDx + (_cSeg.z - _segP0.z) * segDz) / segLenSq,
              0,
              1
            )
          : 0.5;
      const cY = _segW0.y + (_segW1.y - _segW0.y) * sFrac;
      if (cY + rad <= door.baseY || cY - rad >= door.baseY + door.height) continue;

      const rProj = THREE.MathUtils.clamp(
        (_cDoor.x - door.hingeX) * leafX + (_cDoor.z - door.hingeZ) * leafZ,
        0,
        door.width
      );
      const dx = _cSeg.x - _cDoor.x;
      const dz = _cSeg.z - _cDoor.z;
      const dist = Math.hypot(dx, dz);
      const minDist = rad + halfThick;

      const signedSeg = (_cSeg.x - door.hingeX) * normX + (_cSeg.z - door.hingeZ) * normZ;
      const hasRef = getDoorSideReference(ctx, segIdx, b, door, null, _doorRefPos);
      let nx = 0;
      let nz = 0;
      let pen = 0;

      if (hasRef && rProj > 0.025 && rProj < door.width - 0.025) {
        const refSigned =
          (_doorRefPos.x - door.hingeX) * normX + (_doorRefPos.z - door.hingeZ) * normZ;
        if (Math.abs(refSigned) > 0.015) {
          const refSign = refSigned >= 0 ? 1 : -1;
          const crossed = signedSeg * refSign < 0 && Math.abs(signedSeg) < minDist + 0.16;
          if (crossed) {
            nx = normX * refSign;
            nz = normZ * refSign;
            pen = minDist - signedSeg * refSign;
          } else if (dist < minDist) {
            nx = dist > 1e-5 ? dx / dist : normX * refSign;
            nz = dist > 1e-5 ? dz / dist : normZ * refSign;
            pen = minDist - dist;
          } else {
            continue;
          }
        } else if (dist < minDist) {
          const sideSign = signedSeg >= 0 ? 1 : -1;
          nx = dist > 1e-5 ? dx / dist : normX * sideSign;
          nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
          pen = minDist - dist;
        } else {
          continue;
        }
      } else {
        if (dist >= minDist) continue;
        const sideSign = signedSeg >= 0 ? 1 : -1;
        nx = dist > 1e-5 ? dx / dist : normX * sideSign;
        nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
        pen = minDist - dist;
      }

      b.touchedCollider = true;
      ctx._rA.set(_cSeg.x - b.pos.x, cY - b.pos.y, _cSeg.z - b.pos.z);

      const pushAlongNorm = -(nx * normX + nz * normZ);
      const leverage = Math.max(0.28, rProj);
      const doorVelIntoBody = door.angularVel * rProj * (nx * normX + nz * normZ);

      if (recordImpact && ctx.mode === 'LIMP') {
        recordRagdollImpact(
          ctx,
          b,
          -(b.preVel.x * nx + b.preVel.z * nz) + Math.max(0, doorVelIntoBody),
          nx,
          0,
          nz
        );
      }

      let swung = false;
      if (allowDynamic && rProj > 0.12 && Math.abs(pushAlongNorm) > 0.2) {
        const prevAngle = door.angle;
        const massFactor = THREE.MathUtils.clamp(0.065 / Math.max(0.02, b.invMass), 0.18, 1.0);
        const swingStep = (pushAlongNorm * pen * 0.72 * massFactor) / leverage;
        door.angle = THREE.MathUtils.clamp(prevAngle + swingStep, door.minAngle, door.maxAngle);
        door.pivot.rotation.y = door.angle;
        swung = Math.abs(door.angle - prevAngle) > 1e-5;

        const inwardSpeed = -(b.preVel.x * nx + b.preVel.z * nz);
        if (inwardSpeed > 0.1) {
          const targetAngVel = (pushAlongNorm * inwardSpeed * 0.95 * massFactor) / leverage;
          door.angularVel =
            pushAlongNorm > 0
              ? Math.max(door.angularVel, targetAngVel)
              : Math.min(door.angularVel, targetAngVel);
        }
      }

      if (allowDynamic && doorVelIntoBody > 1.8) {
        b.vel.x += nx * doorVelIntoBody * 0.55;
        b.vel.z += nz * doorVelIntoBody * 0.55;
        if (ctx.mode === 'GET_UP' && doorVelIntoBody > 2.4 && ctx.getUpBumpCooldown <= 0) {
          ctx.getUpBumpCooldown = 0.25;
          tryInterruptGetUp(
            ctx,
            nx * doorVelIntoBody * 1.4,
            0.2,
            nz * doorVelIntoBody * 1.4,
            doorVelIntoBody * 1.1
          );
        }
      }

      const appliedPen = swung ? pen * 0.72 : pen;
      applyWorldPushToPoint(ctx, b, ctx._rA, nx, 0, nz, appliedPen);
    }
  }
}

export interface PredictiveObstacleHit {
  hit: boolean;
  dist: number;
  timeToImpact: number;
  nx: number;
  ny: number;
  nz: number;
  isDoor: boolean;
}

export function samplePredictiveObstacleImpact(
  ctx: RagdollInternalContext,
  px: number,
  py: number,
  pz: number,
  vx: number,
  vy: number,
  vz: number,
  horizonSec: number,
  out: PredictiveObstacleHit
): boolean {
  out.hit = false;
  const spd = Math.hypot(vx, vz);
  if (spd < 1.15) return false;

  const rx = vx / spd;
  const rz = vz / spd;
  const maxD = Math.min(2.2, spd * horizonSec);
  const probeRad = 0.24;

  for (let step = 1; step <= 4; step++) {
    const frac = step * 0.25;
    const dist = maxD * frac;
    const sx = px + rx * dist;
    const sy = py + vy * (dist / spd);
    const sz = pz + rz * dist;

    for (let i = 0; i < ctx.doors.length; i++) {
      const door = ctx.doors[i];
      if (sy + 0.26 <= door.baseY || sy - 0.16 >= door.baseY + door.height) continue;
      const minD = probeRad + door.thickness * 0.5;
      if (evalDoorProbeWithRef(door, sx, sz, minD, px, pz, true)) {
        out.hit = true;
        out.dist = dist;
        out.timeToImpact = dist / spd;
        out.nx = _doorProbe.nx;
        out.ny = 0;
        out.nz = _doorProbe.nz;
        out.isDoor = true;
        return true;
      }
    }

    for (let i = 0; i < ctx.nearbyColliders.length; i++) {
      const box = ctx.nearbyColliders[i];
      if (box.isStairStep) continue;
      if (sy + 0.26 <= box.minY || sy - 0.16 >= box.maxY) continue;
      const cx = THREE.MathUtils.clamp(sx, box.minX, box.maxX);
      const cz = THREE.MathUtils.clamp(sz, box.minZ, box.maxZ);
      const dx = sx - cx;
      const dz = sz - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < probeRad * probeRad) {
        out.hit = true;
        out.dist = dist;
        out.timeToImpact = dist / spd;
        if (dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          out.nx = dx / d;
          out.nz = dz / d;
        } else {
          out.nx = -rx;
          out.nz = -rz;
        }
        out.ny = 0;
        out.isDoor = false;
        return true;
      }
    }
  }

  return false;
}

export function solveAllProbeContacts(
  ctx: RagdollInternalContext,
  recordImpact: boolean,
  allowDynamic: boolean
): void {
  const bodies = ctx.bodies;

  solveProbeWorldContact(ctx, SEG.PELVIS, bodies[SEG.PELVIS], ctx._ptZero, 0.118, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.PELVIS, bodies[SEG.PELVIS], ctx._ptPelvisFront, 0.088, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.PELVIS, bodies[SEG.PELVIS], ctx._ptPelvisBack, 0.088, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.PELVIS, bodies[SEG.PELVIS], ctx._vecPelvisToLHip, 0.092, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.PELVIS, bodies[SEG.PELVIS], ctx._vecPelvisToRHip, 0.092, recordImpact, allowDynamic);

  solveProbeWorldContact(ctx, SEG.SPINE, bodies[SEG.SPINE], ctx._ptZero, 0.125, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.SPINE, bodies[SEG.SPINE], ctx._ptSpineTop, 0.125, recordImpact, allowDynamic);

  solveProbeWorldContact(ctx, SEG.CHEST, bodies[SEG.CHEST], ctx._ptZero, 0.138, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.CHEST, bodies[SEG.CHEST], ctx._ptChestBot, 0.132, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.CHEST, bodies[SEG.CHEST], ctx._ptChestTop, 0.140, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.CHEST, bodies[SEG.CHEST], ctx._ptChestLeft, 0.095, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.CHEST, bodies[SEG.CHEST], ctx._ptChestRight, 0.095, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.CHEST, bodies[SEG.CHEST], ctx._vecChestToLSh, 0.084, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.CHEST, bodies[SEG.CHEST], ctx._vecChestToRSh, 0.084, recordImpact, allowDynamic);

  solveProbeWorldContact(ctx, SEG.NECK, bodies[SEG.NECK], ctx._ptZero, 0.060, recordImpact, allowDynamic);

  solveProbeWorldContact(ctx, SEG.HEAD, bodies[SEG.HEAD], ctx._ptZero, 0.118, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.HEAD, bodies[SEG.HEAD], ctx._ptHeadCrown, 0.100, recordImpact, allowDynamic);
  solveProbeWorldContact(ctx, SEG.HEAD, bodies[SEG.HEAD], ctx._ptHeadChin, 0.084, recordImpact, allowDynamic);

  for (let i = 0; i < ARM_PROBE_CHAINS.length; i++) {
    const chain = ARM_PROBE_CHAINS[i];
    const ua = bodies[chain[0]];
    const fa = bodies[chain[1]];
    const hd = bodies[chain[2]];
    solveProbeWorldContact(ctx, chain[0], ua, ctx._ptZero, 0.056, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[0], ua, ctx._ptUpperArmMid, 0.052, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[0], ua, ctx._vecUpperArmBot, 0.052, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[1], fa, ctx._ptZero, 0.048, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[1], fa, ctx._ptForeArmMid, 0.046, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[1], fa, ctx._vecForeArmBot, 0.044, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[2], hd, ctx._ptZero, 0.042, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[2], hd, ctx._ptHandTip, 0.038, recordImpact, allowDynamic);
  }
  for (let i = 0; i < LEG_PROBE_CHAINS.length; i++) {
    const chain = LEG_PROBE_CHAINS[i];
    const th = bodies[chain[0]];
    const sh = bodies[chain[1]];
    const ft = bodies[chain[2]];
    solveProbeWorldContact(ctx, chain[0], th, ctx._ptZero, 0.076, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[0], th, ctx._ptThighMid, 0.072, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[0], th, ctx._vecThighBot, 0.068, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[1], sh, ctx._ptZero, 0.062, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[1], sh, ctx._ptShinMid, 0.058, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[1], sh, ctx._vecShinBot, 0.056, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[2], ft, ctx._ptFootHeel, 0.042, recordImpact, allowDynamic);
    solveProbeWorldContact(ctx, chain[2], ft, ctx._ptFootToe, 0.042, recordImpact, allowDynamic);
  }

  solveSegmentDoorContacts(ctx, recordImpact, allowDynamic);
}

export function solveStaticSnapshotContacts(ctx: RagdollInternalContext): void {
  solveAllProbeContacts(ctx, false, false);
}

export function solveAllWorldContacts(ctx: RagdollInternalContext): void {
  solveAllProbeContacts(ctx, true, true);
  resolveSweeperGeometryContacts(ctx);
}
