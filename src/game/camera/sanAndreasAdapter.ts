import * as THREE from 'three';
import { CombatEngine } from '../combat';
import { MovementEngine } from '../movement';
import { PhysicsEngine } from '../physics';
import { AnimRuntimeState } from '../animation';
import { ActiveHumanoidRagdoll, RagdollEngine } from '../ragdoll';
import { ControllerSettings } from '../types';
import { CameraCollisionHit, RockstarCameraInput } from './rockstarCamera';

export interface SanAndreasCameraBridgeState {
  dt: number;
  nowSec: number;
  movement: MovementEngine;
  combat: CombatEngine;
  ragdollEngine: RagdollEngine;
  playerRagdoll: ActiveHumanoidRagdoll;
  animRuntime: AnimRuntimeState;
  physics: PhysicsEngine;
  settings: ControllerSettings;
  lookBehind: boolean;
}

const sweepCache = new WeakMap<
  PhysicsEngine,
  (from: THREE.Vector3, to: THREE.Vector3, radius: number, out: CameraCollisionHit) => void
>();

function getCachedSweepFn(physics: PhysicsEngine) {
  let fn = sweepCache.get(physics);
  if (!fn) {
    fn = (from: THREE.Vector3, to: THREE.Vector3, radius: number, out: CameraCollisionHit) => {
      physics.sweepCameraObstacle(from, to, radius, out);
    };
    sweepCache.set(physics, fn);
  }
  return fn;
}

let _cameraInput: RockstarCameraInput | null = null;

/**
 * Thin game-specific adapter that feeds San Andreas movement, combat, ragdoll,
 * and physics queries into the standalone RockstarCameraRig.
 */
export function buildSanAndreasCameraInput(
  s: SanAndreasCameraBridgeState
): RockstarCameraInput {
  const {
    dt,
    nowSec,
    movement,
    combat,
    ragdollEngine,
    playerRagdoll,
    animRuntime,
    physics,
    settings,
    lookBehind,
  } = s;

  const ragActive = ragdollEngine.playerState.active;
  const climbKind =
    movement.climbTimer <= 0
      ? 'none'
      : movement.climbMode === 'VAULT' || movement.climbMode === 'VAULT_LOW'
      ? 'vault'
      : 'ledge';

  const rollProgress =
    movement.state === 'LAND_HARD'
      ? THREE.MathUtils.clamp(
          1 - movement.landHardTimer / Math.max(0.01, movement.landHardDuration),
          0,
          1
        )
      : 0;

  const rollBankSign: -1 | 0 | 1 =
    movement.state === 'LAND_HARD'
      ? movement.landRollKind === 'COMBAT_LEFT'
        ? -1
        : movement.landRollKind === 'COMBAT_RIGHT'
        ? 1
        : 0
      : 0;

  const ragGetUpProgress =
    ragActive && playerRagdoll.mode === 'GET_UP' ? playerRagdoll.getGetUpProgress() : null;
  const ragRecCrouched = ragActive ? playerRagdoll.isGetUpLowRoof() : false;
  const lockedTargetWorld = combat.getCombatTargetWorld();
  const sweepFn = getCachedSweepFn(physics);

  if (!_cameraInput) {
    _cameraInput = {
      dt,
      nowSec,
      targetPos: movement.pos,
      targetVel: movement.vel,
      targetYaw: movement.currentRotation,
      targetYawRate: movement.lastYawRate,
      visualStepOffsetY: movement.visualStepOffsetY,
      cameraDistance: settings.cameraDistance,
      autoCenterCamera: settings.autoCenterCamera,
      lookBehind,
      hasActiveMoveInput: movement.hasActiveMoveInput,
      grounded: movement.grounded,
      crouching: movement.crouching,
      gaitPhase: animRuntime.gaitPhase,
      sprintMeter: movement.sprintMeter,
      climbKind,
      climbProgress: animRuntime.climbProgress,
      ladderActive: Boolean(movement.activeLadder),
      ladderSliding: movement.ladderSliding,
      rollProgress,
      rollBankSign,
      ragdollActive: ragActive,
      ragdollOnGround: ragdollEngine.playerState.onGround,
      ragdollGetUpProgress: ragGetUpProgress,
      ragdollRecoveryCrouched: ragRecCrouched,
      combatGuardActive: combat.attackModeActive,
      combatAttackActive: combat.punchTimer > 0,
      combatFovKick: combat.camFovKick,
      combatRollRecoil: combat.camPunchRoll,
      lockedTargetWorld,
      sweepObstacle: sweepFn,
    };
    return _cameraInput;
  }

  _cameraInput.dt = dt;
  _cameraInput.nowSec = nowSec;
  _cameraInput.targetPos = movement.pos;
  _cameraInput.targetVel = movement.vel;
  _cameraInput.targetYaw = movement.currentRotation;
  _cameraInput.targetYawRate = movement.lastYawRate;
  _cameraInput.visualStepOffsetY = movement.visualStepOffsetY;
  _cameraInput.cameraDistance = settings.cameraDistance;
  _cameraInput.autoCenterCamera = settings.autoCenterCamera;
  _cameraInput.lookBehind = lookBehind;
  _cameraInput.hasActiveMoveInput = movement.hasActiveMoveInput;
  _cameraInput.grounded = movement.grounded;
  _cameraInput.crouching = movement.crouching;
  _cameraInput.gaitPhase = animRuntime.gaitPhase;
  _cameraInput.sprintMeter = movement.sprintMeter;
  _cameraInput.climbKind = climbKind;
  _cameraInput.climbProgress = animRuntime.climbProgress;
  _cameraInput.ladderActive = Boolean(movement.activeLadder);
  _cameraInput.ladderSliding = movement.ladderSliding;
  _cameraInput.rollProgress = rollProgress;
  _cameraInput.rollBankSign = rollBankSign;
  _cameraInput.ragdollActive = ragActive;
  _cameraInput.ragdollOnGround = ragdollEngine.playerState.onGround;
  _cameraInput.ragdollGetUpProgress = ragGetUpProgress;
  _cameraInput.ragdollRecoveryCrouched = ragRecCrouched;
  _cameraInput.combatGuardActive = combat.attackModeActive;
  _cameraInput.combatAttackActive = combat.punchTimer > 0;
  _cameraInput.combatFovKick = combat.camFovKick;
  _cameraInput.combatRollRecoil = combat.camPunchRoll;
  _cameraInput.lockedTargetWorld = lockedTargetWorld;
  _cameraInput.sweepObstacle = sweepFn;
  return _cameraInput;
}
