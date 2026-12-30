import { ATLAS_IMAGES } from '../../core/reader-map';
import { getCompanionBootMeta } from '../companion-client';
import { panelMap } from '../pod-panel-client';
import './map-viewer.css';

// All frames request a fixed map number. Only the parent knows the transport.
const loading = new Map<number,Promise<Blob>>();
let last: {id:number; image:Blob}|undefined;
function load(id:number) {
  if (last?.id === id) return Promise.resolve(last.image);
  const ongoing = loading.get(id);
  if (ongoing) return ongoing;
  const read = async () => {
    const boot = getCompanionBootMeta();
    const signal = AbortSignal.timeout(90000);
    const [url,,mime] = ATLAS_IMAGES[id];
    if (boot?.podPanel) return panelMap(id,signal);
    const r = await fetch((boot?.lanReader ? '/api' : '') + url,{signal,redirect:'error'});
    if (!r.ok || r.headers.get('content-type')?.split(';')[0] !== mime) throw Error('地图暂时无法加载。');
    return r.blob();
  };
  const promise = read().then(image => { last = {id,image}; return image; }).finally(()=>loading.delete(id));
  loading.set(id,promise);
  return promise;
}

async function view(id:number) {
  if (document.querySelector('dialog.pod-map-view')) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'pod-map-view';
  dialog.setAttribute('aria-label','世界地图原图');
  const top = document.createElement('header');
  const label = document.createElement('span');
  label.textContent = '正在打开世界地图…';
  const close = document.createElement('button');
  close.textContent = '关闭地图';
  close.onclick = () => dialog.close();
  const zoom = document.createElement('button');
  zoom.textContent = '原始尺寸';
  zoom.hidden = true;
  const area = document.createElement('div');
  const image = new Image();
  image.alt = '世界地图';
  top.append(label,zoom,close);
  dialog.append(top,area);
  document.body.append(dialog);
  dialog.onclose = () => {
    if (image.src) URL.revokeObjectURL(image.src);
    dialog.remove();
  };
  dialog.showModal();
  try {
    const blob = await load(id);
    if (!dialog.open) return;
    image.src = URL.createObjectURL(blob);
    await image.decode();
    if (!dialog.open) return;
    label.textContent = image.naturalWidth + ' × ' + image.naturalHeight;
    zoom.hidden = false;
    area.append(image);
    zoom.onclick = () => {
      const raw = image.classList.toggle('original');
      zoom.textContent = raw ? '适合窗口' : '原始尺寸';
      if (raw) area.scrollTo((area.scrollWidth-area.clientWidth)/2,(area.scrollHeight-area.clientHeight)/2);
    };
  } catch { label.textContent = '地图无法打开，请关闭后重试。'; }
}

export function handleMapMessage(evt: MessageEvent) {
  const {type,id} = evt.data;
  if (type !== 'pod:map' && type !== 'pod:map-open') return false;
  if (!Number.isInteger(id) || !ATLAS_IMAGES[id]) return true;
  const port = evt.ports?.[0];
  if (type === 'pod:map-open') void view(id);
  else if (port) void load(id).then(blob=>port.postMessage(blob),()=>port.postMessage(null)).finally(()=>port.close());
  return true;
}
