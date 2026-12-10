import * as THREE from 'three';

type Ctx = CanvasRenderingContext2D;
type Stop = [number, string];

function makeCanvas(w: number, h: number, fill?: string): [HTMLCanvasElement, Ctx] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
  }
  return [canvas, ctx];
}

function makeTex(
  canvas: HTMLCanvasElement,
  aniso: number,
  rx = 1,
  ry = 1,
  srgb = true,
  wrapT: THREE.Wrapping = THREE.RepeatWrapping
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = aniso;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = wrapT;
  tex.repeat.set(rx, ry);
  tex.needsUpdate = true;
  return tex;
}

function addStops(g: CanvasGradient, stops: Stop[]) {
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

function linGrad(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, stops: Stop[], rx: number, ry: number, rw: number, rh: number) {
  ctx.fillStyle = addStops(ctx.createLinearGradient(x0, y0, x1, y1), stops);
  ctx.fillRect(rx, ry, rw, rh);
}

function radGrad(ctx: Ctx, cx: number, cy: number, r0: number, r1: number, stops: Stop[], rx: number, ry: number, rw: number, rh: number) {
  ctx.fillStyle = addStops(ctx.createRadialGradient(cx, cy, r0, cx, cy, r1), stops);
  ctx.fillRect(rx, ry, rw, rh);
}

function dashLines(ctx: Ctx, dash: number[], color: string, lw: number, segs: [number, number, number, number][]) {
  ctx.setLineDash(dash);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  for (const [x0, y0, x1, y1] of segs) {
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawTwill(ctx: Ctx, hi: string, lo: string) {
  for (let i = -512; i < 1024; i += 4) {
    ctx.strokeStyle = i % 8 === 0 ? hi : lo;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i - 512, 512);
    ctx.stroke();
  }
}

function drawKnit(ctx: Ctx, w: number, h: number, hiY: string, loY: string, xStartY: number, hiX: string, loX: string) {
  for (let y = 0; y < h; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? hiY : loY;
    ctx.fillRect(0, y, w, 1);
  }
  for (let x = 0; x < w; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? hiX : loX;
    ctx.fillRect(x, xStartY, 2, h - xStartY);
  }
}

export interface ProceduralTextureSet {
  asphalt: THREE.CanvasTexture;
  concrete: THREE.CanvasTexture;
  grass: THREE.CanvasTexture;
  stucco: THREE.CanvasTexture;
  wood: THREE.CanvasTexture;
  brownTile: THREE.CanvasTexture;
  crate: THREE.CanvasTexture;
  blackDenim: THREE.CanvasTexture;
  pelvisDenim: THREE.CanvasTexture;
  denimBump: THREE.CanvasTexture;
  blackTank: THREE.CanvasTexture;
  abdomenTank: THREE.CanvasTexture;
  teeSleeve: THREE.CanvasTexture;
  sleeveBump: THREE.CanvasTexture;
  chestBump: THREE.CanvasTexture;
  abdomenBump: THREE.CanvasTexture;
  armBump: THREE.CanvasTexture;
  sneakerYellow: THREE.CanvasTexture;
  duffel: THREE.CanvasTexture;
  duffelBump: THREE.CanvasTexture;
  beltTex: THREE.CanvasTexture;
  capBack: THREE.CanvasTexture;
  head: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  dispose: () => void;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureSet {
  const aniso = Math.max(1, maxAnisotropy);
  const bump = (c: HTMLCanvasElement) => makeTex(c, aniso, 1, 1, false, THREE.ClampToEdgeWrapping);

  // 1. Sun-bleached Los Santos Asphalt
  const [asphC, asphCtx] = makeCanvas(512, 512, '#393b3f');
  for (let i = 0; i < 14000; i++) {
    const v = 46 + ((i * 19) % 28);
    asphCtx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    asphCtx.fillRect((i * 73) % 512, (i * 197 + Math.floor(i / 7) * 31) % 512, 2, 2);
  }
  asphCtx.strokeStyle = 'rgba(22, 23, 25, 0.55)';
  asphCtx.lineWidth = 2;
  asphCtx.beginPath();
  asphCtx.moveTo(40, 120);
  asphCtx.lineTo(150, 148);
  asphCtx.lineTo(240, 134);
  asphCtx.moveTo(310, 380);
  asphCtx.lineTo(420, 415);
  asphCtx.stroke();
  const asphalt = makeTex(asphC, aniso, 16, 16);

  // 2. Sidewalk Concrete Slabs
  const [concC, concCtx] = makeCanvas(512, 512, '#a7a298');
  for (let i = 0; i < 8000; i++) {
    const v = 148 + ((i * 13) % 30);
    concCtx.fillStyle = `rgb(${v},${v - 3},${v - 8})`;
    concCtx.fillRect((i * 89) % 512, (i * 223) % 512, 2, 2);
  }
  concCtx.strokeStyle = 'rgba(65, 62, 56, 0.45)';
  concCtx.lineWidth = 4;
  for (let p = 0; p <= 512; p += 128) {
    concCtx.beginPath();
    concCtx.moveTo(p, 0);
    concCtx.lineTo(p, 512);
    concCtx.stroke();
    concCtx.beginPath();
    concCtx.moveTo(0, p);
    concCtx.lineTo(512, p);
    concCtx.stroke();
  }
  const concrete = makeTex(concC, aniso, 8, 8);

  // 3. Dry SoCal Lawn Grass
  const [grassC, grassCtx] = makeCanvas(512, 512, '#5a6b38');
  for (let i = 0; i < 12000; i++) {
    grassCtx.fillStyle = `rgb(${72 + ((i * 17) % 34)},${88 + ((i * 23) % 40)},${42 + (i % 18)})`;
    grassCtx.fillRect((i * 61) % 512, (i * 167) % 512, 2, 4);
  }
  const grass = makeTex(grassC, aniso, 14, 14);

  // 4. Warm Stucco House Wall
  const [stucC, stucCtx] = makeCanvas(256, 256, '#d7c8af');
  for (let i = 0; i < 5000; i++) {
    const v = 195 + (i % 28);
    stucCtx.fillStyle = `rgb(${v},${v - 14},${v - 32})`;
    stucCtx.fillRect((i * 53) % 256, (i * 113) % 256, 2, 2);
  }
  const stucco = makeTex(stucC, aniso, 2, 2);

  // 5. Weathered Fence Wood
  const [woodC, woodCtx] = makeCanvas(256, 256, '#7b5a3c');
  for (let x = 0; x < 256; x += 32) {
    woodCtx.fillStyle = x % 64 === 0 ? '#745437' : '#826142';
    woodCtx.fillRect(x, 0, 30, 256);
    woodCtx.fillStyle = '#47311e';
    woodCtx.fillRect(x + 30, 0, 2, 256);
  }
  woodCtx.fillStyle = 'rgba(40,25,12,0.16)';
  for (let i = 0; i < 1600; i++) woodCtx.fillRect((i * 41) % 256, (i * 97) % 256, 1, 14);
  const wood = makeTex(woodC, aniso, 3, 1);

  // 5b. Simple Brown Tile (Test Door)
  const [tileC, tileCtx] = makeCanvas(256, 256, '#5c3820');
  for (let ty = 0; ty < 4; ty++) {
    for (let tx = 0; tx < 4; tx++) {
      tileCtx.fillStyle = (tx + ty) % 2 === 0 ? '#7c4e2d' : '#744829';
      tileCtx.fillRect(tx * 64 + 2, ty * 64 + 2, 60, 60);
      tileCtx.fillStyle = 'rgba(255,220,190,0.06)';
      tileCtx.fillRect(tx * 64 + 2, ty * 64 + 2, 60, 3);
    }
  }
  const brownTile = makeTex(tileC, aniso, 2, 3);

  // 6. Shipping Crate / Parkour Block
  const [crateC, crateCtx] = makeCanvas(256, 256, '#9c784d');
  crateCtx.strokeStyle = '#5c4124';
  crateCtx.lineWidth = 18;
  crateCtx.strokeRect(9, 9, 238, 238);
  crateCtx.lineWidth = 12;
  crateCtx.beginPath();
  crateCtx.moveTo(16, 16);
  crateCtx.lineTo(240, 240);
  crateCtx.moveTo(240, 16);
  crateCtx.lineTo(16, 240);
  crateCtx.stroke();
  const crate = makeTex(crateC, aniso);

  // 7. Baggy Black/Charcoal 90s Selvedge Denim
  const [blkDenimC, blkDenimCtx] = makeCanvas(512, 512);
  linGrad(blkDenimCtx, 0, 0, 512, 0, [[0, '#141518'], [0.24, '#1b1c20'], [0.5, '#222429'], [0.76, '#1b1c20'], [1, '#141518']], 0, 0, 512, 512);
  drawTwill(blkDenimCtx, 'rgba(255,255,255,0.024)', 'rgba(0,0,0,0.14)');
  for (let y = 0; y < 512; y += 3) {
    blkDenimCtx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.09)';
    blkDenimCtx.fillRect(0, y, 512, 1);
  }
  radGrad(blkDenimCtx, 256, 175, 16, 128, [[0, 'rgba(136, 132, 122, 0.16)'], [0.65, 'rgba(110, 108, 102, 0.07)'], [1, 'rgba(0, 0, 0, 0)']], 110, 56, 292, 230);
  blkDenimCtx.strokeStyle = 'rgba(0,0,0,0.34)';
  blkDenimCtx.lineWidth = 3;
  for (const wy of [48, 66, 84]) {
    blkDenimCtx.beginPath();
    blkDenimCtx.moveTo(192, wy - 6);
    blkDenimCtx.quadraticCurveTo(256, wy + 8, 320, wy - 6);
    blkDenimCtx.stroke();
  }
  for (const ky of [258, 272, 286]) {
    blkDenimCtx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    blkDenimCtx.fillRect(150, ky, 212, 5);
    blkDenimCtx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    blkDenimCtx.fillRect(170, ky - 3, 172, 2);
  }
  blkDenimCtx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  for (const ay of [438, 456, 472]) blkDenimCtx.fillRect(0, ay, 512, 6);
  blkDenimCtx.fillStyle = '#121316';
  blkDenimCtx.fillRect(0, 488, 512, 24);
  dashLines(blkDenimCtx, [7, 4], '#6c5a38', 2, [[0, 492, 512, 492], [0, 498, 512, 498]]);
  for (const sx of [125, 381]) {
    blkDenimCtx.fillStyle = 'rgba(0,0,0,0.45)';
    blkDenimCtx.fillRect(sx - 2, 0, 12, 512);
    blkDenimCtx.fillStyle = '#4c463a';
    blkDenimCtx.fillRect(sx, 0, 2, 512);
    blkDenimCtx.fillRect(sx + 6, 0, 2, 512);
  }
  const blackDenim = makeTex(blkDenimC, aniso);

  // 7b. Pelvis 5-Pocket Selvedge Denim (fly J-stitch, curved front pockets, coin pocket, copper rivets & rear pockets)
  const [pelDenimC, pelDenimCtx] = makeCanvas(512, 512);
  pelDenimCtx.drawImage(blkDenimC, 0, 0);
  // Crisp waistband top edge & tobacco topstitch
  pelDenimCtx.fillStyle = '#15161a';
  pelDenimCtx.fillRect(0, 72, 512, 36);
  pelDenimCtx.setLineDash([6, 3]);
  pelDenimCtx.strokeStyle = '#7c6640';
  pelDenimCtx.lineWidth = 2;
  pelDenimCtx.beginPath();
  pelDenimCtx.moveTo(0, 82);
  pelDenimCtx.lineTo(512, 82);
  pelDenimCtx.moveTo(0, 102);
  pelDenimCtx.lineTo(512, 102);
  // Center front J-stitch fly
  pelDenimCtx.moveTo(256, 108);
  pelDenimCtx.lineTo(256, 250);
  pelDenimCtx.moveTo(268, 108);
  pelDenimCtx.lineTo(268, 226);
  pelDenimCtx.quadraticCurveTo(268, 252, 256, 256);
  // Curved front slash pockets + fifth coin pocket on right hip
  pelDenimCtx.moveTo(154, 112);
  pelDenimCtx.quadraticCurveTo(172, 178, 214, 198);
  pelDenimCtx.moveTo(358, 112);
  pelDenimCtx.quadraticCurveTo(340, 178, 298, 198);
  pelDenimCtx.stroke();
  pelDenimCtx.strokeRect(172, 128, 32, 26);
  pelDenimCtx.setLineDash([]);
  // Antique copper pocket rivets
  pelDenimCtx.fillStyle = '#b68544';
  for (const [rx, ry] of [
    [156, 116],
    [214, 196],
    [298, 196],
    [356, 116],
    [172, 130],
    [204, 130],
  ]) {
    pelDenimCtx.beginPath();
    pelDenimCtx.arc(rx, ry, 3.6, 0, Math.PI * 2);
    pelDenimCtx.fill();
  }
  // Rear patch pockets (centered near x=68 and x=444 on back face)
  for (const px of [24, 396]) {
    pelDenimCtx.fillStyle = 'rgba(0,0,0,0.22)';
    pelDenimCtx.fillRect(px, 152, 92, 118);
    pelDenimCtx.setLineDash([6, 3]);
    pelDenimCtx.strokeStyle = '#74603c';
    pelDenimCtx.lineWidth = 2;
    pelDenimCtx.strokeRect(px + 4, 156, 84, 108);
    pelDenimCtx.setLineDash([]);
  }
  const pelvisDenim = makeTex(pelDenimC, aniso);

  // 7c. Denim Twill & Knee/Hem Crease Bump Map
  const [denBC, denBCtx] = makeCanvas(512, 512, '#808080');
  drawTwill(denBCtx, 'rgba(255,255,255,0.08)', 'rgba(0,0,0,0.08)');
  for (const ky of [258, 272, 286, 438, 456, 472]) {
    denBCtx.fillStyle = '#505050';
    denBCtx.fillRect(110, ky, 292, 5);
    denBCtx.fillStyle = '#a4a4a4';
    denBCtx.fillRect(110, ky - 3, 292, 3);
  }
  denBCtx.fillStyle = '#a8a8a8';
  for (const sx of [125, 381]) denBCtx.fillRect(sx + 1, 0, 6, 512);
  denBCtx.fillStyle = '#9c9c9c';
  denBCtx.fillRect(0, 490, 512, 16);
  const denimBump = bump(denBC);

  // 8. Heavyweight Crewneck Tee Upper Torso
  const [tankC, tankCtx] = makeCanvas(512, 512, '#1d2026');
  drawKnit(tankCtx, 512, 512, 'rgba(255,255,255,0.022)', 'rgba(0,0,0,0.08)', 48, 'rgba(255,255,255,0.024)', 'rgba(0,0,0,0.075)');
  linGrad(tankCtx, 0, 0, 0, 512, [[0, 'rgba(255,255,255,0.045)'], [0.55, 'rgba(0,0,0,0.05)'], [1, 'rgba(0,0,0,0.24)']], 0, 0, 512, 512);
  linGrad(tankCtx, 246, 165, 266, 165, [[0, 'rgba(0,0,0,0)'], [0.5, 'rgba(0,0,0,0.34)'], [1, 'rgba(0,0,0,0)']], 244, 175, 24, 165);
  for (const px of [214, 298]) {
    radGrad(tankCtx, px, 232, 6, 42, [[0, 'rgba(255,255,255,0.06)'], [1, 'rgba(255,255,255,0)']], px - 44, 188, 88, 88);
    radGrad(tankCtx, px, 286, 6, 48, [[0, 'rgba(0,0,0,0.34)'], [1, 'rgba(0,0,0,0)']], px - 50, 236, 100, 96);
  }
  for (const ax of [128, 384]) {
    tankCtx.fillStyle = 'rgba(0,0,0,0.28)';
    tankCtx.fillRect(ax - 2, 110, 4, 402);
    tankCtx.setLineDash([4, 3]);
    tankCtx.strokeStyle = '#323640';
    tankCtx.lineWidth = 1.5;
    tankCtx.beginPath();
    tankCtx.moveTo(ax - 26, 68);
    tankCtx.quadraticCurveTo(ax, 198, ax + 26, 68);
    tankCtx.stroke();
    tankCtx.setLineDash([]);
  }
  const collarYAt = (x: number) => 28 + 38 * Math.exp(-Math.pow((x - 256) / 62, 2));
  tankCtx.fillStyle = '#865439';
  tankCtx.beginPath();
  tankCtx.moveTo(0, 0);
  tankCtx.lineTo(512, 0);
  for (let x = 512; x >= 0; x -= 8) tankCtx.lineTo(x, collarYAt(x));
  tankCtx.closePath();
  tankCtx.fill();

  tankCtx.fillStyle = '#292c35';
  tankCtx.beginPath();
  for (let x = 0; x <= 512; x += 8) {
    if (x === 0) tankCtx.moveTo(x, collarYAt(x));
    else tankCtx.lineTo(x, collarYAt(x));
  }
  for (let x = 512; x >= 0; x -= 8) tankCtx.lineTo(x, collarYAt(x) + 18);
  tankCtx.closePath();
  tankCtx.fill();

  tankCtx.fillStyle = 'rgba(0,0,0,0.28)';
  for (let x = 0; x < 512; x += 5) tankCtx.fillRect(x, collarYAt(x) + 1, 2, 16);
  tankCtx.setLineDash([5, 3]);
  tankCtx.strokeStyle = '#3c404c';
  tankCtx.lineWidth = 1.5;
  tankCtx.beginPath();
  for (let x = 0; x <= 512; x += 8) {
    if (x === 0) tankCtx.moveTo(x, collarYAt(x) + 21);
    else tankCtx.lineTo(x, collarYAt(x) + 21);
  }
  tankCtx.stroke();
  tankCtx.setLineDash([]);
  const blackTank = makeTex(tankC, aniso);

  // 8b. Lower Crewneck Tee + Bottom Hem
  const [abC, abCtx] = makeCanvas(512, 512, '#1d2026');
  drawKnit(abCtx, 512, 512, 'rgba(255,255,255,0.022)', 'rgba(0,0,0,0.08)', 0, 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0.07)');
  linGrad(abCtx, 0, 0, 0, 512, [[0, 'rgba(0,0,0,0.06)'], [0.75, 'rgba(0,0,0,0.14)'], [1, 'rgba(0,0,0,0.34)']], 0, 0, 512, 512);
  abCtx.fillStyle = 'rgba(0,0,0,0.28)';
  for (const sx of [128, 384]) abCtx.fillRect(sx - 2, 0, 4, 452);
  linGrad(abCtx, 246, 0, 266, 0, [[0, 'rgba(0,0,0,0)'], [0.5, 'rgba(0,0,0,0.32)'], [1, 'rgba(0,0,0,0)']], 245, 36, 22, 410);
  for (const rowY of [118, 228, 342]) {
    for (const side of [-1, 1]) {
      const cx = 256 + side * 26;
      radGrad(abCtx, cx, rowY - 8, 3, 26, [[0, 'rgba(255,255,255,0.055)'], [1, 'rgba(255,255,255,0)']], cx - 28, rowY - 30, 56, 60);
    }
    abCtx.fillStyle = 'rgba(0,0,0,0.18)';
    abCtx.fillRect(216, rowY + 34, 80, 6);
  }
  abCtx.fillStyle = '#242730';
  abCtx.fillRect(0, 450, 512, 62);
  dashLines(abCtx, [6, 3], '#3c404c', 2, [[0, 456, 512, 456], [0, 463, 512, 463]]);
  const abdomenTank = makeTex(abC, aniso);

  // 8b-2. Short-Sleeve Jersey & Bump
  const [slvC, slvCtx] = makeCanvas(256, 256, '#1d2026');
  drawKnit(slvCtx, 256, 256, 'rgba(255,255,255,0.024)', 'rgba(0,0,0,0.085)', 0, 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0.075)');
  slvCtx.fillStyle = 'rgba(0,0,0,0.22)';
  slvCtx.fillRect(126, 68, 4, 140);
  slvCtx.fillStyle = '#111216';
  slvCtx.fillRect(0, 200, 256, 56);
  slvCtx.fillStyle = '#242730';
  slvCtx.fillRect(0, 174, 256, 26);
  dashLines(slvCtx, [5, 3], '#3e434f', 1.6, [[0, 178, 256, 178], [0, 184, 256, 184]]);
  const teeSleeve = makeTex(slvC, aniso);

  const [slvBC, slvBCtx] = makeCanvas(256, 256, '#808080');
  for (let y = 0; y < 256; y += 3) {
    slvBCtx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
    slvBCtx.fillRect(0, y, 256, 1);
  }
  slvBCtx.fillStyle = '#a8a8a8';
  slvBCtx.fillRect(0, 174, 256, 24);
  slvBCtx.fillStyle = '#484848';
  slvBCtx.fillRect(0, 172, 256, 2);
  const sleeveBump = bump(slvBC);

  // 8c. Chest Anatomical Bump Map
  const [cbC, cbCtx] = makeCanvas(512, 512, '#808080');
  cbCtx.fillStyle = 'rgba(255,255,255,0.04)';
  for (let x = 0; x < 512; x += 8) cbCtx.fillRect(x, 72, 2, 440);
  for (const side of [-1, 1]) {
    const px = 256 + side * 40;
    radGrad(cbCtx, px, 240, 8, 52, [[0, '#c8c8c8'], [0.75, '#a0a0a0'], [1, 'rgba(128,128,128,0)']], px - 56, 186, 112, 112);
    cbCtx.strokeStyle = '#383838';
    cbCtx.lineWidth = 7;
    cbCtx.beginPath();
    cbCtx.moveTo(256 + side * 8, 286);
    cbCtx.quadraticCurveTo(256 + side * 42, 304, 256 + side * 78, 272);
    cbCtx.stroke();
    for (let sIdx = 0; sIdx < 3; sIdx++) {
      const sy = 335 + sIdx * 34;
      const sx = 256 + side * 84;
      radGrad(cbCtx, sx, sy, 3, 22, [[0, '#aeaeae'], [1, 'rgba(128,128,128,0)']], sx - 24, sy - 24, 48, 48);
    }
    const bx = side < 0 ? 58 : 454;
    radGrad(cbCtx, bx, 250, 8, 54, [[0, '#bbbbbb'], [1, 'rgba(128,128,128,0)']], bx - 56, 194, 112, 112);
  }
  linGrad(cbCtx, 246, 0, 266, 0, [[0, 'rgba(128,128,128,0)'], [0.5, '#3a3a3a'], [1, 'rgba(128,128,128,0)']], 245, 175, 22, 155);
  const chestBump = bump(cbC);

  // 8d. Abdomen Anatomical Bump Map
  const [abBC, abBCtx] = makeCanvas(512, 512, '#808080');
  abBCtx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let x = 0; x < 512; x += 8) abBCtx.fillRect(x, 0, 2, 512);
  for (const rowY of [112, 226, 344]) {
    for (const side of [-1, 1]) {
      const cx = 256 + side * 25;
      radGrad(abBCtx, cx, rowY, 4, 27, [[0, '#dedede'], [0.7, '#aaaaaa'], [1, 'rgba(128,128,128,0)']], cx - 28, rowY - 28, 56, 56);
    }
    abBCtx.fillStyle = 'rgba(52,52,52,0.72)';
    abBCtx.fillRect(216, rowY + 34, 80, 9);
  }
  for (const gx of [256, 214, 298]) {
    linGrad(abBCtx, gx - 8, 0, gx + 8, 0, [[0, 'rgba(128,128,128,0)'], [0.5, gx === 256 ? '#323232' : '#4a4a4a'], [1, 'rgba(128,128,128,0)']], gx - 8, 42, 16, 385);
  }
  for (const side of [-1, 1]) {
    const ox = 256 + side * 74;
    radGrad(abBCtx, ox, 295, 6, 42, [[0, '#b8b8b8'], [1, 'rgba(128,128,128,0)']], ox - 44, 240, 88, 120);
  }
  const abdomenBump = bump(abBC);

  // 8e. Arm / Deltoid Muscle Bump Map
  const [armBC, armBCtx] = makeCanvas(512, 512, '#808080');
  for (let i = 0; i < 4200; i++) {
    armBCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)';
    armBCtx.fillRect((i * 67) % 512, (i * 151) % 512, 2, 2);
  }
  for (const bx of [0, 512]) {
    radGrad(armBCtx, bx, 256, 12, 92, [[0, '#c8c8c8'], [1, 'rgba(128,128,128,0)']], Math.max(0, bx - 92), 140, 184, 240);
  }
  for (const gx of [128, 384]) {
    linGrad(armBCtx, gx - 18, 0, gx + 18, 0, [[0, 'rgba(128,128,128,0)'], [0.5, '#464646'], [1, 'rgba(128,128,128,0)']], gx - 18, 90, 36, 360);
  }
  for (const tx of [224, 288]) {
    radGrad(armBCtx, tx, 210, 6, 52, [[0, '#c2c2c2'], [1, 'rgba(128,128,128,0)']], tx - 54, 150, 108, 140);
  }
  const armBump = bump(armBC);

  // 9. Black Suede & Leather Low-Top Sneaker with Yellow/Gold Laces
  const [shoeYC, shoeYCtx] = makeCanvas(256, 256, '#15161a');
  for (let i = 0; i < 1600; i++) {
    shoeYCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.06)';
    shoeYCtx.fillRect((i * 43) % 256, (i * 97) % 256, 2, 2);
  }
  shoeYCtx.strokeStyle = '#31343d';
  shoeYCtx.lineWidth = 3;
  shoeYCtx.strokeRect(10, 14, 236, 172);
  shoeYCtx.setLineDash([4, 3]);
  shoeYCtx.strokeStyle = '#525663';
  shoeYCtx.lineWidth = 1.5;
  shoeYCtx.strokeRect(16, 20, 224, 160);
  shoeYCtx.setLineDash([]);
  shoeYCtx.fillStyle = '#efece2';
  shoeYCtx.fillRect(0, 196, 256, 60);
  shoeYCtx.fillStyle = '#141518';
  shoeYCtx.fillRect(0, 202, 256, 4);
  shoeYCtx.fillStyle = '#e2b32d';
  shoeYCtx.fillRect(54, 38, 148, 114);
  shoeYCtx.fillStyle = '#c4951e';
  for (let ty = 44; ty < 146; ty += 10) shoeYCtx.fillRect(58, ty, 140, 2);
  shoeYCtx.strokeStyle = '#18191e';
  shoeYCtx.lineWidth = 8;
  for (let ly = 50; ly <= 134; ly += 28) {
    shoeYCtx.beginPath();
    shoeYCtx.moveTo(50, ly);
    shoeYCtx.lineTo(206, ly + 15);
    shoeYCtx.moveTo(206, ly);
    shoeYCtx.lineTo(50, ly + 15);
    shoeYCtx.stroke();
    shoeYCtx.fillStyle = '#d4b45c';
    shoeYCtx.beginPath();
    shoeYCtx.arc(46, ly, 4, 0, Math.PI * 2);
    shoeYCtx.arc(210, ly, 4, 0, Math.PI * 2);
    shoeYCtx.fill();
  }
  const sneakerYellow = makeTex(shoeYC, aniso);

  // 10. Realistic Matte-Black Ballistic Nylon & Pebbled Leather Duffel Bag
  const [dufC, dufCtx] = makeCanvas(512, 512);
  linGrad(
    dufCtx,
    0,
    0,
    512,
    0,
    [
      [0, '#14161a'],
      [0.22, '#1b1e23'],
      [0.5, '#21252b'],
      [0.78, '#131519'],
      [1, '#14161a'],
    ],
    0,
    0,
    512,
    512
  );
  // Subtle ballistic nylon weave & micro-grain
  for (let i = 0; i < 512; i += 3) {
    dufCtx.fillStyle = i % 6 === 0 ? 'rgba(255,255,255,0.028)' : 'rgba(0,0,0,0.12)';
    dufCtx.fillRect(i, 0, 1, 512);
    dufCtx.fillRect(0, i, 512, 1);
  }
  for (let i = 0; i < 1600; i++) {
    const gx = (i * 73) % 512;
    const gy = (i * 137) % 512;
    dufCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.16)';
    dufCtx.fillRect(gx, gy, 2, 2);
  }
  // Natural fabric shading & seam creases near endcaps
  linGrad(
    dufCtx,
    0,
    0,
    0,
    512,
    [
      [0, 'rgba(6,7,9,0.62)'],
      [0.14, 'rgba(0,0,0,0.0)'],
      [0.86, 'rgba(0,0,0,0.0)'],
      [1, 'rgba(6,7,9,0.62)'],
    ],
    0,
    0,
    512,
    512
  );
  // Reinforced black leather end collars & charcoal double-stitching
  dufCtx.fillStyle = '#0d0e11';
  dufCtx.fillRect(0, 0, 512, 44);
  dufCtx.fillRect(0, 468, 512, 44);
  dashLines(dufCtx, [7, 4], '#4b515c', 2.2, [
    [0, 47, 512, 47],
    [0, 465, 512, 465],
  ]);
  // Recessed side pocket panel with stitched trim & gunmetal zipper
  dufCtx.fillStyle = '#16191e';
  dufCtx.fillRect(202, 114, 108, 284);
  dufCtx.strokeStyle = '#090a0c';
  dufCtx.lineWidth = 4;
  dufCtx.strokeRect(202, 114, 108, 284);
  dufCtx.setLineDash([6, 4]);
  dufCtx.strokeStyle = '#484e58';
  dufCtx.lineWidth = 1.8;
  dufCtx.strokeRect(208, 120, 96, 272);
  dufCtx.setLineDash([]);
  dufCtx.fillStyle = '#0a0b0d';
  dufCtx.fillRect(216, 134, 10, 244);
  dufCtx.fillStyle = '#606670';
  for (let zy = 140; zy < 374; zy += 7) dufCtx.fillRect(219, zy, 4, 4);
  // Heavyweight black nylon webbing cinch bands with dark stitching
  for (const by of [138, 344]) {
    dufCtx.fillStyle = '#0c0d10';
    dufCtx.fillRect(0, by, 512, 30);
    dashLines(dufCtx, [6, 3], '#464c56', 1.8, [
      [0, by + 5, 512, by + 5],
      [0, by + 25, 512, by + 25],
    ]);
  }
  // Main top zipper track & dark gunmetal teeth
  dufCtx.fillStyle = '#090a0c';
  dufCtx.fillRect(114, 24, 28, 464);
  dufCtx.fillStyle = '#6b727d';
  for (let zy = 32; zy < 480; zy += 6) dufCtx.fillRect(124, zy, 8, 3);
  const duffel = makeTex(dufC, aniso);

  // 10b. Duffel Bump Map (ballistic weave, stitched seams, webbing & zipper teeth)
  const [dufBC, dufBCtx] = makeCanvas(512, 512, '#808080');
  for (let i = 0; i < 512; i += 3) {
    dufBCtx.fillStyle = i % 6 === 0 ? 'rgba(255,255,255,0.11)' : 'rgba(0,0,0,0.11)';
    dufBCtx.fillRect(i, 0, 1, 512);
    dufBCtx.fillRect(0, i, 512, 1);
  }
  dufBCtx.fillStyle = '#9e9e9e';
  dufBCtx.fillRect(202, 114, 108, 284);
  dufBCtx.strokeStyle = '#383838';
  dufBCtx.lineWidth = 5;
  dufBCtx.strokeRect(202, 114, 108, 284);
  dufBCtx.fillStyle = '#b8b8b8';
  for (const by of [138, 344]) dufBCtx.fillRect(0, by, 512, 30);
  dufBCtx.fillStyle = '#d2d2d2';
  for (let zy = 32; zy < 480; zy += 6) dufBCtx.fillRect(123, zy, 10, 3);
  const duffelBump = bump(dufBC);

  // 10c. Stitched Pebbled Leather Belt Texture
  const [beltC, beltCtx] = makeCanvas(256, 64, '#1b1613');
  for (let i = 0; i < 900; i++) {
    beltCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.14)';
    beltCtx.fillRect((i * 37) % 256, (i * 19) % 64, 3, 2);
  }
  dashLines(beltCtx, [6, 3], '#5c4632', 2, [[0, 10, 256, 10], [0, 54, 256, 54]]);
  const beltTex = makeTex(beltC, aniso, 2, 1);

  // 11. Backwards Green Cap Back Emblem Texture
  const [capC, capCtx] = makeCanvas(128, 128, '#193d2d');
  capCtx.fillStyle = '#e7e2c8';
  capCtx.fillRect(46, 34, 36, 42);
  capCtx.fillStyle = '#193d2d';
  capCtx.fillRect(54, 42, 20, 26);
  capCtx.fillStyle = '#d9b13b';
  capCtx.fillRect(50, 86, 28, 8);
  const capBack = makeTex(capC, aniso);

  // 12. Cylindrical Wrap Head Texture
  const [headC, headCtx] = makeCanvas(512, 256);
  linGrad(headCtx, 0, 0, 0, 256, [[0, '#784a31'], [0.3, '#88563a'], [0.75, '#804f35'], [1, '#683e28']], 0, 0, 512, 256);

  // Hair base (top, sides, back)
  headCtx.fillStyle = '#171311';
  headCtx.fillRect(0, 0, 512, 66);
  headCtx.fillRect(0, 62, 148, 108);
  headCtx.fillRect(364, 62, 148, 108);

  for (const [start, end] of [[8, 146], [366, 506]]) {
    for (let bx = start; bx < end; bx += 16) {
      headCtx.fillStyle = '#6f432b';
      headCtx.fillRect(bx, 114, 3, 56);
      headCtx.fillStyle = '#0e0b0a';
      headCtx.fillRect(bx + 4, 58, 8, 114);
    }
  }
  headCtx.fillStyle = '#171311';
  headCtx.fillRect(146, 62, 16, 82);
  headCtx.fillRect(350, 62, 16, 82);
  headCtx.fillRect(162, 0, 188, 64);
  headCtx.fillStyle = 'rgba(42, 21, 11, 0.25)';
  headCtx.fillRect(202, 86, 108, 7);

  headCtx.fillStyle = '#15110f';
  for (const [x0, x1, x2, x3] of [[192, 240, 238, 190], [320, 272, 274, 322]]) {
    headCtx.beginPath();
    headCtx.moveTo(x0, 98);
    headCtx.lineTo(x1, 106);
    headCtx.lineTo(x2, 114);
    headCtx.lineTo(x3, 107);
    headCtx.closePath();
    headCtx.fill();
  }

  // Eyes
  for (const ex of [216, 296]) {
    headCtx.fillStyle = '#e5dfd6';
    headCtx.beginPath();
    headCtx.ellipse(ex, 124, 15, 7.5, 0, 0, Math.PI * 2);
    headCtx.fill();

    headCtx.fillStyle = '#241710';
    headCtx.beginPath();
    headCtx.arc(ex, 124, 6.2, 0, Math.PI * 2);
    headCtx.fill();

    headCtx.fillStyle = '#0d0908';
    headCtx.beginPath();
    headCtx.arc(ex, 124, 3.1, 0, Math.PI * 2);
    headCtx.fill();

    headCtx.strokeStyle = '#361e13';
    headCtx.lineWidth = 2.6;
    headCtx.beginPath();
    headCtx.moveTo(ex - 16, 120);
    headCtx.quadraticCurveTo(ex, 113, ex + 16, 120);
    headCtx.stroke();
  }

  // Nose shading & nostrils
  headCtx.fillStyle = 'rgba(54, 28, 16, 0.34)';
  headCtx.fillRect(244, 118, 24, 42);
  headCtx.fillStyle = '#3a1f12';
  headCtx.beginPath();
  headCtx.ellipse(246, 162, 4.5, 3, 0, 0, Math.PI * 2);
  headCtx.ellipse(266, 162, 4.5, 3, 0, 0, Math.PI * 2);
  headCtx.fill();

  // Mustache & goatee
  headCtx.fillStyle = 'rgba(22, 16, 13, 0.65)';
  headCtx.fillRect(228, 174, 56, 7);
  headCtx.fillRect(236, 206, 40, 32);

  // Lips
  headCtx.fillStyle = '#5a3223';
  headCtx.beginPath();
  headCtx.ellipse(256, 190, 20, 5.5, 0, 0, Math.PI * 2);
  headCtx.fill();
  headCtx.strokeStyle = '#321910';
  headCtx.lineWidth = 2;
  headCtx.beginPath();
  headCtx.moveTo(236, 190);
  headCtx.lineTo(276, 190);
  headCtx.stroke();

  const head = makeTex(headC, aniso, 1, 1, true, THREE.ClampToEdgeWrapping);

  // 13. Radial Soft Contact Shadow
  const [shadC, shadCtx] = makeCanvas(128, 128);
  radGrad(shadCtx, 64, 64, 6, 60, [[0, 'rgba(0, 0, 0, 0.58)'], [0.55, 'rgba(0, 0, 0, 0.25)'], [1, 'rgba(0, 0, 0, 0)']], 0, 0, 128, 128);
  const contactShadow = new THREE.CanvasTexture(shadC);
  contactShadow.colorSpace = THREE.SRGBColorSpace;
  contactShadow.needsUpdate = true;

  const set = {
    asphalt,
    concrete,
    grass,
    stucco,
    wood,
    brownTile,
    crate,
    blackDenim,
    pelvisDenim,
    denimBump,
    blackTank,
    abdomenTank,
    teeSleeve,
    sleeveBump,
    chestBump,
    abdomenBump,
    armBump,
    sneakerYellow,
    duffel,
    duffelBump,
    beltTex,
    capBack,
    head,
    contactShadow,
  };
  const all = Object.values(set);
  return { ...set, dispose: () => all.forEach((t) => t.dispose()) };
}
