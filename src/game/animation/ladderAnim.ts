import * as THREE from 'three';
import {
  AnimFrameContext,
  AnimPoseInput,
  AnimRuntimeState,
  TARGET,
} from './types';

export function evaluateLadderStatePose(
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  ctx: AnimFrameContext
): void {
  const { playerWorldY, ladder } = input;
  const { latFlare } = ctx;

  const rungPhase = ladder ? (playerWorldY - ladder.baseY) / 0.34 : 0;
  const sway = Math.sin(rungPhase * Math.PI);
  const exitP = ladder ? ladder.exitProgress : 0;
  const catchP = ladder?.airCatchProgress;

  if (exitP > 0) {
    const s1 = THREE.MathUtils.smoothstep(exitP, 0, 0.55);
    const s2 = THREE.MathUtils.smoothstep(exitP, 0.45, 1.0);
    TARGET.pelvisY = -0.08 * Math.sin(exitP * Math.PI);
    TARGET.spinePitch = 0.28 * (1 - s2);
    TARGET.chestPitch = 0.08 * (1 - s2);
    TARGET.headPitch = -0.15 * (1 - s2);
    TARGET.lHipX = -0.85 * Math.sin(s1 * Math.PI);
    TARGET.lKneeX = 1.25 * Math.sin(s1 * Math.PI) + 0.08;
    TARGET.rHipX = -0.65 * Math.sin(s2 * Math.PI);
    TARGET.rKneeX = 0.95 * Math.sin(s2 * Math.PI) + 0.08;
    TARGET.lShoulderX = -0.55 * (1 - s2);
    TARGET.rShoulderX = -0.55 * (1 - s2);
    ctx.blendLambda = 24;
  } else if (catchP !== undefined) {
    const p = THREE.MathUtils.clamp(catchP, 0, 1);
    const side = ladder?.airCatchSide ?? 1;
    const sev = ladder?.airCatchSeverity ?? 0.72;
    const leadIsLeft = side === 1;

    // 1) 0.00-0.20: Heavy one-hand arrest & body twist -> 2) 0.18-0.46: Counterbalance swing & trailing-hand rung slap -> 3) 0.42-0.78: Knee tuck & staggered foot plant -> 4) 0.68-1.0: Hoist into climb stance
    const impactWhip = Math.sin(THREE.MathUtils.clamp(p / 0.22, 0, 1) * Math.PI);
    const oneArmTwist =
      THREE.MathUtils.smoothstep(p, 0.0, 0.10) * (1 - THREE.MathUtils.smoothstep(p, 0.26, 0.46));
    const slapRebound = Math.sin(THREE.MathUtils.clamp((p - 0.30) / 0.16, 0, 1) * Math.PI);
    const tuckSwing = THREE.MathUtils.smoothstep(p, 0.16, 0.44) * (1 - THREE.MathUtils.smoothstep(p, 0.58, 0.84));
    const settleClimb = THREE.MathUtils.smoothstep(p, 0.68, 1.0);
    const hangHold =
      THREE.MathUtils.smoothstep(p, 0.02, 0.12) * (1 - settleClimb);

    TARGET.pelvisX = THREE.MathUtils.lerp(
      side * 0.032 * oneArmTwist,
      0,
      settleClimb
    );
    TARGET.pelvisY =
      THREE.MathUtils.lerp(-0.14 - sev * 0.05, -0.04, settleClimb) *
        (0.45 + 0.55 * hangHold + 0.55 * settleClimb) -
      slapRebound * 0.024;
    TARGET.pelvisPitch = 0.22 * impactWhip - 0.22 * tuckSwing;
    TARGET.pelvisRoll =
      side * (0.18 + sev * 0.06) * oneArmTwist +
      sway * 0.045 * settleClimb;
    TARGET.pelvisYaw =
      -side * (0.36 + sev * 0.10) * oneArmTwist -
      sway * 0.06 * settleClimb;

    TARGET.spinePitch = THREE.MathUtils.lerp(
      -0.22 * impactWhip + 0.28 * tuckSwing + slapRebound * 0.08,
      0.09,
      settleClimb
    );
    TARGET.chestPitch = THREE.MathUtils.lerp(0.18 * impactWhip + slapRebound * 0.06, 0.05, settleClimb);
    TARGET.chestYaw = side * 0.34 * oneArmTwist + sway * 0.08 * settleClimb;
    TARGET.chestRoll = -side * 0.15 * oneArmTwist;
    TARGET.headPitch = THREE.MathUtils.lerp(-0.56 - slapRebound * 0.08, -0.24, settleClimb);
    TARGET.headYaw = side * 0.22 * oneArmTwist;

    // Lead arm takes weight overhead; trailing arm sweeps wide for balance then whips up cleanly to grab
    const freeArmSweep = 1 - THREE.MathUtils.smoothstep(p, 0.10, 0.36);
    const leadShX = -2.62;
    const leadShZ = side * (latFlare + 0.05);
    const leadElbX = -0.18 - 0.18 * settleClimb;

    const trailShX = THREE.MathUtils.lerp(
      -2.42,
      -0.72 + 0.32 * impactWhip,
      freeArmSweep
    );
    const trailShZ = -side * (latFlare + 0.10 + 0.52 * freeArmSweep);
    const trailElbX = THREE.MathUtils.lerp(-0.26, -0.78, freeArmSweep);

    TARGET.lShoulderX = leadIsLeft ? leadShX : trailShX;
    TARGET.lShoulderZ = leadIsLeft ? leadShZ : trailShZ;
    TARGET.lElbowX = leadIsLeft ? leadElbX : trailElbX;
    TARGET.rShoulderX = leadIsLeft ? trailShX : leadShX;
    TARGET.rShoulderZ = leadIsLeft ? trailShZ : leadShZ;
    TARGET.rElbowX = leadIsLeft ? trailElbX : leadElbX;

    // One natural pendulum leg arc: momentum trails behind -> knees tuck up cleanly -> staggered step onto rungs
    const legTrail = Math.sin(THREE.MathUtils.clamp(p / 0.22, 0, 1) * Math.PI);
    const leadTuck = THREE.MathUtils.smoothstep(p, 0.14, 0.44) * (1 - settleClimb);
    const trailTuck = THREE.MathUtils.smoothstep(p, 0.22, 0.52) * (1 - settleClimb);

    const leadHipDangle = 0.38 * legTrail - 0.52 * leadTuck - 0.32 * settleClimb;
    const trailHipDangle = 0.24 * legTrail - 0.36 * trailTuck - 0.24 * settleClimb;
    const leadKneeDangle = 0.28 + 0.92 * leadTuck + slapRebound * 0.12;
    const trailKneeDangle = 0.20 + 0.74 * trailTuck + slapRebound * 0.10;

    TARGET.lHipX = leadIsLeft ? leadHipDangle : trailHipDangle;
    TARGET.lHipZ = 0.07 * hangHold;
    TARGET.lKneeX = leadIsLeft ? leadKneeDangle : trailKneeDangle;
    TARGET.lFootX = 0.36 * hangHold;

    TARGET.rHipX = leadIsLeft ? trailHipDangle : leadHipDangle;
    TARGET.rHipZ = -0.07 * hangHold;
    TARGET.rKneeX = leadIsLeft ? trailKneeDangle : leadKneeDangle;
    TARGET.rFootX = 0.36 * hangHold;

    ctx.blendLambda = 26;
  } else if (ladder && (ladder.mountBlend ?? 1) < 0.995) {
    const m = THREE.MathUtils.clamp(ladder.mountBlend ?? 1, 0, 1);
    const arc = Math.sin(m * Math.PI);
    if (ladder.isTopMount) {
      TARGET.pelvisY = -0.04 - 0.2 * arc;
      TARGET.pelvisRoll = sway * 0.045 * m;
      TARGET.spinePitch = 0.34 * arc + 0.09 * m;
      TARGET.chestPitch = 0.12 * arc + 0.05 * m;
      TARGET.headPitch = 0.24 * arc - 0.24 * m;
      TARGET.lHipX = -0.68 * arc;
      TARGET.lKneeX = 1.12 * arc;
      TARGET.rHipX = -0.52 * arc;
      TARGET.rKneeX = 0.92 * arc;
      TARGET.lShoulderX = -1.25 * m;
      TARGET.rShoulderX = -1.25 * m;
    } else {
      TARGET.pelvisY = -0.04 - 0.06 * arc;
      TARGET.pelvisRoll = sway * 0.045 * m;
      TARGET.pelvisYaw = -0.1 * arc - sway * 0.06 * m;
      TARGET.spinePitch = 0.18 * arc + 0.09 * m;
      TARGET.chestPitch = 0.05;
      TARGET.chestYaw = 0.12 * arc + sway * 0.08 * m;
      TARGET.headPitch = -0.26 * Math.min(1, m * 1.4);
      TARGET.lShoulderX = -1.35 * m;
      TARGET.rShoulderX = -1.05 * m;
    }
    ctx.blendLambda = 24;
  } else {
    const sb = anim.ladderSlideBlend;
    TARGET.pelvisY = THREE.MathUtils.lerp(-0.04, -0.09, sb);
    TARGET.pelvisRoll = sway * 0.045 * (1 - sb);
    TARGET.pelvisYaw = -sway * 0.06 * (1 - sb);
    TARGET.spinePitch = THREE.MathUtils.lerp(0.09, -0.08, sb);
    TARGET.chestPitch = THREE.MathUtils.lerp(0.05, 0.09, sb);
    TARGET.chestYaw = sway * 0.08 * (1 - sb);
    TARGET.headPitch = THREE.MathUtils.lerp(-0.24, 0.22, sb);
    ctx.blendLambda = 24;
  }
}
