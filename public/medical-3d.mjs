import * as THREE from '/vendor/three/three.module.js';

export const MEDICAL_3D_TYPES = Object.freeze([
  'hero-helix',
  'fsrs',
  'syllabus',
  'builder',
  'capsule',
  'mindmap',
  'exam-sim',
  'ai-gen'
]);

const THEME_PALETTES = {
  light: {
    ambientColor: 0xe6f2fa,
    ambientIntensity: 1.05,
    dirColor: 0xffffff,
    dirIntensity: 1.55,
    particleColor: 0x0d5c91,
    particleAccent: 0x047857,
    particleOpacity: 0.44,
    lineOpacity: 0.14,
    tones: {
      accent: { core: 0x38bdf8, wire: 0x0d5c91, emissive: 0x0a4873 },
      emerald: { core: 0x34d399, wire: 0x047857, emissive: 0x065f46 },
      amber: { core: 0xfbbf24, wire: 0xb45309, emissive: 0x92400e },
      rose: { core: 0xfb7185, wire: 0xbe123c, emissive: 0x9f1239 },
      violet: { core: 0xa78bfa, wire: 0x5b21b6, emissive: 0x4c1d95 }
    }
  },
  paper: {
    ambientColor: 0xfcf6e8,
    ambientIntensity: 1.05,
    dirColor: 0xfff8eb,
    dirIntensity: 1.45,
    particleColor: 0x0f5680,
    particleAccent: 0xb45309,
    particleOpacity: 0.36,
    lineOpacity: 0.12,
    tones: {
      accent: { core: 0x2b8cbe, wire: 0x0f5680, emissive: 0x0d4566 },
      emerald: { core: 0x10b981, wire: 0x0f766e, emissive: 0x115e59 },
      amber: { core: 0xd97706, wire: 0x92400e, emissive: 0x78350f },
      rose: { core: 0xe11d48, wire: 0x9f1239, emissive: 0x881337 },
      violet: { core: 0x7c3aed, wire: 0x5b21b6, emissive: 0x4c1d95 }
    }
  },
  dark: {
    ambientColor: 0x94c5eb,
    ambientIntensity: 1.15,
    dirColor: 0xe0f2fe,
    dirIntensity: 1.75,
    particleColor: 0x38bdf8,
    particleAccent: 0x34d399,
    particleOpacity: 0.56,
    lineOpacity: 0.2,
    tones: {
      accent: { core: 0x38bdf8, wire: 0x7dd3fc, emissive: 0x0284c7 },
      emerald: { core: 0x10b981, wire: 0x6ee7b7, emissive: 0x059669 },
      amber: { core: 0xf59e0b, wire: 0xfcd34d, emissive: 0xd97706 },
      rose: { core: 0xf43f5e, wire: 0xfda4af, emissive: 0xe11d48 },
      violet: { core: 0xa78bfa, wire: 0xddd6fe, emissive: 0x7c3aed }
    }
  }
};

// Scratch objects reused across frames for zero GC overhead
const _drawSize = new THREE.Vector2();
const _tmpColorA = new THREE.Color();
const _tmpColorB = new THREE.Color();

function detectSoftwareGl() {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return { supported: false, software: true };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return {
      supported: true,
      software: /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu)
    };
  } catch {
    return { supported: false, software: true };
  }
}

function createSoftParticleTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.38, 'rgba(255,255,255,0.72)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function disposeObject3D(root) {
  if (!root) return;
  const geometries = new Set();
  const materials = new Set();
  root.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach((m) => materials.add(m));
      else materials.add(obj.material);
    }
  });
  geometries.forEach((g) => g.dispose?.());
  materials.forEach((m) => {
    m.map?.dispose?.();
    m.dispose?.();
  });
}

/**
 * Reusable 3D Medical Icon Builder (Wireframe + Frosted Translucent Glass).
 * Each icon composes 3-6 low-poly parts inside a THREE.Group with an explicit
 * minimal lighting rig (1 AmbientLight + 1 DirectionalLight).
 */
export class Resident3DIcon {
  constructor({ type = 'fsrs', tone = 'accent', theme = 'light', isHero = false } = {}) {
    this.type = type;
    this.tone = tone;
    this.isHero = isHero;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(isHero ? 36 : 38, 1, 0.1, 30);
    this.camera.position.set(0, 0.12, isHero ? 4.35 : 3.55);
    this.camera.lookAt(0, 0, 0);

    // Minimalist lighting: strictly 1 AmbientLight + 1 DirectionalLight
    this.ambientLight = new THREE.AmbientLight(0xffffff, 1.0);
    this.directionalLight = new THREE.DirectionalLight(0xffffff, 1.5);
    this.directionalLight.position.set(2.6, 3.8, 4.4);
    this.scene.add(this.ambientLight);
    this.scene.add(this.directionalLight);

    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    this.glassMaterials = [];
    this.wireMaterials = [];
    this.orbitNodes = [];

    this._buildComposite();
    this.applyTheme(theme);
  }

  _makeGlassMaterial() {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0a4873,
      emissiveIntensity: 0.18,
      roughness: 0.16,
      metalness: 0.24,
      transparent: true,
      opacity: 0.44,
      flatShading: true,
      depthWrite: false
    });
    this.glassMaterials.push(mat);
    return mat;
  }

  _makeWireMaterial(opacity = 0.72) {
    const mat = new THREE.LineBasicMaterial({
      color: 0x0d5c91,
      transparent: true,
      opacity
    });
    mat.userData.baseOpacity = opacity;
    this.wireMaterials.push(mat);
    return mat;
  }

  _addWireFramedMesh(geometry, { threshold = 15, glass = true, wireOpacity = 0.72 } = {}) {
    const holder = new THREE.Group();
    if (glass) {
      const mesh = new THREE.Mesh(geometry, this._makeGlassMaterial());
      holder.add(mesh);
    }
    const edges = new THREE.EdgesGeometry(geometry, threshold);
    const wire = new THREE.LineSegments(edges, this._makeWireMaterial(wireOpacity));
    holder.add(wire);
    return holder;
  }

  _buildComposite() {
    switch (this.type) {
      case 'hero-helix': {
        const core = this._addWireFramedMesh(new THREE.IcosahedronGeometry(0.66, 0), { wireOpacity: 0.82 });
        this.rootGroup.add(core);

        const ringA = this._addWireFramedMesh(new THREE.TorusGeometry(1.12, 0.024, 8, 42), { threshold: 34, wireOpacity: 0.68 });
        ringA.rotation.set(Math.PI / 3, 0.35, 0);
        this.rootGroup.add(ringA);

        const ringB = this._addWireFramedMesh(new THREE.TorusGeometry(1.34, 0.018, 8, 44), { threshold: 34, glass: false, wireOpacity: 0.52 });
        ringB.rotation.set(-Math.PI / 3.2, -0.45, 0.2);
        this.rootGroup.add(ringB);

        for (let i = 0; i < 4; i++) {
          const angle = (i / 4) * Math.PI * 2;
          const node = this._addWireFramedMesh(new THREE.OctahedronGeometry(0.14, 0), { wireOpacity: 0.88 });
          node.position.set(Math.cos(angle) * 1.12, Math.sin(angle) * 0.48, Math.sin(angle) * 0.96);
          this.rootGroup.add(node);
          this.orbitNodes.push({ obj: node, baseAngle: angle, radius: 1.12, speed: 0.55 });
        }
        break;
      }

      case 'fsrs': {
        const octa = this._addWireFramedMesh(new THREE.OctahedronGeometry(0.76, 0), { wireOpacity: 0.84 });
        this.rootGroup.add(octa);

        const halo = this._addWireFramedMesh(new THREE.TorusGeometry(1.02, 0.026, 8, 34), { threshold: 32, wireOpacity: 0.64 });
        halo.rotation.set(1.05, 0.4, 0);
        this.rootGroup.add(halo);

        const spark = this._addWireFramedMesh(new THREE.TetrahedronGeometry(0.19, 0), { wireOpacity: 0.88 });
        spark.position.set(0.88, 0.52, 0.2);
        this.rootGroup.add(spark);
        this.orbitNodes.push({ obj: spark, baseAngle: 0.4, radius: 0.96, speed: 0.9 });
        break;
      }

      case 'syllabus': {
        const center = this._addWireFramedMesh(new THREE.DodecahedronGeometry(0.54, 0), { wireOpacity: 0.8 });
        this.rootGroup.add(center);

        const offsets = [
          [-0.78, 0.54, 0.16],
          [0.82, 0.42, -0.22],
          [0.05, -0.82, 0.25]
        ];
        const linkPts = [];
        offsets.forEach(([x, y, z], idx) => {
          const leaf = this._addWireFramedMesh(new THREE.IcosahedronGeometry(0.22, 0), { wireOpacity: 0.86 });
          leaf.position.set(x, y, z);
          this.rootGroup.add(leaf);
          this.orbitNodes.push({ obj: leaf, baseAngle: idx * 2.1, radius: 0.86, speed: 0.45, fixedPos: [x, y, z] });
          linkPts.push(0, 0, 0, x, y, z);
        });
        const linkGeo = new THREE.BufferGeometry();
        linkGeo.setAttribute('position', new THREE.Float32BufferAttribute(linkPts, 3));
        this.rootGroup.add(new THREE.LineSegments(linkGeo, this._makeWireMaterial(0.58)));
        break;
      }

      case 'builder': {
        const outerCube = this._addWireFramedMesh(new THREE.BoxGeometry(0.92, 0.92, 0.92), { wireOpacity: 0.78 });
        outerCube.rotation.set(0.45, 0.62, 0.15);
        this.rootGroup.add(outerCube);

        const innerCore = this._addWireFramedMesh(new THREE.OctahedronGeometry(0.46, 0), { wireOpacity: 0.9 });
        this.rootGroup.add(innerCore);

        const frameRing = this._addWireFramedMesh(new THREE.TorusGeometry(1.06, 0.024, 8, 32), { threshold: 32, glass: false, wireOpacity: 0.6 });
        frameRing.rotation.set(Math.PI / 2.6, -0.3, 0);
        this.rootGroup.add(frameRing);
        break;
      }

      case 'capsule': {
        const pill = this._addWireFramedMesh(new THREE.CapsuleGeometry(0.38, 0.66, 4, 12), { threshold: 24, wireOpacity: 0.78 });
        pill.rotation.set(0.28, 0.2, -0.52);
        this.rootGroup.add(pill);

        const band = this._addWireFramedMesh(new THREE.TorusGeometry(0.56, 0.024, 8, 28), { threshold: 32, wireOpacity: 0.74 });
        band.rotation.set(Math.PI / 2 + 0.28, 0.2, -0.52);
        this.rootGroup.add(band);

        const dot = this._addWireFramedMesh(new THREE.OctahedronGeometry(0.14, 0), { wireOpacity: 0.88 });
        dot.position.set(0.76, 0.58, 0.2);
        this.rootGroup.add(dot);
        this.orbitNodes.push({ obj: dot, baseAngle: 0.8, radius: 0.9, speed: 0.8 });
        break;
      }

      case 'mindmap': {
        const soma = this._addWireFramedMesh(new THREE.IcosahedronGeometry(0.42, 0), { wireOpacity: 0.86 });
        this.rootGroup.add(soma);

        const branches = [
          [-0.86, 0.45, 0.22],
          [0.84, 0.48, -0.18],
          [0.72, -0.62, 0.3],
          [-0.68, -0.64, -0.25],
          [0, 0.92, -0.15]
        ];
        const pts = [];
        branches.forEach(([x, y, z], idx) => {
          const n = this._addWireFramedMesh(new THREE.OctahedronGeometry(0.16, 0), { wireOpacity: 0.86 });
          n.position.set(x, y, z);
          this.rootGroup.add(n);
          this.orbitNodes.push({ obj: n, baseAngle: idx * 1.25, radius: 0.88, speed: 0.5, fixedPos: [x, y, z] });
          pts.push(0, 0, 0, x, y, z);
        });
        const axonGeo = new THREE.BufferGeometry();
        axonGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        this.rootGroup.add(new THREE.LineSegments(axonGeo, this._makeWireMaterial(0.64)));
        break;
      }

      case 'exam-sim': {
        const shield = this._addWireFramedMesh(new THREE.DodecahedronGeometry(0.72, 0), { wireOpacity: 0.8 });
        this.rootGroup.add(shield);

        const timerRing = this._addWireFramedMesh(new THREE.TorusGeometry(1.02, 0.026, 8, 34), { threshold: 32, wireOpacity: 0.72 });
        timerRing.rotation.set(0.9, -0.4, 0);
        this.rootGroup.add(timerRing);

        const needle = this._addWireFramedMesh(new THREE.ConeGeometry(0.12, 0.42, 6), { wireOpacity: 0.9 });
        needle.position.set(0, 0.98, 0.12);
        this.rootGroup.add(needle);
        break;
      }

      case 'ai-gen':
      default: {
        const prism = this._addWireFramedMesh(new THREE.OctahedronGeometry(0.72, 0), { wireOpacity: 0.86 });
        prism.scale.set(0.88, 1.24, 0.88);
        this.rootGroup.add(prism);

        const orbit = this._addWireFramedMesh(new THREE.TorusGeometry(0.98, 0.024, 8, 32), { threshold: 32, glass: false, wireOpacity: 0.68 });
        orbit.rotation.set(1.15, 0.55, 0);
        this.rootGroup.add(orbit);

        const sparkA = this._addWireFramedMesh(new THREE.TetrahedronGeometry(0.18, 0), { wireOpacity: 0.9 });
        sparkA.position.set(-0.82, 0.55, 0.25);
        this.rootGroup.add(sparkA);
        this.orbitNodes.push({ obj: sparkA, baseAngle: 1.4, radius: 0.92, speed: 0.95 });
        break;
      }
    }
  }

  applyTheme(theme) {
    const pal = THEME_PALETTES[theme] || THEME_PALETTES.light;
    const toneCfg = pal.tones[this.tone] || pal.tones.accent;

    this.ambientLight.color.setHex(pal.ambientColor);
    this.ambientLight.intensity = pal.ambientIntensity;
    this.directionalLight.color.setHex(pal.dirColor);
    this.directionalLight.intensity = pal.dirIntensity;

    const isDark = theme === 'dark';
    for (const mat of this.glassMaterials) {
      mat.color.setHex(toneCfg.core);
      mat.emissive.setHex(toneCfg.emissive);
      mat.emissiveIntensity = isDark ? 0.34 : 0.16;
      mat.opacity = isDark ? 0.48 : 0.38;
    }
    for (const mat of this.wireMaterials) {
      mat.color.setHex(toneCfg.wire);
      mat.userData.themeOpacity = isDark ? Math.min(0.95, mat.userData.baseOpacity + 0.12) : mat.userData.baseOpacity;
      mat.opacity = mat.userData.themeOpacity;
    }
  }

  update(dt, elapsed, hoverMix, idlePhase) {
    const t = elapsed + idlePhase;
    // Hover accelerates rotation & adds smooth buoyant floating bob
    const spinSpeed = THREE.MathUtils.lerp(0.42, 1.75, hoverMix);
    this.rootGroup.rotation.y += dt * spinSpeed;

    const targetTiltX = Math.sin(t * 1.4) * 0.14 + hoverMix * 0.22;
    const targetTiltZ = Math.cos(t * 1.1) * 0.09;
    this.rootGroup.rotation.x = THREE.MathUtils.damp(this.rootGroup.rotation.x, targetTiltX, 7, dt);
    this.rootGroup.rotation.z = THREE.MathUtils.damp(this.rootGroup.rotation.z, targetTiltZ, 7, dt);

    const idleBob = Math.sin(t * 1.65) * 0.05;
    const hoverBob = Math.sin(t * 3.6) * 0.11 + 0.08;
    const targetY = THREE.MathUtils.lerp(idleBob, hoverBob, hoverMix);
    this.rootGroup.position.y = THREE.MathUtils.damp(this.rootGroup.position.y, targetY, 8, dt);

    const targetScale = THREE.MathUtils.lerp(1, this.isHero ? 1.07 : 1.15, hoverMix);
    const nextScale = THREE.MathUtils.damp(this.rootGroup.scale.x, targetScale, 9, dt);
    this.rootGroup.scale.setScalar(nextScale);

    for (const mat of this.wireMaterials) {
      const baseOp = mat.userData.themeOpacity || 0.72;
      mat.opacity = THREE.MathUtils.lerp(baseOp, 0.98, hoverMix);
    }

    for (const node of this.orbitNodes) {
      if (node.fixedPos) {
        const pulse = 1 + hoverMix * 0.14 * Math.sin(t * 2.8 + node.baseAngle);
        node.obj.position.set(node.fixedPos[0] * pulse, node.fixedPos[1] * pulse, node.fixedPos[2] * pulse);
      } else {
        const a = node.baseAngle + t * node.speed * (1 + hoverMix * 0.9);
        node.obj.position.set(
          Math.cos(a) * node.radius,
          Math.sin(a * 1.3) * 0.36,
          Math.sin(a) * node.radius * 0.85
        );
      }
      node.obj.rotation.y += dt * (0.9 + hoverMix * 1.6);
    }
  }

  dispose() {
    disposeObject3D(this.rootGroup);
    this.scene.clear();
    this.glassMaterials.length = 0;
    this.wireMaterials.length = 0;
    this.orbitNodes.length = 0;
  }
}

class NeuralParticleField {
  constructor(particleCount = 90) {
    this.count = particleCount;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(52, 1.6, 0.1, 100);
    this.camera.position.set(0, 0, 13.5);

    this.basePositions = new Float32Array(particleCount * 3);
    this.positions = new Float32Array(particleCount * 3);
    this.phases = new Float32Array(particleCount);
    const colors = new Float32Array(particleCount * 3);

    for (let i = 0; i < particleCount; i++) {
      const x = (Math.random() - 0.5) * 20;
      const y = (Math.random() - 0.5) * 12;
      const z = (Math.random() - 0.5) * 7;
      this.basePositions[i * 3] = x;
      this.basePositions[i * 3 + 1] = y;
      this.basePositions[i * 3 + 2] = z;
      this.positions[i * 3] = x;
      this.positions[i * 3 + 1] = y;
      this.positions[i * 3 + 2] = z;
      this.phases[i] = Math.random() * Math.PI * 2;
      colors[i * 3] = 0.05;
      colors[i * 3 + 1] = 0.36;
      colors[i * 3 + 2] = 0.57;
    }

    this.pointsGeo = new THREE.BufferGeometry();
    this.pointsGeo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.pointsGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    this.spriteTex = createSoftParticleTexture();
    this.pointsMat = new THREE.PointsMaterial({
      size: 0.24,
      map: this.spriteTex,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      vertexColors: true,
      sizeAttenuation: true
    });
    this.points = new THREE.Points(this.pointsGeo, this.pointsMat);
    this.scene.add(this.points);

    // Pre-allocated synaptic lines buffer (max 140 segments, zero per-frame allocations)
    this.maxSegments = 140;
    this.linePositions = new Float32Array(this.maxSegments * 6);
    this.lineGeo = new THREE.BufferGeometry();
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(this.linePositions, 3));
    this.lineGeo.setDrawRange(0, 0);
    this.lineMat = new THREE.LineBasicMaterial({
      color: 0x0d5c91,
      transparent: true,
      opacity: 0.14,
      depthWrite: false
    });
    this.lines = new THREE.LineSegments(this.lineGeo, this.lineMat);
    this.scene.add(this.lines);

    this.parallaxX = 0;
    this.parallaxY = 0;
  }

  applyTheme(theme) {
    const pal = THEME_PALETTES[theme] || THEME_PALETTES.light;
    this.pointsMat.opacity = pal.particleOpacity;
    this.lineMat.color.setHex(pal.particleColor);
    this.lineMat.opacity = pal.lineOpacity;

    _tmpColorA.setHex(pal.particleColor);
    _tmpColorB.setHex(pal.particleAccent);
    const colAttr = this.pointsGeo.attributes.color;
    for (let i = 0; i < this.count; i++) {
      const mix = (i % 5 === 0) ? 0.85 : ((i % 3) * 0.22);
      const r = THREE.MathUtils.lerp(_tmpColorA.r, _tmpColorB.r, mix);
      const g = THREE.MathUtils.lerp(_tmpColorA.g, _tmpColorB.g, mix);
      const b = THREE.MathUtils.lerp(_tmpColorA.b, _tmpColorB.b, mix);
      colAttr.setXYZ(i, r, g, b);
    }
    colAttr.needsUpdate = true;
  }

  update(dt, elapsed, pointerNdcX, pointerNdcY) {
    this.parallaxX = THREE.MathUtils.damp(this.parallaxX, pointerNdcX * 0.72, 4.5, dt);
    this.parallaxY = THREE.MathUtils.damp(this.parallaxY, pointerNdcY * 0.48, 4.5, dt);
    this.camera.position.x = this.parallaxX;
    this.camera.position.y = this.parallaxY;
    this.camera.lookAt(0, 0, 0);

    const posAttr = this.pointsGeo.attributes.position;
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      const ph = this.phases[i];
      this.positions[i3] = this.basePositions[i3] + Math.sin(elapsed * 0.34 + ph) * 0.32;
      this.positions[i3 + 1] = this.basePositions[i3 + 1] + Math.cos(elapsed * 0.28 + ph * 1.1) * 0.28;
      this.positions[i3 + 2] = this.basePositions[i3 + 2] + Math.sin(elapsed * 0.22 + ph * 0.7) * 0.24;
    }
    posAttr.needsUpdate = true;

    // Connect nearby neuron particles within threshold squared
    let segCount = 0;
    const maxDistSq = 9.2;
    for (let i = 0; i < this.count && segCount < this.maxSegments; i++) {
      const ax = this.positions[i * 3];
      const ay = this.positions[i * 3 + 1];
      const az = this.positions[i * 3 + 2];
      for (let j = i + 1; j < this.count && segCount < this.maxSegments; j++) {
        const bx = this.positions[j * 3];
        const by = this.positions[j * 3 + 1];
        const bz = this.positions[j * 3 + 2];
        const dx = ax - bx;
        const dy = ay - by;
        const dz = az - bz;
        if (dx * dx + dy * dy + dz * dz < maxDistSq) {
          const out = segCount * 6;
          this.linePositions[out] = ax;
          this.linePositions[out + 1] = ay;
          this.linePositions[out + 2] = az;
          this.linePositions[out + 3] = bx;
          this.linePositions[out + 4] = by;
          this.linePositions[out + 5] = bz;
          segCount += 1;
        }
      }
    }
    this.lineGeo.attributes.position.needsUpdate = true;
    this.lineGeo.setDrawRange(0, segCount * 2);
  }

  dispose() {
    this.pointsGeo.dispose();
    this.pointsMat.dispose();
    this.spriteTex.dispose();
    this.lineGeo.dispose();
    this.lineMat.dispose();
    this.scene.clear();
  }
}

class SharedMedical3DEngine {
  constructor() {
    this.glProbe = null;
    this.isSoftwareGl = false;
    this.renderer = null;
    this.backdropCanvas = null;
    this.backdropHost = null;
    this.neuralField = null;
    this.slots = [];
    this.observer = null;
    this.resizeObserver = null;

    this.rafId = 0;
    this.timerId = 0;
    this.isRunning = false;
    this.contextLost = false;
    this.lastTs = 0;
    this.elapsed = 0;
    this.lastFrameMs = 0;
    this.cssWidth = 0;
    this.cssHeight = 0;

    this.pointerNdcX = 0;
    this.pointerNdcY = 0;

    this.currentView = 'home';
    this.theme = document.documentElement.getAttribute('data-theme') || 'light';
    this.motionEnabled = document.documentElement.getAttribute('data-motion') !== 'off';
    this.isTabVisible = !document.hidden;
    this._globalListenersBound = false;
  }

  init() {
    if (this.renderer || this.contextLost) return Boolean(this.renderer);
    this.glProbe = detectSoftwareGl();
    if (!this.glProbe.supported) return false;
    this.isSoftwareGl = this.glProbe.software;

    const host = document.getElementById('appMainCol') || document.querySelector('.app-main-col');
    if (!host) return false;
    this.backdropHost = host;

    let canvas = document.getElementById('neuralWebglCanvas');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'neuralWebglCanvas';
      canvas.className = 'neural-webgl-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      host.prepend(canvas);
    }
    this.backdropCanvas = canvas;

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: !this.isSoftwareGl,
        powerPreference: 'high-performance'
      });
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.08;
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.autoClear = false;
    } catch {
      this.renderer = null;
      return false;
    }

    const isMobile = window.innerWidth < 768;
    this.neuralField = new NeuralParticleField(isMobile ? 54 : 88);
    this.neuralField.applyTheme(this.theme);

    this._onContextLost = (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.stopLoop();
      this._setFallbackState(false);
    };
    this._onContextRestored = () => {
      this.contextLost = false;
      this.resize();
      this.syncLifecycle();
    };
    canvas.addEventListener('webglcontextlost', this._onContextLost);
    canvas.addEventListener('webglcontextrestored', this._onContextRestored);

    this._bindGlobalListeners();
    this.resize();
    return true;
  }

  _bindGlobalListeners() {
    if (this._globalListenersBound) return;
    this._globalListenersBound = true;

    this._onResize = () => this.resize();
    this._onVisibilityChange = () => {
      this.isTabVisible = !document.hidden;
      this.syncLifecycle();
    };
    this._onPointerMove = (e) => {
      if (!this.isRunning || !this.motionEnabled) return;
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      this.pointerNdcX = (e.clientX / w) * 2 - 1;
      this.pointerNdcY = -((e.clientY / h) * 2 - 1);
    };

    window.addEventListener('resize', this._onResize, { passive: true });
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    window.addEventListener('pointermove', this._onPointerMove, { passive: true });

    if (typeof ResizeObserver === 'function' && this.backdropHost) {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.backdropHost);
    }
  }

  resize() {
    if (!this.renderer || !this.backdropHost) return;
    const rect = this.backdropHost.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || window.innerWidth));
    const h = Math.max(240, Math.round(rect.height || window.innerHeight));
    if (w === this.cssWidth && h === this.cssHeight) return;

    this.cssWidth = w;
    this.cssHeight = h;
    const dpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);

    if (this.neuralField) {
      this.neuralField.camera.aspect = w / h;
      this.neuralField.camera.updateProjectionMatrix();
    }
    this._measureAllSlots();
  }

  _measureSlot(slot) {
    if (!slot?.hostEl || !slot.canvas2d || !this.renderer) return;
    const r = slot.hostEl.getBoundingClientRect();
    const cssW = Math.max(28, Math.round(r.width));
    const cssH = Math.max(28, Math.round(r.height));
    const dpr = this.renderer.getPixelRatio();
    const physW = Math.max(28, Math.round(cssW * dpr));
    const physH = Math.max(28, Math.round(cssH * dpr));

    if (slot.canvas2d.width !== physW || slot.canvas2d.height !== physH) {
      slot.canvas2d.width = physW;
      slot.canvas2d.height = physH;
    }
    slot.cssW = cssW;
    slot.cssH = cssH;
    slot.icon.camera.aspect = cssW / cssH;
    slot.icon.camera.updateProjectionMatrix();
  }

  _measureAllSlots() {
    for (const slot of this.slots) this._measureSlot(slot);
  }

  _ensureObserver() {
    if (this.observer) return;
    const scrollRoot = document.getElementById('appBody') || null;
    this.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const slot = this.slots.find((s) => s.hostEl === entry.target);
        if (slot) {
          slot.inView = entry.isIntersecting;
          if (slot.inView) this._measureSlot(slot);
        }
      }
      this.syncLifecycle();
    }, { root: scrollRoot, threshold: 0.02 });
  }

  clearSlots() {
    if (this.observer) this.observer.disconnect();
    for (const slot of this.slots) {
      if (slot.hoverRoot && slot.onEnter) {
        slot.hoverRoot.removeEventListener('pointerenter', slot.onEnter);
        slot.hoverRoot.removeEventListener('pointerleave', slot.onLeave);
        slot.hoverRoot.removeEventListener('focusin', slot.onEnter);
        slot.hoverRoot.removeEventListener('focusout', slot.onLeave);
      }
      slot.canvas2d?.remove();
      slot.hostEl?.classList.remove('has-3d-ready');
      slot.icon?.dispose();
    }
    this.slots.length = 0;
  }

  mountHomeSlots(container = document.getElementById('view-home')) {
    if (!container) return;
    if (!this.renderer && !this.init()) return;

    this.clearSlots();
    this._ensureObserver();
    this.resize();

    const targets = container.querySelectorAll('[data-3d-icon]');
    targets.forEach((hostEl, idx) => {
      const type = hostEl.getAttribute('data-3d-icon');
      if (!type) return;
      const tone = hostEl.getAttribute('data-3d-tone') || 'accent';
      const isHero = hostEl.getAttribute('data-3d-hero') === '1';

      const canvas2d = document.createElement('canvas');
      canvas2d.className = isHero ? 'icon-3d-canvas hero-3d-canvas' : 'icon-3d-canvas';
      canvas2d.setAttribute('aria-hidden', 'true');
      hostEl.appendChild(canvas2d);

      const ctx2d = canvas2d.getContext('2d');
      const icon = new Resident3DIcon({ type, tone, theme: this.theme, isHero });
      const hoverRoot = hostEl.closest('.metro-tile, .fluent-hero-panel') || hostEl;

      const slot = {
        id: `${type}-${idx}`,
        hostEl,
        hoverRoot,
        canvas2d,
        ctx2d,
        icon,
        cssW: 40,
        cssH: 40,
        inView: true,
        hovered: false,
        hoverMix: 0,
        idlePhase: idx * 0.95
      };

      slot.onEnter = () => { slot.hovered = true; };
      slot.onLeave = () => { slot.hovered = false; };
      hoverRoot.addEventListener('pointerenter', slot.onEnter, { passive: true });
      hoverRoot.addEventListener('pointerleave', slot.onLeave, { passive: true });
      hoverRoot.addEventListener('focusin', slot.onEnter);
      hoverRoot.addEventListener('focusout', slot.onLeave);

      this.slots.push(slot);
      this._measureSlot(slot);
      this.observer.observe(hostEl);
    });

    this.syncLifecycle();
  }

  _setFallbackState(active3d) {
    if (this.backdropCanvas) {
      this.backdropCanvas.style.opacity = active3d ? '1' : '0';
    }
    for (const slot of this.slots) {
      slot.hostEl?.classList.toggle('has-3d-ready', active3d);
    }
  }

  setView(viewName) {
    this.currentView = viewName || 'home';
    this.syncLifecycle();
  }

  setTheme(theme) {
    this.theme = THEME_PALETTES[theme] ? theme : 'light';
    if (this.neuralField) this.neuralField.applyTheme(this.theme);
    for (const slot of this.slots) slot.icon.applyTheme(this.theme);
    if (this.isRunning) this._renderSingleFrame(0.016);
  }

  setMotionEnabled(enabled) {
    this.motionEnabled = Boolean(enabled);
    this.syncLifecycle();
  }

  _hasAnyVisibleSlot() {
    for (const slot of this.slots) {
      if (slot.inView && this._isSlotFaceActive(slot)) return true;
    }
    return false;
  }

  _isSlotFaceActive(slot) {
    const face = slot.hostEl.closest('.live-tile-face');
    return !face || face.classList.contains('is-active');
  }

  shouldAnimate() {
    return Boolean(
      this.renderer &&
      !this.contextLost &&
      this.isTabVisible &&
      this.motionEnabled &&
      this.currentView === 'home' &&
      (this._hasAnyVisibleSlot() || (Boolean(this.neuralField) && this.backdropHost && this.backdropHost.isConnected))
    );
  }

  syncLifecycle() {
    if (!this.renderer) return;
    if (this.shouldAnimate()) {
      this._setFallbackState(true);
      this.startLoop();
    } else {
      this.stopLoop();
      this._setFallbackState(false);
      this.renderer.setScissorTest(false);
      this.renderer.clear();
    }
  }

  startLoop() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.lastTs = performance.now();
    this.rafId = requestAnimationFrame((now) => this._tick(now));
  }

  stopLoop() {
    this.isRunning = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = 0;
    }
  }

  _afterDraw(cb) {
    try {
      const gl = this.renderer.getContext();
      if (!gl || typeof gl.fenceSync !== 'function') {
        this.timerId = window.setTimeout(() => {
          this.timerId = 0;
          cb();
        }, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        this.timerId = 0;
        try {
          if (!this.isRunning) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const st = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (st === gl.UNSIGNALED) {
            this.timerId = window.setTimeout(poll, 6);
          } else {
            if (sync) gl.deleteSync(sync);
            this.timerId = window.setTimeout(() => {
              this.timerId = 0;
              cb();
            }, 80);
          }
        } catch {
          try { if (sync) gl.deleteSync(sync); } catch {}
          this.stopLoop();
        }
      };
      this.timerId = window.setTimeout(poll, 6);
    } catch {
      this.timerId = window.setTimeout(() => {
        this.timerId = 0;
        cb();
      }, 80);
    }
  }

  _scheduleNextFrame() {
    if (!this.isRunning) return;
    if (this.isSoftwareGl) {
      this._afterDraw(() => {
        if (!this.isRunning) return;
        this.rafId = requestAnimationFrame((now) => this._tick(now));
      });
    } else {
      this.rafId = requestAnimationFrame((now) => this._tick(now));
    }
  }

  _renderSingleFrame(dt) {
    if (!this.renderer || this.contextLost) return;
    const t0 = performance.now();
    const renderer = this.renderer;
    renderer.getDrawingBufferSize(_drawSize);
    const glCanvas = renderer.domElement;

    // 1) Scissor pass for each visible active 3D icon slot -> blit to its crisp DOM canvas
    renderer.setScissorTest(true);
    for (const slot of this.slots) {
      if (!slot.inView || !this._isSlotFaceActive(slot) || !slot.ctx2d) continue;
      const w = Math.min(slot.cssW, this.cssWidth || slot.cssW);
      const h = Math.min(slot.cssH, this.cssHeight || slot.cssH);
      if (w < 8 || h < 8) continue;

      slot.hoverMix = THREE.MathUtils.damp(slot.hoverMix, slot.hovered ? 1 : 0, 9, dt);
      slot.icon.update(dt, this.elapsed, slot.hoverMix, slot.idlePhase);

      renderer.setViewport(0, 0, w, h);
      renderer.setScissor(0, 0, w, h);
      renderer.clear();
      renderer.render(slot.icon.scene, slot.icon.camera);

      const dpr = renderer.getPixelRatio();
      const sw = Math.min(glCanvas.width, Math.max(1, Math.round(w * dpr)));
      const sh = Math.min(glCanvas.height, Math.max(1, Math.round(h * dpr)));
      const sy = Math.max(0, _drawSize.y - sh);

      slot.ctx2d.clearRect(0, 0, slot.canvas2d.width, slot.canvas2d.height);
      slot.ctx2d.drawImage(glCanvas, 0, sy, sw, sh, 0, 0, slot.canvas2d.width, slot.canvas2d.height);
    }

    // 2) Full-viewport pass for Neural Particle Network behind the Fluent cards
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, this.cssWidth, this.cssHeight);
    renderer.clear();
    if (this.neuralField) {
      this.neuralField.update(dt, this.elapsed, this.pointerNdcX, this.pointerNdcY);
      renderer.render(this.neuralField.scene, this.neuralField.camera);
    }

    this.lastFrameMs = Number((performance.now() - t0).toFixed(2));
  }

  _tick(now) {
    if (!this.isRunning) return;
    if (!this.shouldAnimate()) {
      this.syncLifecycle();
      return;
    }

    const rawDt = (now - (this.lastTs || now)) * 0.001;
    this.lastTs = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.elapsed += dt;

    this._renderSingleFrame(dt);
    this._scheduleNextFrame();
  }

  getStats() {
    let visibleSlots = 0;
    for (const s of this.slots) {
      if (s.inView && this._isSlotFaceActive(s)) visibleSlots += 1;
    }
    return {
      initialized: Boolean(this.renderer),
      isRunning: this.isRunning,
      isSoftwareGl: this.isSoftwareGl,
      contextLost: this.contextLost,
      contextCount: this.renderer ? 1 : 0,
      mountedSlots: this.slots.length,
      visibleSlots,
      particleCount: this.neuralField ? this.neuralField.count : 0,
      lastFrameMs: this.lastFrameMs,
      theme: this.theme,
      motionEnabled: this.motionEnabled,
      currentView: this.currentView
    };
  }

  dispose() {
    this.stopLoop();
    this.clearSlots();
    if (this._globalListenersBound) {
      if (this._onResize) window.removeEventListener('resize', this._onResize);
      if (this._onVisibilityChange) document.removeEventListener('visibilitychange', this._onVisibilityChange);
      if (this._onPointerMove) window.removeEventListener('pointermove', this._onPointerMove);
      this._globalListenersBound = false;
    }
    if (this.backdropCanvas) {
      if (this._onContextLost) this.backdropCanvas.removeEventListener('webglcontextlost', this._onContextLost);
      if (this._onContextRestored) this.backdropCanvas.removeEventListener('webglcontextrestored', this._onContextRestored);
    }
    this.neuralField?.dispose();
    this.neuralField = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.renderer?.dispose();
    this.renderer = null;
  }
}

export const Medical3DEngine = new SharedMedical3DEngine();
window.Resident3DIcon = Resident3DIcon;
window.Medical3D = Medical3DEngine;

// Auto-mount if home is already rendered when module finishes loading
function safeAutoMount() {
  try {
    const homeEl = document.getElementById('view-home');
    if (homeEl && homeEl.classList.contains('active') && homeEl.children.length > 0) {
      Medical3DEngine.mountHomeSlots(homeEl);
    }
  } catch (err) {
    console.warn('Medical3D auto-mount failed:', err);
  }
}
if (document.readyState !== 'loading') {
  safeAutoMount();
} else {
  document.addEventListener('DOMContentLoaded', safeAutoMount);
}
