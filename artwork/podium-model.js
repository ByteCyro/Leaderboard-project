// Adapted from the Ascent leaderboard podium model.
import {
  AdditiveBlending, BufferGeometry, Color, DataTexture, DoubleSide, EdgesGeometry, ExtrudeGeometry,
  Float32BufferAttribute, Group, LatheGeometry, Line, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, PlaneGeometry, Points, PointsMaterial, ShaderMaterial,
  Shape, Sprite, SpriteMaterial, Vector2, Vector3,
} from "three";

const TAU = Math.PI * 2;
const STAGE_HEIGHT = -1.67;
const VIOLET = 0xb487ff;
const polar = (radius, angle, y) => [radius * Math.cos(angle), y, -radius * Math.sin(angle)];

function metal(color, roughness, metalness = 0.74) {
  return new MeshPhysicalMaterial({ color, roughness, metalness, clearcoat: 0.24 });
}

function lineMaterial(color, opacity) {
  return new LineBasicMaterial({ color, opacity, transparent: true, depthWrite: false });
}

function segments(vertices, material) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(vertices.flat(), 3));
  return new LineSegments(geometry, material);
}

function arc(radius, height, start, end, material) {
  const divisions = Math.max(12, Math.ceil((end - start) * 15));
  const points = Array.from({ length: divisions + 1 }, (_, i) =>
    new Vector3(...polar(radius, start + i / divisions * (end - start), height)),
  );
  return new Line(new BufferGeometry().setFromPoints(points), material);
}

function band(inner, outer, start, end, height, material) {
  const shape = new Shape();
  shape.absarc(0, 0, outer, start, end, false);
  shape.absarc(0, 0, inner, end, start, true);
  shape.closePath();
  const geometry = new ExtrudeGeometry(shape, {
    depth: height, bevelEnabled: true, bevelThickness: 0.009, bevelSize: 0.01,
    bevelSegments: 1, curveSegments: 19,
  });
  geometry.rotateX(-Math.PI / 2);
  return new Mesh(geometry, material);
}

function ticks(radius, height, count, material, start = 0, end = TAU, long = 0.1) {
  const marks = [];
  for (let i = 0; i < count; i++) {
    const angle = start + i / count * (end - start);
    marks.push(polar(radius, angle, height), polar(radius + (i % 5 === 0 ? long : long * 0.47), angle, height));
  }
  return segments(marks, material);
}

function disc(radius, height, y, material) {
  const edge = Math.min(height * 0.25, 0.055);
  const profile = [
    [0, 0], [radius - edge, 0], [radius, edge],
    [radius, height - edge], [radius - edge, height], [0, height],
  ].map(([x, z]) => new Vector2(x, z));
  const mesh = new Mesh(new LatheGeometry(profile, 80), material);
  mesh.position.y = y;
  return mesh;
}

function facetedCore(rings, lowerTip, upperTip, materials, phase) {
  const faces = 6;
  const geometry = new BufferGeometry();
  const batches = materials.map(() => []);
  const layers = rings.map(({ radius, y, turn, x = 0 }) =>
    Array.from({ length: faces }, (_, i) => {
      const point = polar(radius, TAU * i / faces + turn, y);
      point[0] += x;
      return point;
    }),
  );
  function triangle(a, b, c, material) {
    batches[material % materials.length].push(...a, ...b, ...c);
  }
  for (let i = 0; i < faces; i++) {
    const next = (i + 1) % faces;
    triangle(lowerTip, layers[0][next], layers[0][i], i + phase);
    for (let layer = 1; layer < layers.length; layer++) {
      const below = layers[layer - 1];
      const above = layers[layer];
      triangle(below[i], below[next], above[next], i + phase);
      triangle(below[i], above[next], above[i], i + phase + 1);
    }
    triangle(upperTip, layers.at(-1)[i], layers.at(-1)[next], i + phase + 2);
  }
  let firstVertex = 0;
  for (const [index, vertices] of batches.entries()) {
    const count = vertices.length / 3;
    if (count) geometry.addGroup(firstVertex, count, index);
    firstVertex += count;
  }
  geometry.setAttribute("position", new Float32BufferAttribute(batches.flat(), 3));
  geometry.computeVertexNormals();
  return new Mesh(geometry, materials);
}

function glowTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const radius = Math.hypot(x - size / 2, y - size / 2) / (size / 2);
      const alpha = Math.max(0, Math.exp(-radius * radius * 6) - Math.exp(-6));
      data.set([255, 255, 255, 255 * alpha], (y * size + x) * 4);
    }
  }
  const texture = new DataTexture(data, size, size);
  texture.needsUpdate = true;
  return texture;
}

function lightDot(texture, size, opacity) {
  const dot = new Sprite(new SpriteMaterial({
    color: VIOLET, map: texture, transparent: true, opacity, depthWrite: false,
    blending: AdditiveBlending, toneMapped: false,
  }));
  dot.scale.setScalar(size);
  return dot;
}

function ground() {
  const material = new ShaderMaterial({
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: { color: { value: new Color(0x8661bd) } },
    vertexShader: `
      varying vec2 plane;
      void main() {
        plane = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 plane;
      uniform vec3 color;
      void main() {
        float radius = length(plane);
        vec2 cells = plane / 0.49;
        vec2 line = abs(fract(cells - 0.5) - 0.5) / max(fwidth(cells), vec2(0.0001));
        float grid = 1.0 - min(min(line.x, line.y), 1.0);
        float rings = 1.0 - smoothstep(0.005, 0.025, abs(radius - 2.9));
        rings += 0.4 * (1.0 - smoothstep(0.005, 0.025, abs(radius - 3.17)));
        float fade = (1.0 - smoothstep(2.2, 5.5, radius)) * smoothstep(2.1, 2.5, radius);
        gl_FragColor = vec4(color, (grid * 0.29 + rings * 0.50) * fade);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new Mesh(new PlaneGeometry(12, 12), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = STAGE_HEIGHT - 0.017;
  return mesh;
}

function dust() {
  let seed = 72;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const positions = Array.from({ length: 120 }, () =>
    polar(2.2 + random() * 2.8, random() * TAU, -1.48 + random() * 4.75),
  );
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions.flat(), 3));
  return new Points(geometry, new PointsMaterial({
    color: 0xc0a2f6, size: 0.019, transparent: true, opacity: 0.52, depthWrite: false,
  }));
}

export function createPodium() {
  const root = new Group();
  const base = new Group();
  const bronze = metal(0x463568, 0.29);
  const steel = metal(0x241b38, 0.37, 0.68);
  const graphite = metal(0x100c18, 0.42, 0.55);
  const glow = new MeshBasicMaterial({ color: VIOLET, toneMapped: false });
  const bright = lineMaterial(0xc094ff, 0.87);
  const dial = lineMaterial(0x9762d6, 0.53);
  const texture = glowTexture();

  base.add(
    disc(2.43, 0.15, STAGE_HEIGHT, steel),
    disc(2.32, 0.03, -1.54, bronze),
    disc(2.25, 0.16, -1.52, graphite),
    disc(2.08, 0.09, -1.38, steel),
    disc(1.86, 0.1, -1.30, graphite),
    disc(1.05, 0.045, -1.20, bronze),
    disc(0.91, 0.046, -1.18, graphite),
    arc(2.345, -1.516, 0, TAU, dial),
    arc(2.08, -1.318, 0, TAU, dial),
    arc(1.845, -1.197, 0, TAU, bright),
    arc(0.95, -1.148, 0, TAU, bright),
    ticks(1.89, -1.288, 90, dial, 0, TAU, 0.1),
  );
  for (let i = 0; i < 8; i++) {
    const start = i * TAU / 8 + 0.035;
    const indicator = band(2.26, 2.31, start, start + 0.34, 0.013, glow);
    indicator.position.y = -1.528;
    base.add(indicator);
  }

  const suspension = new Group();
  const halo = new Group();
  halo.position.y = 0.43;
  const outer = new Group();
  outer.position.y = 0.29;
  outer.rotation.z = -0.31;
  outer.rotation.x = 0.14;
  outer.add(arc(2.51, 0, 0, TAU, lineMaterial(0x775eaa, 0.35)), ticks(2.53, 0, 75, dial, 0, TAU, 0.07));
  const satellites = [];
  for (let i = 0; i < 3; i++) {
    const start = i * TAU / 3 + 0.36;
    const end = start + 1.26;
    halo.add(
      band(1.93, 2.13, start, end, 0.072, [bronze, steel]),
      arc(2.146, 0.065, start, end, bright),
      arc(1.916, 0.05, start, end, dial),
      ticks(1.96, 0.083, 14, bright, start + 0.05, end, 0.12),
      arc(2.23, 0.03, end + 0.11, end + 0.55, dial),
    );
    const bracket = band(2.36, 2.52, start + 0.16, start + 0.48, 0.046, steel);
    outer.add(bracket, arc(2.527, 0.046, start + 0.16, start + 0.48, bright));
    const satellite = lightDot(texture, i === 0 ? 0.41 : 0.26, 0.8);
    satellites.push(satellite);
    halo.add(satellite);
  }

  const gem = new Group();
  const facets = [
    metal(0x3e226c, 0.28, 0.65),
    metal(0x8755d9, 0.24, 0.58),
    metal(0x573897, 0.31, 0.79),
    metal(0xa779ef, 0.23, 0.48),
    metal(0x291747, 0.25, 0.66),
    metal(0x7045bb, 0.27, 0.67),
  ];
  const upper = facetedCore([
    { radius: 1.04, y: 0.42, turn: 0.04 },
    { radius: 1.16, y: 0.65, turn: 0.11 },
  ], [0, 0.42, 0], [-0.24, 2.07, 0.06], facets, 0);
  const lower = facetedCore([
    { radius: 0.78, y: -0.12, turn: 0.29, x: 0.045 },
    { radius: 1.09, y: 0.32, turn: 0.07 },
  ], [0.15, -1.02, -0.05], [0, 0.32, 0], facets, 2);
  for (const half of [upper, lower]) {
    half.add(new LineSegments(new EdgesGeometry(half.geometry, 13), lineMaterial(0xe2caff, 0.48)));
    gem.add(half);
  }
  const seam = facetedCore([
    { radius: 0.9, y: 0.295, turn: 0.07 },
    { radius: 0.96, y: 0.347, turn: 0.05 },
    { radius: 0.89, y: 0.445, turn: 0.03 },
  ], [0, 0.295, 0], [0, 0.445, 0], [glow], 0);
  const seamGlow = lightDot(texture, 2.6, 0.24);
  seamGlow.position.y = 0.39;
  gem.add(seam, seamGlow);

  const groundGlow = new Mesh(new PlaneGeometry(7, 7), new MeshBasicMaterial({
    color: 0x8452df, map: texture, transparent: true, opacity: 0.16, depthWrite: false,
    blending: AdditiveBlending, toneMapped: false,
  }));
  groundGlow.position.y = STAGE_HEIGHT - 0.014;
  groundGlow.rotation.x = -Math.PI / 2;
  const particles = dust();
  suspension.add(outer, halo, gem);
  root.add(ground(), groundGlow, particles, base, suspension);

  function pose(seconds) {
    gem.position.y = 0.095 + Math.sin(seconds * 1.4) * 0.10;
    gem.rotation.set(Math.sin(seconds * 0.7) * 0.05, 0.49 + seconds * 0.29, -0.09);
    halo.rotation.set(0.36, 0.2 - seconds * 0.27, 0.24 + Math.sin(seconds * 0.8) * 0.14);
    outer.rotation.y = -0.2 + seconds * 0.085;
    outer.rotation.z = -0.31 + Math.sin(seconds * 0.55) * 0.13;
    particles.rotation.y = seconds * 0.06;
    satellites.forEach((dot, index) => {
      dot.position.set(...polar(2.18, -0.7 + index * TAU / 3 + seconds * 0.85, 0.13));
    });
  }

  pose(0);
  return { root, pose };
}
