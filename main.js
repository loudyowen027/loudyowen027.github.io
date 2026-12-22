import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';

const canvas = document.getElementById('scene');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
} catch (err) {
  document.getElementById('hint').textContent = 'Browser ini belum mendukung tampilan 3D (WebGL).';
  throw err;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 400);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.enablePan = false;
controls.enableZoom = false;
controls.rotateSpeed = 0.5;

// Arah matahari, diatur lewat slider
const sun = new THREE.Vector3();
const sunAngle = document.getElementById('sun-angle');
const sunHeight = document.getElementById('sun-height');
function updateSun() {
  const angle = THREE.MathUtils.degToRad(sunAngle.valueAsNumber);
  const height = THREE.MathUtils.degToRad(sunHeight.valueAsNumber);
  sun.set(Math.sin(angle) * Math.cos(height), Math.sin(height), Math.cos(angle) * Math.cos(height));
}
sunAngle.addEventListener('input', updateSun);
sunHeight.addEventListener('input', updateSun);
updateSun();
const loader = new THREE.TextureLoader();
function texture(name, color = true) {
  const t = loader.load(`./textures/${name}`);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return t;
}

const surfaceVertex = `
  varying vec2 vUv; varying vec3 vN; varying vec3 vP;
  void main() {
    vUv = uv;
    vN = mat3(modelMatrix) * normal;
    vec4 p = modelMatrix * vec4(position, 1.0);
    vP = p.xyz;
    gl_Position = projectionMatrix * viewMatrix * p;
  }`;

// Bumi: siang, malam dengan lampu kota, dan pantulan matahari di laut
const tilt = new THREE.Group();
tilt.rotation.z = -0.41;
scene.add(tilt);

const earth = new THREE.Mesh(
  new THREE.SphereGeometry(1, 96, 64),
  new THREE.ShaderMaterial({
    uniforms: {
      day: { value: texture('earth_atmos_2048.jpg') },
      night: { value: texture('earth_lights_2048.png') },
      ocean: { value: texture('earth_specular_2048.jpg', false) },
      sun: { value: sun },
    },
    vertexShader: surfaceVertex,
    fragmentShader: `
      uniform sampler2D day, night, ocean; uniform vec3 sun;
      varying vec2 vUv; varying vec3 vN; varying vec3 vP;
      void main() {
        vec3 n = normalize(vN), v = normalize(cameraPosition - vP);
        float light = dot(n, sun);
        float lit = smoothstep(-0.15, 0.3, light);
        vec3 c = texture2D(day, vUv).rgb * (0.015 + 1.7 * max(light, 0.0));
        c += texture2D(night, vUv).rgb * vec3(1.0, 0.75, 0.45) * 1.6 * (1.0 - lit);
        float glint = pow(max(dot(n, normalize(sun + v)), 0.0), 90.0);
        c += vec3(1.0, 0.9, 0.75) * glint * texture2D(ocean, vUv).r * 0.16;
        float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        c += vec3(0.12, 0.4, 1.0) * rim * (0.05 + lit);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  }),
);
earth.rotation.y = -3.75; // mulai dari sekitar Indonesia
tilt.add(earth);

const clouds = new THREE.Mesh(
  new THREE.SphereGeometry(1.008, 96, 64),
  new THREE.ShaderMaterial({
    uniforms: { map: { value: texture('earth_clouds_1024.png') }, sun: { value: sun } },
    vertexShader: surfaceVertex,
    fragmentShader: `
      uniform sampler2D map; uniform vec3 sun;
      varying vec2 vUv; varying vec3 vN; varying vec3 vP;
      void main() {
        float light = max(dot(normalize(vN), sun), 0.0);
        gl_FragColor = vec4(vec3(0.01 + 1.1 * light), texture2D(map, vUv).a * 0.8);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  }),
);
clouds.rotation.y = earth.rotation.y;
tilt.add(clouds);

// Cahaya atmosfer di pinggiran bumi
scene.add(new THREE.Mesh(
  new THREE.SphereGeometry(1.18, 96, 64),
  new THREE.ShaderMaterial({
    uniforms: { sun: { value: sun } },
    vertexShader: surfaceVertex,
    fragmentShader: `
      uniform vec3 sun; varying vec3 vN; varying vec3 vP;
      void main() {
        vec3 n = normalize(vN), v = normalize(cameraPosition - vP);
        float edge = pow(clamp(-dot(n, v) * 1.75, 0.0, 1.0), 4.0);
        float lit = smoothstep(-0.5, 0.7, dot(n, sun));
        gl_FragColor = vec4(vec3(0.2, 0.5, 1.0) * edge * (0.08 + lit), 1.0);
      }`,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  }),
));

// Kabut nebula tipis di latar
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(200, 32, 24),
  new THREE.ShaderMaterial({
    vertexShader: `varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      varying vec3 vD;
      float hash(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float noise(vec3 x) {
        vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.1 + 3.7; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vD);
        float band = exp(-pow(dot(d, normalize(vec3(0.45, 0.8, 0.3))) * 2.6, 2.0));
        float gas = smoothstep(0.32, 0.8, fbm(d * 3.5 + 8.0)) * band;
        vec3 tint = mix(vec3(0.07, 0.13, 0.32), vec3(0.3, 0.11, 0.26), fbm(d * 2.0 + 20.0));
        vec3 c = vec3(0.007, 0.013, 0.035) + tint * gas * 1.5;
        c += (hash(d * 913.0) - 0.5) / 255.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  }),
);
scene.add(sky);

// Bintang berkelip, sebagian mengumpul di pita galaksi
const COUNT = 11000;
const pos = new Float32Array(COUNT * 3), col = new Float32Array(COUNT * 3);
const size = new Float32Array(COUNT), phase = new Float32Array(COUNT);
const pole = new THREE.Vector3(0.45, 0.8, 0.3).normalize();
const palette = ['#ffffff', '#cfe0ff', '#9fc0ff', '#ffe6c4', '#ffc999'].map((c) => new THREE.Color(c));
const p = new THREE.Vector3();
for (let i = 0; i < COUNT; i++) {
  p.randomDirection();
  if (i % 5 < 2) p.addScaledVector(pole, -p.dot(pole) * 0.8).normalize();
  p.multiplyScalar(150).toArray(pos, i * 3);
  palette[Math.floor(Math.random() * palette.length)].toArray(col, i * 3);
  size[i] = 2.0 + Math.pow(Math.random(), 12) * 6;
  phase[i] = Math.random() * 6.283;
}
const starGeometry = new THREE.BufferGeometry();
starGeometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
starGeometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
starGeometry.setAttribute('size', new THREE.BufferAttribute(size, 1));
starGeometry.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
const stars = new THREE.Points(starGeometry, new THREE.ShaderMaterial({
  uniforms: { time: { value: 0 }, ratio: { value: renderer.getPixelRatio() } },
  vertexShader: `
    attribute vec3 color; attribute float size, phase; uniform float time, ratio;
    varying vec3 vC; varying float vA;
    void main() {
      vC = color;
      vA = 0.7 + 0.3 * sin(time * (0.6 + fract(phase) * 1.8) + phase);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = size * ratio;
    }`,
  fragmentShader: `
    varying vec3 vC; varying float vA;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      gl_FragColor = vec4(vC, vA * pow(max(1.0 - d, 0.0), 1.2) * 1.5);
    }`,
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
}));
scene.add(stars);

// Bintang jatuh, posisinya mengikuti arah kamera supaya selalu kelihatan
const meteorGeometry = new THREE.BufferGeometry();
meteorGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
meteorGeometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 1, 1, 0, 0, 0]), 3));
const meteor = new THREE.Line(meteorGeometry, new THREE.LineBasicMaterial({
  vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
}));
meteor.frustumCulled = false;
meteor.visible = false;
camera.add(meteor);
scene.add(camera);
const from = new THREE.Vector3(), dir = new THREE.Vector3();
let meteorAge = 0, nextMeteor = 2.5;
function updateMeteor(dt) {
  if (!meteor.visible) {
    nextMeteor -= dt;
    if (nextMeteor > 0) return;
    from.set(THREE.MathUtils.randFloatSpread(50) * camera.aspect, THREE.MathUtils.randFloat(8, 30), -90);
    dir.set(Math.random() < 0.5 ? -1 : 1, -THREE.MathUtils.randFloat(0.35, 0.7), 0).normalize();
    meteorAge = 0;
    meteor.visible = true;
  }
  meteorAge += dt;
  const life = meteorAge / 0.9, a = meteorGeometry.attributes.position;
  const head = meteorAge * 45, tail = Math.max(0, head - 11);
  a.setXYZ(0, from.x + dir.x * head, from.y + dir.y * head, from.z);
  a.setXYZ(1, from.x + dir.x * tail, from.y + dir.y * tail, from.z);
  a.needsUpdate = true;
  meteor.material.opacity = Math.max(0, Math.sin(Math.min(life, 1) * Math.PI));
  if (life >= 1) { meteor.visible = false; nextMeteor = THREE.MathUtils.randFloat(3, 8); }
}

function resize() {
  const w = innerWidth, h = innerHeight, narrow = w <= 760;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Geser bumi ke kanan (desktop) atau ke bawah (HP) supaya teks tetap kebaca
  camera.setViewOffset(w, h, narrow ? 0 : -w * 0.2, narrow ? -h * 0.12 : 0, w, h);
  const distance = Math.max(3.9, 3.5 / Math.min(camera.aspect, 1));
  if (camera.position.lengthSq() === 0) camera.position.set(0, 0.25, 1);
  camera.position.setLength(Math.min(distance, 8));
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
let time = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  // Kecepatan putar bumi: 0.04 = satu putaran sekitar 2,5 menit
  earth.rotation.y += dt * 0.04;
  clouds.rotation.y += dt * 0.048;
  if (!calm) {
    time += dt;
    stars.rotation.y += dt * 0.004;
    stars.material.uniforms.time.value = time;
    updateMeteor(dt);
  }
  controls.update();
  renderer.render(scene, camera);
});
