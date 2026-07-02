// Shapes returned by the backend Surveillance proxy (/api/surveillance/*).
// Kept local to this feature since app/web/src/lib/types.ts is owned elsewhere.

export interface SurveillanceStatus {
  available: boolean;
  version?: string;
  cameras?: string[];
  /** Base URL of the Frigate web UI (for an "open Frigate" link). */
  ui: string;
}

// A Frigate event normalised by the backend (GET /api/surveillance/events).
// Times are epoch seconds; endTime/durationSec are null while a detection is
// still active. Kept in sync with SurveillanceEvent in services/surveillance.ts.
export interface SurveillanceEvent {
  id: string;
  camera: string;
  label: string;
  subLabel: string | null;
  startTime: number;
  endTime: number | null;
  durationSec: number | null;
  hasClip: boolean;
  hasSnapshot: boolean;
  zones: string[];
}
