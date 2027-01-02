// Shared between the World tab and the overlay window through localStorage (same origin), which also
// notifies the other window of changes.
export interface WorldOverlaySettings {
  triangles: boolean;
  terrainFill: boolean;
  triangleNumbers: boolean;
  chunks: boolean;
  collision: boolean;
  stretch: boolean;
  transparency: number; // percent, 0 = solid
}

// Stops short of 100 so that the overlay can't be made invisible by accident
export const MAX_TRANSPARENCY = 90;

export const WORLD_OVERLAY_SETTINGS_KEY = "ff7-ultima-world-overlay-v1";

const defaults: WorldOverlaySettings = {
  triangles: true,
  terrainFill: false,
  triangleNumbers: true,
  chunks: true,
  collision: true,
  stretch: false,
  transparency: 0,
};

export function loadWorldOverlaySettings(): WorldOverlaySettings {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(WORLD_OVERLAY_SETTINGS_KEY) ?? "{}") };
  } catch {
    return { ...defaults };
  }
}

export function saveWorldOverlaySettings(settings: WorldOverlaySettings) {
  localStorage.setItem(WORLD_OVERLAY_SETTINGS_KEY, JSON.stringify(settings));
}
