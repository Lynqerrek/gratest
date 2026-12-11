import * as THREE from 'three';
import { _travelDirWorld } from '../ik';
import { computeSpeedMatchedGaitFreq } from '../locomotion/footKinetics';
import { PlayerJoints } from '../playerModel';
import {
  AnimFrameContext,
  AnimPoseInput,
  AnimRuntimeState,
  TARGET,
} from './types';

export function updateLocomotionSmoothing(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  ctx: AnimFrameContext
): void {
  const {
    state,
    velX,
    velZ,
    dt,
    playerWorldY,
    physicsWorldY,
    sampleSurfaceHeight,
  } = input;

  // Track smooth speed & body-relative movement direction for fluid locomotion blending
  const horizSpeed = input.forceSpeed !== undefined ? input.forceSpeed : Math.hypot(velX, velZ);
  ctx.horizSpeed = horizSpeed;
  anim.smoothSpeed =
    input.forceSpeed !== undefined
      ? input.forceSpeed
      : THREE.MathUtils.damp(anim.smoothSpeed, horizSpeed, 11, dt);

  if (input.forceMoveFwd !== undefined && input.forceMoveLeft !== undefined) {
    anim.smoothMoveFwd = input.forceMoveFwd;
    anim.smoothMoveLeft = input.forceMoveLeft;
  } else if (horizSpeed > 0.14) {
    const rootYaw = joints.root.rotation.y;
    const sinY = Math.sin(rootYaw);
    const cosY = Math.cos(rootYaw);
    const invSpeed = 1 / horizSpeed;
    const rawFwd = THREE.MathUtils.clamp((velX * sinY + velZ * cosY) * invSpeed, -1, 1);
    const rawLeft = THREE.MathUtils.clamp((velX * cosY - velZ * sinY) * invSpeed, -1, 1);
    anim.smoothMoveFwd = THREE.MathUtils.damp(anim.smoothMoveFwd, rawFwd, 12, dt);
    anim.smoothMoveLeft = THREE.MathUtils.damp(anim.smoothMoveLeft, rawLeft, 12, dt);
  } else {
    anim.smoothMoveFwd = THREE.MathUtils.damp(anim.smoothMoveFwd, 1, 7, dt);
    anim.smoothMoveLeft = THREE.MathUtils.damp(anim.smoothMoveLeft, 0, 7, dt);
  }

  // Detect stair/ramp slope along travel direction (+ = ascending, - = descending)
  let rawStairSlope = 0;
  if (
    sampleSurfaceHeight &&
    (horizSpeed > 0.08 ||
      state === 'WALK' ||
      state === 'RUN' ||
      state === 'CROUCH_WALK' ||
      state === 'EXHAUSTED_WALK')
  ) {
    const rootYaw = joints.root.rotation.y;
    const sinY = Math.sin(rootYaw);
    const cosY = Math.cos(rootYaw);
    const tDirX = sinY * anim.smoothMoveFwd + cosY * anim.smoothMoveLeft;
    const tDirZ = cosY * anim.smoothMoveFwd - sinY * anim.smoothMoveLeft;
    const tLen = Math.hypot(tDirX, tDirZ);
    if (tLen > 0.05) {
      const dx = tDirX / tLen;
      const dz = tDirZ / tLen;
      _travelDirWorld.set(dx, 0, dz);
      const rx = joints.root.position.x;
      const rz = joints.root.position.z;
      const refY = Math.max(playerWorldY, physicsWorldY);
      const hAhead = sampleSurfaceHeight(rx + dx * 0.44, rz + dz * 0.44, refY);
      const hBehind = sampleSurfaceHeight(rx - dx * 0.44, rz - dz * 0.44, refY);
      const validAhead = hAhead >= refY - 0.54 && hAhead <= refY + 0.42 ? hAhead : refY;
      const validBehind = hBehind >= refY - 0.54 && hBehind <= refY + 0.42 ? hBehind : refY;
      rawStairSlope = THREE.MathUtils.clamp((validAhead - validBehind) / 0.88, -1, 1);
      if (Math.abs(rawStairSlope) < 0.08) rawStairSlope = 0;
    }
  } else {
    _travelDirWorld.set(Math.sin(joints.root.rotation.y), 0, Math.cos(joints.root.rotation.y));
  }
  anim.smoothStairSlope = THREE.MathUtils.damp(anim.smoothStairSlope, rawStairSlope, 10, dt);
}

export function evaluateLocomotionStatePose(
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  ctx: AnimFrameContext
): boolean {
  const {
    state,
    moveBlendRatio,
    sprintMeter,
    verticalSpeed,
    dt,
    rollJumpPrimed = false,
  } = input;
  const { muscleFactor, latFlare } = ctx;

  switch (state) {
    case 'IDLE': {
      // Relaxed GTA San Andreas street stance with subtle organic weight shift & breath lag
      const breath = Math.sin(anim.idleTime * 1.65);
      const breathLag = Math.sin(anim.idleTime * 1.65 - 0.45);
      const sway = Math.sin(anim.idleTime * 0.68);
      TARGET.pelvisX = -0.011 + sway * 0.007;
      TARGET.pelvisY = -0.012 + breath * 0.005;
      TARGET.pelvisRoll = -0.014 + sway * 0.018;
      TARGET.pelvisYaw = -0.11 + sway * 0.025;
      TARGET.spineYaw = 0.065 - sway * 0.015;
      TARGET.spinePitch = 0.018 - muscleFactor * 0.018;
      TARGET.chestPitch = 0.016 - muscleFactor * 0.042 + breath * 0.013;
      TARGET.chestYaw = 0.045;
      TARGET.chestRoll = 0.01 - sway * 0.012;
      TARGET.headYaw = 0.03 + anim.headLookYaw * 0.58;
      TARGET.headPitch = breath * 0.014;

      TARGET.lShoulderX = 0.025 + breathLag * 0.016;
      TARGET.rShoulderX = -0.035 + breathLag * 0.016;
      TARGET.lElbowX = -0.26 + breathLag * 0.025;
      TARGET.rElbowX = -0.22 - breathLag * 0.02;
      TARGET.lHandX = 0.08 + breathLag * 0.02;
      TARGET.rHandX = 0.06 - breathLag * 0.02;

      TARGET.lHipX = -0.055;
      TARGET.lHipY = 0.04;
      TARGET.lHipZ = 0.024;
      TARGET.lKneeX = 0.1;
      TARGET.lFootX = -0.04;

      TARGET.rHipX = 0.055;
      TARGET.rHipY = -0.04;
      TARGET.rHipZ = -0.024;
      TARGET.rKneeX = 0.07;
      TARGET.rFootX = -0.045;

      ctx.blendLambda = 9.5;
      ctx.footIkMode = 'STAND';
      return true;
    }

    case 'IDLE_QUIRK': {
      const prog = THREE.MathUtils.clamp(anim.stateTime / 2.2, 0, 1);
      const envelope = Math.sin(prog * Math.PI);
      const look = Math.sin(prog * Math.PI * 2);

      TARGET.pelvisY = -0.014;
      TARGET.pelvisYaw = -0.15;
      TARGET.spineYaw = 0.1;
      TARGET.lHipX = -0.05;
      TARGET.lHipY = 0.035;
      TARGET.lHipZ = 0.022;
      TARGET.lKneeX = 0.11;
      TARGET.rHipX = 0.05;
      TARGET.rHipY = -0.035;
      TARGET.rHipZ = -0.022;
      TARGET.rKneeX = 0.08;
      TARGET.lElbowX = -0.22;
      TARGET.rElbowX = -0.19;

      if (anim.idleQuirkType % 2 === 0) {
        TARGET.headYaw = look * 0.24;
        TARGET.chestYaw = 0.04 + look * 0.045;
      } else {
        const lift =
          THREE.MathUtils.smoothstep(prog, 0.08, 0.28) * (1 - THREE.MathUtils.smoothstep(prog, 0.72, 0.94));
        const scratch = Math.sin(anim.stateTime * 11.0) * 0.08 * lift;
        TARGET.headYaw = -0.12 * envelope;
        TARGET.headPitch = 0.08 * envelope;
        TARGET.rShoulderX = -1.68 * lift + scratch * 0.35;
        TARGET.rShoulderZ = -latFlare - 0.14 * lift;
        TARGET.rElbowX = -0.19 - 1.48 * lift + scratch;
        TARGET.rHandX = 0.25 * lift;
      }
      ctx.blendLambda = 8;
      ctx.footIkMode = 'STAND';
      return true;
    }

    case 'WALK':
    case 'RUN': {
      // Continuous San Andreas swagger + 2D directional Foot-Kinetics locomotion (fwd, back, left, right, diagonals)
      const speedVal = Math.max(anim.smoothSpeed, moveBlendRatio * 0.72);
      const backMix = THREE.MathUtils.smoothstep(-anim.smoothMoveFwd, 0.12, 0.55);
      const strafeMix = THREE.MathUtils.clamp(Math.abs(anim.smoothMoveLeft) * 1.15, 0, 1);
      const strafeDom = THREE.MathUtils.clamp(
        Math.abs(anim.smoothMoveLeft) - Math.abs(anim.smoothMoveFwd) * 0.45,
        0,
        1
      );

      // Backward movement is strictly capped to walk (no running backwards)
      const rawRunMix =
        state === 'WALK'
          ? THREE.MathUtils.smoothstep(speedVal, 1.5, 2.95) * 0.25
          : THREE.MathUtils.smoothstep(speedVal, 1.38, 2.95);
      const runMix = rawRunMix * (1 - backMix * 0.96);

      const walkAmp = THREE.MathUtils.clamp(speedVal / 1.18, 0.42, 1.02);
      const amp = THREE.MathUtils.lerp(walkAmp, 1.0, runMix);

      const dutyStance = THREE.MathUtils.lerp(0.56, 0.42, runMix);
      const strideFwdCur = THREE.MathUtils.lerp(0.305, 0.39, runMix);
      const strideBackCur = 0.265;
      const strideSideCur = THREE.MathUtils.lerp(0.185, 0.255, runMix);

      // Match gait cadence cleanly to ground travel speed so planted feet never slide
      const baseFreq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          Math.max(0.45, speedVal),
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          strideFwdCur,
          strideBackCur,
          strideSideCur,
          dutyStance,
          amp
        ),
        3.8,
        16.5
      );
      anim.gaitPhase += dt * baseFreq;

      // In computeFootKineticStep: left foot is at +stride when cos(phase)=+1 and mid-stance when sin(phase)=+1
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const sTorso = Math.sin(anim.gaitPhase - 0.18);
      const cTorso = Math.cos(anim.gaitPhase - 0.18);
      const cArm = Math.cos(anim.gaitPhase - 0.24);
      const sElbow = Math.sin(anim.gaitPhase - 0.42);
      const cWrist = Math.cos(anim.gaitPhase - 0.56);

      // Direction sign flips upper-body swing naturally when backpedaling
      const fwdSwingSign = THREE.MathUtils.lerp(1, -0.78, backMix) * (1 - strafeDom * 0.62);
      const dirLeft = anim.smoothMoveLeft;

      // Walk upper-body & pelvis targets (lower pelvis guarantees knees stay flexed at full stride reach)
      const wPelvisX = s * 0.022 * amp + dirLeft * 0.014 * strafeMix;
      const wPelvisY =
        -0.072 +
        Math.abs(s) * 0.024 * amp -
        backMix * 0.014 -
        strafeDom * 0.01;
      const wPelvisRoll =
        -s * 0.036 * amp + dirLeft * 0.058 * strafeDom;
      const wPelvisYaw =
        c * 0.105 * amp * fwdSwingSign + dirLeft * 0.26 * strafeDom;

      const wSpinePitch =
        THREE.MathUtils.lerp(0.024 - muscleFactor * 0.012, -0.052, backMix) +
        strafeDom * 0.022;
      const wSpineYaw = -dirLeft * 0.13 * strafeDom;
      const wChestPitch =
        THREE.MathUtils.lerp(0.014 - muscleFactor * 0.03, -0.018, backMix);
      const wChestYaw =
        -cTorso * 0.135 * amp * fwdSwingSign +
        backMix * 0.08 -
        dirLeft * 0.14 * strafeDom;
      const wChestRoll =
        sTorso * 0.03 * amp - dirLeft * 0.042 * strafeDom;

      const wHeadPitch = THREE.MathUtils.lerp(-0.012, 0.04, backMix);
      const wHeadYaw =
        backMix * 0.16 + anim.headLookYaw * THREE.MathUtils.lerp(0.5, 0.35, backMix);

      // Fallback FK leg targets (Foot Kinetics IK overrides hips/knees/ankles with exact 2-bone IK)
      const wLHipX = -c * 0.38 * amp * fwdSwingSign;
      const wLKneeX = 0.14 + Math.max(0, -s) * 0.42 * amp;
      const wLFootX = c * 0.18 * amp * fwdSwingSign;
      const wRHipX = c * 0.38 * amp * fwdSwingSign;
      const wRKneeX = 0.14 + Math.max(0, s) * 0.42 * amp;
      const wRFootX = -c * 0.18 * amp * fwdSwingSign;

      // Expressive arms: forward swagger vs backward balance guard vs sideways lateral counter-balance
      const armAmp = THREE.MathUtils.lerp(0.3, 0.2, backMix) * (1 - strafeDom * 0.45);
      const wArmBaseX = THREE.MathUtils.lerp(0.015, -0.08, backMix) - strafeDom * 0.04;
      const wElbowBase = THREE.MathUtils.lerp(-0.24, -0.46, backMix) - strafeDom * 0.12;
      const wLShoulderX = cArm * armAmp * amp + wArmBaseX;
      const wLElbowX = wElbowBase - Math.max(0, -sElbow) * 0.12 * amp;
      const wLHandX = 0.07 + cWrist * 0.07 * amp;
      const wRShoulderX = -cArm * armAmp * amp + wArmBaseX;
      const wRElbowX = wElbowBase - Math.max(0, sElbow) * 0.12 * amp;
      const wRHandX = 0.07 - cWrist * 0.07 * amp;

      // Run targets (forward / diagonal / sideways jog; backward never reaches run)
      const rPelvisX = s * 0.024 + anim.turnLean * 0.016;
      const rPelvisY = -0.106 + Math.abs(s) * 0.044;
      const rPelvisRoll = -s * 0.042 + anim.turnLean * 0.11 + dirLeft * 0.05 * strafeDom;
      const rPelvisYaw = c * 0.135 * (1 - strafeDom * 0.5) + dirLeft * 0.32 * strafeDom;
      const rSpinePitch = 0.105 * (1 - strafeDom * 0.35);
      const rChestPitch = 0.032 - muscleFactor * 0.02;
      const rChestYaw = -cTorso * 0.19 * (1 - strafeDom * 0.45) - dirLeft * 0.18 * strafeDom;
      const rChestRoll = sTorso * 0.036 - anim.turnLean * 0.06 - dirLeft * 0.04 * strafeDom;
      const rHeadPitch = -0.09;

      const rSagScale = 1 - strafeDom * 0.46;
      const rLHipX = -c * 0.67 * rSagScale - 0.045;
      const rLKneeX = Math.max(0.14, 0.38 - s * 0.5 + Math.max(0, -c) * 0.14);
      const rLFootX = c * 0.25 - s * 0.07 - 0.06;
      const rRHipX = c * 0.67 * rSagScale - 0.045;
      const rRKneeX = Math.max(0.14, 0.38 + s * 0.5 + Math.max(0, c) * 0.14);
      const rRFootX = -c * 0.25 + s * 0.07 - 0.06;

      const rLShoulderX = cArm * 0.54 * rSagScale + 0.04;
      const rLElbowX = -0.58 - Math.max(0, -sElbow) * 0.3 + Math.max(0, sElbow) * 0.14;
      const rLHandX = 0.06 + cWrist * 0.11;
      const rRShoulderX = -cArm * 0.54 * rSagScale + 0.04;
      const rRElbowX = -0.58 - Math.max(0, sElbow) * 0.3 + Math.max(0, -sElbow) * 0.14;
      const rRHandX = 0.06 - cWrist * 0.11;

      const L = THREE.MathUtils.lerp;
      TARGET.pelvisX = L(wPelvisX, rPelvisX, runMix);
      TARGET.pelvisY = L(wPelvisY, rPelvisY, runMix);
      TARGET.pelvisRoll = L(wPelvisRoll, rPelvisRoll, runMix);
      TARGET.pelvisYaw = L(wPelvisYaw, rPelvisYaw, runMix);
      const stairLean = anim.smoothStairSlope * 0.14;
      TARGET.spinePitch = L(wSpinePitch, rSpinePitch, runMix) + stairLean;
      TARGET.spineYaw = L(wSpineYaw, -dirLeft * 0.14 * strafeDom, runMix);
      TARGET.chestPitch = L(wChestPitch, rChestPitch, runMix) + stairLean * 0.35;
      TARGET.chestYaw = L(wChestYaw, rChestYaw, runMix);
      TARGET.chestRoll = L(wChestRoll, rChestRoll, runMix);
      TARGET.headPitch = L(wHeadPitch, rHeadPitch, runMix) - stairLean * 0.65;
      TARGET.headYaw = L(wHeadYaw, anim.headLookYaw * 0.35, runMix);

      const footOutBias = L(0.055, 0.03, runMix);
      TARGET.lHipX = L(wLHipX, rLHipX, runMix);
      TARGET.lHipY = footOutBias;
      TARGET.lHipZ = 0.024 + Math.max(0, c * dirLeft) * 0.18 * strafeDom;
      TARGET.lKneeX = L(wLKneeX, rLKneeX, runMix);
      TARGET.lFootX = L(wLFootX, rLFootX, runMix);

      TARGET.rHipX = L(wRHipX, rRHipX, runMix);
      TARGET.rHipY = -footOutBias;
      TARGET.rHipZ = -0.024 - Math.max(0, -c * dirLeft) * 0.18 * strafeDom;
      TARGET.rKneeX = L(wRKneeX, rRKneeX, runMix);
      TARGET.rFootX = L(wRFootX, rRFootX, runMix);

      const armFlareExtra = backMix * 0.045 + strafeDom * 0.065;
      TARGET.lShoulderX = L(wLShoulderX, rLShoulderX, runMix);
      TARGET.lShoulderZ = latFlare + armFlareExtra + L(0, 0.02, runMix) + s * 0.018 * (1 - runMix * 0.4);
      TARGET.lElbowX = L(wLElbowX, rLElbowX, runMix);
      TARGET.lHandX = L(wLHandX, rLHandX, runMix);

      TARGET.rShoulderX = L(wRShoulderX, rRShoulderX, runMix);
      TARGET.rShoulderZ = -latFlare - armFlareExtra - L(0, 0.02, runMix) + s * 0.018 * (1 - runMix * 0.4);
      TARGET.rElbowX = L(wRElbowX, rRElbowX, runMix);
      TARGET.rHandX = L(wRHandX, rRHandX, runMix);

      ctx.blendLambda = L(13.5, 17.5, runMix);
      ctx.footIkMode = 'GAIT';
      ctx.kineticGaitWeight = 1.0;
      ctx.kineticCrouching = false;
      ctx.kineticAmplitude = amp;
      ctx.kineticPoleOutward = 0.035 + strafeDom * 0.065;
      ctx.kineticDuty = dutyStance;
      ctx.kineticRunMix = runMix;
      return true;
    }

    case 'SPRINT':
    case 'TAP_SPRINT': {
      const sprintBonus = Math.max(0, sprintMeter / 5.0 - 1.0);
      const isTap = state === 'TAP_SPRINT';
      const sprintSpeed = Math.max(isTap ? 5.6 : 4.5, anim.smoothSpeed);
      const sprintDuty = 0.35;
      const sprintStride = 0.415;
      const freq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          sprintSpeed,
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          sprintStride,
          0.265,
          0.26,
          sprintDuty,
          1.0
        ),
        11.0,
        18.2
      );
      anim.gaitPhase += dt * freq;

      // Aligned strictly with computeFootKineticStep: c=+1 left foot leads, s=+1 left mid-stance
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const cTorso = Math.cos(anim.gaitPhase - 0.2);
      const cArm = Math.cos(anim.gaitPhase - 0.26);
      const sElbow = Math.sin(anim.gaitPhase - 0.52);
      const sWrist = Math.sin(anim.gaitPhase - 0.62);

      TARGET.pelvisX = s * 0.026 + anim.turnLean * 0.02;
      TARGET.pelvisY = -0.125 + Math.abs(s) * 0.056;
      TARGET.pelvisYaw = c * 0.165;
      TARGET.pelvisRoll = -s * 0.038 + anim.turnLean * 0.17;
      TARGET.spinePitch = (isTap ? 0.28 : 0.22) + anim.smoothStairSlope * 0.12;
      TARGET.chestPitch = 0.09;
      TARGET.chestYaw = -cTorso * 0.24;
      TARGET.chestRoll = s * 0.034 - anim.turnLean * 0.08;
      TARGET.headPitch = isTap ? -0.24 : -0.19;

      const stride = 0.92 + sprintBonus * 0.14;
      TARGET.lHipX = -c * stride - 0.1;
      TARGET.lKneeX = Math.max(0.14, 0.48 - s * 0.64);
      TARGET.lFootX = c * 0.3 - 0.1;

      TARGET.rHipX = c * stride - 0.1;
      TARGET.rKneeX = Math.max(0.14, 0.48 + s * 0.64);
      TARGET.rFootX = -c * 0.3 - 0.1;

      const armSwing = 0.88 + sprintBonus * 0.14;
      TARGET.lShoulderX = cArm * armSwing;
      TARGET.lElbowX = -0.58 - Math.max(0, -sElbow) * 0.36 + Math.max(0, sElbow) * 0.12;
      TARGET.lHandX = 0.06 + sWrist * 0.14;
      TARGET.rShoulderX = -cArm * armSwing;
      TARGET.rElbowX = -0.58 - Math.max(0, sElbow) * 0.36 + Math.max(0, -sElbow) * 0.12;
      TARGET.rHandX = 0.06 - sWrist * 0.14;
      ctx.blendLambda = 20;
      ctx.footIkMode = 'GAIT';
      ctx.kineticGaitWeight = 1.0;
      ctx.kineticCrouching = false;
      ctx.kineticAmplitude = 1.0;
      ctx.kineticPoleOutward = 0.045;
      ctx.kineticDuty = sprintDuty;
      ctx.kineticRunMix = 1.0;
      return true;
    }

    case 'SKID_TURN': {
      TARGET.pelvisY = -0.13;
      TARGET.spinePitch = 0.22;
      TARGET.chestYaw = 0.3;
      TARGET.headPitch = -0.16;
      TARGET.lHipX = -0.42;
      TARGET.lKneeX = 0.52;
      TARGET.rHipX = 0.32;
      TARGET.rKneeX = 0.32;
      TARGET.lShoulderX = 0.42;
      TARGET.lShoulderZ = 0.38;
      TARGET.lElbowX = -0.65;
      TARGET.rShoulderX = -0.42;
      TARGET.rShoulderZ = -0.38;
      TARGET.rElbowX = -0.65;
      ctx.blendLambda = 20;
      ctx.footIkMode = 'STAND';
      return true;
    }

    case 'EXHAUSTED': {
      const pant = Math.sin(anim.idleTime * 6.5);
      TARGET.pelvisY = -0.1;
      TARGET.spinePitch = 0.44 + pant * 0.04;
      TARGET.chestPitch = 0.22 + pant * 0.05;
      TARGET.headPitch = -0.34;
      TARGET.lShoulderX = -0.52;
      TARGET.lElbowX = -0.58;
      TARGET.rShoulderX = -0.52;
      TARGET.rElbowX = -0.58;
      TARGET.lHipX = -0.32;
      TARGET.lKneeX = 0.48;
      TARGET.rHipX = -0.2;
      TARGET.rKneeX = 0.35;
      ctx.blendLambda = 10;
      ctx.footIkMode = 'STAND';
      return true;
    }

    case 'EXHAUSTED_WALK': {
      const exSpd = Math.max(0.85, anim.smoothSpeed || 1.35);
      const exDuty = 0.58;
      const freq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          exSpd,
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          0.285,
          0.25,
          0.175,
          exDuty,
          0.92
        ),
        5.5,
        12.5
      );
      anim.gaitPhase += dt * freq;
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const pant = Math.sin(anim.idleTime * 6.2);
      const backMix = THREE.MathUtils.smoothstep(-anim.smoothMoveFwd, 0.12, 0.55);
      const strafeDom = THREE.MathUtils.clamp(
        Math.abs(anim.smoothMoveLeft) - Math.abs(anim.smoothMoveFwd) * 0.45,
        0,
        1
      );
      const fwdSwingSign = THREE.MathUtils.lerp(1, -0.75, backMix) * (1 - strafeDom * 0.55);

      TARGET.pelvisX = s * 0.024;
      TARGET.pelvisY = -0.105 + Math.abs(s) * 0.026;
      TARGET.pelvisRoll = -s * 0.058 + anim.smoothMoveLeft * 0.04 * strafeDom;
      TARGET.pelvisYaw = c * 0.095 * fwdSwingSign + anim.smoothMoveLeft * 0.18 * strafeDom;
      TARGET.spinePitch = THREE.MathUtils.lerp(0.36, 0.18, backMix) + pant * 0.03;
      TARGET.chestPitch = THREE.MathUtils.lerp(0.18, 0.08, backMix) + pant * 0.035;
      TARGET.chestYaw = -c * 0.13 * fwdSwingSign - anim.smoothMoveLeft * 0.12 * strafeDom;
      TARGET.headPitch = THREE.MathUtils.lerp(-0.3, -0.14, backMix);

      TARGET.lHipX = -c * 0.3 * fwdSwingSign - 0.1;
      TARGET.lKneeX = Math.max(0.18, 0.38 - s * 0.3);
      TARGET.lFootX = c * 0.14 * fwdSwingSign - 0.12;

      TARGET.rHipX = c * 0.3 * fwdSwingSign - 0.1;
      TARGET.rKneeX = Math.max(0.18, 0.38 + s * 0.3);
      TARGET.rFootX = -c * 0.14 * fwdSwingSign - 0.12;

      TARGET.lShoulderX = 0.14 + c * 0.22;
      TARGET.lElbowX = -0.28;
      TARGET.rShoulderX = 0.14 - c * 0.22;
      TARGET.rElbowX = -0.28;

      ctx.blendLambda = 12;
      ctx.footIkMode = 'GAIT';
      ctx.kineticGaitWeight = 0.96;
      ctx.kineticCrouching = false;
      ctx.kineticAmplitude = 0.92;
      ctx.kineticPoleOutward = 0.04;
      ctx.kineticDuty = exDuty;
      ctx.kineticRunMix = 0;
      return true;
    }

    case 'CROUCH_IDLE': {
      // Deeper crouch & more angled forward/side torso rotation
      const breath = Math.sin(anim.idleTime * 2.3);
      TARGET.pelvisY = -0.51 + breath * 0.008;
      TARGET.pelvisYaw = -0.24;
      TARGET.spinePitch = 0.56;
      TARGET.spineYaw = 0.08;
      TARGET.chestPitch = 0.24;
      TARGET.chestYaw = 0.16;
      TARGET.headPitch = -0.62;
      TARGET.headYaw = anim.headLookYaw * 0.35 - 0.08;
      TARGET.lHipX = -1.26;
      TARGET.lHipZ = 0.1;
      TARGET.lKneeX = 2.18;
      TARGET.lFootX = -0.92;
      TARGET.rHipX = -1.08;
      TARGET.rHipZ = -0.1;
      TARGET.rKneeX = 2.02;
      TARGET.rFootX = -0.94;
      TARGET.lShoulderX = -0.28;
      TARGET.lElbowX = -0.92;
      TARGET.rShoulderX = -0.28;
      TARGET.rElbowX = -0.92;
      ctx.blendLambda = 14;
      ctx.footIkMode = 'STAND';
      ctx.kineticPoleOutward = 0.16;
      return true;
    }

    case 'CROUCH_WALK': {
      // Directional stealth crouch walk (forward, backward, sideways, diagonals) driven by Foot Kinetics IK
      const backMix = THREE.MathUtils.smoothstep(-anim.smoothMoveFwd, 0.12, 0.55);
      const strafeDom = THREE.MathUtils.clamp(
        Math.abs(anim.smoothMoveLeft) - Math.abs(anim.smoothMoveFwd) * 0.45,
        0,
        1
      );
      const crouchSpd = Math.max(0.75, anim.smoothSpeed || 1.38);
      const crouchDuty = 0.58;
      const freq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          crouchSpd,
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          0.255,
          0.22,
          0.16,
          crouchDuty,
          1.0
        ),
        6.0,
        14.2
      );
      anim.gaitPhase += dt * freq;
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const fwdSwingSign = THREE.MathUtils.lerp(1, -0.82, backMix) * (1 - strafeDom * 0.55);
      const dirLeft = anim.smoothMoveLeft;

      TARGET.pelvisX = s * 0.026 + dirLeft * 0.018 * strafeDom;
      TARGET.pelvisY =
        -0.505 +
        Math.abs(s) * 0.024 -
        backMix * 0.022 -
        strafeDom * 0.012;
      TARGET.pelvisRoll =
        -s * 0.038 + dirLeft * 0.072 * strafeDom;
      TARGET.pelvisYaw =
        THREE.MathUtils.lerp(-0.12, 0.06, backMix) +
        c * 0.14 * fwdSwingSign +
        dirLeft * 0.24 * strafeDom;

      TARGET.spinePitch = THREE.MathUtils.lerp(0.56, 0.4, backMix) + strafeDom * 0.02;
      TARGET.spineYaw = 0.05 - dirLeft * 0.12 * strafeDom;
      TARGET.chestPitch = THREE.MathUtils.lerp(0.24, 0.15, backMix);
      TARGET.chestYaw =
        THREE.MathUtils.lerp(0.12, 0.16, backMix) -
        c * 0.18 * fwdSwingSign -
        dirLeft * 0.16 * strafeDom;
      TARGET.chestRoll = s * 0.03 - dirLeft * 0.055 * strafeDom;

      TARGET.headPitch = THREE.MathUtils.lerp(-0.62, -0.45, backMix);
      TARGET.headYaw =
        backMix * 0.18 + anim.headLookYaw * THREE.MathUtils.lerp(0.35, 0.25, backMix);

      // Fallback FK crouch targets (Foot Kinetics IK overrides legs & ankles precisely)
      TARGET.lHipX = -1.22 - c * 0.34 * fwdSwingSign;
      TARGET.lHipZ = 0.09 + Math.max(0, dirLeft) * 0.06 * strafeDom;
      TARGET.lKneeX = 2.12 - s * 0.22;
      TARGET.lFootX = -0.88 + c * 0.18 * fwdSwingSign;

      TARGET.rHipX = -1.22 + c * 0.34 * fwdSwingSign;
      TARGET.rHipZ = -0.09 - Math.max(0, -dirLeft) * 0.06 * strafeDom;
      TARGET.rKneeX = 2.12 + s * 0.22;
      TARGET.rFootX = -0.88 - c * 0.18 * fwdSwingSign;

      const armSwing = THREE.MathUtils.lerp(0.3, 0.2, backMix) * (1 - strafeDom * 0.5);
      const baseShX = THREE.MathUtils.lerp(-0.24, -0.36, backMix);
      const baseElbX = THREE.MathUtils.lerp(-0.9, -1.04, backMix) + strafeDom * 0.1;
      TARGET.lShoulderX = baseShX + c * armSwing;
      TARGET.lShoulderZ = latFlare + strafeDom * 0.08 + backMix * 0.04;
      TARGET.lElbowX = baseElbX;
      TARGET.rShoulderX = baseShX - c * armSwing;
      TARGET.rShoulderZ = -latFlare - strafeDom * 0.08 - backMix * 0.04;
      TARGET.rElbowX = baseElbX;

      ctx.blendLambda = 16;
      ctx.footIkMode = 'GAIT';
      ctx.kineticGaitWeight = 1.0;
      ctx.kineticCrouching = true;
      ctx.kineticAmplitude = 1.0;
      ctx.kineticPoleOutward = 0.16;
      ctx.kineticDuty = crouchDuty;
      ctx.kineticRunMix = 0;
      return true;
    }

    case 'JUMP_LAUNCH': {
      const rightFoot = anim.jumpLaunchFoot === 1;
      TARGET.pelvisY = -0.17;
      TARGET.spinePitch = 0.26;
      TARGET.lHipX = rightFoot ? -0.35 : -0.74;
      TARGET.lKneeX = rightFoot ? 0.64 : 1.18;
      TARGET.rHipX = rightFoot ? -0.74 : -0.35;
      TARGET.rKneeX = rightFoot ? 1.18 : 0.64;
      TARGET.lShoulderX = 0.36;
      TARGET.rShoulderX = 0.36;
      TARGET.lElbowX = -0.72;
      TARGET.rElbowX = -0.72;
      ctx.blendLambda = 28;
      return true;
    }

    case 'JUMP': {
      if (rollJumpPrimed) {
        const diveArc = THREE.MathUtils.smoothstep(THREE.MathUtils.clamp(anim.stateTime / 0.18, 0, 1), 0, 1);
        const apexFactor = THREE.MathUtils.smoothstep(5.5 - verticalSpeed, 0.4, 5.2);
        const pitchEnv = Math.max(diveArc * 0.86, apexFactor * diveArc);

        TARGET.rollPivotY = THREE.MathUtils.lerp(0.95, 0.86, pitchEnv);
        TARGET.rollPivotX = THREE.MathUtils.lerp(0.42, 1.18, pitchEnv);
        TARGET.rollPivotYRot = 0;
        TARGET.rollPivotZ = -anim.turnLean * 0.28;

        TARGET.pelvisY = 0.02;
        TARGET.pelvisPitch = 0.02;
        TARGET.spinePitch = THREE.MathUtils.lerp(-0.10, -0.02, pitchEnv);
        TARGET.chestPitch = THREE.MathUtils.lerp(-0.06, 0.0, pitchEnv);
        TARGET.chestYaw = 0.10 * pitchEnv;
        TARGET.chestRoll = 0.05 * pitchEnv;
        TARGET.headPitch = THREE.MathUtils.lerp(-0.32, -0.68, pitchEnv);
        TARGET.headYaw = 0.06 * pitchEnv;

        TARGET.lHipX = THREE.MathUtils.lerp(-0.15, 0.28, pitchEnv);
        TARGET.lHipZ = 0.05;
        TARGET.lKneeX = THREE.MathUtils.lerp(0.48, 0.36, pitchEnv);
        TARGET.lFootX = 0.36;
        TARGET.rHipX = THREE.MathUtils.lerp(-0.38, -0.04, pitchEnv);
        TARGET.rHipZ = -0.05;
        TARGET.rKneeX = THREE.MathUtils.lerp(0.76, 0.56, pitchEnv);
        TARGET.rFootX = 0.30;

        TARGET.lShoulderX = THREE.MathUtils.lerp(-1.68, -2.20, pitchEnv);
        TARGET.lShoulderZ = latFlare + 0.18;
        TARGET.lElbowX = THREE.MathUtils.lerp(-0.42, -0.26, pitchEnv);
        TARGET.lHandX = -0.24;
        TARGET.rShoulderX = THREE.MathUtils.lerp(-1.78, -2.30, pitchEnv);
        TARGET.rShoulderZ = -latFlare - 0.14;
        TARGET.rElbowX = THREE.MathUtils.lerp(-0.38, -0.22, pitchEnv);
        TARGET.rHandX = -0.28;

        ctx.blendLambda = 28;
        return true;
      }
      const rise = THREE.MathUtils.clamp(verticalSpeed / 6.1, -0.4, 1);
      const rightFoot = anim.jumpLaunchFoot === 1;
      TARGET.pelvisY = 0.06;
      TARGET.spinePitch = 0.14;
      TARGET.headPitch = -0.08;
      TARGET.lHipX = rightFoot ? -0.26 : -0.94 * Math.max(0.35, rise);
      TARGET.lKneeX = rightFoot ? 0.56 : 1.28;
      TARGET.rHipX = rightFoot ? -0.94 * Math.max(0.35, rise) : -0.26;
      TARGET.rKneeX = rightFoot ? 1.28 : 0.56;
      TARGET.lShoulderX = -0.92;
      TARGET.lShoulderZ = 0.38;
      TARGET.lElbowX = -0.62;
      TARGET.rShoulderX = -0.62;
      TARGET.rShoulderZ = -0.36;
      TARGET.rElbowX = -0.8;
      ctx.blendLambda = 20;
      return true;
    }

    case 'FALL': {
      if (rollJumpPrimed) {
        const fallPrep = THREE.MathUtils.smoothstep(THREE.MathUtils.clamp(anim.stateTime / 0.24, 0, 1), 0, 1);
        const speedPrep = THREE.MathUtils.smoothstep(-verticalSpeed, 0.4, 5.0);
        const prep = Math.max(fallPrep, speedPrep * 0.85);

        TARGET.rollPivotY = THREE.MathUtils.lerp(0.86, 0.76, prep);
        TARGET.rollPivotX = THREE.MathUtils.lerp(1.18, 1.42, prep);
        TARGET.rollPivotYRot = 0;
        TARGET.rollPivotZ = -anim.turnLean * 0.20 * (1 - prep);

        TARGET.pelvisY = -0.02;
        TARGET.pelvisPitch = THREE.MathUtils.lerp(0.02, 0.14, prep);
        TARGET.spinePitch = THREE.MathUtils.lerp(-0.02, 0.24, prep);
        TARGET.spineYaw = 0.12 * prep;
        TARGET.chestPitch = THREE.MathUtils.lerp(0.0, 0.16, prep);
        TARGET.chestYaw = THREE.MathUtils.lerp(0.10, 0.20, prep);
        TARGET.chestRoll = THREE.MathUtils.lerp(0.05, 0.16, prep);
        TARGET.headPitch = THREE.MathUtils.lerp(-0.68, -0.28, prep);
        TARGET.headYaw = THREE.MathUtils.lerp(0.06, 0.36, prep);

        TARGET.lHipX = THREE.MathUtils.lerp(0.28, -0.58, prep);
        TARGET.lHipZ = 0.05;
        TARGET.lKneeX = THREE.MathUtils.lerp(0.36, 1.18, prep);
        TARGET.lFootX = THREE.MathUtils.lerp(0.36, 0.16, prep);
        TARGET.rHipX = THREE.MathUtils.lerp(-0.04, -0.46, prep);
        TARGET.rHipZ = -0.05;
        TARGET.rKneeX = THREE.MathUtils.lerp(0.56, 1.02, prep);
        TARGET.rFootX = THREE.MathUtils.lerp(0.30, 0.16, prep);

        TARGET.rShoulderX = THREE.MathUtils.lerp(-2.30, -1.52, prep);
        TARGET.rShoulderZ = -latFlare - 0.12;
        TARGET.rElbowX = THREE.MathUtils.lerp(-0.22, -0.42, prep);
        TARGET.rHandX = -0.30;
        TARGET.lShoulderX = THREE.MathUtils.lerp(-2.20, -1.16, prep);
        TARGET.lShoulderZ = latFlare + 0.16;
        TARGET.lElbowX = THREE.MathUtils.lerp(-0.26, -1.15, prep);
        TARGET.lHandX = -0.18;

        ctx.blendLambda = 28;
        return true;
      }
      const flail = Math.sin(anim.stateTime * 11.5) * 0.24;
      TARGET.pelvisY = 0.02;
      TARGET.spinePitch = 0.14;
      TARGET.headPitch = 0.18;
      TARGET.lHipX = -0.48 + flail * 0.55;
      TARGET.lKneeX = 0.78 + flail * 0.25;
      TARGET.rHipX = -0.34 - flail * 0.55;
      TARGET.rKneeX = 0.64 - flail * 0.25;
      TARGET.lShoulderX = -2.05 + flail;
      TARGET.lShoulderZ = 0.56;
      TARGET.lElbowX = -0.38;
      TARGET.rShoulderX = -1.95 - flail;
      TARGET.rShoulderZ = -0.56;
      TARGET.rElbowX = -0.38;
      ctx.blendLambda = 15;
      return true;
    }

    default:
      return false;
  }
}
