import { invoke } from "@tauri-apps/api/core";
import { chunkOffset, CHUNK_SIZE, WorldCamera } from "./projection";

// Addresses from the PC decomp of ff7.exe
const CURRENT_MODULE = 0xcbf9dc;
const WORLD_MAP_INITIALIZED = 0xde69e0; // g_WorldMapInitialized
const WORLD_MAP_IN_MENU = 0xe045ec; // g_WorldMapInMenu
const CAMERA_HEIGHT = 0xde6a04; // g_WorldCameraDeltaY
const CAMERA_TRANSLATION = 0xde6a20 + 18; // g_WorldCameraTransMatrix.t, after 9 packed shorts
const CAMERA_ROTATION = 0xdfc448; // g_WorldCameraRotMatrix
const CURVE_START = 0xe045d8; // g_WorldCurveStartDepth
const STREAM_FOCUS = 0xe04918; // g_WorldStreamFocus
const RENDER_WIDTH = 0xde68f8; // g_WorldRenderWidth
const VIEWPORT_X = 0xe2c424; // g_WorldViewportX
const PLAYER_TRIANGLE = 0xe38330; // g_WorldPlayerTerrainTriangle
const PLAYER_ACTOR = 0xe3a7d0; // g_pWorldPlayerActor
const ACTOR_POSITION = 0xc; // WorldActor.pos
const ACTOR_TYPE = 0x50; // WorldActor.actorType
const ENGINE_CONTEXT = 0xdb2bb8; // g_pGfxEngineContext
const CONTEXT_SCREEN_TRANSFORM = 0x890; // GfxEngineContext.screenTransform

// Loaded terrain chunks (WorldTerrainChunkInfo): next, triangles, vertices, normals, x, z, count, age
const CHUNK_TABLE = 0xe04610;
const CHUNK_SLOTS = 32;
const CHUNK_SLOT_SIZE = 0x18;
const TRIANGLE_SIZE = 12;
const MAX_TRIANGLES = 512;
const MAX_VERTICES = 126;

// FFNx's widescreen modes point these operands of World_ProjectMeshVertices at its own, wider viewport
const VIEWPORT_X_OPERAND = 0x75f271;
const VIEWPORT_WIDTH_OPERAND = 0x75f283;

const WORLD_MODULE = 3;
// The game checks the terrain at the player's position and at this distance from it along each map axis
// (World_WalkTerrainAndPlaceEntities)
const COLLISION_DISTANCE = 200;
const TINY_BRONCO = 5;
const TINY_BRONCO_COLLISION_DISTANCE = 350;
// The game draws the chunks up to 2 away from the one the player is in
const DRAW_DISTANCE = 2.6 * CHUNK_SIZE;
const MESH_MAX_AGE_MS = 1000;

type Range = [address: number, size: number];

const readRanges = async (ranges: Range[]): Promise<DataView[]> => {
  const result = await invoke<number[][]>("read_memory_ranges", { ranges });
  return result.map(bytes => new DataView(Uint8Array.from(bytes).buffer));
};

const isPointer = (value: number) => value >= 0x10000 && value < 0xffff0000;

export interface ChunkMesh {
  vertices: Int16Array; // x, y, z, padding
  triangles: Uint8Array; // TRIANGLE_SIZE bytes each: three vertex indices, terrain, texture data
  triangleCount: number;
}

export interface LoadedChunk {
  x: number;
  z: number;
  mesh: ChunkMesh;
}

export interface WorldSnapshot {
  camera: WorldCamera;
  chunks: LoadedChunk[];
  player: { chunkX: number; chunkZ: number; triangle: number } | null;
  collision: { x: number; y: number; z: number; distance: number } | null; // world position
  gameX: number; // visible horizontal range, see fitViewport
  gameWidth: number;
}

interface CachedMesh {
  mesh: ChunkMesh;
  readAt: number;
}

export class WorldReader {
  private meshes = new Map<string, CachedMesh>();
  private context = 0;
  private actor = 0;
  private wideX = 0;
  private wideWidth = 0;

  // Null while there is no world map on screen.
  async read(): Promise<WorldSnapshot | null> {
    const ranges: Range[] = [
      [CURRENT_MODULE, 1],
      [WORLD_MAP_INITIALIZED, 4],
      [WORLD_MAP_IN_MENU, 4],
      [CAMERA_HEIGHT, 4],
      [CAMERA_TRANSLATION, 12],
      [CAMERA_ROTATION, 18],
      [CURVE_START, 4],
      [STREAM_FOCUS, 12],
      [RENDER_WIDTH, 4],
      [VIEWPORT_X, 4],
      [PLAYER_TRIANGLE, 4],
      [CHUNK_TABLE, CHUNK_SLOTS * CHUNK_SLOT_SIZE],
      [ENGINE_CONTEXT, 4],
      [VIEWPORT_X_OPERAND, 4],
      [VIEWPORT_WIDTH_OPERAND, 4],
      [PLAYER_ACTOR, 4],
    ];
    // Pointers are only known after the first read. Returns where the range will be in the result.
    const addRange = (pointer: number, offset: number, size: number) =>
      pointer ? ranges.push([pointer + offset, size]) - 1 : -1;
    const screenIndex = addRange(this.context, CONTEXT_SCREEN_TRANSFORM, 64);
    const wideXIndex = addRange(this.wideX, 0, 4);
    const wideWidthIndex = addRange(this.wideWidth, 0, 4);
    const positionIndex = addRange(this.actor, ACTOR_POSITION, 12);
    const typeIndex = addRange(this.actor, ACTOR_TYPE, 1);

    let views: DataView[];
    try {
      views = await readRanges(ranges);
    } catch (e) {
      // The game closed, or the remembered pointers belong to an earlier run of it
      this.context = this.actor = this.wideX = this.wideWidth = 0;
      throw e;
    }
    const [
      module, initialized, inMenu, height, translation, rotation, curve, focus, renderWidth, viewportX,
      playerTriangle, table, context, wideXOperand, wideWidthOperand, playerActor,
    ] = views;

    if (module.getUint8(0) !== WORLD_MODULE || !initialized.getInt32(0, true) || inMenu.getInt32(0, true)) return null;

    const contextPointer = context.getUint32(0, true);
    const wideX = wideXOperand.getUint32(0, true);
    const wideWidth = wideWidthOperand.getUint32(0, true);
    const isWide = wideX !== VIEWPORT_X && wideWidth !== RENDER_WIDTH && isPointer(wideX) && isPointer(wideWidth);
    const actor = isPointer(playerActor.getUint32(0, true)) ? playerActor.getUint32(0, true) : 0;
    if (contextPointer !== this.context || (isWide ? wideX : 0) !== this.wideX || actor !== this.actor) {
      this.context = isPointer(contextPointer) ? contextPointer : 0;
      this.actor = actor;
      this.wideX = isWide ? wideX : 0;
      this.wideWidth = isWide ? wideWidth : 0;
      return this.context ? this.read() : null;
    }

    const camera: WorldCamera = {
      rotation: Array.from({ length: 9 }, (_, i) => rotation.getInt16(i * 2, true)),
      translation: [0, 4, 8].map(offset => translation.getInt32(offset, true)),
      height: height.getInt32(0, true),
      focusX: focus.getInt32(0, true),
      focusZ: focus.getInt32(8, true),
      curveStart: curve.getInt32(0, true),
      screenCenterX: (renderWidth.getUint32(0, true) >>> 1) + viewportX.getInt32(0, true),
      screen: Array.from({ length: 16 }, (_, i) => views[screenIndex].getFloat32(i * 4, true)),
    };

    let gameX = 0;
    let gameWidth = 640;
    if (this.wideX) {
      const x = views[wideXIndex].getInt32(0, true);
      const width = views[wideWidthIndex].getInt32(0, true);
      if (x <= 0 && width >= 640 && width <= 1280) [gameX, gameWidth] = [x, width];
    }

    let collision: WorldSnapshot["collision"] = null;
    if (this.actor) {
      const position = views[positionIndex];
      collision = {
        x: position.getInt32(0, true),
        y: position.getInt32(4, true),
        z: position.getInt32(8, true),
        distance: views[typeIndex].getUint8(0) === TINY_BRONCO ? TINY_BRONCO_COLLISION_DISTANCE : COLLISION_DISTANCE,
      };
    }

    return {
      camera,
      collision,
      gameX,
      gameWidth,
      ...(await this.readChunks(table, camera, playerTriangle.getUint32(0, true))),
    };
  }

  private async readChunks(table: DataView, camera: WorldCamera, playerTriangle: number): Promise<Pick<WorldSnapshot, "chunks" | "player">> {
    const now = performance.now();
    const visible: { x: number; z: number; key: string; triangles: number; triangleCount: number; vertices: number; vertexCount: number }[] = [];
    let player: WorldSnapshot["player"] = null;

    for (let i = 0; i < CHUNK_SLOTS; i++) {
      const slot = i * CHUNK_SLOT_SIZE;
      const triangles = table.getUint32(slot + 4, true);
      const vertices = table.getUint32(slot + 8, true);
      const vertexCount = (table.getUint32(slot + 12, true) - vertices) / 8;
      const x = table.getInt16(slot + 16, true);
      const z = table.getInt16(slot + 18, true);
      const triangleCount = table.getInt16(slot + 20, true);
      if (!isPointer(triangles) || !isPointer(vertices) || x < 0 || z < 0) continue;
      if (triangleCount <= 0 || triangleCount > MAX_TRIANGLES) continue;
      if (!Number.isInteger(vertexCount) || vertexCount <= 0 || vertexCount > MAX_VERTICES) continue;

      const triangle = (playerTriangle - triangles) / TRIANGLE_SIZE;
      if (Number.isInteger(triangle) && triangle >= 0 && triangle < triangleCount) {
        player = { chunkX: x, chunkZ: z, triangle };
      }

      const [dx, dz] = chunkOffset(camera, x, z);
      if (Math.abs(dx + CHUNK_SIZE / 2) > DRAW_DISTANCE || Math.abs(dz + CHUNK_SIZE / 2) > DRAW_DISTANCE) continue;
      visible.push({ x, z, triangles, triangleCount, vertices, vertexCount, key: [x, z, triangles, vertices, triangleCount].join() });
    }

    // Meshes only change when a slot is reused, so they are kept and just refreshed now and then
    const stale = visible.filter(c => now - (this.meshes.get(c.key)?.readAt ?? -Infinity) > MESH_MAX_AGE_MS);
    if (stale.length) {
      const data = await readRanges(stale.flatMap((c): Range[] => [
        [c.triangles, c.triangleCount * TRIANGLE_SIZE],
        [c.vertices, c.vertexCount * 8],
      ]));
      stale.forEach((c, i) => {
        this.meshes.set(c.key, {
          readAt: now,
          mesh: {
            triangles: new Uint8Array(data[i * 2].buffer),
            vertices: new Int16Array(data[i * 2 + 1].buffer),
            triangleCount: c.triangleCount,
          },
        });
      });
      const keep = new Set(visible.map(c => c.key));
      for (const key of this.meshes.keys()) if (!keep.has(key)) this.meshes.delete(key);
    }

    return { player, chunks: visible.map(c => ({ x: c.x, z: c.z, mesh: this.meshes.get(c.key)!.mesh })) };
  }
}
