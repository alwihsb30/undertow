import * as THREE from 'three';
import { createSilhouetteRimMaterial } from '../shaders/silhouetteRim';
import {
  createVolumetricConeGeometry,
  createVolumetricLightMaterial,
} from '../shaders/volumetricLight';
import { WATER_Y } from '../shaders/waterReflection';

export const WORLD_MIN_X = -1.2;
export const WORLD_MAX_X = 186.0;
export const SLUICE_GATE_X = 75.5;
export const CRATE_SIZE = 1.32;
export const CRATE_START_X = 59.5;
export const CRATE_MIN_X = 48.0;
export const CRATE_MAX_X = 66.45;

export interface CoverBlock {
  x: number;
  width: number;
  topY: number;
  z: number;
}

export interface PlatformRect {
  left: number;
  right: number;
  topY: number;
  thickness: number;
}

/** Zone 1 brutalist concrete searchlight cover pylons */
export const PYLONS: CoverBlock[] = [
  { x: 11.5, width: 2.55, topY: 1.48, z: -0.78 },
  { x: 22.0, width: 2.65, topY: 1.48, z: -0.78 },
  { x: 32.8, width: 2.65, topY: 1.48, z: -0.78 },
];

/** Zone 2 upper maintenance catwalk */
export const CATWALK: PlatformRect = {
  left: 67.2,
  right: 74.8,
  topY: 2.65,
  thickness: 0.34,
};

/** Zone 3 reinforced acoustic baffle shields */
export const BAFFLES: CoverBlock[] = [
  { x: 88.5, width: 2.85, topY: 1.56, z: -0.82 },
  { x: 97.5, width: 2.85, topY: 1.56, z: -0.82 },
  { x: 106.5, width: 2.85, topY: 1.56, z: -0.82 },
  { x: 115.5, width: 2.85, topY: 1.56, z: -0.82 },
];

/** Zone 5 Master Kill-Switch platform + intermediate step + ladder */
export const KILL_PLATFORM: PlatformRect = {
  left: 170.6,
  right: 174.6,
  topY: 2.15,
  thickness: 0.28,
};
export const KILL_STEP: PlatformRect = {
  left: 169.1,
  right: 170.55,
  topY: 1.12,
  thickness: 0.24,
};
export const LADDER_X = 170.55;
export const KILL_SWITCH_X = 173.1;

function smoothBump(x: number, left: number, right: number, fade: number): number {
  const up = THREE.MathUtils.smoothstep(x, left, left + fade);
  const down = 1.0 - THREE.MathUtils.smoothstep(x, right - fade, right);
  return up * down;
}

/**
 * Exact continuous height of the concrete walkway across all 5 seamless zones.
 * WATER_Y = 0.0: dips below 0 automatically create real-time planar reflective puddles,
 * waist-deep Zone 4 wading (-0.92 m), and the Ending B ocean slope (-2.8 m).
 */
export function sampleGroundY(x: number): number {
  let y = 0.08;

  // Shallow puddles (Zones 1, 2, 3)
  y -= smoothBump(x, 3.0, 19.6, 2.1) * 0.135; // puddle 1 (shimmers right on title frame!)
  y -= smoothBump(x, 28.0, 37.8, 2.0) * 0.145; // puddle 2
  y -= smoothBump(x, 45.6, 54.4, 1.9) * 0.125; // Zone 2 puddle
  y -= smoothBump(x, 86.4, 96.4, 2.1) * 0.13; // Hall puddle 1
  y -= smoothBump(x, 107.0, 117.2, 2.1) * 0.13; // Hall puddle 2

  // Zone 4 — The Submerged Crossing (waist-deep basin x = 123..158)
  if (x >= 121.0 && x <= 159.0) {
    const enter = THREE.MathUtils.smoothstep(x, 122.5, 130.8);
    const exit = 1.0 - THREE.MathUtils.smoothstep(x, 149.2, 157.8);
    const basin = enter * exit;
    y = THREE.MathUtils.lerp(y, -0.92, basin);
  }

  // Zone 5 — Broadcast Pier raised deck (x = 158..176) then gentle slope into deep ocean
  if (x > 155.0) {
    const pierRise = THREE.MathUtils.smoothstep(x, 155.0, 158.5);
    const pierBase = THREE.MathUtils.lerp(0.08, 0.18, pierRise);
    if (x <= 176.2) {
      y = pierBase - smoothBump(x, 161.2, 167.2, 1.6) * 0.215;
    } else {
      const slopeT = THREE.MathUtils.clamp((x - 176.2) / 11.8, 0, 1.35);
      y = 0.18 - slopeT * 2.45;
    }
  }

  return y;
}

export function sampleGroundSlope(x: number): number {
  const dx = 0.12;
  const dy = sampleGroundY(x + dx) - sampleGroundY(x - dx);
  return Math.atan2(dy, dx * 2);
}

export function sampleWaterDepth(x: number, feetY?: number): number {
  const surface = feetY !== undefined ? feetY : sampleGroundY(x);
  return Math.max(0, WATER_Y - surface);
}

/** Smooth indoor concrete roof attenuation factor for Zone 3 (used for audio rain muffling). */
export function sampleRoofFactor(x: number): number {
  return smoothBump(x, 81.2, 121.8, 2.2);
}

interface HangingCable {
  points: Array<{ x: number; y: number; ox: number; oy: number; pinned: boolean }>;
  restLen: number;
  line: THREE.Line;
  lampMesh?: THREE.Object3D;
  lampBeamMat?: THREE.ShaderMaterial;
  baseIntensity?: number;
  flickerSeed?: number;
}

interface SplashInstance {
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
  maxScale: number;
}

export class LevelBuilder {
  public readonly group = new THREE.Group();
  public readonly frostWindowMat: THREE.MeshBasicMaterial;
  public readonly frostGroup = new THREE.Group();
  public readonly monolithMat: THREE.ShaderMaterial;
  public readonly spireBeaconMat: THREE.MeshBasicMaterial;
  public readonly spireBeamMat: THREE.ShaderMaterial;
  public readonly beaconMats: THREE.MeshBasicMaterial[] = [];
  public readonly hangingBeamMats: THREE.ShaderMaterial[] = [];

  private readonly rainMesh: THREE.InstancedMesh;
  private readonly rainCount = 1400;
  private readonly rainData: Float32Array;
  private readonly rainMat: THREE.MeshBasicMaterial;

  private readonly splashMesh: THREE.InstancedMesh;
  private readonly splashCount = 80;
  private readonly splashes: SplashInstance[] = [];

  private readonly reedMesh: THREE.InstancedMesh;
  private readonly reedCount = 160;
  private readonly reedBases: Array<{ x: number; y: number; z: number; h: number; phase: number }> = [];

  private readonly cables: HangingCable[] = [];
  private readonly dummy = new THREE.Object3D();
  private windowReveal = 0;

  constructor(scene: THREE.Scene) {
    this.group.name = 'WorldGeometry';
    scene.add(this.group);

    const concreteDarkMat = createSilhouetteRimMaterial({
      baseColor: 0x10161d,
      rimColor: 0x8ea6b5,
      rimStrength: 0.42,
      rimPower: 2.8,
      wetSheen: 0.42,
      surfaceNoise: 0.48,
      lanternInfluence: 1.0,
      bottomDarken: 0.35,
      bottomY: -1.0,
      topY: 4.5,
    });

    const pylonMat = createSilhouetteRimMaterial({
      baseColor: 0x141c24,
      rimColor: 0x9eb4c0,
      rimStrength: 0.56,
      rimPower: 2.4,
      wetSheen: 0.38,
      surfaceNoise: 0.52,
      lanternInfluence: 1.15,
      bottomDarken: 0.32,
      bottomY: 0.0,
      topY: 1.65,
    });

    const midMat = createSilhouetteRimMaterial({
      baseColor: 0x18212b,
      rimColor: 0x88a0b0,
      rimStrength: 0.38,
      rimPower: 2.9,
      surfaceNoise: 0.35,
      lanternInfluence: 0.25,
      bottomDarken: 0.45,
      bottomY: 0.0,
      topY: 16.0,
    });

    const farMat = createSilhouetteRimMaterial({
      baseColor: 0x161f28,
      rimColor: 0x7c95a6,
      rimStrength: 0.28,
      rimPower: 3.1,
      fogStrength: 0.88,
      surfaceNoise: 0.2,
      lanternInfluence: 0.0,
      bottomDarken: 0.4,
      bottomY: 0.0,
      topY: 38.0,
    });

    const fgMat = createSilhouetteRimMaterial({
      baseColor: 0x050709,
      rimColor: 0x4f6473,
      rimStrength: 0.18,
      rimPower: 3.5,
      fogStrength: 0.18,
      lanternInfluence: 0.35,
    });

    const steelMat = createSilhouetteRimMaterial({
      baseColor: 0x0d1218,
      rimColor: 0x9eb4c0,
      rimStrength: 0.62,
      rimPower: 2.0,
      wetSheen: 0.55,
      lanternInfluence: 1.0,
    });

    // === 1. CONTINUOUS PLAYABLE CONCRETE CAUSEWAY (x = -12 to 190) ===
    this.buildCausewayMesh(concreteDarkMat, steelMat);

    // === 2. ZONE 1: PYLONS & DISTANT GUARDHOUSE ARCH ===
    for (const p of PYLONS) {
      this.buildBrutalistPylon(p, pylonMat, steelMat);
    }
    this.buildOverhangArch(41.2, 6.2, concreteDarkMat, 3.0);

    // === 3. ZONE 2: CATWALK, CRATE STOP LINE & FROSTED SILHOUETTE WINDOW ===
    this.buildPlatformStructure(CATWALK, pylonMat, steelMat, true);

    // Painted subtle amber caution line indicating crate push target
    const stripeMat = new THREE.MeshBasicMaterial({
      color: 0xe89b48,
      transparent: true,
      opacity: 0.38,
    });
    const targetStripe = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 2.2), stripeMat);
    targetStripe.rotation.x = -Math.PI * 0.5;
    targetStripe.position.set(66.45 + 0.66, 0.088, 0);
    this.group.add(targetStripe);

    const floorStop = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 1.4), steelMat);
    floorStop.position.set(67.18, 0.15, 0);
    this.group.add(floorStop);

    // Frosted midground observation window revealing motionless human silhouettes
    this.frostWindowMat = new THREE.MeshBasicMaterial({
      color: 0x9fb5c2,
      transparent: true,
      opacity: 0.12,
    });
    const windowBack = new THREE.Mesh(new THREE.PlaneGeometry(13.8, 4.6), this.frostWindowMat);
    windowBack.position.set(65.8, 4.15, -6.8);
    this.group.add(windowBack);

    // Steel window mullions & silhouette frame
    const frameTop = new THREE.Mesh(new THREE.BoxGeometry(14.6, 0.55, 0.7), midMat);
    frameTop.position.set(65.8, 6.6, -6.6);
    const frameBot = new THREE.Mesh(new THREE.BoxGeometry(14.6, 0.55, 0.7), midMat);
    frameBot.position.set(65.8, 1.75, -6.6);
    this.group.add(frameTop, frameBot);
    for (let i = 0; i <= 5; i++) {
      const mul = new THREE.Mesh(new THREE.BoxGeometry(0.26, 4.8, 0.55), midMat);
      mul.position.set(59.0 + i * 2.72, 4.15, -6.5);
      this.group.add(mul);
    }

    // Motionless organic human silhouettes standing behind the frosted window
    this.frostGroup.position.set(65.8, 2.05, -6.72);
    const observerMat = new THREE.MeshBasicMaterial({
      color: 0x090d11,
      transparent: true,
      opacity: 0.25,
    });
    const obsPositions = [-5.4, -3.9, -2.1, -0.4, 1.2, 2.8, 4.3, 5.5];
    obsPositions.forEach((ox, idx) => {
      const hScale = 0.92 + ((idx * 37) % 10) * 0.015;
      const fig = this.createSimpleSilhouetteFigure(observerMat, hScale);
      fig.position.set(ox, 0, 0);
      this.frostGroup.add(fig);
    });
    this.group.add(this.frostGroup);

    // Concrete sluice gate bulkheads flanking x = 75.5
    const bulkheadL = new THREE.Mesh(new THREE.BoxGeometry(1.4, 8.2, 2.4), concreteDarkMat);
    bulkheadL.position.set(SLUICE_GATE_X, 6.4, -1.8);
    const bulkheadTop = new THREE.Mesh(new THREE.BoxGeometry(1.8, 2.8, 4.8), concreteDarkMat);
    bulkheadTop.position.set(SLUICE_GATE_X, 6.2, 0);
    this.group.add(bulkheadL, bulkheadTop);

    // === 4. ZONE 3: ACOUSTIC HALL (ROOFED COLOSSAL ARCHES & 4 BAFFLES) ===
    this.buildAcousticHall(concreteDarkMat, pylonMat, steelMat);
    for (const b of BAFFLES) {
      this.buildAcousticBaffle(b, pylonMat, steelMat);
    }

    // === 5. ZONE 4 & 5: SUBMERGED CROSSING, PIER, LADDER, KILL PLATFORM & AMBER LIGHTS ===
    this.buildPlatformStructure(KILL_STEP, pylonMat, steelMat, false);
    this.buildPlatformStructure(KILL_PLATFORM, pylonMat, steelMat, true);
    this.buildLadder(LADDER_X, sampleGroundY(LADDER_X), KILL_PLATFORM.topY, steelMat);

    // Broken bollards along Broadcast Pier
    for (const bx of [160.2, 165.4, 174.9, 177.2]) {
      const gy = sampleGroundY(bx);
      const bol = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.68, 10), pylonMat);
      bol.position.set(bx, gy + 0.3, -1.5);
      this.group.add(bol);
    }

    // Dozens of faint submerged warm amber orbs beneath the dark ocean waves
    this.buildSubmergedLights();

    // === 6. MULTI-PLANE PARALLAX ARCHITECTURE (Midground, Far Sea-Walls, Foreground) ===
    this.buildParallaxLayers(midMat, farMat, fgMat);

    // Colossal monolithic acoustic tower/spire revealed in lightning & Zone 4/5
    this.monolithMat = createSilhouetteRimMaterial({
      baseColor: 0x0b1016,
      rimColor: 0xa6bdcb,
      rimStrength: 0.42,
      rimPower: 2.2,
      fogStrength: 0.78,
      lanternInfluence: 0.0,
      surfaceNoise: 0.25,
    });
    this.spireBeaconMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xe89b48).multiplyScalar(1.8),
    });
    this.spireBeamMat = createVolumetricLightMaterial({
      color: 0x8ea6b5,
      opacity: 0.14,
      edgeSoftness: 2.0,
      verticalFade: 1.0,
      noiseStrength: 0.55,
    });
    this.buildColossalSpire();

    // === 7. HANGING VERLET CABLES & FLICKERING INDUSTRIAL LAMPS ===
    this.buildHangingCablesAndLamps(steelMat);

    // === 8. INSTANCED WIND-SWAYING COASTAL REEDS ===
    const reedGeo = new THREE.PlaneGeometry(0.055, 1.0, 1, 3);
    reedGeo.translate(0, 0.5, 0);
    const reedMat = createSilhouetteRimMaterial({
      baseColor: 0x090d11,
      rimColor: 0x7d96a6,
      rimStrength: 0.45,
      doubleSided: true,
      lanternInfluence: 0.65,
    });
    this.reedMesh = new THREE.InstancedMesh(reedGeo, reedMat, this.reedCount);
    this.initReeds();
    this.group.add(this.reedMesh);

    // === 9. GPU-INSTANCED RAIN STREAKS (1,400 across multiple Z-depths) ===
    const rainGeo = new THREE.PlaneGeometry(0.016, 1.05);
    this.rainMat = new THREE.MeshBasicMaterial({
      color: 0x9eb8c8,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.rainMesh = new THREE.InstancedMesh(rainGeo, this.rainMat, this.rainCount);
    this.rainMesh.frustumCulled = false;
    this.rainData = new Float32Array(this.rainCount * 4); // xOffset, y, z, speed
    for (let i = 0; i < this.rainCount; i++) {
      this.rainData[i * 4] = (Math.random() - 0.5) * 44;
      this.rainData[i * 4 + 1] = Math.random() * 18 - 1;
      this.rainData[i * 4 + 2] = -14 + Math.random() * 20;
      this.rainData[i * 4 + 3] = 17 + Math.random() * 11;
    }
    this.group.add(this.rainMesh);

    // === 10. ANIMATED GROUND / WATER SPLASH RINGS ===
    const splashGeo = new THREE.RingGeometry(0.06, 0.11, 14);
    splashGeo.rotateX(-Math.PI * 0.5);
    const splashMat = new THREE.MeshBasicMaterial({
      color: 0x9eb8c8,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.splashMesh = new THREE.InstancedMesh(splashGeo, splashMat, this.splashCount);
    this.splashMesh.frustumCulled = false;
    for (let i = 0; i < this.splashCount; i++) {
      this.splashes.push({
        x: Math.random() * 34 - 17,
        y: 0.08,
        z: (Math.random() - 0.5) * 5,
        age: Math.random() * 0.65,
        life: 0.35 + Math.random() * 0.35,
        maxScale: 0.8 + Math.random() * 1.4,
      });
    }
    this.group.add(this.splashMesh);
  }

  private createSimpleSilhouetteFigure(mat: THREE.Material, scale: number): THREE.Group {
    const g = new THREE.Group();
    const torso = new THREE.Mesh(
      new THREE.LatheGeometry(
        [
          new THREE.Vector2(0.01, 0),
          new THREE.Vector2(0.22, 0.05),
          new THREE.Vector2(0.18, 0.85),
          new THREE.Vector2(0.21, 1.32),
          new THREE.Vector2(0.11, 1.48),
          new THREE.Vector2(0.01, 1.5),
        ],
        12
      ),
      mat
    );
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), mat);
    head.position.y = 1.66;
    head.scale.set(0.95, 1.15, 0.95);
    g.add(torso, head);
    g.scale.setScalar(scale);
    return g;
  }

  private buildCausewayMesh(mat: THREE.Material, steelMat: THREE.Material): void {
    const xMin = -14;
    const xMax = 190;
    const segX = 260;
    const zNear = 2.0;
    const zFar = -2.2;
    const baseBottom = -3.6;

    const positions: number[] = [];
    const indices: number[] = [];

    // Build top ribbon + vertical front apron for grounded 2.5D thickness
    for (let i = 0; i <= segX; i++) {
      const t = i / segX;
      const x = xMin + (xMax - xMin) * t;
      const y = sampleGroundY(x);
      positions.push(x, y, zFar); // 0
      positions.push(x, y, zNear); // 1
      positions.push(x, baseBottom, zNear); // 2
    }

    for (let i = 0; i < segX; i++) {
      const r0 = i * 3;
      const r1 = (i + 1) * 3;
      // Top surface
      indices.push(r0, r0 + 1, r1, r1, r0 + 1, r1 + 1);
      // Front face (facing camera +Z)
      indices.push(r0 + 1, r0 + 2, r1 + 1, r1 + 1, r0 + 2, r1 + 2);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const deck = new THREE.Mesh(geo, mat);
    this.group.add(deck);

    // Subtle concrete edge guardrails & posts along dry rear edge
    for (let x = -4; x <= 175; x += 6.2) {
      if (x > 125 && x < 155) continue; // broken open sea crossing
      const y = sampleGroundY(x);
      if (y < -0.25) continue;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.88, 6), steelMat);
      post.position.set(x, y + 0.44, -1.95);
      this.group.add(post);
      if (x + 6.2 <= 175 && !(x + 6.2 > 125 && x < 155) && sampleGroundY(x + 6.2) > -0.25) {
        const nextY = sampleGroundY(x + 6.2);
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 6.22, 5), steelMat);
        rail.rotation.z = Math.PI * 0.5 + Math.atan2(nextY - y, 6.2);
        rail.position.set(x + 3.1, (y + nextY) * 0.5 + 0.82, -1.95);
        this.group.add(rail);
      }
    }
  }

  private buildBrutalistPylon(p: CoverBlock, mat: THREE.Material, steelMat: THREE.Material): void {
    const gy = sampleGroundY(p.x);
    const h = p.topY - gy + 0.1;
    // Tapered trapezoidal brutalist jersey barrier via ExtrudeGeometry
    const shape = new THREE.Shape();
    const hw = p.width * 0.5;
    shape.moveTo(-hw, 0);
    shape.lineTo(hw, 0);
    shape.lineTo(hw - 0.18, h * 0.82);
    shape.lineTo(hw - 0.28, h);
    shape.lineTo(-hw + 0.28, h);
    shape.lineTo(-hw + 0.18, h * 0.82);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.65, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 2 });
    geo.translate(0, 0, -0.325);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(p.x, gy - 0.08, p.z);
    this.group.add(mesh);

    // Subtle steel anchor bracket + tiny amber reflector strip to denote safe cover
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(p.width * 0.42, 0.035, 0.04),
      new THREE.MeshBasicMaterial({ color: 0xe89b48, transparent: true, opacity: 0.42 })
    );
    strip.position.set(p.x, p.topY - 0.14, p.z + 0.36);
    this.group.add(strip);

    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.16, h * 0.78, 0.72), steelMat);
    rib.position.set(p.x, gy + h * 0.36, p.z);
    this.group.add(rib);
  }

  private buildOverhangArch(x: number, height: number, mat: THREE.Material, width: number): void {
    const roof = new THREE.Mesh(new THREE.BoxGeometry(width, 0.85, 5.2), mat);
    roof.position.set(x, height, -0.2);
    const colBack = new THREE.Mesh(new THREE.BoxGeometry(0.95, height, 1.1), mat);
    colBack.position.set(x - width * 0.4, height * 0.5, -2.0);
    const colBack2 = new THREE.Mesh(new THREE.BoxGeometry(0.95, height, 1.1), mat);
    colBack2.position.set(x + width * 0.4, height * 0.5, -2.0);
    this.group.add(roof, colBack, colBack2);
  }

  private buildPlatformStructure(
    plat: PlatformRect,
    mat: THREE.Material,
    steelMat: THREE.Material,
    railing: boolean
  ): void {
    const w = plat.right - plat.left;
    const cx = (plat.left + plat.right) * 0.5;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(w, plat.thickness, 2.25), mat);
    slab.position.set(cx, plat.topY - plat.thickness * 0.5, -0.15);
    this.group.add(slab);

    // Slim rear steel piers (leaving open walkway under the catwalk!)
    for (const px of [plat.left + 0.35, plat.right - 0.35]) {
      const gy = sampleGroundY(px);
      const h = plat.topY - plat.thickness - gy;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, h, 8), steelMat);
      col.position.set(px, gy + h * 0.5, -1.05);
      this.group.add(col);
    }

    if (railing) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, 0.04), steelMat);
      rail.position.set(cx, plat.topY + 0.92, -1.18);
      this.group.add(rail);
      const steps = Math.max(2, Math.floor(w / 1.8));
      for (let i = 0; i <= steps; i++) {
        const px = plat.left + (w * i) / steps;
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.94, 6), steelMat);
        p.position.set(px, plat.topY + 0.47, -1.18);
        this.group.add(p);
      }
    }
  }

  private buildLadder(x: number, bottomY: number, topY: number, steelMat: THREE.Material): void {
    const h = topY - bottomY + 0.45;
    for (const z of [-0.34, 0.34]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, h, 6), steelMat);
      rail.position.set(x, bottomY + h * 0.5, z);
      this.group.add(rail);
    }
    const rungs = Math.floor((topY - bottomY) / 0.34);
    for (let i = 1; i <= rungs; i++) {
      const ry = bottomY + i * 0.34;
      const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.68, 6), steelMat);
      rung.rotation.x = Math.PI * 0.5;
      rung.position.set(x, ry, 0);
      this.group.add(rung);
    }
  }

  private buildAcousticHall(mat: THREE.Material, pylonMat: THREE.Material, steelMat: THREE.Material): void {
    // Colossal brutalist concrete roof spanning Zone 3 (x = 81.5 .. 121.5)
    const roof = new THREE.Mesh(new THREE.BoxGeometry(40.5, 1.35, 8.2), mat);
    roof.position.set(101.5, 8.05, -1.4);
    this.group.add(roof);

    // Repeating ribbed arches leaving dramatic rear storm-lit openings
    for (let x = 82.0; x <= 121.0; x += 6.5) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.95, 8.2, 1.2), pylonMat);
      rib.position.set(x, 3.8, -4.4);
      const beam = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.9, 8.8), mat);
      beam.position.set(x, 7.15, -1.4);
      const knee = new THREE.Mesh(new THREE.BoxGeometry(0.75, 2.2, 0.95), mat);
      knee.position.set(x, 6.2, -3.7);
      knee.rotation.x = 0.65;
      this.group.add(rib, beam, knee);
    }

    // Back acoustic louvers along bottom wall
    for (let x = 83.5; x <= 119.5; x += 3.0) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.8, 0.45), steelMat);
      slat.position.set(x, 0.9, -4.6);
      this.group.add(slat);
    }
  }

  private buildAcousticBaffle(b: CoverBlock, mat: THREE.Material, steelMat: THREE.Material): void {
    const gy = sampleGroundY(b.x);
    const h = b.topY - gy + 0.08;
    const shape = new THREE.Shape();
    const hw = b.width * 0.5;
    shape.moveTo(-hw, 0);
    shape.lineTo(hw, 0);
    shape.lineTo(hw - 0.12, h);
    shape.lineTo(-hw + 0.12, h);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.78, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 2 });
    geo.translate(0, 0, -0.39);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(b.x, gy - 0.06, b.z);
    this.group.add(mesh);

    // Subtle recessed vertical steel ribs & warm amber shelter pip
    for (const rx of [-0.65, 0.65]) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.14, h * 0.88, 0.86), steelMat);
      rib.position.set(b.x + rx, gy + h * 0.42, b.z);
      this.group.add(rib);
    }
    const pip = new THREE.Mesh(
      new THREE.SphereGeometry(0.055, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xe89b48 })
    );
    pip.position.set(b.x, b.topY - 0.25, b.z + 0.42);
    this.group.add(pip);
  }

  private buildSubmergedLights(): void {
    // Soft underwater glow discs sitting just above WATER_Y so they shine through opaque mirror water
    const orbGeo = new THREE.PlaneGeometry(1.15, 1.15);
    orbGeo.rotateX(-Math.PI * 0.5);
    const orbMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xe89b48) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float core = exp(-d * d * 18.0) * 0.65;
          float halo = exp(-d * d * 4.2) * 0.32;
          float a = (core + halo) * (1.0 - smoothstep(0.65, 1.0, d));
          gl_FragColor = vec4(uColor * a * 1.45, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    for (let i = 0; i < 30; i++) {
      const x = 178.8 + Math.random() * 26.0;
      const z = (Math.random() - 0.5) * 14.0;
      const disc = new THREE.Mesh(orbGeo, orbMat);
      disc.position.set(x, WATER_Y + 0.014, z);
      disc.scale.setScalar(0.55 + Math.random() * 1.35);
      this.group.add(disc);
    }
  }

  private buildParallaxLayers(midMat: THREE.Material, farMat: THREE.Material, fgMat: THREE.Material): void {
    // MIDGROUND (z = -6 to -15): Flooded industrial arches, concrete piers, distant watchtowers
    for (let x = -8; x < 185; x += 14.0) {
      if (x > 56 && x < 76) continue; // clear sightline for frosted observation window
      const h = 7.5 + ((Math.abs(x * 13) % 9) * 1.15);
      const col = new THREE.Mesh(new THREE.BoxGeometry(2.2, h, 2.4), midMat);
      col.position.set(x, h * 0.5 - 0.5, -10.5 - (Math.abs(x) % 5));
      this.group.add(col);
      if (x < 120) {
        const span = new THREE.Mesh(new THREE.BoxGeometry(15.2, 1.35, 1.9), midMat);
        span.position.set(x + 7.0, h - 1.1, -10.8 - (Math.abs(x) % 5));
        this.group.add(span);
      }
    }

    // FAR BACKGROUND (z = -28 to -58): Towering monolithic sea-walls & blinking red beacons
    const wallPositions = [
      { x: -4, w: 18, h: 28, z: -38 },
      { x: 22, w: 22, h: 36, z: -46 },
      { x: 52, w: 16, h: 30, z: -36 },
      { x: 78, w: 24, h: 42, z: -48 },
      { x: 112, w: 20, h: 32, z: -44 },
      { x: 140, w: 14, h: 26, z: -50 },
      { x: 170, w: 18, h: 34, z: -52 },
      { x: 204, w: 26, h: 28, z: -46 },
    ];
    for (const w of wallPositions) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w.w, w.h, 6.0), farMat);
      m.position.set(w.x, w.h * 0.5 - 1.0, w.z);
      this.group.add(m);

      // Blinking muted crimson aviation beacons atop distant sea-walls
      const bMat = new THREE.MeshBasicMaterial({ color: 0xc9342b });
      this.beaconMats.push(bMat);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), bMat);
      beacon.position.set(w.x + w.w * 0.25, w.h - 0.6, w.z + 2.8);
      this.group.add(beacon);
    }

    // FOREGROUND SILHOUETTES (z = +3.2 to +5.6): Dark out-of-focus girders, fence posts, pipes
    for (let x = 3.5; x < 180; x += 17.5) {
      const z = 3.6 + ((x * 7) % 18) * 0.1;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 11.5, 8), fgMat);
      post.position.set(x, 4.2, z);
      post.rotation.z = ((x % 3) - 1) * 0.04;
      this.group.add(post);

      if ((Math.floor(x) % 2) === 0) {
        const crossbar = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 6.0, 6), fgMat);
        crossbar.position.set(x + 2.5, 0.65, z + 0.2);
        crossbar.rotation.z = Math.PI * 0.5;
        this.group.add(crossbar);
      }
    }
  }

  private buildColossalSpire(): void {
    // Towering monolithic spire rising out of the ocean far behind Zone 4 / 5
    const spireGroup = new THREE.Group();
    spireGroup.position.set(148.0, -1.5, -42.0);

    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(2.6, 9.2, 58.0, 8),
      this.monolithMat
    );
    body.position.y = 26.0;
    spireGroup.add(body);

    // Brutalist acoustic dish rings
    for (const ry of [18, 28, 38, 46]) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(6.8 - ry * 0.08, 0.65, 6, 12),
        this.monolithMat
      );
      ring.rotation.x = Math.PI * 0.5;
      ring.position.y = ry;
      spireGroup.add(ring);
    }

    // Warm amber broadcast core atop spire (dies instantly in Ending A)
    const core = new THREE.Mesh(new THREE.SphereGeometry(1.1, 14, 12), this.spireBeaconMat);
    core.position.y = 53.5;
    spireGroup.add(core);

    // Massive subtle downward volumetric cone from spire
    const beam = new THREE.Mesh(
      createVolumetricConeGeometry(1.8, 19.0, 52.0, 24),
      this.spireBeamMat
    );
    beam.position.set(0, 53.5, 2.0);
    beam.rotation.z = 0.24;
    spireGroup.add(beam);

    this.group.add(spireGroup);
  }

  private buildHangingCablesAndLamps(steelMat: THREE.Material): void {
    // Swinging industrial lamps with volumetric cones (including Zone 1 start lamp!)
    const lampSpecs = [
      { x: 2.5, len: 2.4, anchorY: 6.9, color: 0xaec2cf, opacity: 0.24, seed: 1.1 },
      { x: 16.5, len: 2.9, anchorY: 7.4, color: 0x99b1c2, opacity: 0.16, seed: 2.3 },
      { x: 41.2, len: 1.8, anchorY: 5.6, color: 0xb4c8d4, opacity: 0.22, seed: 3.7 },
      { x: 52.0, len: 2.6, anchorY: 7.2, color: 0x99b1c2, opacity: 0.17, seed: 4.5 },
      { x: 65.5, len: 2.4, anchorY: 7.2, color: 0xa8becc, opacity: 0.18, seed: 5.2 },
      // Zone 3 Acoustic Hall swinging overhead lamps
      { x: 85.5, len: 2.2, anchorY: 7.3, color: 0xadc2cf, opacity: 0.25, seed: 6.1 },
      { x: 94.5, len: 2.5, anchorY: 7.3, color: 0xadc2cf, opacity: 0.24, seed: 7.4 },
      { x: 103.5, len: 2.1, anchorY: 7.3, color: 0xadc2cf, opacity: 0.25, seed: 8.8 },
      { x: 112.5, len: 2.4, anchorY: 7.3, color: 0xadc2cf, opacity: 0.24, seed: 9.2 },
      { x: 119.5, len: 2.2, anchorY: 7.3, color: 0xadc2cf, opacity: 0.22, seed: 10.6 },
      // Zone 5 pier lamp
      { x: 163.8, len: 2.7, anchorY: 7.2, color: 0xa3b9c8, opacity: 0.19, seed: 11.9 },
    ];

    const cableMat = new THREE.LineBasicMaterial({ color: 0x1a232c, transparent: true, opacity: 0.85 });

    for (const s of lampSpecs) {
      const segs = 6;
      const pts: HangingCable['points'] = [];
      const arr = new Float32Array((segs + 1) * 3);
      for (let i = 0; i <= segs; i++) {
        const y = s.anchorY - (s.len * i) / segs;
        pts.push({ x: s.x, y, ox: s.x - 0.02 * i, oy: y, pinned: i === 0 });
        arr[i * 3] = s.x;
        arr[i * 3 + 1] = y;
        arr[i * 3 + 2] = -0.35;
      }
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const line = new THREE.Line(lineGeo, cableMat);
      this.group.add(line);

      // Lamp shade hood + volumetric light cone
      const lampObj = new THREE.Group();
      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.22, 12, 1, true), steelMat);
      hood.position.y = -0.05;
      const bulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 8, 6),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(s.color).multiplyScalar(1.6) })
      );
      bulb.position.y = -0.1;

      const beamMat = createVolumetricLightMaterial({
        color: s.color,
        opacity: s.opacity,
        edgeSoftness: 1.9,
        verticalFade: 1.25,
        noiseStrength: 0.65,
      });
      const beam = new THREE.Mesh(createVolumetricConeGeometry(0.16, 2.35, 5.2, 22), beamMat);
      beam.position.y = -0.12;
      lampObj.add(hood, bulb, beam);
      lampObj.position.set(s.x, s.anchorY - s.len, -0.35);
      this.group.add(lampObj);

      this.hangingBeamMats.push(beamMat);
      this.cables.push({
        points: pts,
        restLen: s.len / segs,
        line,
        lampMesh: lampObj,
        lampBeamMat: beamMat,
        baseIntensity: 1.0,
        flickerSeed: s.seed,
      });
    }
  }

  private initReeds(): void {
    let i = 0;
    const clusters = [
      { start: 0, end: 39, count: 42 },
      { start: 43, end: 57, count: 22 },
      { start: 122, end: 130, count: 32 },
      { start: 150, end: 162, count: 36 },
      { start: 164, end: 175, count: 28 },
    ];
    for (const cl of clusters) {
      for (let k = 0; k < cl.count && i < this.reedCount; k++, i++) {
        const x = cl.start + Math.random() * (cl.end - cl.start);
        const y = sampleGroundY(x) - 0.04;
        const z = Math.random() < 0.7 ? -1.85 - Math.random() * 1.1 : 1.72 + Math.random() * 0.55;
        this.reedBases.push({
          x,
          y,
          z,
          h: 0.55 + Math.random() * 0.85,
          phase: Math.random() * Math.PI * 2,
        });
      }
    }
  }

  public triggerWindowReveal(amount = 1.0): void {
    this.windowReveal = Math.max(this.windowReveal, amount);
  }

  public update(
    dt: number,
    time: number,
    cameraX: number,
    rainIntensity: number,
    lightsOnFactor: number,
    shockShake: number
  ): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    // Update frosted Zone 2 window silhouette reveal
    if (this.windowReveal > 0.001) {
      this.windowReveal = Math.max(0.18, this.windowReveal - safeDt * 0.14);
      const flick = 0.88 + 0.12 * Math.sin(time * 21.0) * (this.windowReveal > 0.5 ? 1 : 0.3);
      this.frostWindowMat.opacity = 0.12 + this.windowReveal * 0.62 * flick;
      this.frostGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshBasicMaterial) {
          obj.material.opacity = 0.25 + this.windowReveal * 0.68;
        }
      });
    }

    // Distant aviation beacon blink
    this.beaconMats.forEach((bm, idx) => {
      const pulse = Math.sin(time * 1.4 + idx * 1.7);
      const on = pulse > 0.68 ? 1.0 : 0.18;
      bm.color.setHex(0xc9342b).multiplyScalar((on * 1.4 + 0.15) * lightsOnFactor);
    });

    // Spire acoustic core dimming for Ending A
    this.spireBeaconMat.color.setHex(0xe89b48).multiplyScalar(1.85 * lightsOnFactor);
    this.spireBeamMat.uniforms.uIntensity.value = lightsOnFactor;

    // Swinging Verlet hanging cables & lamps
    const dt2 = safeDt * safeDt;
    for (const c of this.cables) {
      const seed = c.flickerSeed ?? 1;
      const wind = Math.sin(time * 0.95 + seed) * 1.55 + Math.cos(time * 2.1 + seed * 1.7) * 0.8 + shockShake * 18.0 * Math.sin(time * 29);
      for (const p of c.points) {
        if (p.pinned) continue;
        const vx = (p.x - p.ox) * 0.985;
        const vy = (p.y - p.oy) * 0.985;
        p.ox = p.x;
        p.oy = p.y;
        p.x += vx + wind * dt2;
        p.y += vy - 12.0 * dt2;
      }
      for (let iter = 0; iter < 3; iter++) {
        for (let i = 0; i < c.points.length - 1; i++) {
          const a = c.points[i];
          const b = c.points[i + 1];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d = Math.hypot(dx, dy);
          if (d < 0.0001) continue;
          const diff = (d - c.restLen) / d;
          if (a.pinned) {
            b.x -= dx * diff;
            b.y -= dy * diff;
          } else {
            a.x += dx * diff * 0.5;
            a.y += dy * diff * 0.5;
            b.x -= dx * diff * 0.5;
            b.y -= dy * diff * 0.5;
          }
        }
      }
      const posAttr = c.line.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < c.points.length; i++) {
        posAttr.setXYZ(i, c.points[i].x, c.points[i].y, -0.35);
      }
      posAttr.needsUpdate = true;

      if (c.lampMesh && c.lampBeamMat) {
        const last = c.points[c.points.length - 1];
        const prev = c.points[c.points.length - 2];
        c.lampMesh.position.set(last.x, last.y, -0.35);
        c.lampMesh.rotation.z = Math.atan2(last.x - prev.x, prev.y - last.y);
        const flicker = 0.88 + 0.12 * Math.sin(time * 9.5 + seed * 3) * (Math.sin(time * 1.9 + seed) > 0.72 ? 0.35 : 1.0);
        c.lampBeamMat.uniforms.uIntensity.value = flicker * lightsOnFactor;
      }
    }

    // Wind-swaying instanced reeds
    for (let i = 0; i < this.reedBases.length; i++) {
      const rb = this.reedBases[i];
      const sway = Math.sin(time * 1.85 + rb.phase) * 0.14 + Math.sin(time * 4.2 + rb.x * 0.3) * 0.05;
      this.dummy.position.set(rb.x, rb.y, rb.z);
      this.dummy.rotation.set(0, rb.phase, sway + 0.06);
      this.dummy.scale.set(1, rb.h, 1);
      this.dummy.updateMatrix();
      this.reedMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.reedMesh.instanceMatrix.needsUpdate = true;

    // GPU-instanced slanted rain centered around camera X
    const activeRain = Math.floor(this.rainCount * Math.max(0.08, Math.min(1.0, rainIntensity)));
    this.rainMat.opacity = 0.06 + rainIntensity * 0.18;
    const slant = -0.19;
    for (let i = 0; i < this.rainCount; i++) {
      if (i >= activeRain) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.rainMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const base = i * 4;
      let rx = this.rainData[base];
      let ry = this.rainData[base + 1];
      const rz = this.rainData[base + 2];
      const spd = this.rainData[base + 3];

      ry -= spd * safeDt;
      rx += spd * slant * safeDt;
      if (ry < -1.2) {
        ry = 14 + Math.random() * 5;
        rx = (Math.random() - 0.5) * 44;
      }
      this.rainData[base] = rx;
      this.rainData[base + 1] = ry;

      const worldX = cameraX + rx;
      // Hide rain inside the concrete roof of Zone 3 Acoustic Hall
      if (worldX > 81.8 && worldX < 121.2 && ry < 8.4 && rz < 2.2) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
      } else {
        this.dummy.position.set(worldX, ry, rz);
        this.dummy.rotation.set(0, 0, -slant);
        this.dummy.scale.set(1, 0.75 + spd * 0.032, 1);
      }
      this.dummy.updateMatrix();
      this.rainMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.rainMesh.instanceMatrix.needsUpdate = true;

    // Animated ground / water splash rings near camera
    for (let i = 0; i < this.splashCount; i++) {
      const s = this.splashes[i];
      s.age += safeDt;
      if (s.age > s.life) {
        s.age = 0;
        s.life = 0.28 + Math.random() * 0.34;
        const wx = cameraX + (Math.random() - 0.5) * 28;
        s.x = wx;
        s.z = (Math.random() - 0.5) * 3.6;
        const gy = sampleGroundY(wx);
        s.y = Math.max(gy, WATER_Y) + 0.015;
        s.maxScale = 0.7 + Math.random() * 1.45;
      }
      const u = s.age / s.life;
      if (rainIntensity < 0.18 || (s.x > 82 && s.x < 121 && s.z < 2.0)) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
      } else {
        const sc = s.maxScale * (0.25 + u * 2.1);
        this.dummy.position.set(s.x, s.y, s.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(sc, 1, sc);
      }
      this.dummy.updateMatrix();
      this.splashMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.splashMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry.dispose();
      }
    });
    this.frostWindowMat.dispose();
    this.spireBeaconMat.dispose();
    this.rainMat.dispose();
    for (const bm of this.beaconMats) bm.dispose();
  }
}
