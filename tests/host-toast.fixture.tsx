import { ensureHostDomCompatShims } from '../src/ui/host-compat';
import styles from '../src/ui/styles.css?inline';

async function run() {
  document.head.append(Object.assign(document.createElement('style'), { textContent: styles }));
  const host = window as any;
  const existing = host.toastr = {};
  ensureHostDomCompatShims();
  if (host.toastr !== existing) throw Error('overwrote an existing toastr');
  delete host.toastr;
  ensureHostDomCompatShims();
  const api = host.toastr;
  const toast = () => document.querySelector<HTMLElement>('.st-host-toast');
  const previous = api.info('waiting');
  const message = 'Unknown field <img src="invalid">';
  const current = api.error(message, 'Extension');
  api.clear(previous);
  api.success('background refresh');
  const visible = toast();
  if (!visible || visible.textContent !== 'Extension · ' + message || visible.children.length
    || visible.role !== 'alert' || getComputedStyle(visible).pointerEvents !== 'none'
    || document.querySelectorAll('.st-host-toast').length !== 1) throw Error('missing or unsafe error notice');
  api.remove(current);
  if (toast()) throw Error('failed to dismiss notice');
  api.success('saved', undefined, { timeOut: 25 });
  if (toast()?.textContent !== 'saved') throw Error('missing success notice');
  await new Promise(resolve => setTimeout(resolve, 100));
  if (toast()) throw Error('notice did not expire');
}
const report = (body: string) => fetch('/result', { method: 'POST', body });
run().then(() => report('ok'), error => report(String(error)));
