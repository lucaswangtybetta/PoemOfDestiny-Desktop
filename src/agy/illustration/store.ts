// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ArtRecord, ArtSummary, ArtScope, ArtPlan, ArtAsset, ArtList, ArtSettings } from '../../core/floor-art.js';
import type { ChatArtStatus } from '../../core/art-wardrobe.js';
import { buildDesigns, digest, planIllustrations } from './planner.js';
import { resolveWardrobe, WardrobeStore } from './wardrobe.js';
import { ChatCharacterArt } from './chat-characters.js';
import { paint } from './paint.js';
import { artFolder, readArt, readArtAsset, saveArt } from './gallery.js';

type Planning = { story: string; scene: string; settings: ArtSettings; key: string; sourceHash: string;
  index: number; checkSource: () => void };
type Activity = { job?: 'planning' | 'building'; error?: string; notice?: string; errors?: Map<string, string>; portraitId?: string };
type RenderJob = { folder: string; planId: string; run: () => Promise<void> };
const message = (error: unknown) => error instanceof Error && !('code' in error) ? error.message.slice(0, 250) : '生图任务失败，请重试。';
const slotId = (plan: ArtPlan, i: number) => plan.id || 'legacy-' + i;

// No model text, prompt or image is written into the saved narrative.
export class FloorArtStore {
  private readonly activities = new Map<string, Activity>();
  private readonly queue: RenderJob[] = [];
  private current?: RenderJob;
  readonly wardrobe: WardrobeStore;
  readonly characters: ChatCharacterArt;
  constructor(private readonly root: string) {
    this.wardrobe = new WardrobeStore(root);
    this.characters = new ChatCharacterArt(this.wardrobe, root);
  }

  get busy() {
    return this.characters.busy || !!this.current || this.queue.length > 0 || [...this.activities.values()].some(state => !!state.job);
  }

  private folder(scope: ArtScope, ref: string) {
    return artFolder(this.root, scope, digest(ref));
  }
  record(scope: ArtScope, ref: string): ArtRecord { return readArt(this.folder(scope, ref)); }

  private renderState(folder: string, id?: string) {
    const matches = (job: RenderJob) => job.folder === folder && (!id || job.planId === id);
    if (this.current && matches(this.current)) return 'painting' as const;
    if (this.queue.some(matches)) return 'queued' as const;
  }
  list(scope: ArtScope, refs: string[]) {
    const result: ArtList = Object.create(null);
    for (const ref of refs) {
      const folder = this.folder(scope, ref);
      const activity = this.activities.get(folder);
      let state: ReturnType<typeof readArt>;
      try { state = readArt(folder); }
      catch (error) {
        result[ref] = { plans: 0, images: 0, version: 0, error: message(error) };
        continue;
      }
      if (!state.version && !activity) continue;
      const slots = state.plans.map((plan, i) => {
        const id = slotId(plan, i);
        const latest = state.images.find(im => im.planId ? im.planId === id : im.tags === plan.tags);
        return {
          id, title: plan.title, anchor: plan.anchor ?? '', paragraph: plan.paragraph ?? state.paragraph ?? -1,
          excerpt: plan.excerpt ?? '', latest: latest?.id,
          state: this.renderState(folder, id), error: activity?.errors?.get(id),
        };
      });
      result[ref] = { batchRender: true, plans: slots.length, images: state.images.length, version: state.version,
        slots, latest: state.images[0]?.id, archived: state.archived, notice: activity?.notice,
        error: activity?.error, job: this.renderState(folder) ? 'painting' : activity?.job };
    }
    return result;
  }
  private start(folder: string, job: 'planning' | 'building', task: () => Promise<string>) {
    if (this.activities.get(folder)?.job || this.renderState(folder)) throw new Error('本楼已有任务，请等待完成。');
    const state: Activity = { job };
    this.activities.set(folder, state);
    void task().then(notice => { state.job = undefined; state.notice = notice; },
      error => { state.job = undefined; state.error = message(error); });
  }
  plan(scope: ArtScope, ref: string, request: Planning) {
    const folder = this.folder(scope, ref);
    this.start(folder, 'planning', async () => {
      const { story, scene, sourceHash, settings, key } = request;
      const cards = this.wardrobe.list(scope).cards;
      const plans = await planIllustrations(settings.planner, key, story, scene, '', cards);
      request.checkSource();
      const current = readArt(folder);
      // Refreshing a matching plan must not detach an already painted image.
      // A changed source, position or prompt always gets a fresh id.
      const previous = current.sourceHash === sourceHash ? [...current.plans] : [];
      const next = plans.map(plan => {
        const index = previous.findIndex(p => p.paragraph === plan.paragraph && p.anchor === plan.anchor && p.tags === plan.tags);
        const id = index >= 0 ? previous.splice(index, 1)[0].id : undefined;
        return { ...plan, id: id || randomUUID() };
      });
      saveArt(folder, { ...current, plans: next, sourceHash, direction: '', paragraph: -1, selected: 0 });
      return '已设置 ' + plans.length + ' 处插图';
    });
  }
  build(scope: ArtScope, ref: string, request: Planning) {
    const folder = this.folder(scope, ref);
    this.start(folder, 'building', async () => {
      const { story, scene, settings, key } = request;
      const designs = await buildDesigns(settings.planner, key, story, scene, this.wardrobe.list(scope).cards);
      request.checkSource();
      const current = readArt(folder);
      const archived = this.wardrobe.archive(scope, designs, request.index);
      if (archived.names.length) saveArt(folder, { ...current, archived });
      return archived.names.length ? '生图建档完成 · ' + archived.characters + ' 位角色 · ' + archived.outfits + ' 套服装' : '本楼没有需要新增的生图档案';
    });
  }
  // One synchronous dispatch reserves the entire floor before the next device
  // can enqueue another batch. A phone may go offline after this one request.
  paintAll(scope: ArtScope, ref: string, version: number, redraw: boolean, request: Planning) {
    const current = this.list(scope, [ref])[ref];
    if (!current?.slots?.length) throw new Error('请先获取本楼的生图提示词。');
    if (current.version !== version) throw new Error('插图已更新，请核对后再点一键生图。');
    if (current.job) return;
    const missing = current.slots.filter(slot => !slot.latest);
    if (redraw && missing.length) throw new Error('本楼仍有缺图，请重新核对插图。');
    const selected = redraw ? current.slots : missing;
    for (const slot of selected) this.paint(scope, ref, slot.id, request);
  }
  paint(scope: ArtScope, ref: string, id: string, request: Planning) {
    const folder = this.folder(scope, ref);
    const activity = this.activities.get(folder) ?? {};
    if (activity.job) throw new Error('请等待本楼的提示词或档案更新完成。');
    if (this.renderState(folder, id)) return;
    const state = readArt(folder);
    if (state.sourceHash && state.sourceHash !== request.sourceHash) throw new Error('楼层正文已修改，请重新获取生图提示词。');
    const plan = state.plans.find((entry, index) => slotId(entry, index) === id);
    if (!plan) throw new Error('该插图位置已变化，请重新打开本楼。');
    const { settings, key, checkSource } = request;
    const { painter } = settings;
    activity.error = undefined;
    activity.notice = undefined;
    activity.errors?.delete(id);
    this.activities.set(folder, activity);
    this.queue.push({ folder, planId: id, run: async () => {
      // Look up the card at render time so editing a profile also fixes an existing position.
      checkSource();
      const tags = resolveWardrobe(plan.tags, this.wardrobe.list(scope).cards);
      const imageId = randomUUID();
      fs.mkdirSync(folder, { recursive: true });
      const result = await paint(settings, painter, key, tags, path.join(folder, imageId));
      const current = readArt(folder);
      current.images.unshift({ id: imageId, planId: id, created: new Date().toISOString(), painter, floor: request.index,
        title: plan.title, tags: plan.tags, ...result });
      saveArt(folder, current);
    } });
    void this.pump();
  }
  // Portraits share the painter queue with illustrations, but never become
  // floor slots. Closing the avatar window leaves a finished image in the library.
  private portraitGroup(name: string, player: boolean) {
    return digest(JSON.stringify(['portrait', player, name]));
  }
  portraitStatus(scope: ArtScope, person: Pick<ChatArtStatus, 'name' | 'player'>): ChatArtStatus['portrait'] {
    const group = this.portraitGroup(person.name, !!person.player);
    const folder = artFolder(this.root, scope, group);
    const activity = this.activities.get(folder);
    if (!activity) return;
    const id = activity.portraitId;
    return { state: this.renderState(folder), error: activity.errors?.get('avatar'),
      result: id && readArt(folder).images.some(i => i.id === id) ? { id, group } : undefined };
  }
  paintPortrait(scope: ArtScope, name: string, player: boolean, settings: ArtSettings, key: string, source: () => string) {
    const folder = artFolder(this.root, scope, this.portraitGroup(name, player));
    if (this.renderState(folder)) throw new Error('该角色正在生成头像，请稍候。');
    source();
    const activity: Activity = {};
    this.activities.set(folder, activity);
    this.queue.push({ folder, planId: 'avatar', run: async () => {
      const tags = source();
      const id = randomUUID();
      fs.mkdirSync(folder, { recursive: true });
      const result = await paint(settings, settings.painter, key, tags, path.join(folder, id), 'avatar');
      const current = readArt(folder);
      current.images.unshift({ id, created: new Date().toISOString(), painter: settings.painter,
        portrait: name, title: name + ' · 头像', tags, ...result });
      saveArt(folder, current);
      activity.portraitId = id;
    } });
    void this.pump();
  }
  private async pump() {
    if (this.current) return;
    while (this.queue.length) {
      const job = this.queue.shift()!;
      this.current = job;
      try { await job.run(); }
      catch (error) {
        const activity = this.activities.get(job.folder)!;
        (activity.errors ??= new Map()).set(job.planId, message(error));
      } finally { this.current = undefined; }
    }
  }
  asset(scope: ArtScope, ref: string, id: string, thumb: boolean): ArtAsset {
    const folder = this.folder(scope, ref);
    return readArtAsset(folder, id, thumb);
  }
}
