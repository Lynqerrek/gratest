import * as THREE from 'three';
import { HitBodyPart, PunchStrikeType } from '../types';
import { getGetUpVulnerability } from './getUpRecovery';
import {
  LimpEntryStyle,
  normalizeAngleRad,
  RagdollInternalContext,
  SEG,
  SEG_COUNT,
} from './types';

const RIGHT_STRIKES = new Set<PunchStrikeType>([
  'RIGHT_CROSS',
  'RIGHT_BODY_CROSS',
  'RIGHT_HOOK',
  'RIGHT_BODY_HOOK',
  'RIGHT_OVERHAND',
  'RIGHT_DOWN_BACKFIST',
  'RIGHT_UPPERCUT',
  'RIGHT_ELBOW',
  'ROUNDHOUSE_KICK',
  'LOW_LEG_KICK',
  'STOMP',
]);
const BODY_HOOK_STRIKES = new Set<PunchStrikeType>([
  'RIGHT_BODY_HOOK',
  'LEFT_BODY_HOOK',
  'RIGHT_BODY_CROSS',
  'LEFT_SHOVEL_HOOK',
  'FRONT_PUSH_KICK',
  'LEFT_FRONT_PUSH_KICK',
  'CLINCH_KNEE',
  'LEFT_CLINCH_KNEE',
]);
const IMPULSE_LEG_SEGS = [
  SEG.L_THIGH,
  SEG.R_THIGH,
  SEG.L_SHIN,
  SEG.R_SHIN,
  SEG.L_FOOT,
  SEG.R_FOOT,
] as const;

const _wallHOut: [number, number] = [0, 0];
function clampWallH(
  vx: number,
  vz: number,
  keep: number,
  addX: number,
  addZ: number,
  tanSpd: number
): [number, number] {
  const rx = vx * keep + addX;
  const rz = vz * keep + addZ;
  const h = Math.hypot(rx, rz);
  const maxH = Math.max(tanSpd * 0.72 + 0.35, 0.65);
  if (h > maxH && h > 1e-5) {
    const s = maxH / h;
    _wallHOut[0] = rx * s;
    _wallHOut[1] = rz * s;
  } else {
    _wallHOut[0] = rx;
    _wallHOut[1] = rz;
  }
  return _wallHOut;
}

function addStandDeficit(
  ctx: RagdollInternalContext,
  strength: number,
  part?: HitBodyPart,
  strikeType?: PunchStrikeType,
  allowHeavyShoveBoost = false,
  isAirborneStrike = false
): void {
  if (part === 'L_ARM' || part === 'R_ARM') return;
  const isOverhand = strikeType === 'RIGHT_OVERHAND' || strikeType === 'LEFT_OVERHAND';
  const isLowKick = strikeType === 'LOW_LEG_KICK' || strikeType === 'LEFT_LOW_LEG_KICK';
  const isPowerKick =
    strikeType === 'FRONT_PUSH_KICK' ||
    strikeType === 'LEFT_FRONT_PUSH_KICK' ||
    strikeType === 'ROUNDHOUSE_KICK' ||
    strikeType === 'LEFT_ROUNDHOUSE_KICK';
  const baseDeficitAdd = !strikeType
    ? allowHeavyShoveBoost && strength >= 5.55
      ? 1.05
      : allowHeavyShoveBoost && strength >= 5.1
      ? Math.max(0.78, Math.min(1.02, strength * 0.19))
      : Math.min(0.32, strength * 0.085)
    : strikeType === 'JAB'
    ? 0.24
    : isLowKick || part === 'L_LEG' || part === 'R_LEG'
    ? 0.56
    : isPowerKick || isOverhand
    ? 0.52
    : 0.38;
  const deficitAdd =
    isAirborneStrike && strikeType ? baseDeficitAdd * 1.65 + 0.36 : baseDeficitAdd;
  ctx.standBalanceDeficit = Math.min(1.5, ctx.standBalanceDeficit + deficitAdd);
}

function getDropFlags(
  deficit: number,
  strength: number,
  part?: HitBodyPart,
  isAirborneStrike = false
) {
  if (part === 'L_ARM' || part === 'R_ARM') {
    return { legSweepDrop: false, heavyHeadDrop: false, slamDrop: false };
  }
  const legSweepDrop =
    (part === 'L_LEG' || part === 'R_LEG') &&
    deficit >= (isAirborneStrike ? 0.62 : 0.78) &&
    strength >= (isAirborneStrike ? 5.0 : 5.6);
  const heavyHeadDrop =
    part === 'HEAD' &&
    deficit >= (isAirborneStrike ? 0.68 : 0.86) &&
    strength >= (isAirborneStrike ? 5.4 : 6.0);
  const slamDrop = deficit >= (isAirborneStrike ? 0.78 : 0.98);
  return { legSweepDrop, heavyHeadDrop, slamDrop };
}

export function interruptGetUp(
  ctx: RagdollInternalContext,
  impWorldX: number,
  impWorldY: number,
  impWorldZ: number,
  strength = 2.0,
  hitBodyPart?: HitBodyPart
): boolean {
  if (ctx.mode !== 'GET_UP') return false;
  const len = Math.hypot(impWorldX, impWorldZ) || 1;
  const dx = impWorldX / len;
  const dz = impWorldZ / len;
  const tipAxisX = dz;
  const tipAxisZ = -dx;
  const pwr = THREE.MathUtils.clamp(strength / 3.4, 0.5, 2.2);

  ctx.mode = 'LIMP';
  ctx.getUpTimer = 0;
  ctx.getUpFinishedFlag = false;
  ctx.limpTimer = 0;
  ctx.limpSettleTimer = 0;
  ctx.limpAirTime = 0.08;
  ctx.anyGroundTouched = false;
  ctx.postStunTimer = 0;
  ctx.impactStunTimer = Math.max(ctx.impactStunTimer, 0.32);

  const pel = ctx.bodies[SEG.PELVIS];
  const sp = ctx.bodies[SEG.SPINE];
  const ch = ctx.bodies[SEG.CHEST];
  const nk = ctx.bodies[SEG.NECK];
  const hd = ctx.bodies[SEG.HEAD];
  pel.vel.x += dx * 1.45 * pwr;
  pel.vel.z += dz * 1.45 * pwr;
  pel.vel.y = Math.min(pel.vel.y, -1.1) + Math.min(0, impWorldY * 0.25);
  sp.vel.x += dx * 2.0 * pwr;
  sp.vel.z += dz * 2.0 * pwr;
  sp.vel.y += Math.max(-0.6, impWorldY * 0.15);
  ch.vel.x += dx * 2.6 * pwr;
  ch.vel.z += dz * 2.6 * pwr;
  ch.vel.y += Math.max(-0.5, impWorldY * 0.2);
  nk.vel.x += dx * 2.8 * pwr;
  nk.vel.z += dz * 2.8 * pwr;
  hd.vel.x += dx * 3.0 * pwr;
  hd.vel.z += dz * 3.0 * pwr;
  pel.angVel.set(tipAxisX * 2.6 * pwr, 0, tipAxisZ * 2.6 * pwr);
  sp.angVel.set(tipAxisX * 3.2 * pwr, 0, tipAxisZ * 3.2 * pwr);
  ch.angVel.set(tipAxisX * 4.2 * pwr, 0, tipAxisZ * 4.2 * pwr);
  nk.angVel.set(tipAxisX * 4.6 * pwr, 0, tipAxisZ * 4.6 * pwr);
  hd.angVel.set(tipAxisX * 5.0 * pwr, 0, tipAxisZ * 5.0 * pwr);

  if (hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG') {
    const thigh = ctx.bodies[hitBodyPart === 'L_LEG' ? SEG.L_THIGH : SEG.R_THIGH];
    const shin = ctx.bodies[hitBodyPart === 'L_LEG' ? SEG.L_SHIN : SEG.R_SHIN];
    const foot = ctx.bodies[hitBodyPart === 'L_LEG' ? SEG.L_FOOT : SEG.R_FOOT];
    thigh.vel.x += dx * 3.2 * pwr;
    thigh.vel.z += dz * 3.2 * pwr;
    shin.vel.x += dx * 3.8 * pwr;
    shin.vel.z += dz * 3.8 * pwr;
    foot.vel.x += dx * 4.2 * pwr;
    foot.vel.z += dz * 4.2 * pwr;
  } else {
    ctx.bodies[SEG.L_THIGH].angVel.set(-tipAxisX * 3.0 * pwr, 0, -tipAxisZ * 3.0 * pwr);
    ctx.bodies[SEG.R_THIGH].angVel.set(-tipAxisX * 2.6 * pwr, 0, -tipAxisZ * 2.6 * pwr);
    ctx.bodies[SEG.L_SHIN].angVel.set(tipAxisX * 3.8 * pwr, 0, tipAxisZ * 3.8 * pwr);
    ctx.bodies[SEG.R_SHIN].angVel.set(tipAxisX * 3.4 * pwr, 0, tipAxisZ * 3.4 * pwr);
  }
  return true;
}

export function tryInterruptGetUp(
  ctx: RagdollInternalContext,
  impWorldX: number,
  impWorldY: number,
  impWorldZ: number,
  strength = 2.0,
  hitBodyPart?: HitBodyPart,
  strikeType?: PunchStrikeType,
  isAirborneStrike = false
): boolean {
  if (ctx.mode !== 'GET_UP') return false;
  if (hitBodyPart === 'L_ARM' || hitBodyPart === 'R_ARM') {
    ctx.standStaggerTimer = Math.max(ctx.standStaggerTimer, 0.22);
    return false;
  }

  addStandDeficit(ctx, strength, hitBodyPart, strikeType, false, isAirborneStrike);
  let standingProb = 0;
  if (strikeType) {
    const { legSweepDrop, heavyHeadDrop, slamDrop } = getDropFlags(
      ctx.standBalanceDeficit,
      strength,
      hitBodyPart,
      isAirborneStrike
    );
    const isOverhand = strikeType === 'RIGHT_OVERHAND' || strikeType === 'LEFT_OVERHAND';
    const isLowKick = strikeType === 'LOW_LEG_KICK' || strikeType === 'LEFT_LOW_LEG_KICK';
    const isPowerKick =
      strikeType === 'FRONT_PUSH_KICK' ||
      strikeType === 'LEFT_FRONT_PUSH_KICK' ||
      strikeType === 'ROUNDHOUSE_KICK' ||
      strikeType === 'LEFT_ROUNDHOUSE_KICK';
    if (legSweepDrop || heavyHeadDrop || slamDrop) standingProb = 1.0;
    else if (isAirborneStrike) standingProb = isPowerKick ? 0.82 : 0.65;
    else if (strikeType === 'JAB') standingProb = ctx.standBalanceDeficit > 0.55 ? 0.1 : 0.0;
    else if (isLowKick || hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG') {
      standingProb = ctx.standBalanceDeficit > 0.5 ? 0.32 : 0.14;
    } else if (isPowerKick || isOverhand) {
      standingProb = ctx.standBalanceDeficit > 0.5 ? 0.26 : 0.1;
    } else {
      standingProb = ctx.standBalanceDeficit > 0.55 ? 0.16 : 0.03;
    }
  } else if (ctx.standBalanceDeficit >= 0.98) standingProb = 1.0;
  else if (strength >= 4.15) standingProb = 0.32;
  else if (strength >= 3.0) standingProb = ctx.standBalanceDeficit > 0.5 ? 0.19 : 0.045;

  const earlyGetUpProb = strikeType ? 1.0 : THREE.MathUtils.clamp((strength - 1.1) / 1.35, 0.25, 0.98);
  const ragdollProb = THREE.MathUtils.lerp(standingProb, earlyGetUpProb, getGetUpVulnerability(ctx));
  if (Math.random() < ragdollProb) {
    return interruptGetUp(ctx, impWorldX, impWorldY, impWorldZ, strength, hitBodyPart);
  }

  ctx.standStaggerTimer = Math.max(ctx.standStaggerTimer, strikeType ? 0.36 : 0.24);
  return false;
}

export function applyLimpEntryImpulses(
  ctx: RagdollInternalContext,
  fallVelX: number,
  fallVelY: number,
  fallVelZ: number,
  slipDirX: number,
  slipDirZ: number,
  yaw: number,
  allowAutoGetUp: boolean,
  wallSlam = false,
  diveTackle = false,
  style: LimpEntryStyle = 'STANDARD',
  obstacleRelTop = 1.0,
  sweepVel?: { x: number; y: number; z: number }
): void {
  const effectiveStyle: LimpEntryStyle =
    style !== 'STANDARD'
      ? style
      : wallSlam
      ? 'WALL_SLAM'
      : diveTackle
      ? 'DIVE_TACKLE'
      : 'STANDARD';

  const len = Math.hypot(slipDirX, slipDirZ) || 1;
  const dx = slipDirX / len;
  const dz = slipDirZ / len;
  const sideX = -dz;
  const sideZ = dx;

  const baseVx = THREE.MathUtils.clamp(fallVelX, -10.5, 10.5);
  const baseVy = THREE.MathUtils.clamp(fallVelY, -55.0, 6.5);
  const baseVz = THREE.MathUtils.clamp(fallVelZ, -10.5, 10.5);

  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    b.vel.set(baseVx, baseVy, baseVz);
    b.preVel.copy(b.vel);
    b.angVel.set(0, 0, 0);
    b.touchedGround = false;
  }

  const pelFloor = ctx.sampleGround(
    ctx.bodies[SEG.PELVIS].pos.x,
    ctx.bodies[SEG.PELVIS].pos.z,
    ctx.bodies[SEG.PELVIS].pos.y + 0.5
  );
  const nearFloor = ctx.bodies[SEG.PELVIS].pos.y - pelFloor < 1.25;
  const asymSign = Math.random() >= 0.5 ? 1 : -1;
  const randSpinBias = (Math.random() - 0.5) * 1.35;
  const randPitchVar = 0.85 + Math.random() * 0.38;
  const randLatKick = (Math.random() - 0.5) * 0.42;
  // Right-hand pitch axes relative to (dx, dz):
  // tipTowardDir = (+dz, 0, -dx) tips +Y toward (+dx, +dz)
  // tipOppositeDir = (-dz, 0, +dx) tips +Y toward (-dx, -dz)
  const tipTowardX = dz;
  const tipTowardZ = -dx;
  const tipOppX = -dz;
  const tipOppZ = dx;

  let whipTimer = 0;
  let whipSweepX = 0;
  let whipSweepZ = 0;
  let whipHitH = 0.9;

  if (effectiveStyle === 'LOW_TRIP') {
    // Railing / low wall / crate clip: lower legs lose momentum completely & flip backward while upper body vaults head-first over the fulcrum
    const railH = THREE.MathUtils.clamp((obstacleRelTop - 0.16) / 1.15, 0, 1);
    const shinKeep = THREE.MathUtils.lerp(-0.22, -0.35, railH);
    const thighKeep = THREE.MathUtils.lerp(0.12, -0.05, railH);
    const pelKeep = THREE.MathUtils.lerp(0.62, 0.42, railH);
    const chestKeep = THREE.MathUtils.lerp(1.26, 1.18, railH);
    const headKeep = THREE.MathUtils.lerp(1.34, 1.24, railH);

    ctx.bodies[SEG.L_SHIN].vel.set(
      baseVx * shinKeep - dx * 0.85,
      Math.max(0.45, baseVy * 0.25 + 0.65),
      baseVz * shinKeep - dz * 0.85
    );
    ctx.bodies[SEG.R_SHIN].vel.set(
      baseVx * shinKeep - dx * 0.85,
      Math.max(0.45, baseVy * 0.25 + 0.65),
      baseVz * shinKeep - dz * 0.85
    );
    ctx.bodies[SEG.L_THIGH].vel.set(
      baseVx * thighKeep - dx * 0.35,
      Math.max(0.25, baseVy * 0.4 + 0.45),
      baseVz * thighKeep - dz * 0.35
    );
    ctx.bodies[SEG.R_THIGH].vel.set(
      baseVx * thighKeep - dx * 0.35,
      Math.max(0.25, baseVy * 0.4 + 0.45),
      baseVz * thighKeep - dz * 0.35
    );
    ctx.bodies[SEG.PELVIS].vel.set(
      baseVx * pelKeep + dx * 0.35,
      Math.max(1.25, baseVy * 0.55 + 1.25),
      baseVz * pelKeep + dz * 0.35
    );
    ctx.bodies[SEG.CHEST].vel.set(
      baseVx * chestKeep + dx * 1.45 + sideX * asymSign * 0.42,
      Math.max(0.45, baseVy * 0.65 + 1.05 + railH * 0.45),
      baseVz * chestKeep + dz * 1.45 + sideZ * asymSign * 0.42
    );
    ctx.bodies[SEG.HEAD].vel.set(
      baseVx * headKeep + dx * 1.75 + sideX * asymSign * 0.52,
      Math.max(0.35, baseVy * 0.60 + 0.90 + railH * 0.40),
      baseVz * headKeep + dz * 1.75 + sideZ * asymSign * 0.52
    );

    ctx.bodies[SEG.L_FOOT].vel.copy(ctx.bodies[SEG.L_SHIN].vel);
    ctx.bodies[SEG.R_FOOT].vel.copy(ctx.bodies[SEG.R_SHIN].vel);
    ctx.bodies[SEG.SPINE].vel.lerpVectors(ctx.bodies[SEG.PELVIS].vel, ctx.bodies[SEG.CHEST].vel, 0.62);
    ctx.bodies[SEG.NECK].vel.lerpVectors(ctx.bodies[SEG.CHEST].vel, ctx.bodies[SEG.HEAD].vel, 0.58);

    const armVelX = baseVx * 1.25 + dx * 1.35;
    const armVelY = Math.max(0.35, baseVy * 0.60 + 0.92);
    const armVelZ = baseVz * 1.25 + dz * 1.35;
    ctx.bodies[SEG.L_UPPER_ARM].vel.set(armVelX + sideX * 0.42, armVelY, armVelZ + sideZ * 0.42);
    ctx.bodies[SEG.L_FORE_ARM].vel.set(armVelX + sideX * 0.58, armVelY, armVelZ + sideZ * 0.58);
    ctx.bodies[SEG.L_HAND].vel.copy(ctx.bodies[SEG.L_FORE_ARM].vel);
    ctx.bodies[SEG.R_UPPER_ARM].vel.set(armVelX - sideX * 0.42, armVelY, armVelZ - sideZ * 0.42);
    ctx.bodies[SEG.R_FORE_ARM].vel.set(armVelX - sideX * 0.58, armVelY, armVelZ - sideZ * 0.58);
    ctx.bodies[SEG.R_HAND].vel.copy(ctx.bodies[SEG.R_FORE_ARM].vel);

    const pitchSpin = 7.8 + railH * 2.6;
    ctx.bodies[SEG.PELVIS].angVel.set(tipTowardX * (5.6 + railH * 2.0), asymSign * 1.6, tipTowardZ * (5.6 + railH * 2.0));
    ctx.bodies[SEG.SPINE].angVel.set(tipTowardX * (6.8 + railH * 2.2), asymSign * 1.9, tipTowardZ * (6.8 + railH * 2.2));
    ctx.bodies[SEG.CHEST].angVel.set(tipTowardX * pitchSpin, asymSign * 2.2, tipTowardZ * pitchSpin);
    ctx.bodies[SEG.NECK].angVel.set(tipTowardX * (pitchSpin + 0.6), -asymSign * 1.1, tipTowardZ * (pitchSpin + 0.6));
    ctx.bodies[SEG.HEAD].angVel.set(tipTowardX * (pitchSpin + 1.0), -asymSign * 1.4, tipTowardZ * (pitchSpin + 1.0));
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(tipTowardX * 6.5, -1.6 * asymSign, tipTowardZ * 6.5);
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(tipTowardX * 5.8, 1.6 * asymSign, tipTowardZ * 5.8);
    ctx.bodies[SEG.L_HAND].angVel.copy(ctx.bodies[SEG.L_UPPER_ARM].angVel);
    ctx.bodies[SEG.R_HAND].angVel.copy(ctx.bodies[SEG.R_UPPER_ARM].angVel);
    ctx.bodies[SEG.L_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 5.6 : 4.8), 0, tipOppZ * (asymSign > 0 ? 5.6 : 4.8));
    ctx.bodies[SEG.R_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 4.8 : 5.6), 0, tipOppZ * (asymSign > 0 ? 4.8 : 5.6));
    ctx.bodies[SEG.L_SHIN].angVel.set(tipOppX * (6.8 + railH * 2.2), 0, tipOppZ * (6.8 + railH * 2.2));
    ctx.bodies[SEG.R_SHIN].angVel.set(tipOppX * (6.2 + railH * 2.2), 0, tipOppZ * (6.2 + railH * 2.2));
    ctx.bodies[SEG.L_FOOT].angVel.copy(ctx.bodies[SEG.L_SHIN].angVel);
    ctx.bodies[SEG.R_FOOT].angVel.copy(ctx.bodies[SEG.R_SHIN].angVel);
    whipTimer = 0.14;
  } else if (effectiveStyle === 'SWEEPER_HIT') {
    // Rotating sweeper bar hits a tight height band: struck limbs whip violently along the bar,
    // while the un-struck half of the body preserves 100% pre-impact running/jumping momentum!
    const swX = sweepVel?.x ?? dx * 4.2;
    const swY = sweepVel?.y ?? 1.4;
    const swZ = sweepVel?.z ?? dz * 4.2;
    const minFootY = Math.min(ctx.bodies[SEG.L_FOOT].pos.y, ctx.bodies[SEG.R_FOOT].pos.y) - 0.08;
    const hitH = THREE.MathUtils.clamp(obstacleRelTop, 0.12, 1.75);
    whipSweepX = swX;
    whipSweepZ = swZ;
    whipHitH = hitH;

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = ctx.bodies[i];
      const segH = b.pos.y - minFootY;
      const distH = Math.abs(segH - hitH);
      const hitWeight = THREE.MathUtils.clamp(Math.exp(-(distH * distH) / (0.24 * 0.24)), 0.02, 1.0);
      const keepMom = 1.0 - hitWeight * 0.72;
      const takeSweep = hitWeight * 1.22 + 0.05;

      b.vel.set(
        baseVx * keepMom + swX * takeSweep,
        baseVy * (1.0 - hitWeight * 0.45) + swY * (hitWeight * 1.05),
        baseVz * keepMom + swZ * takeSweep
      );
      b.preVel.copy(b.vel);
    }

    // Strong rotational whip around the bar axis
    const swLen = Math.hypot(swX, swZ) || 1;
    const swDirX = swX / swLen;
    const swDirZ = swZ / swLen;
    const swTipX = swDirZ;
    const swTipZ = -swDirX;
    const isLowSweep = hitH < 0.94;
    const upperSign = isLowSweep ? -1 : 1;
    const lowerSign = isLowSweep ? 1 : -1;
    const spinMul = THREE.MathUtils.clamp(swLen / 2.6, 0.9, 1.9);

    ctx.bodies[SEG.PELVIS].angVel.set(swTipX * lowerSign * 4.8 * spinMul, asymSign * 2.8 * spinMul, swTipZ * lowerSign * 4.8 * spinMul);
    ctx.bodies[SEG.SPINE].angVel.set(swTipX * upperSign * 4.2 * spinMul, asymSign * 3.0 * spinMul, swTipZ * upperSign * 4.2 * spinMul);
    ctx.bodies[SEG.CHEST].angVel.set(swTipX * upperSign * 7.2 * spinMul, asymSign * 3.4 * spinMul, swTipZ * upperSign * 7.2 * spinMul);
    ctx.bodies[SEG.NECK].angVel.set(swTipX * upperSign * 7.8 * spinMul, -asymSign * 1.6 * spinMul, swTipZ * upperSign * 7.8 * spinMul);
    ctx.bodies[SEG.HEAD].angVel.set(swTipX * upperSign * 8.4 * spinMul, -asymSign * 2.0 * spinMul, swTipZ * upperSign * 8.4 * spinMul);
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(swTipX * upperSign * 6.0 * spinMul, -2.2 * asymSign, swTipZ * upperSign * 6.0 * spinMul);
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(swTipX * upperSign * 5.4 * spinMul, 2.2 * asymSign, swTipZ * upperSign * 5.4 * spinMul);
    ctx.bodies[SEG.L_THIGH].angVel.set(swTipX * lowerSign * 7.2 * spinMul, 0.8 * asymSign, swTipZ * lowerSign * 7.2 * spinMul);
    ctx.bodies[SEG.R_THIGH].angVel.set(swTipX * lowerSign * 6.6 * spinMul, -0.8 * asymSign, swTipZ * lowerSign * 6.6 * spinMul);
    ctx.bodies[SEG.L_SHIN].angVel.set(swTipX * lowerSign * 8.5 * spinMul, 0, swTipZ * lowerSign * 8.5 * spinMul);
    ctx.bodies[SEG.R_SHIN].angVel.set(swTipX * lowerSign * 7.8 * spinMul, 0, swTipZ * lowerSign * 7.8 * spinMul);
    ctx.bodies[SEG.L_FOOT].angVel.copy(ctx.bodies[SEG.L_SHIN].angVel);
    ctx.bodies[SEG.R_FOOT].angVel.copy(ctx.bodies[SEG.R_SHIN].angVel);
    whipTimer = 0.14;
  } else if (effectiveStyle === 'UPPER_BONK') {
    // Overhead beam / ceiling bonk: head & chest dead-stop/snap backward while pelvis & legs fly forward underneath
    ctx.bodies[SEG.HEAD].vel.set(
      -dx * 1.85 + sideX * asymSign * 0.42,
      -1.25,
      -dz * 1.85 + sideZ * asymSign * 0.42
    );
    ctx.bodies[SEG.CHEST].vel.set(
      -dx * 1.35 + sideX * asymSign * 0.34,
      -0.95,
      -dz * 1.35 + sideZ * asymSign * 0.34
    );
    ctx.bodies[SEG.NECK].vel.lerpVectors(ctx.bodies[SEG.CHEST].vel, ctx.bodies[SEG.HEAD].vel, 0.55);
    ctx.bodies[SEG.L_UPPER_ARM].vel.multiplyScalar(0.15);
    ctx.bodies[SEG.L_FORE_ARM].vel.multiplyScalar(0.15);
    ctx.bodies[SEG.L_HAND].vel.multiplyScalar(0.15);
    ctx.bodies[SEG.R_UPPER_ARM].vel.multiplyScalar(0.15);
    ctx.bodies[SEG.R_FORE_ARM].vel.multiplyScalar(0.15);
    ctx.bodies[SEG.R_HAND].vel.multiplyScalar(0.15);

    ctx.bodies[SEG.PELVIS].vel.set(
      baseVx * 0.96 + dx * 0.85,
      Math.min(0.15, baseVy * 0.45 + 0.15),
      baseVz * 0.96 + dz * 0.85
    );
    ctx.bodies[SEG.SPINE].vel.lerpVectors(ctx.bodies[SEG.PELVIS].vel, ctx.bodies[SEG.CHEST].vel, 0.42);
    for (let i = 0; i < IMPULSE_LEG_SEGS.length; i++) {
      ctx.bodies[IMPULSE_LEG_SEGS[i]].vel.set(
        baseVx * 1.18 + dx * 1.15,
        Math.min(0.45, baseVy * 0.40 + 0.35),
        baseVz * 1.18 + dz * 1.15
      );
    }

    ctx.bodies[SEG.HEAD].angVel.set(tipOppX * 8.4, -asymSign * 1.8, tipOppZ * 8.4);
    ctx.bodies[SEG.NECK].angVel.set(tipOppX * 7.2, -asymSign * 0.9, tipOppZ * 7.2);
    ctx.bodies[SEG.CHEST].angVel.set(tipOppX * 6.8, asymSign * 2.0, tipOppZ * 6.8);
    ctx.bodies[SEG.SPINE].angVel.set(tipOppX * 3.4, asymSign * 1.5, tipOppZ * 3.4);
    ctx.bodies[SEG.PELVIS].angVel.set(tipTowardX * 4.8, asymSign * 1.1, tipTowardZ * 4.8);
    ctx.bodies[SEG.L_THIGH].angVel.set(tipTowardX * 6.4, 0, tipTowardZ * 6.4);
    ctx.bodies[SEG.R_THIGH].angVel.set(tipTowardX * 5.8, 0, tipTowardZ * 5.8);
    ctx.bodies[SEG.L_SHIN].angVel.set(tipTowardX * 7.2, 0, tipTowardZ * 7.2);
    ctx.bodies[SEG.R_SHIN].angVel.set(tipTowardX * 6.6, 0, tipTowardZ * 6.6);
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(tipOppX * 4.4, -1.3, tipOppZ * 4.4);
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(tipOppX * 3.8, 1.3, tipOppZ * 3.8);
    whipTimer = 0.14;
  } else if (effectiveStyle === 'DIVE_TACKLE') {
    // GTA 5 mid-air NPC / open-door collision: heavy forward carry, shoulder tuck & smooth tumble into CatchFall
    const dTwist = asymSign * (0.95 + Math.random() * 0.72);
    ctx.bodies[SEG.SPINE].vel.x += dx * 0.30 + sideX * asymSign * 0.18;
    ctx.bodies[SEG.SPINE].vel.z += dz * 0.30 + sideZ * asymSign * 0.18;
    ctx.bodies[SEG.CHEST].vel.x += dx * 0.56 + sideX * asymSign * 0.36;
    ctx.bodies[SEG.CHEST].vel.z += dz * 0.56 + sideZ * asymSign * 0.36;
    ctx.bodies[SEG.NECK].vel.x += dx * 0.62 + sideX * asymSign * 0.38;
    ctx.bodies[SEG.NECK].vel.z += dz * 0.62 + sideZ * asymSign * 0.38;
    ctx.bodies[SEG.HEAD].vel.x += dx * 0.68 + sideX * asymSign * 0.42;
    ctx.bodies[SEG.HEAD].vel.z += dz * 0.68 + sideZ * asymSign * 0.42;
    ctx.bodies[SEG.PELVIS].angVel.set(tipTowardX * 1.35 * randPitchVar, dTwist * 0.75, tipTowardZ * 1.35 * randPitchVar);
    ctx.bodies[SEG.SPINE].angVel.set(tipTowardX * 1.95 * randPitchVar, dTwist * 0.95, tipTowardZ * 1.95 * randPitchVar);
    ctx.bodies[SEG.CHEST].angVel.set(tipTowardX * 2.55 * randPitchVar, dTwist * 1.15, tipTowardZ * 2.55 * randPitchVar);
    ctx.bodies[SEG.NECK].angVel.set(tipTowardX * 2.25 * randPitchVar, -dTwist * 0.38, tipTowardZ * 2.25 * randPitchVar);
    ctx.bodies[SEG.HEAD].angVel.set(tipTowardX * 2.05 * randPitchVar, -dTwist * 0.68, tipTowardZ * 2.05 * randPitchVar);
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(tipTowardX * 1.85, -0.85 * asymSign, tipTowardZ * 1.85);
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(tipTowardX * 1.55, 0.85 * asymSign, tipTowardZ * 1.55);
    ctx.bodies[SEG.L_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 2.25 : 1.65), 0, tipOppZ * (asymSign > 0 ? 2.25 : 1.65));
    ctx.bodies[SEG.R_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 1.65 : 2.25), 0, tipOppZ * (asymSign > 0 ? 1.65 : 2.25));
    ctx.bodies[SEG.L_SHIN].angVel.set(tipTowardX * (2.6 + Math.random() * 0.55), 0, tipTowardZ * (2.6 + Math.random() * 0.55));
    ctx.bodies[SEG.R_SHIN].angVel.set(tipTowardX * (2.25 + Math.random() * 0.55), 0, tipTowardZ * (2.25 + Math.random() * 0.55));
    ctx.bodies[SEG.L_FOOT].angVel.copy(ctx.bodies[SEG.L_SHIN].angVel);
    ctx.bodies[SEG.R_FOOT].angVel.copy(ctx.bodies[SEG.R_SHIN].angVel);
  } else if (effectiveStyle === 'WALL_SLAM') {
    // GTA 5 wall-slam crumple: zero backward launch, absorbs into wall with tangential slide, shoulder twist, & knee buckle
    const tanSign = (baseVx * sideX + baseVz * sideZ) >= 0 ? 1 : -1;
    const tanSpd = Math.hypot(baseVx - (baseVx * dx + baseVz * dz) * dx, baseVz - (baseVx * dx + baseVz * dz) * dz);
    const twistSign = tanSpd > 0.6 ? tanSign : asymSign;
    const upperVert = baseVy > 0.25 ? Math.min(0.18, baseVy * 0.16) : -0.34;
    const [pelVx, pelVz] = clampWallH(baseVx, baseVz, 0.28, 0, 0, tanSpd);
    const [chVx, chVz] = clampWallH(
      baseVx,
      baseVz,
      0.36,
      dx * 0.02 + sideX * twistSign * 0.16,
      dz * 0.02 + sideZ * twistSign * 0.16,
      tanSpd
    );
    const [hdVx, hdVz] = clampWallH(
      baseVx,
      baseVz,
      0.38,
      dx * 0.03 + sideX * twistSign * 0.18,
      dz * 0.03 + sideZ * twistSign * 0.18,
      tanSpd
    );

    ctx.bodies[SEG.PELVIS].vel.set(pelVx, Math.min(-0.55, baseVy * 0.28 - 0.55), pelVz);
    ctx.bodies[SEG.CHEST].vel.set(chVx, upperVert, chVz);
    ctx.bodies[SEG.SPINE].vel.lerpVectors(ctx.bodies[SEG.PELVIS].vel, ctx.bodies[SEG.CHEST].vel, 0.5);
    ctx.bodies[SEG.HEAD].vel.set(hdVx, upperVert - 0.04, hdVz);
    ctx.bodies[SEG.NECK].vel.lerpVectors(ctx.bodies[SEG.CHEST].vel, ctx.bodies[SEG.HEAD].vel, 0.55);
    for (let i = 0; i < IMPULSE_LEG_SEGS.length; i++) {
      const legBody = ctx.bodies[IMPULSE_LEG_SEGS[i]];
      legBody.vel.x = pelVx * 0.45;
      legBody.vel.z = pelVz * 0.45;
      legBody.vel.y = Math.min(-0.62, baseVy * 0.28 - 0.62);
    }

    ctx.bodies[SEG.PELVIS].angVel.set(tipOppX * 0.68 * randPitchVar, twistSign * 0.85, tipOppZ * 0.68 * randPitchVar);
    ctx.bodies[SEG.SPINE].angVel.set(tipTowardX * 0.78 * randPitchVar, twistSign * 1.05, tipTowardZ * 0.78 * randPitchVar);
    ctx.bodies[SEG.CHEST].angVel.set(tipTowardX * 1.18 * randPitchVar, twistSign * (1.28 + Math.min(1.0, tanSpd * 0.30)), tipTowardZ * 1.18 * randPitchVar);
    ctx.bodies[SEG.NECK].angVel.set(tipTowardX * 1.32 * randPitchVar, 0, tipTowardZ * 1.32 * randPitchVar);
    ctx.bodies[SEG.HEAD].angVel.set(tipTowardX * 1.48 * randPitchVar, -twistSign * 0.85, tipTowardZ * 1.48 * randPitchVar);
    ctx.bodies[SEG.L_THIGH].angVel.set(tipTowardX * (asymSign > 0 ? 1.95 : 1.45), 0, tipTowardZ * (asymSign > 0 ? 1.95 : 1.45));
    ctx.bodies[SEG.R_THIGH].angVel.set(tipTowardX * (asymSign > 0 ? 1.45 : 1.95), 0, tipTowardZ * (asymSign > 0 ? 1.45 : 1.95));
    ctx.bodies[SEG.L_SHIN].angVel.set(tipOppX * 2.8, 0, tipOppZ * 2.8);
    ctx.bodies[SEG.R_SHIN].angVel.set(tipOppX * 2.5, 0, tipOppZ * 2.5);
    ctx.bodies[SEG.L_FOOT].angVel.copy(ctx.bodies[SEG.L_SHIN].angVel);
    ctx.bodies[SEG.R_FOOT].angVel.copy(ctx.bodies[SEG.R_SHIN].angVel);
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(tipTowardX * 1.45, -0.65 * twistSign, tipTowardZ * 1.45);
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(tipTowardX * 1.25, 0.65 * twistSign, tipTowardZ * 1.25);
  } else if (nearFloor) {
    if (baseVy > 0.6) {
      // Mid-jump manual ragdoll near ground: keep unified vertical velocity across all segments to avoid XPBD slingshot
      const unifiedVy = Math.min(baseVy, 2.2);
      for (let i = 0; i < SEG_COUNT; i++) {
        ctx.bodies[i].vel.y = unifiedVy;
      }
      ctx.bodies[SEG.SPINE].vel.x += dx * 0.35 + sideX * asymSign * 0.18;
      ctx.bodies[SEG.SPINE].vel.z += dz * 0.35 + sideZ * asymSign * 0.18;
      ctx.bodies[SEG.CHEST].vel.x += dx * 0.65 + sideX * asymSign * 0.28;
      ctx.bodies[SEG.CHEST].vel.z += dz * 0.65 + sideZ * asymSign * 0.28;
      ctx.bodies[SEG.NECK].vel.x += dx * 0.72 + sideX * asymSign * 0.30;
      ctx.bodies[SEG.NECK].vel.z += dz * 0.72 + sideZ * asymSign * 0.30;
      ctx.bodies[SEG.HEAD].vel.x += dx * 0.80 + sideX * asymSign * 0.32;
      ctx.bodies[SEG.HEAD].vel.z += dz * 0.80 + sideZ * asymSign * 0.32;
      ctx.bodies[SEG.SPINE].angVel.set(tipTowardX * 1.25, asymSign * 0.45, tipTowardZ * 1.25);
      ctx.bodies[SEG.CHEST].angVel.set(tipTowardX * 1.85, asymSign * 0.65, tipTowardZ * 1.85);
      ctx.bodies[SEG.NECK].angVel.set(tipTowardX * 2.1, -asymSign * 0.25, tipTowardZ * 2.1);
      ctx.bodies[SEG.HEAD].angVel.set(tipTowardX * 2.3, -asymSign * 0.45, tipTowardZ * 2.3);
      ctx.bodies[SEG.L_THIGH].angVel.set(tipOppX * 1.6, 0, tipOppZ * 1.6);
      ctx.bodies[SEG.R_THIGH].angVel.set(tipOppX * 1.3, 0, tipOppZ * 1.3);
      ctx.bodies[SEG.L_UPPER_ARM].angVel.set(tipTowardX * 2.0, -0.75, tipTowardZ * 2.0);
      ctx.bodies[SEG.R_UPPER_ARM].angVel.set(tipTowardX * 1.6, 0.75, tipTowardZ * 1.6);
    } else {
      // Floor-impact stumble fold with randomized organic asymmetry
      ctx.bodies[SEG.PELVIS].vel.y = Math.max(-3.5, baseVy * 0.25);
      ctx.bodies[SEG.SPINE].vel.x += dx * (0.72 * randPitchVar) + sideX * (asymSign * 0.22 + randLatKick * 0.5);
      ctx.bodies[SEG.SPINE].vel.z += dz * (0.72 * randPitchVar) + sideZ * (asymSign * 0.22 + randLatKick * 0.5);
      ctx.bodies[SEG.CHEST].vel.x += dx * (1.35 * randPitchVar) + sideX * (asymSign * 0.42 + randLatKick);
      ctx.bodies[SEG.CHEST].vel.z += dz * (1.35 * randPitchVar) + sideZ * (asymSign * 0.42 + randLatKick);
      ctx.bodies[SEG.NECK].vel.x += dx * (1.45 * randPitchVar) + sideX * (asymSign * 0.46 + randLatKick);
      ctx.bodies[SEG.NECK].vel.z += dz * (1.45 * randPitchVar) + sideZ * (asymSign * 0.46 + randLatKick);
      ctx.bodies[SEG.HEAD].vel.x += dx * (1.55 * randPitchVar) + sideX * (asymSign * 0.52 + randLatKick);
      ctx.bodies[SEG.HEAD].vel.z += dz * (1.55 * randPitchVar) + sideZ * (asymSign * 0.52 + randLatKick);
      ctx.bodies[SEG.SPINE].angVel.set(tipTowardX * 1.45 * randPitchVar, asymSign * 0.45 + randSpinBias * 0.6, tipTowardZ * 1.45 * randPitchVar);
      ctx.bodies[SEG.CHEST].angVel.set(tipTowardX * 2.35 * randPitchVar, asymSign * 0.65 + randSpinBias, tipTowardZ * 2.35 * randPitchVar);
      ctx.bodies[SEG.NECK].angVel.set(tipTowardX * 2.55 * randPitchVar, -asymSign * 0.35 + randSpinBias * 0.4, tipTowardZ * 2.55 * randPitchVar);
      ctx.bodies[SEG.HEAD].angVel.set(tipTowardX * 2.8 * randPitchVar, -asymSign * 0.5 + randSpinBias * 0.5, tipTowardZ * 2.8 * randPitchVar);
      ctx.bodies[SEG.L_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 2.9 : 2.1), randLatKick, tipOppZ * (asymSign > 0 ? 2.9 : 2.1));
      ctx.bodies[SEG.R_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 2.1 : 2.9), -randLatKick, tipOppZ * (asymSign > 0 ? 2.1 : 2.9));
      ctx.bodies[SEG.L_SHIN].angVel.set(tipTowardX * (3.2 + Math.random() * 1.1), 0, tipTowardZ * (3.2 + Math.random() * 1.1));
      ctx.bodies[SEG.R_SHIN].angVel.set(tipTowardX * (2.8 + Math.random() * 1.1), 0, tipTowardZ * (2.8 + Math.random() * 1.1));
      ctx.bodies[SEG.L_FOOT].angVel.copy(ctx.bodies[SEG.L_SHIN].angVel);
      ctx.bodies[SEG.R_FOOT].angVel.copy(ctx.bodies[SEG.R_SHIN].angVel);
    }
  } else {
    // Mid-air freefall entry: natural off-balance GTA 5 pitch/roll + randomized Euphoria spin
    const rollAxisX = dx;
    const rollAxisZ = dz;
    const rollKick = asymSign * (0.45 + Math.random() * 0.55);
    ctx.bodies[SEG.PELVIS].angVel.set(tipOppX * (0.95 + Math.random() * 0.45) + rollAxisX * rollKick * 0.6, asymSign * 0.48 + randSpinBias * 0.6, tipOppZ * (0.95 + Math.random() * 0.45) + rollAxisZ * rollKick * 0.6);
    ctx.bodies[SEG.SPINE].angVel.set(tipOppX * 1.22 * randPitchVar + rollAxisX * rollKick * 0.8, asymSign * 0.52 + randSpinBias * 0.7, tipOppZ * 1.22 * randPitchVar + rollAxisZ * rollKick * 0.8);
    ctx.bodies[SEG.CHEST].angVel.set(tipOppX * 1.45 * randPitchVar + rollAxisX * rollKick, asymSign * 0.55 + randSpinBias, tipOppZ * 1.45 * randPitchVar + rollAxisZ * rollKick);
    ctx.bodies[SEG.NECK].angVel.set(tipOppX * 1.58 * randPitchVar, -asymSign * 0.25, tipOppZ * 1.58 * randPitchVar);
    ctx.bodies[SEG.HEAD].angVel.set(tipOppX * 1.75 * randPitchVar, -asymSign * 0.45, tipOppZ * 1.75 * randPitchVar);
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(tipTowardX * (1.8 + Math.random() * 0.9), -0.85 * asymSign, tipTowardZ * (1.8 + Math.random() * 0.9));
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(tipTowardX * (1.5 + Math.random() * 0.9), 0.85 * asymSign, tipTowardZ * (1.5 + Math.random() * 0.9));
    ctx.bodies[SEG.L_THIGH].angVel.set(tipTowardX * (1.1 + Math.random() * 0.6), 0.25 * asymSign, tipTowardZ * (1.1 + Math.random() * 0.6));
    ctx.bodies[SEG.R_THIGH].angVel.set(tipOppX * (0.8 + Math.random() * 0.6), -0.25 * asymSign, tipOppZ * (0.8 + Math.random() * 0.6));
  }

  const keepAirborne = effectiveStyle !== 'STANDARD' || (nearFloor && baseVy > 0.6);
  ctx.mode = 'LIMP';
  ctx.allowAutoGetUp = allowAutoGetUp;
  ctx.limpTimer = 0;
  ctx.limpSettleTimer = 0;
  ctx.limpAirTime = nearFloor && !keepAirborne ? 0 : 0.16;
  ctx.anyGroundTouched =
    ctx.bodies[SEG.PELVIS].pos.y - pelFloor < 1.08 && !keepAirborne;
  ctx.impactStunTimer =
    effectiveStyle === 'WALL_SLAM'
      ? 0.34
      : effectiveStyle === 'LOW_TRIP' ||
        effectiveStyle === 'UPPER_BONK' ||
        effectiveStyle === 'DIVE_TACKLE' ||
        effectiveStyle === 'SWEEPER_HIT'
      ? 0.24
      : nearFloor && !keepAirborne
      ? 0.42
      : 0;
  ctx.stumbleCatchTimer =
    effectiveStyle === 'STANDARD' && nearFloor && baseVy <= 0.6
      ? 0.48
      : effectiveStyle === 'LOW_TRIP' ||
        effectiveStyle === 'DIVE_TACKLE' ||
        effectiveStyle === 'SWEEPER_HIT'
      ? 0.32
      : 0;
  ctx.postStunTimer = 0;
  ctx.getUpTimer = 0;
  ctx.getUpFinishedFlag = false;
  ctx.impactPeakSpeed = 0;
  ctx.airbornePeakSpeed = nearFloor && !keepAirborne ? 0 : Math.max(0, -baseVy);
  ctx.flailSeed = Math.random() * Math.PI * 2;
  ctx.flailFreq = 7.4 + Math.random() * 3.4;
  ctx.writhePose = Math.random();
  ctx.lastMaxSpdSq = 0;
  ctx.currentYaw = yaw;
  ctx.lastGroundCheckY = pelFloor;
  ctx.impactWhipTimer = whipTimer;
  ctx.impactWhipStyle = effectiveStyle;
  ctx.impactWhipDirX = dx;
  ctx.impactWhipDirZ = dz;
  ctx.impactWhipSweepX = whipSweepX;
  ctx.impactWhipSweepZ = whipSweepZ;
  ctx.impactWhipHitH = whipHitH;
}

export function applyKnockoutEntryImpulses(
  ctx: RagdollInternalContext,
  impWorldX: number,
  impWorldY: number,
  impWorldZ: number,
  strength: number,
  isHigh: boolean,
  strikeType: PunchStrikeType | undefined,
  yaw: number,
  hitBodyPart?: HitBodyPart,
  extraVelX = 0,
  extraVelZ = 0,
  isTrip = false
): void {
  const len = Math.hypot(impWorldX, impWorldZ) || 1;
  const dx = impWorldX / len;
  const dz = impWorldZ / len;
  const tipAxisX = dz;
  const tipAxisZ = -dx;
  const pwr = THREE.MathUtils.clamp(strength / 4.2, 0.72, 1.58);

  const isUppercut = strikeType === 'RIGHT_UPPERCUT' || strikeType === 'LEFT_UPPERCUT';
  const isOverhand = strikeType === 'RIGHT_OVERHAND' || strikeType === 'LEFT_OVERHAND';
  const isBodyHook = (strikeType && BODY_HOOK_STRIKES.has(strikeType)) || (!isHigh && strikeType !== undefined);
  const sideSign = strikeType && RIGHT_STRIKES.has(strikeType) ? 1 : -1;

  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    b.vel.set(extraVelX * 0.85 + dx * 0.85 * pwr, -0.35, extraVelZ * 0.85 + dz * 0.85 * pwr);
    b.preVel.copy(b.vel);
    b.angVel.set(0, 0, 0);
    b.touchedGround = false;
  }

  const pelFloor = ctx.sampleGround(
    ctx.bodies[SEG.PELVIS].pos.x,
    ctx.bodies[SEG.PELVIS].pos.z,
    ctx.bodies[SEG.PELVIS].pos.y + 0.5
  );

  if (isTrip && !strikeType) {
    // Natural GTA 5 stumble/lose-balance trip: feet snag underneath while torso carries stumble velocity over them
    const asym = Math.sin(yaw * 13.7 + extraVelX * 4.1 - extraVelZ * 3.3) >= 0 ? 1 : -1;
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX * 0.9 + dx * 0.95 * pwr, -0.85, extraVelZ * 0.9 + dz * 0.95 * pwr);
    ctx.bodies[SEG.CHEST].vel.set(extraVelX * 1.25 + dx * 1.65 * pwr, -0.25, extraVelZ * 1.25 + dz * 1.65 * pwr);
    ctx.bodies[SEG.HEAD].vel.set(extraVelX * 1.35 + dx * 1.85 * pwr, -0.15, extraVelZ * 1.35 + dz * 1.85 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(tipAxisX * 3.1 * pwr, asym * 2.4, tipAxisZ * 3.1 * pwr);
    ctx.bodies[SEG.HEAD].angVel.set(tipAxisX * 3.6 * pwr, asym * 2.1, tipAxisZ * 3.6 * pwr);
    const tripLeg = hitBodyPart === 'R_LEG' ? SEG.R_SHIN : SEG.L_SHIN;
    const tripThigh = hitBodyPart === 'R_LEG' ? SEG.R_THIGH : SEG.L_THIGH;
    ctx.bodies[tripLeg].vel.set(extraVelX * 0.25 - dx * 0.65, 0.45, extraVelZ * 0.25 - dz * 0.65);
    ctx.bodies[tripThigh].vel.set(extraVelX * 0.45, -0.2, extraVelZ * 0.45);
  } else if (hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG') {
    const thighIdx = hitBodyPart === 'L_LEG' ? SEG.L_THIGH : SEG.R_THIGH;
    const shinIdx = hitBodyPart === 'L_LEG' ? SEG.L_SHIN : SEG.R_SHIN;
    ctx.bodies[thighIdx].vel.set(extraVelX + dx * 3.1 * pwr, 0.35, extraVelZ + dz * 3.1 * pwr);
    ctx.bodies[shinIdx].vel.set(extraVelX + dx * 3.8 * pwr, 0.65, extraVelZ + dz * 3.8 * pwr);
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX * 0.8 + dx * 0.45 * pwr, -1.65, extraVelZ * 0.8 + dz * 0.45 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(-tipAxisX * 1.9 * pwr, (hitBodyPart === 'L_LEG' ? -1 : 1) * 2.2, -tipAxisZ * 1.9 * pwr);
  } else if (hitBodyPart === 'STOMACH' || isBodyHook) {
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 0.8 * pwr, -1.55, extraVelZ + dz * 0.8 * pwr);
    ctx.bodies[SEG.CHEST].vel.set(extraVelX + dx * 1.35 * pwr, -0.7, extraVelZ + dz * 1.35 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(-tipAxisX * 2.5 * pwr, sideSign * 1.8, -tipAxisZ * 2.5 * pwr);
    ctx.bodies[SEG.HEAD].angVel.set(-tipAxisX * 2.8 * pwr, sideSign * 1.6, -tipAxisZ * 2.8 * pwr);
  } else if (isUppercut) {
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 0.95 * pwr, -0.85, extraVelZ + dz * 0.95 * pwr);
    ctx.bodies[SEG.CHEST].vel.set(extraVelX + dx * 1.85 * pwr, 0.65, extraVelZ + dz * 1.85 * pwr);
    ctx.bodies[SEG.HEAD].vel.set(extraVelX + dx * 2.55 * pwr, 1.55 + Math.max(0, impWorldY * 0.08), extraVelZ + dz * 2.55 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.8 * pwr, sideSign * 1.4, tipAxisZ * 2.8 * pwr);
    ctx.bodies[SEG.HEAD].angVel.set(tipAxisX * 4.8 * pwr, sideSign * 1.8, tipAxisZ * 4.8 * pwr);
  } else if (isOverhand) {
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 1.15 * pwr, -1.35, extraVelZ + dz * 1.15 * pwr);
    ctx.bodies[SEG.CHEST].vel.set(extraVelX + dx * 1.95 * pwr, -1.05, extraVelZ + dz * 1.95 * pwr);
    ctx.bodies[SEG.HEAD].vel.set(extraVelX + dx * 2.45 * pwr, -1.45, extraVelZ + dz * 2.45 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.5 * pwr, sideSign * 2.4, tipAxisZ * 2.5 * pwr);
    ctx.bodies[SEG.HEAD].angVel.set(tipAxisX * 4.2 * pwr, sideSign * 3.1, tipAxisZ * 4.2 * pwr);
  } else {
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 1.15 * pwr, -0.6, extraVelZ + dz * 1.15 * pwr);
    ctx.bodies[SEG.CHEST].vel.set(extraVelX + dx * 2.05 * pwr, 0.15, extraVelZ + dz * 2.05 * pwr);
    ctx.bodies[SEG.HEAD].vel.set(extraVelX + dx * 2.75 * pwr, 0.3, extraVelZ + dz * 2.75 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.9 * pwr, sideSign * 1.9, tipAxisZ * 2.9 * pwr);
    ctx.bodies[SEG.HEAD].angVel.set(tipAxisX * 4.5 * pwr, sideSign * 2.8, tipAxisZ * 4.5 * pwr);
  }
  ctx.bodies[SEG.SPINE].vel.lerpVectors(ctx.bodies[SEG.PELVIS].vel, ctx.bodies[SEG.CHEST].vel, 0.5);
  ctx.bodies[SEG.NECK].vel.lerpVectors(ctx.bodies[SEG.CHEST].vel, ctx.bodies[SEG.HEAD].vel, 0.55);
  ctx.bodies[SEG.SPINE].angVel.lerpVectors(ctx.bodies[SEG.PELVIS].angVel, ctx.bodies[SEG.CHEST].angVel, 0.5);
  ctx.bodies[SEG.NECK].angVel.lerpVectors(ctx.bodies[SEG.CHEST].angVel, ctx.bodies[SEG.HEAD].angVel, 0.55);

  if (hitBodyPart === 'L_ARM') {
    ctx.bodies[SEG.L_UPPER_ARM].vel.set(dx * 3.2 * pwr, 0.7, dz * 3.2 * pwr);
    ctx.bodies[SEG.L_FORE_ARM].vel.set(dx * 3.8 * pwr, 0.9, dz * 3.8 * pwr);
    ctx.bodies[SEG.L_HAND].vel.set(dx * 4.2 * pwr, 1.0, dz * 4.2 * pwr);
  } else if (hitBodyPart === 'R_ARM') {
    ctx.bodies[SEG.R_UPPER_ARM].vel.set(dx * 3.2 * pwr, 0.7, dz * 3.2 * pwr);
    ctx.bodies[SEG.R_FORE_ARM].vel.set(dx * 3.8 * pwr, 0.9, dz * 3.8 * pwr);
    ctx.bodies[SEG.R_HAND].vel.set(dx * 4.2 * pwr, 1.0, dz * 4.2 * pwr);
  }

  // Natural knee-buckle collapse on fall/KO
  ctx.bodies[SEG.L_THIGH].angVel.set(-tipAxisX * 2.3, 0.25, -tipAxisZ * 2.3);
  ctx.bodies[SEG.R_THIGH].angVel.set(-tipAxisX * 2.0, -0.25, -tipAxisZ * 2.0);
  ctx.bodies[SEG.L_SHIN].angVel.set(tipAxisX * 3.2, 0, tipAxisZ * 3.2);
  ctx.bodies[SEG.R_SHIN].angVel.set(tipAxisX * 2.9, 0, tipAxisZ * 2.9);
  ctx.bodies[SEG.L_FOOT].vel.copy(ctx.bodies[SEG.L_SHIN].vel);
  ctx.bodies[SEG.R_FOOT].vel.copy(ctx.bodies[SEG.R_SHIN].vel);
  ctx.bodies[SEG.L_FOOT].angVel.copy(ctx.bodies[SEG.L_SHIN].angVel);
  ctx.bodies[SEG.R_FOOT].angVel.copy(ctx.bodies[SEG.R_SHIN].angVel);
  if (hitBodyPart !== 'L_ARM') {
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(-tipAxisX * 1.6, -0.9, -tipAxisZ * 1.6);
  }
  if (hitBodyPart !== 'R_ARM') {
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(-tipAxisX * 1.6, 0.9, -tipAxisZ * 1.6);
  }

  ctx.mode = 'LIMP';
  ctx.allowAutoGetUp = false;
  ctx.limpTimer = 0;
  ctx.limpSettleTimer = 0;
  ctx.limpAirTime = 0;
  ctx.anyGroundTouched = !isTrip;
  ctx.impactStunTimer = isTrip ? 0.16 : 0.65;
  ctx.getUpTimer = 0;
  ctx.getUpFinishedFlag = false;
  ctx.impactPeakSpeed = 0;
  ctx.currentYaw = yaw;
  ctx.lastGroundCheckY = pelFloor;
  ctx.flailSeed = (Math.abs(yaw) * 3.7 + Math.abs(impWorldX - impWorldZ)) % (Math.PI * 2);
}

export function applyStandingImpulse(
  ctx: RagdollInternalContext,
  impWorldX: number,
  impWorldY: number,
  impWorldZ: number,
  strength: number,
  isHigh: boolean,
  strikeType?: PunchStrikeType,
  hitBodyPart?: HitBodyPart,
  isAirborneStrike = false
): void {
  if (ctx.mode === 'CALM') return;

  const len = Math.hypot(impWorldX, impWorldZ) || 1;
  const dx = impWorldX / len;
  const dz = impWorldZ / len;
  const tipAxisX = dz;
  const tipAxisZ = -dx;
  const pwr =
    ctx.mode === 'ACTIVE_STAND'
      ? THREE.MathUtils.clamp(strength / 5.4, 0.35, 1.48)
      : THREE.MathUtils.clamp(strength / 3.7, 0.45, 2.5);

  const isBodyCross = strikeType === 'RIGHT_BODY_CROSS';
  const isShovelHook = strikeType === 'LEFT_SHOVEL_HOOK';
  const isUppercut = strikeType === 'RIGHT_UPPERCUT' || strikeType === 'LEFT_UPPERCUT';
  const isOverhand = strikeType === 'RIGHT_OVERHAND' || strikeType === 'LEFT_OVERHAND';
  const isLowLegKick =
    strikeType === 'LOW_LEG_KICK' || strikeType === 'LEFT_LOW_LEG_KICK';
  const isStomp = strikeType === 'STOMP' || strikeType === 'LEFT_STOMP';
  const isDownBackfist =
    strikeType === 'RIGHT_DOWN_BACKFIST' || strikeType === 'LEFT_DOWN_BACKFIST';
  const isBodyHook = Boolean(strikeType && BODY_HOOK_STRIKES.has(strikeType));
  const sideSign = strikeType && RIGHT_STRIKES.has(strikeType) ? 1 : -1;
  const part: HitBodyPart = hitBodyPart ?? (isLowLegKick ? 'L_LEG' : isBodyHook || !isHigh ? 'STOMACH' : 'HEAD');

  // Allow stumbling across floor during punches/shoves before gently regaining stance
  ctx.standStaggerTimer = Math.max(ctx.standStaggerTimer, strikeType ? 0.42 : 0.56);

  if (!strikeType) {
    // Walk-into / shoulder shove: turns yaw & nudges COM into a catch-step without forcing an instant collapse
    const leftX = Math.cos(ctx.currentYaw);
    const leftZ = -Math.sin(ctx.currentYaw);
    const alongLeft = dx * leftX + dz * leftZ;
    const spinSign = Math.abs(alongLeft) > 0.12 ? (alongLeft > 0 ? 1 : -1) : 1;
    ctx.currentYaw = normalizeAngleRad(ctx.currentYaw + (alongLeft * 0.20 + spinSign * 0.12) * pwr);
    ctx.bodies[SEG.PELVIS].vel.x += dx * 1.45 * pwr;
    ctx.bodies[SEG.PELVIS].vel.z += dz * 1.45 * pwr;
    ctx.bodies[SEG.PELVIS].vel.y -= 0.25 * pwr;
    ctx.bodies[SEG.CHEST].vel.x += dx * 2.1 * pwr;
    ctx.bodies[SEG.CHEST].vel.z += dz * 2.1 * pwr;
    ctx.bodies[SEG.CHEST].angVel.x += tipAxisX * 2.6 * pwr;
    ctx.bodies[SEG.CHEST].angVel.y += spinSign * 2.8 * pwr;
    ctx.bodies[SEG.CHEST].angVel.z += tipAxisZ * 2.6 * pwr;
    ctx.bodies[SEG.HEAD].angVel.x += tipAxisX * 2.8 * pwr;
    ctx.bodies[SEG.HEAD].angVel.z += tipAxisZ * 2.8 * pwr;
  } else if (isStomp || isDownBackfist) {
    // Heavy downward strike onto downed ragdoll: drives struck zone into the floor with minimal horizontal launch
    const slamScale = isStomp ? 0.72 : 0.66;
    const slamVy = -Math.max(isStomp ? 4.5 : 4.0, Math.abs(impWorldY) * slamScale) * Math.min(1.4, pwr);
    ctx.bodies[SEG.PELVIS].vel.y += slamVy * 0.50;
    ctx.bodies[SEG.CHEST].vel.y += slamVy * 0.72;
    if (part === 'HEAD') {
      ctx.bodies[SEG.HEAD].vel.y += slamVy * 1.15;
      ctx.bodies[SEG.HEAD].vel.x += dx * (isDownBackfist ? 1.85 : 1.2) * pwr;
      ctx.bodies[SEG.HEAD].vel.z += dz * (isDownBackfist ? 1.85 : 1.2) * pwr;
      ctx.bodies[SEG.HEAD].angVel.y += sideSign * (isDownBackfist ? 5.2 : 3.8) * pwr;
    } else if (part === 'L_LEG' || part === 'R_LEG') {
      const thigh = part === 'L_LEG' ? SEG.L_THIGH : SEG.R_THIGH;
      const shin = part === 'L_LEG' ? SEG.L_SHIN : SEG.R_SHIN;
      ctx.bodies[thigh].vel.y += slamVy;
      ctx.bodies[shin].vel.y += slamVy * 1.1;
    } else if (part === 'L_ARM' || part === 'R_ARM') {
      const ua = part === 'L_ARM' ? SEG.L_UPPER_ARM : SEG.R_UPPER_ARM;
      const fa = part === 'L_ARM' ? SEG.L_FORE_ARM : SEG.R_FORE_ARM;
      ctx.bodies[ua].vel.y += slamVy * 0.9;
      ctx.bodies[fa].vel.y += slamVy * 1.05;
      ctx.bodies[fa].vel.x += dx * 1.6 * pwr;
      ctx.bodies[fa].vel.z += dz * 1.6 * pwr;
    } else {
      ctx.bodies[SEG.SPINE].vel.y += slamVy * 0.95;
      ctx.bodies[SEG.CHEST].vel.y += slamVy;
      ctx.bodies[SEG.PELVIS].vel.y += slamVy * 0.85;
      ctx.bodies[SEG.CHEST].angVel.x += tipAxisX * 3.6 * pwr;
      ctx.bodies[SEG.CHEST].angVel.y += sideSign * (isDownBackfist ? 3.2 : 1.2) * pwr;
      ctx.bodies[SEG.CHEST].angVel.z += tipAxisZ * 3.6 * pwr;
    }
  } else {
    // Planted pelvis absorbs shot downward + slight sway; chest & struck zone whip & twist dramatically
    ctx.bodies[SEG.PELVIS].vel.x += dx * 0.95 * pwr;
    ctx.bodies[SEG.PELVIS].vel.z += dz * 0.95 * pwr;
    ctx.bodies[SEG.PELVIS].vel.y -= 0.42 * pwr;
    ctx.bodies[SEG.CHEST].vel.x += dx * 2.35 * pwr;
    ctx.bodies[SEG.CHEST].vel.z += dz * 2.35 * pwr;
    ctx.bodies[SEG.CHEST].angVel.y += sideSign * 2.4 * pwr;

    if (part === 'HEAD') {
      ctx.bodies[SEG.HEAD].vel.x += dx * 5.6 * pwr;
      ctx.bodies[SEG.HEAD].vel.z += dz * 5.6 * pwr;
      ctx.bodies[SEG.HEAD].vel.y +=
        (isUppercut || isShovelHook ? 2.4 : isOverhand ? -1.5 : 0.85) * pwr +
        Math.max(0, impWorldY * 0.16);
      ctx.bodies[SEG.HEAD].angVel.x += tipAxisX * 7.2 * pwr;
      ctx.bodies[SEG.HEAD].angVel.y += sideSign * 4.2 * pwr;
      ctx.bodies[SEG.HEAD].angVel.z += tipAxisZ * 7.2 * pwr;
      ctx.bodies[SEG.CHEST].vel.x += dx * 1.1 * pwr;
      ctx.bodies[SEG.CHEST].vel.z += dz * 1.1 * pwr;
      ctx.bodies[SEG.CHEST].angVel.x += tipAxisX * 3.8 * pwr;
      ctx.bodies[SEG.CHEST].angVel.z += tipAxisZ * 3.8 * pwr;
    } else if (part === 'CHEST') {
      ctx.bodies[SEG.CHEST].vel.x += dx * 2.4 * pwr;
      ctx.bodies[SEG.CHEST].vel.z += dz * 2.4 * pwr;
      ctx.bodies[SEG.CHEST].vel.y += 0.45 * pwr;
      ctx.bodies[SEG.CHEST].angVel.x += tipAxisX * 4.8 * pwr;
      ctx.bodies[SEG.CHEST].angVel.y += sideSign * 3.4 * pwr;
      ctx.bodies[SEG.CHEST].angVel.z += tipAxisZ * 4.8 * pwr;
      ctx.bodies[SEG.HEAD].angVel.x -= tipAxisX * 3.2 * pwr;
      ctx.bodies[SEG.HEAD].angVel.z -= tipAxisZ * 3.2 * pwr;
    } else if (part === 'STOMACH') {
      const digMult = isShovelHook ? 1.25 : isBodyCross ? 1.15 : 1.0;
      ctx.bodies[SEG.PELVIS].vel.x += dx * 1.35 * digMult * pwr;
      ctx.bodies[SEG.PELVIS].vel.z += dz * 1.35 * digMult * pwr;
      ctx.bodies[SEG.PELVIS].vel.y -= 1.05 * digMult * pwr;
      ctx.bodies[SEG.CHEST].angVel.x -= tipAxisX * 4.8 * digMult * pwr;
      ctx.bodies[SEG.CHEST].angVel.y += sideSign * 4.0 * digMult * pwr;
      ctx.bodies[SEG.CHEST].angVel.z -= tipAxisZ * 4.8 * digMult * pwr;
      ctx.bodies[SEG.HEAD].angVel.x -= tipAxisX * 3.6 * digMult * pwr;
      ctx.bodies[SEG.HEAD].angVel.z -= tipAxisZ * 3.6 * digMult * pwr;
    } else if (part === 'L_ARM' || part === 'R_ARM') {
      const ua = part === 'L_ARM' ? SEG.L_UPPER_ARM : SEG.R_UPPER_ARM;
      const fa = part === 'L_ARM' ? SEG.L_FORE_ARM : SEG.R_FORE_ARM;
      const hd = part === 'L_ARM' ? SEG.L_HAND : SEG.R_HAND;
      const spinSign = part === 'L_ARM' ? -1 : 1;
      ctx.bodies[ua].vel.x += dx * 4.8 * pwr;
      ctx.bodies[ua].vel.z += dz * 4.8 * pwr;
      ctx.bodies[ua].vel.y += 1.2 * pwr;
      ctx.bodies[fa].vel.x += dx * 6.2 * pwr;
      ctx.bodies[fa].vel.z += dz * 6.2 * pwr;
      ctx.bodies[fa].vel.y += 1.6 * pwr;
      ctx.bodies[hd].vel.x += dx * 7.2 * pwr;
      ctx.bodies[hd].vel.z += dz * 7.2 * pwr;
      ctx.bodies[hd].vel.y += 1.9 * pwr;
      ctx.bodies[ua].angVel.x += tipAxisX * 5.2 * pwr;
      ctx.bodies[ua].angVel.y += spinSign * 4.4 * pwr;
      ctx.bodies[ua].angVel.z += tipAxisZ * 5.2 * pwr;
      ctx.bodies[hd].angVel.x += tipAxisX * 6.4 * pwr;
      ctx.bodies[hd].angVel.z += tipAxisZ * 6.4 * pwr;
      ctx.bodies[SEG.CHEST].angVel.y += spinSign * 3.6 * pwr;
      ctx.bodies[SEG.CHEST].angVel.x += tipAxisX * 2.1 * pwr;
      ctx.bodies[SEG.CHEST].angVel.z += tipAxisZ * 2.1 * pwr;
      ctx.bodies[SEG.SPINE].angVel.y += spinSign * 1.9 * pwr;
    } else if (part === 'L_LEG' || part === 'R_LEG') {
      const thigh = part === 'L_LEG' ? SEG.L_THIGH : SEG.R_THIGH;
      const shin = part === 'L_LEG' ? SEG.L_SHIN : SEG.R_SHIN;
      const foot = part === 'L_LEG' ? SEG.L_FOOT : SEG.R_FOOT;
      const spinSign = part === 'L_LEG' ? -1 : 1;
      ctx.bodies[thigh].vel.x += dx * 4.6 * pwr;
      ctx.bodies[thigh].vel.z += dz * 4.6 * pwr;
      ctx.bodies[shin].vel.x += dx * 5.8 * pwr;
      ctx.bodies[shin].vel.z += dz * 5.8 * pwr;
      ctx.bodies[shin].vel.y += 0.9 * pwr;
      ctx.bodies[foot].vel.x += dx * 6.4 * pwr;
      ctx.bodies[foot].vel.z += dz * 6.4 * pwr;
      ctx.bodies[foot].vel.y += 1.1 * pwr;
      ctx.bodies[thigh].angVel.x -= tipAxisX * 4.5 * pwr;
      ctx.bodies[thigh].angVel.z -= tipAxisZ * 4.5 * pwr;
      ctx.bodies[shin].angVel.x += tipAxisX * 5.5 * pwr;
      ctx.bodies[shin].angVel.z += tipAxisZ * 5.5 * pwr;
      ctx.bodies[foot].angVel.x += tipAxisX * 6.0 * pwr;
      ctx.bodies[foot].angVel.z += tipAxisZ * 6.0 * pwr;
      ctx.bodies[SEG.PELVIS].vel.y -= 1.05 * pwr;
      ctx.bodies[SEG.SPINE].angVel.x -= tipAxisX * 1.4 * pwr;
      ctx.bodies[SEG.CHEST].angVel.x -= tipAxisX * 2.6 * pwr;
      ctx.bodies[SEG.CHEST].angVel.y += spinSign * 2.2 * pwr;
      ctx.bodies[SEG.CHEST].angVel.z -= tipAxisZ * 2.6 * pwr;
    }
  }

  if (ctx.mode === 'ACTIVE_STAND') {
    if (part !== 'L_ARM') {
      ctx.bodies[SEG.L_UPPER_ARM].angVel.set(-tipAxisX * 2.8 * pwr, -1.1, -tipAxisZ * 2.8 * pwr);
    }
    if (part !== 'R_ARM') {
      ctx.bodies[SEG.R_UPPER_ARM].angVel.set(-tipAxisX * 2.5 * pwr, 1.1, -tipAxisZ * 2.5 * pwr);
    }

    if (part !== 'L_ARM' && part !== 'R_ARM') {
      addStandDeficit(ctx, strength, part, strikeType, true, isAirborneStrike);
      const { legSweepDrop, heavyHeadDrop, slamDrop } = getDropFlags(
        ctx.standBalanceDeficit,
        strength,
        part,
        isAirborneStrike
      );
      if (legSweepDrop || heavyHeadDrop || slamDrop) {
        ctx.bodies[SEG.PELVIS].vel.y += legSweepDrop ? -0.45 : 0.2;
        ctx.bodies[SEG.L_THIGH].angVel.x += -tipAxisX * 2.2 * pwr;
        ctx.bodies[SEG.L_THIGH].angVel.z += -tipAxisZ * 2.2 * pwr;
        ctx.bodies[SEG.R_THIGH].angVel.x += -tipAxisX * 1.9 * pwr;
        ctx.bodies[SEG.R_THIGH].angVel.z += -tipAxisZ * 1.9 * pwr;
        ctx.bodies[SEG.L_SHIN].angVel.x += tipAxisX * 3.1 * pwr;
        ctx.bodies[SEG.L_SHIN].angVel.z += tipAxisZ * 3.1 * pwr;
        ctx.bodies[SEG.R_SHIN].angVel.x += tipAxisX * 2.7 * pwr;
        ctx.bodies[SEG.R_SHIN].angVel.z += tipAxisZ * 2.7 * pwr;
        ctx.mode = 'LIMP';
        ctx.standBalanceDeficit = 0;
        ctx.standSpinAccum = 0;
        ctx.limpTimer = 0;
        ctx.limpSettleTimer = 0;
        ctx.limpAirTime = 0;
        ctx.anyGroundTouched = false;
        ctx.impactStunTimer = 0.24;
        ctx.postStunTimer = 0;
        ctx.flailSeed = (Math.abs(ctx.currentYaw) * 3.7 + Math.abs(impWorldX - impWorldZ)) % (Math.PI * 2);
      }
    }
  } else {
    if (ctx.mode === 'GET_UP') {
      if (Boolean(strikeType) || strength >= 1.45) {
        const interrupted = tryInterruptGetUp(
          ctx,
          impWorldX,
          impWorldY,
          impWorldZ,
          strength,
          hitBodyPart,
          strikeType,
          isAirborneStrike
        );
        if (!interrupted) {
          ctx.limpSettleTimer = 0;
          return;
        }
      } else {
        ctx.standStaggerTimer = Math.max(ctx.standStaggerTimer, 0.20);
        return;
      }
    }
    ctx.limpSettleTimer = 0;
    ctx.impactStunTimer = Math.max(ctx.impactStunTimer, 0.52);
    ctx.postStunTimer = 0;
  }
}
