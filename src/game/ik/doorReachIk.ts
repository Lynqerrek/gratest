import * as THREE from 'three';
import type { AnimPoseInput, AnimRuntimeState } from '../animation/types';
import type { PlayerJoints } from '../playerModel';
import { applyTwoBoneArmIK } from './ikSolvers';
import type { DoorReachFrameContext } from './types';

const _doorArmPoleL = new THREE.Vector3(0.45, -0.58, -0.62);
const _doorArmPoleR = new THREE.Vector3(-0.45, -0.58, -0.62);
const _doorFkHandWorld = new THREE.Vector3();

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
