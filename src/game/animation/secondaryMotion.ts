import * as THREE from 'three';
import { PlayerJoints } from '../playerModel';
import { applyTwoBoneArmIK } from './ikSolvers';
import {
  _chestInvQ,
  _chestWorldPos,
  _chestWorldQ,
  AnimPoseInput,
  AnimRuntimeState,
  TARGET,
} from './types';

export interface DoorReachFrameContext {
  canReachDoor: boolean;
  doorReachActive: boolean;
}

const _doorArmPoleL = new THREE.Vector3(0.45, -0.58, -0.62);
const _doorArmPoleR = new THREE.Vector3(-0.45, -0.58, -0.62);
const _doorFkHandWorld = new THREE.Vector3();

const _bagGravLocal = new THREE.Vector3();
const _bagVelLocal = new THREE.Vector3();
const _bagAccLocal = new THREE.Vector3();

export function applyDoorReachPoseOverlay(
  anim: AnimRuntimeState,
  input: AnimPoseInput
): DoorReachFrameContext {
  const {
    state,
    dt,
    doorReach,
    doorBargeProgress = 0,
    punchProgress = 0,
  } = input;

  const canReachDoor =
    doorBargeProgress <= 0 &&
    anim.combatGuardBlend < 0.05 &&
    punchProgress <= 0 &&
    (state === 'IDLE' ||
      state === 'IDLE_QUIRK' ||
      state === 'WALK' ||
      state === 'RUN' ||
      state === 'SPRINT' ||
      state === 'TAP_SPRINT' ||
      state === 'EXHAUSTED' ||
      state === 'EXHAUSTED_WALK' ||
      state === 'CROUCH_IDLE' ||
      state === 'CROUCH_WALK');

  const doorReachActive = Boolean(canReachDoor && doorReach && doorReach.weight > 0.01);
  if (doorReachActive && doorReach) {
    if (anim.doorReachWeight < 0.03) {
      anim.doorReachSide = doorReach.side;
    }
    const weightRate = doorReach.weight > anim.doorReachWeight ? 6.8 : 8.2;
    anim.doorReachWeight = THREE.MathUtils.damp(anim.doorReachWeight, doorReach.weight, weightRate, dt);
    TARGET.spinePitch += 0.075 * anim.doorReachWeight;
    TARGET.chestYaw += -anim.doorReachSide * 0.14 * anim.doorReachWeight;
  } else {
    anim.doorReachWeight = THREE.MathUtils.damp(anim.doorReachWeight, 0, 8.2, dt);
    if (anim.doorReachWeight < 0.004) anim.doorReachWeight = 0;
  }

  return { canReachDoor, doorReachActive };
}

export function applyDoorReachArmIK(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  doorCtx: DoorReachFrameContext
): boolean {
  const { dt, doorReach } = input;
  const { canReachDoor, doorReachActive } = doorCtx;

  if (anim.doorReachWeight > 0.005 && canReachDoor) {
    joints.root.updateMatrixWorld(true);
    const isLeft = anim.doorReachSide === 1;
    const handJoint = isLeft ? joints.leftHand : joints.rightHand;
    handJoint.getWorldPosition(_doorFkHandWorld);
    if (!anim.doorHandInit) {
      anim.doorHandTarget.copy(_doorFkHandWorld);
      anim.doorHandInit = true;
    }
    if (doorReachActive && doorReach) {
      const followRate = THREE.MathUtils.lerp(
        10.5,
        24.0,
        THREE.MathUtils.clamp(anim.doorReachWeight, 0, 1)
      );
      anim.doorHandTarget.x = THREE.MathUtils.damp(anim.doorHandTarget.x, doorReach.targetX, followRate, dt);
      anim.doorHandTarget.y = THREE.MathUtils.damp(anim.doorHandTarget.y, doorReach.targetY, followRate, dt);
      anim.doorHandTarget.z = THREE.MathUtils.damp(anim.doorHandTarget.z, doorReach.targetZ, followRate, dt);
    } else {
      anim.doorHandTarget.x = THREE.MathUtils.damp(anim.doorHandTarget.x, _doorFkHandWorld.x, 12.0, dt);
      anim.doorHandTarget.y = THREE.MathUtils.damp(anim.doorHandTarget.y, _doorFkHandWorld.y, 12.0, dt);
      anim.doorHandTarget.z = THREE.MathUtils.damp(anim.doorHandTarget.z, _doorFkHandWorld.z, 12.0, dt);
    }
    applyTwoBoneArmIK(
      joints.chest,
      isLeft ? joints.leftShoulder : joints.rightShoulder,
      isLeft ? joints.leftElbow : joints.rightElbow,
      handJoint,
      anim.doorHandTarget,
      anim.doorReachSide,
      anim.doorReachWeight,
      -0.68,
      isLeft ? _doorArmPoleL : _doorArmPoleR
    );
    return true;
  }
  return false;
}

export function cleanupDoorReachState(
  anim: AnimRuntimeState,
  canReachDoor: boolean
): void {
  if (!canReachDoor || anim.doorReachWeight <= 0.005) {
    anim.doorHandInit = false;
    if (!canReachDoor) anim.doorReachWeight = 0;
  }
}

export function updateDuffelBagSpringPhysics(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput
): void {
  const {
    state,
    velX,
    velZ,
    verticalSpeed,
    yawRate,
    dt,
    updateDuffelPhysics,
  } = input;

  // 4) Real-Time Spring-Damper Duffel Bag + Crossbody Strap Physics (restrained at side D-rings, bounces vertically)
  if (updateDuffelPhysics) {
    joints.chest.updateMatrixWorld(true);
    joints.chest.getWorldQuaternion(_chestWorldQ);
    joints.chest.getWorldPosition(_chestWorldPos);
    _chestInvQ.copy(_chestWorldQ).invert();

    if (!anim.bagInit) {
      anim.prevVelX = velX;
      anim.prevVelY = verticalSpeed;
      anim.prevVelZ = velZ;
      anim.bagPrevChestY = _chestWorldPos.y;
      anim.bagInit = true;
    }

    const safeDt = Math.max(0.004, dt);
    const rawAccX = THREE.MathUtils.clamp((velX - anim.prevVelX) / safeDt, -26, 26);
    const rawAccY = THREE.MathUtils.clamp((verticalSpeed - anim.prevVelY) / safeDt, -28, 28);
    const rawAccZ = THREE.MathUtils.clamp((velZ - anim.prevVelZ) / safeDt, -26, 26);
    const chestBounceVel = THREE.MathUtils.clamp(
      (_chestWorldPos.y - anim.bagPrevChestY) / safeDt - verticalSpeed,
      -4,
      4
    );

    anim.prevVelX = velX;
    anim.prevVelY = verticalSpeed;
    anim.prevVelZ = velZ;
    anim.bagPrevChestY = _chestWorldPos.y;

    _bagGravLocal.set(0, -1, 0).applyQuaternion(_chestInvQ);
    _bagVelLocal.set(velX, verticalSpeed, velZ).applyQuaternion(_chestInvQ);
    _bagAccLocal.set(rawAccX, rawAccY, rawAccZ).applyQuaternion(_chestInvQ);

    const gaitFreq = Math.sin(anim.gaitPhase * 2);
    const gaitSwing = Math.sin(anim.gaitPhase);
    const moveFactor = THREE.MathUtils.clamp(Math.hypot(velX, velZ) / 6.2, 0, 1.15);
    const climbSwayBoost =
      state === 'CLIMB' || state === 'CLIMB_VAULT' ? Math.sin(anim.climbProgress * Math.PI) : 0;
    const mirSway = anim.climbMirror;

    const leanOut = Math.max(0, -_bagGravLocal.z);
    const sideGrav = _bagGravLocal.x;
    const airLift = state === 'JUMP' || state === 'FALL' ? 0.08 : 0;

    // Strap connects at BOTH side D-rings: roll & yaw stay tight, while Y bounces up/down and pitch tilts mildly
    const tgtPitch = THREE.MathUtils.clamp(
      _bagVelLocal.z * 0.038 +
        _bagAccLocal.z * 0.014 +
        leanOut * 0.24 -
        THREE.MathUtils.clamp(_bagVelLocal.y, -9, 6) * 0.03 +
        gaitFreq * 0.052 * moveFactor +
        climbSwayBoost * 0.11 +
        airLift,
      -0.22,
      0.36
    );
    const tgtRoll = THREE.MathUtils.clamp(
      -anim.turnLean * 0.1 -
        yawRate * 0.01 -
        _bagAccLocal.x * 0.01 +
        sideGrav * 0.16 -
        gaitSwing * 0.036 * moveFactor +
        climbSwayBoost * mirSway * 0.07,
      -0.15,
      0.15
    );
    const tgtYaw = THREE.MathUtils.clamp(
      anim.turnLean * 0.09 +
        yawRate * 0.012 -
        _bagVelLocal.x * 0.02 +
        sideGrav * 0.08 +
        gaitSwing * 0.032 * moveFactor -
        climbSwayBoost * mirSway * 0.06,
      -0.11,
      0.11
    );
    const tgtY = THREE.MathUtils.clamp(
      -_bagAccLocal.y * 0.0056 -
        chestBounceVel * 0.026 -
        THREE.MathUtils.clamp(_bagVelLocal.y, -11, 7) * 0.0085 +
        leanOut * -0.025 +
        Math.abs(gaitFreq) * 0.018 * moveFactor,
      -0.092,
      0.086
    );
    const tgtX = THREE.MathUtils.clamp(
      -anim.turnLean * 0.022 -
        yawRate * 0.0028 -
        _bagVelLocal.x * 0.006 +
        sideGrav * 0.03 +
        gaitSwing * 0.012 * moveFactor,
      -0.048,
      0.048
    );
    const tgtZ = THREE.MathUtils.clamp(
      -_bagVelLocal.z * 0.006 -
        _bagAccLocal.z * 0.002 -
        leanOut * 0.036 -
        Math.abs(gaitFreq) * 0.012 * moveFactor -
        airLift * 0.16,
      -0.092,
      0.008
    );

    const kPitch = 58;
    const cPitch = 6.6;
    const kTilt = 96;
    const cTilt = 11.4;
    const kPos = 48;
    const cPos = 5.6;

    const stepSpring = (val: number, vel: number, tgt: number, k: number, c: number): [number, number] => {
      const acc = k * (tgt - val) - c * vel;
      const nVel = vel + acc * dt;
      return [val + nVel * dt, nVel];
    };

    [anim.bagPitch, anim.bagPitchVel] = stepSpring(anim.bagPitch, anim.bagPitchVel, tgtPitch, kPitch, cPitch);
    [anim.bagRoll, anim.bagRollVel] = stepSpring(anim.bagRoll, anim.bagRollVel, tgtRoll, kTilt, cTilt);
    [anim.bagYaw, anim.bagYawVel] = stepSpring(anim.bagYaw, anim.bagYawVel, tgtYaw, kTilt, cTilt);
    [anim.bagY, anim.bagYVel] = stepSpring(anim.bagY, anim.bagYVel, tgtY, kPos, cPos);
    [anim.bagX, anim.bagXVel] = stepSpring(anim.bagX, anim.bagXVel, tgtX, kPos, cPos);
    [anim.bagZ, anim.bagZVel] = stepSpring(anim.bagZ, anim.bagZVel, tgtZ, kPos, cPos);

    updateDuffelPhysics(
      anim.bagPitch,
      anim.bagRoll,
      anim.bagYaw,
      anim.bagY,
      anim.bagX,
      anim.bagZ
    );
  }
}
