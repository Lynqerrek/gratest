import * as THREE from 'three';
import { CombatEngine } from '../combat';
import { normalizeAngle, PHYSICS_CONSTANTS, PhysicsEngine, shortestAngleDiff } from '../physics';
import { getPhysiqueModifiers } from '../physique';
import { AnimRuntimeState } from '../animation';
import { ClimbMode, ControllerSettings, VaultTier, WorldBoxCollider } from '../types';
import { StaminaSprintController } from './staminaSprint';
import { ClimbPlan, MAX_STAMINA, MovementRuntimeState, MovementStepContext } from './types';

const {
  PLAYER_RADIUS,
  SUPPORT_RADIUS,
  STAND_HEIGHT,
  STEP_UP_MAX_GROUNDED,
  GRAVITY,
} = PHYSICS_CONSTANTS;

export interface ClimbOrRagdollEvaluation {
  plan: ClimbPlan | null;
  ragdollPreferred: boolean;
}

const _edgeClampOut: [number, number] = [0, 0];
const _climbCurvePts: THREE.Vector3[] = [
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
];

function clampToBoxMargin(
  wx: number,
  wz: number,
  box: WorldBoxCollider,
  inset: number,
  edgeFrac: number,
  out: [number, number]
): void {
  const marginX = Math.min(inset, (box.maxX - box.minX) * edgeFrac);
  const marginZ = Math.min(inset, (box.maxZ - box.minZ) * edgeFrac);
  out[0] = THREE.MathUtils.clamp(wx, box.minX + marginX, box.maxX - marginX);
  out[1] = THREE.MathUtils.clamp(wz, box.minZ + marginZ, box.maxZ - marginZ);
}

function evalCatmullPoints(
  pts: readonly THREE.Vector3[],
  count: number,
  u: number,
  out: THREE.Vector3
): void {
  const n = count - 1;
  const scaled = THREE.MathUtils.clamp(u, 0, 1) * n;
  const idx = Math.min(n - 1, Math.floor(scaled));
  const t = scaled - idx;
  const p0 = pts[Math.max(0, idx - 1)];
  const p1 = pts[idx];
  const p2 = pts[idx + 1];
  const p3 = pts[Math.min(n, idx + 2)];
  const t2 = t * t;
  const t3 = t2 * t;
  out.set(
    0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * t +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3)
  );
}

/**
 * Handles CTaskSimpleClimb ledge detection, thin-wall vaulting, stair-style LOW step-up,
 * TALL ledge hoisting, multi-factor climb-vs-ragdoll arbitration, and C1-smooth Catmull-Rom climb evaluation.
 */
export class ClimbController {
  private readonly staminaSprint: StaminaSprintController;
  private readonly climbPlanStartPos = new THREE.Vector3();
  private readonly climbPlanHangPos = new THREE.Vector3();
  private readonly climbPlanEdgePos = new THREE.Vector3();
  private readonly climbPlanEndPos = new THREE.Vector3();
  private readonly climbPlanLeftHand = new THREE.Vector3();
  private readonly climbPlanRightHand = new THREE.Vector3();
  private readonly climbPlanTmp: ClimbPlan = {
    box: null!,
    mode: 'LOW',
    vaultTier: undefined,
    exitSpeed: undefined,
    fromAir: false,
    duration: 0,
    targetYaw: 0,
    startPos: this.climbPlanStartPos,
    hangPos: this.climbPlanHangPos,
    edgePos: this.climbPlanEdgePos,
    endPos: this.climbPlanEndPos,
    leftHandWorld: this.climbPlanLeftHand,
    rightHandWorld: this.climbPlanRightHand,
    ledgeTopY: 0,
    startFloorY: 0,
  };
  private readonly evalOut: ClimbOrRagdollEvaluation = {
    plan: null,
    ragdollPreferred: false,
  };

  constructor(staminaSprint: StaminaSprintController) {
    this.staminaSprint = staminaSprint;
  }

  private rejectEval(ragdollPreferred: boolean): ClimbOrRagdollEvaluation {
    this.evalOut.plan = null;
    this.evalOut.ragdollPreferred = ragdollPreferred;
    return this.evalOut;
  }

  public tryFindClimbableLedge(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    fromAir: boolean,
    settings: ControllerSettings
  ): ClimbPlan | null {
    return this.evaluateClimbCandidate(state, physics, fromAir, settings).plan;
  }

  public evaluateAirClimbOrRagdoll(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    settings: ControllerSettings
  ): ClimbOrRagdollEvaluation {
    return this.evaluateClimbCandidate(state, physics, true, settings);
  }

  private evaluateClimbCandidate(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    fromAir: boolean,
    settings: ControllerSettings
  ): ClimbOrRagdollEvaluation {
    const fwdX = Math.sin(state.currentRotation);
    const fwdZ = Math.cos(state.currentRotation);
    const approachHorizSpd = Math.hypot(state.vel.x, state.vel.z);
    // DbD-style speed-scaled vault prompt window: running/sprinting can trigger a fast vault earlier from further back
    const speedReachBonus =
      !fromAir && state.hasActiveMoveInput && !state.movingBackward
        ? THREE.MathUtils.clamp(approachHorizSpd * 0.13, 0, 0.56)
        : 0;
    const probeDist = fromAir
      ? PLAYER_RADIUS + 0.54
      : PLAYER_RADIUS + 0.48 + speedReachBonus;
    const rayDx = fwdX * probeDist;
    const rayDz = fwdZ * probeDist;

    let playerOnStairs = false;
    for (const s of physics.world.colliders) {
      if (!s.isStairStep) continue;
      if (
        state.pos.x >= s.minX - 0.30 &&
        state.pos.x <= s.maxX + 0.30 &&
        state.pos.z >= s.minZ - 0.30 &&
        state.pos.z <= s.maxZ + 0.30 &&
        s.maxY >= state.pos.y - (fromAir ? 1.25 : 0.40) &&
        s.maxY <= state.pos.y + 0.45
      ) {
        playerOnStairs = true;
        break;
      }
    }

    let best: WorldBoxCollider | null = null;
    let bestTop = -Infinity;
    let bestTMin = Infinity;

    for (const box of physics.world.colliders) {
      if (!box.climbable || box.isStairStep) continue;
      // Overhead clothesline beams / lintels must bonk instead of magnet-climbing
      if (box.minY >= state.pos.y + 0.84 && box.maxY - box.minY <= 0.78) {
        continue;
      }

      // Never climb or vault onto a platform the player is already standing on or above
      const alreadyOnBoxXZ =
        state.pos.x >= box.minX - (SUPPORT_RADIUS + 0.08) &&
        state.pos.x <= box.maxX + (SUPPORT_RADIUS + 0.08) &&
        state.pos.z >= box.minZ - (SUPPORT_RADIUS + 0.08) &&
        state.pos.z <= box.maxZ + (SUPPORT_RADIUS + 0.08);
      const relTop = box.maxY - state.pos.y;
      if (alreadyOnBoxXZ && relTop < 0.25) continue;

      // Grounded blocks <= 0.335m are handled by automatic walking step-up; above that up to 0.75m use LOW step-up
      const minRel = fromAir ? 0.24 : 0.335;
      const maxRel = fromAir ? 1.85 : 2.18;
      if (relTop < minRel || relTop > maxRel) continue;

      // Never trigger a step-up or vault onto a staircase's top landing or side curbs when walking on stairs
      if (playerOnStairs && relTop <= 1.95) {
        const boxW = box.maxX - box.minX;
        const boxD = box.maxZ - box.minZ;
        if (Math.min(boxW, boxD) <= 0.22 && Math.max(boxW, boxD) >= 2.0) {
          continue;
        }
        if (relTop <= 1.25 && boxW > 0.65) {
          let isStairLanding = false;
          for (const s of physics.world.colliders) {
            if (!s.isStairStep) continue;
            if (
              s.maxY <= box.maxY + 0.05 &&
              s.maxY >= box.maxY - 0.05 &&
              s.maxX >= box.minX - 0.20 &&
              s.minX <= box.maxX + 0.20 &&
              s.maxZ >= box.minZ - 0.20 &&
              s.minZ <= box.maxZ + 0.20
            ) {
              isStairLanding = true;
              break;
            }
          }
          if (isStairLanding) continue;
        }
      }

      // Sweep forward ray [0..probeDist] against box XZ expanded by 0.12m so thin walls are never overshot
      let tMin = 0;
      let tMax = 1;
      const rMinX = box.minX - 0.12;
      const rMaxX = box.maxX + 0.12;
      const rMinZ = box.minZ - 0.12;
      const rMaxZ = box.maxZ + 0.12;

      if (Math.abs(rayDx) < 1e-6) {
        if (state.pos.x < rMinX || state.pos.x > rMaxX) continue;
      } else {
        let tx1 = (rMinX - state.pos.x) / rayDx;
        let tx2 = (rMaxX - state.pos.x) / rayDx;
        if (tx1 > tx2) {
          const tmp = tx1;
          tx1 = tx2;
          tx2 = tmp;
        }
        tMin = Math.max(tMin, tx1);
        tMax = Math.min(tMax, tx2);
        if (tMin > tMax) continue;
      }

      if (Math.abs(rayDz) < 1e-6) {
        if (state.pos.z < rMinZ || state.pos.z > rMaxZ) continue;
      } else {
        let tz1 = (rMinZ - state.pos.z) / rayDz;
        let tz2 = (rMaxZ - state.pos.z) / rayDz;
        if (tz1 > tz2) {
          const tmp = tz1;
          tz1 = tz2;
          tz2 = tmp;
        }
        tMin = Math.max(tMin, tz1);
        tMax = Math.min(tMax, tz2);
        if (tMin > tMax) continue;
      }

      // Prefer the closest obstacle along the ray; only break near-equal distance ties by height
      const hitDist = tMin * probeDist;
      const bestDist = bestTMin * probeDist;
      if (best && hitDist > bestDist + 0.14) continue;
      if (best && Math.abs(hitDist - bestDist) <= 0.14 && box.maxY <= bestTop) continue;

      const tMid = (tMin + tMax) * 0.5;
      const checkX = THREE.MathUtils.clamp(state.pos.x + rayDx * tMid, box.minX, box.maxX);
      const checkZ = THREE.MathUtils.clamp(state.pos.z + rayDz * tMid, box.minZ, box.maxZ);

      if (
        physics.hasOverheadClearance(checkX, box.maxY, checkZ, STAND_HEIGHT) &&
        !physics.isClimbPathBlocked(state.pos, box, checkX, checkZ)
      ) {
        best = box;
        bestTop = box.maxY;
        bestTMin = tMin;
      }
    }

    if (!best) {
      return this.rejectEval(false);
    }

    const edgeX = THREE.MathUtils.clamp(state.pos.x, best.minX, best.maxX);
    const edgeZ = THREE.MathUtils.clamp(state.pos.z, best.minZ, best.maxZ);
    let inX = edgeX - state.pos.x;
    let inZ = edgeZ - state.pos.z;
    const distToEdge = Math.hypot(inX, inZ);
    if (distToEdge > 1e-4) {
      inX /= distToEdge;
      inZ /= distToEdge;
    } else {
      inX = fwdX;
      inZ = fwdZ;
    }

    const facingDot = inX * fwdX + inZ * fwdZ;
    if (facingDot < 0.25) {
      return this.rejectEval(fromAir);
    }

    const targetYaw = Math.atan2(inX, inZ);
    const relTop = best.maxY - state.pos.y;

    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    const statSpeed = phys.climbSpeedMult;

    // Narrow walls/fences/hurdles (thickness <= 0.62m along approach axis) can trigger cross-over VAULT
    const boxSizeX = best.maxX - best.minX;
    const boxSizeZ = best.maxZ - best.minZ;
    const spanAlongApproach = Math.abs(inX) >= Math.abs(inZ) ? boxSizeX : boxSizeZ;
    const farProbeX = edgeX + inX * (spanAlongApproach + 0.18);
    const farProbeZ = edgeZ + inZ * (spanAlongApproach + 0.18);
    const isThinObstacle =
      spanAlongApproach <= 0.62 &&
      (farProbeX < best.minX ||
        farProbeX > best.maxX ||
        farProbeZ < best.minZ ||
        farProbeZ > best.maxZ);
    const startFloor = physics.getFloorHeightUnder(
      state.pos.x,
      state.pos.z,
      state.pos.y,
      STEP_UP_MAX_GROUNDED
    ).y;
    const barrierHeightFromFloor = best.maxY - startFloor;
    const MIN_VAULT_HEIGHT = 0.76;

    // === Multi-Factor Climb vs. Ragdoll Arbitration ===
    const horizSpd = Math.hypot(state.vel.x, state.vel.z);
    const inwardHoriz = state.vel.x * inX + state.vel.z * inZ;
    const glancingRatio = horizSpd > 0.35 ? inwardHoriz / horizSpd : 1.0;
    const staminaRatio = settings.infiniteStamina
      ? 1.0
      : THREE.MathUtils.clamp(state.stamina / MAX_STAMINA, 0, 1);
    const healthRatio = THREE.MathUtils.clamp(state.health / Math.max(1, state.maxHealth), 0, 1);
    const bodyAgility = THREE.MathUtils.clamp(
      (phys.climbSpeedMult - 0.85) * 2.2 + (settings.muscle - settings.fat) / 140,
      -0.65,
      0.85
    );

    if (fromAir) {
      const isDeliberateJumpClimb =
        state.jumpedIntoAir &&
        state.airborneTime < 0.46 &&
        state.vel.y > -0.8 &&
        state.hasActiveMoveInput &&
        !state.movingBackward &&
        facingDot > 0.62 &&
        relTop >= 0.42;

      // Hard physical disqualifiers where grabbing a ledge is unrealistic or dangerous
      if (state.movingBackward || facingDot < 0.42) {
        return this.rejectEval(true);
      }
      if (state.vel.y <= -6.2) {
        return this.rejectEval(true);
      }
      if (relTop < 0.36 && inwardHoriz > 2.1) {
        return this.rejectEval(true);
      }
      if (!state.hasActiveMoveInput && inwardHoriz > 3.1) {
        return this.rejectEval(true);
      }
      if (
        relTop > 1.42 &&
        inwardHoriz > 5.45 &&
        !isThinObstacle &&
        !(isDeliberateJumpClimb && state.vel.y > 0.4 && relTop <= 1.85 && state.exhaustedTimer <= 0)
      ) {
        return this.rejectEval(true);
      }

      // Weighted multi-factor comparison: Climb Affinity vs. Ragdoll Risk
      let climbScore = 0;
      let ragdollScore = 0;

      // 1. Ledge height relative to body (waist/chest sweet spot vs shin clip vs high reach)
      if (relTop >= 0.50 && relTop <= 1.36) {
        climbScore += 2.1;
      } else if (relTop > 1.36 && relTop <= 1.62) {
        climbScore += 1.05;
        ragdollScore += isDeliberateJumpClimb ? 0.25 : 0.55;
      } else if (relTop > 1.62) {
        ragdollScore += isDeliberateJumpClimb ? 0.65 : 1.45;
      } else if (relTop < 0.50) {
        ragdollScore += (0.50 - relTop) * 8.5;
      }

      // 2. Horizontal slam speed & inward normal energy
      if (inwardHoriz <= 3.6) {
        climbScore += 1.5;
      } else if (inwardHoriz > 4.4) {
        const speedPenaltyScale =
          isDeliberateJumpClimb && relTop >= 0.68 && state.vel.y > 0.2 ? 0.52 : 1.45;
        ragdollScore += (inwardHoriz - 4.4) * speedPenaltyScale;
      }

      // 3. Thin fence/hurdle vs solid block behavior at speed (short obstacles < 0.54m never auto-vault)
      if (isThinObstacle) {
        const vaultMaxHoriz = isDeliberateJumpClimb ? 8.2 : 5.6;
        if (
          barrierHeightFromFloor >= MIN_VAULT_HEIGHT &&
          relTop >= 0.46 &&
          relTop <= 1.55 &&
          inwardHoriz <= vaultMaxHoriz &&
          facingDot > 0.56
        ) {
          climbScore += isDeliberateJumpClimb ? 2.45 : 1.55; // clean DbD jump-to-vault window
        } else if (
          relTop < 0.78 &&
          inwardHoriz > 3.9 &&
          !(isDeliberateJumpClimb && relTop >= 0.30 && state.vel.y > 0.25)
        ) {
          ragdollScore += 1.65; // clipped hurdle at speed without jumping -> trip over!
        }
      }

      // 4. Vertical velocity & airtime trajectory
      if (state.vel.y >= -1.6) {
        climbScore += 1.25;
      } else if (state.vel.y < -2.8) {
        ragdollScore += (-state.vel.y - 2.8) * 1.15;
      }
      if (isDeliberateJumpClimb) {
        climbScore += state.vel.y > 0.5 ? 2.45 : 1.45;
      } else if (state.jumpedIntoAir && state.airborneTime < 0.44) {
        climbScore += 0.85;
      } else if (state.airborneTime > 0.72) {
        ragdollScore += (state.airborneTime - 0.72) * 2.2;
      }

      // 5. Approach angle & alignment (glancing side impacts knock player off-axis)
      climbScore += THREE.MathUtils.clamp((facingDot - 0.55) * 2.4, -1.2, 1.1);
      if (glancingRatio < 0.62 && horizSpd > 3.2) {
        ragdollScore += (0.62 - glancingRatio) * 3.8;
      }

      // 6. Sprint momentum, stamina, health, and physique
      if (state.sprintMeter > 5.0 && inwardHoriz > 4.6) {
        ragdollScore += isDeliberateJumpClimb && relTop >= 0.68 && state.vel.y > 0.2 ? 0.35 : 1.15;
      }
      if (state.exhaustedTimer > 0) {
        ragdollScore += 1.95;
      } else if (staminaRatio < 0.22) {
        ragdollScore += (0.22 - staminaRatio) * 5.0;
      } else {
        climbScore += 0.55 * staminaRatio;
      }
      if (healthRatio < 0.38 || state.recentDamage > 10) {
        ragdollScore += 0.95;
      }
      climbScore += bodyAgility;

      // 7. Landing clearance check: if thin obstacle drops too far (> 2.4m) on far side, hesitate/fail fast vaults
      if (isThinObstacle) {
        const farFloor = physics.getFloorHeightUnder(
          edgeX + inX * 0.9,
          edgeZ + inZ * 0.9,
          best.maxY,
          STEP_UP_MAX_GROUNDED
        );
        const dropH = best.maxY - farFloor.y;
        if (dropH > 2.4) {
          ragdollScore += 1.4;
        }
      }

      if (ragdollScore > climbScore) {
        return this.rejectEval(true);
      }
    } else {
      // Grounded climb check: reject only if tap-sprinting headfirst into a shin-level thin hurdle while exhausted/off-axis
      if (
        isThinObstacle &&
        relTop < 0.75 &&
        state.sprintMeter > 5.3 &&
        inwardHoriz > 5.05 &&
        (state.exhaustedTimer > 0 || glancingRatio < 0.65)
      ) {
        return this.rejectEval(false);
      }
    }

    const tanX = inZ;
    const tanZ = -inX;
    const gripInset = isThinObstacle ? 0.08 : 0.05;
    clampToBoxMargin(
      edgeX + tanX * 0.21 + inX * gripInset,
      edgeZ + tanZ * 0.21 + inZ * gripInset,
      best,
      0.04,
      0.25,
      _edgeClampOut
    );
    this.climbPlanLeftHand.set(_edgeClampOut[0], best.maxY + 0.012, _edgeClampOut[1]);
    clampToBoxMargin(
      edgeX - tanX * 0.21 + inX * gripInset,
      edgeZ - tanZ * 0.21 + inZ * gripInset,
      best,
      0.04,
      0.25,
      _edgeClampOut
    );
    this.climbPlanRightHand.set(_edgeClampOut[0], best.maxY + 0.012, _edgeClampOut[1]);

    // Thin-obstacle Vault: enforce waist/hip minimum height (>= 0.76m) so short blocks (< 0.76m) step up cleanly instead of vaulting
    const eligibleVaultRel = fromAir ? relTop >= 0.46 : relTop >= 0.74;
    if (
      isThinObstacle &&
      relTop <= 1.58 &&
      eligibleVaultRel &&
      barrierHeightFromFloor >= MIN_VAULT_HEIGHT &&
      facingDot >= 0.46
    ) {
      // Vault Tier: Fast (sprint/run -> CC0 speed vault), Medium (jog/angled -> side vault), Slow (walk/standing -> two-hand clamber)
      const hasFastSpeed =
        inwardHoriz >= 2.55 ||
        state.moveBlendRatio >= 1.42 ||
        (state.sprintHeld && inwardHoriz >= 1.65);
      const hasMedSpeed =
        inwardHoriz >= 1.15 || state.moveBlendRatio >= 0.72 || state.sprintHeld;
      const vaultTier: VaultTier =
        facingDot >= 0.66 && hasFastSpeed
          ? 'FAST'
          : facingDot >= 0.46 && hasMedSpeed
          ? 'MEDIUM'
          : 'SLOW';

      // Compute exact exit point on far side of obstacle along vault normal
      let tFar = spanAlongApproach;
      if (Math.abs(inX) > 1e-4) {
        const txFar = inX > 0 ? (best.maxX - edgeX) / inX : (best.minX - edgeX) / inX;
        if (txFar > 0) tFar = Math.min(tFar, txFar);
      }
      if (Math.abs(inZ) > 1e-4) {
        const tzFar = inZ > 0 ? (best.maxZ - edgeZ) / inZ : (best.minZ - edgeZ) / inZ;
        if (tzFar > 0) tFar = Math.min(tFar, tzFar);
      }
      const wallThick = THREE.MathUtils.clamp(tFar, 0.16, 0.62);
      const farLandMargin = vaultTier === 'FAST' ? 0.82 : vaultTier === 'MEDIUM' ? 0.64 : 0.52;
      const landDist = wallThick + farLandMargin;

      const landX = edgeX + inX * landDist;
      const landZ = edgeZ + inZ * landDist;
      const farFloor = physics.getFloorHeightUnder(landX, landZ, best.maxY, STEP_UP_MAX_GROUNDED);
      const dropH = best.maxY - farFloor.y;
      // Keep pelvis ~0.18-0.22m above barrier top at apex so legs sweep cleanly without tipping forward
      const apexClearDrop = vaultTier === 'FAST' ? 0.70 : vaultTier === 'MEDIUM' ? 0.72 : 0.76;
      const apexY = Math.max(
        Math.max(startFloor, state.pos.y) + 0.18,
        best.maxY - apexClearDrop
      );
      const edgeMidX = edgeX + inX * (wallThick * 0.5);
      const edgeMidZ = edgeZ + inZ * (wallThick * 0.5);

      const farLandingClear =
        physics.hasOverheadClearance(landX, farFloor.y, landZ, STAND_HEIGHT) &&
        physics.hasOverheadClearance(edgeMidX, best.maxY, edgeMidZ, 1.12) &&
        !physics.isPointBlockedByCollider(landX, farFloor.y + 0.48, landZ, PLAYER_RADIUS * 0.55) &&
        !physics.isPointBlockedByCollider(landX, farFloor.y + 1.28, landZ, PLAYER_RADIUS * 0.55);

      if (dropH >= 0.70 && dropH <= 2.55 && farLandingClear) {
        const isLowVault = relTop <= 0.92 && vaultTier !== 'FAST';
        const plantInset = Math.min(wallThick * 0.45, 0.12);
        clampToBoxMargin(
          edgeX + tanX * 0.17 + inX * plantInset,
          edgeZ + tanZ * 0.17 + inZ * plantInset,
          best,
          0.04,
          0.25,
          _edgeClampOut
        );
        this.climbPlanLeftHand.set(_edgeClampOut[0], best.maxY + 0.015, _edgeClampOut[1]);
        clampToBoxMargin(
          edgeX - tanX * 0.17 + inX * plantInset,
          edgeZ - tanZ * 0.17 + inZ * plantInset,
          best,
          0.04,
          0.25,
          _edgeClampOut
        );
        this.climbPlanRightHand.set(_edgeClampOut[0], best.maxY + 0.015, _edgeClampOut[1]);

        this.climbPlanEdgePos.set(edgeMidX, apexY, edgeMidZ);
        this.climbPlanHangPos.set(
          THREE.MathUtils.lerp(state.pos.x, this.climbPlanEdgePos.x, 0.5),
          THREE.MathUtils.lerp(state.pos.y, apexY, 0.72),
          THREE.MathUtils.lerp(state.pos.z, this.climbPlanEdgePos.z, 0.5)
        );
        this.climbPlanEndPos.set(landX, farFloor.y, landZ);
        this.climbPlanStartPos.copy(state.pos);

        const baseDur =
          vaultTier === 'FAST'
            ? relTop <= 0.95
              ? 0.44
              : 0.50
            : vaultTier === 'MEDIUM'
            ? relTop <= 0.95
              ? 0.58
              : 0.66
            : relTop <= 0.95
            ? 0.76
            : 0.88;
        const exitSpeed =
          vaultTier === 'FAST'
            ? Math.max(inwardHoriz, state.sprintHeld ? 5.65 : 4.45)
            : vaultTier === 'MEDIUM'
            ? THREE.MathUtils.clamp(Math.max(inwardHoriz * 0.9, 3.2), 3.2, 4.1)
            : 2.2;

        const plan = this.climbPlanTmp;
        plan.box = best;
        plan.mode = isLowVault ? 'VAULT_LOW' : 'VAULT';
        plan.vaultTier = vaultTier;
        plan.exitSpeed = exitSpeed;
        plan.fromAir = fromAir;
        plan.duration = (fromAir ? baseDur * 0.92 : baseDur) / statSpeed;
        plan.targetYaw = targetYaw;
        plan.ledgeTopY = best.maxY;
        plan.startFloorY = startFloor;
        this.evalOut.plan = plan;
        this.evalOut.ragdollPreferred = false;
        return this.evalOut;
      }
    }

    // Only allow leg step-up (LOW) up to realistic hip height; chest-high ledges use two-handed TALL climb
    const mode: ClimbMode = relTop > (fromAir ? 0.85 : 0.95) ? 'TALL' : 'LOW';
    const baseDuration =
      mode === 'TALL'
        ? fromAir
          ? THREE.MathUtils.clamp(0.84 + relTop * 0.34, 0.94, 1.50)
          : THREE.MathUtils.clamp(1.06 + relTop * 0.28, 1.18, 1.52)
        : fromAir
        ? THREE.MathUtils.clamp(0.54 + Math.max(0, relTop) * 0.30, 0.58, 0.88)
        : THREE.MathUtils.clamp(0.54 + relTop * 0.34, 0.62, 0.92);

    clampToBoxMargin(edgeX + inX * 0.38, edgeZ + inZ * 0.38, best, 0.16, 0.25, _edgeClampOut);
    const endX = _edgeClampOut[0];
    const endZ = _edgeClampOut[1];

    // For stair-style LOW step-up, hangPos holds root slightly back/low while planted trail foot stays on lower platform & lead foot steps on top
    if (mode === 'TALL') {
      this.climbPlanHangPos.set(
        THREE.MathUtils.lerp(state.pos.x, edgeX - inX * 0.3, 0.72),
        fromAir
          ? THREE.MathUtils.clamp(
              state.pos.y + 0.12,
              Math.max(startFloor, best.maxY - 1.75),
              best.maxY - 0.68
            )
          : Math.max(startFloor + 0.08, best.maxY - 1.76),
        THREE.MathUtils.lerp(state.pos.z, edgeZ - inZ * 0.3, 0.72)
      );
      this.climbPlanEdgePos.set(
        edgeX - inX * 0.16,
        Math.max(this.climbPlanHangPos.y + 0.28, best.maxY - 0.46),
        edgeZ - inZ * 0.16
      );
    } else {
      this.climbPlanHangPos.set(
        THREE.MathUtils.lerp(state.pos.x, edgeX - inX * 0.24, 0.75),
        fromAir
          ? Math.max(startFloor, Math.min(state.pos.y + 0.08, best.maxY - 0.34))
          : startFloor + Math.min(0.11, Math.max(0.03, relTop * 0.09)),
        THREE.MathUtils.lerp(state.pos.z, edgeZ - inZ * 0.24, 0.75)
      );
      this.climbPlanEdgePos.set(
        edgeX + inX * 0.14,
        THREE.MathUtils.lerp(this.climbPlanHangPos.y, best.maxY, 0.82),
        edgeZ + inZ * 0.14
      );
    }

    this.climbPlanStartPos.copy(state.pos);
    this.climbPlanEndPos.set(endX, best.maxY, endZ);

    const plan = this.climbPlanTmp;
    plan.box = best;
    plan.mode = mode;
    plan.vaultTier = undefined;
    plan.exitSpeed = undefined;
    plan.fromAir = fromAir;
    plan.duration = baseDuration / statSpeed;
    plan.targetYaw = targetYaw;
    plan.ledgeTopY = best.maxY;
    plan.startFloorY = startFloor;
    this.evalOut.plan = plan;
    this.evalOut.ragdollPreferred = false;
    return this.evalOut;
  }

  public startClimb(
    state: MovementRuntimeState,
    plan: ClimbPlan,
    animRuntime: AnimRuntimeState
  ): void {
    state.climbCounter += 1;
    const mir: 1 | -1 = state.climbCounter % 2 === 0 ? 1 : -1;
    state.climbMode = plan.mode;
    state.climbVaultTier = plan.vaultTier ?? 'FAST';
    state.climbExitSpeed = plan.exitSpeed ?? 2.4;
    state.climbFromAir = plan.fromAir;
    state.climbDuration = plan.duration;
    state.climbTimer = plan.duration;
    state.climbTargetYaw = plan.targetYaw;
    state.climbStartPos.copy(plan.startPos);
    const inX = Math.sin(plan.targetYaw);
    const inZ = Math.cos(plan.targetYaw);
    const tanX = inZ;
    const tanZ = -inX;
    let vx = state.vel.x;
    let vz = state.vel.z;
    if (plan.mode === 'TALL') {
      const inward = vx * inX + vz * inZ;
      if (inward > 0) {
        vx -= inward * 0.85 * inX;
        vz -= inward * 0.85 * inZ;
      }
    }
    const hSpeed = Math.hypot(vx, vz);
    const maxEntryH = plan.mode === 'VAULT' || plan.mode === 'VAULT_LOW' ? 7.2 : 3.6;
    const hScale = hSpeed > maxEntryH ? maxEntryH / hSpeed : 1.0;
    state.climbStartVel.set(
      vx * hScale,
      THREE.MathUtils.clamp(state.vel.y, -1.8, 4.2),
      vz * hScale
    );
    state.climbHangPos.copy(plan.hangPos);
    state.climbEdgePos.copy(plan.edgePos);
    state.climbEndPos.copy(plan.endPos);
    state.climbLeftHandWorld.copy(plan.leftHandWorld);
    state.climbRightHandWorld.copy(plan.rightHandWorld);
    state.climbInDir.set(inX, 0, inZ);
    state.climbLedgeTopY = plan.ledgeTopY;

    // Exact lower-platform & upper-platform stair footholds for stair-style LOW climbing
    const edgeX = THREE.MathUtils.clamp(plan.startPos.x, plan.box.minX, plan.box.maxX);
    const edgeZ = THREE.MathUtils.clamp(plan.startPos.z, plan.box.minZ, plan.box.maxZ);
    const leadSide = mir; // +1 = left foot leads, -1 = right foot leads
    clampToBoxMargin(
      edgeX + inX * 0.24 + tanX * leadSide * 0.1,
      edgeZ + inZ * 0.24 + tanZ * leadSide * 0.1,
      plan.box,
      0.14,
      0.22,
      _edgeClampOut
    );
    const leadTopX = _edgeClampOut[0];
    const leadTopZ = _edgeClampOut[1];
    clampToBoxMargin(
      edgeX + inX * 0.38 - tanX * leadSide * 0.1,
      edgeZ + inZ * 0.38 - tanZ * leadSide * 0.1,
      plan.box,
      0.14,
      0.22,
      _edgeClampOut
    );
    const trailTopX = _edgeClampOut[0];
    const trailTopZ = _edgeClampOut[1];

    animRuntime.climbMode = plan.mode;
    animRuntime.climbVaultTier = state.climbVaultTier;
    animRuntime.climbFromAir = plan.fromAir;
    animRuntime.climbMirror = mir;
    animRuntime.climbVariant = (state.climbCounter * 0.37) % 1;
    animRuntime.climbProgress = 0;
    animRuntime.climbLeftHandWorld.copy(plan.leftHandWorld);
    animRuntime.climbRightHandWorld.copy(plan.rightHandWorld);
    animRuntime.climbStartY = plan.startFloorY;
    animRuntime.climbLedgeTopY = plan.ledgeTopY;
    animRuntime.climbRelTop = plan.ledgeTopY - plan.startPos.y;
    animRuntime.climbTrailFootStartWorld.set(
      plan.startPos.x - tanX * leadSide * 0.105 - inX * 0.05,
      plan.startFloorY + 0.078,
      plan.startPos.z - tanZ * leadSide * 0.105 - inZ * 0.05
    );
    animRuntime.climbLeadFootTopWorld.set(leadTopX, plan.ledgeTopY + 0.078, leadTopZ);
    animRuntime.climbTrailFootEndWorld.set(trailTopX, plan.ledgeTopY + 0.078, trailTopZ);

    state.vel.set(0, 0, 0);
    state.grounded = false;
    state.crouching = false;
    state.crouchWanted = false;
    state.landHardTimer = 0;
    state.landRollKind = null;
    state.landStepTimer = 0;
    state.rollJumpQueued = false;
    state.jumpDiveChordQueued = false;
    state.airKickChordQueued = false;
    state.kickChordTimer = 0;
    state.crouchChordTimer = 0;
    state.jumpQueued = false;
    state.spaceMountQueued = false;
  }

  public stepActiveClimb(
    state: MovementRuntimeState,
    combat: CombatEngine,
    hasMoveInput: boolean,
    desiredDirX: number,
    desiredDirZ: number,
    dt: number,
    ctx: MovementStepContext
  ): boolean {
    if (state.climbTimer <= 0) return false;

    combat.cancel();
    this.staminaSprint.decaySprintMeter(state, dt * 50.0, false);
    const prevX = state.pos.x;
    const prevY = state.pos.y;
    const prevZ = state.pos.z;

    const climbSpeedFactor =
      state.climbMode === 'LOW' ||
      state.climbMode === 'VAULT' ||
      state.climbMode === 'VAULT_LOW'
        ? 1.0
        : this.staminaSprint.getStaminaClimbSpeedFactor(state, ctx.settings);

    state.climbTimer = Math.max(0, state.climbTimer - dt * climbSpeedFactor);
    const p = 1 - state.climbTimer / state.climbDuration;
    ctx.animRuntime.climbProgress = p;
    ctx.animRuntime.climbMode = state.climbMode;

    const isVault = state.climbMode === 'VAULT' || state.climbMode === 'VAULT_LOW';
    const yawRateAlign = isVault ? 20 : 12;
    const yawDiff = shortestAngleDiff(state.currentRotation, state.climbTargetYaw);
    state.currentRotation = normalizeAngle(
      state.currentRotation + yawDiff * Math.min(1, yawRateAlign * dt)
    );

    const palmPush =
      state.climbMode === 'TALL' && p > 0.58
        ? THREE.MathUtils.smoothstep((p - 0.58) / 0.22, 0, 1) * 0.11
        : state.climbMode === 'LOW'
        ? 0.06
        : 0;
    ctx.animRuntime.climbLeftHandWorld
      .copy(state.climbLeftHandWorld)
      .addScaledVector(state.climbInDir, palmPush);
    ctx.animRuntime.climbRightHandWorld
      .copy(state.climbRightHandWorld)
      .addScaledVector(state.climbInDir, palmPush);

    // Evaluate smooth Catmull-Rom curve across control points (continuous position & velocity)
    if (isVault) {
      // Smooth continuous parabolic DbD vault trajectory over the barrier apex
      _climbCurvePts[0].copy(state.climbStartPos);
      _climbCurvePts[1].copy(state.climbEdgePos);
      _climbCurvePts[2].copy(state.climbEndPos);
      evalCatmullPoints(_climbCurvePts, 3, p, state.pos);
    } else {
      _climbCurvePts[0].copy(state.climbStartPos);
      _climbCurvePts[1].copy(state.climbHangPos);
      _climbCurvePts[2].copy(state.climbEdgePos);
      _climbCurvePts[3].copy(state.climbEndPos);
      evalCatmullPoints(_climbCurvePts, 4, p, state.pos);
    }

    // Blend entry inertia smoothly over the opening 0.24 fraction so velocity at p=0 matches pre-climb momentum
    if (p < 0.24) {
      const elapsed = p * state.climbDuration;
      const inertiaBlend = Math.pow(1 - p / 0.24, 2);
      const ix = state.climbStartPos.x + state.climbStartVel.x * elapsed;
      const iy =
        state.climbStartPos.y +
        state.climbStartVel.y * elapsed -
        0.5 * GRAVITY * 0.35 * elapsed * elapsed;
      const iz = state.climbStartPos.z + state.climbStartVel.z * elapsed;
      state.pos.x = THREE.MathUtils.lerp(state.pos.x, ix, inertiaBlend * 0.78);
      state.pos.y = THREE.MathUtils.lerp(
        state.pos.y,
        Math.max(state.climbStartPos.y - 0.04, iy),
        inertiaBlend * 0.65
      );
      state.pos.z = THREE.MathUtils.lerp(state.pos.z, iz, inertiaBlend * 0.78);
    }

    const safeDt = Math.max(0.004, dt);
    state.vel.set(
      (state.pos.x - prevX) / safeDt,
      (state.pos.y - prevY) / safeDt,
      (state.pos.z - prevZ) / safeDt
    );
    state.state = isVault ? 'CLIMB_VAULT' : 'CLIMB';

    if (state.climbTimer === 0) {
      state.pos.copy(state.climbEndPos);
      state.grounded = true;
      state.jumpedIntoAir = false;
      state.airborneTime = 0;
      state.visualStepOffsetY = 0;
      if (hasMoveInput) {
        const exitSpd = isVault ? Math.max(2.4, state.climbExitSpeed) : 2.4;
        state.vel.set(desiredDirX * exitSpd, 0, desiredDirZ * exitSpd);
        state.moveBlendRatio = isVault
          ? exitSpd >= 4.8
            ? 2.25
            : exitSpd >= 3.2
            ? 1.55
            : 1.05
          : 1.15;
      } else {
        state.vel.set(state.climbInDir.x * 0.42, 0, state.climbInDir.z * 0.42);
        state.moveBlendRatio = 0;
      }
    }
    state.jumpQueued = false;
    state.spaceMountQueued = false;
    return true;
  }
}
