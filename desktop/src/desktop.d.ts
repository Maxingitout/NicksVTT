interface Window {
  vttDesktop?: {
    savePlayerData(data: unknown): Promise<{saved:boolean;path:string}>;
    loadPlayerData(userId: number): Promise<unknown | null>;
    exportPlayerData(data: unknown): Promise<{canceled:boolean;path?:string}>;
    restorePlayerData(): Promise<unknown | null>;
  };
}
