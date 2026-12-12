import * as THREE from 'three';
import { resetPlayerJointsToRest } from '../locomotion/animBaker';
import {
  BONE_DIM,
  RagdollInternalContext,
  SEG,
} from './types';
import {
  cacheNearbyColliders,
  sampleLocalGround,
  solveStaticSnapshotContacts,
} from './worldContacts';
import { solveAllBallJoints } from './xpbdSolver';

export function refreshDynamicOffsetsFromRig(ctx: RagdollInternalContext): void {
  const j = ctx.joints;
  ctx.lHipOffX = j.leftHip.position.x || 0.096;
  ctx.lHipOffY = j.leftHip.position.y || -0.055;
  ctx.rHipOffX = j.rightHip.position.x || -0.096;
  ctx.rHipOffY = j.rightHip.position.y || -0.055;
  ctx.lShOffX = j.leftShoulder.position.x || 0.205;
  ctx.lShOffY = j.leftShoulder.position.y || 0.21;
  ctx.rShOffX = j.rightShoulder.position.x || -0.205;
  ctx.rShOffY = j.rightShoulder.position.y || 0.21;

  ctx._vecChestToLSh.set(ctx.lShOffX, ctx.lShOffY - BONE_DIM.CHEST_COM_Y, 0);
  ctx._vecChestToRSh.set(ctx.rShOffX, ctx.rShOffY - BONE_DIM.CHEST_COM_Y, 0);
  ctx._vecPelvisToLHip.set(ctx.lHipOffX, ctx.lHipOffY, 0);
  ctx._vecPelvisToRHip.set(ctx.rHipOffX, ctx.rHipOffY, 0);
}

const SNAPSHOT_PUSH_SEGS = [
  SEG.HEAD,
  SEG.NECK,
  SEG.CHEST,
  SEG.SPINE,
  SEG.PELVIS,
  SEG.L_HAND,
  SEG.R_HAND,
  SEG.L_FORE_ARM,
  SEG.R_FORE_ARM,
  SEG.L_SHIN,
  SEG.R_SHIN,
  SEG.L_FOOT,
  SEG.R_FOOT,
] as const;

function snapBoneCenter(
  ctx: RagdollInternalContext,
  segIdx: number,
  bone: THREE.Object3D,
  localCenterOffX: number,
  localCenterOffY: number,
  localCenterOffZ: number
): void {
  const b = ctx.bodies[segIdx];
  bone.getWorldPosition(ctx._v1);
  bone.getWorldQuaternion(b.quat);
  ctx._v2.set(localCenterOffX, localCenterOffY, localCenterOffZ).applyQuaternion(b.quat);
  b.pos.copy(ctx._v1).add(ctx._v2);
  b.prevPos.copy(b.pos);
  b.prevQuat.copy(b.quat);
}

function placeIdleSegment(
  ctx: RagdollInternalContext,
  idx: number,
  cx: number,
  pelY: number,
  cz: number,
  lx: number,
  ly: number,
  lz: number
): void {
  const b = ctx.bodies[idx];
  ctx._v1.set(lx, ly, lz).applyQuaternion(ctx._q1);
  b.pos.set(cx + ctx._v1.x, pelY + ctx._v1.y, cz + ctx._v1.z);
  b.prevPos.copy(b.pos);
  b.quat.copy(ctx._q1);
  b.prevQuat.copy(ctx._q1);
  b.vel.set(0, 0, 0);
  b.angVel.set(0, 0, 0);
}

export function snapshotLiveRigToBodies(ctx: RagdollInternalContext): void {
  const j = ctx.joints;
  j.root.updateMatrixWorld(true);
  refreshDynamicOffsetsFromRig(ctx);

  snapBoneCenter(ctx, SEG.PELVIS, j.pelvis, 0, 0, 0);
  snapBoneCenter(ctx, SEG.SPINE, j.spine, 0, BONE_DIM.SPINE_COM_Y, 0);
  snapBoneCenter(ctx, SEG.CHEST, j.chest, 0, BONE_DIM.CHEST_COM_Y, 0);
  snapBoneCenter(ctx, SEG.NECK, j.neck, 0, BONE_DIM.NECK_COM_Y, 0);
  snapBoneCenter(ctx, SEG.HEAD, j.head, 0, BONE_DIM.HEAD_COM_Y, 0);
  snapBoneCenter(ctx, SEG.L_UPPER_ARM, j.leftShoulder, 0, -BONE_DIM.UPPER_ARM * 0.5, 0);
  snapBoneCenter(ctx, SEG.L_FORE_ARM, j.leftElbow, 0, -BONE_DIM.FORE_ARM * 0.5, 0);
  snapBoneCenter(ctx, SEG.L_HAND, j.leftHand, 0, BONE_DIM.HAND_COM_Y, 0);
  snapBoneCenter(ctx, SEG.R_UPPER_ARM, j.rightShoulder, 0, -BONE_DIM.UPPER_ARM * 0.5, 0);
  snapBoneCenter(ctx, SEG.R_FORE_ARM, j.rightElbow, 0, -BONE_DIM.FORE_ARM * 0.5, 0);
  snapBoneCenter(ctx, SEG.R_HAND, j.rightHand, 0, BONE_DIM.HAND_COM_Y, 0);
  snapBoneCenter(ctx, SEG.L_THIGH, j.leftHip, 0, -BONE_DIM.THIGH * 0.5, 0);
  snapBoneCenter(ctx, SEG.L_SHIN, j.leftKnee, 0, -BONE_DIM.SHIN * 0.5, 0);
  snapBoneCenter(ctx, SEG.L_FOOT, j.leftFoot, 0, BONE_DIM.FOOT_COM_Y, BONE_DIM.FOOT_COM_Z);
  snapBoneCenter(ctx, SEG.R_THIGH, j.rightHip, 0, -BONE_DIM.THIGH * 0.5, 0);
  snapBoneCenter(ctx, SEG.R_SHIN, j.rightKnee, 0, -BONE_DIM.SHIN * 0.5, 0);
  snapBoneCenter(ctx, SEG.R_FOOT, j.rightFoot, 0, BONE_DIM.FOOT_COM_Y, BONE_DIM.FOOT_COM_Z);

  // Clamp every snapped segment above floor & clear any initial wall/box/door overlap BEFORE latching prevPos
  // so limbs reaching into a wall during gait/jump never produce explosive XPBD depenetration velocities.
  for (let i = 0; i < ctx.bodies.length; i++) {
    const b = ctx.bodies[i];
    b.vel.set(0, 0, 0);
    b.preVel.set(0, 0, 0);
    b.angVel.set(0, 0, 0);
    b.touchedGround = false;
    b.touchedCollider = false;
    b.touchedSweeper = false;
    const segFloor = sampleLocalGround(
      ctx,
      b.pos.x,
      b.pos.z,
      b.pos.y + 0.35,
      0.08,
      Math.min(b.radius * 0.85, 0.08)
    );
    const minCenterY = segFloor + b.radius + 0.004;
    if (b.pos.y < minCenterY) {
      b.pos.y = minCenterY;
    }
    b.prevPos.copy(b.pos);
    b.prevQuat.copy(b.quat);
  }

  cacheNearbyColliders(ctx);

  // Rigidly translate the whole snapped rig clear of any initial crate/wall overlap first
  // so compressed spine/neck/arm joints never recoil backward on frame 1 of XPBD.
  for (let pass = 0; pass < 3; pass++) {
    let bestPen = 0;
    let pushX = 0;
    let pushZ = 0;
    for (let s = 0; s < SNAPSHOT_PUSH_SEGS.length; s++) {
      const seg = ctx.bodies[SNAPSHOT_PUSH_SEGS[s]];
      const rad = seg.radius;
      for (let c = 0; c < ctx.nearbyColliders.length; c++) {
        const box = ctx.nearbyColliders[c];
        if (box.isStairStep) continue;
        if (seg.pos.y + rad <= box.minY || seg.pos.y - rad >= box.maxY) continue;
        if (box.maxY <= ctx.bodies[SEG.PELVIS].pos.y - 0.85) continue;

        const cx = THREE.MathUtils.clamp(seg.pos.x, box.minX, box.maxX);
        const cz = THREE.MathUtils.clamp(seg.pos.z, box.minZ, box.maxZ);
        const dx = seg.pos.x - cx;
        const dz = seg.pos.z - cz;
        const dSq = dx * dx + dz * dz;
        if (dSq < rad * rad) {
          let nx = 0;
          let nz = 0;
          let pen = 0;
          if (dSq > 1e-8) {
            const d = Math.sqrt(dSq);
            nx = dx / d;
            nz = dz / d;
            pen = rad - d;
          } else {
            const penL = Math.abs(seg.pos.x - box.minX);
            const penR = Math.abs(box.maxX - seg.pos.x);
            const penF = Math.abs(seg.pos.z - box.minZ);
            const penB = Math.abs(box.maxZ - seg.pos.z);
            const m = Math.min(penL, penR, penF, penB);
            if (m === penL) nx = -1;
            else if (m === penR) nx = 1;
            else if (m === penF) nz = -1;
            else nz = 1;
            pen = rad + m;
          }
          if (pen > bestPen) {
            bestPen = pen;
            pushX = nx * (pen + 0.005);
            pushZ = nz * (pen + 0.005);
          }
        }
      }
      if (s < 5) {
        for (let d = 0; d < ctx.doors.length; d++) {
          const door = ctx.doors[d];
          if (seg.pos.y + rad <= door.baseY || seg.pos.y - rad >= door.baseY + door.height) continue;
          const c = Math.cos(door.angle);
          const sAng = Math.sin(door.angle);
          const leafX = door.closedDirX * c + door.closedDirZ * sAng;
          const leafZ = -door.closedDirX * sAng + door.closedDirZ * c;
          const normX = leafZ;
          const normZ = -leafX;
          const relX = seg.pos.x - door.hingeX;
          const relZ = seg.pos.z - door.hingeZ;
          const along = relX * leafX + relZ * leafZ;
          if (along < -0.15 || along > door.width + 0.15) continue;
          const rProj = THREE.MathUtils.clamp(along, 0, door.width);
          const dx = seg.pos.x - (door.hingeX + leafX * rProj);
          const dz = seg.pos.z - (door.hingeZ + leafZ * rProj);
          const dist = Math.hypot(dx, dz);
          const minD = rad + door.thickness * 0.5;
          const pelPos = ctx.bodies[SEG.PELVIS].pos;
          const pelSigned = (pelPos.x - door.hingeX) * normX + (pelPos.z - door.hingeZ) * normZ;
          const segSigned = relX * normX + relZ * normZ;
          const sideSign = Math.abs(pelSigned) > 0.02 ? (pelSigned >= 0 ? 1 : -1) : (segSigned >= 0 ? 1 : -1);
          const inLeafSpan = rProj > 0.025 && rProj < door.width - 0.025;
          const crossed = inLeafSpan && segSigned * sideSign < 0 && Math.abs(segSigned) < minD + 0.16;
          if (dist < minD || crossed) {
            const nx = !inLeafSpan && dist > 1e-5 ? dx / dist : normX * sideSign;
            const nz = !inLeafSpan && dist > 1e-5 ? dz / dist : normZ * sideSign;
            const pen = inLeafSpan ? minD - segSigned * sideSign : minD - dist;
            if (pen > bestPen) {
              bestPen = pen;
              pushX = nx * (pen + 0.008);
              pushZ = nz * (pen + 0.008);
            }
          }
        }
      }
    }
    if (bestPen <= 0.002) break;
    for (let i = 0; i < ctx.bodies.length; i++) {
      ctx.bodies[i].pos.x += pushX;
      ctx.bodies[i].pos.z += pushZ;
      ctx.bodies[i].prevPos.copy(ctx.bodies[i].pos);
    }
  }

  // Clamp any outstretched arms/hands/head/legs that reached across a door leaf back onto the torso side
  if (ctx.doors.length > 0) {
    const chestPos = ctx.bodies[SEG.CHEST].pos;
    const pelPos = ctx.bodies[SEG.PELVIS].pos;
    for (let d = 0; d < ctx.doors.length; d++) {
      const door = ctx.doors[d];
      const c = Math.cos(door.angle);
      const s = Math.sin(door.angle);
      const leafX = door.closedDirX * c + door.closedDirZ * s;
      const leafZ = -door.closedDirX * s + door.closedDirZ * c;
      const normX = leafZ;
      const normZ = -leafX;
      const halfThick = door.thickness * 0.5;
      const chestSigned = (chestPos.x - door.hingeX) * normX + (chestPos.z - door.hingeZ) * normZ;
      const pelSigned = (pelPos.x - door.hingeX) * normX + (pelPos.z - door.hingeZ) * normZ;
      const torsoSigned = Math.abs(chestSigned) >= Math.abs(pelSigned) ? chestSigned : pelSigned;
      if (Math.abs(torsoSigned) <= halfThick + 0.015) continue;
      const sideSign = torsoSigned >= 0 ? 1 : -1;

      for (let i = 0; i < ctx.bodies.length; i++) {
        const b = ctx.bodies[i];
        if (b.pos.y + b.radius <= door.baseY - 0.1 || b.pos.y - b.radius >= door.baseY + door.height + 0.1) continue;
        const relX = b.pos.x - door.hingeX;
        const relZ = b.pos.z - door.hingeZ;
        const along = relX * leafX + relZ * leafZ;
        if (along < -0.15 || along > door.width + 0.15) continue;
        const signed = relX * normX + relZ * normZ;
        const reqClear = b.radius + halfThick + 0.015;
        if (signed * sideSign < reqClear) {
          const shift = reqClear - signed * sideSign;
          b.pos.x += normX * sideSign * shift;
          b.pos.z += normZ * sideSign * shift;
          b.prevPos.copy(b.pos);
        }
      }
    }
  }

  for (let pass = 0; pass < 4; pass++) {
    solveStaticSnapshotContacts(ctx);
    solveAllBallJoints(ctx);
  }
  solveStaticSnapshotContacts(ctx);

  for (let i = 0; i < ctx.bodies.length; i++) {
    const b = ctx.bodies[i];
    b.prevPos.copy(b.pos);
    b.prevQuat.copy(b.quat);
    b.touchedGround = false;
    b.touchedCollider = false;
    b.touchedSweeper = false;
  }

  // Switch Three.js rig root/rollPivot to identity world frame so pelvis drives world position directly
  j.root.position.set(0, 0, 0);
  j.root.rotation.set(0, 0, 0);
  j.root.quaternion.identity();
  j.rollPivot.position.set(0, 0, 0);
  j.rollPivot.rotation.set(0, 0, 0);
  j.rollPivot.quaternion.identity();
}

export function snapBodiesToIdleStand(
  ctx: RagdollInternalContext,
  cx: number,
  cz: number,
  yaw: number
): void {
  const floorY = sampleLocalGround(ctx, cx, cz, ctx.bodies[SEG.PELVIS].pos.y + 0.5);
  ctx._q1.setFromAxisAngle(ctx._axisUp, yaw);
  const pelY = floorY + 0.94;

  placeIdleSegment(ctx, SEG.PELVIS, cx, pelY, cz, 0, 0, 0);
  placeIdleSegment(ctx, SEG.SPINE, cx, pelY, cz, 0, BONE_DIM.PELVIS_SPINE + BONE_DIM.SPINE_COM_Y, 0);
  placeIdleSegment(ctx, SEG.CHEST, cx, pelY, cz, 0, BONE_DIM.PELVIS_CHEST + BONE_DIM.CHEST_COM_Y, 0);
  placeIdleSegment(ctx, SEG.NECK, cx, pelY, cz, 0, BONE_DIM.PELVIS_CHEST + BONE_DIM.CHEST_NECK + BONE_DIM.NECK_COM_Y, 0);
  placeIdleSegment(
    ctx,
    SEG.HEAD,
    cx,
    pelY,
    cz,
    0,
    BONE_DIM.PELVIS_CHEST + BONE_DIM.CHEST_NECK + BONE_DIM.NECK_HEAD + BONE_DIM.HEAD_COM_Y,
    0
  );
  placeIdleSegment(ctx, SEG.L_UPPER_ARM, cx, pelY, cz, ctx.lShOffX, BONE_DIM.PELVIS_CHEST + ctx.lShOffY - BONE_DIM.UPPER_ARM * 0.5, 0);
  placeIdleSegment(
    ctx,
    SEG.L_FORE_ARM,
    cx,
    pelY,
    cz,
    ctx.lShOffX,
    BONE_DIM.PELVIS_CHEST + ctx.lShOffY - BONE_DIM.UPPER_ARM - BONE_DIM.FORE_ARM * 0.5,
    0
  );
  placeIdleSegment(
    ctx,
    SEG.L_HAND,
    cx,
    pelY,
    cz,
    ctx.lShOffX,
    BONE_DIM.PELVIS_CHEST + ctx.lShOffY - BONE_DIM.UPPER_ARM - BONE_DIM.FORE_ARM + BONE_DIM.HAND_COM_Y,
    0
  );
  placeIdleSegment(ctx, SEG.R_UPPER_ARM, cx, pelY, cz, ctx.rShOffX, BONE_DIM.PELVIS_CHEST + ctx.rShOffY - BONE_DIM.UPPER_ARM * 0.5, 0);
  placeIdleSegment(
    ctx,
    SEG.R_FORE_ARM,
    cx,
    pelY,
    cz,
    ctx.rShOffX,
    BONE_DIM.PELVIS_CHEST + ctx.rShOffY - BONE_DIM.UPPER_ARM - BONE_DIM.FORE_ARM * 0.5,
    0
  );
  placeIdleSegment(
    ctx,
    SEG.R_HAND,
    cx,
    pelY,
    cz,
    ctx.rShOffX,
    BONE_DIM.PELVIS_CHEST + ctx.rShOffY - BONE_DIM.UPPER_ARM - BONE_DIM.FORE_ARM + BONE_DIM.HAND_COM_Y,
    0
  );
  placeIdleSegment(ctx, SEG.L_THIGH, cx, pelY, cz, ctx.lHipOffX, ctx.lHipOffY - BONE_DIM.THIGH * 0.5, 0);
  placeIdleSegment(ctx, SEG.L_SHIN, cx, pelY, cz, ctx.lHipOffX, ctx.lHipOffY - BONE_DIM.THIGH - BONE_DIM.SHIN * 0.5, 0);
  placeIdleSegment(
    ctx,
    SEG.L_FOOT,
    cx,
    pelY,
    cz,
    ctx.lHipOffX,
    ctx.lHipOffY - BONE_DIM.THIGH - BONE_DIM.SHIN + BONE_DIM.FOOT_COM_Y,
    BONE_DIM.FOOT_COM_Z
  );
  placeIdleSegment(ctx, SEG.R_THIGH, cx, pelY, cz, ctx.rHipOffX, ctx.rHipOffY - BONE_DIM.THIGH * 0.5, 0);
  placeIdleSegment(ctx, SEG.R_SHIN, cx, pelY, cz, ctx.rHipOffX, ctx.rHipOffY - BONE_DIM.THIGH - BONE_DIM.SHIN * 0.5, 0);
  placeIdleSegment(
    ctx,
    SEG.R_FOOT,
    cx,
    pelY,
    cz,
    ctx.rHipOffX,
    ctx.rHipOffY - BONE_DIM.THIGH - BONE_DIM.SHIN + BONE_DIM.FOOT_COM_Y,
    BONE_DIM.FOOT_COM_Z
  );
}

export function restoreProceduralRigFrame(
  ctx: RagdollInternalContext,
  preserveCurrentRotations = false,
  floorY?: number
): void {
  const j = ctx.joints;
  resetPlayerJointsToRest(j, !preserveCurrentRotations);

  if (preserveCurrentRotations) {
    // Strip world yaw from pelvis quaternion so pelvis stays local under root.rotation.y = currentYaw
    const pelWorldY = ctx.bodies[SEG.PELVIS].pos.y;
    const refFloorY = floorY ?? ctx.lastGroundCheckY ?? ctx.getUpFloorY;
    const pelLocalY = THREE.MathUtils.clamp(pelWorldY - refFloorY - 0.94, -0.64, 0.14);
    ctx._q1.setFromAxisAngle(ctx._axisUp, ctx.currentYaw).invert();
    j.pelvis.quaternion.premultiply(ctx._q1);
    j.rollPivot.position.set(0, 0.94, 0);
    j.rollPivot.rotation.set(0, 0, 0);
    j.rollPivot.quaternion.identity();
    j.pelvis.position.set(0, pelLocalY, 0);
  }

  ctx.getUpFinishedFlag = false;
  ctx.standStaggerTimer = 0;
  ctx.standBalanceDeficit = 0;
  ctx.pinnedByPlayerTimer = 0;
  if (!ctx.returnToActiveStand) {
    ctx.mode = 'CALM';
  }

  j.contactShadow.position.set(0, 0.015, 0);
  j.contactShadow.scale.setScalar(1);
}

export function syncBonesToRig(ctx: RagdollInternalContext): void {
  if (ctx.mode === 'CALM') return;
  const j = ctx.joints;
  const pel = ctx.bodies[SEG.PELVIS];
  const spine = ctx.bodies[SEG.SPINE];
  const chest = ctx.bodies[SEG.CHEST];
  const neck = ctx.bodies[SEG.NECK];
  const head = ctx.bodies[SEG.HEAD];

  // Pelvis drives world root directly (root/rollPivot are identity)
  j.pelvis.position.copy(pel.pos);
  j.pelvis.quaternion.copy(pel.quat);

  // 1:1 axial chain sync (Pelvis -> Spine -> Chest -> Neck -> Head)
  j.spine.quaternion.copy(pel.quat).invert().multiply(spine.quat);
  j.chest.quaternion.copy(spine.quat).invert().multiply(chest.quat);
  j.neck.quaternion.copy(chest.quat).invert().multiply(neck.quat);
  j.head.quaternion.copy(neck.quat).invert().multiply(head.quat);

  // Arms & Hands 1:1
  const lUA = ctx.bodies[SEG.L_UPPER_ARM];
  const lFA = ctx.bodies[SEG.L_FORE_ARM];
  const lHand = ctx.bodies[SEG.L_HAND];
  j.leftShoulder.quaternion.copy(chest.quat).invert().multiply(lUA.quat);
  j.leftElbow.quaternion.copy(lUA.quat).invert().multiply(lFA.quat);
  j.leftHand.quaternion.copy(lFA.quat).invert().multiply(lHand.quat);

  const rUA = ctx.bodies[SEG.R_UPPER_ARM];
  const rFA = ctx.bodies[SEG.R_FORE_ARM];
  const rHand = ctx.bodies[SEG.R_HAND];
  j.rightShoulder.quaternion.copy(chest.quat).invert().multiply(rUA.quat);
  j.rightElbow.quaternion.copy(rUA.quat).invert().multiply(rFA.quat);
  j.rightHand.quaternion.copy(rFA.quat).invert().multiply(rHand.quat);

  // Legs & Feet 1:1
  const lThigh = ctx.bodies[SEG.L_THIGH];
  const lShin = ctx.bodies[SEG.L_SHIN];
  const lFoot = ctx.bodies[SEG.L_FOOT];
  j.leftHip.quaternion.copy(pel.quat).invert().multiply(lThigh.quat);
  j.leftKnee.quaternion.copy(lThigh.quat).invert().multiply(lShin.quat);
  j.leftFoot.quaternion.copy(lShin.quat).invert().multiply(lFoot.quat);

  const rThigh = ctx.bodies[SEG.R_THIGH];
  const rShin = ctx.bodies[SEG.R_SHIN];
  const rFoot = ctx.bodies[SEG.R_FOOT];
  j.rightHip.quaternion.copy(pel.quat).invert().multiply(rThigh.quat);
  j.rightKnee.quaternion.copy(rThigh.quat).invert().multiply(rShin.quat);
  j.rightFoot.quaternion.copy(rShin.quat).invert().multiply(rFoot.quat);

  const shadowFloor = sampleLocalGround(ctx, pel.pos.x, pel.pos.z, pel.pos.y + 0.4);
  j.contactShadow.position.set(pel.pos.x, shadowFloor + 0.015, pel.pos.z);
  const heightAlpha = THREE.MathUtils.clamp(1 - (pel.pos.y - shadowFloor - 0.85) * 0.45, 0.22, 0.62);
  (j.contactShadow.material as THREE.MeshBasicMaterial).opacity = heightAlpha;
}
