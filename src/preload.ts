import { contextBridge, ipcRenderer } from 'electron';
import type { Bridge } from './bridge.js';
import type { State } from './connector.js';

const bridge: Bridge = {
  state: () => ipcRenderer.invoke('state'),
  onState: (show) => void ipcRenderer.on('show', (_, state: State) => show(state)),
  lists: () => ipcRenderer.invoke('lists'),
  read: () => ipcRenderer.invoke('read'),
  setTally: (address) => ipcRenderer.invoke('setTally', address),
  setCompany: (company) => ipcRenderer.invoke('setCompany', company),
  openConnection: () => ipcRenderer.invoke('openConnection'),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  save: () => ipcRenderer.invoke('save'),
  startsItself: () => ipcRenderer.invoke('startsItself'),
  setStartsItself: (on) => ipcRenderer.invoke('setStartsItself', on),
  isTrial: TRIAL,
  changes: () => ipcRenderer.invoke('changes'),
  prepareChange: (wish) => ipcRenderer.invoke('prepareChange', wish),
  writeChange: (id) => ipcRenderer.invoke('writeChange', id),
};
contextBridge.exposeInMainWorld('connector', bridge);
