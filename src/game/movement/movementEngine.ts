import * as THREE from 'three';
import { CombatContext, CombatEngine, CombatModeCheckContext } from '../combat';
import { PHYSICS_CONSTANTS, PhysicsEngine } from '../physics';
import { getPhysiqueModifiers } from '../physique';
import { DoorReachInfo, LadderPoseInfo } from '../animation';
import { PlayerRig } from '../playerModel';
import { ActiveHumanoidRagdoll, RagdollEngine } from '../ragdoll';
import {
  ClimbMode,
  ControllerSettings,
  isLegStrikeType,
  LadderVolume,
  MovementState,
  RollKind,
  SurfaceType,
  VaultTier,
} from '../types';
import { ClimbController } from './climbController';
import { DoorInteractionController } from './doorInteraction';
import { LadderController } from './ladderController';
import { LocomotionController } from './locomotionController';
import { RagdollBridgeController } from './ragdollBridge';
import { StaminaSprintController } from './staminaSprint';
import {
  CombatBridgeDeps,
  isBackwardInputHeld,
  isJumpControlCode,
  isSprintControlCode,
  JUMP_STAMINA_COST,
  MAX_STAMINA,
  MovementRuntimeState,
  MovementStepContext,
} from './types';

/**
 * Unified On-Foot Movement Engine (mirroring CPed / CPlayerPedData & CTaskSimple* locomotion tasks).
 * Coordinates specialized movement subsystems: Stamina/Sprint, Ladder, Climb/Vault,
 * Ragdoll Bridge, Door Interaction, and Ground/Air Locomotion.
 */
export class MovementEngine implements MovementRuntimeState {
  private readonly physics: PhysicsEngine;
  private readonly ragdollEngine: RagdollEngine;
  private readonly combat: CombatEngine;

  private readonly staminaSprint: StaminaSprintController;
  private readonly ladder: LadderController;
  private readonly climb: ClimbController;
  private readonly ragdollBridge: RagdollBridgeController;
  private readonly doorInteraction: DoorInteractionController;
  private readonly locomotion: LocomotionController;

  // Player Physics State (mirroring CPed / CPlayerPedData)
  public pos = new THREE.Vector3(10, 0.022, 0);
  public vel = new THREE.Vector3(0, 0, 0);
  public currentRotation = -Math.PI / 2;
  public aimingRotation = -Math.PI / 2;
  public grounded = true;
  public currentSurface: SurfaceType = 'asphalt';
  public state: MovementState = 'IDLE';

  // CPlayerPedData locomotion fields
  public moveBlendRatio = 0.0;
  public sprintMeter = 0.0;
  public health = 100.0;
  public maxHealth = 100.0;
  public recentDamage = 0;
  public recentDamageTimer = 0;
  public wasted = false;
  public wastedTimer = 0;
  public stamina = MAX_STAMINA;
  public exhaustedTimer = 0;
  public lastInputTime = 0;
  public idleQuirkTimer = 0;
  public nextQuirkAt = 10.0;

  // Action task timers (CTaskSimpleJump, CTaskSimpleClimb, CTaskSimpleDuck)
  public crouchWanted = false;
  public crouching = false;
  public jumpLaunchTimer = 0;
  public jumpLaunchPending = false;
  public landHardTimer = 0;
  public landHardDuration = 0.72;
  public landRollSpeed = 0;
  public landRollKind: RollKind | null = null;
  public landRollDirX = -1;
  public landRollDirZ = 0;
  public landStepTimer = 0;
  public landStepDuration = 0;
  public landStepStartSpeed = 0;
  public landStepDirX = -1;
  public landStepDirZ = 0;
  public rollJumpQueued = false;
  public jumpDiveChordQueued = false;
  public airKickChordQueued = false;
  public kickChordTimer = 0;
  public crouchChordTimer = 0;
  public crouchPreToggleWanted = false;
  public landingImpact = 0;
  public landingImpactSide = 0;
  public visualStepOffsetY = 0;
  public airborneTime = 0;
  public airborneStartY = 0;
  public jumpedIntoAir = false;
  public airKickBoostUsed = false;
  public prevRotation = -Math.PI / 2;
  public lastYawRate = 0;
  public lastResolvedSpeed = 0;
  public wallSlamTimer = 0;
  public wallSlamSide: 1 | -1 = 1;
  public readonly doorReachPose: DoorReachInfo = {
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    weight: 0,
    side: -1,
  };
  public doorBargeTimer = 0;
  public doorBargeDuration = 0.44;
  public doorBargeCooldown = 0;
  public doorBargeSide: 1 | -1 = -1;
  public doorBargeStrength = 1;

  // Watchtower ladder state
  public activeLadder: LadderVolume | null = null;
  public ladderMountTimer = 0;
  public ladderMountDuration = 0.32;
  public ladderMountStartPos = new THREE.Vector3();
  public ladderMountEndPos = new THREE.Vector3();
  public ladderExitTimer = 0;
  public ladderExitDuration = 0.44;
  public ladderExitStartPos = new THREE.Vector3();
  public ladderExitEndPos = new THREE.Vector3();
  public ladderCooldownTimer = 0;
  public ladderClimbSpeed = 0;
  public ladderAirCatch = false;
  public ladderAirCatchPeakSagY = 0;
  public ladderAirCatchEntryVelY = 0;
  public ladderAirCatchSide: 1 | -1 = 1;
  public ladderTopMount = false;
  public ladderDropQueued = false;
  public ladderSliding = false;

  // Multi-stage CTaskSimpleClimb state
  public climbTimer = 0;
  public climbDuration = 1.65;
  public climbMode: ClimbMode = 'TALL';
  public climbVaultTier: VaultTier = 'FAST';
  public climbExitSpeed = 0;
  public climbFromAir = false;
  public climbCounter = 0;
  public climbTargetYaw = 0;
  public climbStartPos = new THREE.Vector3();
  public climbStartVel = new THREE.Vector3();
  public climbHangPos = new THREE.Vector3();
  public climbEdgePos = new THREE.Vector3();
  public climbEndPos = new THREE.Vector3();
  public climbLeftHandWorld = new THREE.Vector3();
  public climbRightHandWorld = new THREE.Vector3();
  public climbInDir = new THREE.Vector3();
  public climbLedgeTopY = 0;

  // Locomotion input state
  public walkToggle = false;
  public hasActiveMoveInput = false;
  public sprintHeld = false;
  public jumpQueued = false;
  public spaceMountQueued = false;
  public sprintRollQueued = false;
  public manualRagdollQueued = false;
  public lastMoveFwd = 1;
  public lastMoveLeft = 0;
  public movingBackward = false;

  private readonly wallQueryDirTmp: {
    inputX: number;
    inputZ: number;
    hasMoveInput: boolean;
    movingBackward: boolean;
    desiredDirX: number;
    desiredDirZ: number;
    normFwd: number;
    normSide: number;
  } = {
    inputX: 0,
    inputZ: 0,
    hasMoveInput: false,
    movingBackward: false,
    desiredDirX: 0,
    desiredDirZ: 0,
    normFwd: 0,
    normSide: 0,
  };
  private readonly combatModeCheckTmp: CombatModeCheckContext = {
    grounded: true,
    rollJumpActive: false,
    jumpLaunchPending: false,
    activeLadder: false,
    climbActive: false,
    ragdollActive: false,
    wallSlamActive: false,
    landHardActive: false,
    doorBargeActive: false,
    wasted: false,
  };
  private activeCombatInfiniteStamina = false;
  private readonly combatSetRotation = (nextYaw: number): void => {
    this.currentRotation = nextYaw;
  };
  private readonly combatSpendStamina = (amount: number): void => {
    this.spendCombatStamina(amount, this.activeCombatInfiniteStamina);
  };
  private readonly combatClearIdleQuirk = (): void => {
    this.idleQuirkTimer = 0;
    this.nextQuirkAt = 10.0;
  };
  private combatContextTmp: CombatContext | null = null;
  private readonly sprintStepParamsTmp = {
    hasMoveInput: false,
    blockedAgainstWall: false,
    movingBackward: false,
    staminaDrainMult: 1,
    infiniteStamina: false,
    timeStep: 0,
    dt: 0,
  };
  private moveBlendParamsTmp: Parameters<LocomotionController['computeMoveBlendAndTargetSpeed']>[2] | null = null;
  private rotSkidParamsTmp: Parameters<LocomotionController['updateRotationAndSkid']>[2] | null = null;
  private readonly horizVelParamsTmp = {
    grounded: true,
    blockedAgainstWall: false,
    hasMoveInput: false,
    decelerating: false,
    strikeCommitted: false,
    desiredDirX: 0,
    desiredDirZ: 0,
    targetSpeed: 0,
    currentHorizSpeed: 0,
    punchLungeVelX: 0,
    punchLungeVelZ: 0,
  };
  private readonly charSweepParamsTmp = {
    wasGrounded: true,
    crouching: false,
    rollActive: false,
    rollJumpActive: false,
    jumpLaunchPending: false,
    currentRotation: 0,
    activeLadder: false,
    climbActive: false,
    ragdollActive: false,
    wallSlamActive: false,
    doorBargeCooldown: 0,
    sprintMeter: 0,
    preImpactSprintMeter: 0,
    jumpedIntoAir: false,
    airborneTime: 0,
    climbRejectedForRagdoll: false,
    airKickActive: false,
  };
  private headStateParamsTmp: Parameters<LocomotionController['updateHeadLookAndResolveState']>[4] | null = null;

  constructor(physics: PhysicsEngine, ragdollEngine: RagdollEngine, combat: CombatEngine) {
    this.physics = physics;
    this.ragdollEngine = ragdollEngine;
    this.combat = combat;

    this.staminaSprint = new StaminaSprintController();
    this.ladder = new LadderController(this.staminaSprint);
    this.climb = new ClimbController(this.staminaSprint);
    this.ragdollBridge = new RagdollBridgeController(this.staminaSprint);
    this.doorInteraction = new DoorInteractionController();
    this.locomotion = new LocomotionController(
      this.staminaSprint,
      this.climb,
      this.ladder,
      this.ragdollBridge
    );
  }

  public initHealth(muscle: number, fat: number): void {
    this.staminaSprint.initHealth(this, muscle, fat);
  }

  public updatePhysique(muscle: number, fat: number): void {
    this.staminaSprint.updatePhysique(this, muscle, fat);
  }

  public reset(settings: ControllerSettings, playerRagdoll: ActiveHumanoidRagdoll): void {
    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    this.pos.set(10, 0.022, 0);
    this.vel.set(0, 0, 0);
    this.currentRotation = -Math.PI / 2;
    this.aimingRotation = -Math.PI / 2;
    this.grounded = true;
    this.currentSurface = 'asphalt';
    this.moveBlendRatio = 0;
    this.sprintMeter = 0;
    this.crouchWanted = false;
    this.crouching = false;
    this.maxHealth = phys.maxHealth;
    this.health = this.maxHealth;
    this.recentDamage = 0;
    this.recentDamageTimer = 0;
    this.wasted = false;
    this.wastedTimer = 0;
    this.stamina = MAX_STAMINA;
    this.exhaustedTimer = 0;
    this.jumpLaunchTimer = 0;
    this.jumpLaunchPending = false;
    this.climbTimer = 0;
    this.climbVaultTier = 'FAST';
    this.climbExitSpeed = 0;
    this.landHardTimer = 0;
    this.landHardDuration = 0.72;
    this.landRollSpeed = 0;
    this.landRollKind = null;
    this.landRollDirX = -1;
    this.landRollDirZ = 0;
    this.landStepTimer = 0;
    this.landStepDuration = 0;
    this.landStepStartSpeed = 0;
    this.landStepDirX = -1;
    this.landStepDirZ = 0;
    this.rollJumpQueued = false;
    this.jumpDiveChordQueued = false;
    this.airKickChordQueued = false;
    this.kickChordTimer = 0;
    this.crouchChordTimer = 0;
    this.crouchPreToggleWanted = false;
    this.landingImpact = 0;
    this.landingImpactSide = 0;
    this.visualStepOffsetY = 0;
    this.airborneTime = 0;
    this.airborneStartY = 0.022;
    this.jumpedIntoAir = false;
    this.airKickBoostUsed = false;
    this.prevRotation = -Math.PI / 2;
    this.lastYawRate = 0;
    this.ragdollEngine.resetPlayerState(playerRagdoll);
    this.activeLadder = null;
    this.ladderMountTimer = 0;
    this.ladderMountDuration = 0.32;
    this.ladderExitTimer = 0;
    this.ladderCooldownTimer = 0;
    this.ladderClimbSpeed = 0;
    this.ladderAirCatch = false;
    this.ladderAirCatchPeakSagY = 0;
    this.ladderAirCatchEntryVelY = 0;
    this.ladderAirCatchSide = 1;
    this.ladderTopMount = false;
    this.ladderDropQueued = false;
    this.ladderSliding = false;
    this.spaceMountQueued = false;
    this.sprintRollQueued = false;
    this.manualRagdollQueued = false;
    this.idleQuirkTimer = 0;
    this.nextQuirkAt = 10.0;
    this.lastMoveFwd = 1;
    this.lastMoveLeft = 0;
    this.movingBackward = false;
    this.hasActiveMoveInput = false;
    this.lastResolvedSpeed = 0;
    this.wallSlamTimer = 0;
    this.wallSlamSide = 1;
    this.state = 'IDLE';
    this.doorBargeTimer = 0;
    this.doorBargeCooldown = 0;
    this.doorBargeSide = -1;
    this.doorBargeStrength = 1;
    this.combat.reset();
  }

  public getCombatModeCheckContext(): CombatModeCheckContext {
    const out = this.combatModeCheckTmp;
    out.grounded = this.grounded;
    out.rollJumpActive = this.rollJumpQueued;
    out.jumpLaunchPending = this.jumpLaunchPending;
    out.activeLadder = Boolean(this.activeLadder);
    out.climbActive = this.climbTimer > 0;
    out.ragdollActive = this.ragdollEngine.playerState.active;
    out.wallSlamActive = this.wallSlamTimer > 0;
    out.landHardActive = this.landHardTimer > 0;
    out.doorBargeActive = this.doorBargeTimer > 0;
    out.wasted = this.wasted;
    return out;
  }

  public createCombatContext(deps: CombatBridgeDeps): CombatContext {
    this.activeCombatInfiniteStamina = deps.infiniteStamina;
    const j = deps.playerRig.joints;
    if (!this.combatContextTmp) {
      this.combatContextTmp = {
        grounded: this.grounded,
        rollJumpActive: this.rollJumpQueued,
        jumpLaunchPending: this.jumpLaunchPending,
        activeLadder: Boolean(this.activeLadder),
        climbActive: this.climbTimer > 0,
        ragdollActive: this.ragdollEngine.playerState.active,
        wallSlamActive: this.wallSlamTimer > 0,
        landHardActive: this.landHardTimer > 0,
        doorBargeActive: this.doorBargeTimer > 0,
        wasted: this.wasted,
        pos: this.pos,
        currentRotation: this.currentRotation,
        setRotation: this.combatSetRotation,
        crouching: this.crouching,
        stamina: this.stamina,
        exhaustedTimer: this.exhaustedTimer,
        muscle: deps.muscle,
        infiniteStamina: deps.infiniteStamina,
        hasActiveMoveInput: this.hasActiveMoveInput,
        lastMoveFwd: this.lastMoveFwd,
        lastMoveLeft: this.lastMoveLeft,
        camYaw: deps.camYaw,
        camPitch: deps.camPitch,
        camCurrentPos: deps.camCurrentPos,
        camCurrentLook: deps.camCurrentLook,
        leftHandJoint: j.leftHand,
        rightHandJoint: j.rightHand,
        leftElbowJoint: j.leftElbow,
        rightElbowJoint: j.rightElbow,
        leftFootJoint: j.leftFoot,
        rightFootJoint: j.rightFoot,
        leftKneeJoint: j.leftKnee,
        rightKneeJoint: j.rightKnee,
        onSpendStamina: this.combatSpendStamina,
        onClearIdleQuirk: this.combatClearIdleQuirk,
        onSpawnImpactFx: deps.onSpawnImpactFx,
        onCameraImpactVel: deps.onCameraImpactVel,
      };
      return this.combatContextTmp;
    }

    const c = this.combatContextTmp;
    c.grounded = this.grounded;
    c.rollJumpActive = this.rollJumpQueued;
    c.jumpLaunchPending = this.jumpLaunchPending;
    c.activeLadder = Boolean(this.activeLadder);
    c.climbActive = this.climbTimer > 0;
    c.ragdollActive = this.ragdollEngine.playerState.active;
    c.wallSlamActive = this.wallSlamTimer > 0;
    c.landHardActive = this.landHardTimer > 0;
    c.doorBargeActive = this.doorBargeTimer > 0;
    c.wasted = this.wasted;
    c.pos = this.pos;
    c.currentRotation = this.currentRotation;
    c.crouching = this.crouching;
    c.stamina = this.stamina;
    c.exhaustedTimer = this.exhaustedTimer;
    c.muscle = deps.muscle;
    c.infiniteStamina = deps.infiniteStamina;
    c.hasActiveMoveInput = this.hasActiveMoveInput;
    c.lastMoveFwd = this.lastMoveFwd;
    c.lastMoveLeft = this.lastMoveLeft;
    c.camYaw = deps.camYaw;
    c.camPitch = deps.camPitch;
    c.camCurrentPos = deps.camCurrentPos;
    c.camCurrentLook = deps.camCurrentLook;
    c.leftHandJoint = j.leftHand;
    c.rightHandJoint = j.rightHand;
    c.leftElbowJoint = j.leftElbow;
    c.rightElbowJoint = j.rightElbow;
    c.leftFootJoint = j.leftFoot;
    c.rightFootJoint = j.rightFoot;
    c.leftKneeJoint = j.leftKnee;
    c.rightKneeJoint = j.rightKnee;
    c.onSpawnImpactFx = deps.onSpawnImpactFx;
    c.onCameraImpactVel = deps.onCameraImpactVel;
    return c;
  }

  public spendCombatStamina(amount: number, infiniteStamina: boolean): void {
    this.staminaSprint.spendCombatStamina(this, this.combat, amount, infiniteStamina);
  }

  public isBackwardInputHeld(keys: ReadonlySet<string>): boolean {
    return isBackwardInputHeld(keys);
  }

  public handleKeyDown(
    code: string,
    wasPressed: boolean,
    keys: ReadonlySet<string>,
    settings: ControllerSettings,
    nowSec: number,
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig,
    onResetPlayer: () => void,
    onCenterCamera: () => void
  ): void {
    this.lastInputTime = nowSec;
    if (wasPressed) return;

    if (this.wasted) {
      if ((code === 'Enter' || code === 'Space') && this.wastedTimer >= 0.5) {
        onResetPlayer();
      }
      return;
    }

    if (isSprintControlCode(code, settings)) {
      this.staminaSprint.handleSprintPressed(
        this,
        keys,
        this.combat,
        this.ragdollEngine.playerState.active
      );
    }

    if (code === 'Space' && !this.ragdollEngine.playerState.active) {
      this.spaceMountQueued = true;
    }

    if (isJumpControlCode(code, settings) && !this.ragdollEngine.playerState.active) {
      this.jumpQueued = true;
      if (this.crouchChordTimer > 0 && !isBackwardInputHeld(keys)) {
        this.jumpDiveChordQueued = true;
      }
      if (
        this.kickChordTimer > 0 ||
        (this.combat.punchTimer > 0 &&
          isLegStrikeType(this.combat.punchType) &&
          this.combat.getPunchProgress() < 0.24)
      ) {
        this.airKickChordQueued = true;
      }
    }

    if (code === 'KeyC') {
      if (this.ragdollEngine.playerState.active) {
        return;
      }
      if (this.activeLadder) {
        this.ladderDropQueued = true;
      } else if (!this.grounded && this.climbTimer <= 0) {
        const airSpd = Math.hypot(this.vel.x, this.vel.z);
        const airFwdDot =
          airSpd > 0.25
            ? this.vel.x * Math.sin(this.currentRotation) +
              this.vel.z * Math.cos(this.currentRotation)
            : 0;
        const diveYaw = airSpd > 0.35 ? Math.atan2(this.vel.x, this.vel.z) : this.currentRotation;
        const isEarlyChord = this.jumpedIntoAir && this.airborneTime < 0.16 && this.vel.y > 1.5;
        const diveBlocked =
          this.combat.attackModeActive ||
          isBackwardInputHeld(keys) ||
          (!isEarlyChord && airFwdDot < 1.2) ||
          this.physics.isDiveBlockedAhead(this.pos, diveYaw) ||
          !this.physics.hasOverheadClearance(
            this.pos.x,
            this.pos.y,
            this.pos.z,
            PHYSICS_CONSTANTS.STAND_HEIGHT
          ) ||
          (!isEarlyChord && airSpd < 1.55);
        if (!diveBlocked) {
          this.rollJumpQueued = true;
          if (isEarlyChord) {
            this.jumpDiveChordQueued = true;
          }
        }
      } else if ((this.jumpQueued || this.jumpLaunchPending) && !isBackwardInputHeld(keys)) {
        // Simultaneous Jump+C (Jump arrived first or during 65ms jump windup): queue dive instead of toggling crouch
        this.jumpDiveChordQueued = true;
        this.rollJumpQueued = true;
        this.sprintRollQueued = false;
        this.crouchWanted = false;
        this.crouching = false;
      } else {
        this.crouchPreToggleWanted = this.crouchWanted;
        this.crouchChordTimer = 0.13;
        this.sprintRollQueued = false;
        this.crouchWanted = !this.crouchWanted;
      }
    }

    if (code === 'CapsLock') {
      this.walkToggle = !this.walkToggle;
    }

    if (code === 'KeyR') {
      onCenterCamera();
    }

    if (code === 'KeyG' && (!this.ragdollEngine.playerState.active || playerRagdoll.mode === 'GET_UP')) {
      this.manualRagdollQueued = true;
    }
  }

  public handleKickPressed(): boolean {
    if (
      this.ragdollEngine.playerState.active ||
      this.wasted ||
      this.activeLadder ||
      this.climbTimer > 0
    ) {
      return false;
    }
    if (this.jumpQueued || this.jumpLaunchPending) {
      this.airKickChordQueued = true;
      return true;
    }
    if (this.grounded) {
      this.kickChordTimer = 0.12;
    }
    return false;
  }

  public handleKeyUp(code: string, settings: ControllerSettings): void {
    if (isSprintControlCode(code, settings)) {
      this.sprintHeld = false;
    }
  }

  public clearInputs(): void {
    this.sprintHeld = false;
    this.combat.setAttackModeHeld(false);
    this.combat.cancel();
  }

  public getRenderY(): number {
    return !this.climbTimer && !this.activeLadder && !this.ragdollEngine.playerState.active
      ? this.pos.y + this.visualStepOffsetY
      : this.pos.y;
  }

  public buildLadderPoseInfo(): LadderPoseInfo | null {
    return this.ladder.buildLadderPoseInfo(this);
  }

  public computeDoorReachPose(): DoorReachInfo | null {
    return this.doorInteraction.computeDoorReachPose(
      this,
      this.physics,
      this.ragdollEngine,
      this.combat
    );
  }

  public step(dt: number, nowSec: number, ctx: MovementStepContext): void {
    const timeStep = dt * 50.0;
    this.prevRotation = this.currentRotation;
    if (this.ladderCooldownTimer > 0) {
      this.ladderCooldownTimer = Math.max(0, this.ladderCooldownTimer - dt);
    }
    if (this.recentDamageTimer > 0) {
      this.recentDamageTimer = Math.max(0, this.recentDamageTimer - dt);
      if (this.recentDamageTimer === 0) {
        this.recentDamage = 0;
      }
    }
    if (this.exhaustedTimer > 0) {
      this.exhaustedTimer = Math.max(0, this.exhaustedTimer - dt);
    }
    if (this.doorBargeTimer > 0) {
      this.doorBargeTimer = Math.max(0, this.doorBargeTimer - dt);
    }
    if (this.doorBargeCooldown > 0) {
      this.doorBargeCooldown = Math.max(0, this.doorBargeCooldown - dt);
    }
    if (this.crouchChordTimer > 0) {
      this.crouchChordTimer = Math.max(0, this.crouchChordTimer - dt);
    }
    if (this.kickChordTimer > 0) {
      this.kickChordTimer = Math.max(0, this.kickChordTimer - dt);
    }
    this.combat.tickTimers(dt);

    this.physics.stepWorld(dt);
    this.ragdollEngine.resolveAllInterRagdollCollisions();

    // 00. Process queued manual ragdoll (KeyG) cleanly on step boundary so Space+G never desyncs or sky-launches
    if (this.manualRagdollQueued) {
      this.manualRagdollQueued = false;
      if (!this.wasted && !this.activeLadder && this.climbTimer <= 0) {
        this.jumpQueued = false;
        this.spaceMountQueued = false;
        this.jumpLaunchPending = false;
        this.jumpLaunchTimer = 0;

        if (!this.ragdollEngine.playerState.active) {
          ctx.playerRig.joints.root.position.set(this.pos.x, this.pos.y, this.pos.z);
          ctx.playerRig.joints.root.rotation.y = this.currentRotation;
          this.ragdollBridge.triggerManualRagdoll(
            this,
            this.ragdollEngine,
            this.combat,
            ctx.playerRagdoll,
            ctx.playerRig
          );
          return;
        } else if (ctx.playerRagdoll.mode === 'GET_UP') {
          this.ragdollBridge.clearTransientActions(this, this.combat);
          ctx.playerRagdoll.interruptGetUp(
            Math.sin(this.currentRotation) * 2.4,
            -0.8,
            Math.cos(this.currentRotation) * 2.4,
            4.2
          );
          this.ragdollEngine.playerState.onGround = false;
        }
      }
    }

    // 0. Wasted check & Heavy GTA-Style 11-Segment Articulated Rigid-Body Ragdoll & Floor Get-Up
    if (
      this.ragdollBridge.stepWastedAndActiveRagdoll(
        this,
        this.physics,
        this.ragdollEngine,
        this.combat,
        dt,
        ctx
      )
    ) {
      if (this.ragdollEngine.playerState.active && !this.wasted) {
        this.ladder.tryAutoGrabLadderFromRagdoll(
          this,
          this.physics,
          this.ragdollEngine,
          ctx.playerRagdoll,
          ctx.settings,
          ctx.onCameraImpactVel,
          ctx.resetAnimRuntime,
          this.combat
        );
      }
      return;
    }

    // 0a. Rotating Ragdoll Sweeper Machine Impact Check
    if (
      this.ragdollBridge.checkSweeperImpact(
        this,
        this.physics,
        this.ragdollEngine,
        this.combat,
        ctx
      )
    ) {
      return;
    }

    // 0b. Active Precision Ladder Climbing (smooth mount + climb + smooth deck step-off)
    if (this.ladder.stepActiveLadder(this, this.combat, dt, ctx)) {
      return;
    }

    // 1. Camera-relative directional input & wall-slide contact
    const dir = this.locomotion.resolveDirectionalInput(this, ctx.keys, ctx.camYaw);
    const rollDirX = this.landHardTimer > 0 ? this.landRollDirX : Math.sin(this.currentRotation);
    const rollDirZ = this.landHardTimer > 0 ? this.landRollDirZ : Math.cos(this.currentRotation);
    const preStrikeCommitted =
      this.combat.punchTimer > 0 && this.combat.getPunchProgress() < 0.78;
    const preLungeSpeed = preStrikeCommitted
      ? Math.hypot(this.combat.punchLungeVelX, this.combat.punchLungeVelZ)
      : 0;
    let wallQueryDir = dir;
    if (this.landHardTimer > 0 || preStrikeCommitted || (this.landStepTimer > 0 && !dir.hasMoveInput)) {
      const wq = this.wallQueryDirTmp;
      wq.inputX = dir.inputX;
      wq.inputZ = dir.inputZ;
      wq.movingBackward = dir.movingBackward;
      wq.normFwd = dir.normFwd;
      wq.normSide = dir.normSide;
      if (this.landHardTimer > 0) {
        wq.hasMoveInput = true;
        wq.desiredDirX = rollDirX;
        wq.desiredDirZ = rollDirZ;
      } else if (preStrikeCommitted) {
        wq.hasMoveInput = preLungeSpeed > 0.05;
        wq.desiredDirX =
          preLungeSpeed > 0.05
            ? this.combat.punchLungeVelX / preLungeSpeed
            : Math.sin(this.currentRotation);
        wq.desiredDirZ =
          preLungeSpeed > 0.05
            ? this.combat.punchLungeVelZ / preLungeSpeed
            : Math.cos(this.currentRotation);
      } else {
        wq.hasMoveInput = true;
        wq.desiredDirX = this.landStepDirX;
        wq.desiredDirZ = this.landStepDirZ;
      }
      wallQueryDir = wq;
    }
    const wall = this.locomotion.resolveWallContact(this, this.physics, wallQueryDir);
    const {
      desiredDirX,
      desiredDirZ,
      blockedAgainstWall,
      wallContact,
      wallBlockNx,
      wallBlockNz,
      wallBlockMaxBoxY,
      wallBlockMinBoxY,
    } = wall;

    // 1b. Active High-Speed Wall Slam Stagger & Rebound
    if (this.locomotion.stepWallSlamState(this, this.physics, this.combat, dt, ctx.animRuntime)) {
      return;
    }

    // 2. Continuous C1-Smooth Climb / Vault / Step-Over Spline (zero start/mid/end snap)
    if (
      this.climb.stepActiveClimb(
        this,
        this.combat,
        dir.hasMoveInput,
        desiredDirX,
        desiredDirZ,
        dt,
        ctx
      )
    ) {
      return;
    }

    // 3. Two-stage Jump Launch Delay
    if (
      this.locomotion.stepJumpLaunchDelay(
        this,
        this.physics,
        this.combat,
        dir.hasMoveInput,
        desiredDirX,
        desiredDirZ,
        dir.movingBackward,
        dt,
        ctx
      )
    ) {
      return;
    }

    // 3a. Immediate early-air Jump+C chord conversion into full forward dive
    if (!this.grounded && this.jumpDiveChordQueued) {
      this.jumpDiveChordQueued = false;
      const chordDiveYaw = dir.hasMoveInput
        ? Math.atan2(desiredDirX, desiredDirZ)
        : this.currentRotation;
      if (
        this.jumpedIntoAir &&
        this.airborneTime < 0.16 &&
        this.vel.y > 1.5 &&
        !dir.movingBackward &&
        !this.combat.attackModeActive &&
        this.climbTimer <= 0 &&
        !this.activeLadder &&
        (ctx.settings.infiniteStamina || this.exhaustedTimer <= 0) &&
        this.physics.hasOverheadClearance(
          this.pos.x,
          this.pos.y,
          this.pos.z,
          PHYSICS_CONSTANTS.STAND_HEIGHT
        ) &&
        !this.physics.isDiveBlockedAhead(this.pos, chordDiveYaw)
      ) {
        this.locomotion.executeRollJumpLaunch(
          this,
          this.physics,
          desiredDirX,
          desiredDirZ,
          ctx.settings,
          JUMP_STAMINA_COST
        );
      } else {
        this.rollJumpQueued = false;
      }
    }

    // 3b. GTA-Style Grounded Attack Mode & Boxing Punch Stepping (delegated to CombatEngine)
    const combatCtx = this.createCombatContext({
      camYaw: ctx.camYaw,
      camPitch: ctx.camPitch,
      camCurrentPos: ctx.camCurrentPos,
      camCurrentLook: ctx.camCurrentLook,
      muscle: ctx.settings.muscle,
      infiniteStamina: ctx.settings.infiniteStamina,
      playerRig: ctx.playerRig,
      onSpawnImpactFx: ctx.onSpawnImpactFx,
      onCameraImpactVel: ctx.onCameraImpactVel,
    });
    this.combat.step(combatCtx, dt);

    if (!this.grounded && this.combat.punchTimer > 0 && isLegStrikeType(this.combat.punchType)) {
      if (!this.airKickBoostUsed) {
        this.airKickBoostUsed = true;
        if (this.vel.y > -3.2 && this.vel.y < 3.8) {
          this.vel.y = Math.min(4.2, this.vel.y + 1.05);
        }
        const fX = Math.sin(this.currentRotation);
        const fZ = Math.cos(this.currentRotation);
        const fSpd = this.vel.x * fX + this.vel.z * fZ;
        if (fSpd < 2.6) {
          const add = Math.min(1.5, 2.6 - fSpd);
          this.vel.x += fX * add;
          this.vel.z += fZ * add;
        }
      }
    }

    // 4. Crouch Clearance Enforcement
    this.locomotion.enforceCrouchClearance(this, this.physics);

    // 5. Sprint Meter, Stamina & San Andreas Physique Speed Scaling
    const preImpactSprintMeter = this.sprintMeter;
    const preImpactSpeed = Math.max(this.lastResolvedSpeed, Math.hypot(this.vel.x, this.vel.z));
    const isWallOverheadBeam =
      wallBlockMinBoxY >= this.pos.y + 0.92 &&
      wallBlockMinBoxY <= this.pos.y + 1.79 &&
      wallBlockMaxBoxY - wallBlockMinBoxY <= 0.75;
    const isTallSolidWall =
      preImpactSprintMeter > 5.0 &&
      preImpactSpeed >= 2.75 &&
      wallBlockMaxBoxY >= this.pos.y + 1.62 &&
      wallBlockMinBoxY <= this.pos.y + 1.48;

    if (
      blockedAgainstWall &&
      this.grounded &&
      !this.crouching &&
      !dir.movingBackward &&
      !this.jumpQueued &&
      !this.jumpLaunchPending &&
      ((isWallOverheadBeam && preImpactSpeed >= 2.05) || isTallSolidWall)
    ) {
      this.ragdollBridge.triggerWallSlam(
        this,
        this.ragdollEngine,
        wallBlockNx,
        wallBlockNz,
        preImpactSpeed,
        ctx.playerRagdoll,
        ctx.playerRig,
        ctx.animRuntime,
        ctx.onCameraImpactVel,
        ctx.onSpawnImpactFx,
        ctx.settings,
        ctx.onWasted,
        isWallOverheadBeam ? 'UPPER_BONK' : 'WALL_SLAM',
        this.vel.x,
        this.vel.z,
        this.combat
      );
      return;
    }

    const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
    const fatSpeedMult = phys.moveSpeedMult;
    const staminaDrainMult = phys.staminaDrainMult;

    if (this.landHardTimer > 0) {
      this.landHardTimer = Math.max(0, this.landHardTimer - dt);
      if (this.landHardTimer === 0) {
        this.landRollKind = null;
        if (
          !this.physics.hasOverheadClearance(
            this.pos.x,
            this.pos.y,
            this.pos.z,
            PHYSICS_CONSTANTS.STAND_HEIGHT
          )
        ) {
          this.crouching = true;
        }
      }
    }
    if (this.landingImpact > 0) {
      this.landingImpact = Math.max(0, this.landingImpact - dt * 2.6);
      if (this.landingImpact === 0) this.landingImpactSide = 0;
    }
    if (this.landStepTimer > 0) {
      this.landStepTimer = Math.max(0, this.landStepTimer - dt);
      const opposingSteer =
        dir.hasMoveInput &&
        dir.desiredDirX * this.landStepDirX + dir.desiredDirZ * this.landStepDirZ < -0.25;
      if (
        !this.grounded ||
        this.landHardTimer > 0 ||
        this.crouching ||
        this.crouchWanted ||
        this.combat.attackModeActive ||
        this.combat.punchTimer > 0 ||
        this.climbTimer > 0 ||
        Boolean(this.activeLadder) ||
        this.wallSlamTimer > 0 ||
        blockedAgainstWall ||
        opposingSteer
      ) {
        this.landStepTimer = 0;
      }
    }

    const strikeCommitted =
      this.combat.punchTimer > 0 && this.combat.getPunchProgress() < 0.78;

    const sp = this.sprintStepParamsTmp;
    sp.hasMoveInput = strikeCommitted ? false : dir.hasMoveInput;
    sp.blockedAgainstWall = blockedAgainstWall;
    sp.movingBackward = strikeCommitted ? false : dir.movingBackward;
    sp.staminaDrainMult = staminaDrainMult;
    sp.infiniteStamina = ctx.settings.infiniteStamina;
    sp.timeStep = timeStep;
    sp.dt = dt;
    const isSprintingActive = this.staminaSprint.stepSprintAndStamina(this, this.combat, sp);

    this.sprintRollQueued = false;

    // 6. Space-to-Mount Ladder / Jump / Climb / Combat Roll Trigger
    if (this.spaceMountQueued && this.landHardTimer <= 0 && !this.combat.attackModeActive) {
      this.spaceMountQueued = false;
      const mounted = this.ladder.tryMountLadderWithSpace(
        this,
        this.physics,
        ctx.settings,
        ctx.onCameraImpactVel
      );
      if (mounted) {
        this.jumpQueued = false;
        this.jumpDiveChordQueued = false;
        this.state = 'LADDER_CLIMB';
        return;
      }
    } else {
      this.spaceMountQueued = false;
    }

    if (this.jumpQueued) {
      this.jumpQueued = false;
      const rollProgCur =
        this.landHardTimer > 0
          ? 1 - this.landHardTimer / Math.max(0.01, this.landHardDuration)
          : 1;
      const isIncipientChordRoll =
        this.crouchChordTimer > 0 &&
        this.landRollKind === 'PARKOUR' &&
        this.landHardTimer > 0 &&
        rollProgCur < 0.24;
      const canExitRollJump =
        this.landHardTimer <= 0 || rollProgCur >= 0.80 || isIncipientChordRoll;

      if (this.grounded && canExitRollJump) {
        const canActionStamina = ctx.settings.infiniteStamina || this.exhaustedTimer <= 0;
        const hasStandClearance = this.physics.hasOverheadClearance(
          this.pos.x,
          this.pos.y,
          this.pos.z,
          PHYSICS_CONSTANTS.STAND_HEIGHT
        );
        const chordDive = this.jumpDiveChordQueued || this.crouchChordTimer > 0;
        const diveYaw = dir.hasMoveInput
          ? Math.atan2(desiredDirX, desiredDirZ)
          : this.currentRotation;
        const diveBlocked = this.physics.isDiveBlockedAhead(this.pos, diveYaw);

        if (this.combat.attackModeActive && canActionStamina) {
          this.jumpDiveChordQueued = false;
          this.crouchChordTimer = 0;
          this.locomotion.triggerCombatRoll(this, dir, this.combat, ctx.settings, ctx.camYaw, ctx);
        } else if (
          !dir.movingBackward &&
          ((this.crouching && dir.hasMoveInput) || chordDive) &&
          canActionStamina &&
          hasStandClearance &&
          !diveBlocked
        ) {
          this.locomotion.executeRollJumpLaunch(
            this,
            this.physics,
            desiredDirX,
            desiredDirZ,
            ctx.settings
          );
        } else {
          this.jumpDiveChordQueued = false;
          this.rollJumpQueued = false;
          if (this.landHardTimer > 0) {
            this.landHardTimer = 0;
            this.landRollKind = null;
          }
          if (this.crouching && hasStandClearance) {
            this.crouching = false;
            this.crouchWanted = false;
          }
          const canJumpStamina =
            canActionStamina ||
            Boolean(this.climb.tryFindClimbableLedge(this, this.physics, false, ctx.settings));
          if (!this.crouching && canJumpStamina) {
            const cycle = ((ctx.animRuntime.gaitPhase / (Math.PI * 2)) % 1 + 1) % 1;
            ctx.animRuntime.jumpLaunchFoot = (cycle + 0.367) % 1 >= 0.5 ? 1 : 0;
            this.landStepTimer = 0;
            this.jumpLaunchPending = true;
            this.jumpLaunchTimer = this.airKickChordQueued ? 0.025 : 0.065;
            return;
          }
        }
      }
    }

    // Airborne ladder auto-grab (triggers before mid-air ledge climb when eligible)
    if (
      !this.grounded &&
      this.ladder.tryAutoGrabLadderInAir(
        this,
        this.physics,
        this.ragdollEngine,
        ctx.settings,
        ctx.onCameraImpactVel
      )
    ) {
      this.jumpQueued = false;
      this.state = 'LADDER_CLIMB';
      return;
    }

    // Mid-air jumped ledge catch vs ragdoll impact arbitration
    let climbRejectedForRagdoll = false;
    if (!this.grounded && this.vel.y > -7.2 && this.vel.y < 7.2) {
      const climbEval = this.climb.evaluateAirClimbOrRagdoll(this, this.physics, ctx.settings);
      if (climbEval.plan && dir.hasMoveInput && climbEval.plan.ledgeTopY - this.pos.y <= 1.85) {
        this.climb.startClimb(this, climbEval.plan, ctx.animRuntime);
        return;
      }
      climbRejectedForRagdoll = climbEval.ragdollPreferred;
    }

    // 7. Move Blend Ratio & Speed
    if (!this.moveBlendParamsTmp) {
      this.moveBlendParamsTmp = {
        keys: ctx.keys,
        hasMoveInput: dir.hasMoveInput,
        blockedAgainstWall,
        movingBackward: dir.movingBackward,
        isSprintingActive,
        normFwd: dir.normFwd,
        normSide: dir.normSide,
        fatSpeedMult,
        dt,
      };
    } else {
      this.moveBlendParamsTmp.keys = ctx.keys;
      this.moveBlendParamsTmp.hasMoveInput = dir.hasMoveInput;
      this.moveBlendParamsTmp.blockedAgainstWall = blockedAgainstWall;
      this.moveBlendParamsTmp.movingBackward = dir.movingBackward;
      this.moveBlendParamsTmp.isSprintingActive = isSprintingActive;
      this.moveBlendParamsTmp.normFwd = dir.normFwd;
      this.moveBlendParamsTmp.normSide = dir.normSide;
      this.moveBlendParamsTmp.fatSpeedMult = fatSpeedMult;
      this.moveBlendParamsTmp.dt = dt;
    }
    const targetSpeedBase = this.locomotion.computeMoveBlendAndTargetSpeed(
      this,
      this.combat,
      this.moveBlendParamsTmp
    );

    // 8. Camera-Aligned Movement Rotation + Idle Freelook
    const currentHorizSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (!this.rotSkidParamsTmp) {
      this.rotSkidParamsTmp = {
        hasMoveInput: dir.hasMoveInput,
        blockedAgainstWall,
        movingBackward: dir.movingBackward,
        desiredDirX,
        desiredDirZ,
        currentHorizSpeed,
        targetSpeed: targetSpeedBase,
        camYaw: ctx.camYaw,
        dt,
        animRuntime: ctx.animRuntime,
      };
    } else {
      this.rotSkidParamsTmp.hasMoveInput = dir.hasMoveInput;
      this.rotSkidParamsTmp.blockedAgainstWall = blockedAgainstWall;
      this.rotSkidParamsTmp.movingBackward = dir.movingBackward;
      this.rotSkidParamsTmp.desiredDirX = desiredDirX;
      this.rotSkidParamsTmp.desiredDirZ = desiredDirZ;
      this.rotSkidParamsTmp.currentHorizSpeed = currentHorizSpeed;
      this.rotSkidParamsTmp.targetSpeed = targetSpeedBase;
      this.rotSkidParamsTmp.camYaw = ctx.camYaw;
      this.rotSkidParamsTmp.dt = dt;
      this.rotSkidParamsTmp.animRuntime = ctx.animRuntime;
    }
    const targetSpeed = this.locomotion.updateRotationAndSkid(
      this,
      this.combat,
      this.rotSkidParamsTmp
    );

    // 9. Horizontal Velocity Integration
    const rollActive = this.landHardTimer > 0;
    const rollProg = rollActive
      ? THREE.MathUtils.clamp(1 - this.landHardTimer / Math.max(0.01, this.landHardDuration), 0, 1)
      : 0;
    const isCombatRoll = rollActive && this.landRollKind !== null && this.landRollKind !== 'PARKOUR';
    const steerRollExit =
      rollActive && !isCombatRoll && rollProg >= 0.78 && dir.hasMoveInput && !dir.movingBackward;
    const moveDirX = rollActive
      ? steerRollExit
        ? dir.desiredDirX
        : this.landRollDirX
      : desiredDirX;
    const moveDirZ = rollActive
      ? steerRollExit
        ? dir.desiredDirZ
        : this.landRollDirZ
      : desiredDirZ;
    const airKickActive =
      !this.grounded &&
      this.combat.punchTimer > 0 &&
      isLegStrikeType(this.combat.punchType);
    const landStepActive = this.landStepTimer > 0 && this.grounded && !rollActive;
    const landStepPassive = landStepActive && !dir.hasMoveInput;
    const integDirX = landStepPassive ? this.landStepDirX : moveDirX;
    const integDirZ = landStepPassive ? this.landStepDirZ : moveDirZ;

    const hv = this.horizVelParamsTmp;
    hv.grounded = this.grounded;
    hv.blockedAgainstWall = blockedAgainstWall;
    hv.hasMoveInput = strikeCommitted ? false : dir.hasMoveInput || rollActive || landStepActive;
    hv.decelerating = landStepPassive;
    hv.strikeCommitted = strikeCommitted;
    hv.desiredDirX = integDirX;
    hv.desiredDirZ = integDirZ;
    hv.targetSpeed = targetSpeed;
    hv.currentHorizSpeed = currentHorizSpeed;
    hv.punchLungeVelX = this.combat.punchLungeVelX;
    hv.punchLungeVelZ = this.combat.punchLungeVelZ;
    this.physics.integrateHorizontalVelocity(this.vel, hv, dt);

    // 10. Gravity, Sub-stepped Vertical Floor Sweep (before horizontal resolve!), Step-Down & Heavy Floor Impact
    const wasGrounded = this.grounded;
    const cs = this.charSweepParamsTmp;
    cs.wasGrounded = wasGrounded;
    cs.crouching = this.crouching;
    cs.rollActive = rollActive;
    cs.rollJumpActive = this.rollJumpQueued;
    cs.jumpLaunchPending = this.jumpLaunchPending;
    cs.currentRotation = this.currentRotation;
    cs.activeLadder = Boolean(this.activeLadder);
    cs.climbActive = this.climbTimer > 0;
    cs.ragdollActive = this.ragdollEngine.playerState.active;
    cs.wallSlamActive = this.wallSlamTimer > 0;
    cs.doorBargeCooldown = this.doorBargeCooldown;
    cs.sprintMeter = this.sprintMeter;
    cs.preImpactSprintMeter = preImpactSprintMeter;
    cs.jumpedIntoAir = this.jumpedIntoAir;
    cs.airborneTime = this.airborneTime;
    cs.climbRejectedForRagdoll = climbRejectedForRagdoll;
    cs.airKickActive = airKickActive;
    const sweep = this.physics.stepCharacterBody(this.pos, this.vel, cs, dt);

    if (sweep.doorBargeEvent) {
      this.doorInteraction.applyDoorBargeEvent(this, sweep.doorBargeEvent, ctx);
    }

    if (sweep.wallSlamHit) {
      this.ragdollBridge.triggerWallSlam(
        this,
        this.ragdollEngine,
        sweep.wallSlamHit.nx,
        sweep.wallSlamHit.nz,
        sweep.wallSlamHit.inwardSpeed,
        ctx.playerRagdoll,
        ctx.playerRig,
        ctx.animRuntime,
        ctx.onCameraImpactVel,
        ctx.onSpawnImpactFx,
        ctx.settings,
        ctx.onWasted,
        sweep.wallSlamHit.kind ?? 'WALL_SLAM',
        this.vel.x,
        this.vel.z,
        this.combat
      );
      return;
    }

    if (sweep.airBangHit) {
      this.ragdollBridge.triggerJumpBang(
        this,
        this.ragdollEngine,
        sweep.airBangHit,
        ctx.playerRagdoll,
        ctx.playerRig,
        ctx.animRuntime,
        ctx.onCameraImpactVel,
        ctx.onSpawnImpactFx,
        ctx.settings,
        ctx.onWasted,
        this.combat
      );
      return;
    }

    // Cancel dive pose immediately if a crate/wall/stair riser stopped horizontal dive momentum
    if (this.rollJumpQueued && !sweep.supported) {
      const airHorizVel = Math.hypot(this.vel.x, this.vel.z);
      const diveForwardVel =
        this.vel.x * Math.sin(this.currentRotation) + this.vel.z * Math.cos(this.currentRotation);
      const airDisplacedHoriz =
        Math.hypot(this.pos.x - sweep.preStepX, this.pos.z - sweep.preStepZ) /
        Math.max(0.004, dt);
      if (
        airHorizVel < 1.35 ||
        diveForwardVel < 2.0 ||
        (this.airborneTime < 0.22 && airDisplacedHoriz < 1.35)
      ) {
        this.rollJumpQueued = false;
        this.jumpDiveChordQueued = false;
      }
    }

    if (
      this.locomotion.handleSweepSupportAndLanding(
        this,
        this.physics,
        this.ragdollEngine,
        this.combat,
        sweep,
        wasGrounded,
        dt,
        ctx
      )
    ) {
      return;
    }

    // 12 & 13. Head Look IK + Movement State Resolution
    if (!this.headStateParamsTmp) {
      this.headStateParamsTmp = {
        preStepX: sweep.preStepX,
        preStepZ: sweep.preStepZ,
        hasMoveInput: dir.hasMoveInput,
        blockedAgainstWall,
        wallContact,
        movingBackward: dir.movingBackward,
        isSprintingActive,
        dt,
        nowSec,
        ctx,
      };
    } else {
      this.headStateParamsTmp.preStepX = sweep.preStepX;
      this.headStateParamsTmp.preStepZ = sweep.preStepZ;
      this.headStateParamsTmp.hasMoveInput = dir.hasMoveInput;
      this.headStateParamsTmp.blockedAgainstWall = blockedAgainstWall;
      this.headStateParamsTmp.wallContact = wallContact;
      this.headStateParamsTmp.movingBackward = dir.movingBackward;
      this.headStateParamsTmp.isSprintingActive = isSprintingActive;
      this.headStateParamsTmp.dt = dt;
      this.headStateParamsTmp.nowSec = nowSec;
      this.headStateParamsTmp.ctx = ctx;
    }
    this.locomotion.updateHeadLookAndResolveState(
      this,
      this.physics,
      this.ragdollEngine,
      this.combat,
      this.headStateParamsTmp
    );
  }
}
