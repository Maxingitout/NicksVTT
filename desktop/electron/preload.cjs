const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vttDesktop', {
  savePlayerData: data => ipcRenderer.invoke('player-data:save', data),
  loadPlayerData: userId => ipcRenderer.invoke('player-data:load', userId),
  exportPlayerData: data => ipcRenderer.invoke('player-data:export', data),
  restorePlayerData: () => ipcRenderer.invoke('player-data:restore'),
});
