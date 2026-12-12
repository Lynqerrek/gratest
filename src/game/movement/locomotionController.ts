import * as THREE from 'three';
import { CombatEngine } from '../combat';
import { LOCOMOTION_CONSTANTS } from '../locomotion/spec';
import {
  CharacterSweepResult,
  normalizeAngle,
  PHYSICS_CONSTANTS,
  PhysicsEngine,
  shortestAngleDiff,
} from '../physics';
import { getPhysiqueModifiers } from '../physique';
import { AnimRuntimeState } from '../animation';
import { RAGDOLL_RECOVER_DURATION, RagdollEngine } from '../ragdoll';
import { ControllerSettings, isLegStrikeType } from '../types';
import { ClimbController } from './climbController';
import { LadderController } from './ladderController';
import { RagdollBridgeController } from './ragdollBridge';
import { StaminaSprintController } from './staminaSprint';
import {
  COMBAT_ROLL_STAMINA_COST,
  DirectionalInput,
  JUMP_STAMINA_COST,
  MovementRuntimeState,
  MovementStepContext,
  ROLL_JUMP_STAMINA_COST,
  WallContactResult,
} from './types';

const {
  STAND_HEIGHT,
  CROUCH_HEIGHT,
  STEP_UP_MAX_GROUNDED,
  JUMP_FORCE_BASE,
  MOVE_BLEND_RAMP_RATE,
  PLAYER_SPRINT_THRESHOLD,
} = PHYSICS_CONSTANTS;

/**
 * Handles core on-foot locomotion: camera-relative directional input, wall-slide resolution,
 * jump launch, crouch clearance, move-blend & speed curves, rotation & skid turns,
 * landing impacts, head look IK, high-altitude freefall handoff, and state classification.
 */
export class LocomotionController {
  private readonly staminaSprint: StaminaSprintController;
  private readonly climb: ClimbController;
  private readonly ladder: LadderController;
  private readonly ragdollBridge: RagdollBridgeController;
  private readonly dirOut: DirectionalInput = {
    inputX: 0,
    inputZ: 0,
    hasMoveInput: false,
    movingBackward: false,
    desiredDirX: 0,
    desiredDirZ: 0,
    normFwd: 0,
    normSide: 0,
  };
  private readonly wallOut: WallContactResult = {
    desiredDirX: 0,
    desiredDirZ: 0,
    blockedAgainstWall: false,
    wallContact: false,
    wallBlockNx: 0,
    wallBlockNz: 0,
    wallBlockMaxBoxY: 0,
    wallBlockMinBoxY: 0,
  };

  constructor(
    staminaSprint: StaminaSprintController,
    climb: ClimbController,
    ladder: LadderController,
    ragdollBridge: RagdollBridgeController
  ) {
    this.staminaSprint = staminaSprint;
    this.climb = climb;
    this.ladder = ladder;
    this.ragdollBridge = ragdollBridge;
  }

  public resolveDirectionalInput(
    state: MovementRuntimeState,
    keys: ReadonlySet<string>,
    camYaw: number
  ): DirectionalInput {
    let inputZ = 0;
    let inputX = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) inputZ += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) inputZ -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) inputX += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) inputX -= 1;

    const hasMoveInput = inputX !== 0 || inputZ !== 0;
    const movingBackward = hasMoveInput && inputZ < 0;
    state.movingBackward = movingBackward;
    state.hasActiveMoveInput = hasMoveInput;
    let desiredDirX = 0;
    let desiredDirZ = 0;
    let normFwd = 0;
    let normSide = 0;
    if (hasMoveInput) {
      const len = Math.hypot(inputX, inputZ);
      const nx = inputX / len;
      const nz = inputZ / len;
      normFwd = nz;
      normSide = Math.abs(nx);
      state.lastMoveFwd = nz;
      state.lastMoveLeft = -nx;
      const fwdX = Math.sin(camYaw);
      const fwdZ = Math.cos(camYaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;

      desiredDirX = fwdX * nz + rightX * nx;
      desiredDirZ = fwdZ * nz + rightZ * nx;
      const dLen = Math.hypot(desiredDirX, desiredDirZ);
      if (dLen > 1e-5) {
        desiredDirX /= dLen;
        desiredDirZ /= dLen;
      }
    }

    const out = this.dirOut;
    out.inputX = inputX;
    out.inputZ = inputZ;
    out.hasMoveInput = hasMoveInput;
    out.movingBackward = movingBackward;
    out.desiredDirX = desiredDirX;
    out.desiredDirZ = desiredDirZ;
    out.normFwd = normFwd;
    out.normSide = normSide;
    return out;
  }

  public resolveWallContact(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    dir: DirectionalInput
  ): WallContactResult {
    let { desiredDirX, desiredDirZ } = dir;
    let blockedAgainstWall = false;
    let wallContact = false;
    let wallBlockNx = 0;
    let wallBlockNz = 0;
    let wallBlockMaxBoxY = 0;
    let wallBlockMinBoxY = 0;

    if (
      state.grounded &&
      dir.hasMoveInput &&
      state.climbTimer <= 0 &&
      !state.jumpLaunchPending &&
      state.wallSlamTimer <= 0
    ) {
      const activeCheckHeight =
        state.crouching || state.landHardTimer > 0 ? CROUCH_HEIGHT : STAND_HEIGHT;
      const blockInfo = physics.getWallBlockInfo(
        state.pos,
        desiredDirX,
        desiredDirZ,
        activeCheckHeight,
        STEP_UP_MAX_GROUNDED
      );
      wallContact = blockInfo.hasContact;
      wallBlockNx = blockInfo.nx;
      wallBlockNz = blockInfo.nz;
      wallBlockMaxBoxY = blockInfo.maxBoxY;
      wallBlockMinBoxY = blockInfo.minBoxY;
      if (blockInfo.blockedHeadOn) {
        blockedAgainstWall = true;
      } else if (blockInfo.hasContact) {
        // Project angled input onto wall tangent for smooth wall-sliding, then verify tangent isn't also corner-blocked
        const dot = desiredDirX * blockInfo.nx + desiredDirZ * blockInfo.nz;
        if (dot < 0) {
          const slideX = desiredDirX - dot * blockInfo.nx;
          const slideZ = desiredDirZ - dot * blockInfo.nz;
          const slideLen = Math.hypot(slideX, slideZ);
          if (slideLen > 0.15) {
            desiredDirX = slideX / slideLen;
            desiredDirZ = slideZ / slideLen;
            const secondCheck = physics.getWallBlockInfo(
              state.pos,
              desiredDirX,
              desiredDirZ,
              activeCheckHeight,
              STEP_UP_MAX_GROUNDED
            );
            if (secondCheck.blockedHeadOn) {
              blockedAgainstWall = true;
              wallBlockNx = secondCheck.nx;
              wallBlockNz = secondCheck.nz;
              wallBlockMaxBoxY = secondCheck.maxBoxY;
              wallBlockMinBoxY = secondCheck.minBoxY;
            }
          } else {
            blockedAgainstWall = true;
          }
        }
      }
    }

    const out = this.wallOut;
    out.desiredDirX = desiredDirX;
    out.desiredDirZ = desiredDirZ;
    out.blockedAgainstWall = blockedAgainstWall;
    out.wallContact = wallContact;
    out.wallBlockNx = wallBlockNx;
    out.wallBlockNz = wallBlockNz;
    out.wallBlockMaxBoxY = wallBlockMaxBoxY;
    out.wallBlockMinBoxY = wallBlockMinBoxY;
    return out;
  }

  public stepWallSlamState(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    combat: CombatEngine,
    dt: number,
    animRuntime: AnimRuntimeState
  ): boolean {
    if (state.wallSlamTimer <= 0) return false;

    combat.cancel();
    state.wallSlamTimer = Math.max(0, state.wallSlamTimer - dt);
    const slamRes = physics.stepWallSlamBody(
      state.pos,
      state.vel,
      state.grounded,
      state.crouching,
      state.currentRotation,
      dt
    );
    state.grounded = slamRes.grounded;
    state.currentSurface = slamRes.surface;

    state.sprintMeter = 0;
    state.moveBlendRatio = 0;
    state.lastResolvedSpeed = 0;
    animRuntime.turnLean = THREE.MathUtils.damp(animRuntime.turnLean, 0, 12, dt);
    state.jumpQueued = false;
    state.spaceMountQueued = false;
    state.state = 'WALL_SLAM';
    return true;
  }

  public executeJumpLaunch(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    hasMoveInput: boolean,
    desiredDirX: number,
    desiredDirZ: number,
    movingBackward: boolean,
    settings: ControllerSettings,
    animRuntime: AnimRuntimeState,
    onTriggerAirKick?: () => void
  ): void {
    const climbPlan = state.airKickChordQueued
      ? null
      : this.climb.tryFindClimbableLedge(state, physics, false, settings);
    if (climbPlan) {
      this.climb.startClimb(state, climbPlan, animRuntime);
      return;
    }

    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    const statModifier = phys.jumpMult;
    this.staminaSprint.spendActionStamina(
      state,
      JUMP_STAMINA_COST,
      phys.staminaDrainMult,
      settings.infiniteStamina
    );

    const blocked = physics.isJumpBlockedAhead(state.pos, state.currentRotation);
    state.vel.y = JUMP_FORCE_BASE * statModifier;
    state.grounded = false;
    state.airborneStartY = state.pos.y;
    state.jumpedIntoAir = true;
    state.airborneTime = 0;
    state.crouching = false;
    state.crouchWanted = false;
    state.rollJumpQueued = false;
    state.landStepTimer = 0;

    if (blocked) {
      state.vel.x = 0;
      state.vel.z = 0;
    } else if (!hasMoveInput && state.moveBlendRatio < 0.25) {
      // Standing jump without directional input hops vertically in place (never flings over railings)
      state.vel.x *= 0.25;
      state.vel.z *= 0.25;
    } else {
      // Set-distance horizontal launch speeds calibrated to 0.65s flat-ground airtime (JUMP_FORCE_BASE = 6.5, GRAVITY = 20)
      let horizJump = 3.08; // Walk jump: 2.00m
      if (state.moveBlendRatio > 2.0) {
        horizJump = state.sprintMeter > 5.5 ? 9.23 : 7.69; // Hyper Tap-Sprint: 6.00m | Sprint: 5.00m
      } else if (state.moveBlendRatio > 1.2) {
        horizJump = 5.38; // Run jump: 3.50m
      }
      if (movingBackward) {
        horizJump = Math.min(horizJump, 2.62); // Backward jump: 1.70m
      }
      horizJump *= statModifier;

      const curHoriz = Math.hypot(state.vel.x, state.vel.z);
      if (curHoriz < horizJump) {
        const dirLen = Math.hypot(desiredDirX, desiredDirZ);
        const jx = dirLen > 1e-4 ? desiredDirX / dirLen : Math.sin(state.currentRotation);
        const jz = dirLen > 1e-4 ? desiredDirZ / dirLen : Math.cos(state.currentRotation);
        state.vel.x = jx * horizJump;
        state.vel.z = jz * horizJump;
      }
    }

    if (state.airKickChordQueued) {
      state.airKickChordQueued = false;
      state.kickChordTimer = 0;
      onTriggerAirKick?.();
    }
  }

  public executeRollJumpLaunch(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    desiredDirX: number,
    desiredDirZ: number,
    settings: ControllerSettings,
    staminaAlreadySpent = 0
  ): void {
    state.airKickChordQueued = false;
    state.kickChordTimer = 0;

    if (state.movingBackward) {
      state.rollJumpQueued = false;
      state.jumpDiveChordQueued = false;
      return;
    }

    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    const statModifier = phys.jumpMult;
    const netStaminaCost = Math.max(0, ROLL_JUMP_STAMINA_COST - staminaAlreadySpent);
    if (netStaminaCost > 0) {
      this.staminaSprint.spendActionStamina(
        state,
        netStaminaCost,
        phys.staminaDrainMult,
        settings.infiniteStamina
      );
    }

    const dirLen = Math.hypot(desiredDirX, desiredDirZ);
    const jx = dirLen > 1e-4 ? desiredDirX / dirLen : Math.sin(state.currentRotation);
    const jz = dirLen > 1e-4 ? desiredDirZ / dirLen : Math.cos(state.currentRotation);
    const jumpYaw = Math.atan2(jx, jz);
    const turnDiff = shortestAngleDiff(state.currentRotation, jumpYaw);
    state.currentRotation = normalizeAngle(state.currentRotation + turnDiff * 0.45);
    state.aimingRotation = jumpYaw;

    const blocked = physics.isDiveBlockedAhead(state.pos, jumpYaw);
    state.grounded = false;
    state.airborneStartY = state.pos.y;
    state.jumpedIntoAir = true;
    state.airborneTime = 0;
    state.crouching = false;
    state.crouchWanted = false;
    state.landHardTimer = 0;
    state.landRollKind = null;
    state.landStepTimer = 0;
    state.jumpDiveChordQueued = false;
    state.crouchChordTimer = 0;

    if (blocked) {
      state.rollJumpQueued = false;
      state.vel.y = JUMP_FORCE_BASE * statModifier;
      state.vel.x = 0;
      state.vel.z = 0;
    } else {
      state.rollJumpQueued = true;
      state.vel.y = 4.65 * statModifier;
      const horizDive =
        (state.sprintHeld || state.moveBlendRatio > 1.7 ? 7.6 : 6.45) * statModifier;
      state.vel.x = jx * horizDive;
      state.vel.z = jz * horizDive;
    }
  }

  public triggerParkourRoll(
    state: MovementRuntimeState,
    dirX: number,
    dirZ: number,
    entryHorizSpeed: number,
    dropVelY: number,
    floorY: number,
    settings: ControllerSettings,
    ctx: Pick<MovementStepContext, 'onSpawnImpactFx' | 'onCameraImpactVel'>
  ): void {
    const len = Math.hypot(dirX, dirZ);
    const rx = len > 1e-4 ? dirX / len : Math.sin(state.currentRotation);
    const rz = len > 1e-4 ? dirZ / len : Math.cos(state.currentRotation);
    const rollYaw = Math.atan2(rx, rz);

    state.currentRotation = rollYaw;
    state.aimingRotation = rollYaw;
    state.landRollKind = 'PARKOUR';
    state.landStepTimer = 0;
    state.landRollDirX = rx;
    state.landRollDirZ = rz;
    state.rollJumpQueued = false;
    state.crouching = false;
    state.crouchWanted = false;

    const dur = THREE.MathUtils.clamp(
      0.68 + Math.max(0, -dropVelY - 7.4) * 0.02,
      0.68,
      0.78
    );
    state.landHardDuration = dur;
    state.landHardTimer = dur;

    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    const dropBoost = THREE.MathUtils.clamp(Math.max(0, -dropVelY - 6.5) * 0.32, 0, 1.35);
    const rollSpeed =
      THREE.MathUtils.clamp(
        Math.max(4.15 + dropBoost * 0.65, entryHorizSpeed * 0.92 + dropBoost * 0.35),
        4.15,
        6.25
      ) * phys.moveSpeedMult;
    state.landRollSpeed = rollSpeed;
    state.vel.x = rx * rollSpeed;
    state.vel.z = rz * rollSpeed;

    ctx.onSpawnImpactFx(state.pos.x, floorY, state.pos.z, 0.72);
    ctx.onCameraImpactVel(-2.6);
  }

  public triggerCombatRoll(
    state: MovementRuntimeState,
    dir: DirectionalInput,
    combat: CombatEngine,
    settings: ControllerSettings,
    camYaw: number,
    ctx: Pick<MovementStepContext, 'onSpawnImpactFx' | 'onCameraImpactVel'>
  ): void {
    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    this.staminaSprint.spendActionStamina(
      state,
      COMBAT_ROLL_STAMINA_COST,
      phys.staminaDrainMult,
      settings.infiniteStamina
    );

    const rx = dir.hasMoveInput ? dir.desiredDirX : Math.sin(state.currentRotation);
    const rz = dir.hasMoveInput ? dir.desiredDirZ : Math.cos(state.currentRotation);
    const rollYaw = Math.atan2(rx, rz);

    state.aimingRotation = rollYaw;
    state.currentRotation = rollYaw;
    state.landRollKind = 'COMBAT_FWD';
    state.landStepTimer = 0;
    state.landRollDirX = rx;
    state.landRollDirZ = rz;
    state.rollJumpQueued = false;
    state.crouching = false;
    state.crouchWanted = false;
    state.landHardDuration = 0.60;
    state.landHardTimer = state.landHardDuration;
    state.landRollSpeed = 5.25 * phys.moveSpeedMult;
    state.vel.x = rx * state.landRollSpeed;
    state.vel.z = rz * state.landRollSpeed;

    ctx.onSpawnImpactFx(state.pos.x, state.pos.y, state.pos.z, 0.52);
    ctx.onCameraImpactVel(-1.9);
  }

  public stepJumpLaunchDelay(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    combat: CombatEngine,
    hasMoveInput: boolean,
    desiredDirX: number,
    desiredDirZ: number,
    movingBackward: boolean,
    dt: number,
    ctx: MovementStepContext
  ): boolean {
    if (!state.jumpLaunchPending) return false;

    combat.cancel();
    const diveDirLen = Math.hypot(desiredDirX, desiredDirZ);
    const chordDiveYaw =
      diveDirLen > 1e-4 ? Math.atan2(desiredDirX, desiredDirZ) : state.currentRotation;
    if (
      state.jumpDiveChordQueued &&
      !movingBackward &&
      !combat.attackModeActive &&
      (ctx.settings.infiniteStamina || state.exhaustedTimer <= 0) &&
      physics.hasOverheadClearance(state.pos.x, state.pos.y, state.pos.z, STAND_HEIGHT) &&
      !physics.isDiveBlockedAhead(state.pos, chordDiveYaw)
    ) {
      state.jumpLaunchPending = false;
      state.jumpLaunchTimer = 0;
      state.jumpQueued = false;
      this.executeRollJumpLaunch(state, physics, desiredDirX, desiredDirZ, ctx.settings);
      return true;
    }
    if (state.jumpDiveChordQueued) {
      state.jumpDiveChordQueued = false;
      state.rollJumpQueued = false;
      state.crouchChordTimer = 0;
    }

    state.jumpLaunchTimer -= dt;
    state.state = 'JUMP_LAUNCH';
    if (state.jumpLaunchTimer <= 0) {
      state.jumpLaunchPending = false;
      this.executeJumpLaunch(
        state,
        physics,
        hasMoveInput,
        desiredDirX,
        desiredDirZ,
        movingBackward,
        ctx.settings,
        ctx.animRuntime,
        ctx.onTriggerAirKick
      );
    }
    state.jumpQueued = false;
    return true;
  }

  public enforceCrouchClearance(state: MovementRuntimeState, physics: PhysicsEngine): void {
    if (state.grounded && state.crouchWanted) {
      state.crouching = true;
    } else if (state.crouching) {
      if (physics.hasOverheadClearance(state.pos.x, state.pos.y, state.pos.z, STAND_HEIGHT)) {
        if (!state.grounded || !state.crouchWanted) {
          state.crouching = false;
        }
      }
    }
  }

  public computeMoveBlendAndTargetSpeed(
    state: MovementRuntimeState,
    combat: CombatEngine,
    params: {
      keys: ReadonlySet<string>;
      hasMoveInput: boolean;
      blockedAgainstWall: boolean;
      movingBackward: boolean;
      isSprintingActive: boolean;
      normFwd: number;
      normSide: number;
      fatSpeedMult: number;
      dt: number;
    }
  ): number {
    const {
      keys,
      hasMoveInput,
      blockedAgainstWall,
      movingBackward,
      isSprintingActive,
      normFwd,
      normSide,
      fatSpeedMult,
      dt,
    } = params;

    const walkMod = keys.has('AltLeft') || keys.has('AltRight') || state.walkToggle;
    let targetBlendRatio = 0.0;

    if (state.landHardTimer > 0) {
      const p = THREE.MathUtils.clamp(
        1 - state.landHardTimer / Math.max(0.01, state.landHardDuration),
        0,
        1
      );
      if (blockedAgainstWall) {
        state.moveBlendRatio = 0.0;
        return 0;
      }
      const isCombatRoll = state.landRollKind !== null && state.landRollKind !== 'PARKOUR';
      if (isCombatRoll) {
        if (p < 0.16) {
          state.moveBlendRatio = THREE.MathUtils.damp(state.moveBlendRatio, 1.38, 12, dt);
          return state.landRollSpeed * THREE.MathUtils.lerp(0.92, 1.12, p / 0.16);
        }
        if (p < 0.68) {
          state.moveBlendRatio = THREE.MathUtils.damp(state.moveBlendRatio, 1.38, 12, dt);
          const midT = (p - 0.16) / 0.52;
          return state.landRollSpeed * THREE.MathUtils.lerp(1.12, 0.74, midT * midT * (3 - 2 * midT));
        }
        const exitT = THREE.MathUtils.smoothstep(p, 0.68, 1.0);
        const exitBlend = hasMoveInput ? 1.38 : 0.0;
        const exitSpeed = hasMoveInput ? 2.0 * fatSpeedMult : 0.0;
        state.moveBlendRatio = THREE.MathUtils.lerp(state.moveBlendRatio, exitBlend, exitT);
        return THREE.MathUtils.lerp(state.landRollSpeed * 0.74, exitSpeed, exitT);
      }

      if (p < 0.16) {
        state.moveBlendRatio =
          hasMoveInput && !movingBackward
            ? THREE.MathUtils.damp(state.moveBlendRatio, 1.55, 10, dt)
            : 0.0;
        const burst = 1.0 + 0.14 * Math.sin((p / 0.16) * Math.PI * 0.5);
        return state.landRollSpeed * burst;
      }
      if (p < 0.62) {
        state.moveBlendRatio =
          hasMoveInput && !movingBackward
            ? THREE.MathUtils.damp(state.moveBlendRatio, 1.65, 10, dt)
            : 0.0;
        const glideT = (p - 0.16) / 0.46;
        return state.landRollSpeed * THREE.MathUtils.lerp(1.14, 0.80, glideT * glideT * (3 - 2 * glideT));
      }
      if (hasMoveInput && !movingBackward) {
        const exitBlend = state.crouching
          ? 1.0
          : walkMod
          ? 1.0
          : isSprintingActive
          ? 2.25
          : 1.8;
        const exitSpeed = state.crouching
          ? LOCOMOTION_CONSTANTS.speeds.crouchForward * fatSpeedMult
          : walkMod
          ? LOCOMOTION_CONSTANTS.speeds.walkForward * fatSpeedMult
          : (isSprintingActive ? 4.85 : 3.45) * fatSpeedMult;
        const tExit = THREE.MathUtils.smoothstep(p, 0.62, 0.96);
        state.moveBlendRatio = THREE.MathUtils.lerp(state.moveBlendRatio, exitBlend, tExit);
        return THREE.MathUtils.lerp(state.landRollSpeed * 0.80, exitSpeed, tExit);
      }
      const decelT = THREE.MathUtils.smoothstep(p, 0.62, 0.96);
      state.moveBlendRatio = 0.0;
      return state.landRollSpeed * 0.80 * (1 - decelT);
    }

    const strikeActive = combat.punchTimer > 0;
    const strikeProg = strikeActive ? combat.getPunchProgress() : 0;
    const strikeCommitted = strikeActive && strikeProg < 0.78;
    const isKickingNow = strikeActive && isLegStrikeType(combat.punchType);

    if (strikeCommitted) {
      state.moveBlendRatio = THREE.MathUtils.damp(state.moveBlendRatio, 0, 22, dt);
      if (state.moveBlendRatio < 0.02) state.moveBlendRatio = 0;
      return 0;
    }

    const landStepActive = state.landStepTimer > 0 && state.grounded && !blockedAgainstWall;
    let landCarrySpeed = 0;
    if (landStepActive) {
      const landP = THREE.MathUtils.clamp(
        1 - state.landStepTimer / Math.max(0.01, state.landStepDuration),
        0,
        1
      );
      landCarrySpeed = state.landStepStartSpeed * Math.pow(1 - landP, 1.35);
      if (landCarrySpeed < 0.24 && !hasMoveInput) {
        landCarrySpeed = 0;
        state.landStepTimer = 0;
      }
    }

    if (!hasMoveInput) {
      if (state.landStepTimer > 0 && landCarrySpeed > 0) {
        const carryBlend =
          landCarrySpeed >= 3.35
            ? 1.8 + Math.min(0.45, ((landCarrySpeed - 3.35) / 1.7) * 0.45)
            : landCarrySpeed >= 1.28
            ? 1.0 + ((landCarrySpeed - 1.28) / 2.07) * 0.8
            : THREE.MathUtils.clamp(landCarrySpeed / 1.28, 0.28, 1.0);
        state.moveBlendRatio = THREE.MathUtils.damp(state.moveBlendRatio, carryBlend, 14, dt);
        return landCarrySpeed;
      }
      state.moveBlendRatio = 0.0;
    } else if (blockedAgainstWall) {
      state.moveBlendRatio = THREE.MathUtils.damp(state.moveBlendRatio, 0, 24, dt);
      if (state.moveBlendRatio < 0.02) state.moveBlendRatio = 0;
    } else {
      if (isKickingNow) {
        targetBlendRatio = 0.65;
      } else if (state.crouching || state.exhaustedTimer > 0 || walkMod || movingBackward) {
        targetBlendRatio = 1.0;
      } else if (combat.attackModeActive || strikeActive) {
        targetBlendRatio = 1.38;
      } else if (isSprintingActive) {
        targetBlendRatio = 2.5;
      } else {
        targetBlendRatio = 1.8;
      }

      const maxStep =
        MOVE_BLEND_RAMP_RATE *
        dt *
        (isKickingNow ? 2.4 : movingBackward && state.moveBlendRatio > 1.0 ? 2.4 : 1.0);
      const delta = targetBlendRatio - state.moveBlendRatio;
      if (Math.abs(delta) <= maxStep) {
        state.moveBlendRatio = targetBlendRatio;
      } else {
        state.moveBlendRatio += Math.sign(delta) * maxStep;
      }
    }

    let targetSpeed = 0;
    if (hasMoveInput && !blockedAgainstWall) {
      if (state.crouching) {
        const crouchSpd = movingBackward
          ? LOCOMOTION_CONSTANTS.speeds.crouchBackward
          : THREE.MathUtils.lerp(
              LOCOMOTION_CONSTANTS.speeds.crouchForward,
              LOCOMOTION_CONSTANTS.speeds.crouchSideways,
              normSide
            );
        targetSpeed = crouchSpd * fatSpeedMult;
      } else if (state.exhaustedTimer > 0) {
        targetSpeed = LOCOMOTION_CONSTANTS.speeds.exhaustedWalk * fatSpeedMult;
      } else if (movingBackward) {
        const backSpd = THREE.MathUtils.lerp(
          LOCOMOTION_CONSTANTS.speeds.walkBackward,
          LOCOMOTION_CONSTANTS.speeds.walkSideways,
          normSide * 0.45
        );
        targetSpeed = Math.min(1.0, state.moveBlendRatio) * backSpd * fatSpeedMult;
      } else if (state.moveBlendRatio <= 1.0) {
        const walkSpd = THREE.MathUtils.lerp(
          LOCOMOTION_CONSTANTS.speeds.walkForward,
          LOCOMOTION_CONSTANTS.speeds.walkSideways,
          normSide * (normFwd >= 0 ? 1 : 0)
        );
        targetSpeed = state.moveBlendRatio * walkSpd * fatSpeedMult;
      } else if (state.moveBlendRatio <= 1.8) {
        const t = (state.moveBlendRatio - 1.0) / 0.8;
        targetSpeed = THREE.MathUtils.lerp(1.28, 3.35, t) * fatSpeedMult;
      } else {
        const t = THREE.MathUtils.clamp((state.moveBlendRatio - 1.8) / 0.7, 0, 1);
        const sprintBase = THREE.MathUtils.lerp(3.35, 5.05, t);
        const sprintProgress = Math.max(0, state.sprintMeter / PLAYER_SPRINT_THRESHOLD - 1.0);
        const tapMult = 1.0 + 0.24 * sprintProgress;
        targetSpeed = sprintBase * tapMult * fatSpeedMult;
      }

      if (strikeActive) {
        const recoveryRelease = THREE.MathUtils.smoothstep(strikeProg, 0.78, 1.0);
        targetSpeed *= recoveryRelease;
      } else if (state.landStepTimer > 0) {
        if (targetSpeed >= landCarrySpeed) {
          state.landStepTimer = 0;
        } else {
          targetSpeed = landCarrySpeed;
          const carryBlend =
            landCarrySpeed >= 3.35
              ? 1.8 + Math.min(0.45, ((landCarrySpeed - 3.35) / 1.7) * 0.45)
              : 1.0 + Math.max(0, (landCarrySpeed - 1.28) / 2.07) * 0.8;
          state.moveBlendRatio = Math.max(state.moveBlendRatio, Math.min(2.25, carryBlend));
        }
      }
    }

    return targetSpeed;
  }

  public updateRotationAndSkid(
    state: MovementRuntimeState,
    combat: CombatEngine,
    params: {
      hasMoveInput: boolean;
      blockedAgainstWall: boolean;
      movingBackward: boolean;
      desiredDirX: number;
      desiredDirZ: number;
      currentHorizSpeed: number;
      targetSpeed: number;
      camYaw: number;
      dt: number;
      animRuntime: AnimRuntimeState;
    }
  ): number {
    const {
      hasMoveInput,
      blockedAgainstWall,
      movingBackward,
      desiredDirX,
      desiredDirZ,
      currentHorizSpeed,
      camYaw,
      dt,
      animRuntime,
    } = params;
    const { targetSpeed } = params;

    if (state.landHardTimer > 0) {
      const rollP = THREE.MathUtils.clamp(
        1 - state.landHardTimer / Math.max(0.01, state.landHardDuration),
        0,
        1
      );
      const isCombatRoll = state.landRollKind !== null && state.landRollKind !== 'PARKOUR';
      const rollYaw = Math.atan2(state.landRollDirX, state.landRollDirZ);
      const desiredYaw =
        !isCombatRoll && rollP >= 0.78 && hasMoveInput && !movingBackward
          ? Math.atan2(desiredDirX, desiredDirZ)
          : rollYaw;
      state.aimingRotation = desiredYaw;
      const angleDiff = shortestAngleDiff(state.currentRotation, desiredYaw);
      const turnRate = rollP < 0.78 ? 20.0 : 9.0;
      state.currentRotation = normalizeAngle(
        state.currentRotation + angleDiff * Math.min(1, turnRate * dt)
      );
      animRuntime.turnLean = THREE.MathUtils.damp(animRuntime.turnLean, 0, 14, dt);
    } else if (!state.grounded && state.rollJumpQueued) {
      const airSpd = Math.hypot(state.vel.x, state.vel.z);
      const diveYaw =
        airSpd > 0.35
          ? Math.atan2(state.vel.x, state.vel.z)
          : hasMoveInput
          ? Math.atan2(desiredDirX, desiredDirZ)
          : state.currentRotation;
      state.aimingRotation = diveYaw;
      const angleDiff = shortestAngleDiff(state.currentRotation, diveYaw);
      state.currentRotation = normalizeAngle(
        state.currentRotation + angleDiff * Math.min(1, 22.0 * dt)
      );
      animRuntime.turnLean = THREE.MathUtils.clamp(angleDiff * 0.45, -0.65, 0.65);
    } else if (combat.punchTimer > 0 && combat.getPunchProgress() < 0.78) {
      // Lock body rotation to committed strike / locked target during active punch/kick (WASD cannot spin away)
      const desiredYaw = combat.getSoftLockYaw(
        state.pos,
        state.currentRotation,
        camYaw,
        true
      );
      state.aimingRotation = desiredYaw;
      const angleDiff = shortestAngleDiff(state.currentRotation, state.aimingRotation);
      state.currentRotation = normalizeAngle(
        state.currentRotation + angleDiff * Math.min(1, 14.0 * dt)
      );
      animRuntime.turnLean = THREE.MathUtils.damp(animRuntime.turnLean, 0, 16, dt);
    } else if (hasMoveInput) {
      let desiredYaw = camYaw;
      if (
        (combat.attackModeActive || combat.punchTimer > 0) &&
        combat.lockedTargetDummy
      ) {
        desiredYaw = combat.getSoftLockYaw(
          state.pos,
          state.currentRotation,
          camYaw,
          false
        );
      }
      state.aimingRotation = desiredYaw;
      const angleDiff = shortestAngleDiff(state.currentRotation, state.aimingRotation);

      const turnRate = !state.grounded
        ? 12.5
        : currentHorizSpeed < 1.8
        ? 20.0
        : currentHorizSpeed > 4.8
        ? 15.5
        : 18.0;
      state.currentRotation = normalizeAngle(
        state.currentRotation + angleDiff * Math.min(1, turnRate * dt)
      );
      animRuntime.turnLean =
        blockedAgainstWall || combat.attackModeActive || combat.punchTimer > 0
          ? THREE.MathUtils.damp(animRuntime.turnLean, 0, 14, dt)
          : THREE.MathUtils.clamp(angleDiff * 0.65, -1, 1);
    } else if (combat.attackModeActive || combat.punchTimer > 0) {
      // GTA-style Attack Mode with slight soft-lock onto active enemy target
      const desiredYaw = combat.getSoftLockYaw(
        state.pos,
        state.currentRotation,
        camYaw,
        true
      );
      state.aimingRotation = desiredYaw;
      const angleDiff = shortestAngleDiff(state.currentRotation, state.aimingRotation);
      state.currentRotation = normalizeAngle(
        state.currentRotation + angleDiff * Math.min(1, 15.5 * dt)
      );
      animRuntime.turnLean = THREE.MathUtils.damp(animRuntime.turnLean, 0, 14, dt);
    } else {
      // Stationary freelook: keep body facing fixed when stopped
      animRuntime.turnLean = THREE.MathUtils.damp(animRuntime.turnLean, 0, 12, dt);
    }

    return targetSpeed;
  }

  public handleSweepSupportAndLanding(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    combat: CombatEngine,
    sweep: CharacterSweepResult,
    wasGrounded: boolean,
    dt: number,
    ctx: MovementStepContext
  ): boolean {
    const { preStepY, prevVelY, floor } = sweep;
    state.currentSurface = floor.surface;

    if (sweep.supported) {
      if (!wasGrounded) {
        const impact = THREE.MathUtils.clamp((-prevVelY - 1.8) / 7.2, 0.28, 1.15);
        state.landingImpact = Math.max(state.landingImpact, impact);
        state.landingImpactSide = 0;
        this.staminaSprint.applyFallDamage(
          state,
          Math.abs(prevVelY),
          ctx.settings,
          floor.surface,
          ctx.onWasted
        );
        const entryHorizSpeed = Math.hypot(state.vel.x, state.vel.z);

        // Floor-only body impact: high-altitude or fatal falls slam into multi-body ragdoll
        if (state.wasted || prevVelY <= -13.4) {
          state.rollJumpQueued = false;
          state.airKickBoostUsed = false;
          const impactSpeed = Math.max(6.0, Math.abs(prevVelY));
          const fallVelX = state.vel.x * 0.65;
          const fallVelY = Math.max(-3.2, prevVelY * 0.22);
          const fallVelZ = state.vel.z * 0.65;
          state.pos.y = floor.y;
          state.vel.y = 0;
          state.vel.x *= 0.45;
          state.vel.z *= 0.45;
          const moveLen = Math.hypot(state.vel.x, state.vel.z);
          const dirX = moveLen > 0.15 ? state.vel.x / moveLen : Math.sin(state.currentRotation);
          const dirZ = moveLen > 0.15 ? state.vel.z / moveLen : Math.cos(state.currentRotation);
          this.ragdollBridge.startFallRagdoll(
            state,
            ragdollEngine,
            ctx.playerRagdoll,
            ctx.playerRig,
            dirX,
            dirZ,
            fallVelX,
            fallVelY,
            fallVelZ,
            true,
            false,
            false,
            'STANDARD',
            1.0,
            undefined,
            combat
          );
          ragdollEngine.playerState.onGround = true;
          ragdollEngine.playerState.impactSpeed = impactSpeed;
          ragdollEngine.playerState.recoverDuration = RAGDOLL_RECOVER_DURATION;
          state.grounded = true;
          const slamScale = THREE.MathUtils.clamp((impactSpeed - 4.2) / 7.5, 0.68, 1.35);
          ctx.onSpawnImpactFx(state.pos.x, floor.y, state.pos.z, slamScale);
          ctx.onCameraImpactVel(-THREE.MathUtils.clamp(impactSpeed * 0.34, 2.6, 5.2));
          state.jumpQueued = false;
          return true;
        }

        if (prevVelY < -3.6) {
          ctx.onCameraImpactVel(-(impact * 3.4));
        }

        const dropFromTakeoff = state.airborneStartY - floor.y;
        const droppedSignificantly = dropFromTakeoff > 0.55;
        const shouldAutoParkourRoll =
          state.rollJumpQueued ||
          (droppedSignificantly &&
            ((prevVelY < -7.4 && entryHorizSpeed >= 1.6) ||
              prevVelY < -8.6 ||
              (prevVelY < -6.15 &&
                entryHorizSpeed >= 5.6 &&
                state.hasActiveMoveInput &&
                !state.movingBackward)));

        const hadJumpOrFall = state.jumpedIntoAir || state.airborneTime > 0.14;
        if (shouldAutoParkourRoll) {
          state.landStepTimer = 0;
          const rx =
            entryHorizSpeed > 0.35 ? state.vel.x / entryHorizSpeed : Math.sin(state.currentRotation);
          const rz =
            entryHorizSpeed > 0.35 ? state.vel.z / entryHorizSpeed : Math.cos(state.currentRotation);
          this.triggerParkourRoll(
            state,
            rx,
            rz,
            entryHorizSpeed,
            prevVelY,
            floor.y,
            ctx.settings,
            ctx
          );
        } else {
          if (prevVelY < -7.4) {
            state.vel.x *= 0.62;
            state.vel.z *= 0.62;
          } else if (prevVelY < -5.6) {
            state.vel.x *= 0.74;
            state.vel.z *= 0.74;
          }
          const postLandSpeed = Math.hypot(state.vel.x, state.vel.z);
          if (
            hadJumpOrFall &&
            postLandSpeed >= 0.85 &&
            !state.crouching &&
            combat.punchTimer <= 0 &&
            !combat.attackModeActive
          ) {
            const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
            const startSpeed = Math.min(postLandSpeed, 5.25 * phys.moveSpeedMult);
            const speedNorm = THREE.MathUtils.clamp((startSpeed - 1.2) / 3.8, 0, 1);
            const dur = THREE.MathUtils.lerp(0.36, 0.58, speedNorm);
            state.landStepDuration = dur;
            state.landStepTimer = dur;
            state.landStepStartSpeed = startSpeed;
            state.landStepDirX = state.vel.x / postLandSpeed;
            state.landStepDirZ = state.vel.z / postLandSpeed;
          } else {
            state.landStepTimer = 0;
          }
        }
        state.airKickBoostUsed = false;
        state.rollJumpQueued = false;
        state.jumpedIntoAir = false;
        state.airborneTime = 0;
      }
      state.pos.y = floor.y;
      state.vel.y = 0;
      state.grounded = true;
      state.airborneStartY = floor.y;
      state.jumpedIntoAir = false;
      state.airborneTime = 0;

      // Feed step-height jump into visualStepOffsetY smoothly without sinking pelvis into stairs
      if (wasGrounded && state.landHardTimer <= 0) {
        const stepDeltaY = state.pos.y - preStepY;
        if (Math.abs(stepDeltaY) > 0.002 && Math.abs(stepDeltaY) <= 0.42) {
          state.visualStepOffsetY = THREE.MathUtils.clamp(
            state.visualStepOffsetY - stepDeltaY * 0.65,
            -0.14,
            0.14
          );
        }
      } else if (state.landHardTimer > 0) {
        state.visualStepOffsetY = THREE.MathUtils.damp(state.visualStepOffsetY, 0, 28, dt);
      }
    } else {
      if (wasGrounded) {
        state.airborneStartY = preStepY;
      }
      state.grounded = false;
      if (!(combat.punchTimer > 0 && isLegStrikeType(combat.punchType))) {
        combat.cancel();
      }
      state.airborneTime += dt;
      if (
        this.ladder.tryAutoGrabLadderInAir(
          state,
          physics,
          ragdollEngine,
          ctx.settings,
          ctx.onCameraImpactVel,
          floor.y
        )
      ) {
        state.state = 'LADDER_CLIMB';
        return true;
      }
    }

    return false;
  }

  public updateHeadLookAndResolveState(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    combat: CombatEngine,
    params: {
      preStepX: number;
      preStepZ: number;
      hasMoveInput: boolean;
      blockedAgainstWall: boolean;
      wallContact: boolean;
      movingBackward: boolean;
      isSprintingActive: boolean;
      dt: number;
      nowSec: number;
      ctx: MovementStepContext;
    }
  ): void {
    const {
      preStepX,
      preStepZ,
      hasMoveInput,
      blockedAgainstWall,
      wallContact,
      movingBackward,
      isSprintingActive,
      dt,
      nowSec,
      ctx,
    } = params;

    const stepSmoothRate = 11.5 + Math.hypot(state.vel.x, state.vel.z) * 1.35;
    state.visualStepOffsetY = THREE.MathUtils.damp(state.visualStepOffsetY, 0, stepSmoothRate, dt);
    state.lastYawRate = THREE.MathUtils.clamp(
      shortestAngleDiff(state.prevRotation, state.currentRotation) / Math.max(0.004, dt),
      -14,
      14
    );

    // 12. Head Look IK
    let targetHeadLook = 0;
    if (
      state.landHardTimer <= 0 &&
      !isSprintingActive &&
      !ctx.lookBehind &&
      !combat.attackModeActive &&
      combat.punchTimer <= 0
    ) {
      const angle = shortestAngleDiff(state.currentRotation, ctx.camYaw);
      const absA = Math.abs(angle);
      if (absA > THREE.MathUtils.degToRad(30) && absA < THREE.MathUtils.degToRad(150)) {
        targetHeadLook = angle;
      }
    }
    ctx.animRuntime.headLookYaw = THREE.MathUtils.damp(
      ctx.animRuntime.headLookYaw,
      targetHeadLook,
      8,
      dt
    );

    // 13. Determine Movement State + Minimalistic PlayIdleAnimations (no FALL on small step-offs, no walk/run when speed is ~0)
    const displacedHorizSpeed =
      Math.hypot(state.pos.x - preStepX, state.pos.z - preStepZ) / Math.max(0.004, dt);
    const finalHorizSpeed = Math.hypot(state.vel.x, state.vel.z);
    let effectiveSpeed = state.grounded
      ? Math.min(displacedHorizSpeed, finalHorizSpeed)
      : finalHorizSpeed;

    if (
      state.grounded &&
      (blockedAgainstWall || (wallContact && displacedHorizSpeed < 0.16 && state.moveBlendRatio > 0.2))
    ) {
      state.vel.x = 0;
      state.vel.z = 0;
      state.landStepTimer = 0;
      state.moveBlendRatio = THREE.MathUtils.damp(state.moveBlendRatio, 0, 24, dt);
      if (state.moveBlendRatio < 0.02) state.moveBlendRatio = 0;
      effectiveSpeed = 0;
    }

    state.lastResolvedSpeed = effectiveSpeed;

    const dropFloor = physics.getFloorHeightUnder(state.pos.x, state.pos.z, state.pos.y, 0.02);
    // GTA-style high-altitude freefall ragdoll when dropping steeply off towers (> ~4.8m drop, unless lining up a ladder catch)
    if (
      !state.grounded &&
      state.vel.y <= -13.6 &&
      state.airborneTime > 0.68 &&
      state.pos.y - dropFloor.y > 2.0 &&
      !this.ladder.isNearAnyLadder(state, physics)
    ) {
      const moveLen = Math.hypot(state.vel.x, state.vel.z);
      const dirX = moveLen > 0.15 ? state.vel.x / moveLen : Math.sin(state.currentRotation);
      const dirZ = moveLen > 0.15 ? state.vel.z / moveLen : Math.cos(state.currentRotation);
      this.ragdollBridge.startFallRagdoll(
        state,
        ragdollEngine,
        ctx.playerRagdoll,
        ctx.playerRig,
        dirX,
        dirZ,
        state.vel.x,
        state.vel.y,
        state.vel.z,
        false,
        false,
        false,
        'STANDARD',
        1.0,
        undefined,
        combat
      );
      return;
    }

    const showAirAnim =
      !state.grounded &&
      (state.jumpedIntoAir ||
        state.airborneTime > 0.2 ||
        (state.pos.y - dropFloor.y > 0.56 && state.vel.y < -1.8));

    const isBackwardLandingStep =
      !hasMoveInput &&
      state.landStepTimer > 0 &&
      state.landStepDirX * Math.sin(state.currentRotation) +
        state.landStepDirZ * Math.cos(state.currentRotation) <
        -0.35;

    const isStationary =
      effectiveSpeed < 0.08 ||
      (effectiveSpeed < 0.22 &&
        (!hasMoveInput || blockedAgainstWall || wallContact || state.moveBlendRatio > 0.35));

    if (isStationary && !hasMoveInput && state.landStepTimer > 0 && state.landStepDuration - state.landStepTimer > 0.12) {
      state.landStepTimer = 0;
    }

    if (showAirAnim) {
      state.state = state.vel.y > 0.6 ? 'JUMP' : 'FALL';
    } else if (state.landHardTimer > 0) {
      state.state = 'LAND_HARD';
    } else if (combat.punchTimer > 0) {
      state.idleQuirkTimer = 0;
      state.state = state.crouching ? 'CROUCH_IDLE' : 'IDLE';
    } else if (state.crouching) {
      state.state = !isStationary && effectiveSpeed > 0.12 ? 'CROUCH_WALK' : 'CROUCH_IDLE';
    } else if (state.exhaustedTimer > 0 && !isStationary && effectiveSpeed > 0.14) {
      state.state = 'EXHAUSTED_WALK';
    } else if (isStationary) {
      if (state.exhaustedTimer > 0) {
        state.state = 'EXHAUSTED';
      } else if (
        !hasMoveInput &&
        !combat.attackModeActive &&
        combat.punchTimer <= 0 &&
        state.idleQuirkTimer > 0
      ) {
        state.idleQuirkTimer = Math.max(0, state.idleQuirkTimer - dt);
        state.state = 'IDLE_QUIRK';
      } else if (!hasMoveInput && !combat.attackModeActive && combat.punchTimer <= 0) {
        const untouched = nowSec - state.lastInputTime;
        if (untouched > state.nextQuirkAt) {
          ctx.animRuntime.idleQuirkType = (ctx.animRuntime.idleQuirkType + 1) % 2;
          state.idleQuirkTimer = 2.2;
          state.nextQuirkAt = untouched + 18.0;
          state.state = 'IDLE_QUIRK';
        } else {
          state.state = 'IDLE';
        }
      } else {
        state.idleQuirkTimer = 0;
        state.state = 'IDLE';
      }
    } else if (movingBackward || isBackwardLandingStep || (state.moveBlendRatio <= 1.15 && effectiveSpeed < 1.95)) {
      state.idleQuirkTimer = 0;
      state.nextQuirkAt = 10.0;
      state.state = 'WALK';
    } else if (state.moveBlendRatio <= 1.95 && effectiveSpeed < 4.0) {
      state.idleQuirkTimer = 0;
      state.nextQuirkAt = 10.0;
      state.state = 'RUN';
    } else if (state.sprintMeter > 5.4 && isSprintingActive) {
      state.idleQuirkTimer = 0;
      state.nextQuirkAt = 10.0;
      state.state = 'TAP_SPRINT';
    } else {
      state.idleQuirkTimer = 0;
      state.nextQuirkAt = 10.0;
      state.state = 'SPRINT';
    }
  }
}
