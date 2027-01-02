// Page of the overlay window that src-tauri/src/world_overlay.rs keeps on top of the game.
import { WorldReader } from "./components/world-overlay/gameState";
import { drawOverlay } from "./components/world-overlay/draw";
import { loadWorldOverlaySettings, WORLD_OVERLAY_SETTINGS_KEY } from "./components/world-overlay/settings";

const canvas = document.getElementById("overlay") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const reader = new WorldReader();

let settings = loadWorldOverlaySettings();
// On the whole canvas, so that overlapping lines and fills don't add up
const applyTransparency = () => { canvas.style.opacity = String(1 - settings.transparency / 100); };
applyTransparency();
window.addEventListener("storage", event => {
  if (event.key !== WORLD_OVERLAY_SETTINGS_KEY) return;
  settings = loadWorldOverlaySettings();
  applyTransparency();
});

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));

async function run() {
  for (;;) {
    const world = await reader.read().catch(() => null);
    await nextFrame();

    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(window.innerWidth * dpr);
    const height = Math.round(window.innerHeight * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (world) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawOverlay(ctx, window.innerWidth, window.innerHeight, world, settings);
    } else {
      await sleep(200);
    }
  }
}

void run();
