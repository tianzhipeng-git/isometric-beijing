import { lazy, Suspense, type RefObject } from 'react';
import type {
  AircraftId,
  CourierLoadoutConfig,
  CourierRigId,
  EconomyTransactionResult,
  ExchangeTransactionResult,
  ExpressDifficultyId,
  SkinId,
  SkywritingConfig,
  UpgradeTrackId,
} from '../types';
import type { ExpeditionRaidConfig, ModeAction } from '../game/modes/types';
import type { GameControllerApi, HudSnapshot, PersistedAudioSettings } from '../game/types';
import { platform } from '../platform';

const MapStyleDrawer = lazy(() =>
  import('./MapStyleDrawer').then((m) => ({ default: m.MapStyleDrawer }))
);
const UpgradeDraftModal = lazy(() =>
  import('./UpgradeDraftModal').then((m) => ({ default: m.UpgradeDraftModal }))
);
const HangarModal = lazy(() =>
  import('./HangarModal').then((m) => ({ default: m.HangarModal }))
);
const PassportModal = lazy(() =>
  import('./PassportModal').then((m) => ({ default: m.PassportModal }))
);
const RunSummaryModal = lazy(() =>
  import('./RunSummaryModal').then((m) => ({ default: m.RunSummaryModal }))
);
const PauseControlsModal = lazy(() =>
  import('./PauseControlsModal').then((m) => ({ default: m.PauseControlsModal }))
);
const SkillCodexModal = lazy(() =>
  import('./SkillCodexModal').then((m) => ({ default: m.SkillCodexModal }))
);
const ModeGuideModal = lazy(() =>
  import('./ModeGuideModal').then((m) => ({ default: m.ModeGuideModal }))
);
const RaidPrepModal = lazy(() =>
  import('./RaidPrepModal').then((m) => ({ default: m.RaidPrepModal }))
);
const MuseumVaultModal = lazy(() =>
  import('./MuseumVaultModal').then((m) => ({ default: m.MuseumVaultModal }))
);
const CourierPrepModal = lazy(() =>
  import('./CourierPrepModal').then((m) => ({ default: m.CourierPrepModal }))
);
const CourierTacticalDrawer = lazy(() =>
  import('./CourierTacticalDrawer').then((m) => ({ default: m.CourierTacticalDrawer }))
);
const ExpressPrepModal = lazy(() =>
  import('./ExpressPrepModal').then((m) => ({ default: m.ExpressPrepModal }))
);
const SkywritingStudioModal = lazy(() =>
  import('./SkywritingStudioModal').then((m) => ({ default: m.SkywritingStudioModal }))
);
const LeaderboardModal = lazy(() =>
  import('./LeaderboardModal').then((m) => ({ default: m.LeaderboardModal }))
);

export interface AppModalsProps {
  snapshot: HudSnapshot | null;
  controllerRef: RefObject<GameControllerApi | null>;
  isInRun: boolean;
  mapStyleOpen: boolean;
  hangarOpen: boolean;
  passportOpen: boolean;
  codexOpen: boolean;
  modeGuideOpen: boolean;
  showPauseModal: boolean;
  expressPrepOpen: boolean;
  raidPrepOpen: boolean;
  raidPrepSession: number;
  courierPrepOpen: boolean;
  skywritingStudioOpen: boolean;
  lastSkywritingConfig: SkywritingConfig | null;
  museumOpen: boolean;
  leaderboardOpen: boolean;
  onCloseMapStyle: () => void;
  onCloseHangar: () => void;
  onOpenCodexFromHangar: () => void;
  onCloseCodex: () => void;
  onOpenCodex: () => void;
  onCloseGuide: () => void;
  onOpenGuide: () => void;
  onClosePassport: () => void;
  onCloseTitleSettings: () => void;
  onCloseExpressPrep: () => void;
  onCloseRaidPrep: () => void;
  onOpenRaidPrepFromSummary: () => void;
  onCloseCourierPrep: () => void;
  onOpenCourierPrepFromSummary: () => void;
  onCloseSkywritingStudio: () => void;
  onOpenSkywritingStudioFromSummary: () => void;
  onCloseMuseum: () => void;
  onOpenMuseumFromPrep: () => void;
  onCloseLeaderboard: () => void;
  onOpenHangarFromExpressPrep: () => void;
  onOpenHangarFromPrep: () => void;
  onOpenHangarFromCourierPrep: () => void;
  onSelectAircraft: (id: AircraftId) => void;
  onSelectSkin: (aircraftId: AircraftId, skinId: SkinId) => void;
  onPurchaseAircraft: (id: AircraftId) => EconomyTransactionResult;
  onUpgradeTrack: (id: AircraftId, track: UpgradeTrackId) => EconomyTransactionResult;
  onPurchaseSkin: (skinId: SkinId) => EconomyTransactionResult;
  onTrialAircraft: (id: AircraftId) => void;
  onExchangeJingchao: (amount?: number) => ExchangeTransactionResult;
  onExchangeCourierFunds: (amount?: number) => ExchangeTransactionResult;
  onSelectExpressDifficulty: (difficultyId: ExpressDifficultyId) => void;
  onLaunchExpress: (difficultyId: ExpressDifficultyId) => void;
  onLaunchExpedition: (config: ExpeditionRaidConfig) => void;
  onLaunchCourier: (config: CourierLoadoutConfig) => void;
  onLaunchSkywriting: (config: SkywritingConfig) => void;
  onUpgradeCourierRig: (rigId: CourierRigId) => boolean;
  onSetCourierLoadout: (config: CourierLoadoutConfig) => void;
  onModeAction: (action: ModeAction) => void;
  onSetAudio: (partial: Partial<PersistedAudioSettings>) => void;
  onTogglePointerSteer: (enabled: boolean) => void;
  onFlyToLandmark: (landmarkId: string) => void;
  onMarkAllAchievementsCelebrated: () => void;
  onEndRunEarly: () => void;
}

export function AppModals(props: AppModalsProps) {
  const { snapshot, controllerRef, isInRun } = props;
  const summaryOpen = Boolean(
    snapshot &&
      snapshot.status === 'summary' &&
      !props.expressPrepOpen &&
      !props.raidPrepOpen &&
      !props.courierPrepOpen &&
      !props.skywritingStudioOpen &&
      !props.museumOpen
  );

  return (
    <Suspense fallback={null}>
      {snapshot && isInRun && snapshot.mode === 'courier' && snapshot.courier?.drawerOpen ? (
        <CourierTacticalDrawer state={snapshot.courier} onDispatchAction={props.onModeAction} />
      ) : null}

      {props.mapStyleOpen ? (
        <MapStyleDrawer open={props.mapStyleOpen} onClose={props.onCloseMapStyle} />
      ) : null}

      {snapshot && snapshot.status === 'upgrade_draft' ? (
        <UpgradeDraftModal
          open
          choices={snapshot.draftChoices}
          collectedUpgrades={snapshot.collectedUpgrades}
          aircraftRank={snapshot.aircraftRank}
          nextRankUpgradesNeeded={snapshot.nextRankUpgradesNeeded}
          onPick={(id) => controllerRef.current?.pickUpgrade(id)}
        />
      ) : null}

      {snapshot && props.hangarOpen ? (
        <HangarModal
          open
          onClose={props.onCloseHangar}
          selectedAircraft={snapshot.aircraftId}
          progress={snapshot.progress}
          onSelectAircraft={props.onSelectAircraft}
          onSelectSkin={props.onSelectSkin}
          onPurchaseAircraft={props.onPurchaseAircraft}
          onUpgradeTrack={props.onUpgradeTrack}
          onPurchaseSkin={props.onPurchaseSkin}
          onTrialAircraft={props.onTrialAircraft}
          onOpenCodex={props.onOpenCodexFromHangar}
        />
      ) : null}

      {snapshot && props.codexOpen ? (
        <SkillCodexModal
          open
          onClose={props.onCloseCodex}
          activeAircraftId={snapshot.activeAircraftId}
          collectedUpgrades={snapshot.collectedUpgrades}
        />
      ) : null}

      {snapshot && props.modeGuideOpen ? (
        <ModeGuideModal open mode={snapshot.mode} onClose={props.onCloseGuide} />
      ) : null}

      {snapshot && props.passportOpen ? (
        <PassportModal
          open
          onClose={props.onClosePassport}
          discoveredLandmarks={snapshot.progress.discoveredLandmarks}
          discoveredEnclaves={snapshot.progress.discoveredEnclaves}
          masteredAircraft={snapshot.progress.masteredAircraft}
          allAchievementsCelebrated={Boolean(snapshot.progress.allAchievementsCelebrated)}
          onMarkAllAchievementsCelebrated={props.onMarkAllAchievementsCelebrated}
          allowTeleport={isInRun && snapshot.rules.allowTeleport}
          onFlyToLandmark={props.onFlyToLandmark}
        />
      ) : null}

      {snapshot && props.showPauseModal ? (
        <PauseControlsModal
          open
          isInRun={snapshot.status === 'paused'}
          mode={snapshot.mode}
          audio={snapshot.progress.audio}
          pointerSteerEnabled={snapshot.pointerSteerEnabled}
          onClose={() => {
            if (snapshot.status === 'paused') controllerRef.current?.resume();
            else props.onCloseTitleSettings();
          }}
          onRestart={() => controllerRef.current?.restartRun()}
          onEndRun={props.onEndRunEarly}
          onOpenCodex={props.onOpenCodex}
          onOpenGuide={props.onOpenGuide}
          onAudioChange={props.onSetAudio}
          onTogglePointerSteer={props.onTogglePointerSteer}
          devBackdoor={controllerRef.current?.getDevBackdoor()}
        />
      ) : null}

      {snapshot && props.expressPrepOpen ? (
        <ExpressPrepModal
          open
          economy={snapshot.progress.economy}
          selectedAircraftId={snapshot.progress.selectedAircraft}
          selectedSkins={snapshot.progress.selectedSkins}
          difficultyId={snapshot.expressDifficultyId}
          onSelectDifficulty={props.onSelectExpressDifficulty}
          onOpenHangar={props.onOpenHangarFromExpressPrep}
          onLaunch={props.onLaunchExpress}
          onClose={props.onCloseExpressPrep}
        />
      ) : null}

      {snapshot && props.raidPrepOpen ? (
        <RaidPrepModal
          open
          openSessionId={props.raidPrepSession}
          stash={snapshot.progress.expeditionStash}
          economy={snapshot.progress.economy}
          selectedAircraftId={snapshot.progress.selectedAircraft}
          selectedSkins={snapshot.progress.selectedSkins}
          onSelectAircraft={props.onSelectAircraft}
          onSelectSkin={props.onSelectSkin}
          onExchangeJingchao={props.onExchangeJingchao}
          onUpgradeFacility={(id) => { controllerRef.current?.upgradeHideoutFacility?.(id); }}
          onToggleContract={(id) => { controllerRef.current?.toggleExpeditionContract?.(id); }}
          onClaimContract={(id) => { controllerRef.current?.claimExpeditionContract?.(id); }}
          onBuyMarketOffer={(id) => { controllerRef.current?.buyBlackMarketOffer?.(id); }}
          onRefreshMarket={() => { controllerRef.current?.refreshBlackMarket?.(); }}
          onOpenHangar={props.onOpenHangarFromPrep}
          onLaunch={props.onLaunchExpedition}
          onClose={props.onCloseRaidPrep}
          onOpenMuseum={props.onOpenMuseumFromPrep}
        />
      ) : null}

      {snapshot && props.courierPrepOpen ? (
        <CourierPrepModal
          open
          profile={snapshot.progress.courierProfile}
          economy={snapshot.progress.economy}
          selectedAircraftId={snapshot.progress.selectedAircraft}
          selectedSkins={snapshot.progress.selectedSkins}
          onSelectAircraft={props.onSelectAircraft}
          onExchangeCourierFunds={props.onExchangeCourierFunds}
          onOpenHangar={props.onOpenHangarFromCourierPrep}
          onUpgradeRig={props.onUpgradeCourierRig}
          onSetLoadout={props.onSetCourierLoadout}
          onLaunch={props.onLaunchCourier}
          onClose={props.onCloseCourierPrep}
        />
      ) : null}

      {platform.capabilities.freeDrawingModes && snapshot && props.skywritingStudioOpen ? (
        <SkywritingStudioModal
          open
          initialConfig={props.lastSkywritingConfig}
          onLaunch={props.onLaunchSkywriting}
          onClose={props.onCloseSkywritingStudio}
        />
      ) : null}

      {platform.capabilities.leaderboard && props.leaderboardOpen ? (
        <LeaderboardModal open onClose={props.onCloseLeaderboard} />
      ) : null}

      {snapshot && props.museumOpen ? (
        <MuseumVaultModal
          open
          stash={snapshot.progress.expeditionStash}
          onClose={props.onCloseMuseum}
        />
      ) : null}

      {snapshot && summaryOpen ? (
        <RunSummaryModal
          open
          postcard={snapshot.postcard}
          dailyObjectives={snapshot.dailyObjectives}
          collectedUpgrades={snapshot.collectedUpgrades}
          canContinueEndless={snapshot.canContinueEndless}
          expeditionSettlement={snapshot.postcard?.expeditionSettlement ?? null}
          expeditionStash={snapshot.progress.expeditionStash}
          onOpenRaidPrep={props.onOpenRaidPrepFromSummary}
          courierSettlement={snapshot.postcard?.courierSettlement ?? null}
          courierProfile={snapshot.progress.courierProfile}
          economy={snapshot.progress.economy}
          economySettlement={snapshot.postcard?.economySettlement ?? null}
          skyCoins={snapshot.progress.economy.skyCoins}
          onOpenCourierPrep={props.onOpenCourierPrepFromSummary}
          onOpenSkywritingStudio={props.onOpenSkywritingStudioFromSummary}
          onContinueEndless={() => props.onModeAction({ type: 'continue_endless' })}
          onDownloadPostcard={(aspect) => controllerRef.current?.downloadPostcard(undefined, aspect)}
          onFlyAgain={() => controllerRef.current?.restartRun()}
          onReturnToTitle={() => controllerRef.current?.returnToTitle()}
        />
      ) : null}
    </Suspense>
  );
}
