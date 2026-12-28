/**
 * Mode-specific HUD slot rendered by `FlightHud`.
 * Switches declaratively on `snapshot.rules` and active mode payloads so adding new modes
 * does not bloat `FlightHud.tsx`.
 */

import type { AircraftId, SkinId } from '../types';
import type { HudSnapshot } from '../game/types';
import type { ModeAction } from '../game/modes/types';
import { CargoDrawer } from './CargoDrawer';
import { CourierHud } from './CourierHud';
import { ExpeditionHud } from './ExpeditionHud';
import { FreeFlightDock } from './FreeFlightDock';
import { SkywritingHud } from './SkywritingHud';

export interface ModeHudSlotProps {
  snapshot: HudSnapshot;
  onModeAction: (action: ModeAction) => void;
  onSelectSkin?: (aircraftId: AircraftId, skinId: SkinId) => void;
  onFinishRunEarly?: () => void;
}

export function ModeHudSlot({ snapshot, onModeAction, onSelectSkin, onFinishRunEarly }: ModeHudSlotProps) {
  const { rules } = snapshot;

  if (snapshot.mode === 'skywriting' && snapshot.skywriting) {
    const manual = snapshot.skywriting.phase === 'manual_takeover';
    return (
      <>
        <SkywritingHud
          state={snapshot.skywriting}
          onModeAction={onModeAction}
          onFinishNow={() => onFinishRunEarly?.()}
        />
        {manual ? (
          <FreeFlightDock
            activeAircraftId={snapshot.activeAircraftId}
            activeSkinId={snapshot.skinId}
            selectedSkins={snapshot.progress.selectedSkins}
            economy={snapshot.progress.economy}
            weatherPhase={snapshot.weather.phase}
            paintState={snapshot.paintState}
            onModeAction={onModeAction}
            onSelectSkin={onSelectSkin}
          />
        ) : null}
      </>
    );
  }

  if (snapshot.mode === 'courier' && snapshot.courier) {
    return (
      <CourierHud
        state={snapshot.courier}
        clockSec={snapshot.clockSec}
        clockUrgent={snapshot.clockUrgent}
        onDispatchAction={onModeAction}
      />
    );
  }

  if (snapshot.mode === 'expedition' && snapshot.expedition) {
    return (
      <>
        <ExpeditionHud state={snapshot.expedition} onDispatchAction={onModeAction} />
        <CargoDrawer state={snapshot.expedition} onDispatchAction={onModeAction} />
      </>
    );
  }

  if (rules.allowPaint || rules.allowHotSwap || rules.allowManualWeather) {
    return (
      <FreeFlightDock
        activeAircraftId={snapshot.activeAircraftId}
        activeSkinId={snapshot.skinId}
        selectedSkins={snapshot.progress.selectedSkins}
        economy={snapshot.progress.economy}
        weatherPhase={snapshot.weather.phase}
        paintState={snapshot.paintState}
        allowBrake={Boolean(rules.allowBrake)}
        airbrakeActive={snapshot.airbrakeActive}
        onModeAction={onModeAction}
        onSelectSkin={onSelectSkin}
      />
    );
  }

  const secondaryContracts = snapshot.activeContracts.filter((c) => !c.isPrimary);
  const draftStepFilled = Math.max(0, 3 - snapshot.deliveriesToNextDraft);
  const showDraftMeter = rules.allowDrafts && snapshot.activeContracts.length > 0;

  if (secondaryContracts.length === 0 && !showDraftMeter) return null;

  return (
    <div className="hud-bottom-left">
      {secondaryContracts.length > 0 ? (
        <div className="hud-secondary-contracts">
          {secondaryContracts.map((c) => (
            <div key={c.id} className="hud-mini-contract lacquer-pill">
              <span className={`hud-tier-pill hud-tier-pill--${c.tier}`}>
                {c.tier === 'imperial' ? '金' : c.tier === 'express' ? '快' : '短'}
              </span>
              <span>{c.landmarkNameZh}</span>
              <span className="mono-num" style={{ color: 'var(--gold-bright)' }}>
                {c.distanceKm.toFixed(1)}km
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {showDraftMeter ? (
        <div className="hud-draft-meter lacquer-pill">
          <span>秘宝充能</span>
          <span className="hud-draft-dots" aria-label={`距离下次秘宝还有 ${snapshot.deliveriesToNextDraft} 单`}>
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={`hud-draft-dot ${i < draftStepFilled ? 'hud-draft-dot--filled' : ''}`}
              />
            ))}
          </span>
          <span className="mono-num" style={{ color: 'var(--gold-bright)' }}>
            已送 {snapshot.deliveries}
          </span>
        </div>
      ) : null}
    </div>
  );
}
