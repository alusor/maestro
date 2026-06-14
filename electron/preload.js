// Minimal preload — contextIsolation is on; nothing is exposed for the POC.
// All API access happens over HTTP fetch from the renderer to the local Next server,
// so no contextBridge surface is needed.
window.addEventListener('DOMContentLoaded', () => {});
