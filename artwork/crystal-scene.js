import {
  ACESFilmicToneMapping, DirectionalLight, HemisphereLight, PerspectiveCamera, PMREMGenerator,
  PointLight, Scene, WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createPodium } from './podium-model.js';

const distance = 9.6;
const focusY = -0.25;

function illuminate(scene, renderer) {
  const room = new RoomEnvironment();
  const generator = new PMREMGenerator(renderer);
  const reflections = generator.fromScene(room, 0.04);
  scene.environment = reflections.texture;
  scene.environmentIntensity = 0.72;
  room.dispose();
  generator.dispose();

  const key = new DirectionalLight(0xf5eaff, 3.1);
  key.position.set(-3, 6, 4);
  const rim = new DirectionalLight(0xa36bff, 3.1);
  rim.position.set(3.5, 1.8, -4);
  const fill = new DirectionalLight(0xe0d8ff, 1.55);
  fill.position.set(5, 3.7, 4);
  const uplight = new PointLight(0xbb7dff, 7, 4, 2);
  uplight.position.set(0, -0.86, 0.3);
  scene.add(key, fill, rim, uplight, new HemisphereLight(0xeee1ff, 0x312045, 1.5));
  return reflections;
}

export function createCrystalScene(canvas, context) {
  const renderer = new WebGLRenderer({ canvas, context, alpha: true });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new Scene();
  const camera = new PerspectiveCamera(35, 1, 0.1, 30);
  const podium = createPodium();
  scene.add(podium.root);
  const reflections = illuminate(scene, renderer);

  return {
    resize(width, height) {
      const aspect = width / height;
      camera.aspect = aspect;
      camera.fov = 35 + Math.max(0, 1.35 - aspect) * 22;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    },
    draw(seconds, yaw, pitch) {
      const horizontal = Math.cos(pitch) * distance;
      camera.position.set(Math.sin(yaw) * horizontal, focusY + Math.sin(pitch) * distance, Math.cos(yaw) * horizontal);
      camera.lookAt(0, focusY, 0);
      podium.pose(seconds);
      renderer.render(scene, camera);
    },
    dispose() {
      const resources = new Set();
      scene.traverse(object => {
        if (object.geometry) resources.add(object.geometry);
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (!material) continue;
          resources.add(material);
          if (material.map) resources.add(material.map);
        }
      });
      for (const resource of resources) resource.dispose();
      reflections.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
