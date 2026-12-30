import iconCss from '@fortawesome/fontawesome-free/css/fontawesome.min.css?raw';
import solid from '@fortawesome/fontawesome-free/webfonts/fa-solid-900.woff2?inline';
import regular from '@fortawesome/fontawesome-free/webfonts/fa-regular-400.woff2?inline';
import brands from '@fortawesome/fontawesome-free/webfonts/fa-brands-400.woff2?inline';
import license from '@fortawesome/fontawesome-free/LICENSE.txt?raw';

import { statusIconsCss } from './status-icons';

// ST supplies Font Awesome to both extensions and card UIs. Bundle the same
// free fonts locally so an empty <i> still renders in an offline reader.
function face(family: string, weight: number, url: string) {
  return `@font-face{font-family:"Font Awesome 6 ${family}";font-style:normal;font-weight:${weight};font-display:swap;src:url("${url}") format("woff2")}`;
}

const styles = '/*' + license + '*/\n' + iconCss +
  face('Free', 900, solid) + face('Free', 400, regular) + face('Brands', 400, brands) +
  '.fa-solid,.fas{font-weight:900}.fa-regular,.far,.fa-brands,.fab{font-weight:400}';

export function installIconFonts() {
  const node = document.createElement('style');
  node.setAttribute('data-tavern-icons', '');
  node.textContent = styles + '\n' + statusIconsCss;
  document.head.appendChild(node);
  return () => node.remove();
}
