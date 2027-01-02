import { useCallback, useEffect, useRef, useState } from "react";
import { Window } from "@tauri-apps/api/window";
import { Webview } from "@tauri-apps/api/webview";
import { listen } from "@tauri-apps/api/event";
import { FF7 } from "@/useFF7";
import { GameModule } from "@/types";
import { readMemory, readMemoryBuffer, DataType } from "@/memory";

interface FieldGeometry {
  walkmeshBuffer: number[];
  gatewaysBuffer: number[];
}

const sameBytes = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

// Owns the walkmesh viewer window: opens it, feeds it the current field and applies models dragged in it.
// Call this from Home, not from a tab, so that the window stays open and live when the tab changes.
// Returns the function that opens (or focuses) the window.
export function useWalkmeshViewer(ff7: FF7) {
  const [viewerWindow, setViewerWindow] = useState<Window | null>(null);
  const [viewerWebview, setViewerWebview] = useState<Webview | null>(null);
  const [geometry, setGeometry] = useState<FieldGeometry | null>(null);

  const ff7Ref = useRef(ff7);
  ff7Ref.current = ff7;

  const { fieldId, fieldName, fieldModels, currentModule } = ff7.gameState;
  const isOpen = viewerWebview !== null;
  // Outside the field (world map, battle, ...) the field data is stale, so the viewer keeps the last field.
  const inField = currentModule === GameModule.Field;

  useEffect(() => {
    if (!isOpen || !inField || fieldId <= 0) return;
    let cancelled = false;

    const readGeometry = async (): Promise<FieldGeometry | null> => {
      const { addresses } = ff7Ref.current;
      const fieldDataPtr = await readMemory(addresses.field_data_ptr, DataType.Int);
      if (fieldDataPtr === 0) return null;

      const section5Offset = await readMemory(addresses.field_section_offsets + 4 * 4, DataType.Int);
      const walkmeshAddr = fieldDataPtr + 4 + section5Offset;
      const triangleCount = await readMemory(walkmeshAddr, DataType.Int);
      if (triangleCount === 0 || triangleCount > 10000) return null;
      const walkmeshBuffer = await readMemoryBuffer(walkmeshAddr, 4 + triangleCount * 24 + triangleCount * 6);

      const section8Offset = await readMemory(addresses.field_section_offsets + 7 * 4, DataType.Int);
      const gatewaysBuffer = await readMemoryBuffer(fieldDataPtr + 4 + section8Offset, 344);
      return { walkmeshBuffer, gatewaysBuffer };
    };

    // The game changes the field id before the new field file is loaded, so a single read can fail or still
    // return the previous field. Keep checking for a few seconds.
    const load = async () => {
      for (let attempt = 0; attempt < 12 && !cancelled; attempt++) {
        try {
          const next = await readGeometry();
          if (cancelled) return;
          if (next) {
            setGeometry(prev =>
              prev && sameBytes(prev.walkmeshBuffer, next.walkmeshBuffer) && sameBytes(prev.gatewaysBuffer, next.gatewaysBuffer)
                ? prev
                : next
            );
          }
        } catch (error) {
          console.warn("Failed to read walkmesh:", error);
        }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    };
    void load();

    return () => {
      cancelled = true;
    };
  }, [isOpen, inField, fieldId]);

  useEffect(() => {
    if (!viewerWebview || !geometry || !inField) return;
    viewerWebview
      .emit("field-walkmesh-data", { ...geometry, fieldModels, fieldName, fieldId })
      .catch(e => console.warn("Failed to update the walkmesh viewer:", e));
  }, [viewerWebview, geometry, inField, fieldModels, fieldName, fieldId]);

  // Models dragged in the viewer
  useEffect(() => {
    if (!isOpen) return;
    const unlisten = listen<{ modelIndex: number; x: number; y: number; z: number; triangleId: number }>(
      "field-model-position-update",
      (event) => {
        const { gameState, setFieldModelCoordinates } = ff7Ref.current;
        if (gameState.currentModule !== GameModule.Field) return;
        const { modelIndex, x, y, z, triangleId } = event.payload;
        const model = gameState.fieldModels[modelIndex];
        if (model) {
          setFieldModelCoordinates(modelIndex, x, y, triangleId >= 0 ? z : model.z, model.direction, triangleId);
        }
      }
    );

    return () => {
      unlisten.then((fn) => fn());
    };
  }, [isOpen]);

  return useCallback(async () => {
    if (viewerWindow) {
      await viewerWindow.setFocus();
      return;
    }

    const appWindow = new Window("walkmeshviewer", {
      parent: Window.getCurrent(),
      title: "Ultima - Walkmesh Viewer",
      theme: "dark",
      resizable: true,
      visible: false,
      center: true,
      width: 800,
      height: 600,
      backgroundColor: "#111212",
    });

    appWindow.once("tauri://created", () => {
      const webview = new Webview(appWindow, "walkmeshviewer", {
        url: "field-walkmesh.html",
        x: 0,
        y: 0,
        width: 800,
        height: 600,
        focus: true,
        backgroundColor: "#111212",
      });

      const resize = async () => {
        const size = await appWindow.innerSize();
        await webview.setSize(size);
      };

      webview.once("tauri://created", () => {
        resize();
        appWindow.show();
      });

      appWindow.listen("tauri://resize", resize);
      resize();

      setViewerWindow(appWindow);
      setViewerWebview(webview);

      appWindow.onCloseRequested(() => {
        setViewerWindow(null);
        setViewerWebview(null);
      });
    });
  }, [viewerWindow]);
}
