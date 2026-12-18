/**
 * A rotating, lit 3D sphere whose surface is the planet's real,
 * continuously-evolving chemistry (via sphere-texture.ts), using
 * three.js -- the project's first runtime (non-dev) dependency,
 * chosen over a hand-rolled software rasterizer because a convincing
 * lit, displaced sphere is exactly what a real 3D engine is for, and
 * reimplementing one here would just be a worse three.js.
 *
 * Deliberately NOT unit-tested at this layer: it needs a real WebGL
 * context, which this project's node-based vitest environment does
 * not provide. Verified instead the same way every other canvas/visual
 * feature in this project has been -- live, in an actual browser, via
 * a screenshot. The texture math it consumes (sphere-texture.ts) is
 * unit-tested directly.
 */
import * as THREE from "three";
import { buildSphereTexture } from "./sphere-texture";
import type { FieldChannelName } from "@core/types";
import type { GrayScottState } from "@ias/reaction-diffusion";

export interface SphereRenderer {
  /** Re-reads the given channels (and, for a gas giant, its real
   * atmosphere field -- see sphere-texture.ts's own doc comment for how
   * it's composited) and uploads a fresh texture + bump map. Call this
   * whenever the simulation has moved enough ticks to be worth a
   * visible update -- not necessarily every tick. */
  update(channels: Record<FieldChannelName, Float64Array>, resolution: number, atmosphere?: GrayScottState): void;
  /** Advances rotation and renders one frame. Call once per
   * requestAnimationFrame tick. */
  renderFrame(): void;
  dispose(): void;
}

const TEXTURE_WIDTH = 256;
const TEXTURE_HEIGHT = 128;

export function createSphereRenderer(container: HTMLElement): SphereRenderer {
  const width = container.clientWidth || 400;
  const height = container.clientHeight || 400;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070d);

  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
  camera.position.set(0, 0, 3.2);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.appendChild(renderer.domElement);

  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(4, 2, 5);
  scene.add(key);
  scene.add(new THREE.AmbientLight(0x404060, 1.1));

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = TEXTURE_WIDTH;
  colorCanvas.height = TEXTURE_HEIGHT;
  const colorCtx = colorCanvas.getContext("2d")!;
  const colorTexture = new THREE.CanvasTexture(colorCanvas);
  colorTexture.wrapS = THREE.RepeatWrapping;
  colorTexture.colorSpace = THREE.SRGBColorSpace;

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = TEXTURE_WIDTH;
  bumpCanvas.height = TEXTURE_HEIGHT;
  const bumpCtx = bumpCanvas.getContext("2d")!;
  const bumpTexture = new THREE.CanvasTexture(bumpCanvas);
  bumpTexture.wrapS = THREE.RepeatWrapping;

  // Real sphere geometry at moderate subdivision -- enough that the
  // bump map actually displaces visible geometry detail, not just a
  // flat-shaded low-poly ball with a painted-on bump illusion.
  const geometry = new THREE.SphereGeometry(1, 96, 96);
  const material = new THREE.MeshStandardMaterial({
    map: colorTexture,
    bumpMap: bumpTexture,
    bumpScale: 0.035,
    roughness: 0.85,
    metalness: 0.05,
  });
  const mesh = new THREE.Mesh(geometry, material);
  scene.add(mesh);

  function update(channels: Record<FieldChannelName, Float64Array>, resolution: number, atmosphere?: GrayScottState): void {
    const tex = buildSphereTexture(channels, resolution, TEXTURE_WIDTH, TEXTURE_HEIGHT, atmosphere);
    const colorImage = colorCtx.createImageData(TEXTURE_WIDTH, TEXTURE_HEIGHT);
    colorImage.data.set(tex.color);
    colorCtx.putImageData(colorImage, 0, 0);
    colorTexture.needsUpdate = true;

    const bumpImage = bumpCtx.createImageData(TEXTURE_WIDTH, TEXTURE_HEIGHT);
    for (let i = 0; i < tex.bump.length; i++) {
      const gray = Math.round((tex.bump[i] ?? 0) * 255);
      bumpImage.data[i * 4] = gray;
      bumpImage.data[i * 4 + 1] = gray;
      bumpImage.data[i * 4 + 2] = gray;
      bumpImage.data[i * 4 + 3] = 255;
    }
    bumpCtx.putImageData(bumpImage, 0, 0);
    bumpTexture.needsUpdate = true;
  }

  function renderFrame(): void {
    mesh.rotation.y += 0.0025;
    renderer.render(scene, camera);
  }

  function dispose(): void {
    geometry.dispose();
    material.dispose();
    colorTexture.dispose();
    bumpTexture.dispose();
    renderer.dispose();
    container.removeChild(renderer.domElement);
  }

  return { update, renderFrame, dispose };
}
