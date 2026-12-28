/**
 * Handcrafted 18×18 multi-frame pixel-art sprite matrices for all 4 Cloud Wings aircraft.
 * Each craft includes level + left-bank silhouettes (right-bank mirrored cleanly) and
 * 2 propulsion/tail animation frames. Sprites face UP (-Y).
 */

import type { AircraftId } from '../types';
import { BEIJING_PALETTE } from './palette';
import { type ColorMap, type PixelGrid, mirrorGridX } from './spriteBakery';

export const AIRCRAFT_COLORS: ColorMap = {
  K: BEIJING_PALETTE.inkOutline,
  R: '#C93B2B', r: '#E85C45', d: '#872318',
  G: '#E8A838', g: '#FCE07A', o: '#9E6A1A',
  W: '#FAF5E8', w: '#DCD4C0',
  S: '#98A4B3', s: '#525C69',
  J: '#18C4B0', j: '#78F0DF',
  C: '#3CE8F5', c: '#B8FBFF',
  B: '#4B82C4', b: '#9CD4FF',
  F: '#FFAE34', f: '#FFF7C2',
  M: '#D6B06C',
};

const SWALLOW_LEVEL: readonly [PixelGrid, PixelGrid] = [
  [
    '........KK........', '.......KggK.......', '......KgGGgK......',
    '....KKgRWWgRKK....', '..KKrrRGggGRrrKK..', '.KrRRrJGGGGJrRRrK.',
    'KrRRrJJrRRrJJrRRrK', 'KrrRjJrrGGrrJjRrrK', '.KKjJrrRggRrrJjKK.',
    '...KKrRRGGRRrKK...', '....KdrRggRrdK....', '.....KdRMMRdK.....',
    '....KdRK..KRdK....', '...KgRK....KRgK...', '...KgK......KgK...',
    '....KK......KK....', '....K........K....', '.....K......K.....',
  ],
  [
    '........KK........', '.......KggK.......', '......KgGGgK......',
    '....KKgRWWgRKK....', '..KKrrRGggGRrrKK..', '.KrRRrJGGGGJrRRrK.',
    'KrRRrJJrRRrJJrRRrK', 'KrrRjJrrGGrrJjRrrK', '.KKjJrrRggRrrJjKK.',
    '...KKrRRGGRRrKK...', '....KdrRggRrdK....', '.....KdRMMRdK.....',
    '....KdRK..KRdK....', '....KgRK..KRgK....', '.....KgK..KgK.....',
    '....KK......KK....', '...K..........K...', '....K........K....',
  ],
];

const SWALLOW_LEFT: readonly [PixelGrid, PixelGrid] = [
  [
    '........KK........', '.......KggK.......', '......KgGGgK......',
    '.....KgRWWgRK.....', '...KKrRGggGRrKK...', '..KrRrJGGGGJrRRK..',
    '.KrRrJJrRRrJJRrRK.', '..KrjJrrGGrrJRrrK.', '...KjJrrRggRrJjK..',
    '....KrRRGGRRrKK...', '.....KdrRggRdK....', '......KdRMRdK.....',
    '.....KdRK.KRdK....', '....KgRK...KRgK...', '....KgK.....KgK...',
    '.....KK......KK...', '.....K........K...', '......K......K....',
  ],
  [
    '........KK........', '.......KggK.......', '......KgGGgK......',
    '.....KgRWWgRK.....', '...KKrRGggGRrKK...', '..KrRrJGGGGJrRRK..',
    '.KrRrJJrRRrJJRrRK.', '..KrjJrrGGrrJRrrK.', '...KjJrrRggRrJjK..',
    '....KrRRGGRRrKK...', '.....KdrRggRdK....', '......KdRMRdK.....',
    '.....KdRK.KRdK....', '.....KgRK.KRgK....', '......KgK.KgK.....',
    '.....KK.....KK....', '....K........K....', '.....K......K.....',
  ],
];

const BIPLANE_LEVEL: readonly [PixelGrid, PixelGrid] = [
  [
    '.....KWWWWWWK.....', '.......KKKK.......', '.......KggK.......',
    '......KrrRRK......', '..KKKKKrrRRKKKKK..', '.KggRRRrrRRRRRggK.',
    'KrrRRRRrBBdRRRRrrK', 'KWWdRRRdBBdRRRdWWK', '.KKKddRdssRdRdKKK.',
    '.....KKrRRrKK.....', '......KrRRrK......', '......KdRRdK......',
    '......KdWWdK......', '....KKKdRRdKKK....', '...KrrRdWWdRrrK...',
    '....KKKdggdKKK....', '.......KKKK.......', '..................',
  ],
  [
    '.......KWWK.......', '.....KKgKKgKK.....', '.......KggK.......',
    '......KrrRRK......', '..KKKKKrrRRKKKKK..', '.KggRRRrrRRRRRggK.',
    'KrrRRRRrBBdRRRRrrK', 'KWWdRRRdBBdRRRdWWK', '.KKKddRdssRdRdKKK.',
    '.....KKrRRrKK.....', '......KrRRrK......', '......KdRRdK......',
    '......KdWWdK......', '....KKKdRRdKKK....', '...KrrRdWWdRrrK...',
    '....KKKdggdKKK....', '.......KKKK.......', '..................',
  ],
];

const BIPLANE_LEFT: readonly [PixelGrid, PixelGrid] = [
  [
    '.....KWWWWWWK.....', '.......KKKK.......', '.......KggK.......',
    '......KrrRRK......', '....KKKKrrRRKKKK..', '...KggRRrrRRRRggK.',
    '..KrrRRRrBBdRRRrrK', '...KWWdRdBBdRRdWWK', '....KKddRssRRdKKK.',
    '......KrRRrKK.....', '......KrRRrK......', '......KdRRdK......',
    '......KdWWdK......', '.....KKdRRdKKK....', '....KrrRdWWdRrK...',
    '.....KKdggdKKK....', '.......KKKK.......', '..................',
  ],
  [
    '.......KWWK.......', '.....KKgKKgKK.....', '.......KggK.......',
    '......KrrRRK......', '....KKKKrrRRKKKK..', '...KggRRrrRRRRggK.',
    '..KrrRRRrBBdRRRrrK', '...KWWdRdBBdRRdWWK', '....KKddRssRRdKKK.',
    '......KrRRrKK.....', '......KrRRrK......', '......KdRRdK......',
    '......KdWWdK......', '.....KKdRRdKKK....', '....KrrRdWWdRrK...',
    '.....KKdggdKKK....', '.......KKKK.......', '..................',
  ],
];

const PIGEON_LEVEL: readonly [PixelGrid, PixelGrid] = [
  [
    '........KK........', '.......KWWK.......', '......KWWWWK......',
    '......KWbbWK......', '.....KWWBBWWK.....', '....KKWWBBWWKK....',
    '...KWjWWwwWWjWK...', '..KWWjWWWWWWjWWK..', '.KWWWJWWggWWJWWWK.',
    'KWWjJJWWooWWJJjWWK', 'KwwJwwKWWWWKwwJwwK', '.KKKK..KWWK..KKKK.',
    '......KgWWgK......', '.....KWWssWWK.....', '....KJJWssWJJk....',
    '.....KKCccCKK.....', '.......C..C.......', '..................',
  ],
  [
    '........KK........', '.......KWWK.......', '......KWWWWK......',
    '......KWbbWK......', '.....KWWBBWWK.....', '....KKWWBBWWKK....',
    '...KWjWWwwWWjWK...', '..KWWjWWWWWWjWWK..', '.KWWWJWWggWWJWWWK.',
    'KWWjJJWWooWWJJjWWK', 'KwwJwwKWWWWKwwJwwK', '.KKKK..KWWK..KKKK.',
    '......KgWWgK......', '.....KWWssWWK.....', '....KJJWssWJJk....',
    '.....KKcCCcKK.....', '......Cc..cC......', '.......C..C.......',
  ],
];

const PIGEON_LEFT: readonly [PixelGrid, PixelGrid] = [
  [
    '........KK........', '.......KWWK.......', '......KWWWWK......',
    '......KWbbWK......', '.....KWWBBWWK.....', '.....KWWBBWWKK....',
    '....KjWWwwWWjWK...', '...KWjWWWWWWjWWK..', '..KWWJWWggWWJWWWK.',
    '..KWJJWWooWWJJjWWK', '...KwwKWWWWKwwJwwK', '....KK.KWWK..KKKK.',
    '......KgWWgK......', '.....KWWssWWK.....', '.....KJWssWJJk....',
    '......KCccCKK.....', '.......C..C.......', '..................',
  ],
  [
    '........KK........', '.......KWWK.......', '......KWWWWK......',
    '......KWbbWK......', '.....KWWBBWWK.....', '.....KWWBBWWKK....',
    '....KjWWwwWWjWK...', '...KWjWWWWWWjWWK..', '..KWWJWWggWWJWWWK.',
    '..KWJJWWooWWJJjWWK', '...KwwKWWWWKwwJwwK', '....KK.KWWK..KKKK.',
    '......KgWWgK......', '.....KWWssWWK.....', '.....KJWssWJJk....',
    '......KcCCcKK.....', '......Cc..cC......', '.......C..C.......',
  ],
];

const CRANE_LEVEL: readonly [PixelGrid, PixelGrid] = [
  [
    '........KK........', '.......KggK.......', '.......KrrK.......',
    '......KWWWWK......', '......KWbbWK......', '.....KWWBBWWK.....',
    '....KKWWggWWKK....', '...KggWWGGWWggK...', '..KgGWWGggGWWGgK..',
    '.KgGWWWGGGGWWWGgK.', 'KgGWWWWGrrGWWWWGgK', 'KWWwwwwGooGwwwwWWK',
    'KssKKKKWGGWKKKKssK', '.......KssK.......', '......KsFFsK......',
    '......KFffFK......', '.......FffF.......', '........FF........',
  ],
  [
    '........KK........', '.......KggK.......', '.......KrrK.......',
    '......KWWWWK......', '......KWbbWK......', '.....KWWBBWWK.....',
    '....KKWWggWWKK....', '...KggWWGGWWggK...', '..KgGWWGggGWWGgK..',
    '.KgGWWWGGGGWWWGgK.', 'KgGWWWWGrrGWWWWGgK', 'KWWwwwwGooGwwwwWWK',
    'KssKKKKWGGWKKKKssK', '.......KssK.......', '......KsfFsK......',
    '......KfCCfK......', '.......fCCf.......', '.......F..F.......',
  ],
];

const CRANE_LEFT: readonly [PixelGrid, PixelGrid] = [
  [
    '........KK........', '.......KggK.......', '.......KrrK.......',
    '......KWWWWK......', '......KWbbWK......', '.....KWWBBWWK.....',
    '.....KWWggWWKK....', '....KgWWGGWWggK...', '...KgWWGggGWWGgK..',
    '..KgWWWGGGGWWWGgK.', '..KWWWWGrrGWWWWGgK', '..KwwwwGooGwwwwWWK',
    '...KKKKWGGWKKKKssK', '.......KssK.......', '......KsFFsK......',
    '......KFffFK......', '.......FffF.......', '........FF........',
  ],
  [
    '........KK........', '.......KggK.......', '.......KrrK.......',
    '......KWWWWK......', '......KWbbWK......', '.....KWWBBWWK.....',
    '.....KWWggWWKK....', '....KgWWGGWWggK...', '...KgWWGggGWWGgK..',
    '..KgWWWGGGGWWWGgK.', '..KWWWWGrrGWWWWGgK', '..KwwwwGooGwwwwWWK',
    '...KKKKWGGWKKKKssK', '.......KssK.......', '......KsfFsK......',
    '......KfCCfK......', '.......fCCf.......', '.......F..F.......',
  ],
];

export interface AircraftGridSet {
  level: readonly [PixelGrid, PixelGrid];
  left: readonly [PixelGrid, PixelGrid];
  right: readonly [PixelGrid, PixelGrid];
}

export const AIRCRAFT_GRIDS: Partial<Record<AircraftId, AircraftGridSet>> = {
  'swallow-kite': {
    level: SWALLOW_LEVEL,
    left: SWALLOW_LEFT,
    right: [mirrorGridX(SWALLOW_LEFT[0]), mirrorGridX(SWALLOW_LEFT[1])],
  },
  'red-biplane': {
    level: BIPLANE_LEVEL,
    left: BIPLANE_LEFT,
    right: [mirrorGridX(BIPLANE_LEFT[0]), mirrorGridX(BIPLANE_LEFT[1])],
  },
  'pigeon-jet': {
    level: PIGEON_LEVEL,
    left: PIGEON_LEFT,
    right: [mirrorGridX(PIGEON_LEFT[0]), mirrorGridX(PIGEON_LEFT[1])],
  },
  'imperial-crane': {
    level: CRANE_LEVEL,
    left: CRANE_LEFT,
    right: [mirrorGridX(CRANE_LEFT[0]), mirrorGridX(CRANE_LEFT[1])],
  },
};
