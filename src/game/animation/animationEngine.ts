import * as THREE from 'three';
import { PlayerJoints } from '../playerModel';
import { MovementState } from '../types';
import {
  applyClimbFootIK,
  applyClimbHandIK,
  evaluateClimbStatePose,
  evaluateVaultStatePose,
} from './climbVaultAnim';
import {
  applyAirborneKickLegIK,
  applyCombatArmSpringIK,
  evaluateCombatOverlayPose,
} from './combatAnim';
import { applyGroundedAndCombatFootIK } from './footPlacementIk';
import { applyLadderLimbIK, evaluateLadderStatePose } from './ladderAnim';
import { evaluateLocomotionStatePose, updateLocomotionSmoothing } from './locomotionAnim';
import {
  applyDoorBargeOverlay,
  applyLandingImpactSpring,
  evaluateRagdollAndImpactStatePose,
  solveRagdollAndRollSurfaceContacts,
} from './ragdollAndImpactAnim';
import {
  applyDoorReachArmIK,
  applyDoorReachPoseOverlay,
  cleanupDoorReachState,
  updateDuffelBagSpringPhysics,
} from './secondaryMotion';
import {
  _fwdVec,
  _lFootWorld,
  _lHipWorld,
  _rFootWorld,
  _rHipWorld,
  _sideVec,
  AnimPoseInput,
  AnimRuntimeState,
  resetFrameContext,
  resetTargets,
  TARGET,
} from './types';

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
    const isAction = (s: MovementState) =>
      s === 'CROUCH_IDLE' ||
      s === 'CROUCH_WALK' ||
      s === 'LADDER_CLIMB' ||
      s === 'RAGDOLL_FALL' ||
      s === 'JUMP' ||
      s === 'FALL' ||
      s === 'EXHAUSTED' ||
      s === 'EXHAUSTED_WALK';
    if (prev === 'LAND_HARD' && state !== 'LAND_HARD') {
      const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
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
    } else if (isAction(state) || isAction(prev)) {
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

  const d = (cur: number, tgt: number) => THREE.MathUtils.damp(cur, tgt, effLambda, dt);

  anim.basePelvisY = d(anim.basePelvisY, TARGET.pelvisY);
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

  joints.pelvis.position.x = d(joints.pelvis.position.x, TARGET.pelvisX);
  joints.pelvis.position.y = anim.basePelvisY + anim.pelvisIkDrop;
  joints.pelvis.position.z = 0;
  joints.rollPivot.position.x = 0;
  joints.rollPivot.position.y = ctx.useDirectRagdollHeight
    ? TARGET.rollPivotY
    : d(joints.rollPivot.position.y, TARGET.rollPivotY);
  joints.rollPivot.position.z = 0;

  if (ctx.useDirectRagdollOrientation) {
    joints.rollPivot.rotation.set(TARGET.rollPivotX, TARGET.rollPivotYRot, TARGET.rollPivotZ);
  } else {
    joints.rollPivot.rotation.x = d(joints.rollPivot.rotation.x, TARGET.rollPivotX);
    joints.rollPivot.rotation.y = d(joints.rollPivot.rotation.y, TARGET.rollPivotYRot);
    joints.rollPivot.rotation.z = d(joints.rollPivot.rotation.z, TARGET.rollPivotZ);
  }

  joints.pelvis.rotation.y = d(joints.pelvis.rotation.y, TARGET.pelvisYaw);
  joints.pelvis.rotation.x = d(joints.pelvis.rotation.x, TARGET.pelvisPitch);
  joints.pelvis.rotation.z = d(joints.pelvis.rotation.z, TARGET.pelvisRoll);

  joints.spine.rotation.x = d(joints.spine.rotation.x, TARGET.spinePitch);
  joints.spine.rotation.y = d(joints.spine.rotation.y, TARGET.spineYaw);
  joints.spine.rotation.z = d(joints.spine.rotation.z, 0);
  joints.chest.rotation.x = d(joints.chest.rotation.x, TARGET.chestPitch);
  joints.chest.rotation.y = d(joints.chest.rotation.y, TARGET.chestYaw);
  joints.chest.rotation.z = d(joints.chest.rotation.z, TARGET.chestRoll);

  joints.neck.rotation.x = d(joints.neck.rotation.x, 0);
  joints.neck.rotation.y = d(joints.neck.rotation.y, 0);
  joints.neck.rotation.z = d(joints.neck.rotation.z, 0);

  joints.head.rotation.x = d(joints.head.rotation.x, TARGET.headPitch);
  joints.head.rotation.y = d(joints.head.rotation.y, TARGET.headYaw);
  joints.head.rotation.z = d(joints.head.rotation.z, 0);

  const dampRot = (e: THREE.Euler, x: number, y = 0, z = 0) => e.set(d(e.x, x), d(e.y, y), d(e.z, z));
  dampRot(joints.leftShoulder.rotation, TARGET.lShoulderX, 0, TARGET.lShoulderZ);
  dampRot(joints.leftElbow.rotation, TARGET.lElbowX);
  dampRot(joints.leftHand.rotation, TARGET.lHandX);

  dampRot(joints.rightShoulder.rotation, TARGET.rShoulderX, 0, TARGET.rShoulderZ);
  dampRot(joints.rightElbow.rotation, TARGET.rElbowX);
  dampRot(joints.rightHand.rotation, TARGET.rHandX);

  anim.fkLHipX = d(anim.fkLHipX, TARGET.lHipX);
  anim.fkLHipY = d(anim.fkLHipY, TARGET.lHipY);
  anim.fkLHipZ = d(anim.fkLHipZ, TARGET.lHipZ);
  anim.fkLKneeX = d(anim.fkLKneeX, TARGET.lKneeX);
  anim.fkLFootX = d(anim.fkLFootX, TARGET.lFootX);
  anim.fkRHipX = d(anim.fkRHipX, TARGET.rHipX);
  anim.fkRHipY = d(anim.fkRHipY, TARGET.rHipY);
  anim.fkRHipZ = d(anim.fkRHipZ, TARGET.rHipZ);
  anim.fkRKneeX = d(anim.fkRKneeX, TARGET.rKneeX);
  anim.fkRFootX = d(anim.fkRFootX, TARGET.rFootX);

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
