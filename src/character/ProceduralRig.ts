import * as THREE from 'three';
import { createSilhouetteRimMaterial } from '../shaders/silhouetteRim';

export type ArmActionState = 'normal' | 'push' | 'pull' | 'lever' | 'climb' | 'wade';
export type FootSide = 'left' | 'right';

export interface RigUpdateState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number; // +1 right, -1 left
  grounded: boolean;
  crouching: boolean;
  speedRatio: number; // 0..1
  waterDepth: number; // meters below water surface at feet
  armState: ArmActionState;
  actionTarget?: { x: number; y: number } | null;
  time: number;
  windStrength: number;
  lanternDetached: boolean;
  lanternIntensity: number;
  sampleGroundY: (x: number) => number;
  sampleGroundSlope: (x: number) => number;
  onFootPlanted?: (side: FootSide, footX: number, waterDepth: number) => void;
}

const DOWN = new THREE.Vector3(0, -1, 0);
const TMP_DIR = new THREE.Vector3();
const TMP_A = new THREE.Vector3();
const TMP_B = new THREE.Vector3();
const TMP_C = new THREE.Vector3();

function solveTwoBoneIK(
  root: THREE.Vector3,
  target: THREE.Vector3,
  L1: number,
  L2: number,
  bendDirX: number,
  outJoint: THREE.Vector3,
  outEnd: THREE.Vector3
): void {
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const rawDist = Math.hypot(dx, dy);
  const minDist = Math.abs(L1 - L2) + 0.015;
  const maxDist = L1 + L2 - 0.006;
  const d = THREE.MathUtils.clamp(rawDist, minDist, maxDist);
  const dirX = rawDist > 0.0001 ? dx / rawDist : 0;
  const dirY = rawDist > 0.0001 ? dy / rawDist : -1;

  const cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  // Perpendicular in XY plane chosen so knee bends forward / elbow bends backward
  const perpX = -dirY;
  const perpY = dirX;
  const sign = perpX * bendDirX >= 0 ? 1 : -1;

  outJoint.set(
    root.x + (dirX * cosA + perpX * sign * sinA) * L1,
    root.y + (dirY * cosA + perpY * sign * sinA) * L1,
    root.z
  );
  outEnd.set(
    root.x + dirX * d,
    root.y + dirY * d,
    target.z
  );
}

/** Creates an organic tapered limb oriented along local -Y from (0,0,0) to (0,-length,0). */
function createTaperedLimbGeometry(
  length: number,
  topR: number,
  midR: number,
  bottomR: number,
  radialSegments = 12
): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.006, 0.025),
    new THREE.Vector2(topR * 0.72, 0.012),
    new THREE.Vector2(topR, -length * 0.04),
    new THREE.Vector2(midR * 1.06, -length * 0.34),
    new THREE.Vector2(midR * 0.92, -length * 0.65),
    new THREE.Vector2(bottomR * 1.04, -length * 0.93),
    new THREE.Vector2(bottomR * 0.65, -length * 0.995),
    new THREE.Vector2(0.006, -length - 0.015),
  ];
  const geo = new THREE.LatheGeometry(pts, radialSegments);
  geo.computeVertexNormals();
  return geo;
}

/** Creates a sculpted organic torso/raincoat body shell (zero BoxGeometry). */
function createTorsoGeometry(): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.008, 0.0),
    new THREE.Vector2(0.16, 0.02),
    new THREE.Vector2(0.20, 0.14), // coat hem flare
    new THREE.Vector2(0.165, 0.28),
    new THREE.Vector2(0.145, 0.42), // waist taper
    new THREE.Vector2(0.165, 0.56), // ribcage
    new THREE.Vector2(0.185, 0.67), // shoulders
    new THREE.Vector2(0.125, 0.74), // collar slope
    new THREE.Vector2(0.088, 0.79), // hood collar
    new THREE.Vector2(0.008, 0.80),
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.scale(0.86, 1.0, 1.08); // slightly narrower front-to-back in profile view
  geo.computeVertexNormals();
  return geo;
}

/** Creates an organic hooded silhouette head. */
function createHeadGeometry(): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.008, -0.02),
    new THREE.Vector2(0.075, 0.0),
    new THREE.Vector2(0.095, 0.06),
    new THREE.Vector2(0.118, 0.13), // jawline / lower hood
    new THREE.Vector2(0.128, 0.20), // cranium
    new THREE.Vector2(0.115, 0.27),
    new THREE.Vector2(0.078, 0.32),
    new THREE.Vector2(0.008, 0.34),
  ];
  const geo = new THREE.LatheGeometry(pts, 16);
  geo.scale(1.06, 1.0, 0.94);
  geo.computeVertexNormals();
  return geo;
}

/** Creates a sculpted organic boot/foot. */
function createBootGeometry(): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.005, -0.05),
    new THREE.Vector2(0.048, -0.04),
    new THREE.Vector2(0.055, 0.02),
    new THREE.Vector2(0.046, 0.11),
    new THREE.Vector2(0.036, 0.18),
    new THREE.Vector2(0.005, 0.21),
  ];
  const geo = new THREE.LatheGeometry(pts, 12);
  geo.rotateZ(-Math.PI * 0.5); // orient toe along +X
  geo.scale(1.0, 0.68, 0.85);
  geo.translate(0.05, 0.032, 0);
  geo.computeVertexNormals();
  return geo;
}

interface VerletNode {
  x: number;
  y: number;
  z: number;
  ox: number;
  oy: number;
  oz: number;
  pinned: boolean;
}

export class ProceduralRig {
  public readonly group = new THREE.Group();
  public readonly lanternGroup = new THREE.Group();
  public readonly lanternLight: THREE.PointLight;
  public readonly lanternWorldPos = new THREE.Vector3(2.2, 1.4, 0.2);

  private readonly bodyMat: THREE.ShaderMaterial;
  private readonly coatMat: THREE.ShaderMaterial;
  private readonly lanternCoreMat: THREE.MeshBasicMaterial;
  private readonly lanternHaloMat: THREE.ShaderMaterial;

  // Limb segment lengths (total standing height ~1.72m)
  private readonly thighLen = 0.42;
  private readonly calfLen = 0.42;
  private readonly upperArmLen = 0.30;
  private readonly lowerArmLen = 0.28;

  private readonly torsoMesh: THREE.Mesh;
  private readonly headMesh: THREE.Mesh;
  private readonly hoodBrimMesh: THREE.Mesh;
  private readonly hipMesh: THREE.Mesh;

  private readonly leftUpperLeg: THREE.Mesh;
  private readonly leftLowerLeg: THREE.Mesh;
  private readonly leftBoot: THREE.Mesh;
  private readonly rightUpperLeg: THREE.Mesh;
  private readonly rightLowerLeg: THREE.Mesh;
  private readonly rightBoot: THREE.Mesh;

  private readonly backUpperArm: THREE.Mesh;
  private readonly backLowerArm: THREE.Mesh;
  private readonly frontUpperArm: THREE.Mesh;
  private readonly frontLowerArm: THREE.Mesh;

  // Verlet cloth raincoat (cols x rows grid)
  private readonly clothCols = 5;
  private readonly clothRows = 7;
  private readonly clothNodes: VerletNode[] = [];
  private readonly clothGeo: THREE.BufferGeometry;
  private readonly clothMesh: THREE.Mesh;
  private readonly clothRestH = 0.085;
  private readonly clothRestV = 0.135;
  private readonly clothConstraints: Array<{ a: number; b: number; rest: number; stiff: number }> = [];
  private clothInitialized = false;

  // Animation & stride tracking
  private stridePhase = 0;
  private prevSinL = 0;
  private prevSinR = 0;
  private smoothCrouch = 0;
  private smoothLean = 0;
  private smoothFacing = 1;
  private smoothSpeed = 0;
  private smoothPelvisY = 0.88;
  private smoothActionBlend = 0;
  private lanternAngle = 0;
  private lanternAngularVel = 0;
  private prevVx = 0;
  private detachedLanternPos = new THREE.Vector3();
  private wasDetached = false;

  // Preallocated vectors for IK solve
  private readonly hipL = new THREE.Vector3();
  private readonly hipR = new THREE.Vector3();
  private readonly footTargetL = new THREE.Vector3();
  private readonly footTargetR = new THREE.Vector3();
  private readonly kneeL = new THREE.Vector3();
  private readonly kneeR = new THREE.Vector3();
  private readonly footEndL = new THREE.Vector3();
  private readonly footEndR = new THREE.Vector3();

  private readonly shldrBack = new THREE.Vector3();
  private readonly shldrFront = new THREE.Vector3();
  private readonly handTargetBack = new THREE.Vector3();
  private readonly handTargetFront = new THREE.Vector3();
  private readonly elbowBack = new THREE.Vector3();
  private readonly elbowFront = new THREE.Vector3();
  private readonly handEndBack = new THREE.Vector3();
  private readonly handEndFront = new THREE.Vector3();

  constructor() {
    this.group.name = 'Protagonist';

    // Pure deep silhouette with subtle cold slate Fresnel rim highlight (#9EB4C0)
    this.bodyMat = createSilhouetteRimMaterial({
      baseColor: 0x070a0e,
      rimColor: 0xa4bbc8,
      rimStrength: 0.92,
      rimPower: 2.35,
      lanternInfluence: 1.45,
      bottomDarken: 0.12,
      bottomY: 0,
      topY: 1.8,
      wetSheen: 0.25,
    });

    this.coatMat = createSilhouetteRimMaterial({
      baseColor: 0x0a0e13,
      rimColor: 0x9eb4c0,
      rimStrength: 1.05,
      rimPower: 2.1,
      lanternInfluence: 1.55,
      doubleSided: true,
      bottomDarken: 0.22,
      bottomY: 0,
      topY: 1.6,
      wetSheen: 0.35,
    });

    // Pelvis / hip joint cap
    this.hipMesh = new THREE.Mesh(new THREE.SphereGeometry(0.135, 14, 10), this.bodyMat);
    this.hipMesh.scale.set(0.95, 0.78, 1.12);
    this.group.add(this.hipMesh);

    // Sculpted torso / raincoat jacket
    this.torsoMesh = new THREE.Mesh(createTorsoGeometry(), this.coatMat);
    this.group.add(this.torsoMesh);

    // Sculpted hooded head + subtle peaked rain hood visor
    this.headMesh = new THREE.Mesh(createHeadGeometry(), this.bodyMat);
    this.group.add(this.headMesh);

    const brimGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.08, 0.0),
        new THREE.Vector2(0.155, -0.02),
        new THREE.Vector2(0.168, -0.055),
        new THREE.Vector2(0.13, -0.07),
      ],
      14,
      -Math.PI * 0.52,
      Math.PI * 1.04
    );
    brimGeo.rotateZ(-0.22);
    brimGeo.rotateY(Math.PI * 0.5);
    this.hoodBrimMesh = new THREE.Mesh(brimGeo, this.coatMat);
    this.group.add(this.hoodBrimMesh);

    // Sculpted tapered legs
    const thighGeo = createTaperedLimbGeometry(this.thighLen, 0.072, 0.062, 0.048);
    const calfGeo = createTaperedLimbGeometry(this.calfLen, 0.048, 0.045, 0.032);
    const bootGeo = createBootGeometry();

    this.leftUpperLeg = new THREE.Mesh(thighGeo, this.bodyMat);
    this.leftLowerLeg = new THREE.Mesh(calfGeo, this.bodyMat);
    this.leftBoot = new THREE.Mesh(bootGeo, this.bodyMat);
    this.rightUpperLeg = new THREE.Mesh(thighGeo, this.bodyMat);
    this.rightLowerLeg = new THREE.Mesh(calfGeo, this.bodyMat);
    this.rightBoot = new THREE.Mesh(bootGeo, this.bodyMat);

    this.group.add(
      this.leftUpperLeg,
      this.leftLowerLeg,
      this.leftBoot,
      this.rightUpperLeg,
      this.rightLowerLeg,
      this.rightBoot
    );

    // Sculpted tapered arms
    const upperArmGeo = createTaperedLimbGeometry(this.upperArmLen, 0.046, 0.042, 0.034);
    const lowerArmGeo = createTaperedLimbGeometry(this.lowerArmLen, 0.035, 0.030, 0.024);

    this.backUpperArm = new THREE.Mesh(upperArmGeo, this.coatMat);
    this.backLowerArm = new THREE.Mesh(lowerArmGeo, this.coatMat);
    this.frontUpperArm = new THREE.Mesh(upperArmGeo, this.coatMat);
    this.frontLowerArm = new THREE.Mesh(lowerArmGeo, this.coatMat);

    this.group.add(
      this.backUpperArm,
      this.backLowerArm,
      this.frontUpperArm,
      this.frontLowerArm
    );

    // Verlet raincoat cape/tail trailing behind shoulders
    const numNodes = this.clothCols * this.clothRows;
    for (let r = 0; r < this.clothRows; r++) {
      for (let c = 0; c < this.clothCols; c++) {
        this.clothNodes.push({
          x: 0,
          y: 0,
          z: 0,
          ox: 0,
          oy: 0,
          oz: 0,
          pinned: r === 0,
        });
      }
    }

    const idx = (r: number, c: number) => r * this.clothCols + c;
    for (let r = 0; r < this.clothRows; r++) {
      for (let c = 0; c < this.clothCols; c++) {
        if (c < this.clothCols - 1) {
          this.clothConstraints.push({ a: idx(r, c), b: idx(r, c + 1), rest: this.clothRestH, stiff: 0.65 });
        }
        if (r < this.clothRows - 1) {
          const flare = 1.0 + r * 0.035;
          this.clothConstraints.push({ a: idx(r, c), b: idx(r + 1, c), rest: this.clothRestV * flare, stiff: 0.92 });
        }
        // Shear constraints keep the billowing silhouette crisp without collapsing
        if (r < this.clothRows - 1 && c < this.clothCols - 1) {
          const diag = Math.hypot(this.clothRestH, this.clothRestV);
          this.clothConstraints.push({ a: idx(r, c), b: idx(r + 1, c + 1), rest: diag, stiff: 0.35 });
          this.clothConstraints.push({ a: idx(r + 1, c), b: idx(r, c + 1), rest: diag, stiff: 0.35 });
        }
      }
    }

    const positions = new Float32Array(numNodes * 3);
    const indices: number[] = [];
    for (let r = 0; r < this.clothRows - 1; r++) {
      for (let c = 0; c < this.clothCols - 1; c++) {
        const a = idx(r, c);
        const b = idx(r, c + 1);
        const d = idx(r + 1, c);
        const e = idx(r + 1, c + 1);
        indices.push(a, d, b, b, d, e);
      }
    }
    this.clothGeo = new THREE.BufferGeometry();
    this.clothGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.clothGeo.setIndex(indices);
    this.clothMesh = new THREE.Mesh(this.clothGeo, this.coatMat);
    this.clothMesh.frustumCulled = false;
    this.group.add(this.clothMesh);

    // Warm Amber Signal Lantern (#E89B48) — strictly organic LatheGeometry cage
    const lanternCapGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.005, 0.06),
        new THREE.Vector2(0.035, 0.05),
        new THREE.Vector2(0.072, 0.015),
        new THREE.Vector2(0.058, 0.0),
      ],
      12
    );
    const lanternBaseGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.005, -0.21),
        new THREE.Vector2(0.068, -0.205),
        new THREE.Vector2(0.062, -0.175),
        new THREE.Vector2(0.048, -0.165),
      ],
      12
    );
    const cageMat = createSilhouetteRimMaterial({
      baseColor: 0x0b0d10,
      rimColor: 0xe89b48,
      rimStrength: 0.7,
      lanternInfluence: 1.5,
    });
    const cap = new THREE.Mesh(lanternCapGeo, cageMat);
    const base = new THREE.Mesh(lanternBaseGeo, cageMat);
    const bailGeo = new THREE.TorusGeometry(0.042, 0.006, 6, 14, Math.PI);
    const bail = new THREE.Mesh(bailGeo, cageMat);
    bail.position.y = 0.04;

    this.lanternCoreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffb55c).multiplyScalar(1.9), // HDR trigger for subtle bloom
    });
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.044, 12, 10), this.lanternCoreMat);
    core.scale.set(0.95, 1.32, 0.95);
    core.position.y = -0.09;

    // Soft additive amber halo around lantern core
    this.lanternHaloMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xe89b48) },
        uIntensity: { value: 1.0 },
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
        uniform float uIntensity;
        varying vec2 vUv;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float glow = exp(-d * d * 5.2) * (1.0 - smoothstep(0.6, 1.0, d));
          gl_FragColor = vec4(uColor * glow * 0.55 * uIntensity, glow * 0.55 * uIntensity);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.68), this.lanternHaloMat);
    halo.position.y = -0.09;

    // Thin vertical lantern wire guards
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const wire = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0045, 0.0045, 0.175, 5),
        cageMat
      );
      wire.position.set(Math.cos(a) * 0.056, -0.088, Math.sin(a) * 0.056);
      this.lanternGroup.add(wire);
    }

    this.lanternGroup.add(cap, base, bail, core, halo);

    this.lanternLight = new THREE.PointLight(0xe89b48, 4.6, 10.5, 1.85);
    this.lanternLight.position.set(0, -0.09, 0.15);
    this.lanternGroup.add(this.lanternLight);

    this.group.add(this.lanternGroup);
  }

  public reset(x: number, y: number): void {
    this.stridePhase = 0;
    this.prevSinL = 0;
    this.prevSinR = 0;
    this.smoothPelvisY = y + 0.86;
    this.smoothCrouch = 0;
    this.smoothLean = 0;
    this.lanternAngle = 0;
    this.lanternAngularVel = 0;
    this.prevVx = 0;
    this.wasDetached = false;
    this.clothInitialized = false;
    this.initCloth(x, y + 1.42, 1);
  }

  private initCloth(anchorX: number, anchorY: number, facing: number): void {
    for (let r = 0; r < this.clothRows; r++) {
      for (let c = 0; c < this.clothCols; c++) {
        const node = this.clothNodes[r * this.clothCols + c];
        const zOff = (c / (this.clothCols - 1) - 0.5) * 0.34;
        const x = anchorX - facing * (0.14 + r * 0.032);
        const y = anchorY - r * this.clothRestV;
        node.x = node.ox = x;
        node.y = node.oy = y;
        node.z = node.oz = zOff;
      }
    }
    this.clothInitialized = true;
  }

  private orientSegment(mesh: THREE.Mesh, start: THREE.Vector3, end: THREE.Vector3, restLen: number): void {
    mesh.position.copy(start);
    TMP_DIR.subVectors(end, start);
    const len = TMP_DIR.length();
    if (len > 0.0001) {
      TMP_DIR.divideScalar(len);
      mesh.quaternion.setFromUnitVectors(DOWN, TMP_DIR);
      mesh.scale.set(1, len / restLen, 1);
    }
  }

  public update(dt: number, state: RigUpdateState): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const facing = state.facing >= 0 ? 1 : -1;
    const dampFast = 1 - Math.exp(-safeDt * 12);
    const dampMed = 1 - Math.exp(-safeDt * 8);

    this.smoothFacing += (facing - this.smoothFacing) * (1 - Math.exp(-safeDt * 14));
    const crouchTarget = state.crouching ? 1 : 0;
    this.smoothCrouch += (crouchTarget - this.smoothCrouch) * dampFast;
    this.smoothSpeed += (state.speedRatio - this.smoothSpeed) * dampMed;

    // Subtle acceleration torso lean
    const accel = (state.vx - this.prevVx) / safeDt;
    this.prevVx = state.vx;
    let targetLean = THREE.MathUtils.clamp(state.vx * 0.042 + accel * 0.006, -0.34, 0.34);
    targetLean += this.smoothCrouch * 0.36 * facing;
    if (state.armState === 'push') targetLean = 0.28 * facing;
    else if (state.armState === 'pull') targetLean = -0.22 * facing;
    this.smoothLean += (targetLean - this.smoothLean) * dampMed;

    // Advance stride phase proportionally to actual ground velocity (zero foot-sliding!)
    const horizSpeed = Math.abs(state.vx);
    const moving = horizSpeed > 0.14 && state.grounded;
    if (moving) {
      const strideFreq = THREE.MathUtils.lerp(2.75, 2.05, this.smoothSpeed);
      this.stridePhase += horizSpeed * strideFreq * safeDt;
    }

    // Detect IK foot-plant crossings for audio + ripple coupling
    const sinL = Math.sin(this.stridePhase);
    const sinR = Math.sin(this.stridePhase + Math.PI);
    if (moving && state.onFootPlanted) {
      // Foot strikes forward at peak downward arc crossing
      if (this.prevSinL < 0 && sinL >= 0) {
        state.onFootPlanted('left', state.x + facing * 0.16, state.waterDepth);
      }
      if (this.prevSinR < 0 && sinR >= 0) {
        state.onFootPlanted('right', state.x + facing * 0.16, state.waterDepth);
      }
    }
    this.prevSinL = sinL;
    this.prevSinR = sinR;

    // Pelvis height, stride bob & idle breathing
    const breath = Math.sin(state.time * 1.9) * 0.016;
    const strideBob = moving ? Math.abs(Math.cos(this.stridePhase)) * 0.048 * Math.min(1, horizSpeed / 3.0) : 0;
    const standHipOffset = 0.80 - this.smoothCrouch * 0.31;
    const targetPelvisY = state.y + standHipOffset + strideBob * 0.85 + breath * 0.4;
    this.smoothPelvisY += (targetPelvisY - this.smoothPelvisY) * (1 - Math.exp(-safeDt * 18));

    const pelvisX = state.x;
    const pelvisY = this.smoothPelvisY;
    this.hipMesh.position.set(pelvisX, pelvisY, 0);

    // Torso anchored at pelvis, leans proportionally to motion
    const torsoBaseX = pelvisX;
    const torsoBaseY = pelvisY - 0.12;
    this.torsoMesh.position.set(torsoBaseX, torsoBaseY, 0);
    this.torsoMesh.rotation.set(0, 0, -this.smoothLean);
    this.torsoMesh.scale.set(1, 1 - this.smoothCrouch * 0.08, 1);

    // Spine top (neck / shoulder center)
    const torsoLen = 0.66 * (1 - this.smoothCrouch * 0.08);
    const neckX = torsoBaseX + Math.sin(this.smoothLean) * torsoLen;
    const neckY = torsoBaseY + Math.cos(this.smoothLean) * torsoLen;

    // Head with subtle bob & forward glance
    const headPitch = -this.smoothLean * 0.55 + breath * 0.8;
    this.headMesh.position.set(neckX + facing * 0.025, neckY + 0.03 + breath * 0.4, 0);
    this.headMesh.rotation.set(0, facing < 0 ? Math.PI : 0, headPitch * facing);

    this.hoodBrimMesh.position.set(neckX + facing * 0.025, neckY + 0.25 + breath * 0.4, 0);
    this.hoodBrimMesh.rotation.set(0, facing < 0 ? Math.PI : 0, headPitch * facing * 0.8);

    // --- 2-BONE ANALYTICAL IK: LEGS ---
    this.hipL.set(pelvisX, pelvisY - 0.03, -0.095);
    this.hipR.set(pelvisX, pelvisY - 0.03, 0.095);

    const strideAmp = THREE.MathUtils.clamp(horizSpeed * 0.11, 0.0, 0.46) * (state.crouching ? 0.68 : 1.0);
    const liftAmp = THREE.MathUtils.clamp(horizSpeed * 0.068, 0.0, 0.26) * (state.waterDepth > 0.2 ? 1.25 : 1.0);

    if (!state.grounded) {
      // Airborne tuck pose
      const rise = THREE.MathUtils.clamp(state.vy * 0.022, -0.15, 0.15);
      this.footTargetL.set(state.x + facing * 0.22, state.y + 0.18 + rise, -0.095);
      this.footTargetR.set(state.x - facing * 0.18, state.y + 0.06 - rise * 0.4, 0.095);
    } else if (moving) {
      const fLx = state.x + Math.cos(this.stridePhase) * strideAmp * facing;
      const fRx = state.x + Math.cos(this.stridePhase + Math.PI) * strideAmp * facing;
      const liftL = Math.max(0, Math.sin(this.stridePhase)) * liftAmp;
      const liftR = Math.max(0, Math.sin(this.stridePhase + Math.PI)) * liftAmp;
      this.footTargetL.set(fLx, state.sampleGroundY(fLx) + liftL + 0.02, -0.095);
      this.footTargetR.set(fRx, state.sampleGroundY(fRx) + liftR + 0.02, 0.095);
    } else {
      // Grounded idle stance matching real terrain slope
      const spread = this.smoothCrouch > 0.4 ? 0.21 : 0.11;
      const fLx = state.x - facing * spread;
      const fRx = state.x + facing * spread;
      this.footTargetL.set(fLx, state.sampleGroundY(fLx) + 0.015, -0.095);
      this.footTargetR.set(fRx, state.sampleGroundY(fRx) + 0.015, 0.095);
    }

    solveTwoBoneIK(this.hipL, this.footTargetL, this.thighLen, this.calfLen, facing, this.kneeL, this.footEndL);
    solveTwoBoneIK(this.hipR, this.footTargetR, this.thighLen, this.calfLen, facing, this.kneeR, this.footEndR);

    this.orientSegment(this.leftUpperLeg, this.hipL, this.kneeL, this.thighLen);
    this.orientSegment(this.leftLowerLeg, this.kneeL, this.footEndL, this.calfLen);
    this.orientSegment(this.rightUpperLeg, this.hipR, this.kneeR, this.thighLen);
    this.orientSegment(this.rightLowerLeg, this.kneeR, this.footEndR, this.calfLen);

    // Boots conform to terrain slope when planted
    this.leftBoot.position.copy(this.footEndL);
    this.rightBoot.position.copy(this.footEndR);
    const slopeL = state.grounded ? state.sampleGroundSlope(this.footEndL.x) : -0.18 * facing;
    const slopeR = state.grounded ? state.sampleGroundSlope(this.footEndR.x) : -0.1 * facing;
    this.leftBoot.rotation.set(0, facing < 0 ? Math.PI : 0, slopeL * facing);
    this.rightBoot.rotation.set(0, facing < 0 ? Math.PI : 0, slopeR * facing);

    // --- 2-BONE ANALYTICAL IK: ARMS ---
    this.shldrBack.set(neckX - facing * 0.03, neckY - 0.06, -0.165);
    this.shldrFront.set(neckX + facing * 0.02, neckY - 0.06, 0.165);

    const armSwing = moving ? Math.cos(this.stridePhase) * 0.24 * this.smoothSpeed : Math.sin(state.time * 1.4) * 0.03;
    const wadeRaise = THREE.MathUtils.clamp((state.waterDepth - 0.22) * 0.65, 0, 0.48);

    // Default walking/idle hand targets
    TMP_A.set(this.shldrBack.x - facing * (0.04 + armSwing), this.shldrBack.y - 0.44 + wadeRaise * 0.65 + Math.abs(armSwing) * 0.15, -0.165);
    TMP_B.set(this.shldrFront.x + facing * (0.28 + Math.sin(state.time * 1.7) * 0.02), this.shldrFront.y - 0.26 + wadeRaise + breath * 0.4, 0.165);

    const isSpecial = state.armState !== 'normal' && state.armState !== 'wade';
    this.smoothActionBlend += ((isSpecial ? 1 : 0) - this.smoothActionBlend) * (1 - Math.exp(-safeDt * 10));

    if (state.actionTarget && (state.armState === 'push' || state.armState === 'pull')) {
      TMP_C.set(state.actionTarget.x, state.actionTarget.y + 0.05, -0.14);
      TMP_A.lerp(TMP_C, this.smoothActionBlend);
      TMP_C.set(state.actionTarget.x, state.actionTarget.y - 0.02, 0.14);
      TMP_B.lerp(TMP_C, this.smoothActionBlend);
    } else if (state.actionTarget && state.armState === 'lever') {
      TMP_C.set(state.actionTarget.x, state.actionTarget.y, 0.165);
      TMP_B.lerp(TMP_C, this.smoothActionBlend);
    } else if (state.armState === 'climb' && state.actionTarget) {
      const climbWave = Math.sin(state.time * 9.0) * 0.12;
      TMP_A.set(state.actionTarget.x, state.actionTarget.y + climbWave, -0.16);
      TMP_B.set(state.actionTarget.x, state.actionTarget.y - climbWave, 0.16);
    }

    this.handTargetBack.copy(TMP_A);
    this.handTargetFront.copy(TMP_B);

    solveTwoBoneIK(this.shldrBack, this.handTargetBack, this.upperArmLen, this.lowerArmLen, -facing, this.elbowBack, this.handEndBack);
    solveTwoBoneIK(this.shldrFront, this.handTargetFront, this.upperArmLen, this.lowerArmLen, -facing, this.elbowFront, this.handEndFront);

    this.orientSegment(this.backUpperArm, this.shldrBack, this.elbowBack, this.upperArmLen);
    this.orientSegment(this.backLowerArm, this.elbowBack, this.handEndBack, this.lowerArmLen);
    this.orientSegment(this.frontUpperArm, this.shldrFront, this.elbowFront, this.upperArmLen);
    this.orientSegment(this.frontLowerArm, this.elbowFront, this.handEndFront, this.lowerArmLen);

    // --- PENDULUM-SWAY SIGNAL LANTERN (detachable in Ending B) ---
    const flicker = 0.90 + 0.07 * Math.sin(state.time * 7.3) + 0.04 * Math.sin(state.time * 19.1);
    const lInt = state.lanternIntensity * flicker;
    this.lanternLight.intensity = 4.6 * lInt;
    this.lanternHaloMat.uniforms.uIntensity.value = lInt;
    this.lanternCoreMat.color.setHex(0xffb55c).multiplyScalar(1.85 * Math.max(0.15, lInt));

    if (state.lanternDetached) {
      if (!this.wasDetached) {
        this.detachedLanternPos.copy(this.lanternGroup.position);
        this.wasDetached = true;
      }
      // Gently float on water surface and drift slightly outward
      this.detachedLanternPos.x += safeDt * 0.22;
      this.detachedLanternPos.y = THREE.MathUtils.lerp(
        this.detachedLanternPos.y,
        0.09 + Math.sin(state.time * 1.9) * 0.025,
        1 - Math.exp(-safeDt * 2.5)
      );
      this.lanternGroup.position.copy(this.detachedLanternPos);
      this.lanternGroup.rotation.z = Math.sin(state.time * 1.3) * 0.14;
      this.lanternWorldPos.set(this.detachedLanternPos.x, 0.05, this.detachedLanternPos.z);
    } else {
      this.wasDetached = false;
      // Pendulum angular spring driven by acceleration + wind
      const targetForce = -accel * 0.085 - Math.sin(state.time * 2.6) * state.windStrength * 0.65;
      const spring = -this.lanternAngle * 24.0 - this.lanternAngularVel * 4.4 + targetForce;
      this.lanternAngularVel += spring * safeDt;
      this.lanternAngle = THREE.MathUtils.clamp(this.lanternAngle + this.lanternAngularVel * safeDt, -0.75, 0.75);

      this.lanternGroup.position.set(this.handEndFront.x, this.handEndFront.y - 0.01, this.handEndFront.z + 0.05);
      this.lanternGroup.rotation.set(0, 0, this.lanternAngle);
      this.lanternWorldPos.set(
        this.lanternGroup.position.x + Math.sin(this.lanternAngle) * 0.09,
        this.lanternGroup.position.y - Math.cos(this.lanternAngle) * 0.09,
        this.lanternGroup.position.z
      );
    }

    // --- VERLET RAINCOAT PHYSICS ---
    this.updateVerletCloth(safeDt, neckX, neckY - 0.02, facing, state);
  }

  private updateVerletCloth(
    dt: number,
    shoulderX: number,
    shoulderY: number,
    facing: number,
    state: RigUpdateState
  ): void {
    if (!this.clothInitialized) {
      this.initCloth(shoulderX, shoulderY, facing);
    }

    const dt2 = dt * dt;
    const gravity = -9.5;
    const windBase = -0.85 * state.windStrength - state.vx * 0.48;
    const damping = 0.945;

    for (let r = 0; r < this.clothRows; r++) {
      for (let c = 0; c < this.clothCols; c++) {
        const i = r * this.clothCols + c;
        const n = this.clothNodes[i];
        const frac = c / (this.clothCols - 1) - 0.5;
        if (r === 0) {
          // Pin top collar arc firmly to back of shoulders
          n.x = n.ox = shoulderX - facing * 0.11;
          n.y = n.oy = shoulderY - Math.abs(frac) * 0.04;
          n.z = n.oz = frac * 0.34;
          continue;
        }

        const vx = (n.x - n.ox) * damping;
        const vy = (n.y - n.oy) * damping;
        const vz = (n.z - n.oz) * damping;
        n.ox = n.x;
        n.oy = n.y;
        n.oz = n.z;

        const gust =
          Math.sin(state.time * 4.2 + r * 0.7 + c * 0.9) * 1.6 +
          Math.cos(state.time * 7.5 + r * 1.1) * 0.9;
        const rowWeight = r / (this.clothRows - 1);
        const ax = (windBase + gust * state.windStrength * 0.65) * (0.4 + rowWeight * 1.45);
        // Subtle water buoyancy keeps coat hem trailing across flooded Zone 4 surface
        let ay = gravity;
        if (n.y < 0.04 && state.waterDepth > 0.1) {
          ay = 1.8;
        }
        const az = Math.sin(state.time * 3.1 + c * 1.2 + r * 0.5) * 0.45 * rowWeight;

        n.x += vx + ax * dt2;
        n.y += vy + ay * dt2;
        n.z += vz + az * dt2;
      }
    }

    // Distance constraint relaxation (4 iterations for smooth silhouette flow)
    for (let iter = 0; iter < 4; iter++) {
      for (const con of this.clothConstraints) {
        const a = this.clothNodes[con.a];
        const b = this.clothNodes[con.b];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 0.0001) continue;
        const diff = ((dist - con.rest) / dist) * con.stiff;
        const ox = dx * diff;
        const oy = dy * diff;
        const oz = dz * diff;
        if (!a.pinned && !b.pinned) {
          a.x += ox * 0.5;
          a.y += oy * 0.5;
          a.z += oz * 0.5;
          b.x -= ox * 0.5;
          b.y -= oy * 0.5;
          b.z -= oz * 0.5;
        } else if (!b.pinned) {
          b.x -= ox;
          b.y -= oy;
          b.z -= oz;
        } else if (!a.pinned) {
          a.x += ox;
          a.y += oy;
          a.z += oz;
        }
      }

      // Prevent cloth from clipping through terrain or torso front
      for (const n of this.clothNodes) {
        if (n.pinned) continue;
        const gy = state.sampleGroundY(n.x) + 0.05;
        if (n.y < gy) n.y = gy;
        const torsoBackX = shoulderX - facing * 0.09;
        if (facing > 0 && n.x > torsoBackX) n.x = torsoBackX;
        if (facing < 0 && n.x < torsoBackX) n.x = torsoBackX;
      }
    }

    // Write vertex positions & recompute smooth normals for rim highlight folds
    const pos = this.clothGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < this.clothNodes.length; i++) {
      const n = this.clothNodes[i];
      pos.setXYZ(i, n.x, n.y, n.z);
    }
    pos.needsUpdate = true;
    this.clothGeo.computeVertexNormals();
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    this.lanternCoreMat.dispose();
    this.lanternHaloMat.dispose();
  }
}
