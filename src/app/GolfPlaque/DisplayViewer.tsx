"use client";

import { useEffect, useRef, useState } from "react";
import { DisplayEngine, type DisplayStatus } from "./display";
import type { PlaqueParams } from "./plaque";
import type { CandidateId } from "./displaySpec";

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
  /** The thickest plaque edge reading, which sets the rabbet depth. */
  tMax: number;
  candidate: CandidateId;
  stationId: string;
  stationNonce: number;
  /** DC-02: a lid angle to swing to where the camera is; a new nonce replays it. */
  lid: { deg: number; nonce: number };
  onStatus: (s: DisplayStatus) => void;
  onLid: (deg: number) => void;
}

export default function DisplayViewer({ params, tMax, candidate, stationId, stationNonce, lid, onStatus, onLid }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<DisplayEngine | null>(null);
  const statusRef = useRef(onStatus);
  const lidRef = useRef(onLid);
  useEffect(() => {
    statusRef.current = onStatus;
    lidRef.current = onLid;
  }, [onStatus, onLid]);
  const [failed] = useState(() => !hasWebGL());

  useEffect(() => {
    const host = hostRef.current;
    if (!host || failed) return;
    try {
      const engine = new DisplayEngine(host);
      engine.onStatus = (s) => statusRef.current(s);
      engine.onLid = (d) => lidRef.current(d);
      engineRef.current = engine;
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
    engineRef.current?.setParams(params, tMax, candidate);
  }, [params, tMax, candidate]);

  useEffect(() => {
    engineRef.current?.setStation(stationId);
  }, [stationId, stationNonce]);

  // Only the lid button moves the lid here; a view change moves it with the camera.
  const lidNonce = useRef(0);
  useEffect(() => {
    if (lid.nonce === lidNonce.current) return;
    lidNonce.current = lid.nonce;
    engineRef.current?.setLid(lid.deg);
  }, [lid.deg, lid.nonce]);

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
