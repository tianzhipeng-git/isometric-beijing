import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SKIN_ROSTER } from '../data/skins';
import { ENTITY_SPRITE_FILES } from './imageSprites';

const PROJECT_ROOT = process.cwd();
const SRC_DIR = resolve(PROJECT_ROOT, 'src');
const PUBLIC_SPRITES_DIR = resolve(PROJECT_ROOT, 'public/assets/sprites');
const MASTER_SPRITES_DIR = resolve(PROJECT_ROOT, 'assets-src/sprites');

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.test.tsx')) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Collects all runtime sprite `.webp` paths relative to `public/assets/sprites/`:
 * - Structured registries (`SKIN_ROSTER`, `ENTITY_SPRITE_FILES`)
 * - Static string literals in `src/` referencing `skins/.../*.webp` or `assets/sprites/.../*.webp`
 *   (covers layered 2.5D rigs such as `armillaryRocRig.ts` and future custom skin rigs).
 */
function collectReferencedSprites(): string[] {
  const refs = new Set<string>();

  for (const skin of SKIN_ROSTER) {
    refs.add(skin.spriteFile);
  }
  for (const file of Object.values(ENTITY_SPRITE_FILES)) {
    refs.add(file);
  }

  const literalRe = /['"`](?:(?:\/?assets\/sprites\/)|(?:\$\{[^}]+\}assets\/sprites\/))?((?:skins\/)?[a-z0-9/_-]+\.webp)['"`]/gi;
  for (const filePath of collectSourceFiles(SRC_DIR)) {
    const src = readFileSync(filePath, 'utf8');
    let match: RegExpExecArray | null;
    while ((match = literalRe.exec(src)) !== null) {
      const rel = match[1];
      // Ignore icon paths (icons/...) if matched via assets/ prefix
      if (rel.startsWith('icons/') || rel.includes('${')) continue;
      // Only include paths that are sprite-relative (either under skins/ or explicitly under assets/sprites/)
      const fullMatch = match[0];
      if (rel.startsWith('skins/') || fullMatch.includes('assets/sprites/')) {
        refs.add(rel);
      }
    }
  }

  return [...refs].sort();
}

describe('Sprite Asset Single-Source Integrity Gate', () => {
  it('ensures every referenced runtime sprite exists in public/assets/sprites AND has a master PNG in assets-src/sprites', () => {
    const sprites = collectReferencedSprites();
    expect(sprites.length).toBeGreaterThanOrEqual(40);
    // Sanity check that layered 2.5D rig sprites are covered by the scan
    expect(sprites).toContain('skins/armillary-roc/overdrive-wing-left.webp');
    expect(sprites).toContain('skins/armillary-roc/armillary-ring.webp');
    expect(sprites).toContain('skins/stealth-apex/fuselage-core.webp');
    expect(sprites).toContain('skins/stealth-apex/normal-map.webp');

    const missingRuntime: string[] = [];
    const missingMaster: string[] = [];

    for (const relWebp of sprites) {
      const runtimePath = resolve(PUBLIC_SPRITES_DIR, relWebp);
      if (!existsSync(runtimePath)) {
        missingRuntime.push(relWebp);
      }
      const relPng = relWebp.replace(/\.webp$/i, '.png');
      const masterPath = resolve(MASTER_SPRITES_DIR, relPng);
      if (!existsSync(masterPath)) {
        missingMaster.push(relPng);
      }
    }

    expect(missingRuntime, `Missing runtime WebP(s) in public/assets/sprites/: ${missingRuntime.join(', ')}`).toEqual([]);
    expect(missingMaster, `Missing master PNG(s) in assets-src/sprites/ (required so build-images.mjs stays single-source): ${missingMaster.join(', ')}`).toEqual([]);
  });
});
