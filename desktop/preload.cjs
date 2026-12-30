'use strict';
const {contextBridge,ipcRenderer}=require('electron');
// Only the main reader can access this small set of desktop commands.
if(process.isMainFrame)contextBridge.exposeInMainWorld('podDesktop',{
  run:(action,library)=>ipcRenderer.invoke('pod:desktop',action,library),
});
