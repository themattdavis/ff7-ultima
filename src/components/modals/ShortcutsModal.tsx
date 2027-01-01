import { Modal } from "@/components/Modal";
import { shortcutKeyFromEvent, useShortcuts } from "@/useShortcuts";
import { FF7 } from "@/useFF7";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { formatKeyForDisplay } from "@/lib/utils";

interface ShortcutsContentProps {
  ff7: FF7;
}

export function ShortcutsContent({ ff7 }: ShortcutsContentProps) {
  const { 
    shortcuts, 
    listeningFor, 
    failedKeys,
    startListening, 
    stopListening, 
    updateShortcut
  } = useShortcuts();
  const [unsupportedKey, setUnsupportedKey] = useState(false);

  // Closing the modal or switching tab while "Press key..." is showing abandons the capture. Without this
  // it stays active forever and no shortcut is registered again.
  useEffect(() => stopListening, []);

  useEffect(() => {
    setUnsupportedKey(false);

    const handleKeyDown = async (e: KeyboardEvent) => {
      if (!listeningFor) return;

      // Keep the key from also reaching the modal (ESC would close it, Tab would move focus)
      e.preventDefault();
      e.stopPropagation();

      // If ESC, unbind the shortcut
      if (e.key === "Escape") {
        await updateShortcut(listeningFor, "");
        stopListening();
        return;
      }

      // Skip if only modifier key was pressed
      if (["Control", "Alt", "Shift", "AltGraph", "Meta"].includes(e.key)) {
        return;
      }

      const combo = shortcutKeyFromEvent(e);
      if (!combo) {
        setUnsupportedKey(true); // keep listening for another key
        return;
      }

      await updateShortcut(listeningFor, combo);
      stopListening();
    };

    if (listeningFor) {
      window.addEventListener('keydown', handleKeyDown, true);
      // Going back to the game without picking a key also abandons the capture
      window.addEventListener('blur', stopListening);
      return () => {
        window.removeEventListener('keydown', handleKeyDown, true);
        window.removeEventListener('blur', stopListening);
      };
    }
  }, [listeningFor]);

  return (
    <div className="space-y-4">
      <div className="text-slate-400 text-xs">
        Click on an action to bind a shortcut to it. Press ESC while binding to unbind the action.
      </div>
      {shortcuts.some(s => s.key && failedKeys.has(s.key)) && (
        <div className="text-amber-400 text-xs">
          Keys in amber couldn't be registered, usually because another program already uses them. Pick a different key.
        </div>
      )}
      <div className="h-[60vh] min-h-[200px] overflow-y-auto pr-2">
        <div className="space-y-0.5">
          {shortcuts.map((shortcut) => (
            <button
              key={shortcut.action}
              onClick={() => startListening(shortcut.action)}
              className={cn(
                "w-full px-2 py-1 rounded text-left hover:bg-slate-800/50 ring-0 outline-none",
                listeningFor === shortcut.action && "bg-slate-800"
              )}
            >
              <div className="flex justify-between items-center">
                <div>{shortcut.action}</div>
                <div
                  className={cn(
                    "px-2 py-0.5 min-w-20 text-xs rounded text-center",
                    listeningFor === shortcut.action 
                      ? "bg-slate-700 animate-pulse" 
                      : shortcut.key 
                        ? cn("bg-slate-800", failedKeys.has(shortcut.key) && "text-amber-400")
                        : "bg-gray-900/50"
                  )}
                  title={shortcut.key ? failedKeys.get(shortcut.key) : undefined}
                >
                  {listeningFor === shortcut.action 
                    ? (unsupportedKey ? "Can't use that key, try another" : "Press key...")
                    : shortcut.key 
                      ? formatKeyForDisplay(shortcut.key)
                      : "Unbound"
                  }
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

interface ShortcutsModalProps {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  ff7: FF7;
}

export function ShortcutsModal({ isOpen, setIsOpen, ff7 }: ShortcutsModalProps) {
  return (
    <Modal
      open={isOpen}
      setIsOpen={setIsOpen}
      title="Keyboard Shortcuts"
      size="md"
      callback={() => {}}
      disableClose={false}
    >
      <ShortcutsContent ff7={ff7} />
    </Modal>
  );
} 