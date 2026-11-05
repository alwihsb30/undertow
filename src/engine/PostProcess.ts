import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const FILMIC_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0.0 },
    uChromatic: { value: 0.0 },
    uFade: { value: 0.0 },
    uFadeColor: { value: new THREE.Color(0x07090c) },
    uGrainAmount: { value: 0.018 },
    uVignette: { value: 0.48 },
    uDawnFactor: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uChromatic;
    uniform float uFade;
    uniform vec3 uFadeColor;
    uniform float uGrainAmount;
    uniform float uVignette;
    uniform float uDawnFactor;

    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float radial = length(centered);

      // Pulse-driven radial chromatic aberration (acoustic shockwave / alarm / lightning)
      vec2 caOffset = centered * (0.0005 + uChromatic * 0.018) * (0.4 + radial * 1.6);
      float r = texture2D(tDiffuse, clamp(vUv + caOffset, 0.001, 0.999)).r;
      vec4 base = texture2D(tDiffuse, vUv);
      float b = texture2D(tDiffuse, clamp(vUv - caOffset, 0.001, 0.999)).b;
      vec3 col = vec3(r, base.g, b);

      // Preserve warm amber & muted crimson while desaturating midtones to cold slate
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float warmMask = clamp((col.r - col.b) * 2.6, 0.0, 1.0);
      float desat = mix(0.32, 0.05, warmMask);
      col = mix(col, vec3(luma), desat);

      // Subtle cold-slate shadow grade & silver highlight lift
      vec3 shadowTint = mix(vec3(0.90, 0.96, 1.05), vec3(0.94, 0.99, 1.06), uDawnFactor);
      vec3 highTint = mix(vec3(0.96, 1.0, 1.03), vec3(1.01, 1.04, 1.08), uDawnFactor);
      col *= mix(shadowTint, highTint, smoothstep(0.05, 0.65, luma));

      // Gentle cinematic vignette
      float vig = 1.0 - smoothstep(0.34, 0.98, radial) * uVignette;
      col *= clamp(vig, 0.25, 1.0);

      // Animated 35mm film grain (stronger in shadow/midtones, linear HDR safe)
      float grain = (hash12(vUv * 1280.0 + vec2(fract(uTime * 17.3) * 197.0, fract(uTime * 29.7) * 313.0)) - 0.5);
      float grainWeight = mix(1.0, 0.32, smoothstep(0.0, 0.55, luma));
      col += grain * uGrainAmount * grainWeight;

      // Clean quick-fade veil for resets / transitions
      col = mix(max(col, vec3(0.0)), uFadeColor, clamp(uFade, 0.0, 1.0));

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class PostProcess {
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly filmicPass: ShaderPass;
  private readonly outputPass: OutputPass;
  private readonly renderTarget: THREE.WebGLRenderTarget;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number
  ) {
    this.renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, width),
      Math.max(1, height),
      {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        depthBuffer: true,
        stencilBuffer: false,
      }
    );

    this.composer = new EffectComposer(renderer, this.renderTarget);
    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    // Subtle bloom strictly for warm amber lantern, sparks, tower beacons & bright fog core
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, width), Math.max(1, height)),
      0.34,
      0.58,
      0.78
    );
    this.composer.addPass(this.bloomPass);

    this.filmicPass = new ShaderPass(FILMIC_SHADER);
    this.composer.addPass(this.filmicPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  public setSize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  }

  public update(params: {
    time: number;
    chromatic: number;
    fade: number;
    fadeColor?: THREE.ColorRepresentation;
    dawnFactor: number;
  }): void {
    this.filmicPass.uniforms.uTime.value = params.time;
    this.filmicPass.uniforms.uChromatic.value = params.chromatic;
    this.filmicPass.uniforms.uFade.value = params.fade;
    if (params.fadeColor !== undefined) {
      this.filmicPass.uniforms.uFadeColor.value.set(params.fadeColor);
    }
    this.filmicPass.uniforms.uDawnFactor.value = params.dawnFactor;
  }

  public render(): void {
    this.composer.render();
  }

  public dispose(): void {
    this.renderTarget.dispose();
    this.bloomPass.dispose();
    this.filmicPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
  }
}
