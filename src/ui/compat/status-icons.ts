import checkedShield from '@iconify-icons/game-icons/checked-shield';
import fist from '@iconify-icons/game-icons/fist';
import focusedLightning from '@iconify-icons/game-icons/focused-lightning';
import heartPlus from '@iconify-icons/game-icons/heart-plus';
import idCard from '@iconify-icons/game-icons/id-card';
import openBook from '@iconify-icons/game-icons/open-book';
import roundStar from '@iconify-icons/game-icons/round-star';
import semiClosedEye from '@iconify-icons/game-icons/semi-closed-eye';
import skills from '@iconify-icons/game-icons/skills';
import spikedHalo from '@iconify-icons/game-icons/spiked-halo';
import vitruvianMan from '@iconify-icons/game-icons/vitruvian-man';
import waterDrop from '@iconify-icons/game-icons/water-drop';
import wingfoot from '@iconify-icons/game-icons/wingfoot';

// Game Icons contributors, https://game-icons.net/ (CC BY 3.0).
// The original status panel uses Iconify URLs as CSS masks. Keep its layout
// and theme, but don't depend on cross-origin requests or service quotas.
const icons = {
  'checked-shield': checkedShield,
  'fist': fist,
  'focused-lightning': focusedLightning,
  'heart-plus': heartPlus,
  'id-card': idCard,
  'open-book': openBook,
  'round-star': roundStar,
  'semi-closed-eye': semiClosedEye,
  'skills': skills,
  'spiked-halo': spikedHalo,
  'vitruvian-man': vitruvianMan,
  'water-drop': waterDrop,
  'wingfoot': wingfoot,
};

export const statusIconsCss = '/* Game Icons contributors, https://game-icons.net/ · https://creativecommons.org/licenses/by/3.0/ */\n' +
  Object.entries(icons).map(([name, icon]) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icon.width ?? 16} ${icon.height ?? 16}">${icon.body}</svg>`;
    const host = `[style*="api.iconify.design/game-icons/${name}.svg"]`;
    return `${host}{--tavern-icon:url("data:image/svg+xml,${encodeURIComponent(svg)}")}
      ${host}[style*="--status-icon"]{--status-icon:var(--tavern-icon)!important}
      ${host}[style*="--resource-icon"]{--resource-icon:var(--tavern-icon)!important}`;
  }).join('\n');
