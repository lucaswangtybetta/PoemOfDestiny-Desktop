// 这个入口只在 stdio 首帧处理后加载。新增业务域从这里导出，在 mcp-server.ts 组合依赖。
// 注册处理器时不要读写存档或初始化后台引擎；等待对应请求进入回调。
export { registerUploadActions } from './uploads.js';
export { registerPanelActions } from './panel.js';
export { registerCardActions } from './cards.js';
export { registerWorldbookActions } from './worldbooks.js';
export { registerMediaActions } from './media.js';
export { registerImportActions } from './imports.js';
export { registerRegexActions } from './regex.js';
export { registerPresetActions } from './presets.js';
export { registerHelperActions } from './helpers.js';
export { registerSettingsActions } from './settings.js';
export { registerUpdateActions, readUpdateLockState } from './updates.js';
export { registerSlotActions } from './slots.js';
export { registerVariableActions } from './state.js';
export { registerHistoryActions } from './history.js';
export { registerIllustrationActions } from './illustration.js';
export { registerFloorFieldActions } from './floor-fields.js';
export { registerSubmissionActions } from './submissions.js';
export { registerImActions } from './im.js';
export { registerAnalyzerActions } from './analyzer.js';
export { registerTableActions } from './tables.js';
export { registerCompanionActions } from './companion.js';
export { registerExtensionActions } from './extensions.js';
