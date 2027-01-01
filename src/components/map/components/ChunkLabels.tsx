import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { MESH_SIZE, SCALE } from '../constants';
import { MapType } from '../types';

// First chunk of each map. The game's chunk coordinates are position / MESH_SIZE, and the underwater map's
// positions start at (0x18000, 0x10000) instead of 0 (see ModelOverlay).
const CHUNK_ORIGIN: Record<MapType, { x: number; z: number }> = {
  overworld: { x: 0, z: 0 },
  underwater: { x: 0x18000 / MESH_SIZE, z: 0x10000 / MESH_SIZE },
  glacier: { x: 0, z: 0 },
};

const CELL_SIZE = MESH_SIZE * SCALE;
const FONT = 'ui-monospace, Menlo, Consolas, monospace';
const FULL_LABEL_MIN_PX = 31; // pixels per chunk needed to fit "22,12"
const MIN_PX = 14; // below this nothing readable fits

interface ChunkLabelsProps {
  worldmapLength: number;
  worldmapWidth: number;
  mapType: MapType;
}

// Writes every chunk's coordinates in the top left corner of its grid cell. When zoomed out too far for that
// to fit, only the columns and rows are numbered, along the top and left edge of the map. Drawn on a 2D canvas over the
// map: that keeps the text sharp and the same size at any zoom, and there can be over a thousand labels,
// far too many for individual DOM elements. Must be inside the map's rotating group.
export function ChunkLabels({ worldmapLength, worldmapWidth, mapType }: ChunkLabelsProps) {
  const groupRef = useRef<THREE.Group>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastKeyRef = useRef('');
  const gl = useThree(state => state.gl);

  useEffect(() => {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    gl.domElement.parentElement?.appendChild(canvas);
    canvasRef.current = canvas;
    lastKeyRef.current = '';
    return () => {
      canvas.remove();
      canvasRef.current = null;
    };
  }, [gl]);

  useFrame(({ camera, size }) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !groupRef.current) return;

    // The view is straight down and orthographic, so a cell's position on screen is just
    // origin + x * right + z * down. Three projected points are enough for all cells.
    camera.updateMatrixWorld();
    groupRef.current.updateWorldMatrix(true, false);
    const toScreen = (x: number, z: number) => {
      const v = new THREE.Vector3(x, 0, z).applyMatrix4(groupRef.current!.matrixWorld).project(camera);
      return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height };
    };
    const o = toScreen(0, 0);
    const px = toScreen(CELL_SIZE, 0);
    const pz = toScreen(0, CELL_SIZE);
    const right = { x: px.x - o.x, y: px.y - o.y };
    const down = { x: pz.x - o.x, y: pz.y - o.y };

    const dpr = window.devicePixelRatio || 1;
    const key = [o.x, o.y, right.x, right.y, down.x, down.y, size.width, size.height, dpr, worldmapWidth, worldmapLength, mapType]
      .map(v => (typeof v === 'number' ? v.toFixed(2) : v))
      .join('|');
    if (key === lastKeyRef.current) return;
    lastKeyRef.current = key;

    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    const cell = Math.hypot(right.x, right.y);
    if (!(cell >= MIN_PX)) return;

    // Text runs along the cell edges, turned by less than 45 degrees either way so it stays upright
    // whichever way the map is rotated.
    const quarter = Math.PI / 2;
    const fullAngle = Math.atan2(right.y, right.x);
    const angle = fullAngle - Math.round(fullAngle / quarter) * quarter;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    const fullLabels = cell >= FULL_LABEL_MIN_PX;
    const fontSize = fullLabels ? Math.min(14, Math.max(9, cell / 4)) : Math.min(10, cell * 0.5);
    const pad = 2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `600 ${fontSize}px ${FONT}`;
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.lineWidth = Math.max(1.5, fontSize / 5);
    ctx.lineJoin = 'round';

    const origin = CHUNK_ORIGIN[mapType];
    for (let z = 0; z < worldmapLength; z++) {
      for (let x = 0; x < worldmapWidth; x++) {
        const cx = o.x + right.x * (x + 0.5) + down.x * (z + 0.5);
        const cy = o.y + right.y * (x + 0.5) + down.y * (z + 0.5);
        if (cx < -cell || cy < -cell || cx > size.width + cell || cy > size.height + cell) continue;

        let text: string;
        if (fullLabels) text = `${origin.x + x},${origin.z + z}`;
        else if (x === 0 && z === 0) continue; // its column and row number would overlap
        else if (z === 0) text = String(origin.x + x);
        else if (x === 0) text = String(origin.z + z);
        else continue;

        ctx.setTransform(dpr * cos, dpr * sin, -dpr * sin, dpr * cos, dpr * cx, dpr * cy);
        ctx.strokeText(text, -cell / 2 + pad, -cell / 2 + pad);
        ctx.fillText(text, -cell / 2 + pad, -cell / 2 + pad);
      }
    }
  });

  return <group ref={groupRef} />;
}
