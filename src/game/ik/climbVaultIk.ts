import * as THREE from 'three';
import type { AnimFrameContext, AnimRuntimeState } from '../animation/types';
import type { PlayerJoints } from '../playerModel';
import type { MovementState } from '../types';
import { applyTwoBoneArmIK, applyTwoBoneLegIK } from './ikSolvers';
import {
  _lFootWorld,
  _lHipWorld,
  _lTargetWorld,
  _rFootWorld,
  _rHipWorld,
  _rTargetWorld,
  FOOT_SOLE_HEIGHT,
} from './types';

export function applyClimbFootIK(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  footIkMode: 'CLIMB_LOW' | 'CLIMB_TALL'
): void {
  if (footIkMode === 'CLIMB_LOW') {
    const p = anim.climbProgress;
    const topAnkleY = anim.climbLedgeTopY + FOOT_SOLE_HEIGHT + 0.012;
    const startAnkleY = anim.climbStartY + FOOT_SOLE_HEIGHT + 0.004;
    const useRightLead = anim.climbMirror < 0;

    const trailHip = useRightLead ? joints.leftHip : joints.rightHip;
    const trailKnee = useRightLead ? joints.leftKnee : joints.rightKnee;
    const trailFoot = useRightLead ? joints.leftFoot : joints.rightFoot;
    const trailFootPos = useRightLead ? _lFootWorld : _rFootWorld;
    const trailTarget = useRightLead ? _lTargetWorld : _rTargetWorld;
    const trailSide: 1 | -1 = useRightLead ? 1 : -1;

    const leadHip = useRightLead ? joints.rightHip : joints.leftHip;
    const leadKnee = useRightLead ? joints.rightKnee : joints.leftKnee;
    const leadFoot = useRightLead ? joints.rightFoot : joints.leftFoot;
    const leadFootPos = useRightLead ? _rFootWorld : _lFootWorld;
    const leadTarget = useRightLead ? _rTargetWorld : _lTargetWorld;
    const leadSide: 1 | -1 = useRightLead ? -1 : 1;

    // 1) Lead leg: clears wall lip early, steps squarely onto upper platform foothold, holds weight through climb
    const leadYBlend = THREE.MathUtils.smoothstep(p, 0.02, 0.34);
    const leadXZBlend = THREE.MathUtils.smoothstep(p, 0.14, 0.42);
    const leadClearArc =
      p < 0.44
        ? Math.sin(THREE.MathUtils.clamp(p / 0.44, 0, 1) * Math.PI) *
          (0.16 + Math.min(0.12, Math.max(0, anim.climbRelTop) * 0.08))
        : 0;
    const leadWeight =
      THREE.MathUtils.smoothstep(p, 0.04, 0.18) * (1 - THREE.MathUtils.smoothstep(p, 0.88, 0.99));

    if (leadWeight > 0.005) {
      leadTarget.set(
        THREE.MathUtils.lerp(leadFootPos.x, anim.climbLeadFootTopWorld.x, leadXZBlend),
        THREE.MathUtils.lerp(Math.max(leadFootPos.y, startAnkleY), topAnkleY, leadYBlend) +
          leadClearArc,
        THREE.MathUtils.lerp(leadFootPos.z, anim.climbLeadFootTopWorld.z, leadXZBlend)
      );
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        leadHip,
        leadKnee,
        leadFoot,
        leadTarget,
        leadSide,
        0.95 * leadWeight,
        0.88 * leadWeight,
        p < 0.38 ? -0.18 * (1 - leadXZBlend) : 0,
        leadSide * 0.04,
        false
      );
    }

    // 2) Trail leg: stays planted on current/lower platform during step-up (p < 0.48), then swings over lip onto top platform
    if (!anim.climbFromAir && p < 0.48) {
      const pushToeT = THREE.MathUtils.smoothstep(p, 0.26, 0.48);
      const plantFade = 1 - THREE.MathUtils.smoothstep(p, 0.43, 0.48);
      trailTarget.set(
        anim.climbTrailFootStartWorld.x,
        startAnkleY + pushToeT * 0.065,
        anim.climbTrailFootStartWorld.z
      );
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        trailHip,
        trailKnee,
        trailFoot,
        trailTarget,
        trailSide,
        0.95 * plantFade,
        0.9 * plantFade,
        pushToeT * 0.32,
        trailSide * 0.04,
        false
      );
    } else if (p >= 0.45) {
      const swingXZ = THREE.MathUtils.smoothstep(p, 0.52, 0.88);
      const swingY = THREE.MathUtils.smoothstep(p, 0.46, 0.84);
      const edgeLift =
        Math.sin(THREE.MathUtils.clamp((p - 0.46) / 0.42, 0, 1) * Math.PI) *
        (0.18 + Math.min(0.12, Math.max(0, anim.climbRelTop) * 0.08));
      const trailFade =
        THREE.MathUtils.smoothstep(p, 0.45, 0.56) * (1 - THREE.MathUtils.smoothstep(p, 0.91, 0.99));
      const swingStartX = anim.climbFromAir
        ? trailFootPos.x
        : anim.climbTrailFootStartWorld.x;
      const swingStartZ = anim.climbFromAir
        ? trailFootPos.z
        : anim.climbTrailFootStartWorld.z;
      const swingStartY = anim.climbFromAir ? Math.max(trailFootPos.y, startAnkleY) : startAnkleY + 0.06;

      trailTarget.set(
        THREE.MathUtils.lerp(swingStartX, anim.climbTrailFootEndWorld.x, swingXZ),
        THREE.MathUtils.lerp(swingStartY, topAnkleY, swingY) + edgeLift,
        THREE.MathUtils.lerp(swingStartZ, anim.climbTrailFootEndWorld.z, swingXZ)
      );
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        trailHip,
        trailKnee,
        trailFoot,
        trailTarget,
        trailSide,
        0.94 * trailFade,
        0.86 * trailFade,
        (1 - swingY) * 0.22,
        trailSide * 0.04,
        false
      );
    }

    anim.lFootTargetY = _lFootWorld.y;
    anim.rFootTargetY = _rFootWorld.y;
  } else {
    const p = anim.climbProgress;
    const topAnkleY = anim.climbLedgeTopY + FOOT_SOLE_HEIGHT + 0.015;
    const useRightLead = anim.climbMirror < 0;
    const leadHip = useRightLead ? joints.rightHip : joints.leftHip;
    const leadKnee = useRightLead ? joints.rightKnee : joints.leftKnee;
    const leadFoot = useRightLead ? joints.rightFoot : joints.leftFoot;
    const leadHipPos = useRightLead ? _rHipWorld : _lHipWorld;
    const leadFootPos = useRightLead ? _rFootWorld : _lFootWorld;
    const leadTarget = useRightLead ? _rTargetWorld : _lTargetWorld;
    const leadSide: 1 | -1 = useRightLead ? -1 : 1;

    if (p >= 0.64 && leadHipPos.y >= topAnkleY - 0.54 && leadFootPos.y < topAnkleY) {
      const easeW =
        THREE.MathUtils.smoothstep(p, 0.64, 0.78) * (1 - THREE.MathUtils.smoothstep(p, 0.88, 0.99));
      leadTarget.set(leadFootPos.x, topAnkleY, leadFootPos.z);
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        leadHip,
        leadKnee,
        leadFoot,
        leadTarget,
        leadSide,
        0.85 * easeW,
        0.78 * easeW,
        0,
        leadSide * 0.04
      );
    }
    anim.lFootTargetY = _lFootWorld.y;
    anim.rFootTargetY = _rFootWorld.y;
  }
}

export function applyClimbHandIK(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  state: MovementState,
  ctx: AnimFrameContext
): boolean {
  const leftClimbHandW = ctx.climbLeftHandWeight >= 0 ? ctx.climbLeftHandWeight : ctx.climbHandWeight;
  const rightClimbHandW = ctx.climbRightHandWeight >= 0 ? ctx.climbRightHandWeight : ctx.climbHandWeight;
  if ((leftClimbHandW > 0.001 || rightClimbHandW > 0.001) && (state === 'CLIMB' || state === 'CLIMB_VAULT')) {
    joints.root.updateMatrixWorld(true);
    if (leftClimbHandW > 0.001) {
      applyTwoBoneArmIK(
        joints.chest,
        joints.leftShoulder,
        joints.leftElbow,
        joints.leftHand,
        anim.climbLeftHandWorld,
        1,
        leftClimbHandW,
        ctx.climbHandPitch
      );
    }
    if (rightClimbHandW > 0.001) {
      applyTwoBoneArmIK(
        joints.chest,
        joints.rightShoulder,
        joints.rightElbow,
        joints.rightHand,
        anim.climbRightHandWorld,
        -1,
        rightClimbHandW,
        ctx.climbHandPitch
      );
    }
    return true;
  }
  return false;
}
