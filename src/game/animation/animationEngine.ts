import * as THREE from 'three';
import {
  _fwdVec,
  _lFootWorld,
  _lHipWorld,
  _rFootWorld,
  _rHipWorld,
  _sideVec,
  applyAirborneKickLegIK,
  applyClimbFootIK,
  applyClimbHandIK,
  applyCombatArmSpringIK,
  applyDoorReachArmIK,
  applyGroundedAndCombatFootIK,
  applyLadderLimbIK,
} from '../ik';
import { PlayerJoints } from '../playerModel';
import { MovementState } from '../types';
import { evaluateClimbStatePose, evaluateVaultStatePose } from './climbVaultAnim';
import { evaluateCombatOverlayPose } from './combatAnim';
import { evaluateLadderStatePose } from './ladderAnim';
import { evaluateLocomotionStatePose, updateLocomotionSmoothing } from './locomotionAnim';
import {
  applyDoorBargeOverlay,
  applyLandingImpactSpring,
  evaluateRagdollAndImpactStatePose,
  solveRagdollAndRollSurfaceContacts,
} from './ragdollAndImpactAnim';
import {
  applyDoorReachPoseOverlay,
  cleanupDoorReachState,
  updateDuffelBagSpringPhysics,
} from './secondaryMotion';
import {
  AnimPoseInput,
  AnimRuntimeState,
  resetFrameContext,
  resetTargets,
  TARGET,
} from './types';

function isActionState(s: MovementState): boolean {
  return (
    s === 'CROUCH_IDLE' ||
    s === 'CROUCH_WALK' ||
    s === 'LADDER_CLIMB' ||
    s === 'RAGDOLL_FALL' ||
    s === 'JUMP' ||
    s === 'FALL' ||
    s === 'EXHAUSTED' ||
    s === 'EXHAUSTED_WALK'
  );
}

function wrapPi(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function dampRot(
  e: THREE.Euler,
  x: number,
  y: number,
  z: number,
  lambda: number,
  dt: number
): void {
  e.set(
    THREE.MathUtils.damp(e.x, x, lambda, dt),
    THREE.MathUtils.damp(e.y, y, lambda, dt),
    THREE.MathUtils.damp(e.z, z, lambda, dt)
  );
}

export function updatePlayerAnimation(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput
): void {
  const {
    state,
    muscle,
    fat,
    dt,
    playerWorldY,
    ladder,
  } = input;

  if (state !== anim.lastState) {
    const prev = anim.lastState;
    if (prev === 'LAND_HARD' && state !== 'LAND_HARD') {
      joints.rollPivot.rotation.x = wrapPi(joints.rollPivot.rotation.x);
      joints.rollPivot.rotation.y = wrapPi(joints.rollPivot.rotation.y);
      joints.rollPivot.rotation.z = wrapPi(joints.rollPivot.rotation.z);
    }
    if (state === 'LAND_HARD') {
      anim.landRollStartPitch =
        prev === 'JUMP' || prev === 'FALL'
          ? THREE.MathUtils.clamp(joints.rollPivot.rotation.x, 0, 1.55)
          : 0;
    } else {
      anim.landRollStartPitch = 0;
    }
    let transDur = 0.24;
    if (
      state === 'JUMP_LAUNCH' ||
      state === 'LAND_HARD' ||
      state === 'SKID_TURN' ||
      state === 'WALL_SLAM'
    ) {
      transDur = state === 'WALL_SLAM' ? 0.05 : 0.08;
    } else if (prev === 'LAND_HARD') {
      transDur = 0.16;
    } else if (prev === 'JUMP' && state === 'FALL') {
      transDur = 0.12;
    } else if (state === 'CLIMB' || state === 'CLIMB_VAULT') {
      transDur = 0.09;
    } else if (
      (prev === 'JUMP' || prev === 'FALL') &&
      (state === 'WALK' || state === 'RUN' || state === 'SPRINT' || state === 'TAP_SPRINT')
    ) {
      transDur = 0.14;
    } else if ((prev === 'WALK' && state === 'RUN') || (prev === 'RUN' && state === 'WALK')) {
      transDur = 0.22;
    } else if (isActionState(state) || isActionState(prev)) {
      transDur = 0.26;
    }
    anim.transitionDuration = transDur;
    anim.transitionTimer = transDur;
    anim.stateTime = 0;
    anim.lastState = state;
    if (state !== 'RAGDOLL_FALL') {
      anim.ragInitialized = false;
      anim.ragLandImpactRecorded = false;
      anim.ragBounceInit = false;
      anim.ragSlapFired = false;
      anim.ragImpactY = 0;
      anim.ragImpactVelY = 0;
      anim.ragSlapAmt = 0;
    }
  } else {
    anim.stateTime += dt;
  }
  if (anim.transitionTimer > 0) {
    anim.transitionTimer = Math.max(0, anim.transitionTimer - dt);
  }
  anim.idleTime += dt;
  anim.ladderSlideBlend = THREE.MathUtils.damp(
    anim.ladderSlideBlend,
    state === 'LADDER_CLIMB' && ladder?.sliding ? 1 : 0,
    12,
    dt
  );
  if (anim.ladderSlideBlend < 0.004) anim.ladderSlideBlend = 0;

  resetTargets();

  const muscleFactor = muscle / 100;
  const fatFactor = fat / 100;
  const latFlare = 0.048 + muscleFactor * 0.155 + fatFactor * 0.21;
  TARGET.lShoulderZ = latFlare;
  TARGET.rShoulderZ = -latFlare;

  const ctx = resetFrameContext(muscleFactor, fatFactor, latFlare);

  updateLocomotionSmoothing(joints, anim, input, ctx);

  if (!evaluateLocomotionStatePose(anim, input, ctx)) {
    if (state === 'LADDER_CLIMB') {
      evaluateLadderStatePose(anim, input, ctx);
    } else if (state === 'CLIMB') {
      evaluateClimbStatePose(anim, ctx);
    } else if (state === 'CLIMB_VAULT') {
      evaluateVaultStatePose(anim, ctx);
    } else {
      evaluateRagdollAndImpactStatePose(joints, anim, input, ctx);
    }
  }

  applyLandingImpactSpring(anim, input, ctx);
  applyDoorBargeOverlay(input, ctx);
  const combatCtx = evaluateCombatOverlayPose(joints, anim, input, ctx);
  const doorCtx = applyDoorReachPoseOverlay(anim, input);

  // GTA 5-style smooth cross-fade envelope between animation states (keep climb sway responsive!)
  let effLambda = ctx.blendLambda;
  if (anim.transitionTimer > 0) {
    const transProg = 1 - anim.transitionTimer / Math.max(0.01, anim.transitionDuration);
    const ease = transProg * transProg * (3 - 2 * transProg);
    const minCrossLambda =
      combatCtx.hasActiveStrike ? 26.0 : state === 'CLIMB_VAULT' ? 24.0 : state === 'CLIMB' ? 14.0 : 6.8;
    effLambda = THREE.MathUtils.lerp(Math.min(ctx.blendLambda, minCrossLambda), ctx.blendLambda, ease);
  }

  anim.basePelvisY = THREE.MathUtils.damp(anim.basePelvisY, TARGET.pelvisY, effLambda, dt);
  if (ctx.footIkMode === 'NONE') {
    anim.pelvisIkDrop = THREE.MathUtils.damp(anim.pelvisIkDrop, 0, 10, dt);
    anim.lFootIkBlend = THREE.MathUtils.damp(anim.lFootIkBlend, 0, 10, dt);
    anim.rFootIkBlend = THREE.MathUtils.damp(anim.rFootIkBlend, 0, 10, dt);
    // Clear stale surface/target heights & world stance pins whenever foot IK is inactive
    anim.ikInitialized = false;
    anim.rootPosInit = false;
    anim.lPinValid = false;
    anim.rPinValid = false;
    anim.lWasSwinging = false;
    anim.rWasSwinging = false;
  }

  joints.pelvis.position.x = THREE.MathUtils.damp(joints.pelvis.position.x, TARGET.pelvisX, effLambda, dt);
  joints.pelvis.position.y = anim.basePelvisY + anim.pelvisIkDrop;
  joints.pelvis.position.z = 0;
  joints.rollPivot.position.x = 0;
  joints.rollPivot.position.y = ctx.useDirectRagdollHeight
    ? TARGET.rollPivotY
    : THREE.MathUtils.damp(joints.rollPivot.position.y, TARGET.rollPivotY, effLambda, dt);
  joints.rollPivot.position.z = 0;

  if (ctx.useDirectRagdollOrientation) {
    joints.rollPivot.rotation.set(TARGET.rollPivotX, TARGET.rollPivotYRot, TARGET.rollPivotZ);
  } else {
    joints.rollPivot.rotation.x = THREE.MathUtils.damp(joints.rollPivot.rotation.x, TARGET.rollPivotX, effLambda, dt);
    joints.rollPivot.rotation.y = THREE.MathUtils.damp(joints.rollPivot.rotation.y, TARGET.rollPivotYRot, effLambda, dt);
    joints.rollPivot.rotation.z = THREE.MathUtils.damp(joints.rollPivot.rotation.z, TARGET.rollPivotZ, effLambda, dt);
  }

  joints.pelvis.rotation.y = THREE.MathUtils.damp(joints.pelvis.rotation.y, TARGET.pelvisYaw, effLambda, dt);
  joints.pelvis.rotation.x = THREE.MathUtils.damp(joints.pelvis.rotation.x, TARGET.pelvisPitch, effLambda, dt);
  joints.pelvis.rotation.z = THREE.MathUtils.damp(joints.pelvis.rotation.z, TARGET.pelvisRoll, effLambda, dt);

  joints.spine.rotation.x = THREE.MathUtils.damp(joints.spine.rotation.x, TARGET.spinePitch, effLambda, dt);
  joints.spine.rotation.y = THREE.MathUtils.damp(joints.spine.rotation.y, TARGET.spineYaw, effLambda, dt);
  joints.spine.rotation.z = THREE.MathUtils.damp(joints.spine.rotation.z, 0, effLambda, dt);
  joints.chest.rotation.x = THREE.MathUtils.damp(joints.chest.rotation.x, TARGET.chestPitch, effLambda, dt);
  joints.chest.rotation.y = THREE.MathUtils.damp(joints.chest.rotation.y, TARGET.chestYaw, effLambda, dt);
  joints.chest.rotation.z = THREE.MathUtils.damp(joints.chest.rotation.z, TARGET.chestRoll, effLambda, dt);

  joints.neck.rotation.x = THREE.MathUtils.damp(joints.neck.rotation.x, 0, effLambda, dt);
  joints.neck.rotation.y = THREE.MathUtils.damp(joints.neck.rotation.y, 0, effLambda, dt);
  joints.neck.rotation.z = THREE.MathUtils.damp(joints.neck.rotation.z, 0, effLambda, dt);

  joints.head.rotation.x = THREE.MathUtils.damp(joints.head.rotation.x, TARGET.headPitch, effLambda, dt);
  joints.head.rotation.y = THREE.MathUtils.damp(joints.head.rotation.y, TARGET.headYaw, effLambda, dt);
  joints.head.rotation.z = THREE.MathUtils.damp(joints.head.rotation.z, 0, effLambda, dt);

  dampRot(joints.leftShoulder.rotation, TARGET.lShoulderX, 0, TARGET.lShoulderZ, effLambda, dt);
  dampRot(joints.leftElbow.rotation, TARGET.lElbowX, 0, 0, effLambda, dt);
  dampRot(joints.leftHand.rotation, TARGET.lHandX, 0, 0, effLambda, dt);

  dampRot(joints.rightShoulder.rotation, TARGET.rShoulderX, 0, TARGET.rShoulderZ, effLambda, dt);
  dampRot(joints.rightElbow.rotation, TARGET.rElbowX, 0, 0, effLambda, dt);
  dampRot(joints.rightHand.rotation, TARGET.rHandX, 0, 0, effLambda, dt);

  anim.fkLHipX = THREE.MathUtils.damp(anim.fkLHipX, TARGET.lHipX, effLambda, dt);
  anim.fkLHipY = THREE.MathUtils.damp(anim.fkLHipY, TARGET.lHipY, effLambda, dt);
  anim.fkLHipZ = THREE.MathUtils.damp(anim.fkLHipZ, TARGET.lHipZ, effLambda, dt);
  anim.fkLKneeX = THREE.MathUtils.damp(anim.fkLKneeX, TARGET.lKneeX, effLambda, dt);
  anim.fkLFootX = THREE.MathUtils.damp(anim.fkLFootX, TARGET.lFootX, effLambda, dt);
  anim.fkRHipX = THREE.MathUtils.damp(anim.fkRHipX, TARGET.rHipX, effLambda, dt);
  anim.fkRHipY = THREE.MathUtils.damp(anim.fkRHipY, TARGET.rHipY, effLambda, dt);
  anim.fkRHipZ = THREE.MathUtils.damp(anim.fkRHipZ, TARGET.rHipZ, effLambda, dt);
  anim.fkRKneeX = THREE.MathUtils.damp(anim.fkRKneeX, TARGET.rKneeX, effLambda, dt);
  anim.fkRFootX = THREE.MathUtils.damp(anim.fkRFootX, TARGET.rFootX, effLambda, dt);

  joints.leftHip.rotation.set(anim.fkLHipX, anim.fkLHipY, anim.fkLHipZ);
  joints.leftKnee.rotation.set(anim.fkLKneeX, 0, 0);
  joints.leftFoot.rotation.set(anim.fkLFootX, 0, 0);

  joints.rightHip.rotation.set(anim.fkRHipX, anim.fkRHipY, anim.fkRHipZ);
  joints.rightKnee.rotation.set(anim.fkRKneeX, 0, 0);
  joints.rightFoot.rotation.set(anim.fkRFootX, 0, 0);

  // 1) Precision 4-Limb Rung Grabbing IK on Ladder
  if (applyLadderLimbIK(joints, anim, input)) {
    return;
  }

  // 2) Zero-Clip 2-Bone Analytical Leg & Foot Placement + Stair-Aware Foot Kinetics Gait Solver
  if (ctx.footIkMode !== 'NONE' || combatCtx.isAirborneKickState) {
    joints.root.updateMatrixWorld(true);
    joints.leftHip.getWorldPosition(_lHipWorld);
    joints.rightHip.getWorldPosition(_rHipWorld);
    joints.leftFoot.getWorldPosition(_lFootWorld);
    joints.rightFoot.getWorldPosition(_rFootWorld);

    const wasIkInit = anim.ikInitialized;
    if (!anim.ikInitialized) {
      anim.lFootSurfaceY = playerWorldY;
      anim.rFootSurfaceY = playerWorldY;
      anim.lFootTargetY = _lFootWorld.y;
      anim.rFootTargetY = _rFootWorld.y;
      anim.lFootTargetX = _lFootWorld.x;
      anim.lFootTargetZ = _lFootWorld.z;
      anim.rFootTargetX = _rFootWorld.x;
      anim.rFootTargetZ = _rFootWorld.z;
      anim.lInSwing = false;
      anim.rInSwing = false;
      anim.lSwingStartSurfY = playerWorldY;
      anim.rSwingStartSurfY = playerWorldY;
      anim.lStanceLockSurfY = playerWorldY;
      anim.rStanceLockSurfY = playerWorldY;
      anim.ikInitialized = true;
    }

    _fwdVec.set(0, 0, 1).applyQuaternion(joints.root.quaternion);
    _sideVec.set(1, 0, 0).applyQuaternion(joints.root.quaternion);

    if (ctx.footIkMode === 'STAND' || ctx.footIkMode === 'GAIT') {
      applyGroundedAndCombatFootIK(joints, anim, input, ctx, combatCtx, wasIkInit);
    } else if (ctx.footIkMode === 'CLIMB_LOW' || ctx.footIkMode === 'CLIMB_TALL') {
      applyClimbFootIK(joints, anim, ctx.footIkMode);
    } else if (combatCtx.isAirborneKickState) {
      applyAirborneKickLegIK(joints, anim, input, combatCtx);
    }
  }

  // 3) Procedural 2-Bone Analytical Hand-Grabbing IK on Tall Ledge / Fence Top + Door Reach + Spring Combat Guard/Strike
  if (applyClimbHandIK(joints, anim, state, ctx)) {
    // Climb / Vault hand IK applied
  } else if (applyDoorReachArmIK(joints, anim, input, doorCtx)) {
    // Door reach arm IK applied
  } else if (combatCtx.guardW > 0.004 && combatCtx.canCombatOverlay) {
    applyCombatArmSpringIK(joints, anim, input, ctx, combatCtx);
  }
  cleanupDoorReachState(anim, doorCtx.canReachDoor);

  solveRagdollAndRollSurfaceContacts(joints, input, ctx);
  updateDuffelBagSpringPhysics(joints, anim, input);
}
