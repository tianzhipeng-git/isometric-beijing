/**
 * Contracts for Mode 5: 天际彩绘工坊 (`skywriting`).
 * Covers configuration, normalized & world-space strokes, autopilot status,
 * live recording artifacts, and HUD projection.
 */

import type { WeatherType, WorldCoord } from './core';
import type { AircraftId } from './progression';

export type SkywritingSourceKind = 'text' | 'svg' | 'image';
export type SkywritingColorMode = 'single' | 'per_line' | 'per_stroke' | 'source_colors';
export type SkywritingCameraMode = 'smart' | 'panoramic' | 'follow';
export type SkywritingAltitudePreset = 'mid' | 'high' | 'stratosphere';
export type SkywritingSpeedPreset = 1 | 2 | 4 | 8;
export type SkywritingPostcardAspect = 'landscape' | 'portrait';

export interface NormalizedStroke {
  points: WorldCoord[];
  color?: string;
  glowColor?: string;
  lineIndex?: number;
}

export interface SkywritingStroke {
  points: WorldCoord[];
  color: string;
  glowColor: string;
  width: number;
  lineIndex?: number;
}

export interface SkywritingBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
}

export interface TurnRadiusAssessment {
  turnRadiusPx: number;
  turnRadiusMeters: number;
  minFeatureRadiusPx: number;
  tightCornersCount: number;
  warning: boolean;
  recommendedSpanKm: number;
}

export interface SkywritingConfig {
  sourceKind: SkywritingSourceKind;
  text: string;
  sourceTitle: string;
  /** Optional imported strokes in normalized coordinates (for SVG / raster image modes). */
  importedStrokes?: NormalizedStroke[];
  colorMode: SkywritingColorMode;
  primaryColor: string;
  primaryGlowColor?: string;
  brushWidth: number;
  centerCoord: WorldCoord;
  landmarkId: string | null;
  spanKm: number;
  aircraftId: AircraftId;
  altitude: SkywritingAltitudePreset;
  weather: WeatherType;
  cameraMode: SkywritingCameraMode;
  speedMultiplier: SkywritingSpeedPreset;
  fastPenUp: boolean;
  autoRecord: boolean;
  strokes: SkywritingStroke[];
  bounds: SkywritingBounds;
}

export type SkywritingRunPhase =
  | 'flying'
  | 'holding_panoramic'
  | 'completed'
  | 'manual_takeover';

export type SkywritingAutopilotPhase =
  | 'idle'
  | 'approach_lead'
  | 'approach_start'
  | 'draw'
  | 'complete';

export interface SkywritingHudState {
  phase: SkywritingRunPhase;
  autopilotPhase: SkywritingAutopilotPhase;
  strokeIndex: number;
  totalStrokes: number;
  progress01: number;
  speedMultiplier: SkywritingSpeedPreset;
  fastPenUp: boolean;
  cameraMode: SkywritingCameraMode;
  paused: boolean;
  recording: boolean;
  recordingSupported: boolean;
  recordingSec: number;
  holdRemainingSec: number;
  sourceTitle: string;
  bounds: SkywritingBounds;
}

export interface SkywritingVideoArtifact {
  blobUrl: string;
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
  durationSec: number;
}
