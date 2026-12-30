// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { isReaderPhone } from '../companion-client';

// The title screen and the reader menu lead to the same settings pages.
export const readerSettings = [
  ['cards', '角色卡'],
  ['personas', '玩家'],
  ['lorebooks', '世界书'],
  ['presets', '预设'],
  ['memory', '记忆'],
  ['api', 'API设置'],
  ['plugins', '插件管理'],
  ['breakline', '破线发送'],
  ['illustration', '生图设置'],
  ['lan', '局域网设置'],
  ['state', '状态与设置'],
  ['desktop', '桌面管理'],
  ['about', '关于'],
] as const;

const phoneSettings = [['personas', '玩家'], ['api', 'API设置'], ['plugins','插件管理'], ['illustration', '生图档案与图库'], ['state', '外观与阅读'], ['about','关于']] as const;
const panelSettings = readerSettings.filter(([key]) => !['api','illustration','lan','breakline','desktop','plugins','about'].includes(key));

export function readerSettingsFor(localReader = true) {
  if(!localReader)return panelSettings;
  if(isReaderPhone())return phoneSettings;
  return readerSettings.filter(([key])=>key!=='desktop' || !!window.podDesktop);
}
