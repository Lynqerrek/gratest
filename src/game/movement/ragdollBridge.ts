import * as THREE from 'three';
import { CombatEngine } from '../combat';
import { AirBangHit, PHYSICS_CONSTANTS, PhysicsEngine } from '../physics';
import { AnimRuntimeState } from '../animation';
import { PlayerRig } from '../playerModel';
import { ActiveHumanoidRagdoll, LimpEntryStyle, RagdollEngine } from '../ragdoll';
import { ControllerSettings, MovementState } from '../types';
import { StaminaSprintController } from './staminaSprint';
import { MovementRuntimeState, MovementStepContext } from './types';

const { PLAYER_RADIUS, STAND_HEIGHT, CROUCH_HEIGHT, STEP_UP_MAX_AIR } = PHYSICS_CONSTANTS;

/**
 * Coordinates player ragdoll activation, Euphoria fall/get-up stepping,
 * rotating sweeper impacts, and high-speed sprint wall slams.
 */
export class RagdollBridgeController {
  private readonly staminaSprint: StaminaSprintController;
  private readonly ragRefTmp: {
    currentRotation: number;
    surface: MovementRuntimeState['currentSurface'];
    grounded: boolean;
  } = {
    currentRotation: 0,
    surface: 'asphalt',
    grounded: true,
  };
  private readonly ragSweepVelTmp = { x: 0, y: 0, z: 0 };
  private activeRagState: MovementRuntimeState | null = null;
  private activeRagPhysics: PhysicsEngine | null = null;
  private activeRagCombat: CombatEngine | null = null;
  private activeRagCtx: MovementStepContext | null = null;
  private readonly ragCallbacksTmp: Parameters<RagdollEngine['stepPlayerFall']>[7];

  constructor(staminaSprint: StaminaSprintController) {
    this.staminaSprint = staminaSprint;
    this.ragCallbacksTmp = {
      isWasted: () => Boolean(this.activeRagState?.wasted),
      getFloorHeightUnder: (x, z, y) =>
        this.activeRagPhysics!.getFloorHeightUnder(x, z, y, STEP_UP_MAX_AIR),
      onFallDamage: (impactSpeed, surface) => {
        const s = this.activeRagState!;
        const c = this.activeRagCtx!;
        this.staminaSprint.applyFallDamage(s, impactSpeed, c.settings, surface, c.onWasted);
      },
      onFloorImpact: (x, floorY, z, slapScale) => {
        const c = this.activeRagCtx!;
        c.onSpawnImpactFx(x, floorY, z, slapScale);
        c.onCameraImpactVel(-(slapScale * 3.2));
      },
      onRecovered: (pelvisX, floorY, pelvisZ, recoveredYaw, recoveryIk) => {
        const state = this.activeRagState!;
        if (state.wasted) return;
        const physics = this.activeRagPhysics!;
        const combat = this.activeRagCombat!;
        const ctx = this.activeRagCtx!;
        this.clearTransientActions(state, combat);
        physics.resetCollisionContacts();
        state.currentRotation = recoveredYaw;
        state.aimingRotation = recoveredYaw;
        state.prevRotation = recoveredYaw;
        state.lastYawRate = 0;
        const preservedPelvisY = ctx.playerRig.joints.pelvis.position.y;
        ctx.playerRig.applyBodyStats(ctx.settings.muscle, ctx.settings.fat);
        state.pos.set(pelvisX, floorY, pelvisZ);
        state.vel.set(0, 0, 0);
        state.grounded = true;
        state.airborneStartY = floorY;
        state.airborneTime = 0;
        state.jumpedIntoAir = false;
        state.visualStepOffsetY = 0;
        if (
          ctx.playerRagdoll.isGetUpLowRoof() ||
          !physics.hasOverheadClearance(state.pos.x, state.pos.y, state.pos.z, STAND_HEIGHT)
        ) {
          state.crouching = true;
          state.crouchWanted = false;
        } else {
          state.crouching = false;
          state.crouchWanted = false;
        }
        const nextState: MovementState = state.crouching ? 'CROUCH_IDLE' : 'IDLE';
        state.state = nextState;
        ctx.playerRig.joints.root.position.copy(state.pos);
        ctx.playerRig.joints.root.rotation.set(0, state.currentRotation, 0);
        ctx.resetAnimRuntime(nextState, preservedPelvisY, recoveryIk);
      },
    };
  }

  public clearTransientActions(state: MovementRuntimeState, combat?: CombatEngine): void {
    combat?.cancel();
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
    state.climbTimer = 0;
    state.activeLadder = null;
    state.ladderMountTimer = 0;
    state.ladderExitTimer = 0;
    state.ladderDropQueued = false;
    state.ladderSliding = false;
    state.idleQuirkTimer = 0;
    state.sprintMeter = 0;
    state.lastResolvedSpeed = 0;
    state.crouching = false;
    state.crouchWanted = false;
    state.moveBlendRatio = 0;
    state.manualRagdollQueued = false;
    state.airborneTime = 0;
    state.jumpedIntoAir = false;
    state.visualStepOffsetY = 0;
    state.hasActiveMoveInput = false;
    state.movingBackward = false;
    state.ladderAirCatch = false;
    state.ladderTopMount = false;
    state.ladderClimbSpeed = 0;
    state.climbFromAir = false;
    state.landHardDuration = 0.72;
  }

  public startFallRagdoll(
    state: MovementRuntimeState,
    ragdollEngine: RagdollEngine,
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig,
    dirX: number,
    dirZ: number,
    fallVelX = state.vel.x,
    fallVelY = state.vel.y,
    fallVelZ = state.vel.z,
    damageAlreadyApplied = false,
    wallSlam = false,
    diveTackle = false,
    limpStyle: LimpEntryStyle = 'STANDARD',
    obstacleRelTop = 1.0,
    sweepVel?: { x: number; y: number; z: number },
    combat?: CombatEngine
  ): void {
    playerRig.joints.root.position.set(state.pos.x, state.pos.y, state.pos.z);
    playerRig.joints.root.rotation.set(0, state.currentRotation, 0);

    ragdollEngine.startPlayerFall(
      playerRagdoll,
      playerRig.joints,
      state.pos,
      state.currentRotation,
      dirX,
      dirZ,
      fallVelX,
      fallVelY,
      fallVelZ,
      state.wasted,
      damageAlreadyApplied,
      wallSlam,
      diveTackle,
      limpStyle,
      obstacleRelTop,
      sweepVel
    );

    this.clearTransientActions(state, combat);
    state.grounded = false;
    state.visualStepOffsetY = 0;
    state.airborneTime = 0;
    state.jumpedIntoAir = false;
    state.state = 'RAGDOLL_FALL';
  }

  public triggerManualRagdoll(
    state: MovementRuntimeState,
    ragdollEngine: RagdollEngine,
    combat: CombatEngine,
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig
  ): void {
    combat.cancel();
    state.wallSlamTimer = 0;
    state.jumpLaunchPending = false;
    state.jumpQueued = false;
    state.spaceMountQueued = false;
    const fwdX = Math.sin(state.currentRotation);
    const fwdZ = Math.cos(state.currentRotation);
    const hSpd = Math.hypot(state.vel.x, state.vel.z);
    const dirX = hSpd > 0.2 ? state.vel.x / hSpd : fwdX;
    const dirZ = hSpd > 0.2 ? state.vel.z / hSpd : fwdZ;
    const justLaunched = !state.grounded && state.airborneTime < 0.12 && state.vel.y > 0;
    const diveBoost = state.grounded ? (hSpd > 1.0 ? 0.55 : 0.18) : (hSpd > 1.2 ? 0.35 : 0.10);
    const fallVx = state.vel.x * 0.85 + dirX * diveBoost;
    const fallVy = state.grounded || justLaunched
      ? 0.08
      : state.vel.y > 0
      ? Math.min(state.vel.y * 0.45, 2.0)
      : state.vel.y;
    const fallVz = state.vel.z * 0.85 + dirZ * diveBoost;
    state.sprintMeter = 0;
    this.startFallRagdoll(
      state,
      ragdollEngine,
      playerRagdoll,
      playerRig,
      dirX,
      dirZ,
      fallVx,
      fallVy,
      fallVz,
      false,
      false,
      false,
      'STANDARD',
      1.0,
      undefined,
      combat
    );
  }

  public triggerWallSlam(
    state: MovementRuntimeState,
    ragdollEngine: RagdollEngine,
    wallNx: number,
    wallNz: number,
    impactSpeed: number,
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig,
    animRuntime: AnimRuntimeState,
    onCameraImpactVel: (delta: number) => void,
    onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void,
    settings: ControllerSettings,
    onWasted: () => void,
    wallSlamKind: 'WALL_SLAM' | 'UPPER_BONK' | 'LOW_TRIP' = 'WALL_SLAM',
    preVelX = state.vel.x,
    preVelZ = state.vel.z,
    combat?: CombatEngine
  ): void {
    const len = Math.hypot(wallNx, wallNz);
    const nx = len > 1e-4 ? wallNx / len : -Math.sin(state.currentRotation);
    const nz = len > 1e-4 ? wallNz / len : -Math.cos(state.currentRotation);

    if (wallSlamKind === 'WALL_SLAM') {
      state.currentRotation = Math.atan2(-nx, -nz);
      state.aimingRotation = state.currentRotation;
    }

    state.sprintMeter = 0;
    state.moveBlendRatio = 0;
    state.lastResolvedSpeed = 0;
    state.jumpLaunchPending = false;
    state.jumpQueued = false;
    state.spaceMountQueued = false;
    animRuntime.turnLean = 0;

    const hitStrength = THREE.MathUtils.clamp((impactSpeed - 2.0) / 3.8, 0.50, 1.15);
    const wallTouchX = state.pos.x - nx * (PLAYER_RADIUS * 0.9);
    const wallTouchZ = state.pos.z - nz * (PLAYER_RADIUS * 0.9);
    const fxY = wallSlamKind === 'UPPER_BONK' ? state.pos.y + 1.52 : wallSlamKind === 'LOW_TRIP' ? state.pos.y + 0.45 : state.pos.y + 0.95;
    onSpawnImpactFx(wallTouchX, fxY, wallTouchZ, hitStrength * 0.92);

    const prevHealth = state.health;
    this.staminaSprint.applyKineticCollisionDamage(
      state,
      wallSlamKind === 'LOW_TRIP' ? impactSpeed * 0.80 : impactSpeed,
      settings,
      state.currentSurface,
      onWasted
    );
    const dealtDamage = state.health < prevHealth;

    state.wallSlamTimer = 0;
    onCameraImpactVel(-(2.8 + hitStrength * 1.8));

    const preSpd = Math.hypot(preVelX, preVelZ);
    const fwdX = preSpd > 0.25 ? preVelX / preSpd : -nx;
    const fwdZ = preSpd > 0.25 ? preVelZ / preSpd : -nz;

    if (wallSlamKind === 'UPPER_BONK') {
      state.pos.x += nx * 0.04;
      state.pos.z += nz * 0.04;
      this.startFallRagdoll(
        state,
        ragdollEngine,
        playerRagdoll,
        playerRig,
        fwdX,
        fwdZ,
        fwdX * Math.max(impactSpeed, preSpd, 2.8),
        0.15,
        fwdZ * Math.max(impactSpeed, preSpd, 2.8),
        dealtDamage,
        false,
        false,
        'UPPER_BONK',
        1.55,
        undefined,
        combat
      );
      return;
    }

    if (wallSlamKind === 'LOW_TRIP') {
      this.startFallRagdoll(
        state,
        ragdollEngine,
        playerRagdoll,
        playerRig,
        fwdX,
        fwdZ,
        fwdX * Math.max(impactSpeed, preSpd, 3.6),
        1.25,
        fwdZ * Math.max(impactSpeed, preSpd, 3.6),
        dealtDamage,
        false,
        false,
        'LOW_TRIP',
        0.65,
        undefined,
        combat
      );
      return;
    }

    // Nudge clear of the wall surface and slump down into GTA 5 Euphoria ragdoll
    state.pos.x += nx * 0.05;
    state.pos.z += nz * 0.05;
    const reboundHoriz = THREE.MathUtils.clamp(impactSpeed * 0.09, 0.20, 0.45);
    const fallVelX = nx * reboundHoriz;
    const fallVelY = -0.35;
    const fallVelZ = nz * reboundHoriz;

    this.startFallRagdoll(
      state,
      ragdollEngine,
      playerRagdoll,
      playerRig,
      nx,
      nz,
      fallVelX,
      fallVelY,
      fallVelZ,
      dealtDamage,
      true,
      false,
      'WALL_SLAM',
      1.0,
      undefined,
      combat
    );
  }

  public triggerJumpBang(
    state: MovementRuntimeState,
    ragdollEngine: RagdollEngine,
    hit: AirBangHit,
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig,
    animRuntime: AnimRuntimeState,
    onCameraImpactVel: (delta: number) => void,
    onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void,
    settings: ControllerSettings,
    onWasted: () => void,
    combat?: CombatEngine
  ): void {
    const horizLen = Math.hypot(hit.nx, hit.nz);
    const nx = horizLen > 1e-4 ? hit.nx / horizLen : -Math.sin(state.currentRotation);
    const nz = horizLen > 1e-4 ? hit.nz / horizLen : -Math.cos(state.currentRotation);

    this.clearTransientActions(state, combat);
    animRuntime.turnLean = 0;

    const hitStrength = THREE.MathUtils.clamp(
      (hit.inwardSpeed - 1.4) / 3.8,
      0.42,
      1.12
    );
    onSpawnImpactFx(hit.contactX, hit.contactY, hit.contactZ, hitStrength * 0.88);
    onCameraImpactVel(-(2.2 + hitStrength * 1.7));

    const relTop = hit.obstacleRelTop ?? 1.8;
    const relBot = hit.obstacleRelBot ?? 0;
    const isLowObstacleTrip =
      hit.kind === 'wall' &&
      relBot < 0.75 &&
      ((hit.isThinObstacle && relTop >= 0.16 && relTop <= 1.28) ||
        (relTop >= 0.16 && relTop <= 0.88));
    const isOverheadBonk =
      hit.kind === 'ceiling' || (hit.kind === 'wall' && relBot >= 1.0);
    const isOpenDoorDive = hit.kind === 'door' && !hit.doorBlocked;

    // GTA 5 kinetic collision damage: only genuinely fast, strong impacts into solid obstacles deal HP damage
    let dealtDamage = false;
    if (hit.kind !== 'dummy' && !isOpenDoorDive) {
      const impactDamageSpeed = isLowObstacleTrip
        ? hit.inwardSpeed * 0.82
        : hit.inwardSpeed;
      const prevHealth = state.health;
      this.staminaSprint.applyKineticCollisionDamage(
        state,
        impactDamageSpeed,
        settings,
        state.currentSurface,
        onWasted
      );
      dealtDamage = state.health < prevHealth;
    }

    const preSpd = Math.hypot(hit.preVx, hit.preVz);
    const fwdX = preSpd > 0.2 ? hit.preVx / preSpd : -nx;
    const fwdZ = preSpd > 0.2 ? hit.preVz / preSpd : -nz;
    const vn = hit.preVx * nx + hit.preVz * nz;
    const tanX = hit.preVx - vn * nx;
    const tanZ = hit.preVz - vn * nz;

    let dirX = nx;
    let dirZ = nz;
    let fallVelX: number;
    let fallVelY: number;
    let fallVelZ: number;
    let isWallSlamPose = false;
    let isDiveTackle = false;
    let limpStyle: LimpEntryStyle = 'STANDARD';

    if (isOverheadBonk) {
      // Overhead beam / ceiling lintel: upper body gets checked while legs swing forward underneath
      dirX = fwdX;
      dirZ = fwdZ;
      limpStyle = 'UPPER_BONK';
      fallVelX = hit.preVx;
      fallVelY = hit.kind === 'ceiling' ? -Math.max(0.9, hit.preVy * 0.28) : hit.preVy * 0.35;
      fallVelZ = hit.preVz;
    } else if (isLowObstacleTrip) {
      // Railing / low wall / crate clip: lower legs stop at the railing while upper body keeps moving over it
      dirX = fwdX;
      dirZ = fwdZ;
      limpStyle = 'LOW_TRIP';
      fallVelX = hit.preVx;
      fallVelY = hit.preVy;
      fallVelZ = hit.preVz;
    } else if (isOpenDoorDive) {
      // Bursting through a free-swinging door in mid-air: follow through forward instead of bouncing back
      dirX = fwdX;
      dirZ = fwdZ;
      isDiveTackle = true;
      limpStyle = 'DIVE_TACKLE';
      fallVelX = hit.preVx * 0.58 + tanX * 0.24;
      fallVelZ = hit.preVz * 0.58 + tanZ * 0.24;
      fallVelY = hit.preVy > 0 ? hit.preVy * 0.55 : Math.max(-5.5, hit.preVy * 0.85);
    } else if (hit.kind === 'dummy') {
      dirX = fwdX;
      dirZ = fwdZ;
      isDiveTackle = true;
      limpStyle = 'DIVE_TACKLE';

      if (hit.dummyKind === 'post') {
        // Glancing slide around floor-anchored padded post while keeping forward travel
        fallVelX = hit.preVx * 0.34 + tanX * 0.50;
        fallVelZ = hit.preVz * 0.34 + tanZ * 0.50;
        fallVelY =
          hit.preVy > 0 ? hit.preVy * 0.52 - 0.15 : Math.max(-5.5, hit.preVy * 0.85);
      } else {
        // GTA 5 NPC jump-tackle: carry forward in the exact direction you jumped
        fallVelX = hit.preVx * 0.62 + tanX * 0.22;
        fallVelZ = hit.preVz * 0.62 + tanZ * 0.22;
        fallVelY =
          hit.preVy > 0 ? hit.preVy * 0.62 : Math.max(-5.5, hit.preVy * 0.85);
      }
    } else {
      // Tall solid crate/wall or jammed door: zero backward launch, subtle tangential scrape & knee-buckling crumple
      const rebound = THREE.MathUtils.clamp(-vn * 0.02 + 0.02, 0.01, 0.05);
      fallVelX = nx * rebound + tanX * 0.45;
      fallVelZ = nz * rebound + tanZ * 0.45;
      fallVelY =
        hit.preVy > 0
          ? Math.min(0.35, hit.preVy * 0.16)
          : Math.max(-4.8, hit.preVy * 0.78 - 0.3);

      isWallSlamPose = true;
      limpStyle = 'WALL_SLAM';
      const nudgeDist = hit.kind === 'door' ? 0.07 : 0.02;
      state.pos.x += nx * nudgeDist;
      state.pos.z += nz * nudgeDist;
    }

    this.startFallRagdoll(
      state,
      ragdollEngine,
      playerRagdoll,
      playerRig,
      dirX,
      dirZ,
      fallVelX,
      fallVelY,
      fallVelZ,
      dealtDamage,
      isWallSlamPose,
      isDiveTackle,
      limpStyle,
      relTop,
      undefined,
      combat
    );
  }

  public stepWastedAndActiveRagdoll(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    combat: CombatEngine,
    dt: number,
    ctx: MovementStepContext
  ): boolean {
    if (state.wasted) {
      state.wastedTimer += dt;
      if (!ragdollEngine.playerState.active) {
        const moveLen = Math.hypot(state.vel.x, state.vel.z);
        const dirX = moveLen > 0.15 ? state.vel.x / moveLen : Math.sin(state.currentRotation);
        const dirZ = moveLen > 0.15 ? state.vel.z / moveLen : Math.cos(state.currentRotation);
        this.startFallRagdoll(
          state,
          ragdollEngine,
          ctx.playerRagdoll,
          ctx.playerRig,
          dirX,
          dirZ,
          state.vel.x,
          state.vel.y,
          state.vel.z,
          true,
          false,
          false,
          'STANDARD',
          1.0,
          undefined,
          combat
        );
      }
    }

    // 0. Heavy GTA-Style 17-Segment Articulated Rigid-Body Ragdoll & Floor Get-Up
    if (ragdollEngine.playerState.active) {
      combat.cancel();
      const ragRef = this.ragRefTmp;
      ragRef.currentRotation = state.currentRotation;
      ragRef.surface = state.currentSurface;
      ragRef.grounded = state.grounded;
      this.activeRagState = state;
      this.activeRagPhysics = physics;
      this.activeRagCombat = combat;
      this.activeRagCtx = ctx;
      const ragResult = ragdollEngine.stepPlayerFall(
        ctx.playerRagdoll,
        dt,
        state.pos,
        state.vel,
        ragRef,
        physics.world.dummies,
        state.wasted,
        this.ragCallbacksTmp
      );

      state.currentSurface = ragRef.surface;
      if (ragResult === 'RECOVERED') {
        return true;
      }

      if (ctx.playerRagdoll.mode === 'GET_UP' && !state.wasted) {
        const swHit = physics.checkPlayerSweeperHit(state.pos, state.vel, 1.60);
        if (swHit) {
          ctx.playerRagdoll.interruptGetUp(
            swHit.sweepVelX,
            Math.max(0.5, swHit.sweepVelY),
            swHit.sweepVelZ,
            Math.max(3.6, swHit.strength * 3.8)
          );
          ragdollEngine.playerState.onGround = false;
          ctx.onSpawnImpactFx(swHit.contactX, swHit.contactY, swHit.contactZ, swHit.strength);
          ctx.onCameraImpactVel(-(2.8 + swHit.strength * 1.4));
        } else {
          // Also let NPC/dummy collisions or high-speed rams interrupt GET_UP
          for (const dummy of physics.world.dummies) {
            if (dummy.health <= 0) continue;
            const dRag = dummy.getActiveRagdoll?.();
            if (dRag && dRag.mode !== 'CALM') continue;
            const dx = state.pos.x - dummy.x;
            const dz = state.pos.z - dummy.z;
            const dist = Math.hypot(dx, dz);
            const minD = PLAYER_RADIUS + dummy.radius;
            if (dist < minD && state.pos.y < dummy.baseY + dummy.height && state.pos.y + 1.5 > dummy.baseY) {
              const nx = dist > 1e-4 ? dx / dist : 1;
              const nz = dist > 1e-4 ? dz / dist : 0;
              ctx.playerRagdoll.interruptGetUp(nx * 2.2, 0.3, nz * 2.2, 3.2);
              ragdollEngine.playerState.onGround = false;
              break;
            }
          }
        }
      }

      ragdollEngine.resolveAllInterRagdollCollisions();

      state.currentRotation = ragRef.currentRotation;
      state.grounded = ragRef.grounded;
      state.state = 'RAGDOLL_FALL';
      state.jumpQueued = false;
      return true;
    }

    return false;
  }

  public checkSweeperImpact(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    combat: CombatEngine,
    ctx: MovementStepContext
  ): boolean {
    if (!state.activeLadder && state.climbTimer <= 0) {
      const activeH = state.crouching || state.landHardTimer > 0 ? CROUCH_HEIGHT : STAND_HEIGHT;
      const swHit = physics.checkPlayerSweeperHit(state.pos, state.vel, activeH);
      if (swHit) {
        combat.cancel();
        state.sprintMeter = 0;
        state.moveBlendRatio = 0;
        ctx.onSpawnImpactFx(swHit.contactX, swHit.contactY, swHit.contactZ, swHit.strength);
        ctx.onCameraImpactVel(-(2.8 + swHit.strength * 1.4));
        this.ragSweepVelTmp.x = swHit.sweepVelX;
        this.ragSweepVelTmp.y = swHit.sweepVelY;
        this.ragSweepVelTmp.z = swHit.sweepVelZ;
        this.startFallRagdoll(
          state,
          ragdollEngine,
          ctx.playerRagdoll,
          ctx.playerRig,
          swHit.dirX,
          swHit.dirZ,
          swHit.preVelX,
          swHit.preVelY,
          swHit.preVelZ,
          false,
          false,
          false,
          'SWEEPER_HIT',
          swHit.hitHeight,
          this.ragSweepVelTmp,
          combat
        );
        return true;
      }
    }
    return false;
  }
}
