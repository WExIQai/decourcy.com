"use client";

import { useEffect, useRef, useState } from "react";
import { Engine, type LabelInfo } from "./engine";
import type { PlaqueParams } from "./plaque";

function hasWebGL() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2") ?? document.createElement("canvas").getContext("webgl");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

interface Props {
  params: PlaqueParams;
  stationId: string;
  stationNonce: number;
  labels: Record<string, LabelInfo>;
}

export default function PlaqueViewer({ params, stationId, stationNonce, labels }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [failed] = useState(() => !hasWebGL());

  useEffect(() => {
    const host = hostRef.current;
    if (!host || failed) return;
    try {
      engineRef.current = new Engine(host);
    } catch {
      host.textContent = "The 3D view could not start in this browser.";
      return;
    }
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [failed]);

  useEffect(() => {
    engineRef.current?.setLabels(labels);
  }, [labels]);

  useEffect(() => {
    engineRef.current?.setParams(params);
  }, [params]);

  useEffect(() => {
    engineRef.current?.setStation(stationId);
  }, [stationId, stationNonce]);

  return (
    <div ref={hostRef} className="absolute inset-0">
      {failed && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white/60">
          3D view needs WebGL, which this browser has turned off.
        </div>
      )}
    </div>
  );
}
