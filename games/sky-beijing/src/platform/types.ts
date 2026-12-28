export type PlatformId = 'web' | 'bilibili-toy';

export interface PlatformUser {
  id: string;
  name: string;
  avatar?: string;
}

export interface PlatformCapabilities {
  cloudSave: boolean;
  leaderboard: boolean;
  auth: boolean;
  freeDrawingModes: boolean;
  mapViewer: boolean;
  geolocation: boolean;
}

export interface LeaderboardEntry {
  rank: number;
  name: string;
  score: number;
  avatar?: string;
  isSelf?: boolean;
}

export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PlatformAdapter {
  readonly id: PlatformId;
  readonly capabilities: PlatformCapabilities;
  init(): Promise<void>;
  onSafeAreaChange(listener: (insets: SafeAreaInsets) => void): () => void;
  getUser(): Promise<PlatformUser | null>;
  loadCloudSave(): Promise<string | null>;
  saveCloudSave(serializedJson: string): Promise<void>;
  submitScore(boardKey: string, score: number): Promise<void>;
  getLeaderboard(boardKey: string): Promise<LeaderboardEntry[]>;
}
