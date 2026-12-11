import * as THREE from 'three';
import { _lTargetWorld } from '../ik';
import { PlayerJoints } from '../playerModel';
import { RollKind } from '../types';
import {
  AnimFrameContext,
  AnimPoseInput,
  AnimRuntimeState,
  TARGET,
} from './types';

type RagdollContactKey =
  | 'head'
  | 'chest'
  | 'pelvis'
  | 'leftShoulder'
  | 'rightShoulder'
  | 'leftElbow'
  | 'rightElbow'
  | 'leftHand'
  | 'rightHand'
  | 'leftKnee'
  | 'rightKnee'
  | 'leftFoot'
  | 'rightFoot';

const RAGDOLL_CONTACT_PARTS: readonly [RagdollContactKey, number][] = [
  ['head', 0.105],
  ['chest', 0.11],
  ['pelvis', 0.095],
  ['leftShoulder', 0.07],
  ['rightShoulder', 0.07],
  ['leftElbow', 0.055],
  ['rightElbow', 0.055],
  ['leftHand', 0.042],
  ['rightHand', 0.042],
  ['leftKnee', 0.065],
  ['rightKnee', 0.065],
  ['leftFoot', 0.052],
  ['rightFoot', 0.052],
];

const _ragLocalDir = new THREE.Vector3();
const _rootInvQ = new THREE.Quaternion();
const _rollAxisX = new THREE.Vector3(1, 0, 0);
const _rollAxisZ = new THREE.Vector3(0, 0, 1);
const _rollTiltEuler = new THREE.Euler();
const _rollTiltQ = new THREE.Quaternion();
const _rollSpinQ = new THREE.Quaternion();
const _rollFinalQ = new THREE.Quaternion();
const _rollOutEuler = new THREE.Euler();

export function evaluateRagdollAndImpactStatePose(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  ctx: AnimFrameContext
): boolean {
  const {
    state,
    dt,
    landHardDuration,
    landRollKind = 'PARKOUR',
    ragdollDirX,
    ragdollDirZ,
    ragdollOnGround,
    ragdollRecoverTime,
    ragdollRecoverDuration,
    ragdollImpactSpeed,
  } = input;
  const { latFlare } = ctx;

  switch (state) {
    case 'LAND_HARD': {
      // Realistic GTA V-style diagonal shoulder parkour roll & grounded tactical combat rolls
      const totalDur = Math.max(0.46, landHardDuration);
      const p = THREE.MathUtils.clamp(anim.stateTime / totalDur, 0, 1);
      const kind: RollKind = landRollKind ?? 'PARKOUR';

      const u = THREE.MathUtils.clamp(p / 0.92, 0, 1);
      const sU = u * u * (3 - 2 * u);
      const startFrac =
        kind === 'PARKOUR' || kind === 'COMBAT_FWD'
          ? anim.landRollStartPitch / (Math.PI * 2)
          : 0;
      const rollEase =
        kind === 'COMBAT_BACK'
          ? THREE.MathUtils.clamp(THREE.MathUtils.lerp(Math.pow(u, 1.12), sU, 0.62), 0, 1)
          : THREE.MathUtils.clamp(
              THREE.MathUtils.lerp(u, sU, 0.58) + 0.045 * Math.sin(Math.PI * u),
              0,
              1
            );
      const rollFrac = THREE.MathUtils.lerp(startFrac, 1.0, rollEase);
      const tiltEnv = Math.sin(THREE.MathUtils.clamp((p - 0.04) / 0.84, 0, 1) * Math.PI);

      if (kind === 'COMBAT_LEFT' || kind === 'COMBAT_RIGHT') {
        const sideSign = kind === 'COMBAT_LEFT' ? -1 : 1;
        // Forward-curled shoulder-to-shoulder tactical side roll rather than a rigid cartwheel
        _rollTiltEuler.set(0.58 * tiltEnv, -sideSign * 0.26 * tiltEnv, 0, 'YXZ');
        _rollSpinQ.setFromAxisAngle(_rollAxisZ, sideSign * rollFrac * Math.PI * 2);
      } else if (kind === 'COMBAT_BACK') {
        // Over-the-right-shoulder breakfall roll (keeps neck clear)
        _rollTiltEuler.set(0, -0.34 * tiltEnv, -0.44 * tiltEnv, 'YXZ');
        _rollSpinQ.setFromAxisAngle(_rollAxisX, -rollFrac * Math.PI * 2);
      } else {
        // True diagonal parkour roll: right shoulder -> across mid-back -> left hip
        const diagRoll = kind === 'PARKOUR' ? 0.54 : 0.46;
        const diagYaw = kind === 'PARKOUR' ? 0.34 : 0.28;
        _rollTiltEuler.set(0, diagYaw * tiltEnv, diagRoll * tiltEnv, 'YXZ');
        _rollSpinQ.setFromAxisAngle(_rollAxisX, rollFrac * Math.PI * 2);
      }

      _rollTiltQ.setFromEuler(_rollTiltEuler);
      _rollFinalQ.multiplyQuaternions(_rollTiltQ, _rollSpinQ);
      _rollOutEuler.setFromQuaternion(_rollFinalQ, 'XYZ');

      ctx.useDirectRagdollOrientation = p < 0.90;
      TARGET.rollPivotX = p < 0.90 ? _rollOutEuler.x : 0;
      TARGET.rollPivotYRot = p < 0.90 ? _rollOutEuler.y : 0;
      TARGET.rollPivotZ = p < 0.90 ? _rollOutEuler.z : 0;

      // Grounded vertical arc: compress smoothly into roll contact, stay low across back, uncoil up onto planted feet
      const dropCompression = THREE.MathUtils.smoothstep(p, 0.0, 0.18);
      const riseRecover = THREE.MathUtils.smoothstep(p, 0.56, 0.88);
      const fromDive = THREE.MathUtils.clamp(startFrac / 0.16, 0, 1);
      const startDrop = fromDive * 0.18;
      const rollLowY = kind === 'PARKOUR' ? 0.43 : 0.44;
      const enterY = THREE.MathUtils.lerp(0.92 - startDrop, rollLowY, dropCompression);
      const exitRiseY = THREE.MathUtils.lerp(rollLowY, 0.94, riseRecover);
      TARGET.rollPivotY = p < 0.56 ? enterY : exitRiseY;
      ctx.useDirectRagdollHeight = p < 0.88;

      const reach =
        Math.sin(THREE.MathUtils.clamp(p / 0.20, 0, 1) * Math.PI) * (1 - fromDive * 0.55);
      const tuck =
        THREE.MathUtils.smoothstep(p, 0.06, 0.24) *
        (1 - THREE.MathUtils.smoothstep(p, 0.54, 0.78));
      const plant =
        THREE.MathUtils.smoothstep(p, 0.54, 0.76) *
        (1 - THREE.MathUtils.smoothstep(p, 0.88, 1.0));
      const settle = THREE.MathUtils.smoothstep(p, 0.80, 1.0);

      if (kind === 'COMBAT_LEFT' || kind === 'COMBAT_RIGHT') {
        const dirSign = kind === 'COMBAT_LEFT' ? 1 : -1;
        const isLeftLead = kind === 'COMBAT_LEFT';
        const kneeDrop = Math.sin(THREE.MathUtils.clamp(p / 0.24, 0, 1) * Math.PI);
        const pushOff = THREE.MathUtils.smoothstep(p, 0.56, 0.80) * (1 - settle);

        TARGET.spinePitch = 0.24 * kneeDrop + 0.74 * tuck + 0.28 * plant + 0.08 * (1 - settle);
        TARGET.spineYaw = dirSign * (0.28 * tuck - 0.12 * plant);
        TARGET.chestPitch = 0.18 * kneeDrop + 0.56 * tuck + 0.14 * plant;
        TARGET.chestYaw = dirSign * (0.26 * tuck - 0.18 * plant);
        TARGET.chestRoll = -dirSign * (0.30 * tuck + 0.08 * plant);
        TARGET.headPitch = 0.68 * tuck - 0.08 * plant;
        TARGET.headYaw = -dirSign * (0.56 * tuck - 0.14 * plant);

        // Lead arm wraps tight across ribs while trailing arm cushions & pushes off floor into guard
        TARGET.lShoulderX = isLeftLead
          ? -0.92 * kneeDrop - 1.24 * tuck - 0.68 * plant
          : -0.62 * kneeDrop - 0.86 * tuck + 0.22 * pushOff - 0.74 * settle;
        TARGET.lShoulderZ = latFlare + (isLeftLead ? -0.14 : 0.26) * tuck + 0.04 * settle;
        TARGET.lElbowX = isLeftLead
          ? -0.82 * kneeDrop - 1.72 * tuck - 1.18 * plant - 1.45 * settle
          : -0.38 * kneeDrop - 1.54 * tuck - 0.44 * pushOff - 1.38 * settle;

        TARGET.rShoulderX = !isLeftLead
          ? -0.92 * kneeDrop - 1.24 * tuck - 0.68 * plant
          : -0.62 * kneeDrop - 0.86 * tuck + 0.22 * pushOff - 0.74 * settle;
        TARGET.rShoulderZ = -latFlare + (!isLeftLead ? 0.14 : -0.26) * tuck - 0.04 * settle;
        TARGET.rElbowX = !isLeftLead
          ? -0.82 * kneeDrop - 1.72 * tuck - 1.18 * plant - 1.45 * settle
          : -0.38 * kneeDrop - 1.54 * tuck - 0.44 * pushOff - 1.38 * settle;

        // Asymmetric knee tuck -> wide staggered combat stance plant
        TARGET.lHipX = -0.58 * kneeDrop - (isLeftLead ? 1.78 : 1.52) * tuck - (isLeftLead ? 0.82 : 0.34) * plant;
        TARGET.lHipZ = 0.08 + 0.12 * tuck + 0.08 * plant;
        TARGET.lKneeX = 0.88 * kneeDrop + (isLeftLead ? 2.18 : 1.92) * tuck + (isLeftLead ? 1.26 : 0.68) * plant;
        TARGET.lFootX = 0.22 * tuck - 0.18 * plant;

        TARGET.rHipX = -0.58 * kneeDrop - (!isLeftLead ? 1.78 : 1.52) * tuck - (!isLeftLead ? 0.82 : 0.34) * plant;
        TARGET.rHipZ = -0.08 - 0.12 * tuck - 0.08 * plant;
        TARGET.rKneeX = 0.88 * kneeDrop + (!isLeftLead ? 2.18 : 1.92) * tuck + (!isLeftLead ? 1.26 : 0.68) * plant;
        TARGET.rFootX = 0.22 * tuck + 0.14 * plant;
      } else if (kind === 'COMBAT_BACK') {
        const sitDrop = Math.sin(THREE.MathUtils.clamp(p / 0.24, 0, 1) * Math.PI);
        const pushRise = THREE.MathUtils.smoothstep(p, 0.56, 0.84) * (1 - settle);

        TARGET.spinePitch = 0.42 * sitDrop + 0.78 * tuck + 0.32 * plant + 0.08 * (1 - settle);
        TARGET.spineYaw = -0.22 * tuck + 0.08 * plant;
        TARGET.chestPitch = 0.32 * sitDrop + 0.58 * tuck + 0.16 * plant;
        TARGET.chestYaw = -0.24 * tuck + 0.10 * plant;
        TARGET.chestRoll = -0.22 * tuck;
        // Tuck chin sharply over left shoulder during backward shoulder roll
        TARGET.headPitch = 0.76 * tuck - 0.10 * plant;
        TARGET.headYaw = -0.58 * tuck + 0.06 * plant;

        // Cushion hand slap on mat then snap up to defensive boxing guard
        TARGET.lShoulderX = 0.38 * sitDrop - 1.10 * tuck - 0.72 * plant - 0.76 * settle;
        TARGET.lShoulderZ = latFlare + 0.30 * sitDrop + 0.10 * tuck;
        TARGET.lElbowX = -0.34 - 0.36 * sitDrop - 1.66 * tuck - 1.15 * plant - 1.44 * settle;

        TARGET.rShoulderX = -0.26 * sitDrop - 1.18 * tuck + 0.18 * pushRise - 0.74 * settle;
        TARGET.rShoulderZ = -latFlare - 0.24 * sitDrop - 0.08 * tuck;
        TARGET.rElbowX = -0.34 - 0.68 * sitDrop - 1.66 * tuck - 0.82 * plant - 1.40 * settle;

        // Asymmetric breakfall tuck -> staggered back-foot push-up
        TARGET.lHipX = -0.78 * sitDrop - 1.86 * tuck - 0.86 * plant;
        TARGET.lHipZ = 0.08 * tuck + 0.05 * plant;
        TARGET.lKneeX = 0.14 + 1.24 * sitDrop + 2.24 * tuck + 1.32 * plant;
        TARGET.lFootX = 0.26 * tuck - 0.16 * plant;

        TARGET.rHipX = -0.62 * sitDrop - 1.56 * tuck - 0.28 * plant;
        TARGET.rHipZ = -0.06 * tuck - 0.05 * plant;
        TARGET.rKneeX = 0.14 + 0.96 * sitDrop + 1.98 * tuck + 0.72 * plant;
        TARGET.rFootX = 0.26 * tuck + 0.18 * plant;
      } else {
        // PARKOUR / COMBAT_FWD: Real diagonal shoulder-to-hip roll with rail-arm reach, chin tuck, & staggered step-through
        const isFwdCombat = kind === 'COMBAT_FWD';
        const kneeAbsorb = Math.sin(THREE.MathUtils.clamp(p / 0.22, 0, 1) * Math.PI);

        TARGET.spinePitch = 0.32 * kneeAbsorb + 0.88 * tuck + 0.36 * plant + 0.05 * (1 - settle);
        TARGET.spineYaw = 0.28 * tuck - 0.10 * plant;
        TARGET.chestPitch = 0.22 * kneeAbsorb + 0.64 * tuck + 0.18 * plant;
        TARGET.chestYaw = 0.34 * tuck - 0.08 * plant;
        TARGET.chestRoll = 0.26 * tuck;
        // Chin tucked firmly into left shoulder so head clears ground completely
        TARGET.headPitch = 0.84 * tuck - 0.14 * plant;
        TARGET.headYaw = 0.68 * tuck - 0.08 * plant;

        // Right arm forms diagonal rolling rail ahead, then swings cleanly back as chest rises
        TARGET.rShoulderX =
          -1.46 * reach * (1 - tuck * 0.55) -
          1.18 * tuck +
          0.26 * plant -
          (isFwdCombat ? 0.72 * settle : 0);
        TARGET.rShoulderZ = -latFlare + 0.26 * reach + 0.18 * tuck - 0.08 * plant;
        TARGET.rElbowX =
          -0.28 - 0.24 * reach - 1.48 * tuck - 0.42 * plant - (isFwdCombat ? 1.38 * settle : 0);

        // Left arm tucks tightly across torso/ribs, then drives forward as lead left leg plants
        TARGET.lShoulderX =
          -0.78 * reach * (1 - tuck * 0.6) -
          1.16 * tuck -
          0.48 * plant -
          (isFwdCombat ? 0.74 * settle : 0);
        TARGET.lShoulderZ = latFlare + 0.14 * reach + 0.10 * tuck + 0.05 * plant;
        TARGET.lElbowX =
          -0.28 -
          1.08 * reach * (1 - tuck * 0.45) -
          1.76 * tuck -
          0.56 * plant -
          (isFwdCombat ? 1.44 * settle : 0);

        // Staggered parkour unfurl: left leg plants forward first into athletic lunge while right leg drives through
        TARGET.lHipX =
          -0.74 * kneeAbsorb - 1.82 * tuck - 1.06 * plant;
        TARGET.lHipZ = 0.06 * tuck + 0.05 * plant;
        TARGET.lKneeX =
          0.14 + 1.28 * kneeAbsorb + 2.24 * tuck + 1.48 * plant;
        TARGET.lFootX = 0.26 * tuck - 0.22 * plant;

        TARGET.rHipX =
          -0.56 * kneeAbsorb - 1.56 * tuck - 0.18 * plant;
        TARGET.rHipZ = -0.06 * tuck - 0.04 * plant;
        TARGET.rKneeX =
          0.14 + 0.98 * kneeAbsorb + 1.98 * tuck + 0.78 * plant;
        TARGET.rFootX = 0.26 * tuck + 0.24 * plant;
      }

      ctx.blendLambda = 26;
      ctx.footIkMode = p >= 0.80 ? 'STAND' : 'NONE';
      return true;
    }

    case 'WALL_SLAM': {
      // Comedic yet realistic high-speed wall collision:
      // 1) Face/shoulder splat -> 2) Whiplash recoil & windmill back-stumble -> 3) Forehead/nose rub & dizzy head-shake -> 4) Recover
      const p = THREE.MathUtils.clamp(anim.stateTime / 0.82, 0, 1);
      const side = input.wallSlamSide ?? 1;

      const splat = Math.sin(THREE.MathUtils.clamp(p / 0.16, 0, 1) * Math.PI);
      const whiplash = Math.sin(THREE.MathUtils.clamp((p - 0.07) / 0.34, 0, 1) * Math.PI);
      const stumble =
        THREE.MathUtils.smoothstep(p, 0.1, 0.34) * (1 - THREE.MathUtils.smoothstep(p, 0.56, 0.86));
      const wince =
        THREE.MathUtils.smoothstep(p, 0.34, 0.48) * (1 - THREE.MathUtils.smoothstep(p, 0.78, 0.98));
      const rubOsc = Math.sin(p * Math.PI * 8.5) * wince;
      const dizzyShake = Math.sin(p * Math.PI * 5.2) * wince;

      TARGET.pelvisX = -side * 0.032 * splat + side * 0.038 * stumble;
      TARGET.pelvisY = -0.18 * splat - 0.095 * stumble - 0.035 * wince;
      TARGET.pelvisPitch = 0.22 * splat - 0.18 * whiplash;
      TARGET.pelvisYaw = -side * 0.28 * splat + side * 0.24 * whiplash - side * 0.08 * wince;
      TARGET.pelvisRoll = side * 0.12 * splat - side * 0.14 * whiplash;

      TARGET.spinePitch = 0.44 * splat - 0.34 * whiplash + 0.14 * wince;
      TARGET.spineYaw = side * 0.14 * splat - side * 0.1 * wince;
      TARGET.chestPitch = 0.24 * splat - 0.2 * whiplash + 0.09 * wince;
      TARGET.chestYaw = side * 0.34 * splat - side * 0.22 * whiplash;
      TARGET.chestRoll = -side * 0.11 * splat + side * 0.1 * whiplash;

      // Whiplash head snap into wall -> stunned skyward snap -> dizzy side shake
      TARGET.headPitch = 0.46 * splat - 0.48 * whiplash + 0.22 * wince;
      TARGET.headYaw = -side * 0.24 * splat + dizzyShake * 0.24;

      // Arms: slap wall -> windmill outward for balance -> one hand rubs bruised forehead/nose while other steadies
      const rubIsRight = side >= 0;
      const baseShLX = -1.48 * splat - 0.58 * whiplash;
      const baseShLZ = latFlare + 0.24 * splat + 0.56 * whiplash;
      const baseElbLX = -0.22 - 0.88 * splat - 0.42 * whiplash;
      const baseShRX = -1.24 * splat - 0.64 * whiplash;
      const baseShRZ = -latFlare - 0.22 * splat - 0.56 * whiplash;
      const baseElbRX = -0.22 - 0.82 * splat - 0.42 * whiplash;

      if (rubIsRight) {
        TARGET.lShoulderX = baseShLX + 0.12 * wince;
        TARGET.lShoulderZ = baseShLZ + 0.1 * wince;
        TARGET.lElbowX = baseElbLX - 0.24 * wince;
        TARGET.lHandX = -0.65 * splat + 0.16 * whiplash;

        TARGET.rShoulderX = THREE.MathUtils.lerp(baseShRX, -1.48 + rubOsc * 0.1, wince);
        TARGET.rShoulderZ = THREE.MathUtils.lerp(baseShRZ, -latFlare + 0.18, wince);
        TARGET.rElbowX = THREE.MathUtils.lerp(baseElbRX, -1.78 + rubOsc * 0.16, wince);
        TARGET.rHandX = THREE.MathUtils.lerp(-0.65 * splat, 0.32, wince);
      } else {
        TARGET.lShoulderX = THREE.MathUtils.lerp(baseShLX, -1.48 + rubOsc * 0.1, wince);
        TARGET.lShoulderZ = THREE.MathUtils.lerp(baseShLZ, latFlare - 0.18, wince);
        TARGET.lElbowX = THREE.MathUtils.lerp(baseElbLX, -1.78 + rubOsc * 0.16, wince);
        TARGET.lHandX = THREE.MathUtils.lerp(-0.65 * splat, 0.32, wince);

        TARGET.rShoulderX = baseShRX + 0.12 * wince;
        TARGET.rShoulderZ = baseShRZ - 0.1 * wince;
        TARGET.rElbowX = baseElbRX - 0.24 * wince;
        TARGET.rHandX = -0.65 * splat + 0.16 * whiplash;
      }

      // Legs: knee buckle on impact -> frantic back-step catch -> wobbly brace
      const stepOsc = Math.sin(THREE.MathUtils.clamp((p - 0.12) / 0.48, 0, 1) * Math.PI * 1.4);
      TARGET.lHipX = -0.46 * splat + 0.26 * stepOsc * stumble - 0.12 * wince;
      TARGET.lKneeX = 0.08 + 0.78 * splat + 0.36 * Math.max(0, stepOsc) * stumble + 0.22 * wince;
      TARGET.lFootX = -0.2 * splat;

      TARGET.rHipX = -0.22 * splat - 0.34 * stepOsc * stumble - 0.08 * wince;
      TARGET.rKneeX = 0.08 + 0.44 * splat + 0.54 * stumble + 0.18 * wince;
      TARGET.rFootX = -0.16 * splat;

      ctx.blendLambda = 28;
      ctx.footIkMode = 'STAND';
      return true;
    }

    case 'RAGDOLL_FALL': {
      // Dynamic multi-limb rotational physics ragdoll + real surface-hugging impact & staged get-up
      _rootInvQ.copy(joints.root.quaternion).invert();
      _ragLocalDir.set(ragdollDirX, 0, ragdollDirZ).applyQuaternion(_rootInvQ);
      if (_ragLocalDir.lengthSq() > 1e-4) _ragLocalDir.normalize();
      else _ragLocalDir.set(1, 0, 0);

      if (!anim.ragInitialized) {
        const pSign = _ragLocalDir.z >= 0 ? 1 : -1;
        const rSign = _ragLocalDir.x >= 0 ? -1 : 1;
        if (ragdollOnGround) {
          anim.ragPitch = pSign * 0.72;
          anim.ragRoll = rSign * 0.24;
          anim.ragYaw = 0;
          anim.ragPitchVel = pSign * 5.2;
          anim.ragRollVel = rSign * 2.8;
          anim.ragYawVel = 0;
        } else {
          anim.ragPitch = 0.25 * pSign;
          anim.ragRoll = 0.1 * rSign;
          anim.ragYaw = 0;
          anim.ragPitchVel = _ragLocalDir.z * 3.4 + 1.1;
          anim.ragRollVel = -_ragLocalDir.x * 3.6;
          anim.ragYawVel = (_ragLocalDir.x >= 0 ? 1 : -1) * 1.8;
        }
        anim.ragInitialized = true;
        anim.ragLandImpactRecorded = false;
      }

      ctx.useDirectRagdollOrientation = true;

      if (!ragdollOnGround) {
        const drag = Math.exp(-0.75 * dt);
        anim.ragPitchVel *= drag;
        anim.ragRollVel *= drag;
        anim.ragYawVel *= drag;
        anim.ragPitch += anim.ragPitchVel * dt;
        anim.ragRoll += anim.ragRollVel * dt;
        anim.ragYaw += anim.ragYawVel * dt;

        const uprightProj = Math.abs(Math.cos(anim.ragPitch) * Math.cos(anim.ragRoll));
        const w1 = Math.sin(anim.stateTime * 9.5 + 0.4);
        const w2 = Math.cos(anim.stateTime * 11.2);
        TARGET.rollPivotY = THREE.MathUtils.lerp(0.14, 0.94, Math.pow(uprightProj, 1.3));
        TARGET.rollPivotX = anim.ragPitch;
        TARGET.rollPivotYRot = anim.ragYaw;
        TARGET.rollPivotZ = anim.ragRoll;

        TARGET.spinePitch = 0.18 + w1 * 0.16;
        TARGET.spineYaw = w2 * 0.18;
        TARGET.chestPitch = 0.1 - w1 * 0.12;
        TARGET.chestRoll = w2 * 0.14;
        TARGET.headPitch = -0.24 + w2 * 0.16;
        TARGET.headYaw = w1 * 0.22;

        TARGET.lShoulderX = -0.85 + w1 * 0.42;
        TARGET.lShoulderZ = 0.64 + Math.abs(w2) * 0.28;
        TARGET.lElbowX = -0.35 - Math.max(0, w1) * 0.45;
        TARGET.rShoulderX = -0.75 - w2 * 0.42;
        TARGET.rShoulderZ = -0.64 - Math.abs(w1) * 0.28;
        TARGET.rElbowX = -0.35 - Math.max(0, -w2) * 0.45;

        TARGET.lHipX = -0.34 + w2 * 0.26;
        TARGET.lHipZ = 0.1;
        TARGET.lKneeX = 0.56 + w1 * 0.24;
        TARGET.rHipX = 0.08 - w1 * 0.26;
        TARGET.rHipZ = -0.1;
        TARGET.rKneeX = 0.36 - w2 * 0.22;
        ctx.blendLambda = 14;
      } else {
        const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
        if (!anim.ragLandImpactRecorded) {
          anim.ragPitch = wrapPi(anim.ragPitch);
          anim.ragRoll = wrapPi(anim.ragRoll);
          anim.ragYaw = wrapPi(anim.ragYaw);

          const pitchSign = anim.ragPitch !== 0 ? Math.sign(anim.ragPitch) : _ragLocalDir.z >= 0 ? 1 : -1;
          const rollSign = anim.ragRoll !== 0 ? Math.sign(anim.ragRoll) : _ragLocalDir.x >= 0 ? -1 : 1;

          // Land firmly on a heavy shoulder/hip sprawl (always at least 0.28 rad side roll so body isn't rigid symmetric)
          const absPitch = Math.abs(anim.ragPitch);
          anim.ragSettlePitch = pitchSign * THREE.MathUtils.clamp(Math.max(absPitch, 1.48), 1.46, 1.6);
          const absRoll = Math.abs(anim.ragRoll);
          const minSideRoll = 0.28;
          anim.ragSettleRoll = rollSign * THREE.MathUtils.clamp(Math.max(absRoll, minSideRoll), minSideRoll, 0.92);
          anim.ragLandImpactRecorded = true;
        }

        const getBodyGroundClearance = (pitch: number, roll: number) => {
          const uprightProj = Math.abs(Math.cos(pitch) * Math.cos(roll));
          const flatPelvisHeight = 0.105 + (pitch < -0.25 ? 0.032 : 0);
          return THREE.MathUtils.lerp(flatPelvisHeight, 0.94, Math.pow(uprightProj, 1.35));
        };

        const faceDown = anim.ragSettlePitch >= 0;
        const sideSign = anim.ragSettleRoll >= 0 ? 1 : -1;

        if (!anim.ragBounceInit) {
          anim.ragBounceInit = true;
          anim.ragSlapFired = false;
          anim.ragImpactY = 0;
          anim.ragImpactVelY = 0;
          anim.ragSlapAmt = 0;
        }

        const totalRec = Math.max(0.5, ragdollRecoverDuration);
        const recP = THREE.MathUtils.clamp(ragdollRecoverTime / totalRec, 0, 1);

        // Limp sprawl pose shared directly between Stage 1 settle & Stage 2 push-up start (zero snap!)
        const s1SpinePitch = faceDown ? 0.22 : 0.26;
        const s1ChestPitch = faceDown ? 0.1 : 0.16;
        const s1HeadPitch = faceDown ? 0.16 : 0.24;
        const s1HeadYaw = sideSign * 0.56;

        const leadShX = faceDown ? -1.16 : -1.05;
        const leadShZ = sideSign * (latFlare + 0.62);
        const leadElbX = -0.58;
        const offShX = faceDown ? 0.24 : -0.18;
        const offShZ = -sideSign * (latFlare + 0.44);
        const offElbX = -1.08;

        const s1LShX = sideSign > 0 ? leadShX : offShX;
        const s1LShZ = sideSign > 0 ? leadShZ : offShZ;
        const s1LElbX = sideSign > 0 ? leadElbX : offElbX;
        const s1RShX = sideSign > 0 ? offShX : leadShX;
        const s1RShZ = sideSign > 0 ? offShZ : leadShZ;
        const s1RElbX = sideSign > 0 ? offElbX : leadElbX;

        const bentHipX = faceDown ? -0.2 : -0.66;
        const bentHipZ = sideSign * 0.28;
        const bentKneeX = faceDown ? 0.95 : 1.18;
        const trailHipX = faceDown ? 0.12 : -0.16;
        const trailHipZ = -sideSign * 0.12;
        const trailKneeX = faceDown ? 0.24 : 0.42;

        const s1LHipX = sideSign > 0 ? bentHipX : trailHipX;
        const s1LHipZ = sideSign > 0 ? bentHipZ : trailHipZ;
        const s1LKneeX = sideSign > 0 ? bentKneeX : trailKneeX;
        const s1RHipX = sideSign > 0 ? trailHipX : bentHipX;
        const s1RHipZ = sideSign > 0 ? trailHipZ : bentHipZ;
        const s1RKneeX = sideSign > 0 ? trailKneeX : bentKneeX;

        if (recP < 0.44) {
          // Stage 1: Fast gravitational body slap onto real ground contact + subtle damped rebound & sprawl
          const pAcc = 160 * (anim.ragSettlePitch - anim.ragPitch) - 18 * anim.ragPitchVel;
          const rAcc = 140 * (anim.ragSettleRoll - anim.ragRoll) - 16 * anim.ragRollVel;
          anim.ragPitchVel += pAcc * dt;
          anim.ragRollVel += rAcc * dt;
          anim.ragYawVel *= Math.exp(-5.0 * dt);
          anim.ragPitch = wrapPi(anim.ragPitch + anim.ragPitchVel * dt);
          anim.ragRoll = wrapPi(anim.ragRoll + anim.ragRollVel * dt);
          anim.ragYaw = wrapPi(anim.ragYaw + anim.ragYawVel * dt);

          const cosUpright = Math.abs(Math.cos(anim.ragPitch) * Math.cos(anim.ragRoll));
          const torsoTouchingFloor = cosUpright <= 0.28;
          if (torsoTouchingFloor && !anim.ragSlapFired && recP < 0.34) {
            anim.ragSlapFired = true;
            const impactSpd = Math.max(5.5, ragdollImpactSpeed);
            anim.ragImpactVelY = Math.min(2.1, impactSpd * 0.14);
            anim.ragSlapAmt = 1.0;
            anim.ragPitchVel = -Math.sign(anim.ragSettlePitch || 1) * Math.min(2.2, impactSpd * 0.14);
            anim.ragRollVel = -Math.sign(anim.ragSettleRoll || 1) * Math.min(1.6, impactSpd * 0.1);
          }
          if (anim.ragSlapFired) {
            anim.ragImpactVelY -= 24.0 * dt;
            anim.ragImpactY += anim.ragImpactVelY * dt;
            if (anim.ragImpactY <= 0) {
              if (anim.ragImpactVelY < -0.65) {
                anim.ragImpactVelY = -anim.ragImpactVelY * 0.24;
                anim.ragImpactY = 0;
              } else {
                anim.ragImpactY = 0;
                anim.ragImpactVelY = 0;
              }
            }
          }
          anim.ragSlapAmt = THREE.MathUtils.damp(anim.ragSlapAmt, 0.001, 10, dt);

          const slap = anim.ragSlapAmt;
          ctx.useDirectRagdollHeight = true;
          TARGET.rollPivotY =
            getBodyGroundClearance(anim.ragPitch, anim.ragRoll) + anim.ragImpactY * 0.15;
          TARGET.rollPivotX = anim.ragPitch;
          TARGET.rollPivotYRot = anim.ragYaw;
          TARGET.rollPivotZ = anim.ragRoll;

          TARGET.pelvisYaw = -sideSign * (0.18 + slap * 0.12);
          TARGET.pelvisRoll = sideSign * 0.12;
          TARGET.spinePitch = s1SpinePitch + slap * 0.24;
          TARGET.spineYaw = sideSign * (0.22 + slap * 0.1);
          TARGET.chestPitch = s1ChestPitch - slap * 0.14;
          TARGET.chestYaw = sideSign * 0.18;
          TARGET.chestRoll = -sideSign * 0.22;
          TARGET.headPitch = s1HeadPitch - slap * 0.36;
          TARGET.headYaw = s1HeadYaw + slap * sideSign * 0.18;

          TARGET.lShoulderX = s1LShX - slap * 0.34;
          TARGET.lShoulderZ = s1LShZ + sideSign * slap * 0.2;
          TARGET.lElbowX = s1LElbX - slap * 0.24;
          TARGET.lHandX = 0.2;
          TARGET.rShoulderX = s1RShX - slap * 0.34;
          TARGET.rShoulderZ = s1RShZ - sideSign * slap * 0.2;
          TARGET.rElbowX = s1RElbX - slap * 0.24;
          TARGET.rHandX = -0.2;

          TARGET.lHipX = s1LHipX - slap * 0.24;
          TARGET.lHipZ = s1LHipZ;
          TARGET.lKneeX = s1LKneeX + slap * 0.28;
          TARGET.lFootX = 0.25;
          TARGET.rHipX = s1RHipX - slap * 0.22;
          TARGET.rHipZ = s1RHipZ;
          TARGET.rKneeX = s1RKneeX + slap * 0.26;
          TARGET.rFootX = 0.28;
          ctx.blendLambda = 28;
        } else if (recP < 0.74) {
          // Stage 2: Winded push-up onto hands & knee directly from grounded sprawl
          const t = THREE.MathUtils.smoothstep((recP - 0.44) / 0.3, 0, 1);
          const curClearance = getBodyGroundClearance(joints.rollPivot.rotation.x, joints.rollPivot.rotation.z);
          TARGET.rollPivotY = THREE.MathUtils.lerp(curClearance, 0.58, t);
          TARGET.rollPivotX = THREE.MathUtils.lerp(anim.ragSettlePitch, 0.36, t);
          TARGET.rollPivotYRot = anim.ragYaw * (1 - t);
          TARGET.rollPivotZ = anim.ragSettleRoll * (1 - t);

          TARGET.pelvisYaw = -sideSign * 0.18 * (1 - t);
          TARGET.pelvisRoll = sideSign * 0.12 * (1 - t);
          TARGET.spinePitch = THREE.MathUtils.lerp(s1SpinePitch, 0.58, t);
          TARGET.spineYaw = sideSign * 0.22 * (1 - t);
          TARGET.chestPitch = s1ChestPitch * (1 - t);
          TARGET.chestYaw = sideSign * 0.18 * (1 - t);
          TARGET.chestRoll = -sideSign * 0.22 * (1 - t);
          TARGET.headPitch = THREE.MathUtils.lerp(s1HeadPitch, -0.44, t);
          TARGET.headYaw = s1HeadYaw * (1 - t);

          TARGET.lShoulderX = THREE.MathUtils.lerp(s1LShX, -0.82, t);
          TARGET.lShoulderZ = THREE.MathUtils.lerp(s1LShZ, latFlare + 0.12, t);
          TARGET.lElbowX = THREE.MathUtils.lerp(s1LElbX, -0.45, t);
          TARGET.rShoulderX = THREE.MathUtils.lerp(s1RShX, -0.82, t);
          TARGET.rShoulderZ = THREE.MathUtils.lerp(s1RShZ, -latFlare - 0.12, t);
          TARGET.rElbowX = THREE.MathUtils.lerp(s1RElbX, -0.42, t);

          TARGET.lHipX = THREE.MathUtils.lerp(s1LHipX, -0.95, t);
          TARGET.lHipZ = s1LHipZ * (1 - t);
          TARGET.lKneeX = THREE.MathUtils.lerp(s1LKneeX, 1.78, t);
          TARGET.rHipX = THREE.MathUtils.lerp(s1RHipX, -0.58, t);
          TARGET.rHipZ = s1RHipZ * (1 - t);
          TARGET.rKneeX = THREE.MathUtils.lerp(s1RKneeX, 1.18, t);
          ctx.blendLambda = 11;
        } else {
          // Stage 3: Heavy push off planted foot & finish upright
          const t = THREE.MathUtils.smoothstep((recP - 0.74) / 0.23, 0, 1);
          TARGET.rollPivotY = THREE.MathUtils.lerp(0.58, 0.94, t);
          TARGET.rollPivotX = 0.36 * (1 - t);
          TARGET.rollPivotYRot = 0;
          TARGET.rollPivotZ = 0;

          TARGET.spinePitch = 0.58 * (1 - t) + 0.02 * t;
          TARGET.headPitch = -0.44 * (1 - t);
          TARGET.lShoulderX = -0.82 * (1 - t);
          TARGET.rShoulderX = -0.82 * (1 - t);
          TARGET.lElbowX = -0.45 * (1 - t) - 0.22 * t;
          TARGET.rElbowX = -0.42 * (1 - t) - 0.19 * t;

          TARGET.lHipX = -0.95 * (1 - t) - 0.05 * t;
          TARGET.lHipY = 0.035 * t;
          TARGET.lHipZ = 0.022 * t;
          TARGET.lKneeX = 1.78 * (1 - t) + 0.1 * t;
          TARGET.rHipX = -0.58 * (1 - t) + 0.05 * t;
          TARGET.rHipY = -0.035 * t;
          TARGET.rHipZ = -0.022 * t;
          TARGET.rKneeX = 1.18 * (1 - t) + 0.07 * t;
          ctx.blendLambda = 14;
        }
      }
      return true;
    }

    default:
      return false;
  }
}

export function applyLandingImpactSpring(
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  ctx: AnimFrameContext
): void {
  const { state, dt, landingImpact, landingImpactSide } = input;

  // Trigger & advance 2nd-order spring-damper body-bash impact with elastic ground rebound bounce
  if (landingImpact > anim.prevLandingImpact + 0.03) {
    anim.landSpringVel += landingImpact * 21.0;
    anim.bagYVel -= landingImpact * 2.1;
    anim.bagPitchVel += landingImpact * 3.8;
    anim.bagZVel -= landingImpact * 0.48;
  }
  anim.prevLandingImpact = landingImpact;

  const landAcc = -132 * anim.landSpring - 8.2 * anim.landSpringVel;
  anim.landSpringVel += landAcc * dt;
  anim.landSpring = THREE.MathUtils.clamp(anim.landSpring + anim.landSpringVel * dt, -0.22, 1.38);
  if (Math.abs(anim.landSpring) < 0.002 && Math.abs(anim.landSpringVel) < 0.01 && landingImpact === 0) {
    anim.landSpring = 0;
    anim.landSpringVel = 0;
  }

  const landDip = anim.landSpring;
  if (
    Math.abs(landDip) > 0.003 &&
    state !== 'LAND_HARD' &&
    (ctx.footIkMode === 'STAND' || ctx.footIkMode === 'GAIT')
  ) {
    const isCrouchingState = state === 'CROUCH_IDLE' || state === 'CROUCH_WALK';
    const scale = isCrouchingState ? 0.32 : 1.0;
    const imp = landDip * scale;
    const posImp = Math.max(0, imp);
    TARGET.pelvisY -= imp * 0.24;
    TARGET.pelvisRoll += landingImpactSide * posImp * 0.12;
    TARGET.spinePitch += posImp * 0.36;
    TARGET.chestPitch += posImp * 0.2;
    TARGET.chestRoll -= landingImpactSide * posImp * 0.09;
    TARGET.headPitch -= posImp * 0.2;
    TARGET.lHipX -= posImp * 0.44;
    TARGET.lKneeX += posImp * 0.86;
    TARGET.rHipX -= posImp * 0.4;
    TARGET.rKneeX += posImp * 0.8;
    TARGET.lShoulderX -= posImp * 0.34;
    TARGET.lShoulderZ += posImp * 0.1;
    TARGET.rShoulderX -= posImp * 0.34;
    TARGET.rShoulderZ -= posImp * 0.1;
    TARGET.lElbowX -= posImp * 0.28;
    TARGET.rElbowX -= posImp * 0.28;
    ctx.blendLambda = Math.max(ctx.blendLambda, 24);
  }
}

export function applyDoorBargeOverlay(
  input: AnimPoseInput,
  ctx: AnimFrameContext
): void {
  const {
    doorBargeProgress = 0,
    doorBargeSide = -1,
    doorBargeStrength = 1,
  } = input;

  if (doorBargeProgress > 0 && doorBargeProgress < 1 && (ctx.footIkMode === 'STAND' || ctx.footIkMode === 'GAIT')) {
    const p = THREE.MathUtils.clamp(doorBargeProgress, 0, 1);
    const side = doorBargeSide;
    const str = THREE.MathUtils.clamp(doorBargeStrength, 0.6, 1.4);
    const crunch = Math.sin(THREE.MathUtils.clamp(p / 0.28, 0, 1) * Math.PI);
    const rebound =
      Math.sin(THREE.MathUtils.clamp((p - 0.16) / 0.56, 0, 1) * Math.PI) *
      (1 - THREE.MathUtils.smoothstep(p, 0.55, 1.0));

    TARGET.pelvisY -= (0.115 * crunch + 0.045 * rebound) * str;
    TARGET.pelvisYaw += -side * 0.24 * crunch + side * 0.14 * rebound;
    TARGET.pelvisRoll += -side * 0.1 * crunch + side * 0.08 * rebound;
    TARGET.spinePitch += (0.36 * crunch - 0.18 * rebound) * str;
    TARGET.chestYaw += -side * 0.42 * crunch + side * 0.2 * rebound;
    TARGET.chestRoll += side * 0.18 * crunch - side * 0.1 * rebound;
    TARGET.headPitch += 0.24 * crunch - 0.2 * rebound;
    TARGET.headYaw += side * 0.22 * crunch;

    if (side === 1) {
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -0.78, crunch * 0.92);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, -0.22, crunch * 0.85);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -1.62, crunch * 0.95);
      TARGET.rShoulderX += 0.42 * crunch - 0.32 * rebound;
      TARGET.rShoulderZ -= 0.42 * crunch + 0.22 * rebound;
      TARGET.rElbowX = Math.min(TARGET.rElbowX, -0.45 - 0.35 * crunch);
    } else {
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -0.78, crunch * 0.92);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, 0.22, crunch * 0.85);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -1.62, crunch * 0.95);
      TARGET.lShoulderX += 0.42 * crunch - 0.32 * rebound;
      TARGET.lShoulderZ += 0.42 * crunch + 0.22 * rebound;
      TARGET.lElbowX = Math.min(TARGET.lElbowX, -0.45 - 0.35 * crunch);
    }
    ctx.blendLambda = Math.max(ctx.blendLambda, 30);
  }
}

export function solveRagdollAndRollSurfaceContacts(
  joints: PlayerJoints,
  input: AnimPoseInput,
  ctx: AnimFrameContext
): void {
  const {
    state,
    physicsWorldY,
    rollJumpPrimed = false,
    ragdollOnGround,
    ragdollRecoverTime,
    ragdollRecoverDuration,
    sampleSurfaceHeight,
  } = input;

  // 3b) Post-FK ragdoll, dive & parkour-roll real surface contact solver (prevents underground & stair clipping)
  const isDiveAir = (state === 'JUMP' || state === 'FALL') && rollJumpPrimed;
  if (state === 'RAGDOLL_FALL' || (state === 'LAND_HARD' && ctx.footIkMode === 'NONE') || isDiveAir) {
    joints.root.updateMatrixWorld(true);
    let maxPenetration = -Infinity;
    const isStairAwareRollOrDive = state === 'LAND_HARD' || isDiveAir;
    const sampleRefY = isStairAwareRollOrDive ? physicsWorldY + 0.78 : physicsWorldY + 0.35;
    const floorRefY = sampleSurfaceHeight
      ? sampleSurfaceHeight(joints.root.position.x, joints.root.position.z, physicsWorldY + 0.35)
      : physicsWorldY;
    const maxStepLift = isStairAwareRollOrDive ? 0.95 : 0.45;
    for (let i = 0; i < RAGDOLL_CONTACT_PARTS.length; i++) {
      const [key, pad] = RAGDOLL_CONTACT_PARTS[i];
      if (state === 'LAND_HARD' && i >= 5) continue;
      joints[key].getWorldPosition(_lTargetWorld);
      let surfY = floorRefY;
      if (sampleSurfaceHeight) {
        const s = sampleSurfaceHeight(_lTargetWorld.x, _lTargetWorld.z, sampleRefY);
        if (s >= floorRefY - 0.45 && s <= floorRefY + maxStepLift) surfY = s;
      }
      const pen = surfY - (_lTargetWorld.y - pad);
      if (pen > maxPenetration) maxPenetration = pen;
    }

    const forceGroundSnap =
      state === 'RAGDOLL_FALL' &&
      ragdollOnGround &&
      ragdollRecoverTime / Math.max(0.5, ragdollRecoverDuration) < 0.44;
    if (maxPenetration > 0 || forceGroundSnap) {
      const appliedLift = isDiveAir
        ? Math.min(maxPenetration, 0.42)
        : state === 'LAND_HARD'
        ? Math.min(maxPenetration, 0.24)
        : maxPenetration;
      joints.rollPivot.position.y += appliedLift;
      joints.root.updateMatrixWorld(true);
    }
  }
}
