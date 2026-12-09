import * as THREE from 'three';
import {
  GRAVITY,
  RagdollInternalContext,
  SEG,
  SEG_COUNT,
} from './types';
import {
  resolveHorizontalStandClearance,
  sampleLocalGround,
} from './worldContacts';
import {
  applyJointTorqueToward,
  applyViscousJointDamping,
  computeCenterOfMass,
  orientBodyToQuat,
} from './xpbdSolver';

export function applyForcesAndDamping(ctx: RagdollInternalContext, dt: number): void {
  const linAirDrag = Math.exp(-0.14 * dt);
  const angAirDrag = Math.exp(-0.95 * dt);

  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    b.vel.y -= GRAVITY * dt;
    b.vel.x *= linAirDrag;
    b.vel.z *= linAirDrag;
    b.angVel.multiplyScalar(angAirDrag);
  }

  // GTA 5 Euphoria viscoelastic joint tone across all 16 joints
  if (ctx.mode === 'ACTIVE_STAND') {
    const jd = 10.5;
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.SPINE, jd, dt);
    applyViscousJointDamping(ctx, SEG.SPINE, SEG.CHEST, jd, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.NECK, jd * 0.92, dt);
    applyViscousJointDamping(ctx, SEG.NECK, SEG.HEAD, jd * 0.9, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.L_UPPER_ARM, jd * 0.72, dt);
    applyViscousJointDamping(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, jd * 0.78, dt);
    applyViscousJointDamping(ctx, SEG.L_FORE_ARM, SEG.L_HAND, jd * 0.65, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.R_UPPER_ARM, jd * 0.72, dt);
    applyViscousJointDamping(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, jd * 0.78, dt);
    applyViscousJointDamping(ctx, SEG.R_FORE_ARM, SEG.R_HAND, jd * 0.65, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.L_THIGH, jd * 0.85, dt);
    applyViscousJointDamping(ctx, SEG.L_THIGH, SEG.L_SHIN, jd * 0.82, dt);
    applyViscousJointDamping(ctx, SEG.L_SHIN, SEG.L_FOOT, jd * 0.75, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.R_THIGH, jd * 0.85, dt);
    applyViscousJointDamping(ctx, SEG.R_THIGH, SEG.R_SHIN, jd * 0.82, dt);
    applyViscousJointDamping(ctx, SEG.R_SHIN, SEG.R_FOOT, jd * 0.75, dt);
  } else if (ctx.mode === 'GET_UP') {
    const jd = 3.2;
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.SPINE, jd, dt);
    applyViscousJointDamping(ctx, SEG.SPINE, SEG.CHEST, jd, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.NECK, jd * 0.88, dt);
    applyViscousJointDamping(ctx, SEG.NECK, SEG.HEAD, jd * 0.85, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.L_UPPER_ARM, jd * 0.7, dt);
    applyViscousJointDamping(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, jd * 0.75, dt);
    applyViscousJointDamping(ctx, SEG.L_FORE_ARM, SEG.L_HAND, jd * 0.6, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.R_UPPER_ARM, jd * 0.7, dt);
    applyViscousJointDamping(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, jd * 0.75, dt);
    applyViscousJointDamping(ctx, SEG.R_FORE_ARM, SEG.R_HAND, jd * 0.6, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.L_THIGH, jd * 0.8, dt);
    applyViscousJointDamping(ctx, SEG.L_THIGH, SEG.L_SHIN, jd * 0.75, dt);
    applyViscousJointDamping(ctx, SEG.L_SHIN, SEG.L_FOOT, jd * 0.65, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.R_THIGH, jd * 0.8, dt);
    applyViscousJointDamping(ctx, SEG.R_THIGH, SEG.R_SHIN, jd * 0.75, dt);
    applyViscousJointDamping(ctx, SEG.R_SHIN, SEG.R_FOOT, jd * 0.65, dt);
  } else {
    const stunned = ctx.impactStunTimer > 0;
    const dampScale = ctx.impactWhipTimer > 0 ? 0.14 : 1.0;
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.SPINE, (stunned ? 3.4 : 5.6) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.SPINE, SEG.CHEST, (stunned ? 3.4 : 5.6) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.NECK, (stunned ? 2.2 : 3.6) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.NECK, SEG.HEAD, (stunned ? 2.0 : 3.4) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.L_UPPER_ARM, (stunned ? 1.8 : 3.0) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, (stunned ? 1.6 : 2.8) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.L_FORE_ARM, SEG.L_HAND, (stunned ? 1.2 : 2.2) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.R_UPPER_ARM, (stunned ? 1.8 : 3.0) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, (stunned ? 1.6 : 2.8) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.R_FORE_ARM, SEG.R_HAND, (stunned ? 1.2 : 2.2) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.L_THIGH, (stunned ? 3.0 : 4.4) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.L_THIGH, SEG.L_SHIN, (stunned ? 1.9 : 3.0) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.L_SHIN, SEG.L_FOOT, (stunned ? 1.4 : 2.4) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.R_THIGH, (stunned ? 3.0 : 4.4) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.R_THIGH, SEG.R_SHIN, (stunned ? 1.9 : 3.0) * dampScale, dt);
    applyViscousJointDamping(ctx, SEG.R_SHIN, SEG.R_FOOT, (stunned ? 1.4 : 2.4) * dampScale, dt);
  }

  if (ctx.mode === 'LIMP') {
    if (!ctx.allowAutoGetUp) {
      return;
    }

    // Brief 0.14s sustained fulcrum/differential-momentum impulse so XPBD ball joints don't average away regional impacts
    if (ctx.impactWhipTimer > 0) {
      const dx = ctx.impactWhipDirX;
      const dz = ctx.impactWhipDirZ;
      const tipX = dz;
      const tipZ = -dx;
      const chest = ctx.bodies[SEG.CHEST];
      const head = ctx.bodies[SEG.HEAD];
      const pel = ctx.bodies[SEG.PELVIS];
      const lSh = ctx.bodies[SEG.L_SHIN];
      const rSh = ctx.bodies[SEG.R_SHIN];

      if (ctx.impactWhipStyle === 'LOW_TRIP') {
        chest.vel.x += dx * 9.5 * dt;
        chest.vel.z += dz * 9.5 * dt;
        head.vel.x += dx * 11.0 * dt;
        head.vel.z += dz * 11.0 * dt;
        pel.vel.y += 4.5 * dt;
        lSh.vel.x -= dx * 4.5 * dt;
        lSh.vel.z -= dz * 4.5 * dt;
        rSh.vel.x -= dx * 4.5 * dt;
        rSh.vel.z -= dz * 4.5 * dt;
        chest.angVel.x += tipX * 16.0 * dt;
        chest.angVel.z += tipZ * 16.0 * dt;
      } else if (ctx.impactWhipStyle === 'UPPER_BONK') {
        chest.vel.x -= dx * 8.0 * dt;
        chest.vel.z -= dz * 8.0 * dt;
        head.vel.x -= dx * 10.0 * dt;
        head.vel.z -= dz * 10.0 * dt;
        pel.vel.x += dx * 8.5 * dt;
        pel.vel.z += dz * 8.5 * dt;
        lSh.vel.x += dx * 11.5 * dt;
        lSh.vel.z += dz * 11.5 * dt;
        rSh.vel.x += dx * 11.5 * dt;
        rSh.vel.z += dz * 11.5 * dt;
        chest.angVel.x -= tipX * 16.0 * dt;
        chest.angVel.z -= tipZ * 16.0 * dt;
      } else if (ctx.impactWhipStyle === 'SWEEPER_HIT') {
        const swX = ctx.impactWhipSweepX;
        const swZ = ctx.impactWhipSweepZ;
        if (ctx.impactWhipHitH < 0.94) {
          chest.vel.x += dx * 8.0 * dt;
          chest.vel.z += dz * 8.0 * dt;
          head.vel.x += dx * 9.0 * dt;
          head.vel.z += dz * 9.0 * dt;
          lSh.vel.x += swX * 2.2 * dt;
          lSh.vel.z += swZ * 2.2 * dt;
          rSh.vel.x += swX * 2.2 * dt;
          rSh.vel.z += swZ * 2.2 * dt;
        } else {
          chest.vel.x += swX * 2.2 * dt;
          chest.vel.z += swZ * 2.2 * dt;
          head.vel.x += swX * 2.5 * dt;
          head.vel.z += swZ * 2.5 * dt;
          lSh.vel.x += dx * 8.5 * dt;
          lSh.vel.z += dz * 8.5 * dt;
          rSh.vel.x += dx * 8.5 * dt;
          rSh.vel.z += dz * 8.5 * dt;
        }
      }
      return;
    }

    const pel = ctx.bodies[SEG.PELVIS];
    const chest = ctx.bodies[SEG.CHEST];
    const floorY = sampleLocalGround(ctx, pel.pos.x, pel.pos.z, pel.pos.y + 0.35, 0.35);
    const clearance = pel.pos.y - floorY;
    const asym = Math.sin(ctx.flailSeed) >= 0 ? 1 : -1;
    const comSpd = ctx._comVel.length();

    // 1. GTA 5 Active Stumble Catch-Step Reflex (tries to catch balance, pedal legs & reach hands on stumbles/trips)
    if (ctx.stumbleCatchTimer > 0 && clearance > 0.38) {
      const catchFade = THREE.MathUtils.clamp(ctx.stumbleCatchTimer / 0.48, 0, 1);
      const tStep = ctx.limpTimer * (ctx.flailFreq * 1.15) + ctx.flailSeed;
      const stepOsc = Math.sin(tStep);
      const braceArmX = -0.95 - stepOsc * 0.42;

      ctx._v1.set(0, 1, 0).applyQuaternion(pel.quat);
      if (ctx._v1.y > 0.32) {
        // Soft counter-balance torque trying to keep upper torso from folding instantly
        const pelLean = THREE.MathUtils.clamp(comSpd * 0.08, 0, 0.34);
        ctx._q1.setFromAxisAngle(ctx._axisUp, ctx.currentYaw);
        ctx._euler.set(pelLean, 0, asym * 0.14, 'XYZ');
        ctx._q2.setFromEuler(ctx._euler).premultiply(ctx._q1);
        orientBodyToQuat(ctx, pel, ctx._q2, 16 * catchFade, 3.2, dt);
        orientBodyToQuat(ctx, chest, ctx._q2, 20 * catchFade, 3.6, dt);
      }

      applyJointTorqueToward(ctx, SEG.CHEST, SEG.L_UPPER_ARM, braceArmX, 0, 0.56, 3.0 * catchFade, 0.45, dt, 6.2);
      applyJointTorqueToward(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -0.92, 0, 0, 2.4 * catchFade, 0.4, dt, 4.8);
      applyJointTorqueToward(ctx, SEG.CHEST, SEG.R_UPPER_ARM, braceArmX + stepOsc * 0.84, 0, -0.56, 3.0 * catchFade, 0.45, dt, 6.2);
      applyJointTorqueToward(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -0.84, 0, 0, 2.4 * catchFade, 0.4, dt, 4.8);

      // Bicycling / catch-stepping legs under center of mass
      applyJointTorqueToward(ctx, SEG.PELVIS, SEG.L_THIGH, -0.55 + stepOsc * 0.65, 0, 0.14, 3.4 * catchFade, 0.55, dt, 7.6);
      applyJointTorqueToward(ctx, SEG.L_THIGH, SEG.L_SHIN, 0.82 - stepOsc * 0.52, 0, 0, 3.1 * catchFade, 0.5, dt, 6.8);
      applyJointTorqueToward(ctx, SEG.PELVIS, SEG.R_THIGH, -0.55 - stepOsc * 0.65, 0, -0.14, 3.4 * catchFade, 0.55, dt, 7.6);
      applyJointTorqueToward(ctx, SEG.R_THIGH, SEG.R_SHIN, 0.82 + stepOsc * 0.52, 0, 0, 3.1 * catchFade, 0.5, dt, 6.8);
      return;
    }

    if (ctx.impactStunTimer > 0) {
      // During wall-slump / initial collapse while still above ground, subtle GTA 5 catchFall arm reach
      if (!ctx.anyGroundTouched && clearance > 0.32 && clearance < 1.25 && ctx.limpTimer < 0.52) {
        applyJointTorqueToward(ctx, SEG.CHEST, SEG.L_UPPER_ARM, -0.88, 0, 0.54, 2.3, 0.4, dt, 4.4);
        applyJointTorqueToward(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -0.86, 0, 0, 1.9, 0.35, dt, 3.6);
        applyJointTorqueToward(ctx, SEG.L_FORE_ARM, SEG.L_HAND, -0.35, 0, 0, 1.0, 0.25, dt, 1.8);
        applyJointTorqueToward(ctx, SEG.CHEST, SEG.R_UPPER_ARM, -0.76, 0, -0.48, 2.3, 0.4, dt, 4.4);
        applyJointTorqueToward(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -0.76, 0, 0, 1.9, 0.35, dt, 3.6);
        applyJointTorqueToward(ctx, SEG.R_FORE_ARM, SEG.R_HAND, -0.35, 0, 0, 1.0, 0.25, dt, 1.8);
      }
      return;
    }

    if (!ctx.anyGroundTouched && clearance > 0.35) {
      // GTA 5 Euphoria: orientation- & velocity-aware mid-air flailing -> directional CatchFall / BraceForImpact
      const fallSpd = -ctx._comVel.y;
      const isFallingDown = fallSpd > 1.75;
      const braceBlend = isFallingDown
        ? THREE.MathUtils.smoothstep(clearance, 2.75, 0.64)
        : 0;
      const flailBlend = 1 - braceBlend;
      const headLow = ctx.bodies[SEG.HEAD].pos.y < pel.pos.y - 0.06 ? 1 : 0;

      // Classify chest facing relative to world vertical: < -0.22 = facing floor (prone), > 0.22 = facing sky (supine)
      ctx._v1.set(0, 0, 1).applyQuaternion(chest.quat);
      const chestFwdY = ctx._v1.y;
      const facingDown = THREE.MathUtils.clamp((-chestFwdY - 0.12) / 0.65, 0, 1);
      const facingUp = THREE.MathUtils.clamp((chestFwdY - 0.12) / 0.65, 0, 1);

      const spinBoost = THREE.MathUtils.clamp(chest.angVel.length() * 0.08, 0, 0.45);
      const t = ctx.limpAirTime * ctx.flailFreq * (1 + spinBoost) + ctx.flailSeed;
      const waveL = Math.sin(t);
      const waveR = Math.sin(t + Math.PI * (0.68 + ctx.writhePose * 0.44));
      const legWave = Math.sin(t * 0.88 + 0.52 + ctx.writhePose * 0.4);

      // Spine & Neck: protect skull on back-first/inverted falls; spot landing when diving face-first high up
      const spineBracePitch = headLow
        ? 0.55
        : facingDown > 0.45
        ? -0.14
        : 0.38;
      const spinePitch = (spineBracePitch * braceBlend - 0.14 * flailBlend) * 0.5;
      const spineYaw = 0.22 * waveL * flailBlend * 0.5;
      const spineRoll = 0.14 * asym * flailBlend * 0.5;
      applyJointTorqueToward(ctx, SEG.PELVIS, SEG.SPINE, spinePitch, spineYaw, spineRoll, 2.5 + 2.7 * braceBlend, 0.55, dt, 6.6);
      applyJointTorqueToward(ctx, SEG.SPINE, SEG.CHEST, spinePitch, spineYaw, spineRoll, 2.5 + 2.7 * braceBlend, 0.55, dt, 6.6);

      const neckBracePitch = headLow
        ? 0.82
        : facingUp > 0.35
        ? 0.72
        : facingDown > 0.45
        ? -0.22
        : 0.48;
      const neckPitch = (neckBracePitch * braceBlend - 0.12 * flailBlend) * 0.48;
      const neckYaw = (0.30 * waveL * flailBlend + 0.22 * asym * facingDown * braceBlend) * 0.45;
      applyJointTorqueToward(ctx, SEG.CHEST, SEG.NECK, neckPitch, neckYaw, 0, 2.2 + 2.9 * braceBlend, 0.48, dt, 5.6);
      applyJointTorqueToward(ctx, SEG.NECK, SEG.HEAD, neckPitch, neckYaw, 0, 2.2 + 2.9 * braceBlend, 0.48, dt, 5.6);

      // Arms: dynamic windmilling -> ground-aware CatchFall (reach forward prone, splay supine, shield head inverted)
      const armBraceX = headLow
        ? -1.58
        : facingDown > 0.4
        ? -1.36
        : facingUp > 0.4
        ? -0.82
        : -1.14;
      const elbBraceX = headLow
        ? -1.84
        : facingDown > 0.4
        ? -0.78
        : -1.05;
      const armSpreadOut = facingUp > 0.4 ? 0.74 : 0.42 + ctx.writhePose * 0.16;

      applyJointTorqueToward(
        ctx,
        SEG.CHEST,
        SEG.L_UPPER_ARM,
        (-0.58 + waveL * 0.92) * flailBlend + armBraceX * braceBlend,
        0,
        (0.92 + waveL * 0.44) * flailBlend + armSpreadOut * braceBlend,
        2.6 + 2.8 * braceBlend,
        0.50,
        dt,
        7.2
      );
      applyJointTorqueToward(
        ctx,
        SEG.L_UPPER_ARM,
        SEG.L_FORE_ARM,
        (-0.68 - Math.max(0, waveL) * 0.56) * flailBlend + elbBraceX * braceBlend,
        0,
        0,
        2.3 + 2.5 * braceBlend,
        0.44,
        dt,
        6.0
      );
      applyJointTorqueToward(ctx, SEG.L_FORE_ARM, SEG.L_HAND, -0.38 * braceBlend, 0, 0, 1.2, 0.26, dt, 2.4);

      applyJointTorqueToward(
        ctx,
        SEG.CHEST,
        SEG.R_UPPER_ARM,
        (-0.58 + waveR * 0.92) * flailBlend + (armBraceX + 0.12) * braceBlend,
        0,
        (-0.92 - waveR * 0.44) * flailBlend - (armSpreadOut + 0.08) * braceBlend,
        2.6 + 2.8 * braceBlend,
        0.50,
        dt,
        7.2
      );
      applyJointTorqueToward(
        ctx,
        SEG.R_UPPER_ARM,
        SEG.R_FORE_ARM,
        (-0.68 - Math.max(0, waveR) * 0.56) * flailBlend + (elbBraceX + 0.14) * braceBlend,
        0,
        0,
        2.3 + 2.5 * braceBlend,
        0.44,
        dt,
        6.0
      );
      applyJointTorqueToward(ctx, SEG.R_FORE_ARM, SEG.R_HAND, -0.38 * braceBlend, 0, 0, 1.2, 0.26, dt, 2.4);

      // Legs: staggered air-pedaling -> asymmetric shock-absorbing tuck before landing
      const kneeTuckL = headLow ? 1.32 : 0.98 + ctx.writhePose * 0.22;
      const kneeTuckR = headLow ? 1.18 : 0.84 + (1 - ctx.writhePose) * 0.22;
      applyJointTorqueToward(
        ctx,
        SEG.PELVIS,
        SEG.L_THIGH,
        (-0.46 + legWave * 0.66) * flailBlend + -0.82 * braceBlend,
        0,
        0.18,
        2.7 + 2.4 * braceBlend,
        0.55,
        dt,
        7.8
      );
      applyJointTorqueToward(
        ctx,
        SEG.L_THIGH,
        SEG.L_SHIN,
        (0.66 - legWave * 0.54) * flailBlend + kneeTuckL * braceBlend,
        0,
        0,
        2.5 + 2.4 * braceBlend,
        0.52,
        dt,
        7.0
      );
      applyJointTorqueToward(ctx, SEG.L_SHIN, SEG.L_FOOT, -0.26 * braceBlend, 0, 0, 1.2, 0.26, dt, 2.6);

      applyJointTorqueToward(
        ctx,
        SEG.PELVIS,
        SEG.R_THIGH,
        (-0.46 - legWave * 0.66) * flailBlend + -0.70 * braceBlend,
        0,
        -0.18,
        2.7 + 2.4 * braceBlend,
        0.55,
        dt,
        7.8
      );
      applyJointTorqueToward(
        ctx,
        SEG.R_THIGH,
        SEG.R_SHIN,
        (0.66 + legWave * 0.54) * flailBlend + kneeTuckR * braceBlend,
        0,
        0,
        2.5 + 2.4 * braceBlend,
        0.52,
        dt,
        7.0
      );
      applyJointTorqueToward(ctx, SEG.R_SHIN, SEG.R_FOOT, -0.26 * braceBlend, 0, 0, 1.2, 0.26, dt, 2.6);
    } else if (ctx.anyGroundTouched && ctx.postStunTimer > 0 && ctx.postStunTimer < 1.05) {
      // Post-impact GTA 5 Euphoria Writhe: 3 organic shock/guard poses that smoothly release into zero-jitter rest
      const settleDamp = THREE.MathUtils.clamp((Math.sqrt(ctx.lastMaxSpdSq) - 0.14) / 0.26, 0, 1);
      const env = Math.sin(THREE.MathUtils.clamp(ctx.postStunTimer / 1.05, 0, 1) * Math.PI);
      const fade = env * (0.28 + 0.72 * settleDamp);
      if (fade > 0.04) {
        const writheOsc = Math.sin(ctx.postStunTimer * 3.6 + ctx.flailSeed);
        const poseStyle = ctx.writhePose < 0.34 ? 0 : ctx.writhePose < 0.68 ? 1 : 2;
        const curlBias = poseStyle === 0 ? asym : poseStyle === 1 ? 1 : -1;
        const spX = (poseStyle === 2 ? -0.10 : 0.32 + writheOsc * 0.07) * 0.5;
        const spY = 0.20 * asym * curlBias * 0.5;
        const spZ = -0.09 * asym * 0.5;

        applyJointTorqueToward(ctx, SEG.PELVIS, SEG.SPINE, spX, spY, spZ, 2.2 * fade, 0.58, dt, 4.0);
        applyJointTorqueToward(ctx, SEG.SPINE, SEG.CHEST, spX, spY, spZ, 2.2 * fade, 0.58, dt, 4.0);
        applyJointTorqueToward(
          ctx,
          SEG.CHEST,
          SEG.NECK,
          poseStyle === 2 ? -0.14 : 0.22,
          (-0.26 * asym + writheOsc * 0.08) * 0.5,
          0,
          1.9 * fade,
          0.48,
          dt,
          3.4
        );
        applyJointTorqueToward(
          ctx,
          SEG.NECK,
          SEG.HEAD,
          poseStyle === 2 ? -0.14 : 0.22,
          (-0.26 * asym + writheOsc * 0.08) * 0.5,
          0,
          1.9 * fade,
          0.48,
          dt,
          3.4
        );

        const lArmX = poseStyle === 0 ? -0.84 : poseStyle === 1 ? -0.56 : -1.02;
        const rArmX = poseStyle === 0 ? -0.46 : poseStyle === 1 ? -0.82 : -0.58;
        applyJointTorqueToward(ctx, SEG.CHEST, SEG.L_UPPER_ARM, lArmX, 0, 0.32, 1.8 * fade, 0.46, dt, 3.5);
        applyJointTorqueToward(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, poseStyle === 0 ? -1.38 : -0.92, 0, 0, 1.8 * fade, 0.46, dt, 3.3);
        applyJointTorqueToward(ctx, SEG.CHEST, SEG.R_UPPER_ARM, rArmX, 0, -0.34, 1.7 * fade, 0.46, dt, 3.4);
        applyJointTorqueToward(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, poseStyle === 1 ? -1.36 : -0.88, 0, 0, 1.7 * fade, 0.46, dt, 3.2);

        const lHipX = poseStyle === 0 ? -0.68 : poseStyle === 1 ? -0.48 : -0.22;
        const rHipX = poseStyle === 0 ? -0.38 : poseStyle === 1 ? -0.18 : -0.52;
        applyJointTorqueToward(ctx, SEG.PELVIS, SEG.L_THIGH, lHipX, 0, 0.14, 1.9 * fade, 0.52, dt, 4.0);
        applyJointTorqueToward(ctx, SEG.L_THIGH, SEG.L_SHIN, poseStyle === 0 ? 1.05 : 0.72, 0, 0, 1.9 * fade, 0.52, dt, 4.0);
        applyJointTorqueToward(ctx, SEG.PELVIS, SEG.R_THIGH, rHipX, 0, -0.14, 1.7 * fade, 0.52, dt, 3.6);
        applyJointTorqueToward(ctx, SEG.R_THIGH, SEG.R_SHIN, poseStyle === 2 ? 0.88 : 0.46, 0, 0, 1.7 * fade, 0.52, dt, 3.6);
      }
    }
    return;
  }

  if (ctx.mode === 'ACTIVE_STAND') {
    const pel = ctx.bodies[SEG.PELVIS];
    const chest = ctx.bodies[SEG.CHEST];
    const floorY = sampleLocalGround(ctx, pel.pos.x, pel.pos.z, pel.pos.y - 0.82, 0.36, 0.14);
    const breathe = Math.sin(ctx.activeStandClock * 2.3) * 0.014;
    const targetPelY = floorY + 0.94 + breathe * 0.4;

    // Active Euphoria bodyBalance: soft anchor spring + dynamic stumbling recovery steps & arm windmilling
    const vyErr = 118 * (targetPelY - pel.pos.y) - 16.0 * pel.vel.y;
    pel.vel.y += THREE.MathUtils.clamp(vyErr, -34, 42) * dt;
    const vxErr = 11.5 * (ctx.standAnchorX - pel.pos.x) - 3.6 * pel.vel.x;
    const vzErr = 11.5 * (ctx.standAnchorZ - pel.pos.z) - 3.6 * pel.vel.z;
    pel.vel.x += THREE.MathUtils.clamp(vxErr, -24, 24) * dt;
    pel.vel.z += THREE.MathUtils.clamp(vzErr, -24, 24) * dt;

    // Project COM velocity onto facing frame for directional lean & recovery stepping
    const sinY = Math.sin(ctx.currentYaw);
    const cosY = Math.cos(ctx.currentYaw);
    const fwdDot = ctx._comVel.x * sinY + ctx._comVel.z * cosY;
    const leftDot = ctx._comVel.x * cosY - ctx._comVel.z * sinY;
    const stepIntensity = THREE.MathUtils.clamp(Math.hypot(fwdDot, leftDot) / 1.75, 0, 1);

    ctx._v2.set(0, 1, 0).applyQuaternion(chest.quat);
    const tiltAmt = THREE.MathUtils.clamp((0.97 - ctx._v2.y) * 3.6, 0, 1);
    const balanceEffort = Math.max(tiltAmt, stepIntensity, ctx.standStaggerTimer > 0 ? 0.35 : 0);

    ctx._q1.setFromAxisAngle(ctx._axisUp, ctx.currentYaw);
    // Lean chest slightly opposite velocity vector to counter fall
    const counterPitch = THREE.MathUtils.clamp(-fwdDot * 0.14, -0.32, 0.32);
    const counterRoll = THREE.MathUtils.clamp(leftDot * 0.14, -0.28, 0.28);
    ctx._euler.set(counterPitch * 0.5, 0, counterRoll * 0.5, 'XYZ');
    ctx._qStepA.setFromEuler(ctx._euler).premultiply(ctx._q1);
    ctx._euler.set(counterPitch, 0, counterRoll, 'XYZ');
    ctx._q2.setFromEuler(ctx._euler).premultiply(ctx._q1);

    orientBodyToQuat(ctx, pel, ctx._q1, 48, 8.6, dt);
    orientBodyToQuat(ctx, ctx.bodies[SEG.SPINE], ctx._qStepA, 54, 9.0, dt);
    orientBodyToQuat(ctx, chest, ctx._q2, 62, 9.6, dt);

    const stepSin = Math.sin(ctx.balanceStepPhase) * balanceEffort;
    const stepDir = fwdDot >= -0.05 ? -1 : 1;
    const latWidening = Math.abs(leftDot) * 0.16;

    const headPitchTarget = (0.05 + breathe - counterPitch * 0.6) * 0.5;
    applyJointTorqueToward(ctx, SEG.CHEST, SEG.NECK, headPitchTarget, 0, 0, 20, 3.5, dt, 9);
    applyJointTorqueToward(ctx, SEG.NECK, SEG.HEAD, headPitchTarget, 0, 0, 20, 3.5, dt, 9);
    applyJointTorqueToward(
      ctx,
      SEG.PELVIS,
      SEG.L_THIGH,
      -0.08 - tiltAmt * 0.22 + stepSin * 0.72 * stepDir,
      0,
      0.07 + latWidening,
      30,
      4.6,
      dt,
      16
    );
    applyJointTorqueToward(
      ctx,
      SEG.L_THIGH,
      SEG.L_SHIN,
      0.16 + tiltAmt * 0.42 + Math.max(0, stepSin) * 0.65,
      0,
      0,
      30,
      4.6,
      dt,
      16
    );
    applyJointTorqueToward(ctx, SEG.L_SHIN, SEG.L_FOOT, -0.08 - tiltAmt * 0.18, 0, 0, 18, 3.2, dt, 8);
    applyJointTorqueToward(
      ctx,
      SEG.PELVIS,
      SEG.R_THIGH,
      -0.06 - tiltAmt * 0.18 - stepSin * 0.62 * stepDir,
      0,
      -0.07 - latWidening,
      30,
      4.6,
      dt,
      16
    );
    applyJointTorqueToward(
      ctx,
      SEG.R_THIGH,
      SEG.R_SHIN,
      0.14 + tiltAmt * 0.38 + Math.max(0, -stepSin) * 0.65,
      0,
      0,
      30,
      4.6,
      dt,
      16
    );
    applyJointTorqueToward(ctx, SEG.R_SHIN, SEG.R_FOOT, -0.08 - tiltAmt * 0.16, 0, 0, 18, 3.2, dt, 8);

    // Arms relax at sides normally and windmill/flare out organically while catching balance
    applyJointTorqueToward(
      ctx,
      SEG.CHEST,
      SEG.L_UPPER_ARM,
      0.06 - balanceEffort * 0.85 - stepSin * 0.45,
      0,
      0.16 + balanceEffort * 0.82,
      15 + balanceEffort * 14,
      2.8,
      dt,
      11
    );
    applyJointTorqueToward(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -0.34 - balanceEffort * 0.56, 0, 0, 14, 2.8, dt, 9);
    applyJointTorqueToward(ctx, SEG.L_FORE_ARM, SEG.L_HAND, 0, 0, 0, 10, 2.0, dt, 4);
    applyJointTorqueToward(
      ctx,
      SEG.CHEST,
      SEG.R_UPPER_ARM,
      0.06 - balanceEffort * 0.8 + stepSin * 0.45,
      0,
      -0.16 - balanceEffort * 0.82,
      15 + balanceEffort * 14,
      2.8,
      dt,
      11
    );
    applyJointTorqueToward(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -0.34 - balanceEffort * 0.52, 0, 0, 14, 2.8, dt, 9);
    applyJointTorqueToward(ctx, SEG.R_FORE_ARM, SEG.R_HAND, 0, 0, 0, 10, 2.0, dt, 4);
    return;
  }

  // === GET_UP MODE (physical active floor-push, COM lift spring, and full-body muscle drives) ===
  const p = THREE.MathUtils.clamp(ctx.getUpTimer / Math.max(0.05, ctx.getUpDuration), 0, 1);
  const muscleDrive = THREE.MathUtils.smoothstep(p, 0.02, 0.48);
  const lateSettle = THREE.MathUtils.smoothstep(p, 0.62, 1.0);
  const staggerScale =
    ctx.standStaggerTimer > 0
      ? THREE.MathUtils.lerp(0.32, 0.85, 1 - Math.min(1, ctx.standStaggerTimer / 0.38))
      : 1.0;
  const pinScale = ctx.pinnedByPlayerTimer > 0 ? 0.36 : 1.0;
  const drive = muscleDrive * staggerScale * pinScale;

  const coreK = THREE.MathUtils.lerp(82, 145, lateSettle) * drive;
  const legK = THREE.MathUtils.lerp(66, 128, lateSettle) * drive;
  const footK = THREE.MathUtils.lerp(52, 110, lateSettle) * drive;
  const armK = THREE.MathUtils.lerp(52, 92, lateSettle) * drive;
  const coreD = THREE.MathUtils.lerp(9.5, 13.5, lateSettle);
  const limbD = THREE.MathUtils.lerp(6.8, 10.5, lateSettle);

  orientBodyToQuat(ctx, ctx.bodies[SEG.PELVIS], ctx.getUpTargetQuat[SEG.PELVIS], coreK, coreD, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.SPINE], ctx.getUpTargetQuat[SEG.SPINE], coreK * 1.05, coreD, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.CHEST], ctx.getUpTargetQuat[SEG.CHEST], coreK * 1.12, coreD + 0.8, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.NECK], ctx.getUpTargetQuat[SEG.NECK], 68 * drive, 8.2, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.HEAD], ctx.getUpTargetQuat[SEG.HEAD], 62 * drive, 8.0, dt);

  orientBodyToQuat(ctx, ctx.bodies[SEG.L_THIGH], ctx.getUpTargetQuat[SEG.L_THIGH], legK, limbD, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.L_SHIN], ctx.getUpTargetQuat[SEG.L_SHIN], legK * 0.92, limbD, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.L_FOOT], ctx.getUpTargetQuat[SEG.L_FOOT], footK, limbD, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.R_THIGH], ctx.getUpTargetQuat[SEG.R_THIGH], legK, limbD, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.R_SHIN], ctx.getUpTargetQuat[SEG.R_SHIN], legK * 0.92, limbD, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.R_FOOT], ctx.getUpTargetQuat[SEG.R_FOOT], footK, limbD, dt);

  orientBodyToQuat(ctx, ctx.bodies[SEG.L_UPPER_ARM], ctx.getUpTargetQuat[SEG.L_UPPER_ARM], armK, limbD * 0.85, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.L_FORE_ARM], ctx.getUpTargetQuat[SEG.L_FORE_ARM], armK * 0.9, limbD * 0.85, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.L_HAND], ctx.getUpTargetQuat[SEG.L_HAND], armK * 0.72, limbD * 0.75, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.R_UPPER_ARM], ctx.getUpTargetQuat[SEG.R_UPPER_ARM], armK, limbD * 0.85, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.R_FORE_ARM], ctx.getUpTargetQuat[SEG.R_FORE_ARM], armK * 0.9, limbD * 0.85, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.R_HAND], ctx.getUpTargetQuat[SEG.R_HAND], armK * 0.72, limbD * 0.75, dt);

  // Physical floor-push lift & balance springs (yields to contacts, doors, walls, & low roofs)
  const pel = ctx.bodies[SEG.PELVIS];
  const chest = ctx.bodies[SEG.CHEST];
  const anySupport =
    ctx.anyGroundTouched ||
    ctx.bodies[SEG.L_FOOT].touchedGround ||
    ctx.bodies[SEG.R_FOOT].touchedGround ||
    ctx.bodies[SEG.L_SHIN].touchedGround ||
    ctx.bodies[SEG.R_SHIN].touchedGround ||
    ctx.bodies[SEG.L_THIGH].touchedGround ||
    ctx.bodies[SEG.R_THIGH].touchedGround ||
    ctx.bodies[SEG.L_HAND].touchedGround ||
    ctx.bodies[SEG.R_HAND].touchedGround ||
    ctx.bodies[SEG.L_FORE_ARM].touchedGround ||
    ctx.bodies[SEG.R_FORE_ARM].touchedGround ||
    pel.touchedGround ||
    chest.touchedGround;
  const supportGain = anySupport ? 1.0 : 0.22;
  const liftDrive = THREE.MathUtils.smoothstep(p, 0.08, 0.56) * staggerScale * pinScale * supportGain;

  if (liftDrive > 0.001) {
    const pelTgt = ctx.getUpTargetPos[SEG.PELVIS];
    const spineTgt = ctx.getUpTargetPos[SEG.SPINE];
    const chestTgt = ctx.getUpTargetPos[SEG.CHEST];
    const maxPelY = ctx.getUpLowRoof
      ? ctx.getUpFloorY + Math.max(0.28, ctx.getUpHeadroom - 0.62)
      : pelTgt.y;
    const maxChestY = ctx.getUpLowRoof
      ? ctx.getUpFloorY + Math.max(0.40, ctx.getUpHeadroom - 0.34)
      : chestTgt.y;
    const targetPelY = Math.min(pelTgt.y, maxPelY);
    const targetChestY = Math.min(chestTgt.y, maxChestY);
    const targetSpineY = Math.min(spineTgt.y, (targetPelY + targetChestY) * 0.52);

    const kPelY = THREE.MathUtils.lerp(76, 150, lateSettle) * liftDrive;
    const cPelY = THREE.MathUtils.lerp(13.0, 17.5, lateSettle);
    const pelAccY = GRAVITY * 1.25 * liftDrive + kPelY * (targetPelY - pel.pos.y) - cPelY * pel.vel.y;
    pel.vel.y += THREE.MathUtils.clamp(pelAccY, -28, 48) * dt;

    const kPelXZ = THREE.MathUtils.lerp(28, 68, lateSettle) * liftDrive;
    const cPelXZ = THREE.MathUtils.lerp(6.0, 10.5, lateSettle);
    pel.vel.x += THREE.MathUtils.clamp(kPelXZ * (pelTgt.x - pel.pos.x) - cPelXZ * pel.vel.x, -24, 24) * dt;
    pel.vel.z += THREE.MathUtils.clamp(kPelXZ * (pelTgt.z - pel.pos.z) - cPelXZ * pel.vel.z, -24, 24) * dt;

    const spine = ctx.bodies[SEG.SPINE];
    const kSpineY = THREE.MathUtils.lerp(52, 108, lateSettle) * liftDrive;
    const spineAccY = GRAVITY * 1.05 * liftDrive + kSpineY * (targetSpineY - spine.pos.y) - 12.0 * spine.vel.y;
    spine.vel.y += THREE.MathUtils.clamp(spineAccY, -24, 38) * dt;

    const kChestY = THREE.MathUtils.lerp(56, 118, lateSettle) * liftDrive;
    const cChestY = THREE.MathUtils.lerp(10.5, 15.0, lateSettle);
    const chestAccY =
      GRAVITY * 1.12 * liftDrive + kChestY * (targetChestY - chest.pos.y) - cChestY * chest.vel.y;
    chest.vel.y += THREE.MathUtils.clamp(chestAccY, -24, 40) * dt;

    const kChestXZ = THREE.MathUtils.lerp(18, 44, lateSettle) * liftDrive;
    chest.vel.x +=
      THREE.MathUtils.clamp(kChestXZ * (chestTgt.x - chest.pos.x) - 6.8 * chest.vel.x, -20, 20) * dt;
    chest.vel.z +=
      THREE.MathUtils.clamp(kChestXZ * (chestTgt.z - chest.pos.z) - 6.8 * chest.vel.z, -20, 20) * dt;

    // Counteract head/arm hang sag slightly during late upright/crouch stabilization
    ctx.bodies[SEG.HEAD].vel.y += GRAVITY * 0.72 * liftDrive * dt;
    ctx.bodies[SEG.L_THIGH].vel.y += GRAVITY * 0.45 * liftDrive * dt;
    ctx.bodies[SEG.R_THIGH].vel.y += GRAVITY * 0.45 * liftDrive * dt;

    // Planted foot traction & push-hand guidance so stance anchors physically on stairs/ramps/floor
    if (p > 0.28) {
      const footGain = THREE.MathUtils.smoothstep(p, 0.28, 0.72) * liftDrive;
      const kFoot = 38 * footGain;
      for (const fIdx of [SEG.L_FOOT, SEG.R_FOOT]) {
        const fb = ctx.bodies[fIdx];
        const ft = ctx.getUpTargetPos[fIdx];
        fb.vel.x += THREE.MathUtils.clamp(kFoot * (ft.x - fb.pos.x) - 6.5 * fb.vel.x, -16, 16) * dt;
        fb.vel.z += THREE.MathUtils.clamp(kFoot * (ft.z - fb.pos.z) - 6.5 * fb.vel.z, -16, 16) * dt;
      }
    }
    if (p > 0.14 && p < 0.74) {
      const handPushGain = Math.sin(THREE.MathUtils.clamp((p - 0.14) / 0.60, 0, 1) * Math.PI) * liftDrive;
      const kHand = 24 * handPushGain;
      for (const hIdx of [SEG.L_HAND, SEG.R_HAND]) {
        const hb = ctx.bodies[hIdx];
        const ht = ctx.getUpTargetPos[hIdx];
        hb.vel.x += THREE.MathUtils.clamp(kHand * (ht.x - hb.pos.x) - 5.2 * hb.vel.x, -14, 14) * dt;
        hb.vel.y += THREE.MathUtils.clamp(kHand * (ht.y - hb.pos.y) - 5.2 * hb.vel.y, -14, 14) * dt;
        hb.vel.z += THREE.MathUtils.clamp(kHand * (ht.z - hb.pos.z) - 5.2 * hb.vel.z, -14, 14) * dt;
      }
    }
  }
}

export function stepActiveStandPostPhysics(
  ctx: RagdollInternalContext,
  safeDt: number,
  anyTouchedNow: boolean,
  pelClearance: number
): void {
  const pel = ctx.bodies[SEG.PELVIS];
  ctx.activeStandClock += safeDt;
  if (ctx.standStaggerTimer > 0) {
    ctx.standStaggerTimer = Math.max(0, ctx.standStaggerTimer - safeDt);
  }
  if (ctx.standBalanceDeficit > 0) {
    const deficitDecay = ctx.standStaggerTimer > 0.15 ? 0.10 : 0.26;
    ctx.standBalanceDeficit = Math.max(0, ctx.standBalanceDeficit - safeDt * deficitDecay);
  }
  ctx.anyGroundTouched = anyTouchedNow;
  ctx._v1.set(0, 1, 0).applyQuaternion(ctx.bodies[SEG.CHEST].quat);
  const chestUpY = ctx._v1.y;

  // Track excessive rotation / spin rate (like getting spun sideways IRL until feet tangle)
  ctx._v2.set(0, 0, 1).applyQuaternion(pel.quat);
  const pelHorizLen = Math.hypot(ctx._v2.x, ctx._v2.z) || 1;
  const pelYawDot = (ctx._v2.x * Math.sin(ctx.currentYaw) + ctx._v2.z * Math.cos(ctx.currentYaw)) / pelHorizLen;
  const spinRate = Math.max(Math.abs(pel.angVel.y), Math.abs(ctx.bodies[SEG.CHEST].angVel.y) * 0.85);
  if (spinRate > 2.3 || pelYawDot < 0.78) {
    const spinBuild = Math.max(0, spinRate - 2.2) * 0.26 + Math.max(0, 0.78 - pelYawDot) * 1.45;
    ctx.standSpinAccum = Math.min(1.6, ctx.standSpinAccum + spinBuild * safeDt);
    ctx.standBalanceDeficit = Math.min(1.5, ctx.standBalanceDeficit + spinBuild * 0.45 * safeDt);
  } else {
    ctx.standSpinAccum = Math.max(0, ctx.standSpinAccum - safeDt * 0.55);
  }

  const horizSpd = Math.hypot(ctx._comVel.x, ctx._comVel.z);
  if (horizSpd > 0.16 || chestUpY < 0.96 || ctx.standStaggerTimer > 0) {
    ctx.balanceStepPhase += (3.4 + horizSpd * 5.2) * safeDt;
  }
  // Dynamically step-capture anchor during stumbles so NPC staggers across space like GTA 5
  const anchorFollowRate =
    ctx.standStaggerTimer > 0 || horizSpd > 0.35 || chestUpY < 0.94 ? 3.8 : 0.85;
  if (anchorFollowRate > 0) {
    const lead = ctx.standStaggerTimer > 0 ? 0.08 : 0;
    const nextAnchorX = THREE.MathUtils.clamp(
      THREE.MathUtils.damp(ctx.standAnchorX, pel.pos.x + ctx._comVel.x * lead, anchorFollowRate, safeDt),
      -44,
      44
    );
    const nextAnchorZ = THREE.MathUtils.clamp(
      THREE.MathUtils.damp(ctx.standAnchorZ, pel.pos.z + ctx._comVel.z * lead, anchorFollowRate, safeDt),
      -44,
      44
    );
    [ctx.standAnchorX, ctx.standAnchorZ] = resolveHorizontalStandClearance(
      ctx,
      nextAnchorX,
      nextAnchorZ,
      ctx.lastGroundCheckY,
      0.32
    );
  }
  const spunOut =
    ctx.standSpinAccum >= 0.88 ||
    pelYawDot < 0.38 ||
    (spinRate > 5.8 && ctx.standBalanceDeficit > 0.45);
  if (
    chestUpY < 0.54 ||
    pelClearance < 0.50 ||
    pelClearance > 1.45 ||
    ctx._comVel.lengthSq() > 4.9 * 4.9 ||
    spunOut
  ) {
    ctx.mode = 'LIMP';
    ctx.standBalanceDeficit = 0;
    ctx.standSpinAccum = 0;
    ctx.limpTimer = 0;
    ctx.limpSettleTimer = 0;
    ctx.limpAirTime = pelClearance > 1.25 ? 0.1 : 0;
    ctx.anyGroundTouched = false;
    ctx.impactStunTimer = 0.24;
    ctx.postStunTimer = 0;
    ctx.flailSeed = (Math.abs(ctx.currentYaw) * 3.7 + Math.abs(pel.vel.x - pel.vel.z)) % (Math.PI * 2);
  }
}

export function stepLimpPostPhysics(
  ctx: RagdollInternalContext,
  safeDt: number,
  wasGroundedBeforeStep: boolean,
  anyTouchedNow: boolean,
  maxSpdSq: number,
  pelClearance: number,
  onBeginGetUp: (ctx: RagdollInternalContext) => void
): boolean {
  // If the body rolled off an elevated ledge/tree into open air, drop back into active freefall ragdoll
  if (!anyTouchedNow && pelClearance > 0.56) {
    ctx.anyGroundTouched = false;
    ctx.limpSettleTimer = 0;
    ctx.postStunTimer = 0;
    ctx.limpAirTime += safeDt;
  } else if (anyTouchedNow) {
    if (!wasGroundedBeforeStep) {
      const impactSpd = Math.max(ctx.impactPeakSpeed, ctx.airbornePeakSpeed);
      ctx.impactPeakSpeed = impactSpd;
      if (impactSpd > 5.0) {
        ctx.impactStunTimer = Math.max(
          ctx.impactStunTimer,
          THREE.MathUtils.clamp((impactSpd - 4.0) * 0.085, 0.32, 1.15)
        );
        ctx.postStunTimer = 0;
      }
      ctx.airbornePeakSpeed = 0;
    }
    ctx.anyGroundTouched = true;
    ctx.limpAirTime = 0;
  }

  if (ctx.mode === 'LIMP') {
    ctx.limpTimer += safeDt;

    if (anyTouchedNow && ctx.anyGroundTouched && ctx.impactStunTimer <= 0) {
      ctx.postStunTimer += safeDt;
    }

    if (anyTouchedNow && ctx.anyGroundTouched && maxSpdSq < 0.24) {
      ctx.limpSettleTimer += safeDt;
    } else {
      ctx.limpSettleTimer = Math.max(0, ctx.limpSettleTimer - safeDt * 1.5);
    }

    // Dead/wasted ragdoll settles cleanly to motionless sleep once resting on the floor
    if (!ctx.allowAutoGetUp && anyTouchedNow && ctx.anyGroundTouched && ctx.limpSettleTimer > 1.4 && maxSpdSq < 0.022) {
      for (let i = 0; i < SEG_COUNT; i++) {
        ctx.bodies[i].vel.set(0, 0, 0);
        ctx.bodies[i].angVel.set(0, 0, 0);
      }
      computeCenterOfMass(ctx);
      return true;
    }

    const minLimpTime = ctx.pinnedByPlayerTimer > 0 ? 1.45 : 1.15;
    const settleReady =
      ctx.limpSettleTimer > 0.42 ||
      (ctx.limpTimer > 2.65 && maxSpdSq < 1.1) ||
      (ctx.pinnedByPlayerTimer > 0 && ctx.limpTimer > 1.45 && maxSpdSq < 1.8);

    if (
      ctx.allowAutoGetUp &&
      anyTouchedNow &&
      ctx.anyGroundTouched &&
      pelClearance < 0.56 &&
      ctx.impactStunTimer <= 0 &&
      ctx.limpTimer > minLimpTime &&
      settleReady
    ) {
      onBeginGetUp(ctx);
    }
  }

  return false;
}
