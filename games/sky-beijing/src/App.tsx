import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AircraftId,
  CourierLoadoutConfig,
  CourierRigId,
  ExpressDifficultyId,
  GameMode,
  SkinId,
  SkywritingConfig,
  UpgradeTrackId,
} from './types';
import { createDefaultEconomyState } from './balance';
import type { ExpeditionRaidConfig, ModeAction } from './game/modes/types';
import { requestBeijingGeolocation, type SpawnLocationState } from './engine/geo';
import { GameController } from './game/gameController';
import { scheduleCloudSave, syncProgressWithCloud } from './game/storage';
import type { GameControllerApi, HudSnapshot, PersistedAudioSettings, VirtualFlightInput } from './game/types';
import { platform, type PlatformUser } from './platform';
import { soundEngine } from './audio/soundEngine';
import { TitleOverlay } from './ui/TitleOverlay';
import { FlightHud } from './ui/FlightHud';
import { AppModals } from './ui/AppModals';
import { PortraitRotateOverlay } from './ui/PortraitRotateOverlay';
import { applyPlatformSafeArea, useMobileViewport } from './ui/useMobileViewport';
import './styles/mobile-landscape.css';

export function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<GameControllerApi | null>(null);

  const [snapshot, setSnapshot] = useState<HudSnapshot | null>(null);
  const [spawnLocation, setSpawnLocation] = useState<SpawnLocationState>({
    status: 'idle',
    match: null,
  });
  const [useGeoSpawn, setUseGeoSpawn] = useState(true);
  const [hangarOpen, setHangarOpen] = useState(false);
  const [passportOpen, setPassportOpen] = useState(false);
  const [codexOpen, setCodexOpen] = useState(false);
  const [modeGuideOpen, setModeGuideOpen] = useState(false);
  const [titleSettingsOpen, setTitleSettingsOpen] = useState(false);
  const [mapStyleOpen, setMapStyleOpen] = useState(false);
  const [expressPrepOpen, setExpressPrepOpen] = useState(false);
  const [raidPrepOpen, setRaidPrepOpen] = useState(false);
  const [raidPrepSession, setRaidPrepSession] = useState(0);
  const [courierPrepOpen, setCourierPrepOpen] = useState(false);
  const [skywritingStudioOpen, setSkywritingStudioOpen] = useState(false);
  const [lastSkywritingConfig, setLastSkywritingConfig] = useState<SkywritingConfig | null>(null);
  const [museumOpen, setMuseumOpen] = useState(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [platformUser, setPlatformUser] = useState<PlatformUser | null>(null);
  const lastSettledPostcardRef = useRef<object | null>(null);
  const pausedForAuxModalRef = useRef(false);
  const pausedForPortraitRef = useRef(false);
  const returnToPrepAfterMuseumRef = useRef(false);
  const returnToPrepAfterHangarRef = useRef<'express' | 'raid' | 'courier' | null>(null);
  const { isPortraitTouch } = useMobileViewport();

  // Mount GameController lifecycle onto full-viewport canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const controller = new GameController(canvas, {
      onSnapshot: (next) => setSnapshot(next),
    });
    controllerRef.current = controller;
    setSnapshot(controller.getSnapshot());
    controller.start();

    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, []);

  // Platform init, safe-area sync, user profile, cloud save sync, and visibilitychange flush
  useEffect(() => {
    let cancelled = false;
    let unsubSafeArea: (() => void) | null = null;
    void platform.init().then(async () => {
      if (cancelled) return;
      unsubSafeArea = platform.onSafeAreaChange(applyPlatformSafeArea);
      if (platform.capabilities.auth) {
        const user = await platform.getUser().catch(() => null);
        if (!cancelled) setPlatformUser(user);
      }
      if (platform.capabilities.cloudSave) {
        const synced = await syncProgressWithCloud(platform).catch(() => null);
        if (!cancelled && synced) setSnapshot((prev) => (prev ? { ...prev, progress: synced } : prev));
      }
    }).catch(() => {});

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && platform.capabilities.cloudSave) {
        const progress = controllerRef.current?.getProgress();
        if (progress) scheduleCloudSave(platform, progress, 0);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      unsubSafeArea?.();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  // Flush cloud save & submit leaderboard score once per settled run
  useEffect(() => {
    if (!snapshot || snapshot.status !== 'summary' || !snapshot.postcard?.data) return;
    if (lastSettledPostcardRef.current === snapshot.postcard.data) return;
    lastSettledPostcardRef.current = snapshot.postcard.data;
    if (platform.capabilities.cloudSave) scheduleCloudSave(platform, snapshot.progress);
    if (platform.capabilities.leaderboard) {
      const { mode, score } = snapshot.postcard.data;
      const rounded = Math.round(score);
      if (rounded > 0 && (mode === 'express' || mode === 'expedition' || mode === 'courier')) {
        void platform.submitScore(mode, rounded).catch(() => {});
      }
    }
  }, [snapshot]);

  const handleRequestLocation = useCallback(() => {
    if (!platform.capabilities.geolocation) return;
    setSpawnLocation((prev) => ({ ...prev, status: 'locating' }));
    void requestBeijingGeolocation().then((result) => {
      setSpawnLocation(result);
      if (result.status === 'in_beijing') {
        setUseGeoSpawn(true);
      }
    });
  }, []);

  // Sync resolved takeoff location (or random fallback) into GameController
  useEffect(() => {
    const coord =
      useGeoSpawn && spawnLocation.status === 'in_beijing' && spawnLocation.match
        ? spawnLocation.match.coord
        : null;
    controllerRef.current?.setStartCoord(coord);
  }, [spawnLocation, useGeoSpawn, snapshot !== null]);

  const handleToggleGeoSpawn = useCallback(() => {
    setUseGeoSpawn((prev) => !prev);
  }, []);

  // Auto-pause active run when touch device rotates to portrait, resume when rotated back to landscape
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (isPortraitTouch) {
      if (snapshot?.status === 'playing') {
        ctrl.pause();
        pausedForPortraitRef.current = true;
      }
    } else if (pausedForPortraitRef.current) {
      pausedForPortraitRef.current = false;
      if (!pausedForAuxModalRef.current && snapshot?.status === 'paused') {
        ctrl.resume();
      }
    }
  }, [isPortraitTouch, snapshot?.status]);

  // Unlock Web Audio API on user interaction or WeChat WebView bridge ready (idempotent, stays active for iOS interrupted recovery)
  useEffect(() => {
    const unlock = () => {
      soundEngine.unlock();
      controllerRef.current?.unlockAudio();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('touchend', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    document.addEventListener('WeixinJSBridgeReady', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('touchend', unlock);
      window.removeEventListener('keydown', unlock);
      document.removeEventListener('WeixinJSBridgeReady', unlock);
    };
  }, []);

  const handleLaunchMode = useCallback(
    (mode: GameMode) => {
      const ctrl = controllerRef.current;
      if (!ctrl || !snapshot) return;
      ctrl.unlockAudio();
      if (mode === 'express') { setExpressPrepOpen(true); return; }
      if (mode === 'expedition') { setRaidPrepSession((n) => n + 1); setRaidPrepOpen(true); return; }
      if (mode === 'courier') { setCourierPrepOpen(true); return; }
      if (mode === 'skywriting') {
        if (!platform.capabilities.freeDrawingModes) { setExpressPrepOpen(true); return; }
        setSkywritingStudioOpen(true);
        return;
      }
      ctrl.startRun(mode, snapshot.aircraftId);
    },
    [snapshot]
  );

  const handleLaunchExpress = useCallback((difficultyId: ExpressDifficultyId) => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    setExpressPrepOpen(false);
    ctrl.unlockAudio();
    ctrl.startRun('express', ctrl.getProgress().selectedAircraft, undefined, undefined, difficultyId);
  }, []);

  const handleSelectExpressDifficulty = useCallback((difficultyId: ExpressDifficultyId) => {
    controllerRef.current?.setExpressDifficulty(difficultyId);
  }, []);

  const handleTrialAircraft = useCallback((aircraftId: AircraftId) => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    setHangarOpen(false);
    returnToPrepAfterHangarRef.current = null;
    ctrl.unlockAudio();
    ctrl.startRun('free-flight', aircraftId);
  }, []);

  const fallbackEconomyTx = () => ({ ok: false, spent: 0, gained: 0, state: createDefaultEconomyState() });
  const fallbackExchangeTx = () => ({
    ok: false, sourceSpent: 0, skyCoinsGained: 0, newSourceBalance: 0, newSkyCoins: 0, state: createDefaultEconomyState(),
  });
  const handlePurchaseAircraft = useCallback(
    (id: AircraftId) => controllerRef.current?.purchaseAircraft(id) ?? fallbackEconomyTx(),
    []
  );
  const handleUpgradeTrack = useCallback(
    (id: AircraftId, track: UpgradeTrackId) => controllerRef.current?.upgradeAircraftTrack(id, track) ?? fallbackEconomyTx(),
    []
  );
  const handlePurchaseSkin = useCallback(
    (skinId: SkinId) => controllerRef.current?.purchaseSkin(skinId) ?? fallbackEconomyTx(),
    []
  );
  const handleExchangeJingchao = useCallback(
    (amount?: number) => controllerRef.current?.exchangeJingchaoToSkyCoins(amount) ?? fallbackExchangeTx(),
    []
  );
  const handleExchangeCourierFunds = useCallback(
    (amount?: number) => controllerRef.current?.exchangeCourierFundsToSkyCoins(amount) ?? fallbackExchangeTx(),
    []
  );

  const handleLaunchExpedition = useCallback((config: ExpeditionRaidConfig) => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    setRaidPrepOpen(false);
    ctrl.unlockAudio();
    ctrl.startRun('expedition', ctrl.getProgress().selectedAircraft, config);
  }, []);

  const handleLaunchCourier = useCallback((config: CourierLoadoutConfig) => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    setCourierPrepOpen(false);
    ctrl.unlockAudio();
    ctrl.startRun('courier', ctrl.getProgress().selectedAircraft, undefined, config);
  }, []);

  const handleLaunchSkywriting = useCallback((config: SkywritingConfig) => {
    if (!platform.capabilities.freeDrawingModes) return;
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    setSkywritingStudioOpen(false);
    setLastSkywritingConfig(config);
    ctrl.unlockAudio();
    ctrl.startRun('skywriting', config.aircraftId, undefined, undefined, undefined, config);
  }, []);

  const handleUpgradeCourierRig = useCallback((rigId: CourierRigId) => {
    return controllerRef.current?.upgradeCourierRig(rigId) ?? false;
  }, []);

  const handleSetCourierLoadout = useCallback((config: CourierLoadoutConfig) => {
    controllerRef.current?.setCourierLoadout(config);
  }, []);

  const handleOpenMuseumFromTitle = useCallback(() => {
    returnToPrepAfterMuseumRef.current = false;
    setMuseumOpen(true);
  }, []);

  const handleOpenMuseumFromPrep = useCallback(() => {
    returnToPrepAfterMuseumRef.current = true;
    setRaidPrepOpen(false);
    setMuseumOpen(true);
  }, []);

  const handleCloseMuseum = useCallback(() => {
    setMuseumOpen(false);
    if (returnToPrepAfterMuseumRef.current) {
      returnToPrepAfterMuseumRef.current = false;
      setRaidPrepOpen(true);
    }
  }, []);

  const handleOpenHangarFromPrep = useCallback(() => {
    returnToPrepAfterHangarRef.current = 'raid';
    setRaidPrepOpen(false);
    setHangarOpen(true);
  }, []);

  const handleOpenHangarFromCourierPrep = useCallback(() => {
    returnToPrepAfterHangarRef.current = 'courier';
    setCourierPrepOpen(false);
    setHangarOpen(true);
  }, []);

  const handleOpenHangarFromExpressPrep = useCallback(() => {
    returnToPrepAfterHangarRef.current = 'express';
    setExpressPrepOpen(false);
    setHangarOpen(true);
  }, []);

  const handleCloseHangar = useCallback(() => {
    setHangarOpen(false);
    const target = returnToPrepAfterHangarRef.current;
    returnToPrepAfterHangarRef.current = null;
    if (target === 'express') setExpressPrepOpen(true);
    else if (target === 'raid') setRaidPrepOpen(true);
    else if (target === 'courier') setCourierPrepOpen(true);
  }, []);

  const handleClosePassport = useCallback(() => {
    setPassportOpen(false);
    if (pausedForAuxModalRef.current) {
      pausedForAuxModalRef.current = false;
      controllerRef.current?.resume();
    }
  }, []);

  const handleOpenInFlightPassport = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (snapshot?.status === 'playing') {
      ctrl.pause();
      pausedForAuxModalRef.current = true;
    }
    setPassportOpen(true);
  }, [snapshot?.status]);

  const handleOpenInFlightCodex = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (snapshot?.status === 'playing') {
      ctrl.pause();
      pausedForAuxModalRef.current = true;
    }
    setCodexOpen(true);
  }, [snapshot?.status]);

  const handleCloseCodex = useCallback(() => {
    setCodexOpen(false);
    if (pausedForAuxModalRef.current) {
      pausedForAuxModalRef.current = false;
      controllerRef.current?.resume();
    }
  }, []);

  const handleOpenInFlightGuide = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (snapshot?.status === 'playing') {
      ctrl.pause();
      pausedForAuxModalRef.current = true;
    }
    setModeGuideOpen(true);
  }, [snapshot?.status]);

  const handleCloseGuide = useCallback(() => {
    setModeGuideOpen(false);
    if (pausedForAuxModalRef.current) {
      pausedForAuxModalRef.current = false;
      controllerRef.current?.resume();
    }
  }, []);

  // Global UI shortcuts not owned by GameController (R / Enter on Summary & Title)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const ctrl = controllerRef.current;
      if (!ctrl || !snapshot) return;

      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      const key = event.key.toLowerCase();
      const anyAuxModalOpen =
        hangarOpen || passportOpen || codexOpen || modeGuideOpen || titleSettingsOpen ||
        expressPrepOpen || raidPrepOpen || courierPrepOpen || skywritingStudioOpen ||
        museumOpen || leaderboardOpen;

      if (snapshot.status === 'summary' && !anyAuxModalOpen && (key === 'r' || event.key === 'Enter')) {
        event.preventDefault();
        if (!platform.capabilities.freeDrawingModes && snapshot.mode === 'skywriting') {
          ctrl.startRun('express', snapshot.aircraftId, undefined, undefined, snapshot.expressDifficultyId);
        } else {
          ctrl.restartRun();
        }
        return;
      }

      if (snapshot.status === 'title' && !anyAuxModalOpen && event.key === 'Enter') {
        if (target && target.tagName === 'BUTTON') return;
        event.preventDefault();
        ctrl.startRun('express', snapshot.aircraftId, undefined, undefined, snapshot.expressDifficultyId);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    snapshot, hangarOpen, passportOpen, codexOpen, modeGuideOpen, titleSettingsOpen,
    expressPrepOpen, raidPrepOpen, courierPrepOpen, skywritingStudioOpen, museumOpen, leaderboardOpen,
  ]);

  const handleSelectAircraft = useCallback((id: AircraftId) => { controllerRef.current?.selectAircraft(id); }, []);
  const handleSelectSkin = useCallback((aircraftId: AircraftId, skinId: SkinId) => { controllerRef.current?.selectSkin(aircraftId, skinId); }, []);
  const handleModeAction = useCallback((action: ModeAction) => { controllerRef.current?.dispatchModeAction(action); }, []);
  const handleSetAudio = useCallback((partial: Partial<PersistedAudioSettings>) => { controllerRef.current?.setAudioSettings(partial); }, []);
  const handleToggleMute = useCallback(() => { controllerRef.current?.toggleMute(); }, []);
  const handleTogglePointerSteer = useCallback((enabled: boolean) => { controllerRef.current?.setPointerSteer(enabled); }, []);
  const handleVirtualInput = useCallback((input: Partial<VirtualFlightInput>) => { controllerRef.current?.setVirtualInput(input); }, []);
  const handleTriggerSkill = useCallback(() => { controllerRef.current?.triggerSkill(); }, []);
  const handleTriggerPowerDive = useCallback(() => { controllerRef.current?.triggerPowerDive(); }, []);
  const handleFlyToLandmark = useCallback((landmarkId: string) => {
    controllerRef.current?.dispatchModeAction({ type: 'teleport_landmark', landmarkId });
  }, []);
  const handleMarkAllAchievementsCelebrated = useCallback(() => {
    controllerRef.current?.markAllAchievementsCelebrated();
  }, []);

  const handleEndRunEarly = useCallback(() => {
    pausedForAuxModalRef.current = false;
    setCodexOpen(false);
    setPassportOpen(false);
    setModeGuideOpen(false);
    controllerRef.current?.finishRunEarly();
  }, []);

  // Keep FlightHud visible during 'paused' (never hide HUD when paused!)
  const isInRun =
    snapshot !== null &&
    (snapshot.status === 'playing' ||
      snapshot.status === 'paused' ||
      snapshot.status === 'upgrade_draft');

  const showPauseModal =
    (snapshot?.status === 'paused' && !passportOpen && !codexOpen && !modeGuideOpen) ||
    (snapshot?.status === 'title' && titleSettingsOpen);

  const paintStrokes = controllerRef.current?.getPaintStrokes() ?? [];

  return (
    <div className="sky-app-root">
      <canvas
        ref={canvasRef}
        className="sky-game-canvas"
        aria-label="云端飞翼 游戏画布"
      />

      {snapshot && snapshot.status === 'title' ? (
        <TitleOverlay
          selectedAircraft={snapshot.aircraftId}
          dailySeed={snapshot.dailySeed}
          progress={snapshot.progress}
          spawnLocation={spawnLocation}
          useGeoSpawn={useGeoSpawn}
          onLaunchMode={handleLaunchMode}
          onRequestLocation={handleRequestLocation}
          onToggleGeoSpawn={handleToggleGeoSpawn}
          onOpenHangar={() => setHangarOpen(true)}
          onOpenMuseum={handleOpenMuseumFromTitle}
          onOpenCodex={() => setCodexOpen(true)}
          onOpenPassport={() => setPassportOpen(true)}
          onOpenLeaderboard={platform.capabilities.leaderboard ? () => setLeaderboardOpen(true) : undefined}
          platformUser={platformUser}
          onToggleMapStyle={() => setMapStyleOpen((v) => !v)}
          mapStyleOpen={mapStyleOpen}
          onOpenSettings={() => setTitleSettingsOpen(true)}
          onToggleMute={handleToggleMute}
        />
      ) : null}

      {snapshot && isInRun ? (
        <FlightHud
          snapshot={snapshot}
          paintStrokes={paintStrokes}
          onPause={() => {
            if (snapshot.status === 'paused') controllerRef.current?.resume();
            else controllerRef.current?.pause();
          }}
          onToggleMute={handleToggleMute}
          onModeAction={handleModeAction}
          onSelectSkin={handleSelectSkin}
          onOpenPassport={handleOpenInFlightPassport}
          onOpenCodex={handleOpenInFlightCodex}
          onOpenGuide={handleOpenInFlightGuide}
          onToggleMapStyle={() => setMapStyleOpen((v) => !v)}
          mapStyleOpen={mapStyleOpen}
          onSetVirtualInput={handleVirtualInput}
          onTriggerSkill={handleTriggerSkill}
          onTriggerPowerDive={handleTriggerPowerDive}
          onFinishRunEarly={handleEndRunEarly}
        />
      ) : null}

      {snapshot && !snapshot.mapOverviewReady && snapshot.status === 'title' ? (
        <div className="map-loading-pill" role="status" aria-live="polite">
          <span className="map-loading-pill__dot" aria-hidden="true" />
          <span>底图加载中…</span>
        </div>
      ) : null}

      <AppModals
        snapshot={snapshot}
        controllerRef={controllerRef}
        isInRun={isInRun}
        mapStyleOpen={mapStyleOpen}
        hangarOpen={hangarOpen}
        passportOpen={passportOpen}
        codexOpen={codexOpen}
        modeGuideOpen={modeGuideOpen}
        showPauseModal={showPauseModal}
        expressPrepOpen={expressPrepOpen}
        raidPrepOpen={raidPrepOpen}
        raidPrepSession={raidPrepSession}
        courierPrepOpen={courierPrepOpen}
        skywritingStudioOpen={skywritingStudioOpen}
        lastSkywritingConfig={lastSkywritingConfig}
        museumOpen={museumOpen}
        leaderboardOpen={leaderboardOpen}
        onCloseMapStyle={() => setMapStyleOpen(false)}
        onCloseHangar={handleCloseHangar}
        onOpenCodexFromHangar={() => {
          returnToPrepAfterHangarRef.current = null;
          setHangarOpen(false);
          setCodexOpen(true);
        }}
        onCloseCodex={handleCloseCodex}
        onOpenCodex={() => setCodexOpen(true)}
        onCloseGuide={handleCloseGuide}
        onOpenGuide={() => setModeGuideOpen(true)}
        onClosePassport={handleClosePassport}
        onCloseTitleSettings={() => setTitleSettingsOpen(false)}
        onCloseExpressPrep={() => setExpressPrepOpen(false)}
        onCloseRaidPrep={() => setRaidPrepOpen(false)}
        onOpenRaidPrepFromSummary={() => {
          setRaidPrepSession((n) => n + 1);
          setRaidPrepOpen(true);
        }}
        onCloseCourierPrep={() => setCourierPrepOpen(false)}
        onOpenCourierPrepFromSummary={() => setCourierPrepOpen(true)}
        onCloseSkywritingStudio={() => setSkywritingStudioOpen(false)}
        onOpenSkywritingStudioFromSummary={() => {
          if (platform.capabilities.freeDrawingModes) setSkywritingStudioOpen(true);
        }}
        onCloseMuseum={handleCloseMuseum}
        onOpenMuseumFromPrep={handleOpenMuseumFromPrep}
        onCloseLeaderboard={() => setLeaderboardOpen(false)}
        onOpenHangarFromExpressPrep={handleOpenHangarFromExpressPrep}
        onOpenHangarFromPrep={handleOpenHangarFromPrep}
        onOpenHangarFromCourierPrep={handleOpenHangarFromCourierPrep}
        onSelectAircraft={handleSelectAircraft}
        onSelectSkin={handleSelectSkin}
        onPurchaseAircraft={handlePurchaseAircraft}
        onUpgradeTrack={handleUpgradeTrack}
        onPurchaseSkin={handlePurchaseSkin}
        onTrialAircraft={handleTrialAircraft}
        onExchangeJingchao={handleExchangeJingchao}
        onExchangeCourierFunds={handleExchangeCourierFunds}
        onSelectExpressDifficulty={handleSelectExpressDifficulty}
        onLaunchExpress={handleLaunchExpress}
        onLaunchExpedition={handleLaunchExpedition}
        onLaunchCourier={handleLaunchCourier}
        onLaunchSkywriting={handleLaunchSkywriting}
        onUpgradeCourierRig={handleUpgradeCourierRig}
        onSetCourierLoadout={handleSetCourierLoadout}
        onModeAction={handleModeAction}
        onSetAudio={handleSetAudio}
        onTogglePointerSteer={handleTogglePointerSteer}
        onFlyToLandmark={handleFlyToLandmark}
        onMarkAllAchievementsCelebrated={handleMarkAllAchievementsCelebrated}
        onEndRunEarly={handleEndRunEarly}
      />

      <PortraitRotateOverlay open={isPortraitTouch} />
    </div>
  );
}

export default App;
