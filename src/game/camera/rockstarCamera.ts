import * as THREE from 'three';

/**
 * Standalone Rockstar-Grade Third-Person Camera Rig (Three.js only).
 * Zero game-engine dependencies — copy this single file into any Three.js project.
 *
 * Features:
 *  - Subtle, continuous speed & state-mapped FOV (no discrete step cliffs)
 *  - Critically damped world-space pivot inertia + lateral framing lead
 *  - Pitch-elevation orbit curve (low-angle hero & high-angle tactical framing)
 *  - Organic handheld breathing, stride-synced micro-bob, and carve turn banking
 *  - Combat over-the-shoulder framing with subtle target-midpoint bias
 *  - Trauma-based multi-axis impact shake + 2nd-order vertical suspension spring
 *  - Continuous sphere-swept obstacle collision with close-quarters head clearance
 *  - Optional standalone DOM pointer/wheel/look-behind binder
 */

export interface CameraCollisionHit {
  hit: boolean;
  t: number;
  pointX: number;
  pointY: number;
  pointZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  isGround: boolean;
}

export type CameraObstacleSweepFn = (
  from: THREE.Vector3,
  to: THREE.Vector3,
  radius: number,
  out: CameraCollisionHit
) => void;

export interface RockstarCameraConfig {
  baseFov: number;
  minFov: number;
  maxFov: number;
  minZoom: number;
  maxZoom: number;
  minPitch: number;
  maxPitch: number;
  mouseSensitivity: number;
  wheelSensitivity: number;
  standingHeight: number;
  crouchedHeight: number;
  groundedRagdollHeight: number;
  rollHeight: number;
  vaultHeight: number;
  shoulderMaxNormal: number;
  shoulderMaxCombat: number;
  shoulderMaxCrouch: number;
}

export const DEFAULT_ROCKSTAR_CAMERA_CONFIG: RockstarCameraConfig = {
  baseFov: 58.0,
  minFov: 54.2,
  maxFov: 62.8,
  minZoom: 1.35,
  maxZoom: 6.8,
  minPitch: -1.16,
  maxPitch: 1.14,
  mouseSensitivity: 0.0027,
  wheelSensitivity: 0.0025,
  standingHeight: 1.66,
  crouchedHeight: 0.98,
  groundedRagdollHeight: 0.68,
  rollHeight: 1.06,
  vaultHeight: 1.54,
  shoulderMaxNormal: 0.68,
  shoulderMaxCombat: 0.78,
  shoulderMaxCrouch: 0.72,
};

export interface RockstarCameraInput {
  /** Frame delta time in seconds. */
  dt: number;
  /** Elapsed time in seconds (e.g. performance.now() / 1000). */
  nowSec?: number;
  /** Character world position (feet/root). */
  targetPos: THREE.Vector3;
  /** Character world velocity (m/s). */
  targetVel: THREE.Vector3;
  /** Character facing yaw in radians (+Z forward, +Y up). */
  targetYaw: number;
  /** Character angular turn rate in rad/s (for subtle carve banking). */
  targetYawRate?: number;
  /** Visual stair/step vertical smoothing offset in meters. */
  visualStepOffsetY?: number;
  /** Desired orbit distance in meters (overrides internal distance when provided). */
  cameraDistance?: number;
  /** Gently auto-align camera behind moving character after mouse inactivity. */
  autoCenterCamera?: boolean;
  /** Hold look-behind (flips orbit 180 degrees). */
  lookBehind?: boolean;
  /** Whether character currently has active directional movement input. */
  hasActiveMoveInput?: boolean;
  /** Grounded state. */
  grounded?: boolean;
  /** Crouched / stealth stance. */
  crouching?: boolean;
  /** Continuous locomotion gait phase (radians) for stride-synced micro-bob. */
  gaitPhase?: number;
  /** Normalized sprint surge meter (0..10). */
  sprintMeter?: number;
  /** Climbing / vaulting active state. */
  climbKind?: 'none' | 'ledge' | 'vault';
  /** Climb/vault normalized progress (0..1). */
  climbProgress?: number;
  /** Ladder climbing state. */
  ladderActive?: boolean;
  /** Sliding rapidly down a ladder. */
  ladderSliding?: boolean;
  /** Active dive/combat/parkour roll progress (0..1, 0 = inactive). */
  rollProgress?: number;
  /** Roll bank direction (-1 left, +1 right, 0 forward/parkour). */
  rollBankSign?: -1 | 0 | 1;
  /** Active physics ragdoll state. */
  ragdollActive?: boolean;
  /** Ragdoll is resting/recovering on ground. */
  ragdollOnGround?: boolean;
  /** Ragdoll is getting back up (0..1 progress, null if not getting up). */
  ragdollGetUpProgress?: number | null;
  /** Target height after ragdoll recovery (crouched under low ceiling vs standing). */
  ragdollRecoveryCrouched?: boolean;
  /** Over-the-shoulder combat/aim guard active. */
  combatGuardActive?: boolean;
  /** Active melee strike / attack follow-through. */
  combatAttackActive?: boolean;
  /** Transient FOV kick impulse in degrees (consumed with subtle scaling). */
  combatFovKick?: number;
  /** Transient camera roll recoil in radians. */
  combatRollRecoil?: number;
  /** Optional world-space locked target position for subtle combat framing bias. */
  lockedTargetWorld?: THREE.Vector3 | null;
  /** Optional collision sweep callback for boom and shoulder obstacle avoidance. */
  sweepObstacle?: CameraObstacleSweepFn;
}

export interface StandaloneControlsOptions {
  /** Request pointer lock on canvas click (default true). */
  usePointerLock?: boolean;
  /** Key code to hold for look-behind (default 'KeyV', null to disable). */
  lookBehindKey?: string | null;
  /** Key code to tap to center camera behind target (default 'KeyR', null to disable). */
  centerKey?: string | null;
  /** Callback when wheel zoom changes desired distance. */
  onDistanceChange?: (nextDistance: number) => void;
  /** Optional provider for current target yaw used by centerKey / middle-click. */
  getTargetYaw?: () => number;
}

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _anchorTarget = new THREE.Vector3();
const _playerAnchor = new THREE.Vector3();
const _shoulderEnd = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camDesired = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();
const _sweepHit: CameraCollisionHit = {
  hit: false,
  t: 1,
  pointX: 0,
  pointY: 0,
  pointZ: 0,
  normalX: 0,
  normalY: 1,
  normalZ: 0,
  isGround: false,
};

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function shortestAngleDiff(from: number, to: number): number {
  return normalizeAngle(to - from);
}

export class RockstarCameraRig {
  public readonly config: RockstarCameraConfig;

  // Orbit angles (raw mouse targets + ultra-snappy damped output)
  private rawYaw = -Math.PI / 2;
  private rawPitch = 0.24;
  public yaw = -Math.PI / 2;
  public pitch = 0.24;

  // World-space current camera outputs
  public readonly currentPos = new THREE.Vector3(14, 2.5, 0);
  public readonly currentLook = new THREE.Vector3(10, 1.35, 0);

  // Smooth spring & damped camera states
  private pivotPos = new THREE.Vector3(0, 0, 0);
  private pivotInitialized = false;

  private targetZoomDist = 3.8;
  private smoothZoomDist = 3.8;
  private currentDist = 3.8;
  private safeBoomDist = 3.8;
  private heightOffset = 1.66;
  private rightOffset = 0.34;
  private currentFov: number;

  // Framing leads & biases
  private lateralLead = 0;
  private forwardDistBias = 0;
  private combatTargetBiasX = 0;
  private combatTargetBiasY = 0;
  private combatTargetBiasZ = 0;
  private ladderBiasY = 0;

  // Vertical impact spring + trauma shake + banking roll
  private impactY = 0;
  private impactVel = 0;
  private trauma = 0;
  private shakeClock = 0;
  private camRoll = 0;
  private turnBankRoll = 0;

  // Look timing & standalone input state
  private lastMouseMoveTime = 0;
  private standaloneLookBehind = false;

  constructor(
    initialDistance = 3.8,
    initialTargetPos?: THREE.Vector3,
    config?: Partial<RockstarCameraConfig>
  ) {
    this.config = { ...DEFAULT_ROCKSTAR_CAMERA_CONFIG, ...config };
    this.currentFov = this.config.baseFov;
    const clampedDist = THREE.MathUtils.clamp(
      initialDistance,
      this.config.minZoom,
      this.config.maxZoom
    );
    this.targetZoomDist = clampedDist;
    this.smoothZoomDist = clampedDist;
    this.currentDist = clampedDist;
    this.safeBoomDist = clampedDist;

    const zoomOutT = THREE.MathUtils.clamp(
      (clampedDist - this.config.minZoom) / (this.config.maxZoom - this.config.minZoom),
      0,
      1
    );
    this.rightOffset = this.config.shoulderMaxNormal * Math.pow(1 - zoomOutT, 1.25);

    if (initialTargetPos) {
      this.snapTo(initialTargetPos, -Math.PI / 2, 0.24, clampedDist);
    }
  }

  public getTargetDistance(): number {
    return this.targetZoomDist;
  }

  public getCurrentFov(): number {
    return this.currentFov;
  }

  public snapTo(
    targetPos: THREE.Vector3,
    yaw = -Math.PI / 2,
    pitch = 0.24,
    distance = this.targetZoomDist
  ): void {
    const clampedDist = THREE.MathUtils.clamp(distance, this.config.minZoom, this.config.maxZoom);
    this.rawYaw = normalizeAngle(yaw);
    this.yaw = this.rawYaw;
    this.rawPitch = THREE.MathUtils.clamp(pitch, this.config.minPitch, this.config.maxPitch);
    this.pitch = this.rawPitch;

    this.targetZoomDist = clampedDist;
    this.smoothZoomDist = clampedDist;
    this.currentDist = clampedDist;
    this.safeBoomDist = clampedDist;
    this.heightOffset = this.config.standingHeight;

    const zoomOutT = THREE.MathUtils.clamp(
      (clampedDist - this.config.minZoom) / (this.config.maxZoom - this.config.minZoom),
      0,
      1
    );
    this.rightOffset = this.config.shoulderMaxNormal * Math.pow(1 - zoomOutT, 1.25);

    this.pivotPos.copy(targetPos);
    this.pivotInitialized = true;

    this.lateralLead = 0;
    this.forwardDistBias = 0;
    this.combatTargetBiasX = 0;
    this.combatTargetBiasY = 0;
    this.combatTargetBiasZ = 0;
    this.ladderBiasY = 0;
    this.impactY = 0;
    this.impactVel = 0;
    this.trauma = 0;
    this.camRoll = 0;
    this.turnBankRoll = 0;
    this.currentFov = this.config.baseFov;

    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);

    const anchorY = targetPos.y + this.heightOffset;
    this.currentLook.set(
      targetPos.x + rightX * (this.rightOffset * 0.86),
      anchorY,
      targetPos.z + rightZ * (this.rightOffset * 0.86)
    );
    this.currentPos.set(
      targetPos.x + rightX * this.rightOffset - fwdX * cosP * clampedDist,
      anchorY + sinP * clampedDist,
      targetPos.z + rightZ * this.rightOffset - fwdZ * cosP * clampedDist
    );
  }

  public addLookDelta(dx: number, dy: number, nowSec = performance.now() / 1000): void {
    this.rawYaw = normalizeAngle(this.rawYaw - dx * this.config.mouseSensitivity);
    this.rawPitch = THREE.MathUtils.clamp(
      this.rawPitch + dy * this.config.mouseSensitivity,
      this.config.minPitch,
      this.config.maxPitch
    );
    this.lastMouseMoveTime = nowSec;
  }

  public addZoomDelta(deltaY: number): number {
    this.targetZoomDist = THREE.MathUtils.clamp(
      this.targetZoomDist + deltaY * this.config.wheelSensitivity,
      this.config.minZoom,
      this.config.maxZoom
    );
    return this.targetZoomDist;
  }

  public centerBehind(targetYaw: number): void {
    this.rawYaw = normalizeAngle(targetYaw);
    this.rawPitch = 0.21;
  }

  public addImpactVelocity(delta: number): void {
    this.impactVel += delta;
    const mag = Math.abs(delta);
    if (mag > 0.35) {
      const addTrauma = THREE.MathUtils.clamp((mag - 0.35) * 0.145, 0.04, 0.55);
      this.trauma = Math.min(1.0, this.trauma + addTrauma);
    }
  }

  /**
   * Optional standalone DOM input binder for using RockstarCameraRig outside the game controller.
   * Returns a cleanup function that removes all registered listeners.
   */
  public attachStandaloneControls(
    domElement: HTMLElement,
    options: StandaloneControlsOptions = {}
  ): () => void {
    const usePointerLock = options.usePointerLock ?? true;
    const lookBehindKey = options.lookBehindKey === undefined ? 'KeyV' : options.lookBehindKey;
    const centerKey = options.centerKey === undefined ? 'KeyR' : options.centerKey;

    let dragging = false;
    let pointerLocked = false;

    const onPointerLockChange = () => {
      pointerLocked = document.pointerLockElement === domElement;
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0) {
        dragging = true;
        if (usePointerLock && !pointerLocked && domElement.requestPointerLock) {
          try {
            const p = domElement.requestPointerLock() as unknown as Promise<void> | undefined;
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch {
            // Fallback to drag look
          }
        }
      } else if (e.button === 1 && options.getTargetYaw) {
        e.preventDefault();
        this.centerBehind(options.getTargetYaw());
      }
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) dragging = false;
    };
    const onMouseMove = (e: MouseEvent) => {
      if (pointerLocked || dragging) {
        this.addLookDelta(e.movementX, e.movementY, performance.now() / 1000);
      }
    };
    const onWheel = (e: WheelEvent) => {
      const next = this.addZoomDelta(e.deltaY);
      options.onDistanceChange?.(next);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (lookBehindKey && e.code === lookBehindKey) {
        this.standaloneLookBehind = true;
      }
      if (centerKey && e.code === centerKey && !e.repeat && options.getTargetYaw) {
        this.centerBehind(options.getTargetYaw());
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (lookBehindKey && e.code === lookBehindKey) {
        this.standaloneLookBehind = false;
      }
    };
    const onBlur = () => {
      dragging = false;
      this.standaloneLookBehind = false;
    };

    document.addEventListener('pointerlockchange', onPointerLockChange);
    domElement.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    domElement.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    return () => {
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      domElement.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      domElement.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }

  public update(camera: THREE.PerspectiveCamera, input: RockstarCameraInput): void {
    const dt = THREE.MathUtils.clamp(input.dt, 0.0005, 0.05);
    const nowSec = input.nowSec ?? this.shakeClock;
    this.shakeClock += dt;

    if (!this.pivotInitialized) {
      this.pivotPos.copy(input.targetPos);
      this.pivotInitialized = true;
    }

    const cfg = this.config;
    const lookBehind = input.lookBehind ?? this.standaloneLookBehind;
    const autoCenterCamera = input.autoCenterCamera ?? true;
    const grounded = input.grounded ?? true;
    const crouching = input.crouching ?? false;
    const hasActiveMoveInput = input.hasActiveMoveInput ?? false;
    const targetYawRate = input.targetYawRate ?? 0;
    const visualStepOffsetY = input.visualStepOffsetY ?? 0;
    const gaitPhase = input.gaitPhase ?? this.shakeClock * 7.5;
    const sprintMeter = input.sprintMeter ?? 0;
    const climbKind = input.climbKind ?? 'none';
    const climbProgress = input.climbProgress ?? 0;
    const ladderActive = input.ladderActive ?? false;
    const ladderSliding = input.ladderSliding ?? false;
    const rollProgress = input.rollProgress ?? 0;
    const rollBankSign = input.rollBankSign ?? 0;
    const ragdollActive = input.ragdollActive ?? false;
    const ragdollOnGround = input.ragdollOnGround ?? false;
    const ragdollGetUpProgress = input.ragdollGetUpProgress ?? null;
    const ragdollRecoveryCrouched = input.ragdollRecoveryCrouched ?? false;
    const combatGuardActive = input.combatGuardActive ?? false;
    const combatAttackActive = input.combatAttackActive ?? false;
    const combatFovKick = input.combatFovKick ?? 0;
    const combatRollRecoil = input.combatRollRecoil ?? 0;
    const lockedTargetWorld = input.lockedTargetWorld ?? null;

    if (input.cameraDistance !== undefined) {
      this.targetZoomDist = THREE.MathUtils.clamp(
        input.cameraDistance,
        cfg.minZoom,
        cfg.maxZoom
      );
    }

    // 1. Smart Rockstar Auto-Follow (gently eases in after mouse inactivity while moving)
    const horizSpeed = Math.hypot(input.targetVel.x, input.targetVel.z);
    const timeSinceLook = nowSec - this.lastMouseMoveTime;
    if (
      autoCenterCamera &&
      !hasActiveMoveInput &&
      !lookBehind &&
      !combatGuardActive &&
      !combatAttackActive &&
      climbKind === 'none' &&
      !ragdollActive &&
      !ladderActive &&
      timeSinceLook > 0.85 &&
      horizSpeed > 1.05
    ) {
      const followRamp = THREE.MathUtils.smoothstep(timeSinceLook, 0.85, 1.95);
      const speedWeight = THREE.MathUtils.clamp((horizSpeed - 1.0) / 3.2, 0.35, 1.0);
      const yawDiff = shortestAngleDiff(this.rawYaw, input.targetYaw);
      if (Math.abs(yawDiff) < 2.5) {
        this.rawYaw = normalizeAngle(
          this.rawYaw + yawDiff * Math.min(1, 1.65 * followRamp * speedWeight * dt)
        );
      }
      if (Math.abs(this.rawPitch - 0.20) > 0.16) {
        this.rawPitch = THREE.MathUtils.damp(
          this.rawPitch,
          0.20,
          0.65 * followRamp * speedWeight,
          dt
        );
      }
    }

    // Ultra-snappy mouse orbit smoothing (eliminates 1-tick polling micro-stepping without lag)
    const yawOrbitDiff = shortestAngleDiff(this.yaw, this.rawYaw);
    this.yaw = normalizeAngle(this.yaw + yawOrbitDiff * (1 - Math.exp(-44 * dt)));
    this.pitch = THREE.MathUtils.damp(this.pitch, this.rawPitch, 44, dt);

    const effectiveYaw = lookBehind ? normalizeAngle(this.yaw + Math.PI) : this.yaw;
    const pitch = this.pitch;

    _fwd.set(Math.sin(effectiveYaw), 0, Math.cos(effectiveYaw));
    _right.set(-_fwd.z, 0, _fwd.x);

    // 2. Smooth Zoom + Pitch Elevation Curve
    this.smoothZoomDist = THREE.MathUtils.damp(this.smoothZoomDist, this.targetZoomDist, 11, dt);

    const pitchNorm = THREE.MathUtils.clamp(pitch / Math.max(0.1, cfg.maxPitch), -1, 1);
    const pitchHeightBias = pitchNorm > 0 ? 0.12 * pitchNorm : 0.20 * pitchNorm;
    const pitchDistBias = pitchNorm > 0 ? 0.24 * pitchNorm : -0.26 * (-pitchNorm);

    // 3. Target Height & State Vertical Framing
    let baseTargetHeight = cfg.standingHeight;
    if (ragdollOnGround) {
      if (ragdollGetUpProgress !== null) {
        const recoverT = THREE.MathUtils.smoothstep(ragdollGetUpProgress, 0.22, 0.98);
        const endCamHeight = ragdollRecoveryCrouched ? cfg.crouchedHeight : cfg.standingHeight;
        baseTargetHeight = THREE.MathUtils.lerp(cfg.groundedRagdollHeight, endCamHeight, recoverT);
      } else {
        baseTargetHeight = cfg.groundedRagdollHeight;
      }
    } else if (rollProgress > 0) {
      baseTargetHeight = cfg.rollHeight;
    } else if (grounded && crouching) {
      baseTargetHeight = cfg.crouchedHeight;
    } else if (climbKind === 'vault') {
      baseTargetHeight = cfg.vaultHeight;
    }

    const desiredHeightOffset = baseTargetHeight + pitchHeightBias * (ragdollOnGround ? 0.25 : 1);
    this.heightOffset = THREE.MathUtils.damp(this.heightOffset, desiredHeightOffset, 11.5, dt);

    // Ladder directional framing look bias
    let targetLadderBiasY = 0;
    if (ladderActive) {
      if (ladderSliding) targetLadderBiasY = -0.22;
      else if (input.targetVel.y > 0.3) targetLadderBiasY = 0.16;
      else if (input.targetVel.y < -0.3) targetLadderBiasY = -0.14;
    }
    this.ladderBiasY = THREE.MathUtils.damp(this.ladderBiasY, targetLadderBiasY, 6.5, dt);

    // 4. World-Space Pivot Inertia (weighty spring follow + lateral framing lead)
    const speedNorm = THREE.MathUtils.clamp(horizSpeed / 5.5, 0, 1);
    const rightVel = input.targetVel.x * _right.x + input.targetVel.z * _right.z;
    const desiredLateralLead =
      lookBehind || ragdollActive || combatGuardActive
        ? 0
        : THREE.MathUtils.clamp(rightVel / 4.8, -1, 1) * (crouching ? 0.08 : 0.15);
    this.lateralLead = THREE.MathUtils.damp(this.lateralLead, desiredLateralLead, 4.8, dt);

    const climbFwdLead =
      climbKind === 'vault' ? Math.sin(THREE.MathUtils.clamp(climbProgress, 0, 1) * Math.PI) * 0.14 : 0;

    _anchorTarget.set(
      input.targetPos.x + _right.x * this.lateralLead + _fwd.x * climbFwdLead,
      input.targetPos.y + visualStepOffsetY,
      input.targetPos.z + _right.z * this.lateralLead + _fwd.z * climbFwdLead
    );

    const horizFollowRate = ragdollActive
      ? 11.5
      : combatGuardActive || combatAttackActive
      ? 20.0
      : THREE.MathUtils.lerp(18.5, 13.5, speedNorm);
    const vertFollowRate = ragdollActive
      ? 10.5
      : input.targetVel.y < -5.5
      ? 24.0
      : 16.0;

    this.pivotPos.x = THREE.MathUtils.damp(this.pivotPos.x, _anchorTarget.x, horizFollowRate, dt);
    this.pivotPos.z = THREE.MathUtils.damp(this.pivotPos.z, _anchorTarget.z, horizFollowRate, dt);
    this.pivotPos.y = THREE.MathUtils.damp(this.pivotPos.y, _anchorTarget.y, vertFollowRate, dt);

    const maxHorizLag = ragdollActive ? 0.36 : 0.20;
    const lagDx = this.pivotPos.x - _anchorTarget.x;
    const lagDz = this.pivotPos.z - _anchorTarget.z;
    const lagDist = Math.hypot(lagDx, lagDz);
    if (lagDist > maxHorizLag) {
      const clampScale = maxHorizLag / lagDist;
      this.pivotPos.x = _anchorTarget.x + lagDx * clampScale;
      this.pivotPos.z = _anchorTarget.z + lagDz * clampScale;
    }

    // 5. Vertical 2nd-Order Impact Spring + Trauma Decay
    const camImpactAcc = -165 * this.impactY - 16.5 * this.impactVel;
    this.impactVel += camImpactAcc * dt;
    this.impactY = THREE.MathUtils.clamp(this.impactY + this.impactVel * dt, -0.32, 0.08);
    if (Math.abs(this.impactY) < 0.0008 && Math.abs(this.impactVel) < 0.008) {
      this.impactY = 0;
      this.impactVel = 0;
    }
    this.trauma = Math.max(0, this.trauma - dt * 2.15);

    // 6. Dynamic Boom Distance (Speed Pullback + Combat Tighten + Ragdoll Framing)
    const sprintPullback =
      !combatGuardActive && !lookBehind && !ragdollActive
        ? THREE.MathUtils.smoothstep(horizSpeed, 2.2, 6.2) * 0.28 +
          THREE.MathUtils.smoothstep(sprintMeter, 5.0, 10.0) * 0.10
        : 0;
    const airPullback =
      !grounded && climbKind === 'none' && !ladderActive && input.targetVel.y < -2.5
        ? THREE.MathUtils.smoothstep(-input.targetVel.y, 2.5, 14.0) * 0.24
        : 0;
    const crouchPullIn = grounded && crouching && !combatGuardActive ? -0.22 : 0;
    const ragdollPullback = ragdollActive ? 0.36 : 0;
    const ladderPullback = ladderActive ? 0.26 : 0;

    const desiredDistBias =
      sprintPullback + airPullback + crouchPullIn + ragdollPullback + ladderPullback + pitchDistBias;
    this.forwardDistBias = THREE.MathUtils.damp(this.forwardDistBias, desiredDistBias, 6.0, dt);

    const combatZoomMult = combatGuardActive && !lookBehind ? 0.87 : 1.0;
    const targetDist = THREE.MathUtils.clamp(
      this.smoothZoomDist * combatZoomMult + this.forwardDistBias,
      1.18,
      7.4
    );
    this.currentDist = THREE.MathUtils.damp(this.currentDist, targetDist, 10.5, dt);
    const dist = this.currentDist;

    // 7. Organic Handheld Breathing & Gait Cadence Micro-Bob
    const idleFactor =
      grounded && !ragdollActive && climbKind === 'none'
        ? 1 - THREE.MathUtils.clamp(horizSpeed / 0.75, 0, 1)
        : 0;
    const breathY =
      (Math.sin(this.shakeClock * 1.25) * 0.0022 + Math.cos(this.shakeClock * 0.72) * 0.0012) *
      idleFactor;
    const breathX = Math.sin(this.shakeClock * 0.83) * 0.0014 * idleFactor;
    const breathRoll = Math.sin(this.shakeClock * 0.65) * 0.0011 * idleFactor;

    const gaitActive =
      grounded &&
      !ragdollActive &&
      climbKind === 'none' &&
      !ladderActive &&
      rollProgress <= 0 &&
      horizSpeed > 0.35;
    const gaitWeight = gaitActive
      ? THREE.MathUtils.clamp((horizSpeed - 0.35) / 4.8, 0.15, 1.0) * (crouching ? 0.5 : 1.0)
      : 0;
    const gaitBobY = Math.sin(gaitPhase * 2) * 0.0085 * gaitWeight;
    const gaitSwayX = Math.cos(gaitPhase) * 0.0055 * gaitWeight;
    const gaitRoll = Math.cos(gaitPhase) * 0.0022 * gaitWeight;

    const baseAnchorY =
      this.pivotPos.y +
      this.heightOffset +
      this.ladderBiasY +
      this.impactY +
      breathY +
      gaitBobY;

    // 8. Over-the-Shoulder Offset + Continuous Sweep Protection
    const zoomOutT = THREE.MathUtils.clamp(
      (dist - cfg.minZoom) / (cfg.maxZoom - cfg.minZoom),
      0,
      1
    );
    const shoulderMax = lookBehind
      ? 0
      : combatGuardActive
      ? cfg.shoulderMaxCombat
      : crouching
      ? cfg.shoulderMaxCrouch
      : cfg.shoulderMaxNormal;
    const shoulderWeight = ragdollOnGround ? 0.32 : ladderActive ? 0.45 : 1.0;
    const desiredRightOffset = shoulderMax * Math.pow(1 - zoomOutT, 1.25) * shoulderWeight;

    _playerAnchor.set(
      this.pivotPos.x + _right.x * (breathX + gaitSwayX),
      baseAnchorY,
      this.pivotPos.z + _right.z * (breathX + gaitSwayX)
    );
    _shoulderEnd.set(
      _playerAnchor.x + _right.x * desiredRightOffset,
      baseAnchorY,
      _playerAnchor.z + _right.z * desiredRightOffset
    );

    let safeRightOffset = desiredRightOffset;
    if (input.sweepObstacle && Math.abs(desiredRightOffset) > 1e-4) {
      _sweepHit.hit = false;
      input.sweepObstacle(_playerAnchor, _shoulderEnd, 0.165, _sweepHit);
      if (_sweepHit.hit) {
        safeRightOffset = desiredRightOffset * Math.max(0, _sweepHit.t - 0.04);
      }
    }
    if (safeRightOffset < this.rightOffset) {
      this.rightOffset = safeRightOffset;
    } else {
      this.rightOffset = THREE.MathUtils.damp(this.rightOffset, safeRightOffset, 12, dt);
    }

    // 9. Continuous Sphere-Swept Boom Collision
    const cosP = Math.cos(pitch);
    const boomBackX = -_fwd.x * cosP;
    const boomBackY = Math.sin(pitch);
    const boomBackZ = -_fwd.z * cosP;

    _camTarget.set(
      _playerAnchor.x + _right.x * this.rightOffset,
      baseAnchorY,
      _playerAnchor.z + _right.z * this.rightOffset
    );
    _camDesired.set(
      _camTarget.x + boomBackX * dist,
      _camTarget.y + boomBackY * dist,
      _camTarget.z + boomBackZ * dist
    );

    let allowedBoomDist = dist;
    if (input.sweepObstacle) {
      _sweepHit.hit = false;
      input.sweepObstacle(_camTarget, _camDesired, 0.155, _sweepHit);
      if (_sweepHit.hit) {
        const hitDist = dist * _sweepHit.t;
        if (_sweepHit.isGround) {
          allowedBoomDist = Math.max(Math.min(dist, 0.58), hitDist);
        } else {
          allowedBoomDist = Math.max(0.18, hitDist - 0.025);
        }
      }
    }

    if (allowedBoomDist <= this.safeBoomDist) {
      this.safeBoomDist = allowedBoomDist;
    } else {
      const recoverRate = THREE.MathUtils.lerp(
        7.5,
        11.5,
        THREE.MathUtils.clamp((allowedBoomDist - this.safeBoomDist) / 2.0, 0, 1)
      );
      this.safeBoomDist = THREE.MathUtils.damp(this.safeBoomDist, allowedBoomDist, recoverRate, dt);
    }

    const safeDist = THREE.MathUtils.clamp(this.safeBoomDist, 0.16, dist);

    // Close-quarters wall-pin protection: lift sightline slightly so character torso doesn't fill lens
    const closeT = 1 - THREE.MathUtils.smoothstep(safeDist, 0.45, 1.15);
    const closeHeightLift = closeT * 0.11;

    this.currentLook.set(_camTarget.x, _camTarget.y + closeHeightLift, _camTarget.z);
    this.currentPos.set(
      _camTarget.x + boomBackX * safeDist,
      _camTarget.y + boomBackY * safeDist,
      _camTarget.z + boomBackZ * safeDist
    );

    // 10. Subtle Combat Target Midpoint Framing Bias
    let targetBiasX = 0;
    let targetBiasY = 0;
    let targetBiasZ = 0;
    if ((combatGuardActive || combatAttackActive) && lockedTargetWorld && !lookBehind) {
      const dx = lockedTargetWorld.x - _camTarget.x;
      const dy = lockedTargetWorld.y - _camTarget.y;
      const dz = lockedTargetWorld.z - _camTarget.z;
      const dLen = Math.hypot(dx, dy, dz);
      if (dLen > 0.25 && dLen < 3.6) {
        const pull = Math.min(0.32, dLen * 0.14);
        targetBiasX = (dx / dLen) * pull;
        targetBiasY = THREE.MathUtils.clamp((dy / dLen) * pull * 0.65, -0.14, 0.14);
        targetBiasZ = (dz / dLen) * pull;
      }
    }
    this.combatTargetBiasX = THREE.MathUtils.damp(this.combatTargetBiasX, targetBiasX, 7.5, dt);
    this.combatTargetBiasY = THREE.MathUtils.damp(this.combatTargetBiasY, targetBiasY, 7.5, dt);
    this.combatTargetBiasZ = THREE.MathUtils.damp(this.combatTargetBiasZ, targetBiasZ, 7.5, dt);

    // 11. Trauma Micro-Shake + Turn Banking + Roll Impulse
    const tSq = this.trauma * this.trauma;
    const shakeYaw = tSq * 0.014 * Math.sin(this.shakeClock * 43.0 + 0.7);
    const shakePitch = tSq * 0.015 * Math.cos(this.shakeClock * 51.0 + 1.3);
    const shakeRoll = tSq * 0.020 * Math.sin(this.shakeClock * 37.0 + 2.1);

    const biasScale = THREE.MathUtils.clamp(safeDist / 2.2, 0.25, 1.0);
    _lookTarget.set(
      -boomBackX + (this.combatTargetBiasX * biasScale) / Math.max(1.2, safeDist),
      -boomBackY +
        (closeHeightLift + this.combatTargetBiasY * biasScale) / Math.max(1.2, safeDist),
      -boomBackZ + (this.combatTargetBiasZ * biasScale) / Math.max(1.2, safeDist)
    );
    _lookTarget.normalize();
    _lookTarget.x += _right.x * shakeYaw;
    _lookTarget.y += shakePitch;
    _lookTarget.z += _right.z * shakeYaw;
    _lookTarget.add(this.currentPos);

    camera.position.copy(this.currentPos);
    camera.lookAt(_lookTarget);

    const bankTarget =
      grounded && !ragdollActive && !combatGuardActive && !lookBehind
        ? THREE.MathUtils.clamp(
            -targetYawRate * 0.0022 * THREE.MathUtils.smoothstep(horizSpeed, 1.5, 5.2),
            -0.015,
            0.015
          )
        : 0;
    this.turnBankRoll = THREE.MathUtils.damp(this.turnBankRoll, bankTarget, 7.5, dt);

    const rollPulse = rollProgress > 0 ? Math.sin(THREE.MathUtils.clamp(rollProgress, 0, 1) * Math.PI) : 0;
    const targetCamRoll =
      rollProgress > 0
        ? rollBankSign !== 0
          ? rollBankSign * 0.025 * rollPulse
          : 0.018 * rollPulse
        : 0;
    this.camRoll = THREE.MathUtils.damp(this.camRoll, targetCamRoll, 11, dt);

    const totalRoll =
      combatRollRecoil * 0.72 +
      this.camRoll +
      this.turnBankRoll +
      breathRoll +
      gaitRoll +
      shakeRoll;
    if (Math.abs(totalRoll) > 1e-4) {
      camera.rotateZ(totalRoll);
    }

    // 12. Subtle, Continuous, Cinema-Grade FOV Curve (zero harsh step jumps)
    const speedT = THREE.MathUtils.smoothstep(horizSpeed, 0.75, 6.2);
    const hyperSprintT =
      sprintMeter > 4.8 ? THREE.MathUtils.smoothstep(sprintMeter, 4.8, 10.0) : 0;
    const speedFovBoost = 2.15 * Math.pow(speedT, 1.15) + 0.85 * hyperSprintT;

    const airRushFov =
      !grounded && climbKind === 'none' && !ladderActive && input.targetVel.y < -3.2
        ? THREE.MathUtils.smoothstep(-input.targetVel.y, 3.2, 16.0) * 1.35
        : 0;

    const rollFovBoost = 1.15 * rollPulse;
    const vaultFovBoost =
      climbKind === 'vault'
        ? Math.sin(THREE.MathUtils.clamp(climbProgress, 0, 1) * Math.PI) * 0.65
        : climbKind === 'ledge'
        ? -Math.sin(THREE.MathUtils.clamp(climbProgress, 0, 1) * Math.PI) * 0.55
        : 0;

    const crouchFovOffset = grounded && crouching && !combatGuardActive ? -0.65 : 0;
    const combatFocusOffset = combatGuardActive && !lookBehind ? -2.35 : 0;
    const subtlePunchKick = THREE.MathUtils.clamp(combatFovKick * 0.38, 0, 1.1);

    const targetFov = THREE.MathUtils.clamp(
      cfg.baseFov +
        speedFovBoost +
        airRushFov +
        rollFovBoost +
        vaultFovBoost +
        crouchFovOffset +
        combatFocusOffset +
        subtlePunchKick,
      cfg.minFov,
      cfg.maxFov
    );

    const fovLambda = targetFov < this.currentFov ? 6.4 : 5.2;
    this.currentFov = THREE.MathUtils.damp(this.currentFov, targetFov, fovLambda, dt);
    if (Math.abs(camera.fov - this.currentFov) > 0.002) {
      camera.fov = this.currentFov;
      camera.updateProjectionMatrix();
    }
  }
}
