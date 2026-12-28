/**
 * Visual-first icon renderer for Mode 2 Expedition items.
 * All 52 loot items have pre-baked 256×256 transparent PNG artwork under `public/assets/icons/loot/<id>.png`.
 */

import { getLootIconUrl } from '../art/imageSprites';
import { LOOT_BY_ID } from '../data/expeditionLoot';

export interface ExpeditionItemIconProps {
  itemId: string;
  alt?: string;
  className?: string;
  size?: number;
}

export function ExpeditionItemIcon({ itemId, alt, className, size }: ExpeditionItemIconProps) {
  const def = LOOT_BY_ID[itemId];
  const label = alt ?? def?.nameZh ?? itemId;

  return (
    <img
      src={getLootIconUrl(itemId)}
      alt={label}
      loading="lazy"
      className={className}
      style={size ? { width: size, height: size } : undefined}
    />
  );
}
