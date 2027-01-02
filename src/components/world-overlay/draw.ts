import { LOCATION_COLORS } from "../map/constants";
import { CHUNK_SIZE, fitViewport, groundHeight, positionToChunk, projectChunk, Viewport } from "./projection";
import { WorldSnapshot } from "./gameState";
import { WorldOverlaySettings } from "./settings";

const FONT = "ui-monospace, Consolas, monospace";
const MIN_LABEL_AREA = 450; // px², smaller triangles don't get a number
const MAX_TRIANGLE_LABELS = 400;
const PLAYER_COLOR = "#ff40ff";
const CHUNK_COLOR = "#ffe600";
const COLLISION_COLOR = "#00e5ff";
const COLLISION_LINE_STEPS = 8;

const terrainColor = (terrain: number) => LOCATION_COLORS.overworld[terrain] ?? "#ffffff";

function outlinedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
}

// The points the game checks when the player moves: the player's position and one in each map direction.
function drawCollision(ctx: CanvasRenderingContext2D, view: Viewport, world: WorldSnapshot) {
  if (!world.collision) return;
  const { x, y, z, distance } = world.collision;

  const project = (px: number, pz: number): [number, number] | null => {
    const { chunkX, chunkZ, localX, localZ } = positionToChunk(px, pz);
    const mesh = world.chunks.find(c => c.x === chunkX && c.z === chunkZ)?.mesh;
    const ground = mesh ? groundHeight(mesh.vertices, mesh.triangles, localX, localZ, y) : null;
    const point = projectChunk(world.camera, chunkX, chunkZ, Int16Array.of(localX, ground ?? y, localZ, 0));
    return point.w[0] > 0.5
      ? [point.x[0] * view.scaleX + view.offsetX, point.y[0] * view.scaleY + view.offsetY]
      : null;
  };

  const lines = new Path2D();
  const dots = new Path2D();
  for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const end = project(x + dx * distance, z + dz * distance);
    if (end) {
      dots.moveTo(end[0] + 3.5, end[1]);
      dots.arc(end[0], end[1], 3.5, 0, Math.PI * 2);
    }
    if (!dx && !dz) continue;
    // In short steps, so that the line follows the ground
    for (let i = 0, started = false; i <= COLLISION_LINE_STEPS; i++) {
      const step = (i / COLLISION_LINE_STEPS) * distance;
      const point = project(x + dx * step, z + dz * step);
      if (point) lines[started ? "lineTo" : "moveTo"](...point);
      started = point !== null;
    }
  }

  ctx.strokeStyle = "#000";
  ctx.lineWidth = 4;
  ctx.stroke(lines);
  ctx.strokeStyle = COLLISION_COLOR;
  ctx.lineWidth = 2;
  ctx.stroke(lines);
  ctx.fillStyle = COLLISION_COLOR;
  ctx.fill(dots);
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 1;
  ctx.stroke(dots);
}

// `width` and `height` are the window's size in CSS pixels, which the context is scaled to.
export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  world: WorldSnapshot,
  settings: WorldOverlaySettings,
) {
  const view = fitViewport(width, height, world.gameX, world.gameWidth, settings.stretch);
  ctx.save();
  ctx.beginPath();
  ctx.rect(view.left, view.top, view.width, view.height);
  ctx.clip();
  ctx.lineJoin = "round";

  // One path per terrain type: far fewer draw calls than one per triangle
  const byTerrain = new Map<number, Path2D>();
  const borders = new Path2D();
  let playerPath: Path2D | null = null;
  const triangleLabels: { text: string; x: number; y: number; area: number }[] = [];
  const chunkLabels: { text: string; x: number; y: number }[] = [];

  for (const chunk of world.chunks) {
    const { vertices, triangles, triangleCount } = chunk.mesh;
    const projected = projectChunk(world.camera, chunk.x, chunk.z, vertices);
    const sx = (i: number) => projected.x[i] * view.scaleX + view.offsetX;
    const sy = (i: number) => projected.y[i] * view.scaleY + view.offsetY;
    const isPlayerChunk = world.player?.chunkX === chunk.x && world.player.chunkZ === chunk.z;
    let centre = -1;
    let centreDistance = Infinity;

    for (let t = 0; t < triangleCount; t++) {
      const [a, b, c, type] = triangles.subarray(t * 12, t * 12 + 4);
      // Same rejections as the game: behind the camera, or facing away from it
      if (!(projected.w[a] > 0.5 && projected.w[b] > 0.5 && projected.w[c] > 0.5)) continue;
      const ax = sx(a), ay = sy(a), bx = sx(b), by = sy(b), cx = sx(c), cy = sy(c);
      const area = ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
      if (area < 0) continue;
      if (Math.max(ax, bx, cx) < view.left || Math.min(ax, bx, cx) > view.left + view.width) continue;
      if (Math.max(ay, by, cy) < view.top || Math.min(ay, by, cy) > view.top + view.height) continue;

      const terrain = type & 0x1f;
      let path = byTerrain.get(terrain);
      if (!path) byTerrain.set(terrain, (path = new Path2D()));
      for (const target of isPlayerChunk && world.player!.triangle === t ? [path, (playerPath = new Path2D())] : [path]) {
        target.moveTo(ax, ay);
        target.lineTo(bx, by);
        target.lineTo(cx, cy);
        target.closePath();
      }

      if (settings.chunks) {
        for (const [p, q] of [[a, b], [b, c], [c, a]]) {
          const px = vertices[p * 4], pz = vertices[p * 4 + 2], qx = vertices[q * 4], qz = vertices[q * 4 + 2];
          if ((px === qx && (px === 0 || px === CHUNK_SIZE)) || (pz === qz && (pz === 0 || pz === CHUNK_SIZE))) {
            borders.moveTo(sx(p), sy(p));
            borders.lineTo(sx(q), sy(q));
          }
        }
        // Label the chunk at the visible vertex closest to its middle
        for (const v of [a, b, c]) {
          const x = sx(v) - view.left, y = sy(v) - view.top;
          if (x < 40 || y < 40 || x > view.width - 40 || y > view.height - 20) continue;
          const distance = Math.hypot(vertices[v * 4] - CHUNK_SIZE / 2, vertices[v * 4 + 2] - CHUNK_SIZE / 2);
          if (distance < centreDistance) [centre, centreDistance] = [v, distance];
        }
      }
      if (settings.triangleNumbers && area >= MIN_LABEL_AREA) {
        triangleLabels.push({ text: String(t), x: (ax + bx + cx) / 3, y: (ay + by + cy) / 3, area });
      }
    }
    if (centre >= 0) chunkLabels.push({ text: `${chunk.x},${chunk.z}`, x: sx(centre), y: sy(centre) });
  }

  for (const [terrain, path] of byTerrain) {
    if (settings.terrainFill) {
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = terrainColor(terrain);
      ctx.fill(path);
    }
    if (settings.triangles) {
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 2.5;
      ctx.stroke(path);
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1;
      ctx.stroke(path);
    }
  }
  ctx.globalAlpha = 1;

  if (settings.chunks) {
    ctx.strokeStyle = CHUNK_COLOR;
    ctx.lineWidth = 2;
    ctx.stroke(borders);
  }
  if (playerPath) {
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = PLAYER_COLOR;
    ctx.fill(playerPath);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = PLAYER_COLOR;
    ctx.lineWidth = 2;
    ctx.stroke(playerPath);
  }

  if (settings.collision) drawCollision(ctx, view, world);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
  ctx.lineWidth = 3;

  ctx.font = `600 11px ${FONT}`;
  ctx.fillStyle = "#fff";
  triangleLabels.sort((p, q) => q.area - p.area);
  for (const label of triangleLabels.slice(0, MAX_TRIANGLE_LABELS)) outlinedText(ctx, label.text, label.x, label.y);

  ctx.font = `700 16px ${FONT}`;
  ctx.fillStyle = CHUNK_COLOR;
  for (const label of chunkLabels) outlinedText(ctx, label.text, label.x, label.y);

  if (world.player) {
    const { chunkX, chunkZ, triangle } = world.player;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `700 14px ${FONT}`;
    ctx.fillStyle = "#fff";
    outlinedText(ctx, `Chunk ${chunkX},${chunkZ}  Triangle ${triangle}`, view.left + 10, view.top + 10);
  }
  ctx.restore();
}
