// Projects world map chunks to the screen exactly like the game does. Follows ff7.exe's
// World_SetViewTransformForPosition (0x74D33A) and World_UploadMeshVertices (0x75F0AD).

export const CHUNK_SIZE = 8192;
const MAP_CHUNKS_X = 36;
const MAP_CHUNKS_Z = 28;
// The game only bends this many vertices of a chunk down towards the horizon
const CURVED_VERTICES = 121;

export interface WorldCamera {
  rotation: ArrayLike<number>; // 3x3, 4096 = 1.0
  translation: ArrayLike<number>; // 3
  height: number; // g_WorldCameraDeltaY
  focusX: number; // world position the view is centred on
  focusZ: number;
  curveStart: number; // depth / 4 where the ground starts to bend down
  screenCenterX: number;
  screen: ArrayLike<number>; // 4x4, view space to 640x480 screen space
}

export interface ProjectedVertices {
  x: Float32Array; // in the game's 640x480 screen space
  y: Float32Array;
  w: Float32Array; // <= 0: behind the camera
}

// Shortest distance on a map that wraps around
export function wrapDelta(delta: number, size: number): number {
  return delta - Math.round(delta / size) * size;
}

export function chunkOffset(camera: WorldCamera, chunkX: number, chunkZ: number): [number, number] {
  return [
    wrapDelta(chunkX * CHUNK_SIZE - camera.focusX, MAP_CHUNKS_X * CHUNK_SIZE),
    wrapDelta(chunkZ * CHUNK_SIZE - camera.focusZ, MAP_CHUNKS_Z * CHUNK_SIZE),
  ];
}

// `vertices` holds x, y, z and a padding value per vertex, relative to the chunk.
export function projectChunk(camera: WorldCamera, chunkX: number, chunkZ: number, vertices: Int16Array): ProjectedVertices {
  const r = Array.from({ length: 9 }, (_, i) => camera.rotation[i] / 4096);
  const s = camera.screen;
  const [dx, dz] = chunkOffset(camera, chunkX, chunkZ);
  const dy = (-camera.height << 16) >> 16; // stored as a short
  const t = [0, 1, 2].map(i =>
    Math.trunc(r[i * 3] * dx + r[i * 3 + 1] * dy + r[i * 3 + 2] * dz) + camera.translation[i]
  );

  const count = vertices.length >> 2;
  const out: ProjectedVertices = { x: new Float32Array(count), y: new Float32Array(count), w: new Float32Array(count) };

  for (let i = 0; i < count; i++) {
    const vx = vertices[i * 4];
    let vy = vertices[i * 4 + 1];
    const vz = vertices[i * 4 + 2];

    // The second pass is for vertices that the curvature moves
    for (let pass = 0; pass < 2; pass++) {
      const x = r[0] * vx + r[1] * vy + r[2] * vz + t[0];
      const y = r[3] * vx + r[4] * vy + r[5] * vz + t[1];
      const z = r[6] * vx + r[7] * vy + r[8] * vz + t[2];
      const w = s[3] * x + s[7] * y + s[11] * z + s[15];
      out.x[i] = (s[0] * x + s[4] * y + s[8] * z + s[12]) / w;
      out.y[i] = (s[1] * x + s[5] * y + s[9] * z + s[13]) / w;
      out.w[i] = w;

      const depth = (Math.round(z) >> 2) - camera.curveStart;
      if (pass === 1 || depth <= 0 || i >= CURVED_VERTICES) break;
      vy -= (depth / 64 + Math.abs(Math.round(out.x[i]) - camera.screenCenterX) / 32) ** 2;
    }
  }
  return out;
}

// Height of the ground at a position inside a chunk. Where surfaces overlap (bridges, cliffs) it is the one
// closest to `nearHeight`, like the game picks it. Null if there is no triangle there.
export function groundHeight(vertices: Int16Array, triangles: Uint8Array, x: number, z: number, nearHeight: number): number | null {
  let best: number | null = null;
  for (let t = 0; t < triangles.length; t += 12) {
    const a = triangles[t] * 4, b = triangles[t + 1] * 4, c = triangles[t + 2] * 4;
    const ax = vertices[a], az = vertices[a + 2];
    const bx = vertices[b] - ax, bz = vertices[b + 2] - az;
    const cx = vertices[c] - ax, cz = vertices[c + 2] - az;
    const area = bx * cz - cx * bz;
    if (area === 0) continue;
    const u = ((x - ax) * cz - cx * (z - az)) / area;
    const v = (bx * (z - az) - (x - ax) * bz) / area;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const ay = vertices[a + 1];
    const height = ay + u * (vertices[b + 1] - ay) + v * (vertices[c + 1] - ay);
    if (best === null || Math.abs(height - nearHeight) < Math.abs(best - nearHeight)) best = height;
  }
  return best;
}

export function positionToChunk(x: number, z: number): { chunkX: number; chunkZ: number; localX: number; localZ: number } {
  const mod = (value: number, size: number) => ((value % size) + size) % size;
  const wrappedX = mod(x, MAP_CHUNKS_X * CHUNK_SIZE);
  const wrappedZ = mod(z, MAP_CHUNKS_Z * CHUNK_SIZE);
  return {
    chunkX: Math.floor(wrappedX / CHUNK_SIZE),
    chunkZ: Math.floor(wrappedZ / CHUNK_SIZE),
    localX: wrappedX % CHUNK_SIZE,
    localZ: wrappedZ % CHUNK_SIZE,
  };
}

export interface Viewport {
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
  left: number; // picture area inside the window
  top: number;
  width: number;
  height: number;
}

// Where the game's picture is inside its window. gameX/gameWidth is the horizontal range of screen
// coordinates that is visible: 0..640 normally, wider (starting below 0) in FFNx's widescreen modes.
export function fitViewport(windowWidth: number, windowHeight: number, gameX: number, gameWidth: number, stretch: boolean): Viewport {
  const aspect = gameWidth <= 640 ? 4 / 3 : gameWidth <= 768 ? 16 / 10 : 16 / 9;
  let width = windowWidth;
  let height = windowHeight;
  if (!stretch) {
    if (windowWidth / windowHeight > aspect) width = windowHeight * aspect;
    else height = windowWidth / aspect;
  }
  const left = (windowWidth - width) / 2;
  const top = (windowHeight - height) / 2;
  const scaleX = width / gameWidth;
  const scaleY = height / 480;
  return { scaleX, scaleY, offsetX: left - gameX * scaleX, offsetY: top, left, top, width, height };
}
