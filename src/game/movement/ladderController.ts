import * as THREE from 'three';
import { CombatEngine } from '../combat';
import { normalizeAngle, PHYSICS_CONSTANTS, PhysicsEngine, shortestAngleDiff } from '../physics';
import { getPhysiqueModifiers } from '../physique';
import { LadderPoseInfo } from '../animation';
import { ActiveHumanoidRagdoll, RagdollEngine } from '../ragdoll';
import { ControllerSettings, HitBodyPartPoints, LadderVolume, MovementState } from '../types';
import { StaminaSprintController } from './staminaSprint';
import { LADDER_JUMP_STAMINA_COST, MovementRuntimeState, MovementStepContext } from './types';

const { STEP_UP_MAX_AIR, PLAYER_SPRINT_THRESHOLD } = PHYSICS_CONSTANTS;

const _ragPelvisTmp = new THREE.Vector3();
const _ragPartsTmp: HitBodyPartPoints = {
  HEAD: new THREE.Vector3(),
  CHEST: new THREE.Vector3(),
  STOMACH: new THREE.Vector3(),
  L_ARM: new THREE.Vector3(),
  R_ARM: new THREE.Vector3(),
  L_LEG: new THREE.Vector3(),
  R_LEG: new THREE.Vector3(),
};
const _ragProbesTmp: THREE.Vector3[] = [
  _ragPelvisTmp,
  _ragPartsTmp.CHEST,
  _ragPartsTmp.HEAD,
  _ragPartsTmp.L_ARM,
  _ragPartsTmp.R_ARM,
];

/**
 * Handles watchtower ladder proximity checks, Space-to-mount (bottom/mid/top deck),
 * mid-air ladder catch & arrest sag/rebound, climbing/sliding, stamina recovery on idle rungs,
 * and ladder jump/drop/exit transitions.
 */
export class LadderController {
  private readonly staminaSprint: StaminaSprintController;

  private readonly ladderPoseTmp: LadderPoseInfo = {
    rungX: 0,
    rungZ: 0,
    outX: 0,
    outZ: 0,
    railHalfWidth: 0,
    baseY: 0,
    topY: 0,
    rungYs: [],
    exitProgress: 0,
    mountBlend: 1,
    isTopMount: undefined,
    airCatchProgress: undefined,
    airCatchSide: undefined,
    airCatchSeverity: undefined,
    airCatchEndY: undefined,
    sliding: false,
  };
  private readonly ladderStaminaParamsTmp = {
    climbDir: 0,
    staminaDrainMult: 1,
    infiniteStamina: false,
    dt: 0,
  };

  constructor(staminaSprint: StaminaSprintController) {
    this.staminaSprint = staminaSprint;
  }

  public buildLadderPoseInfo(state: MovementRuntimeState): LadderPoseInfo | null {
    if (!state.activeLadder) return null;
    const mountProg =
      state.ladderMountTimer > 0
        ? THREE.MathUtils.clamp(1 - state.ladderMountTimer / state.ladderMountDuration, 0, 1)
        : 1;
    const out = this.ladderPoseTmp;
    out.rungX = state.activeLadder.rungX;
    out.rungZ = state.activeLadder.rungZ;
    out.outX = state.activeLadder.outX;
    out.outZ = state.activeLadder.outZ;
    out.railHalfWidth = state.activeLadder.railHalfWidth;
    out.baseY = state.activeLadder.baseY;
    out.topY = state.activeLadder.topY;
    out.rungYs = state.activeLadder.rungYs;
    out.exitProgress =
      state.ladderExitTimer > 0
        ? THREE.MathUtils.clamp(1 - state.ladderExitTimer / state.ladderExitDuration, 0, 1)
        : 0;
    out.mountBlend = state.ladderMountTimer > 0 ? THREE.MathUtils.clamp(mountProg, 0, 1) : 1;
    out.isTopMount = state.ladderMountTimer > 0 && state.ladderTopMount ? true : undefined;
    out.airCatchProgress =
      state.ladderAirCatch && state.ladderMountTimer > 0 ? mountProg : undefined;
    out.airCatchSide = state.ladderAirCatch ? state.ladderAirCatchSide : undefined;
    out.airCatchSeverity = state.ladderAirCatch
      ? THREE.MathUtils.clamp(0.42 + Math.max(0, -state.ladderAirCatchEntryVelY) * 0.06, 0.42, 1)
      : undefined;
    out.airCatchEndY = state.ladderAirCatch ? state.ladderMountEndPos.y : undefined;
    out.sliding = state.ladderSliding;
    return out;
  }

  public isNearAnyLadder(state: MovementRuntimeState, physics: PhysicsEngine): boolean {
    const ladders = physics.world.ladders;
    if (!ladders || ladders.length === 0) return false;
    const fwdX = Math.sin(state.currentRotation);
    const fwdZ = Math.cos(state.currentRotation);
    for (const ladder of ladders) {
      if (state.pos.y < ladder.baseY + 0.3 || state.pos.y > ladder.topY + 0.15) continue;
      const dx = state.pos.x - ladder.rungX;
      const dz = state.pos.z - ladder.rungZ;
      const outDist = dx * ladder.outX + dz * ladder.outZ;
      const latDist = Math.abs(dx * -ladder.outZ + dz * ladder.outX);
      const facingLadderDot = fwdX * -ladder.outX + fwdZ * -ladder.outZ;
      if (outDist >= -0.15 && outDist <= 0.95 && latDist <= 0.55 && facingLadderDot > 0.05) {
        return true;
      }
    }
    return false;
  }

  private startAirCatchLadder(
    state: MovementRuntimeState,
    ladder: LadderVolume,
    latSigned: number,
    settings: ControllerSettings,
    onCameraImpactVel: (delta: number) => void
  ): void {
    const downwardSpeed = Math.max(0, -state.vel.y);
    const catchStartY = THREE.MathUtils.clamp(state.pos.y, ladder.baseY + 0.02, ladder.topY - 0.26);

    const climbMult = getPhysiqueModifiers(settings.muscle, settings.fat).climbSpeedMult;
    const catchDuration =
      downwardSpeed < 3.4
        ? THREE.MathUtils.lerp(0.76, 0.88, downwardSpeed / 3.4)
        : THREE.MathUtils.clamp(0.88 + (downwardSpeed - 3.4) * 0.025, 0.88, 1.06);
    const sagDist =
      downwardSpeed < 3.4
        ? THREE.MathUtils.lerp(0.14, 0.24, downwardSpeed / 3.4)
        : THREE.MathUtils.clamp(0.24 + (downwardSpeed - 3.4) * 0.03, 0.24, 0.46);
    const peakSagY = Math.max(ladder.baseY, catchStartY - sagDist);
    const pullUpBack = Math.min(0.20, (catchStartY - peakSagY) * 0.52);
    const settledEndY = THREE.MathUtils.clamp(
      peakSagY + pullUpBack,
      ladder.baseY,
      ladder.topY - 0.26
    );

    state.activeLadder = ladder;
    state.ladderAirCatch = true;
    state.ladderTopMount = false;
    state.ladderAirCatchEntryVelY = state.vel.y;
    state.ladderAirCatchPeakSagY = peakSagY;
    state.ladderAirCatchSide =
      Math.abs(latSigned) > 0.04
        ? latSigned >= 0
          ? 1
          : -1
        : ++state.climbCounter % 2 === 0
        ? 1
        : -1;
    state.ladderMountDuration = catchDuration;
    state.ladderMountTimer = catchDuration;
    state.ladderMountStartPos.set(state.pos.x, catchStartY, state.pos.z);
    state.ladderMountEndPos.set(
      ladder.rungX + ladder.outX * 0.34,
      settledEndY,
      ladder.rungZ + ladder.outZ * 0.34
    );
    state.ladderExitTimer = 0;
    state.ladderClimbSpeed = 0;
    state.ladderDropQueued = false;
    state.crouching = false;
    state.crouchWanted = false;
    state.vel.set(0, 0, 0);
    state.grounded = false;
    state.jumpedIntoAir = false;
    state.airborneTime = 0;
    state.visualStepOffsetY = 0;
    state.moveBlendRatio = 0;
    onCameraImpactVel(
      -THREE.MathUtils.clamp(
        (0.95 + downwardSpeed * 0.28) / Math.max(0.75, climbMult),
        0.95,
        4.1
      )
    );
  }

  public tryAutoGrabLadderInAir(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    settings: ControllerSettings,
    onCameraImpactVel: (delta: number) => void,
    floorY?: number
  ): LadderVolume | null {
    if (
      state.ladderCooldownTimer > 0 ||
      state.grounded ||
      state.wasted ||
      ragdollEngine.playerState.active ||
      state.climbTimer > 0 ||
      state.activeLadder
    ) {
      return null;
    }

    const ladders = physics.world.ladders;
    if (!ladders || ladders.length === 0) return null;

    const fwdX = Math.sin(state.currentRotation);
    const fwdZ = Math.cos(state.currentRotation);
    const curFloorY =
      floorY ??
      physics.getFloorHeightUnder(state.pos.x, state.pos.z, state.pos.y, STEP_UP_MAX_AIR).y;

    for (const ladder of ladders) {
      const meaningfullyAirborne =
        state.jumpedIntoAir || state.airborneTime > 0.14 || state.pos.y - curFloorY >= 0.24;
      if (!meaningfullyAirborne) continue;

      const dx = state.pos.x - ladder.rungX;
      const dz = state.pos.z - ladder.rungZ;
      const outDist = dx * ladder.outX + dz * ladder.outZ;
      const latSigned = dx * -ladder.outZ + dz * ladder.outX;
      const latDist = Math.abs(latSigned);
      const facingLadderDot = fwdX * -ladder.outX + fwdZ * -ladder.outZ;

      if (
        state.pos.y >= ladder.baseY + 0.45 &&
        state.pos.y <= ladder.topY + 0.04 &&
        (state.pos.y <= ladder.topY - 0.18 || state.vel.y <= 0.8) &&
        state.vel.y >= -15.5 &&
        outDist >= -0.06 &&
        outDist <= 0.86 &&
        latDist <= 0.44 &&
        facingLadderDot > 0.15
      ) {
        this.startAirCatchLadder(state, ladder, latSigned, settings, onCameraImpactVel);
        return ladder;
      }
    }
    return null;
  }

  public tryAutoGrabLadderFromRagdoll(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    playerRagdoll: ActiveHumanoidRagdoll,
    settings: ControllerSettings,
    onCameraImpactVel: (delta: number) => void,
    resetAnimRuntime: (nextState: MovementState) => void,
    combat?: CombatEngine
  ): LadderVolume | null {
    if (
      state.ladderCooldownTimer > 0 ||
      state.wasted ||
      !ragdollEngine.playerState.active ||
      state.climbTimer > 0 ||
      state.activeLadder ||
      (playerRagdoll.mode !== 'LIMP' && playerRagdoll.mode !== 'GET_UP')
    ) {
      return null;
    }

    const ladders = physics.world.ladders;
    if (!ladders || ladders.length === 0) return null;

    playerRagdoll.getPelvisPosition(_ragPelvisTmp);
    playerRagdoll.getCombatBodyPartPoints(_ragPartsTmp);

    const curFloorY = physics.getFloorHeightUnder(
      _ragPelvisTmp.x,
      _ragPelvisTmp.z,
      _ragPelvisTmp.y + 0.35,
      STEP_UP_MAX_AIR
    ).y;
    const catchFootY = _ragPelvisTmp.y - 0.90;
    const highInAir = _ragPelvisTmp.y - curFloorY >= 1.35;
    const airborne = !ragdollEngine.playerState.onGround || highInAir;
    if (!airborne || catchFootY - curFloorY < 0.22 || state.vel.y < -26.0) {
      return null;
    }

    for (const ladder of ladders) {
      if (
        catchFootY < ladder.baseY + 0.25 ||
        catchFootY > ladder.topY + 0.14 ||
        (catchFootY > ladder.topY - 0.18 && state.vel.y > 1.0)
      ) {
        continue;
      }

      let grabbed = false;
      for (let i = 0; i < _ragProbesTmp.length; i++) {
        const pt = _ragProbesTmp[i];
        if (pt.y < ladder.baseY + 0.40 || pt.y > ladder.topY + 0.95) continue;
        const pdx = pt.x - ladder.rungX;
        const pdz = pt.z - ladder.rungZ;
        const pOut = pdx * ladder.outX + pdz * ladder.outZ;
        const pLat = Math.abs(pdx * -ladder.outZ + pdz * ladder.outX);
        if (pOut >= -0.18 && pOut <= 1.05 && pLat <= 0.62) {
          grabbed = true;
          break;
        }
      }
      if (!grabbed) continue;

      const dx = _ragPelvisTmp.x - ladder.rungX;
      const dz = _ragPelvisTmp.z - ladder.rungZ;
      const pelvisOutDist = dx * ladder.outX + dz * ladder.outZ;
      const latSigned = dx * -ladder.outZ + dz * ladder.outX;
      const clampedOutDist = Math.max(0.20, pelvisOutDist);
      const startX = ladder.rungX + ladder.outX * clampedOutDist - ladder.outZ * latSigned;
      const startZ = ladder.rungZ + ladder.outZ * clampedOutDist + ladder.outX * latSigned;

      state.currentRotation = normalizeAngle(playerRagdoll.getCurrentYaw());
      state.aimingRotation = state.currentRotation;
      state.prevRotation = state.currentRotation;
      state.lastYawRate = 0;
      playerRagdoll.restoreProceduralRigFrame(true);
      playerRagdoll.reset();
      ragdollEngine.playerState.active = false;
      ragdollEngine.playerState.onGround = false;
      ragdollEngine.playerState.airTime = 0;
      ragdollEngine.playerState.recoverTimer = 0;
      ragdollEngine.playerState.impactSpeed = 0;
      ragdollEngine.playerState.damageArmed = false;
      ragdollEngine.playerState.impactDamageCooldown = 0;
      ragdollEngine.playerState.impactFxCooldown = 0;
      ragdollEngine.playerState.airborneSinceImpactTime = 0;
      ragdollEngine.playerState.peakDownSpeed = 0;

      combat?.cancel();
      state.pos.set(startX, catchFootY, startZ);
      this.startAirCatchLadder(state, ladder, latSigned, settings, onCameraImpactVel);
      resetAnimRuntime('LADDER_CLIMB');
      state.jumpQueued = false;
      state.spaceMountQueued = false;
      state.jumpLaunchPending = false;
      state.jumpLaunchTimer = 0;
      state.rollJumpQueued = false;
      state.jumpDiveChordQueued = false;
      state.airKickChordQueued = false;
      state.kickChordTimer = 0;
      state.crouchChordTimer = 0;
      state.crouchPreToggleWanted = false;
      state.sprintRollQueued = false;
      state.airKickBoostUsed = false;
      state.landHardTimer = 0;
      state.landHardDuration = 0.72;
      state.landRollSpeed = 0;
      state.landRollKind = null;
      state.landStepTimer = 0;
      state.landStepDuration = 0;
      state.landStepStartSpeed = 0;
      state.landingImpact = 0;
      state.landingImpactSide = 0;
      state.wallSlamTimer = 0;
      state.doorBargeTimer = 0;
      state.doorReachPose.weight = 0;
      state.crouching = false;
      state.crouchWanted = false;
      state.manualRagdollQueued = false;
      state.state = 'LADDER_CLIMB';
      return ladder;
    }
    return null;
  }

  public tryMountLadderWithSpace(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    settings: ControllerSettings,
    onCameraImpactVel: (delta: number) => void
  ): LadderVolume | null {
    if (state.ladderCooldownTimer > 0 || state.crouching) return null;

    const ladders = physics.world.ladders;
    if (!ladders || ladders.length === 0) return null;

    const fwdX = Math.sin(state.currentRotation);
    const fwdZ = Math.cos(state.currentRotation);

    for (const ladder of ladders) {
      const dx = state.pos.x - ladder.rungX;
      const dz = state.pos.z - ladder.rungZ;
      const outDist = dx * ladder.outX + dz * ladder.outZ;
      const latSigned = dx * -ladder.outZ + dz * ladder.outX;
      const latDist = Math.abs(latSigned);
      const facingLadderDot = fwdX * -ladder.outX + fwdZ * -ladder.outZ;

      // 1) Ground or mid-air directly in front of ladder rungs & facing roughly toward tower
      if (
        state.pos.y >= ladder.baseY - 0.25 &&
        state.pos.y <= ladder.topY - 0.2 &&
        outDist >= -0.05 &&
        outDist <= 0.85 &&
        latDist <= 0.42 &&
        facingLadderDot > -0.15
      ) {
        if (!state.grounded) {
          this.startAirCatchLadder(state, ladder, latSigned, settings, onCameraImpactVel);
          return ladder;
        }
        const clampedY = THREE.MathUtils.clamp(state.pos.y, ladder.baseY, ladder.topY - 0.34);
        state.activeLadder = ladder;
        state.ladderAirCatch = false;
        state.ladderTopMount = false;
        state.ladderMountDuration = 0.42;
        state.ladderMountTimer = state.ladderMountDuration;
        state.ladderMountStartPos.copy(state.pos);
        state.ladderMountEndPos.set(
          ladder.rungX + ladder.outX * 0.34,
          clampedY,
          ladder.rungZ + ladder.outZ * 0.34
        );
        state.ladderExitTimer = 0;
        state.ladderClimbSpeed = 0;
        state.ladderDropQueued = false;
        state.vel.set(0, 0, 0);
        state.grounded = false;
        return ladder;
      }

      // 2) Top deck center opening only (not wing railings, and not while running/sprinting to leap off)
      if (
        state.grounded &&
        state.lastResolvedSpeed < 2.6 &&
        Math.abs(state.pos.y - ladder.topY) <= 0.18 &&
        outDist >= -0.78 &&
        outDist <= 0.02 &&
        latDist <= 0.42 &&
        facingLadderDot < -0.15
      ) {
        state.activeLadder = ladder;
        state.ladderAirCatch = false;
        state.ladderTopMount = true;
        state.ladderMountDuration = 0.56;
        state.ladderMountTimer = state.ladderMountDuration;
        state.ladderMountStartPos.copy(state.pos);
        state.ladderMountEndPos.set(
          ladder.rungX + ladder.outX * 0.34,
          ladder.topY - 0.36,
          ladder.rungZ + ladder.outZ * 0.34
        );
        state.ladderExitTimer = 0;
        state.ladderClimbSpeed = 0;
        state.ladderDropQueued = false;
        state.vel.set(0, 0, 0);
        state.grounded = false;
        return ladder;
      }
    }
    return null;
  }

  public stepActiveLadder(
    state: MovementRuntimeState,
    combat: CombatEngine,
    dt: number,
    ctx: MovementStepContext
  ): boolean {
    if (!state.activeLadder) return false;

    combat.cancel();
    const ladder = state.activeLadder;
    const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
    const physClimbMult = phys.climbSpeedMult;
    const staminaClimbFactor = this.staminaSprint.getStaminaClimbSpeedFactor(state, ctx.settings);
    const ladderClimbMult = physClimbMult * staminaClimbFactor;
    const yawDiff = shortestAngleDiff(state.currentRotation, ladder.facingYaw);
    state.currentRotation = normalizeAngle(state.currentRotation + yawDiff * Math.min(1, 12 * dt));

    if (state.ladderMountTimer > 0) {
      state.ladderSliding = false;
      this.staminaSprint.decaySprintMeter(state, dt * 50.0, false);
      const mountRate = state.ladderAirCatch
        ? physClimbMult * (0.45 + 0.55 * staminaClimbFactor)
        : state.ladderTopMount
        ? physClimbMult
        : ladderClimbMult;
      state.ladderMountTimer = Math.max(0, state.ladderMountTimer - dt * mountRate);
      const mountP = THREE.MathUtils.clamp(
        1 - state.ladderMountTimer / state.ladderMountDuration,
        0,
        1
      );

      if (state.ladderAirCatch) {
        // Snappy fall arrest -> single natural pendulum swing & second-hand grab -> crisp pull-up
        const xzT = THREE.MathUtils.smoothstep(mountP, 0.0, 0.34);
        const leftX = -ladder.outZ;
        const leftZ = ladder.outX;
        const swingIn = Math.sin(THREE.MathUtils.clamp(mountP / 0.22, 0, 1) * Math.PI) * 0.075;
        const swingOut = Math.sin(THREE.MathUtils.clamp((mountP - 0.18) / 0.34, 0, 1) * Math.PI) * -0.055;
        const outSwing = swingIn + swingOut;
        const latShift =
          state.ladderAirCatchSide *
          0.055 *
          Math.sin(THREE.MathUtils.clamp(mountP / 0.46, 0, 1) * Math.PI);
        state.pos.x =
          THREE.MathUtils.lerp(state.ladderMountStartPos.x, state.ladderMountEndPos.x, xzT) +
          ladder.outX * outSwing +
          leftX * latShift;
        state.pos.z =
          THREE.MathUtils.lerp(state.ladderMountStartPos.z, state.ladderMountEndPos.z, xzT) +
          ladder.outZ * outSwing +
          leftZ * latShift;

        if (mountP <= 0.18) {
          const sagT = THREE.MathUtils.clamp(mountP / 0.18, 0, 1);
          const sagEase = 1 - Math.pow(1 - sagT, 2.3);
          state.pos.y = THREE.MathUtils.lerp(
            state.ladderMountStartPos.y,
            state.ladderAirCatchPeakSagY,
            sagEase
          );
        } else if (mountP <= 0.64) {
          const subT = (mountP - 0.18) / 0.46;
          const rebound = Math.sin(THREE.MathUtils.clamp(subT / 0.45, 0, 1) * Math.PI) * 0.045;
          const catchDip = Math.sin(THREE.MathUtils.clamp((subT - 0.38) / 0.55, 0, 1) * Math.PI) * -0.025;
          state.pos.y = Math.max(ladder.baseY, state.ladderAirCatchPeakSagY + rebound + catchDip);
        } else {
          const recT = THREE.MathUtils.smoothstep((mountP - 0.64) / 0.36, 0, 1);
          state.pos.y = THREE.MathUtils.lerp(
            state.ladderAirCatchPeakSagY,
            state.ladderMountEndPos.y,
            recT
          );
        }

        if (mountP > 0.48 && (state.jumpQueued || state.ladderDropQueued)) {
          const isJumpOff = state.jumpQueued;
          state.jumpQueued = false;
          state.ladderDropQueued = false;
          state.spaceMountQueued = false;
          state.ladderMountTimer = 0;
          state.ladderAirCatch = false;
          state.ladderTopMount = false;
          if (isJumpOff) {
            const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
            this.staminaSprint.spendActionStamina(
              state,
              LADDER_JUMP_STAMINA_COST,
              phys.staminaDrainMult,
              ctx.settings.infiniteStamina
            );
            state.vel.set(ladder.outX * 2.8, 3.8, ladder.outZ * 2.8);
            state.jumpedIntoAir = true;
            state.airborneTime = 0;
            state.state = 'JUMP';
          } else {
            state.vel.set(ladder.outX * 0.9, -0.35, ladder.outZ * 0.9);
            state.jumpedIntoAir = false;
            state.airborneTime = 0.18;
            state.state = 'FALL';
          }
          state.grounded = false;
          state.airborneStartY = state.pos.y;
          state.visualStepOffsetY = 0;
          state.activeLadder = null;
          state.ladderCooldownTimer = 1.05;
          return true;
        }
      } else if (state.ladderTopMount) {
        // Step cleanly out over tower deck lip before dropping feet onto top rungs
        const xzT = THREE.MathUtils.smoothstep(mountP, 0.0, 0.56);
        const yT = THREE.MathUtils.smoothstep(mountP, 0.24, 1.0);
        state.pos.x = THREE.MathUtils.lerp(state.ladderMountStartPos.x, state.ladderMountEndPos.x, xzT);
        state.pos.z = THREE.MathUtils.lerp(state.ladderMountStartPos.z, state.ladderMountEndPos.z, xzT);
        state.pos.y = THREE.MathUtils.lerp(state.ladderMountStartPos.y, state.ladderMountEndPos.y, yT);
      } else {
        const smoothT = THREE.MathUtils.smoothstep(mountP, 0, 1);
        state.pos.lerpVectors(state.ladderMountStartPos, state.ladderMountEndPos, smoothT);
      }

      if (state.ladderMountTimer === 0) {
        state.pos.copy(state.ladderMountEndPos);
        state.ladderAirCatch = false;
        state.ladderTopMount = false;
      }

      state.vel.set(0, 0, 0);
      state.state = 'LADDER_CLIMB';
      state.jumpQueued = false;
      state.ladderDropQueued = false;
      state.spaceMountQueued = false;
      return true;
    }

    if (state.ladderExitTimer > 0) {
      state.ladderSliding = false;
      this.staminaSprint.decaySprintMeter(state, dt * 50.0, false);
      state.ladderExitTimer = Math.max(0, state.ladderExitTimer - dt * ladderClimbMult);
      const exitP = THREE.MathUtils.clamp(
        1 - state.ladderExitTimer / state.ladderExitDuration,
        0,
        1
      );
      const xzT = THREE.MathUtils.smoothstep(exitP, 0.08, 1.0);
      const yT = THREE.MathUtils.smoothstep(exitP, 0.0, 0.72);
      state.pos.x = THREE.MathUtils.lerp(state.ladderExitStartPos.x, state.ladderExitEndPos.x, xzT);
      state.pos.z = THREE.MathUtils.lerp(state.ladderExitStartPos.z, state.ladderExitEndPos.z, xzT);
      state.pos.y = THREE.MathUtils.lerp(state.ladderExitStartPos.y, state.ladderExitEndPos.y, yT);
      state.vel.set(0, 0, 0);
      state.state = 'LADDER_CLIMB';
      if (state.ladderExitTimer === 0) {
        state.pos.copy(state.ladderExitEndPos);
        state.grounded = true;
        state.activeLadder = null;
        state.ladderAirCatch = false;
        state.ladderCooldownTimer = 1.0;
        state.moveBlendRatio = 0;
      }
      state.jumpQueued = false;
      state.ladderDropQueued = false;
      state.spaceMountQueued = false;
      return true;
    }

    const climbUp = ctx.keys.has('KeyW') || ctx.keys.has('ArrowUp');
    const climbDown = ctx.keys.has('KeyS') || ctx.keys.has('ArrowDown');
    const climbDir = (climbUp ? 1 : 0) - (climbDown ? 1 : 0);

    if (state.jumpQueued) {
      state.jumpQueued = false;
      state.ladderDropQueued = false;
      state.spaceMountQueued = false;
      state.ladderSliding = false;
      const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
      this.staminaSprint.spendActionStamina(
        state,
        LADDER_JUMP_STAMINA_COST,
        phys.staminaDrainMult,
        ctx.settings.infiniteStamina
      );
      state.vel.set(ladder.outX * 2.8, 3.8, ladder.outZ * 2.8);
      state.grounded = false;
      state.airborneStartY = state.pos.y;
      state.jumpedIntoAir = true;
      state.airborneTime = 0;
      state.visualStepOffsetY = 0;
      state.activeLadder = null;
      state.ladderAirCatch = false;
      state.ladderCooldownTimer = 1.05;
      state.state = 'JUMP';
      return true;
    }
    if (state.ladderDropQueued) {
      state.ladderDropQueued = false;
      state.jumpQueued = false;
      state.spaceMountQueued = false;
      state.ladderSliding = false;
      state.vel.set(ladder.outX * 0.9, -0.35, ladder.outZ * 0.9);
      state.grounded = false;
      state.airborneStartY = state.pos.y;
      state.jumpedIntoAir = false;
      state.airborneTime = 0.18;
      state.visualStepOffsetY = 0;
      state.activeLadder = null;
      state.ladderAirCatch = false;
      state.ladderCooldownTimer = 1.05;
      state.state = 'FALL';
      return true;
    }
    state.spaceMountQueued = false;

    this.staminaSprint.stepLadderSprintMeter(state, climbDir, dt * 50.0);

    const isSliding = climbDir < 0 && state.sprintMeter > 0;
    state.ladderSliding = isSliding;

    const outDist = isSliding ? 0.38 : 0.34;
    const targetX = ladder.rungX + ladder.outX * outDist;
    const targetZ = ladder.rungZ + ladder.outZ * outDist;
    state.pos.x = THREE.MathUtils.damp(state.pos.x, targetX, 16, dt);
    state.pos.z = THREE.MathUtils.damp(state.pos.z, targetZ, 16, dt);

    const staminaParams = this.ladderStaminaParamsTmp;
    staminaParams.climbDir = climbDir;
    staminaParams.staminaDrainMult = phys.staminaDrainMult;
    staminaParams.infiniteStamina = ctx.settings.infiniteStamina;
    staminaParams.dt = dt;
    this.staminaSprint.stepLadderStamina(state, staminaParams);
    const sprintHoldT = THREE.MathUtils.clamp(
      state.sprintMeter / PLAYER_SPRINT_THRESHOLD,
      0,
      1
    );
    const sprintTapExtra = Math.max(0, state.sprintMeter / PLAYER_SPRINT_THRESHOLD - 1.0);
    const speedUp =
      THREE.MathUtils.lerp(1.52, 2.15, sprintHoldT) *
      (1.0 + 0.24 * sprintTapExtra) *
      ladderClimbMult;
    const speedDown = isSliding
      ? 6.4 * Math.max(0.88, physClimbMult)
      : 1.78 * physClimbMult;
    const targetClimb = climbDir > 0 ? speedUp : climbDir < 0 ? -speedDown : 0;

    state.ladderClimbSpeed = THREE.MathUtils.damp(
      state.ladderClimbSpeed,
      targetClimb,
      isSliding ? 8.5 : 14,
      dt
    );
    state.pos.y = THREE.MathUtils.clamp(
      state.pos.y + state.ladderClimbSpeed * dt,
      ladder.baseY,
      ladder.topY - 0.24
    );
    state.vel.set(0, state.ladderClimbSpeed, 0);
    state.grounded = false;
    state.moveBlendRatio = 0;

    if (climbDir > 0 && state.pos.y >= ladder.topY - 0.26) {
      state.ladderSliding = false;
      state.ladderExitTimer = state.ladderExitDuration;
      state.ladderExitStartPos.copy(state.pos);
      state.ladderExitEndPos.set(
        ladder.rungX - ladder.outX * 0.56,
        ladder.topY,
        ladder.rungZ - ladder.outZ * 0.56
      );
    } else if (climbDir < 0 && state.pos.y <= ladder.baseY + (isSliding ? 0.05 : 0.035)) {
      if (state.ladderClimbSpeed < -3.2) {
        const slideImpact = THREE.MathUtils.clamp(
          (-state.ladderClimbSpeed - 2.6) / 4.2,
          0.25,
          0.72
        );
        state.landingImpact = Math.max(state.landingImpact, slideImpact);
        ctx.onCameraImpactVel(-(slideImpact * 2.2));
      }
      state.pos.set(
        ladder.rungX + ladder.outX * 0.44,
        ladder.baseY,
        ladder.rungZ + ladder.outZ * 0.44
      );
      state.vel.set(0, 0, 0);
      state.grounded = true;
      state.activeLadder = null;
      state.ladderAirCatch = false;
      state.ladderSliding = false;
      state.ladderCooldownTimer = 1.0;
    }

    state.state = 'LADDER_CLIMB';
    return true;
  }
}
