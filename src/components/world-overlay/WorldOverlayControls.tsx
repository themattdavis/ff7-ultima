import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Row from "@/components/Row";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { loadWorldOverlaySettings, MAX_TRANSPARENCY, saveWorldOverlaySettings, WorldOverlaySettings } from "./settings";

type ToggleKey = Exclude<keyof WorldOverlaySettings, "transparency">;

const OPTIONS: { key: ToggleKey; label: string; title?: string }[] = [
  { key: "triangles", label: "Triangles" },
  { key: "triangleNumbers", label: "Triangle numbers" },
  { key: "chunks", label: "Chunks" },
  { key: "collision", label: "Player collision", title: "The five points the game checks against the terrain when you move" },
  { key: "terrainFill", label: "Fill by terrain" },
  { key: "stretch", label: "Stretched picture", title: "Turn on if your game stretches its picture to fill the window" },
];

// Switch and options for the mesh overlay on the game window. The window itself belongs to the backend,
// so it stays open when this unmounts.
export function WorldOverlayControls() {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState(loadWorldOverlaySettings);

  useEffect(() => {
    invoke<boolean>("is_world_overlay_open").then(setEnabled).catch(() => {});
  }, []);

  const toggle = async (checked: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await invoke("set_world_overlay", { enabled: checked });
      setEnabled(checked);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const change = (changes: Partial<WorldOverlaySettings>) => {
    const next = { ...settings, ...changes };
    setSettings(next);
    saveWorldOverlaySettings(next);
  };

  return (
    <div>
      <Row label="Show mesh on game window">
        <Switch checked={enabled} disabled={busy} onCheckedChange={toggle} />
      </Row>
      {error && <div className="p-1 text-xs text-red-400">{error}</div>}
      {enabled && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md bg-zinc-800 p-2 text-xs">
          {OPTIONS.map(({ key, label, title }) => (
            <label key={key} title={title} className="flex cursor-pointer items-center gap-1.5">
              <Checkbox checked={settings[key]} onCheckedChange={value => change({ [key]: value === true })} />
              {label}
            </label>
          ))}
          <div className="flex w-full items-center gap-2">
            <div>Transparency</div>
            <Slider
              value={[settings.transparency]}
              onValueChange={([transparency]) => change({ transparency })}
              min={0}
              max={MAX_TRANSPARENCY}
              step={5}
              className="w-full"
            />
            <div className="w-8 text-right">{settings.transparency}%</div>
          </div>
        </div>
      )}
    </div>
  );
}
