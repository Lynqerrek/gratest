import * as THREE from 'three';
import { PlayerJoints } from '../playerModel';
import { applyTwoBoneArmIK, applyTwoBoneLegIK } from './ikSolvers';
import {
  _lFootWorld,
  _lHipWorld,
  _lTargetWorld,
  _rFootWorld,
  _rHipWorld,
  _rTargetWorld,
  AnimFrameContext,
  AnimRuntimeState,
  FOOT_SOLE_HEIGHT,
  TARGET,
} from './types';
import { MovementState } from '../types';

export function evaluateClimbStatePose(
  anim: AnimRuntimeState,
  ctx: AnimFrameContext
): void {
  const p = anim.climbProgress;
  const relTop = anim.climbRelTop;
  const fromAir = anim.climbFromAir;
  const mir = anim.climbMirror;
  const vary = anim.climbVariant;

  if (anim.climbMode === 'TALL') {
    const yawTwist = mir * (0.24 + vary * 0.14);
    const rollSway = mir * (0.17 + vary * 0.08);
    if (p < 0.24) {
      ctx.climbHandWeight = THREE.MathUtils.smoothstep(p, 0.01, 0.14);
      ctx.climbHandPitch = -0.58;
      const t = THREE.MathUtils.smoothstep(p / 0.24, 0, 1);
      const airSwing = fromAir ? Math.sin(t * Math.PI) : 0;
      TARGET.pelvisY = fromAir ? 0.05 * airSwing : -0.1 * t;
      TARGET.pelvisRoll = -rollSway * 0.85 * t;
      TARGET.pelvisYaw = -yawTwist * 0.4 * t;
      TARGET.spinePitch = 0.16 * t + 0.18 * airSwing;
      TARGET.spineYaw = yawTwist * 0.35 * t;
      TARGET.chestYaw = yawTwist * 0.65 * t;
      TARGET.chestRoll = rollSway * 0.72 * t;
      TARGET.headPitch = -0.34 * t;
      TARGET.lShoulderX = -2.35 * t;
      TARGET.rShoulderX = -2.35 * t;
      TARGET.lHipX = fromAir ? 0.3 * airSwing - 0.36 * t : -0.45 * t;
      TARGET.lKneeX = fromAir ? 0.42 + 0.34 * airSwing : 0.62 * t;
      TARGET.lFootX = 0.3 * t;
      TARGET.rHipX = fromAir ? 0.38 * airSwing - 0.2 * t : -0.32 * t;
      TARGET.rKneeX = fromAir ? 0.56 + 0.38 * airSwing : 0.46 * t;
      TARGET.rFootX = 0.26 * t;
    } else if (p < 0.58) {
      ctx.climbHandWeight = 1.0;
      ctx.climbHandPitch = -0.78;
      const t = THREE.MathUtils.smoothstep((p - 0.24) / 0.34, 0, 1);
      const brace = Math.sin(t * Math.PI);
      const swayWave = Math.sin(t * Math.PI * 1.35);
      TARGET.pelvisY = THREE.MathUtils.lerp(fromAir ? 0.0 : -0.1, 0.0, t);
      TARGET.pelvisYaw = -yawTwist * 0.78 * swayWave;
      TARGET.pelvisRoll = -rollSway * 1.12 * brace;
      TARGET.spinePitch = THREE.MathUtils.lerp(0.16, 0.45, t);
      TARGET.spineYaw = yawTwist * 0.48 * swayWave;
      TARGET.chestPitch = 0.1 * t;
      TARGET.chestYaw = yawTwist * 1.25 * swayWave;
      TARGET.chestRoll = rollSway * 1.05 * brace;
      TARGET.headPitch = THREE.MathUtils.lerp(-0.34, -0.22, t);
      TARGET.lHipX = -0.58 - brace * (0.3 + vary * 0.12);
      TARGET.lKneeX = 0.78 + brace * 0.46;
      TARGET.lFootX = 0.32;
      TARGET.rHipX = -0.38 - Math.sin(t * Math.PI * 0.72) * 0.24;
      TARGET.rKneeX = 0.58 + t * 0.44;
      TARGET.rFootX = 0.28;
    } else {
      ctx.climbHandWeight = 1.0 - THREE.MathUtils.smoothstep(p, 0.72, 0.88);
      ctx.climbHandPitch = -1.05;
      const t = THREE.MathUtils.smoothstep((p - 0.58) / 0.42, 0, 1);
      const stepArc = Math.sin(t * Math.PI);
      TARGET.pelvisY = -0.22 * (1 - t) * (1 - t);
      TARGET.pelvisYaw = yawTwist * 0.58 * stepArc - 0.14 * t;
      TARGET.pelvisRoll = rollSway * 1.02 * stepArc;
      TARGET.spinePitch = THREE.MathUtils.lerp(0.44, 0.04, t);
      TARGET.spineYaw = -yawTwist * 0.32 * stepArc;
      TARGET.chestYaw = -yawTwist * 0.65 * stepArc + 0.06 * t;
      TARGET.chestRoll = -rollSway * 0.72 * stepArc;
      TARGET.headPitch = -0.18 * (1 - t);
      TARGET.lShoulderX = -0.26 * stepArc;
      TARGET.rShoulderX = 0.24 * stepArc;
      TARGET.lElbowX = -0.24;
      TARGET.rElbowX = -0.24;
      TARGET.lHipX = -0.78 * (1 - t) - stepArc * 0.36 - 0.05 * t;
      TARGET.lKneeX = 1.06 * (1 - t) + stepArc * 0.26 + 0.1 * t;
      TARGET.lFootX = -0.22 * (1 - t);
      TARGET.rHipX = -0.56 * (1 - t) - stepArc * 0.28 + 0.05 * t;
      TARGET.rKneeX = 0.92 * (1 - t) + stepArc * 0.36 + 0.08 * t;
      TARGET.rFootX = -0.18 * (1 - t);
      ctx.footIkMode = 'CLIMB_TALL';
    }
  } else {
    // Realistic hip-height step-up with planted lower foot, upper step plant, follow-up & athletic body sway
    const needsHands = relTop > 0.72;
    const stepHeightRatio = THREE.MathUtils.clamp(relTop / 0.92, 0.28, 1.02);
    const hopTilt = fromAir ? 0.14 : 0.0;
    const yawTwist = mir * (0.21 + vary * 0.12);
    const rollSway = mir * (0.17 + stepHeightRatio * 0.08);

    if (p < 0.46) {
      // Phase 1: Plant trailing foot on current platform, sway weight over stance leg, step lead leg high onto upper platform
      ctx.climbHandWeight = needsHands ? THREE.MathUtils.smoothstep(p, 0.06, 0.22) : 0;
      ctx.climbHandPitch = -0.98;
      const t = THREE.MathUtils.smoothstep(p / 0.46, 0, 1);
      const swayArc = Math.sin(t * Math.PI);
      TARGET.pelvisY = (fromAir ? 0.04 : -0.04) * swayArc;
      TARGET.pelvisRoll = -rollSway * 1.12 * Math.sin(t * Math.PI * 0.85);
      TARGET.pelvisYaw = -yawTwist * 0.82 * t;
      TARGET.spinePitch = ((needsHands ? 0.34 : 0.2) + stepHeightRatio * 0.12 + hopTilt) * t;
      TARGET.spineYaw = yawTwist * 0.44 * swayArc;
      TARGET.chestYaw = yawTwist * 1.2 * t;
      TARGET.chestRoll = rollSway * 0.95 * swayArc;
      TARGET.headPitch = -0.16 * t;
      if (!needsHands) {
        TARGET.lShoulderX = mir * (0.36 + stepHeightRatio * 0.12) * t;
        TARGET.rShoulderX = -mir * (0.38 + stepHeightRatio * 0.12) * t;
        TARGET.lElbowX = -0.24 - 0.14 * stepHeightRatio * t;
        TARGET.rElbowX = -0.24 - 0.14 * stepHeightRatio * t;
      }
      TARGET.lHipX = -1.08 * stepHeightRatio * t;
      TARGET.lKneeX = 1.42 * stepHeightRatio * t;
      TARGET.lFootX = -0.24 * t;
      TARGET.rHipX = (fromAir ? 0.2 : 0.1) * t;
      TARGET.rKneeX = (fromAir ? 0.44 : 0.14) * t;
    } else {
      // Phase 2: Shift weight across onto planted upper lead leg, drive torso up with counter-sway, bring trail foot up
      ctx.climbHandWeight = needsHands ? 1.0 - THREE.MathUtils.smoothstep(p, 0.62, 0.82) : 0;
      ctx.climbHandPitch = -0.9;
      const t = THREE.MathUtils.smoothstep((p - 0.46) / 0.54, 0, 1);
      const stride = Math.sin(t * Math.PI);
      TARGET.pelvisY = -0.07 * Math.sin(t * Math.PI * 0.85) * (1 - t * 0.5);
      TARGET.pelvisRoll =
        -rollSway * 0.5 * (1 - THREE.MathUtils.smoothstep(t, 0, 0.35)) +
        rollSway * 1.25 * stride * (1 - t * 0.25);
      TARGET.pelvisYaw = -yawTwist * 0.82 * (1 - t) + yawTwist * 0.55 * stride - 0.14 * t;
      TARGET.spinePitch =
        ((needsHands ? 0.34 : 0.2) + stepHeightRatio * 0.12 + hopTilt) * (1 - t) +
        0.09 * stride +
        0.02 * t;
      TARGET.spineYaw = -yawTwist * 0.38 * stride;
      TARGET.chestYaw = yawTwist * 1.2 * (1 - t) - yawTwist * 0.72 * stride + 0.05 * t;
      TARGET.chestRoll = -rollSway * 0.88 * stride;
      TARGET.headPitch = -0.16 * (1 - t);
      if (!needsHands) {
        TARGET.lShoulderX = mir * (0.38 * (1 - t) - 0.38 * stride);
        TARGET.rShoulderX = -mir * (0.38 * (1 - t) - 0.38 * stride);
        TARGET.lElbowX = -0.22 - 0.12 * stride;
        TARGET.rElbowX = -0.22 - 0.12 * stride;
      }
      TARGET.lHipX = -1.08 * stepHeightRatio * (1 - t) - 0.05 * t;
      TARGET.lKneeX = 1.42 * stepHeightRatio * (1 - t) + 0.1 * t;
      TARGET.lFootX = -0.2 * (1 - t);
      TARGET.rHipX = (0.1 - stride * (0.72 + vary * 0.16)) * (1 - t) + 0.05 * t;
      TARGET.rKneeX = (0.14 + stride * 0.96) * (1 - t) + 0.08 * t;
    }
    ctx.footIkMode = 'CLIMB_LOW';
  }

  if (mir < 0) {
    [TARGET.lHipX, TARGET.rHipX] = [TARGET.rHipX, TARGET.lHipX];
    [TARGET.lHipY, TARGET.rHipY] = [-TARGET.rHipY, -TARGET.lHipY];
    [TARGET.lHipZ, TARGET.rHipZ] = [-TARGET.rHipZ, -TARGET.lHipZ];
    [TARGET.lKneeX, TARGET.rKneeX] = [TARGET.rKneeX, TARGET.lKneeX];
    [TARGET.lFootX, TARGET.rFootX] = [TARGET.rFootX, TARGET.lFootX];
    [TARGET.lShoulderX, TARGET.rShoulderX] = [TARGET.rShoulderX, TARGET.lShoulderX];
    [TARGET.lElbowX, TARGET.rElbowX] = [TARGET.rElbowX, TARGET.lElbowX];
  }

  ctx.blendLambda = 22;
}

export function evaluateVaultStatePose(
  anim: AnimRuntimeState,
  ctx: AnimFrameContext
): void {
  // Built from scratch inspired by CC0 parkour vaults:
  // - SLOW: Two-handed clamber/step-through over waist-high wall
  // - MEDIUM: One-handed parkour side/hurdle vault
  // - FAST: Explosive one-handed Speed Vault with lateral scissor leg sweep (upright balanced chest, zero nose-dive tipping)
  const p = anim.climbProgress;
  const mir = anim.climbMirror;
  const fromAir = anim.climbFromAir;
  const tier = anim.climbVaultTier;
  const { latFlare } = ctx;
  ctx.footIkMode = 'NONE';

  if (tier === 'SLOW') {
    // CC0 Two-Handed Clamber / Step-Through Vault
    let bothHandsW = 0;
    if (p < 0.26) {
      const t = THREE.MathUtils.smoothstep(p / 0.26, 0, 1);
      bothHandsW = THREE.MathUtils.smoothstep(p, 0.04, 0.18);
      ctx.climbHandPitch = -0.84;
      TARGET.rollPivotX = 0.10 * t;
      TARGET.rollPivotZ = -0.06 * t;
      TARGET.rollPivotY = THREE.MathUtils.lerp(0.94, 0.90, t);
      TARGET.pelvisY = -0.04 * t;
      TARGET.pelvisPitch = 0.08 * t;
      TARGET.pelvisYaw = -0.10 * t;
      TARGET.spinePitch = 0.18 * t;
      TARGET.chestYaw = 0.08 * t;
      TARGET.headPitch = -0.16 * t;
      TARGET.rHipX = -1.16 * t;
      TARGET.rKneeX = 1.48 * t;
      TARGET.rHipZ = -0.10 * t;
      TARGET.lHipX = 0.24 * t;
      TARGET.lKneeX = 0.34 * t;
    } else if (p < 0.70) {
      const t = THREE.MathUtils.smoothstep((p - 0.26) / 0.44, 0, 1);
      const arc = Math.sin(t * Math.PI);
      bothHandsW = 1.0 - THREE.MathUtils.smoothstep(p, 0.56, 0.68);
      ctx.climbHandPitch = -0.92;
      TARGET.rollPivotX = 0.10 + 0.06 * arc;
      TARGET.rollPivotZ = -0.06 - 0.12 * arc;
      TARGET.rollPivotY = 0.90 - 0.04 * arc;
      TARGET.pelvisY = -0.04 - 0.04 * arc;
      TARGET.pelvisPitch = 0.08 + 0.06 * arc;
      TARGET.pelvisYaw = -0.10 - 0.14 * arc;
      TARGET.pelvisRoll = -0.10 * arc;
      TARGET.spinePitch = 0.18 + 0.06 * arc;
      TARGET.chestYaw = 0.08 + 0.14 * arc;
      TARGET.headPitch = -0.18;
      TARGET.rHipX = THREE.MathUtils.lerp(-1.16, -0.52, t);
      TARGET.rKneeX = THREE.MathUtils.lerp(1.48, 0.72, t);
      TARGET.rHipZ = -0.10 - 0.14 * arc;
      TARGET.lHipX = THREE.MathUtils.lerp(0.24, -1.14, Math.min(1, t * 1.2));
      TARGET.lKneeX = 0.34 + 1.38 * arc;
      TARGET.lHipZ = -0.08 * arc;
    } else {
      const t = THREE.MathUtils.smoothstep((p - 0.70) / 0.30, 0, 1);
      const absorb = Math.sin(t * Math.PI);
      bothHandsW = 0;
      TARGET.rollPivotX = 0.10 * (1 - t);
      TARGET.rollPivotZ = -0.06 * (1 - t);
      TARGET.rollPivotY = THREE.MathUtils.lerp(0.90, 0.94, t) - 0.07 * absorb;
      TARGET.pelvisY = -0.04 * (1 - t) - 0.04 * absorb;
      TARGET.pelvisPitch = 0.08 * (1 - t);
      TARGET.pelvisYaw = -0.10 * (1 - t);
      TARGET.spinePitch = 0.18 * (1 - t) + 0.08 * absorb;
      TARGET.chestYaw = 0.08 * (1 - t);
      TARGET.headPitch = -0.16 * (1 - t);
      TARGET.lShoulderX = 0.22 * (1 - t);
      TARGET.rShoulderX = -0.18 * (1 - t);
      TARGET.lElbowX = -0.32;
      TARGET.rElbowX = -0.32;
      TARGET.rHipX = -0.52 * (1 - t);
      TARGET.rKneeX = THREE.MathUtils.lerp(0.72, 0.12, t) + 0.24 * absorb;
      TARGET.lHipX = -0.68 * (1 - t);
      TARGET.lKneeX = THREE.MathUtils.lerp(0.88, 0.12, t) + 0.22 * absorb;
    }

    ctx.climbLeftHandWeight = bothHandsW;
    ctx.climbRightHandWeight = bothHandsW;
    if (mir < 0) {
      TARGET.rollPivotZ = -TARGET.rollPivotZ;
      TARGET.pelvisYaw = -TARGET.pelvisYaw;
      TARGET.pelvisRoll = -TARGET.pelvisRoll;
      TARGET.chestYaw = -TARGET.chestYaw;
      [TARGET.lHipX, TARGET.rHipX] = [TARGET.rHipX, TARGET.lHipX];
      [TARGET.lKneeX, TARGET.rKneeX] = [TARGET.rKneeX, TARGET.lKneeX];
      [TARGET.lHipZ, TARGET.rHipZ] = [-TARGET.rHipZ, -TARGET.lHipZ];
      [TARGET.lShoulderX, TARGET.rShoulderX] = [TARGET.rShoulderX, TARGET.lShoulderX];
    }
    ctx.blendLambda = 28;
    return;
  }

  // CC0 Speed Vault (FAST) & Side Hurdle Vault (MEDIUM):
  // Upright, controlled torso pitch (<= ~24 deg total), clean lateral hip bank + leg sweep over obstacle
  const isFast = tier === 'FAST';
  const rootPitchPeak = isFast ? 0.20 : 0.14;
  const bankPeak = isFast ? 0.42 : 0.46;
  let plantHandW = 0;

  if (p < 0.22) {
    // Phase 1: Split-step takeoff, reach planted palm onto barrier top, drive lead knee & counter-arm
    const t = THREE.MathUtils.smoothstep(p / 0.22, 0, 1);
    plantHandW = THREE.MathUtils.smoothstep(p, 0.03, 0.15);
    ctx.climbHandPitch = -0.82;

    TARGET.rollPivotX = (fromAir ? 0.14 : 0.04) * (1 - t) + rootPitchPeak * 0.85 * t;
    TARGET.rollPivotZ = -bankPeak * 0.42 * t;
    TARGET.rollPivotY = THREE.MathUtils.lerp(0.94, 0.90, t);

    TARGET.pelvisY = -0.04 * t;
    TARGET.pelvisPitch = (isFast ? 0.12 : 0.08) * t;
    TARGET.pelvisYaw = -0.14 * t;
    TARGET.pelvisRoll = -0.10 * t;
    TARGET.spinePitch = (isFast ? 0.22 : 0.16) * t;
    TARGET.chestYaw = 0.16 * t;
    TARGET.chestRoll = -0.06 * t;
    TARGET.headPitch = -0.22 * t;

    // Free off-arm drives smoothly forward-up like a sprinter/hurdler
    TARGET.rShoulderX = (isFast ? -1.04 : -0.78) * t;
    TARGET.rShoulderZ = -latFlare - 0.22 * t;
    TARGET.rElbowX = -1.08 * t;

    // Lead knee snaps upward while rear leg finishes pushing off ground
    TARGET.rHipX = (isFast ? -1.16 : -1.06) * t;
    TARGET.rKneeX = (isFast ? 1.44 : 1.32) * t;
    TARGET.rHipZ = -0.14 * t;
    TARGET.rFootX = 0.20 * t;

    TARGET.lHipX = (fromAir ? -0.45 : 0.34) * t;
    TARGET.lKneeX = (fromAir ? 0.82 : 0.26) * t;
    TARGET.lHipZ = -0.08 * t;
  } else if (p < 0.62) {
    // Phase 2: One-hand support & athletic lateral scissor sweep cleanly past the planted arm
    const t = THREE.MathUtils.smoothstep((p - 0.22) / 0.40, 0, 1);
    const arc = Math.sin(t * Math.PI);
    plantHandW = 1.0 - THREE.MathUtils.smoothstep(p, 0.52, 0.62) * 0.28;
    ctx.climbHandPitch = -0.88;

    TARGET.rollPivotX = rootPitchPeak * (0.85 + 0.15 * arc);
    TARGET.rollPivotZ = -bankPeak * (0.42 + 0.58 * arc);
    TARGET.rollPivotY = 0.90 - 0.04 * arc;

    TARGET.pelvisY = -0.04 - 0.05 * arc;
    TARGET.pelvisPitch = (isFast ? 0.12 : 0.08) + 0.06 * arc;
    TARGET.pelvisYaw = -0.14 - (isFast ? 0.16 : 0.20) * arc;
    TARGET.pelvisRoll = -0.10 - 0.12 * arc;
    TARGET.spinePitch = (isFast ? 0.22 : 0.16) + 0.06 * arc;
    TARGET.chestYaw = 0.16 + (isFast ? 0.18 : 0.20) * arc;
    TARGET.chestRoll = -0.06 - 0.04 * arc;
    TARGET.headPitch = -0.22 - 0.08 * arc;

    // Free arm arcs back-outward for crisp mid-air counterbalance
    TARGET.rShoulderX = THREE.MathUtils.lerp(isFast ? -1.04 : -0.78, 0.32, t);
    TARGET.rShoulderZ = -latFlare - 0.22 - 0.18 * arc;
    TARGET.rElbowX = THREE.MathUtils.lerp(-1.08, -0.74, t);

    // Both legs tuck and swing past the barrier side, lead leg opens early for far-side landing
    TARGET.rHipX = THREE.MathUtils.lerp(isFast ? -1.16 : -1.06, -0.72, Math.pow(t, 1.25));
    TARGET.rKneeX = THREE.MathUtils.lerp(isFast ? 1.44 : 1.32, 0.96, Math.pow(t, 1.25));
    TARGET.rHipZ = -0.14 - 0.18 * arc;
    TARGET.rFootX = 0.22 * (1 - t * 0.65);

    TARGET.lHipX = THREE.MathUtils.lerp(fromAir ? -0.45 : 0.34, -1.18, Math.min(1, t * 1.18)) - 0.14 * arc;
    TARGET.lKneeX = THREE.MathUtils.lerp(fromAir ? 0.82 : 0.26, 1.66, Math.min(1, t * 1.18)) + 0.18 * arc;
    TARGET.lHipZ = -0.08 - 0.18 * arc;
    TARGET.lFootX = 0.26 * arc;
  } else if (p < 0.84) {
    // Phase 3: Push cleanly off the palm, level upright, extend lead foot to far ground
    const t = THREE.MathUtils.smoothstep((p - 0.62) / 0.22, 0, 1);
    const pushSwing = Math.sin(t * Math.PI);
    plantHandW = Math.max(0, 0.72 * (1 - THREE.MathUtils.smoothstep(p, 0.62, 0.70)));
    ctx.climbHandPitch = -0.80;

    TARGET.rollPivotX = THREE.MathUtils.lerp(rootPitchPeak * 0.85, 0.08, t);
    TARGET.rollPivotZ = -bankPeak * 0.42 * (1 - t);
    TARGET.rollPivotY = THREE.MathUtils.lerp(0.90, 0.94, t);

    TARGET.pelvisY = -0.04 * (1 - t);
    TARGET.pelvisPitch = THREE.MathUtils.lerp(isFast ? 0.12 : 0.08, 0.04, t);
    TARGET.pelvisYaw = -0.14 * (1 - t);
    TARGET.pelvisRoll = -0.10 * (1 - t);
    TARGET.spinePitch = THREE.MathUtils.lerp(isFast ? 0.22 : 0.16, 0.14, t);
    TARGET.chestYaw = 0.16 * (1 - t);
    TARGET.chestRoll = -0.06 * (1 - t);
    TARGET.headPitch = -0.22 * (1 - t);

    TARGET.rShoulderX = THREE.MathUtils.lerp(0.32, -0.26, t);
    TARGET.rShoulderZ = -latFlare - 0.22 * (1 - t);
    TARGET.rElbowX = THREE.MathUtils.lerp(-0.74, -0.44, t);
    TARGET.lShoulderX = 0.28 * pushSwing;
    TARGET.lElbowX = -0.48;

    TARGET.rHipX = THREE.MathUtils.lerp(-0.72, -0.32, t);
    TARGET.rKneeX = THREE.MathUtils.lerp(0.96, 0.36, t);
    TARGET.rHipZ = -0.14 * (1 - t);
    TARGET.rFootX = -0.10 * t;

    TARGET.lHipX = THREE.MathUtils.lerp(-1.18, 0.16, t);
    TARGET.lKneeX = THREE.MathUtils.lerp(1.66, 0.52, t);
    TARGET.lHipZ = -0.08 * (1 - t);
  } else {
    // Phase 4: Elastic knee compression & seamless sprint/jog exit
    const t = THREE.MathUtils.smoothstep((p - 0.84) / 0.16, 0, 1);
    const absorb = Math.sin(t * Math.PI);
    plantHandW = 0;

    TARGET.rollPivotX = 0.08 * (1 - t) + 0.05 * absorb;
    TARGET.rollPivotZ = 0;
    TARGET.rollPivotY = 0.94 - 0.07 * absorb;

    TARGET.pelvisY = -0.06 * absorb;
    TARGET.pelvisPitch = 0.04 * (1 - t);
    TARGET.spinePitch = 0.14 * (1 - t) + 0.08 * absorb;

    TARGET.rShoulderX = -0.26 * (1 - t) - 0.16 * absorb;
    TARGET.lShoulderX = 0.18 * (1 - t);
    TARGET.lElbowX = -0.48;
    TARGET.rElbowX = -0.44;

    TARGET.rHipX = -0.32 * (1 - t) - 0.16 * absorb;
    TARGET.rKneeX = THREE.MathUtils.lerp(0.36, 0.12, t) + 0.28 * absorb;
    TARGET.lHipX = 0.16 * (1 - t) - 0.12 * absorb;
    TARGET.lKneeX = THREE.MathUtils.lerp(0.52, 0.12, t) + 0.22 * absorb;
  }

  if (mir > 0) {
    ctx.climbLeftHandWeight = plantHandW;
    ctx.climbRightHandWeight = 0;
  } else {
    ctx.climbLeftHandWeight = 0;
    ctx.climbRightHandWeight = plantHandW;
    TARGET.rollPivotZ = -TARGET.rollPivotZ;
    TARGET.rollPivotYRot = -TARGET.rollPivotYRot;
    TARGET.pelvisRoll = -TARGET.pelvisRoll;
    TARGET.pelvisYaw = -TARGET.pelvisYaw;
    TARGET.spineYaw = -TARGET.spineYaw;
    TARGET.chestYaw = -TARGET.chestYaw;
    TARGET.chestRoll = -TARGET.chestRoll;
    TARGET.headYaw = -TARGET.headYaw;
    [TARGET.lHipX, TARGET.rHipX] = [TARGET.rHipX, TARGET.lHipX];
    [TARGET.lKneeX, TARGET.rKneeX] = [TARGET.rKneeX, TARGET.lKneeX];
    [TARGET.lFootX, TARGET.rFootX] = [TARGET.rFootX, TARGET.lFootX];
    [TARGET.lHipZ, TARGET.rHipZ] = [-TARGET.rHipZ, -TARGET.lHipZ];
    [TARGET.lShoulderX, TARGET.rShoulderX] = [TARGET.rShoulderX, TARGET.lShoulderX];
    [TARGET.lShoulderZ, TARGET.rShoulderZ] = [-TARGET.rShoulderZ, -TARGET.lShoulderZ];
    [TARGET.lElbowX, TARGET.rElbowX] = [TARGET.rElbowX, TARGET.lElbowX];
  }

  ctx.blendLambda = isFast ? 34 : 28;
}

export function applyClimbFootIK(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  footIkMode: 'CLIMB_LOW' | 'CLIMB_TALL'
): void {
  if (footIkMode === 'CLIMB_LOW') {
    const p = anim.climbProgress;
    const topAnkleY = anim.climbLedgeTopY + FOOT_SOLE_HEIGHT + 0.012;
    const startAnkleY = anim.climbStartY + FOOT_SOLE_HEIGHT + 0.004;
    const useRightLead = anim.climbMirror < 0;

    const trailHip = useRightLead ? joints.leftHip : joints.rightHip;
    const trailKnee = useRightLead ? joints.leftKnee : joints.rightKnee;
    const trailFoot = useRightLead ? joints.leftFoot : joints.rightFoot;
    const trailFootPos = useRightLead ? _lFootWorld : _rFootWorld;
    const trailTarget = useRightLead ? _lTargetWorld : _rTargetWorld;
    const trailSide: 1 | -1 = useRightLead ? 1 : -1;

    const leadHip = useRightLead ? joints.rightHip : joints.leftHip;
    const leadKnee = useRightLead ? joints.rightKnee : joints.leftKnee;
    const leadFoot = useRightLead ? joints.rightFoot : joints.leftFoot;
    const leadFootPos = useRightLead ? _rFootWorld : _lFootWorld;
    const leadTarget = useRightLead ? _rTargetWorld : _lTargetWorld;
    const leadSide: 1 | -1 = useRightLead ? -1 : 1;

    // 1) Lead leg: clears wall lip early, steps squarely onto upper platform foothold, holds weight through climb
    const leadYBlend = THREE.MathUtils.smoothstep(p, 0.02, 0.34);
    const leadXZBlend = THREE.MathUtils.smoothstep(p, 0.14, 0.42);
    const leadClearArc =
      p < 0.44
        ? Math.sin(THREE.MathUtils.clamp(p / 0.44, 0, 1) * Math.PI) *
          (0.16 + Math.min(0.12, Math.max(0, anim.climbRelTop) * 0.08))
        : 0;
    const leadWeight =
      THREE.MathUtils.smoothstep(p, 0.04, 0.18) * (1 - THREE.MathUtils.smoothstep(p, 0.88, 0.99));

    if (leadWeight > 0.005) {
      leadTarget.set(
        THREE.MathUtils.lerp(leadFootPos.x, anim.climbLeadFootTopWorld.x, leadXZBlend),
        THREE.MathUtils.lerp(Math.max(leadFootPos.y, startAnkleY), topAnkleY, leadYBlend) +
          leadClearArc,
        THREE.MathUtils.lerp(leadFootPos.z, anim.climbLeadFootTopWorld.z, leadXZBlend)
      );
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        leadHip,
        leadKnee,
        leadFoot,
        leadTarget,
        leadSide,
        0.95 * leadWeight,
        0.88 * leadWeight,
        p < 0.38 ? -0.18 * (1 - leadXZBlend) : 0,
        leadSide * 0.04,
        false
      );
    }

    // 2) Trail leg: stays planted on current/lower platform during step-up (p < 0.48), then swings over lip onto top platform
    if (!anim.climbFromAir && p < 0.48) {
      const pushToeT = THREE.MathUtils.smoothstep(p, 0.26, 0.48);
      const plantFade = 1 - THREE.MathUtils.smoothstep(p, 0.43, 0.48);
      trailTarget.set(
        anim.climbTrailFootStartWorld.x,
        startAnkleY + pushToeT * 0.065,
        anim.climbTrailFootStartWorld.z
      );
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        trailHip,
        trailKnee,
        trailFoot,
        trailTarget,
        trailSide,
        0.95 * plantFade,
        0.9 * plantFade,
        pushToeT * 0.32,
        trailSide * 0.04,
        false
      );
    } else if (p >= 0.45) {
      const swingXZ = THREE.MathUtils.smoothstep(p, 0.52, 0.88);
      const swingY = THREE.MathUtils.smoothstep(p, 0.46, 0.84);
      const edgeLift =
        Math.sin(THREE.MathUtils.clamp((p - 0.46) / 0.42, 0, 1) * Math.PI) *
        (0.18 + Math.min(0.12, Math.max(0, anim.climbRelTop) * 0.08));
      const trailFade =
        THREE.MathUtils.smoothstep(p, 0.45, 0.56) * (1 - THREE.MathUtils.smoothstep(p, 0.91, 0.99));
      const swingStartX = anim.climbFromAir
        ? trailFootPos.x
        : anim.climbTrailFootStartWorld.x;
      const swingStartZ = anim.climbFromAir
        ? trailFootPos.z
        : anim.climbTrailFootStartWorld.z;
      const swingStartY = anim.climbFromAir ? Math.max(trailFootPos.y, startAnkleY) : startAnkleY + 0.06;

      trailTarget.set(
        THREE.MathUtils.lerp(swingStartX, anim.climbTrailFootEndWorld.x, swingXZ),
        THREE.MathUtils.lerp(swingStartY, topAnkleY, swingY) + edgeLift,
        THREE.MathUtils.lerp(swingStartZ, anim.climbTrailFootEndWorld.z, swingXZ)
      );
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        trailHip,
        trailKnee,
        trailFoot,
        trailTarget,
        trailSide,
        0.94 * trailFade,
        0.86 * trailFade,
        (1 - swingY) * 0.22,
        trailSide * 0.04,
        false
      );
    }

    anim.lFootTargetY = _lFootWorld.y;
    anim.rFootTargetY = _rFootWorld.y;
  } else {
    const p = anim.climbProgress;
    const topAnkleY = anim.climbLedgeTopY + FOOT_SOLE_HEIGHT + 0.015;
    const useRightLead = anim.climbMirror < 0;
    const leadHip = useRightLead ? joints.rightHip : joints.leftHip;
    const leadKnee = useRightLead ? joints.rightKnee : joints.leftKnee;
    const leadFoot = useRightLead ? joints.rightFoot : joints.leftFoot;
    const leadHipPos = useRightLead ? _rHipWorld : _lHipWorld;
    const leadFootPos = useRightLead ? _rFootWorld : _lFootWorld;
    const leadTarget = useRightLead ? _rTargetWorld : _lTargetWorld;
    const leadSide: 1 | -1 = useRightLead ? -1 : 1;

    if (p >= 0.64 && leadHipPos.y >= topAnkleY - 0.54 && leadFootPos.y < topAnkleY) {
      const easeW =
        THREE.MathUtils.smoothstep(p, 0.64, 0.78) * (1 - THREE.MathUtils.smoothstep(p, 0.88, 0.99));
      leadTarget.set(leadFootPos.x, topAnkleY, leadFootPos.z);
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        leadHip,
        leadKnee,
        leadFoot,
        leadTarget,
        leadSide,
        0.85 * easeW,
        0.78 * easeW,
        0,
        leadSide * 0.04
      );
    }
    anim.lFootTargetY = _lFootWorld.y;
    anim.rFootTargetY = _rFootWorld.y;
  }
}

export function applyClimbHandIK(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  state: MovementState,
  ctx: AnimFrameContext
): boolean {
  const leftClimbHandW = ctx.climbLeftHandWeight >= 0 ? ctx.climbLeftHandWeight : ctx.climbHandWeight;
  const rightClimbHandW = ctx.climbRightHandWeight >= 0 ? ctx.climbRightHandWeight : ctx.climbHandWeight;
  if ((leftClimbHandW > 0.001 || rightClimbHandW > 0.001) && (state === 'CLIMB' || state === 'CLIMB_VAULT')) {
    joints.root.updateMatrixWorld(true);
    if (leftClimbHandW > 0.001) {
      applyTwoBoneArmIK(
        joints.chest,
        joints.leftShoulder,
        joints.leftElbow,
        joints.leftHand,
        anim.climbLeftHandWorld,
        1,
        leftClimbHandW,
        ctx.climbHandPitch
      );
    }
    if (rightClimbHandW > 0.001) {
      applyTwoBoneArmIK(
        joints.chest,
        joints.rightShoulder,
        joints.rightElbow,
        joints.rightHand,
        anim.climbRightHandWorld,
        -1,
        rightClimbHandW,
        ctx.climbHandPitch
      );
    }
    return true;
  }
  return false;
}
