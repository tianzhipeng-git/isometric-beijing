import type { LeaderboardEntry, PlatformAdapter, PlatformCapabilities, PlatformUser } from './types';

const WEB_CAPABILITIES: PlatformCapabilities = {
  cloudSave: false,
  leaderboard: false,
  auth: false,
  freeDrawingModes: true,
  mapViewer: true,
  geolocation: true,
};

export function createWebPlatformAdapter(): PlatformAdapter {
  return {
    id: 'web',
    capabilities: WEB_CAPABILITIES,
    async init(): Promise<void> {},
    onSafeAreaChange(): () => void {
      return () => {};
    },
    async getUser(): Promise<PlatformUser | null> {
      return null;
    },
    async loadCloudSave(): Promise<string | null> {
      return null;
    },
    async saveCloudSave(_serializedJson: string): Promise<void> {},
    async submitScore(_boardKey: string, _score: number): Promise<void> {},
    async getLeaderboard(_boardKey: string): Promise<LeaderboardEntry[]> {
      return [];
    },
  };
}

export const platform: PlatformAdapter = createWebPlatformAdapter();
