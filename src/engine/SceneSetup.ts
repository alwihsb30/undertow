import * as THREE from 'three';

export interface CameraTargetState {
  playerX: number;
  playerY: number;
  playerVx: number;
  isWading: boolean;
  isTitle: boolean;
  ending: 'none' | 'silence' | 'undertow';
  shakeX: number;
  shakeY: number;
}

const SKY_VERTEX = /* glsl */ `
  varying vec3 vLocalPos;
  void main() {
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uTopColor;
  uniform vec3 uMidColor;
  uniform vec3 uHorizonColor;
  uniform float uLightning;
  uniform float uTime;

  varying vec3 vLocalPos;

  float hash(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 41.2);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vec3 dir = normalize(vLocalPos);
    float h = clamp(dir.y * 1.4 + 0.14, 0.0, 1.0);
    vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.36, h));
    col = mix(col, uTopColor, smoothstep(0.32, 0.92, h));

    // Drifting storm cloud bands
    float cloud = noise(vec2(dir.x * 5.0 + uTime * 0.025, dir.y * 8.5 + 1.2));
    float cloud2 = noise(vec2(dir.x * 11.0 - uTime * 0.04, dir.y * 14.0));
    float bands = smoothstep(0.3, 0.85, cloud * 0.65 + cloud2 * 0.35);
    col += vec3(0.045, 0.06, 0.075) * bands * (1.0 - h * 0.55);

    // Subtle lightning glow across cloud layer
    float flash = uLightning * (0.35 + 0.65 * bands) * smoothstep(0.0, 0.6, h + 0.2);
    col += vec3(0.55, 0.68, 0.78) * flash;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class SceneSetup {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly cameraTarget = new THREE.Vector3(2.8, 1.9, 0.0);
  public readonly fog: THREE.FogExp2;
  public readonly skyMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  public readonly keyLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly lightningLight: THREE.DirectionalLight;

  // Color presets for mood & Ending A dawn transition
  private readonly stormFogColor = new THREE.Color(0x3a4a57);
  private readonly hallFogColor = new THREE.Color(0x28343d);
  private readonly dawnFogColor = new THREE.Color(0x7c97aa);
  private readonly activeFogColor = new THREE.Color(0x3a4a57);

  private readonly stormTop = new THREE.Color(0x0b0f14);
  private readonly stormMid = new THREE.Color(0x1f2b36);
  private readonly stormHorizon = new THREE.Color(0x4b5d6c);
  private readonly dawnTop = new THREE.Color(0x324658);
  private readonly dawnMid = new THREE.Color(0x6b869a);
  private readonly dawnHorizon = new THREE.Color(0xbed1dd);

  private readonly desiredCamPos = new THREE.Vector3(2.8, 2.35, 16.0);
  private readonly desiredLookAt = new THREE.Vector3(2.8, 1.85, 0.0);
  private smoothLookAhead = 1.6;
  private width: number;
  private height: number;

  constructor(container: HTMLElement) {
    this.width = Math.max(1, container.clientWidth);
    this.height = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(this.width, this.height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = false;
    this.renderer.setClearColor(0x07090c, 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07090c);
    this.fog = new THREE.FogExp2(0x3a4a57, 0.0175);
    this.scene.fog = this.fog;

    // Telephoto 2.5D film-plate framing (32 deg narrow FOV)
    this.camera = new THREE.PerspectiveCamera(32, this.width / this.height, 0.25, 260);
    this.camera.position.copy(this.desiredCamPos);
    this.camera.lookAt(this.desiredLookAt);

    // Procedural storm-to-dawn sky dome
    const skyGeo = new THREE.SphereGeometry(200, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTopColor: { value: this.stormTop.clone() },
        uMidColor: { value: this.stormMid.clone() },
        uHorizonColor: { value: this.stormHorizon.clone() },
        uLightning: { value: 0.0 },
        uTime: { value: 0.0 },
      },
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);

    // Atmospheric desaturated lighting rig
    this.hemiLight = new THREE.HemisphereLight(0x88a2b4, 0x0d1217, 0.72);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xaac0cc, 0.65);
    this.keyLight.position.set(-18, 28, -14);
    this.scene.add(this.keyLight);

    this.lightningLight = new THREE.DirectionalLight(0xc2d8ea, 0.0);
    this.lightningLight.position.set(10, 30, -35);
    this.scene.add(this.lightningLight);
  }

  public getSize(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  public resize(container: HTMLElement): void {
    this.width = Math.max(1, container.clientWidth);
    this.height = Math.max(1, container.clientHeight);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(this.width, this.height);
  }

  public snapCamera(playerX: number, playerY: number): void {
    this.smoothLookAhead = 1.8;
    this.desiredCamPos.set(playerX + 1.8, playerY + 2.35, 16.5);
    this.desiredLookAt.set(playerX + 1.8, playerY + 1.8, 0);
    this.camera.position.copy(this.desiredCamPos);
    this.cameraTarget.copy(this.desiredLookAt);
    this.camera.lookAt(this.cameraTarget);
  }

  public updateCamera(dt: number, state: CameraTargetState): void {
    // Keep sky dome centered on camera horizontally so horizon never clips
    this.skyMesh.position.set(this.camera.position.x, -4, this.camera.position.z - 20);

    // Velocity-driven look-ahead for cinematic leading space
    let targetAhead = 2.1;
    if (state.isTitle) {
      targetAhead = 3.2;
    } else if (state.ending === 'silence') {
      targetAhead = 1.4;
    } else if (state.ending === 'undertow') {
      targetAhead = 2.8;
    } else if (Math.abs(state.playerVx) > 0.25) {
      targetAhead = Math.sign(state.playerVx) * Math.min(3.6, 1.8 + Math.abs(state.playerVx) * 0.32);
    }
    this.smoothLookAhead += (targetAhead - this.smoothLookAhead) * (1.0 - Math.exp(-dt * 2.2));

    // Distance pullback in Zone 4 (submerged crossing) & endings for monumental scale
    let targetZ = 16.8;
    let targetCamY = state.playerY + 2.3;
    let targetLookY = state.playerY + 1.75;
    let targetX = state.playerX + this.smoothLookAhead;

    if (state.isTitle) {
      targetX = state.playerX + 3.4;
      targetCamY = 2.35;
      targetLookY = 2.05;
      targetZ = 17.8;
    } else if (state.ending === 'silence') {
      targetX = state.playerX + 1.2;
      targetCamY = 3.1;
      targetLookY = 2.65;
      targetZ = 22.8;
    } else if (state.ending === 'undertow') {
      targetX = Math.max(state.playerX + 2.0, 183.8);
      targetCamY = 2.85;
      targetLookY = 0.85;
      targetZ = 29.5;
    } else if (state.playerX > 120 && state.playerX < 160) {
      // Smooth ultra-wide pull-back across the flooded crossing
      const t = Math.sin(Math.min(1, Math.max(0, (state.playerX - 120) / 40)) * Math.PI);
      targetZ = 16.8 + t * 8.4;
      targetCamY = Math.max(state.playerY, -0.25) + 2.7 + t * 1.45;
      targetLookY = Math.max(state.playerY, -0.3) + 2.05 + t * 1.05;
    } else if (state.playerX >= 160) {
      const pierT = Math.min(1, (state.playerX - 160) / 22);
      targetZ = 17.6 + pierT * 4.5;
      targetCamY = Math.max(state.playerY, -0.1) + 2.55 + pierT * 0.4;
      targetLookY = Math.max(state.playerY, -0.25) + 1.75;
    } else if (state.playerX > 82 && state.playerX < 121) {
      // Acoustic Hall: framed lower and tighter to emphasize towering brutalist arches
      targetZ = 17.6;
      targetCamY = state.playerY + 2.45;
      targetLookY = state.playerY + 2.15;
    }

    // Clamp left boundary so camera never reveals empty world start
    targetX = Math.max(targetX, 4.6);

    const damp = 1.0 - Math.exp(-dt * (state.ending === 'none' ? 3.4 : 1.05));
    this.desiredCamPos.set(targetX, targetCamY, targetZ);
    this.desiredLookAt.set(targetX, targetLookY, 0.0);

    this.camera.position.lerp(this.desiredCamPos, damp);
    this.cameraTarget.lerp(this.desiredLookAt, damp * 1.15);

    this.camera.position.x += state.shakeX;
    this.camera.position.y += state.shakeY;
    this.camera.lookAt(
      this.cameraTarget.x + state.shakeX * 0.4,
      this.cameraTarget.y + state.shakeY * 0.4,
      this.cameraTarget.z
    );
  }

  public updateAtmosphere(
    time: number,
    playerX: number,
    dawnFactor: number,
    lightning: number,
    shockFlash: number
  ): THREE.Color {
    // Subtle indoor darkening in Zone 3 Acoustic Hall
    const inHall = THREE.MathUtils.smoothstep(playerX, 80, 86) * (1.0 - THREE.MathUtils.smoothstep(playerX, 118, 124));
    this.activeFogColor.copy(this.stormFogColor).lerp(this.hallFogColor, inHall * 0.8);
    this.activeFogColor.lerp(this.dawnFogColor, dawnFactor);

    // Lightning sky brighten
    if (lightning > 0.001) {
      this.activeFogColor.offsetHSL(0, -0.02, lightning * 0.14);
    }

    this.fog.color.copy(this.activeFogColor);
    this.fog.density = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(0.0175, 0.021, inHall),
      0.0115,
      dawnFactor
    );

    const su = this.skyMesh.material.uniforms;
    su.uTopColor.value.copy(this.stormTop).lerp(this.dawnTop, dawnFactor);
    su.uMidColor.value.copy(this.stormMid).lerp(this.dawnMid, dawnFactor);
    su.uHorizonColor.value.copy(this.stormHorizon).lerp(this.dawnHorizon, dawnFactor);
    su.uLightning.value = lightning + shockFlash * 0.25;
    su.uTime.value = time;

    this.hemiLight.intensity = THREE.MathUtils.lerp(0.72, 1.38, dawnFactor) + lightning * 0.9;
    this.keyLight.intensity = THREE.MathUtils.lerp(0.65, 1.45, dawnFactor);
    this.lightningLight.intensity = lightning * 3.8;

    return this.activeFogColor;
  }

  public dispose(): void {
    this.skyMesh.geometry.dispose();
    this.skyMesh.material.dispose();
    this.renderer.dispose();
  }
}
