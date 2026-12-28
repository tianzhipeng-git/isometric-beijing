export type Rect = [number, number, number, number];
export interface DetailRegion {
  id: string;
  bounds: Rect;
  sourceWidth: number;
  sourceHeight: number;
  dzi_url: string;
  /** CSS pixels per native detail-image pixel, not viewport zoom. */
  maxZoom: number;
}
export interface Place {
  id: string;
  name: string;
  category: string;
  longitude: number;
  latitude: number;
  anchor: { x: number; y: number };
  description: string;
  sourceUrl?: string;
}
export interface Scene {
  id?: string;
  width?: number;
  height?: number;
  image?: { width: number; height: number };
  metersPerPixel?: number;
  meters_per_pixel?: number;
  crs?: string;
  center?: { longitude: number; latitude: number };
  version?: string;
  referenceDetailRegions?: DetailRegion[];
  [key: string]: unknown;
}
export interface MapSource {
  url: string;
  referenceUrl: string;
  width: number;
  height: number;
  status: 'reference' | 'preview' | 'published';
  name: string;
  version: string;
  maxZoom: number;
  fallback?: string;
  bounds?: Rect;
  sourceWidth?: number;
  sourceHeight?: number;
  detailRegions?: DetailRegion[];
}
export interface PreviewManifest {
  sceneId?: string;
  image_url?: string;
  dzi_url?: string;
  version?: string;
  name?: string;
  bounds?: Rect;
  sourceWidth?: number;
  sourceHeight?: number;
  maxZoom?: number;
  detailRegions?: DetailRegion[];
}
