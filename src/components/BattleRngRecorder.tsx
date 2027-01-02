import { useEffect, useRef, useState } from "react";
import { FF7 } from "@/useFF7";
import { BattleRngSnapshot } from "@/types";

type RecordedSample = {
  elapsed_ms: number;
  timestamp: string;
  snapshot: BattleRngSnapshot;
};

export function BattleRngRecorder(props: { ff7: FF7 }) {
  const [recording, setRecording] = useState(false);
  const [sampleCount, setSampleCount] = useState(0);
  const [latest, setLatest] = useState<RecordedSample | null>(null);
  const [error, setError] = useState("");

  const samplesRef = useRef<RecordedSample[]>([]);
  const startTimeRef = useRef<number>(0);
  const readingRef = useRef(false);

  const startRecording = () => {
    samplesRef.current = [];
    startTimeRef.current = performance.now();
    readingRef.current = false;

    setSampleCount(0);
    setLatest(null);
    setError("");
    setRecording(true);
  };

  const stopRecording = () => {
    setRecording(false);
  };

  useEffect(() => {
    if (!recording) return;

    let mounted = true;

    const sample = async () => {
      if (readingRef.current || !mounted) return;

      readingRef.current = true;

      try {
        const snapshot = await props.ff7.readBattleRngSnapshot();

        if (!mounted) return;

        const sampleTime = performance.now();

        const entry: RecordedSample = {
          elapsed_ms: Math.round(sampleTime - startTimeRef.current),
          timestamp: new Date().toISOString(),
          snapshot,
        };

        samplesRef.current.push(entry);

        setSampleCount(samplesRef.current.length);
        setLatest(entry);
        setError("");
      } catch (err) {
        if (mounted) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        readingRef.current = false;
      }
    };

    // Capture immediately, then poll every 20 ms.
    void sample();

    const interval = window.setInterval(() => {
      void sample();
    }, 20);

    return () => {
      mounted = false;
      window.clearInterval(interval);
    };
  }, [recording, props.ff7]);

  const exportCsv = () => {
    const samples = samplesRef.current;

    if (samples.length === 0) return;

    const tableColumns = Array.from(
      { length: 256 },
      (_, i) => `table_${i}`,
    );

    const headers = [
      "elapsed_ms",
      "timestamp",
      "active_stream",
      ...Array.from({ length: 8 }, (_, i) => `cursor_${i}`),
      "call_count",
      "system_rng",
      "offset",
      ...tableColumns,
    ];

    const rows = samples.map((entry) => {
      const snapshot = entry.snapshot;

      return [
        entry.elapsed_ms,
        entry.timestamp,
        snapshot.active_stream,
        ...snapshot.cursors,
        snapshot.call_count,
        snapshot.system_rng ?? "",
        snapshot.offset ?? "",
        ...snapshot.random_table,
      ];
    });

    const csv = [
      headers.join(","),
      ...rows.map((row) => row.join(",")),
    ].join("\r\n");

    const blob = new Blob([csv], {
      type: "text/csv;charset=utf-8;",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `FF7-Battle-RNG-${new Date()
      .toISOString()
      .replace(/[:.]/g, "-")}.csv`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
  };

  const formatCursor = (cursor: number | undefined) =>
    cursor == null ? "--" : cursor.toString().padStart(3, "0");

  return (
    <section className="mt-4 rounded-lg border border-zinc-700 bg-zinc-900/30 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">Battle RNG Recorder</h3>
          <p className="text-sm text-muted-foreground">
            Read-only sampling every 20 ms
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {!recording ? (
            <button
              onClick={startRecording}
              className="rounded-md bg-green-700 px-3 py-2 text-sm font-medium text-white hover:bg-green-600"
            >
              Start Recording
            </button>
          ) : (
            <button
              onClick={stopRecording}
              className="rounded-md bg-red-700 px-3 py-2 text-sm font-medium text-white hover:bg-red-600"
            >
              Stop Recording
            </button>
          )}

          <button
            onClick={exportCsv}
            disabled={sampleCount === 0}
            className="rounded-md border border-zinc-600 px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-40"
          >
            Export CSV
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <div>
          <span className="text-muted-foreground">Status: </span>
          <span className={recording ? "text-green-400" : "text-zinc-400"}>
            {recording ? "Recording" : "Stopped"}
          </span>
        </div>

        <div>
          <span className="text-muted-foreground">Samples: </span>
          {sampleCount.toLocaleString()}
        </div>

        {latest && (
          <div>
            <span className="text-muted-foreground">Elapsed: </span>
            {(latest.elapsed_ms / 1000).toFixed(2)} s
          </div>
        )}
      </div>

      {error && (
        <div className="mt-3 rounded border border-red-700 bg-red-950/30 p-2 text-sm text-red-400">
          {error}
        </div>
      )}

      {latest && (
        <div className="mt-4">
          <div className="mb-2 text-sm font-medium">
            Latest Sample
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded border border-zinc-700 p-2">
              <div className="text-xs text-muted-foreground">
                Active Stream
              </div>
              <div className="text-lg font-mono">
                {latest.snapshot.active_stream}
              </div>
            </div>

            <div className="rounded border border-zinc-700 p-2">
              <div className="text-xs text-muted-foreground">
                RNG Calls
              </div>
              <div className="text-lg font-mono">
                {latest.snapshot.call_count}
              </div>
            </div>

            <div className="rounded border border-zinc-700 p-2">
              <div className="text-xs text-muted-foreground">
                System RNG
              </div>
              <div className="text-lg font-mono">
                {latest.snapshot.system_rng?.toString(16).toUpperCase() ?? "--"}
              </div>
            </div>

            <div className="rounded border border-zinc-700 p-2">
              <div className="text-xs text-muted-foreground">
                Offset
              </div>
              <div className="text-lg font-mono">
                {latest.snapshot.offset ?? "--"}
              </div>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-8">
            {latest.snapshot.cursors.map((cursor, index) => (
              <div
                key={index}
                className={`rounded border p-2 text-center ${
                  index === latest.snapshot.active_stream
                    ? "border-green-600 bg-green-950/30"
                    : "border-zinc-700"
                }`}
              >
                <div className="text-xs text-muted-foreground">
                  Stream {index}
                </div>
                <div className="font-mono text-sm">
                  {formatCursor(cursor)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="mt-3 text-xs text-muted-foreground">
        Records elapsed time, all stream cursors, active stream, RNG call
        count, System RNG, offset and the complete 256-byte random table
        for each sample. No game memory is modified.
      </p>
    </section>
  );
}
