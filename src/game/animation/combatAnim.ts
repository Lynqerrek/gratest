import * as THREE from 'three';
import { type CombatFrameContext, evalKickPhases, strikeCurve } from '../ik';
import { PlayerJoints } from '../playerModel';
import { AnimFrameContext, AnimPoseInput, AnimRuntimeState, TARGET } from './types';

export type { CombatFrameContext };

const _kickImpactPosTmp = new THREE.Vector3();

export function evaluateCombatOverlayPose(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  ctx: AnimFrameContext
): CombatFrameContext {
  const {
    state,
    dt,
    playerWorldY,
    rollJumpPrimed = false,
    doorBargeProgress = 0,
    combatGuard = false,
    punchProgress = 0,
    punchType = 'RIGHT_CROSS',
    combatTargetWorld = null,
    combatStrikeId = 0,
    combatStanceSign = 1,
    combatImpactSeq = 0,
    combatImpactDirWorld = null,
    combatImpactStrength = 0,
    combatTargetLower = false,
  } = input;

  // Tight Protective Boxing Guard + Uppercuts, Overhands & Procedural Footwork
  let standLFootPitch = 0;
  let standRFootPitch = 0;
  let standLFootYaw = 0.07;
  let standRFootYaw = -0.07;

  const activeStrikeP = THREE.MathUtils.clamp(punchProgress, 0, 1);
  const hasActiveStrike = activeStrikeP > 0 && activeStrikeP < 1;
  const isFrontPushKick =
    hasActiveStrike && (punchType === 'FRONT_PUSH_KICK' || punchType === 'LEFT_FRONT_PUSH_KICK');
  const isRoundhouseKick =
    hasActiveStrike && (punchType === 'ROUNDHOUSE_KICK' || punchType === 'LEFT_ROUNDHOUSE_KICK');
  const isLowLegKick =
    hasActiveStrike && (punchType === 'LOW_LEG_KICK' || punchType === 'LEFT_LOW_LEG_KICK');
  const isClinchKnee =
    hasActiveStrike && (punchType === 'CLINCH_KNEE' || punchType === 'LEFT_CLINCH_KNEE');
  const isStomp =
    hasActiveStrike && (punchType === 'STOMP' || punchType === 'LEFT_STOMP');
  const isLegStrike =
    isFrontPushKick || isRoundhouseKick || isLowLegKick || isClinchKnee || isStomp;
  const kickIsLeft =
    hasActiveStrike &&
    (punchType === 'LEFT_FRONT_PUSH_KICK' ||
      punchType === 'LEFT_ROUNDHOUSE_KICK' ||
      punchType === 'LEFT_LOW_LEG_KICK' ||
      punchType === 'LEFT_CLINCH_KNEE' ||
      punchType === 'LEFT_STOMP');
  const isAirborneKickState =
    (state === 'JUMP' || state === 'FALL') && !rollJumpPrimed && isLegStrike;

  const canCombatOverlay =
    (ctx.footIkMode === 'STAND' || ctx.footIkMode === 'GAIT' || isAirborneKickState) &&
    state !== 'LAND_HARD' &&
    state !== 'SKID_TURN' &&
    doorBargeProgress <= 0;

  if (!canCombatOverlay) {
    anim.combatGuardBlend = 0;
    anim.armSpringInit = false;
    anim.armPoseInit = false;
    anim.combatVelInit = false;
    anim.lStandFootOffX = 0;
    anim.lStandFootOffZ = 0;
    anim.rStandFootOffX = 0;
    anim.rStandFootOffZ = 0;
    anim.lStandStepLiftY = 0;
    anim.rStandStepLiftY = 0;
    anim.lKickBlend = 0;
    anim.rKickBlend = 0;
    anim.combatStanceBlend = 1;
    anim.combatStepStrikeId = -1;
    anim.combatStrikeSwitchedStance = false;
    anim.combatStrikeLeadIsLeft = true;
  } else {
    const wantsGuard = combatGuard || (punchProgress > 0 && punchProgress < 1);
    const rate = isAirborneKickState ? 28.0 : wantsGuard ? 16.0 : 10.5;
    anim.combatGuardBlend = THREE.MathUtils.damp(anim.combatGuardBlend, wantsGuard ? 1 : 0, rate, dt);
    if (hasActiveStrike && combatStrikeId > 0 && combatStrikeId !== anim.combatStepStrikeId) {
      anim.combatStepStrikeId = combatStrikeId;
      const wasLeftLead = anim.combatStanceBlend >= 0;
      const nextLeftLead = combatStanceSign > 0;
      anim.combatStrikeSwitchedStance = wasLeftLead !== nextLeftLead;
      anim.combatStrikeLeadIsLeft = nextLeftLead;
    }
    const targetStance = wantsGuard || anim.combatGuardBlend > 0.14 ? combatStanceSign : 1;
    const stanceRate = isLegStrike ? 10.5 : hasActiveStrike ? 13.5 : wantsGuard ? 8.5 : 5.0;
    anim.combatStanceBlend = THREE.MathUtils.damp(
      anim.combatStanceBlend,
      targetStance,
      stanceRate,
      dt
    );
    if (anim.combatGuardBlend < 0.004 && !wantsGuard) {
      anim.combatGuardBlend = 0;
      anim.armSpringInit = false;
      anim.armPoseInit = false;
      anim.combatVelInit = false;
    }
  }

  const guardW = anim.combatGuardBlend;

  // Track kick/knee impact recoil & early retreat state
  if (!isLegStrike) {
    anim.kickHitActive = false;
    anim.kickHitAtP = 1;
    anim.rLegRecoilPos.set(0, 0, 0);
    anim.rLegRecoilVel.set(0, 0, 0);
  } else {
    if (combatStrikeId > 0 && combatStrikeId !== anim.lastKickStrikeId) {
      anim.lastKickStrikeId = combatStrikeId;
      anim.kickHitActive = false;
      anim.kickHitAtP = 1;
      anim.rLegRecoilPos.set(0, 0, 0);
      anim.rLegRecoilVel.set(0, 0, 0);
    }
    if (combatImpactSeq > 0 && combatImpactSeq !== anim.lastKickImpactSeq) {
      anim.lastKickImpactSeq = combatImpactSeq;
      anim.kickHitActive = true;
      anim.kickHitAtP = activeStrikeP;

      joints.root.updateMatrixWorld(true);
      if (isClinchKnee) {
        (kickIsLeft ? joints.leftKnee : joints.rightKnee).getWorldPosition(_kickImpactPosTmp);
      } else {
        (kickIsLeft ? joints.leftFoot : joints.rightFoot).getWorldPosition(_kickImpactPosTmp);
      }
      anim.kickHitPointWorld.copy(_kickImpactPosTmp);

      if (combatImpactDirWorld && combatImpactDirWorld.lengthSq() > 1e-5) {
        anim.kickHitNormalWorld.copy(combatImpactDirWorld).negate().normalize();
      } else {
        anim.kickHitNormalWorld.set(-Math.sin(joints.root.rotation.y), 0, -Math.cos(joints.root.rotation.y));
      }

      const impStr = THREE.MathUtils.clamp(combatImpactStrength || 1, 0.5, 1.8);
      anim.rLegRecoilVel.copy(anim.kickHitNormalWorld).multiplyScalar(1.55 * impStr);
      anim.rLegRecoilVel.y += 0.42 * impStr;
      anim.combatTorsoPitchVel -= 0.95 * impStr;
      anim.combatTorsoYawVel += (kickIsLeft ? -1.05 : 1.05) * impStr;
    }

    const kLeg = 175;
    const cLeg = 24;
    const subLegDt = Math.min(0.025, dt);
    const accX = -kLeg * anim.rLegRecoilPos.x - cLeg * anim.rLegRecoilVel.x;
    const accY = -kLeg * anim.rLegRecoilPos.y - cLeg * anim.rLegRecoilVel.y;
    const accZ = -kLeg * anim.rLegRecoilPos.z - cLeg * anim.rLegRecoilVel.z;
    anim.rLegRecoilVel.x += accX * subLegDt;
    anim.rLegRecoilVel.y += accY * subLegDt;
    anim.rLegRecoilVel.z += accZ * subLegDt;
    anim.rLegRecoilPos.x = THREE.MathUtils.clamp(anim.rLegRecoilPos.x + anim.rLegRecoilVel.x * subLegDt, -0.28, 0.28);
    anim.rLegRecoilPos.y = THREE.MathUtils.clamp(anim.rLegRecoilPos.y + anim.rLegRecoilVel.y * subLegDt, -0.22, 0.28);
    anim.rLegRecoilPos.z = THREE.MathUtils.clamp(anim.rLegRecoilPos.z + anim.rLegRecoilVel.z * subLegDt, -0.28, 0.28);
  }

  const kickTargetLowness =
    isLegStrike && combatTargetWorld
      ? THREE.MathUtils.clamp((playerWorldY + 0.72 - combatTargetWorld.y) / 0.54, 0, 1)
      : 0;

  // Step 2nd-order torso impact recoil spring
  {
    const kTorso = 145;
    const cTorso = 15.5;
    anim.combatTorsoPitchVel += (-kTorso * anim.combatTorsoPitchSpring - cTorso * anim.combatTorsoPitchVel) * dt;
    anim.combatTorsoPitchSpring = THREE.MathUtils.clamp(
      anim.combatTorsoPitchSpring + anim.combatTorsoPitchVel * dt,
      -0.35,
      0.35
    );
    anim.combatTorsoYawVel += (-kTorso * anim.combatTorsoYawSpring - cTorso * anim.combatTorsoYawVel) * dt;
    anim.combatTorsoYawSpring = THREE.MathUtils.clamp(
      anim.combatTorsoYawSpring + anim.combatTorsoYawVel * dt,
      -0.42,
      0.42
    );
    if (Math.abs(anim.combatTorsoPitchSpring) < 0.001 && Math.abs(anim.combatTorsoPitchVel) < 0.01) {
      anim.combatTorsoPitchSpring = 0;
      anim.combatTorsoPitchVel = 0;
    }
    if (Math.abs(anim.combatTorsoYawSpring) < 0.001 && Math.abs(anim.combatTorsoYawVel) < 0.01) {
      anim.combatTorsoYawSpring = 0;
      anim.combatTorsoYawVel = 0;
    }
  }

  let lStepX = 0;
  let lStepZ = 0;
  let rStepX = 0;
  let rStepZ = 0;
  let lStepLift = 0;
  let rStepLift = 0;

  if (guardW > 0.004 && canCombatOverlay) {
    const isCrouchCombat = state === 'CROUCH_IDLE' || state === 'CROUCH_WALK';
    const isMovingCombat = ctx.footIkMode === 'GAIT';
    const isTiredCombat = state === 'EXHAUSTED' || state === 'EXHAUSTED_WALK';
    const weaveWave = Math.sin(anim.idleTime * 3.6);
    const slipWave = Math.cos(anim.idleTime * 3.6 - 0.55);
    const bounceWave = Math.abs(Math.sin(anim.idleTime * 3.6));

    const s = anim.combatStanceBlend;
    const leadT = (s + 1) * 0.5; // 1 = Orthodox (left lead), 0 = Southpaw (right lead)

    // Athletic boxing/MMA stance (mirrors seamlessly between Orthodox +1 and Southpaw -1)
    let guardPelvisYaw = (isMovingCombat ? -0.22 : -0.34 + weaveWave * 0.032) * s;
    let guardChestYaw = (isMovingCombat ? -0.16 : -0.26 + slipWave * 0.042) * s;
    let guardSpinePitch = isCrouchCombat
      ? 0.30
      : isTiredCombat
      ? 0.22
      : 0.135 + bounceWave * 0.012;
    let guardChestPitch = isCrouchCombat ? 0.14 : isTiredCombat ? 0.11 : 0.062;
    let guardChestRoll = (0.048 + weaveWave * 0.030) * s;
    let guardHeadPitch = isCrouchCombat ? -0.28 : 0.135;
    let guardHeadYaw = (isMovingCombat ? 0.34 : 0.56 - (weaveWave + slipWave) * 0.036) * s;

    if (!isCrouchCombat) {
      TARGET.pelvisY -= (isMovingCombat ? 0.032 : 0.056 + bounceWave * 0.008) * guardW;
      TARGET.pelvisRoll += (0.016 + weaveWave * 0.012) * s * guardW;
    }

    if (ctx.footIkMode === 'STAND' && !isCrouchCombat) {
      // Wide, athletic bladed stagger (smoothly switches lead/rear foot between Orthodox & Southpaw)
      lStepX = THREE.MathUtils.lerp(0.072, 0.052, leadT);
      lStepZ = THREE.MathUtils.lerp(-0.185, 0.205, leadT);
      rStepX = THREE.MathUtils.lerp(-0.052, -0.072, leadT);
      rStepZ = THREE.MathUtils.lerp(0.205, -0.185, leadT);

      TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, THREE.MathUtils.lerp(0.20, -0.22, leadT), guardW * 0.88);
      TARGET.lHipZ = THREE.MathUtils.lerp(TARGET.lHipZ, 0.034, guardW * 0.88);
      TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, THREE.MathUtils.lerp(0.34, 0.36, leadT), guardW * 0.88);
      TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, THREE.MathUtils.lerp(-0.22, 0.20, leadT), guardW * 0.88);
      TARGET.rHipZ = THREE.MathUtils.lerp(TARGET.rHipZ, -0.034, guardW * 0.88);
      TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, THREE.MathUtils.lerp(0.36, 0.34, leadT), guardW * 0.88);
      standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, THREE.MathUtils.lerp(0.58, -0.12, leadT), guardW);
      standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, THREE.MathUtils.lerp(0.12, -0.58, leadT), guardW);
      standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, THREE.MathUtils.lerp(0.09, 0.0, leadT), guardW);
      standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, THREE.MathUtils.lerp(0.0, 0.09, leadT), guardW);
    }

    // FK baseline matching tight peek-a-boo boxing shell (Post-FK Spring-Driven 2-Bone IK handles final pose)
    TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, THREE.MathUtils.lerp(-1.26, -1.32, leadT), guardW);
    TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, THREE.MathUtils.lerp(-0.16, -0.14, leadT), guardW);
    TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, THREE.MathUtils.lerp(-2.24, -2.14, leadT), guardW);
    TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, -0.08, guardW);

    TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, THREE.MathUtils.lerp(-1.32, -1.26, leadT), guardW);
    TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, THREE.MathUtils.lerp(0.14, 0.16, leadT), guardW);
    TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, THREE.MathUtils.lerp(-2.14, -2.24, leadT), guardW);
    TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, -0.08, guardW);

    // Upper-chest reach lean into outer-range strikes so punches & kicks visually connect cleanly
    let targetReachLean = 0;
    if (hasActiveStrike && combatTargetWorld) {
      const horizDistToTarget = Math.hypot(
        combatTargetWorld.x - joints.root.position.x,
        combatTargetWorld.z - joints.root.position.z
      );
      targetReachLean = THREE.MathUtils.clamp((horizDistToTarget - 0.50) / 0.56, 0, 1) * 0.18;
    }

    if (hasActiveStrike) {
      const lerp2 = (cur: number, lVal: number | null, dVal: number, lw: number, dw: number) =>
        THREE.MathUtils.lerp(lVal !== null ? THREE.MathUtils.lerp(cur, lVal, lw) : cur, dVal, dw);
      const standCombat = ctx.footIkMode === 'STAND' && !isCrouchCombat;
      const boxTorso = (
        pyL: number | null,
        pyD: number,
        cyL: number | null,
        cyD: number,
        crL: number | null,
        crD: number | null,
        hyL: number | null,
        hyD: number | null,
        lw: number,
        dw: number,
        lam: number,
        crW = dw
      ) => {
        guardPelvisYaw = lerp2(guardPelvisYaw, pyL, pyD, lw, dw);
        guardChestYaw = lerp2(guardChestYaw, cyL, cyD, lw, dw);
        if (crD !== null) guardChestRoll = lerp2(guardChestRoll, crL, crD, lw, crW);
        else if (crL !== null) guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, crL, lw);
        if (hyD !== null) guardHeadYaw = lerp2(guardHeadYaw, hyL, hyD, lw, dw);
        const activeW = THREE.MathUtils.clamp(Math.max(lw, dw) * 2.2, 0, 1);
        ctx.blendLambda = Math.max(ctx.blendLambda, THREE.MathUtils.lerp(22, lam, activeW));
      };
      const punchStep = (isLeadPrimary: boolean, leadFwd: number, rearFollow: number) => {
        if (!standCombat) return;
        const stepLeadIsLeft = anim.combatStrikeLeadIsLeft;
        const switchedStance = anim.combatStrikeSwitchedStance;

        if (switchedStance) {
          // Stance switch step: pick rear foot up high and step forward past lead foot into the new stance
          const switchPickUp = Math.sin(
            THREE.MathUtils.clamp(activeStrikeP / 0.30, 0, 1) * Math.PI
          );
          const switchReach =
            THREE.MathUtils.smoothstep(activeStrikeP, 0.02, 0.28) *
            (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.36, 0.84));
          const trailPush =
            THREE.MathUtils.smoothstep(activeStrikeP, 0.14, 0.36) *
            (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.62, 0.90));
          if (stepLeadIsLeft) {
            lStepZ += Math.max(0.13, leadFwd * 0.65) * switchReach;
            lStepLift += switchPickUp * 0.090;
            standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.26, trailPush);
          } else {
            rStepZ += Math.max(0.13, leadFwd * 0.65) * switchReach;
            rStepLift += switchPickUp * 0.090;
            standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.26, trailPush);
          }
        } else {
          // Same-stance step forward:
          // 1) Lead foot lifts and steps ahead (+leadFwd), then plants firmly while hips glide over it
          // 2) Rear foot pushes off with heel lift (-0.14m trail), then picks up to catch back into stance
          const leadOut =
            THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.24) *
            (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.28, 0.74));
          const leadPickUp = Math.sin(
            THREE.MathUtils.clamp(activeStrikeP / 0.25, 0, 1) * Math.PI
          );
          const rearTrail =
            THREE.MathUtils.smoothstep(activeStrikeP, 0.02, 0.34) *
            (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.44, 0.86));
          const rearCatchUpLift = Math.sin(
            THREE.MathUtils.clamp((activeStrikeP - 0.40) / 0.44, 0, 1) * Math.PI
          );
          const rearHeelPush =
            THREE.MathUtils.smoothstep(activeStrikeP, 0.08, 0.34) *
            (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.46, 0.78));

          const leadStepAmt = leadFwd * (isLeadPrimary ? 1.12 : 1.0);
          const rearDragAmt = -0.14 + rearFollow * 0.15;
          if (stepLeadIsLeft) {
            lStepZ += leadStepAmt * leadOut;
            lStepLift += leadPickUp * (isLeadPrimary ? 0.078 : 0.068);
            rStepZ += rearDragAmt * rearTrail;
            rStepLift += rearCatchUpLift * 0.056;
            standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.24, rearHeelPush);
          } else {
            rStepZ += leadStepAmt * leadOut;
            rStepLift += leadPickUp * (isLeadPrimary ? 0.078 : 0.068);
            lStepZ += rearDragAmt * rearTrail;
            lStepLift += rearCatchUpLift * 0.056;
            standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.24, rearHeelPush);
          }
        }
      };
      const rearPivot = (lz: number, rz: number, _hipY: number, pitch: number, yaw: number, w: number, lYaw?: number) => {
        if (!standCombat) return;
        lStepZ += lz * w;
        rStepZ += rz * w;
        if (anim.combatStrikeLeadIsLeft) {
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, pitch, w);
          standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, yaw, w);
          if (lYaw !== undefined) standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, lYaw, w);
        } else {
          // Southpaw shift: left foot becomes the bracing rear pivot while right foot plants forward
          standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, pitch * 0.72, w);
          standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, 0.34, w);
          standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, 0.04, w);
        }
      };
      const leadPivot = (lz: number, _hipY: number, pitch: number, yaw: number | null, w: number) => {
        if (!standCombat) return;
        lStepZ += lz * w;
        standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, pitch, w);
        if (yaw !== null) standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, yaw, w);
      };

      const isOrtho = anim.combatStrikeLeadIsLeft;
      if (punchType === 'JAB') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.08, 0.27, 0.36, 0.85);
        boxTorso(
          isOrtho ? -0.28 : 0.42,
          -0.44,
          isOrtho ? -0.18 : 0.30,
          -0.52,
          isOrtho ? 0.03 : 0.06,
          -0.08,
          isOrtho ? 0.44 : -0.52,
          0.78,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.085 + targetReachLean) * drive;
        guardChestPitch += 0.025 * drive;
        guardHeadPitch += 0.055 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.014 * drive;
        punchStep(isOrtho, 0.23, 0.06);
        if (standCombat) {
          standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, -0.04, drive);
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.22, drive);
        }
      } else if (punchType === 'RIGHT_CROSS') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.30, 0.40, 0.87);
        boxTorso(-0.44, 0.52, -0.32, 0.64, -0.06, 0.13, 0.60, -0.88, load, drive, 44);
        guardSpinePitch += (0.115 + targetReachLean) * drive;
        guardChestPitch += 0.035 * drive;
        guardHeadPitch += 0.055 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.018 * (load * 0.4 + drive);
        punchStep(false, 0.21, 0.07);
        rearPivot(0.05, 0.06, 0.24, 0.42, 0.46, drive, 0.08);
      } else if (punchType === 'RIGHT_OVERHAND') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.37, 0.47, 0.90);
        const crashW = Math.max(load * 0.45, drive);
        boxTorso(
          isOrtho ? -0.50 : 0.18,
          0.56,
          isOrtho ? -0.34 : 0.08,
          0.66,
          isOrtho ? 0.16 : -0.10,
          0.28,
          isOrtho ? 0.66 : -0.24,
          -0.88,
          load,
          drive,
          40
        );
        guardSpinePitch += (0.15 + targetReachLean) * drive + 0.04 * load;
        guardChestPitch += 0.075 * drive;
        guardHeadPitch += 0.065 * crashW;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.024 * (load * 0.45 + drive);
        punchStep(!isOrtho, 0.24, 0.08);
        if (standCombat) {
          rStepX -= 0.045 * crashW;
          rearPivot(0.02, 0.06, 0.26, 0.44, 0.48, drive);
        }
      } else if (punchType === 'LEFT_OVERHAND') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.37, 0.47, 0.90);
        const crashW = Math.max(load * 0.45, drive);
        boxTorso(
          isOrtho ? -0.54 : 0.46,
          -0.44,
          isOrtho ? -0.36 : 0.32,
          -0.58,
          -0.18,
          -0.26,
          isOrtho ? 0.72 : -0.60,
          0.58,
          load,
          drive,
          40
        );
        guardSpinePitch += (0.14 + targetReachLean) * drive + 0.04 * load;
        guardChestPitch += 0.07 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.022 * (load * 0.45 + drive);
        punchStep(isOrtho, 0.23, 0.06);
        if (standCombat) {
          lStepX -= 0.035 * crashW;
          standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.22, drive);
        }
      } else if (punchType === 'RIGHT_DOWN_BACKFIST' || punchType === 'LEFT_DOWN_BACKFIST') {
        const isLeftBackfist = punchType === 'LEFT_DOWN_BACKFIST';
        const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.35, 0.45, 0.90);
        const fallRaw = THREE.MathUtils.clamp((activeStrikeP - 0.15) / 0.20, 0, 1);
        const fallDrop =
          activeStrikeP < 0.15
            ? 0
            : activeStrikeP < 0.35
            ? Math.pow(fallRaw, 1.35)
            : activeStrikeP <= 0.45
            ? 1
            : drive;
        const crouchEnv =
          THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.15) *
          (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.54, 0.90));
        const dropW = Math.max(crouchEnv * 0.72, fallDrop);
        const lowTargetNeed = combatTargetWorld
          ? THREE.MathUtils.clamp((playerWorldY + 0.58 - combatTargetWorld.y) / 0.48, 0.35, 1)
          : 0.85;
        const reachExtBoost = targetReachLean * 0.45;
        boxTorso(
          isLeftBackfist ? 0.18 : -0.40,
          isLeftBackfist ? -0.44 : 0.42,
          isLeftBackfist ? 0.28 : -0.34,
          isLeftBackfist ? -0.60 : 0.58,
          isLeftBackfist ? 0.12 : -0.12,
          isLeftBackfist ? -0.24 : 0.24,
          isLeftBackfist ? -0.16 : 0.36,
          isLeftBackfist ? 0.28 : -0.30,
          load,
          fallDrop,
          46
        );
        guardSpinePitch +=
          (isCrouchCombat ? 0.10 : 0.16) * crouchEnv +
          ((isCrouchCombat ? 0.14 : 0.28) + 0.06 * lowTargetNeed + reachExtBoost) * fallDrop;
        guardChestPitch +=
          (isCrouchCombat ? 0.04 : 0.06) * crouchEnv +
          ((isCrouchCombat ? 0.06 : 0.12) + 0.04 * lowTargetNeed) * fallDrop;
        guardHeadPitch = THREE.MathUtils.lerp(
          guardHeadPitch,
          -0.34 - 0.06 * fallDrop,
          Math.max(crouchEnv * 0.85, fallDrop)
        );
        if (!isCrouchCombat) {
          TARGET.pelvisY -=
            0.22 * crouchEnv + (0.16 + 0.10 * lowTargetNeed) * fallDrop;
          TARGET.pelvisPitch +=
            0.05 * crouchEnv + 0.07 * fallDrop;
          ctx.kineticPoleOutward = Math.max(ctx.kineticPoleOutward, 0.16 * Math.max(crouchEnv, fallDrop));
        } else {
          TARGET.pelvisY -= 0.05 * crouchEnv + 0.04 * fallDrop;
          TARGET.pelvisPitch += 0.05 * fallDrop;
        }
        if (standCombat) {
          const dropPickUp = Math.sin(THREE.MathUtils.clamp(activeStrikeP / 0.24, 0, 1) * Math.PI) * 0.048;
          if (isLeftBackfist) {
            lStepX += 0.045 * crouchEnv - 0.024 * fallDrop;
            lStepZ += 0.11 * crouchEnv + 0.04 * fallDrop;
            lStepLift += dropPickUp;
            rStepX -= 0.045 * crouchEnv - 0.024 * fallDrop;
            rStepZ -= 0.11 * crouchEnv + 0.04 * fallDrop;
            standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.22, dropW);
            standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, -0.24, crouchEnv);
          } else {
            rStepX -= 0.045 * crouchEnv - 0.024 * fallDrop;
            rStepZ += 0.11 * crouchEnv + 0.04 * fallDrop;
            rStepLift += dropPickUp;
            lStepX += 0.045 * crouchEnv - 0.024 * fallDrop;
            lStepZ -= 0.11 * crouchEnv + 0.04 * fallDrop;
            standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.28, dropW);
            standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, 0.28, crouchEnv);
          }
        }
      } else if (punchType === 'RIGHT_UPPERCUT') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.33, 0.43, 0.88);
        boxTorso(
          isOrtho ? -0.48 : 0.18,
          0.48,
          isOrtho ? -0.34 : 0.08,
          0.58,
          isOrtho ? -0.22 : 0.12,
          0.18,
          isOrtho ? 0.60 : -0.22,
          -0.78,
          load,
          drive,
          42
        );
        guardSpinePitch += (combatTargetLower ? 0.15 : 0.09) * load + (combatTargetLower ? 0.06 : -0.02) * drive;
        guardChestPitch += 0.05 * load - 0.08 * drive;
        if (!isCrouchCombat) TARGET.pelvisY += -0.072 * load + 0.032 * drive;
        punchStep(!isOrtho, 0.19, 0.06);
        rearPivot(0.04, 0.04, 0.24, 0.34, 0.40, drive);
      } else if (punchType === 'LEFT_UPPERCUT') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.33, 0.43, 0.88);
        boxTorso(
          isOrtho ? 0.18 : 0.46,
          -0.46,
          isOrtho ? 0.24 : 0.34,
          -0.56,
          0.22,
          -0.14,
          isOrtho ? -0.20 : -0.58,
          0.74,
          load,
          drive,
          42
        );
        guardSpinePitch += (combatTargetLower ? 0.14 : 0.085) * load + (combatTargetLower ? 0.05 : -0.02) * drive;
        guardChestPitch += 0.045 * load - 0.075 * drive;
        if (!isCrouchCombat) TARGET.pelvisY += -0.068 * load + 0.028 * drive;
        punchStep(isOrtho, 0.20, 0.05);
        leadPivot(0.04, 0, 0.22, -0.24, drive);
      } else if (punchType === 'RIGHT_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.33, 0.43, 0.88);
        boxTorso(
          isOrtho ? -0.48 : 0.18,
          0.54,
          isOrtho ? -0.30 : 0.08,
          0.66,
          isOrtho ? -0.10 : 0.08,
          0.16,
          isOrtho ? 0.58 : -0.24,
          -0.88,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.09 + targetReachLean * 0.5) * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.018 * (load * 0.45 + drive);
        punchStep(!isOrtho, 0.20, 0.06);
        rearPivot(0.04, 0.03, 0.24, 0.36, 0.44, drive);
      } else if (punchType === 'LEFT_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.33, 0.43, 0.88);
        boxTorso(
          isOrtho ? -0.18 : 0.46,
          -0.56,
          isOrtho ? -0.08 : 0.30,
          -0.68,
          0.12,
          -0.16,
          isOrtho ? 0.24 : -0.58,
          0.86,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.085 + targetReachLean * 0.5) * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.018 * (load * 0.45 + drive);
        punchStep(isOrtho, 0.21, 0.05);
        leadPivot(0.04, 0.24, 0.24, -0.38, drive);
      } else if (punchType === 'RIGHT_BODY_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.31, 0.41, 0.88);
        boxTorso(
          isOrtho ? -0.46 : 0.16,
          0.52,
          isOrtho ? -0.28 : 0.08,
          0.64,
          isOrtho ? -0.18 : 0.12,
          0.22,
          isOrtho ? 0.56 : -0.24,
          -0.82,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.095 + targetReachLean * 0.4) * drive + 0.055 * load;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.058 * (load * 0.6 + drive);
        punchStep(!isOrtho, 0.19, 0.05);
        rearPivot(0.03, 0.02, 0.22, 0.32, 0.40, drive);
      } else if (punchType === 'LEFT_BODY_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.31, 0.41, 0.88);
        boxTorso(
          isOrtho ? -0.16 : 0.46,
          -0.52,
          isOrtho ? -0.08 : 0.28,
          -0.64,
          0.18,
          -0.22,
          isOrtho ? 0.24 : -0.56,
          0.80,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.09 + targetReachLean * 0.4) * drive + 0.05 * load;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.058 * (load * 0.6 + drive);
        punchStep(isOrtho, 0.20, 0.05);
        if (standCombat) lStepX += 0.04 * (load * 0.5 + drive);
        leadPivot(0.04, 0.22, 0.22, -0.34, drive);
      } else if (punchType === 'RIGHT_BODY_CROSS') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.10, 0.30, 0.40, 0.87);
        const dropW = Math.max(load * 0.55, drive);
        boxTorso(-0.44, 0.52, -0.28, 0.66, null, -0.18, 0.56, -0.84, load, drive, 44, dropW);
        guardSpinePitch += (0.16 + targetReachLean * 0.6) * drive + 0.06 * load;
        guardChestPitch += 0.06 * drive;
        guardHeadPitch -= 0.06 * dropW;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.085 * dropW;
        punchStep(false, 0.21, 0.06);
        rearPivot(0.05, 0.04, 0.24, 0.34, 0.42, drive, 0.08);
      } else if (punchType === 'LEFT_SHOVEL_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.31, 0.41, 0.88);
        boxTorso(
          isOrtho ? -0.20 : 0.44,
          -0.48,
          isOrtho ? -0.10 : 0.28,
          -0.58,
          0.18,
          -0.18,
          isOrtho ? 0.26 : -0.54,
          0.72,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.06 + targetReachLean * 0.35) * drive + 0.04 * load;
        guardChestPitch += 0.03 * load - 0.05 * drive;
        if (!isCrouchCombat) TARGET.pelvisY += -0.055 * load + 0.018 * drive;
        punchStep(isOrtho, 0.20, 0.05);
        if (standCombat) lStepX += 0.038 * (load * 0.45 + drive);
        leadPivot(0.04, 0.24, 0.22, -0.34, drive);
      } else if (punchType === 'RIGHT_ELBOW') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.29, 0.39, 0.87);
        boxTorso(
          isOrtho ? -0.44 : 0.20,
          0.58,
          isOrtho ? -0.28 : 0.10,
          0.70,
          isOrtho ? -0.08 : 0.08,
          0.16,
          isOrtho ? 0.58 : -0.26,
          -0.88,
          load,
          drive,
          44
        );
        guardSpinePitch += 0.075 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.016 * drive;
        punchStep(!isOrtho, 0.18, 0.05);
        rearPivot(0.03, 0.02, 0.24, 0.32, 0.42, drive);
      } else if (punchType === 'LEFT_ELBOW') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.29, 0.39, 0.87);
        boxTorso(
          isOrtho ? -0.20 : 0.44,
          -0.54,
          isOrtho ? -0.10 : 0.28,
          -0.66,
          0.10,
          -0.16,
          isOrtho ? 0.26 : -0.58,
          0.84,
          load,
          drive,
          44
        );
        guardSpinePitch += 0.075 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.016 * drive;
        punchStep(isOrtho, 0.19, 0.05);
        leadPivot(0.04, 0.22, 0.22, -0.36, drive);
      } else if (isLegStrike) {
        const ks = kickIsLeft ? -1 : 1;
        const kickStepEnv =
          THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.22) *
          (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.60, 0.92));
        const kickStepLift = Math.sin(THREE.MathUtils.clamp(activeStrikeP / 0.24, 0, 1) * Math.PI) * 0.052;
        const applyKickSupportFoot = (
          centerPullX: number,
          stepZ: number,
          outwardYaw: number,
          pitch: number,
          yawW: number,
          pitchW: number
        ) => {
          if (kickIsLeft) {
            if (!isCrouchCombat) {
              rStepX = THREE.MathUtils.lerp(rStepX, centerPullX, yawW);
              rStepZ = THREE.MathUtils.lerp(rStepZ, stepZ, Math.max(yawW, kickStepEnv));
              rStepLift += kickStepLift;
            }
            standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, -outwardYaw, yawW);
            standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, pitch, pitchW);
          } else {
            if (!isCrouchCombat) {
              lStepX = THREE.MathUtils.lerp(lStepX, -centerPullX, yawW);
              lStepZ = THREE.MathUtils.lerp(lStepZ, stepZ, Math.max(yawW, kickStepEnv));
              lStepLift += kickStepLift;
            }
            standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, outwardYaw, yawW);
            standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, pitch, pitchW);
          }
        };

        if (isFrontPushKick) {
          const { load, extend, weight } = evalKickPhases(anim, activeStrikeP, 0.14, 0.34, 0.45, 0.69, 0.93);
          const turnW = Math.max(weight * 0.80, extend);
          guardPelvisYaw = THREE.MathUtils.lerp(
            guardPelvisYaw,
            ks * THREE.MathUtils.lerp(0.34, 0.16, kickTargetLowness),
            turnW
          );
          guardChestYaw = THREE.MathUtils.lerp(
            guardChestYaw,
            ks * THREE.MathUtils.lerp(-0.28, -0.12, kickTargetLowness),
            extend
          );
          guardChestRoll = THREE.MathUtils.lerp(
            guardChestRoll,
            ks * THREE.MathUtils.lerp(0.11, 0.04, kickTargetLowness),
            extend
          );
          guardSpinePitch +=
            0.06 * load + THREE.MathUtils.lerp(-0.12, 0.24, kickTargetLowness) * extend;
          guardChestPitch += THREE.MathUtils.lerp(-0.06, 0.14, kickTargetLowness) * extend;
          guardHeadPitch += (0.14 + 0.18 * kickTargetLowness) * extend;
          if (!isCrouchCombat) {
            TARGET.pelvisPitch -= THREE.MathUtils.lerp(0.14, 0.04, kickTargetLowness) * extend * guardW;
            TARGET.pelvisY -=
              0.016 * load + (0.012 + 0.040 * kickTargetLowness) * Math.max(weight * 0.6, extend);
          }
          applyKickSupportFoot(
            0.042,
            0.14,
            THREE.MathUtils.lerp(0.64, 0.38, kickTargetLowness),
            0.12,
            turnW,
            extend
          );
          ctx.blendLambda = Math.max(ctx.blendLambda, THREE.MathUtils.lerp(22, 40, THREE.MathUtils.clamp(turnW * 2.2, 0, 1)));
        } else if (isRoundhouseKick) {
          const { load, extend, weight } = evalKickPhases(anim, activeStrikeP, 0.13, 0.35, 0.43, 0.67, 0.93);
          const turnW = Math.max(weight * 0.92, extend);
          guardPelvisYaw = THREE.MathUtils.lerp(
            guardPelvisYaw,
            ks * THREE.MathUtils.lerp(1.24, 0.74, kickTargetLowness),
            turnW
          );
          guardChestYaw = THREE.MathUtils.lerp(
            guardChestYaw,
            ks * THREE.MathUtils.lerp(-0.34, -0.12, kickTargetLowness),
            extend
          );
          guardChestRoll = THREE.MathUtils.lerp(
            guardChestRoll,
            ks * THREE.MathUtils.lerp(0.28, 0.14, kickTargetLowness),
            extend
          );
          guardSpinePitch +=
            0.05 * load + THREE.MathUtils.lerp(-0.08, 0.22, kickTargetLowness) * extend;
          guardChestPitch += THREE.MathUtils.lerp(-0.04, 0.12, kickTargetLowness) * extend;
          guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, ks * -0.44, extend);
          guardHeadPitch += (0.10 + 0.20 * kickTargetLowness) * extend;
          if (!isCrouchCombat && !isAirborneKickState) {
            TARGET.pelvisY -= (0.016 + 0.042 * kickTargetLowness) * Math.max(weight * 0.6, extend);
          }
          if (isAirborneKickState) {
            const airW = Math.max(weight * 0.85, extend);
            if (kickIsLeft) {
              TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, -0.66, airW);
              TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 1.54, airW);
              TARGET.rFootX = THREE.MathUtils.lerp(TARGET.rFootX, 0.24, airW);
            } else {
              TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, -0.66, airW);
              TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 1.54, airW);
              TARGET.lFootX = THREE.MathUtils.lerp(TARGET.lFootX, 0.24, airW);
            }
            TARGET.pelvisRoll += ks * -0.16 * airW;
          }
          applyKickSupportFoot(
            0.052,
            0.13,
            THREE.MathUtils.lerp(1.42, 0.94, kickTargetLowness),
            0.18,
            turnW,
            extend
          );
          ctx.blendLambda = Math.max(ctx.blendLambda, THREE.MathUtils.lerp(22, 42, THREE.MathUtils.clamp(turnW * 2.2, 0, 1)));
        } else if (isLowLegKick) {
          const { load, extend, weight } = evalKickPhases(anim, activeStrikeP, 0.11, 0.32, 0.41, 0.65, 0.92);
          const turnW = Math.max(weight * 0.88, extend);
          guardPelvisYaw = THREE.MathUtils.lerp(
            guardPelvisYaw,
            ks * THREE.MathUtils.lerp(0.98, 0.56, kickTargetLowness),
            turnW
          );
          guardChestYaw = THREE.MathUtils.lerp(
            guardChestYaw,
            ks * THREE.MathUtils.lerp(-0.26, -0.08, kickTargetLowness),
            extend
          );
          guardChestRoll = THREE.MathUtils.lerp(
            guardChestRoll,
            ks * THREE.MathUtils.lerp(0.22, 0.10, kickTargetLowness),
            extend
          );
          guardSpinePitch += 0.06 * load + (0.10 + 0.22 * kickTargetLowness) * extend;
          guardChestPitch += 0.05 + 0.10 * kickTargetLowness * extend;
          guardHeadYaw = THREE.MathUtils.lerp(
            guardHeadYaw,
            ks * THREE.MathUtils.lerp(-0.34, -0.16, kickTargetLowness),
            extend
          );
          guardHeadPitch += (0.10 + 0.22 * kickTargetLowness) * extend;
          if (!isCrouchCombat) {
            TARGET.pelvisY -= (0.052 + 0.036 * kickTargetLowness) * Math.max(weight * 0.65, extend);
          }
          applyKickSupportFoot(
            0.046,
            0.14,
            THREE.MathUtils.lerp(1.16, 0.72, kickTargetLowness),
            0.10,
            turnW,
            extend
          );
          ctx.blendLambda = Math.max(ctx.blendLambda, THREE.MathUtils.lerp(22, 42, THREE.MathUtils.clamp(turnW * 2.2, 0, 1)));
        } else if (isStomp) {
          // GTA V-style Stomp: high knee cock + balance lean -> violent downward crunch
          const liftT = THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.32);
          const stompRaw = THREE.MathUtils.clamp((activeStrikeP - 0.32) / 0.16, 0, 1);
          const stompDrive =
            activeStrikeP < 0.32
              ? 0
              : activeStrikeP < 0.48
              ? Math.pow(stompRaw, 1.55)
              : activeStrikeP <= 0.56
              ? 1
              : 1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.56, 0.90);
          const liftCock = liftT * (1 - stompDrive * 0.85);
          const stompW = Math.max(liftT * (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.74, 0.93)), stompDrive);

          guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, ks * 0.30, stompW);
          guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, ks * -0.18, stompW);
          guardChestRoll = THREE.MathUtils.lerp(
            guardChestRoll,
            ks * (0.09 * liftCock + 0.12 * stompDrive),
            stompW
          );
          guardSpinePitch += -0.06 * liftCock + 0.26 * stompDrive;
          guardChestPitch += -0.04 * liftCock + 0.14 * stompDrive;
          guardHeadPitch += 0.36 * liftCock + 0.48 * stompDrive;
          if (!isCrouchCombat) {
            TARGET.pelvisPitch += -0.05 * liftCock + 0.11 * stompDrive * guardW;
            TARGET.pelvisY += 0.026 * liftCock - 0.088 * stompDrive;
          }
          applyKickSupportFoot(0.056, 0.0, 0.42, 0.04, stompW, stompDrive);
          ctx.blendLambda = Math.max(ctx.blendLambda, THREE.MathUtils.lerp(22, 42, THREE.MathUtils.clamp(stompW * 2.2, 0, 1)));
        } else {
          // CLINCH_KNEE / LEFT_CLINCH_KNEE (grounded spear/clinch knee or airborne flying knee)
          const { load, extend, weight } = evalKickPhases(anim, activeStrikeP, 0.11, 0.30, 0.41, 0.67, 0.93);
          const kneeW = Math.max(weight * 0.82, extend);
          guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, ks * 0.50, kneeW);
          guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, ks * -0.22, extend);
          guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, ks * 0.16, extend);
          guardSpinePitch += 0.08 * load - (isAirborneKickState ? 0.22 : 0.18) * extend;
          guardChestPitch -= (isAirborneKickState ? 0.12 : 0.10) * extend;
          guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, ks * -0.18, extend);
          guardHeadPitch += 0.24 * extend;
          if (!isCrouchCombat) {
            TARGET.pelvisPitch -= (isAirborneKickState ? 0.28 : 0.24) * extend * guardW;
            TARGET.pelvisY += -0.022 * load + (isAirborneKickState ? 0.068 : 0.056) * extend;
          }
          if (isAirborneKickState) {
            const airW = Math.max(weight * 0.85, extend);
            if (kickIsLeft) {
              TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, 0.42, airW);
              TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 1.58, airW);
              TARGET.rFootX = THREE.MathUtils.lerp(TARGET.rFootX, 0.42, airW);
            } else {
              TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, 0.42, airW);
              TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 1.58, airW);
              TARGET.lFootX = THREE.MathUtils.lerp(TARGET.lFootX, 0.42, airW);
            }
          }
          applyKickSupportFoot(0.044, 0.12, 0.56, 0.34, kneeW, extend);
          ctx.blendLambda = Math.max(ctx.blendLambda, THREE.MathUtils.lerp(22, 44, THREE.MathUtils.clamp(kneeW * 2.2, 0, 1)));
        }
      }
    }

    TARGET.pelvisYaw = THREE.MathUtils.lerp(
      TARGET.pelvisYaw,
      guardPelvisYaw,
      guardW * (isMovingCombat ? 0.78 : 1.0)
    );
    TARGET.spineYaw = THREE.MathUtils.lerp(TARGET.spineYaw, 0.02, guardW);
    TARGET.chestYaw = THREE.MathUtils.lerp(
      TARGET.chestYaw,
      guardChestYaw + anim.combatTorsoYawSpring,
      guardW
    );
    TARGET.chestRoll = THREE.MathUtils.lerp(TARGET.chestRoll, guardChestRoll, guardW);
    TARGET.spinePitch = THREE.MathUtils.lerp(
      TARGET.spinePitch,
      guardSpinePitch + anim.combatTorsoPitchSpring * 0.45,
      guardW
    );
    TARGET.chestPitch = THREE.MathUtils.lerp(
      TARGET.chestPitch,
      guardChestPitch + anim.combatTorsoPitchSpring * 0.55,
      guardW
    );
    TARGET.headPitch = THREE.MathUtils.lerp(TARGET.headPitch, guardHeadPitch, guardW);
    TARGET.headYaw = THREE.MathUtils.lerp(TARGET.headYaw, guardHeadYaw, guardW);

    anim.lStandFootOffX = THREE.MathUtils.damp(anim.lStandFootOffX, lStepX, 24, dt);
    anim.lStandFootOffZ = THREE.MathUtils.damp(anim.lStandFootOffZ, lStepZ, 24, dt);
    anim.rStandFootOffX = THREE.MathUtils.damp(anim.rStandFootOffX, rStepX, 24, dt);
    anim.rStandFootOffZ = THREE.MathUtils.damp(anim.rStandFootOffZ, rStepZ, 24, dt);
    anim.lStandStepLiftY = THREE.MathUtils.damp(anim.lStandStepLiftY, lStepLift, 32, dt);
    anim.rStandStepLiftY = THREE.MathUtils.damp(anim.rStandStepLiftY, rStepLift, 32, dt);
    anim.standLFootPitch = THREE.MathUtils.damp(anim.standLFootPitch, standLFootPitch, 24, dt);
    anim.standRFootPitch = THREE.MathUtils.damp(anim.standRFootPitch, standRFootPitch, 24, dt);
    anim.standLFootYaw = THREE.MathUtils.damp(anim.standLFootYaw, standLFootYaw, 24, dt);
    anim.standRFootYaw = THREE.MathUtils.damp(anim.standRFootYaw, standRFootYaw, 24, dt);

    ctx.blendLambda = Math.max(ctx.blendLambda, 22);
  } else {
    anim.lStandFootOffX = THREE.MathUtils.damp(anim.lStandFootOffX, 0, 18, dt);
    anim.lStandFootOffZ = THREE.MathUtils.damp(anim.lStandFootOffZ, 0, 18, dt);
    anim.rStandFootOffX = THREE.MathUtils.damp(anim.rStandFootOffX, 0, 18, dt);
    anim.rStandFootOffZ = THREE.MathUtils.damp(anim.rStandFootOffZ, 0, 18, dt);
    anim.lStandStepLiftY = THREE.MathUtils.damp(anim.lStandStepLiftY, 0, 20, dt);
    anim.rStandStepLiftY = THREE.MathUtils.damp(anim.rStandStepLiftY, 0, 20, dt);
    anim.standLFootPitch = THREE.MathUtils.damp(anim.standLFootPitch, 0, 18, dt);
    anim.standRFootPitch = THREE.MathUtils.damp(anim.standRFootPitch, 0, 18, dt);
    anim.standLFootYaw = THREE.MathUtils.damp(anim.standLFootYaw, 0.07, 18, dt);
    anim.standRFootYaw = THREE.MathUtils.damp(anim.standRFootYaw, -0.07, 18, dt);
  }

  return {
    activeStrikeP,
    hasActiveStrike,
    isFrontPushKick,
    isRoundhouseKick,
    isLowLegKick,
    isClinchKnee,
    isStomp,
    isLegStrike,
    kickIsLeft,
    isAirborneKickState,
    canCombatOverlay,
    guardW,
    kickTargetLowness,
  };
}
