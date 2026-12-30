import assert from 'node:assert/strict';
import path from 'node:path';
import { fakeComfy } from '../tests/fixtures/comfy-server.mjs';

// Only run from the synthetic --api story. This endpoint never forwards a job.
export async function checkWorkflowPicker(page, art, output) {
  const initial = page.viewportSize();
  const server = await fakeComfy();
  const button = (root, name) => root.getByRole('button', { name, exact: true });
  const header = page.getByRole('navigation', { name: '主导航' });
  const workflow = art.locator('.art-comfy');
  const files = workflow.getByRole('group', { name: '本机图片工作流' });
  const style = ['正向前缀', '正向后缀', '负面提示词'].map(name => art.getByRole('textbox', { name, exact: true }));
  const readStyle = () => Promise.all(style.map(el => el.inputValue()));
  const field = name => workflow.getByRole(name === '本机 ComfyUI 地址' ? 'textbox' :
    name === '搜索工作流' ? 'searchbox' : 'combobox', { name, exact: true });
  const detect = async () => {
    await button(art, '检测工作流').click();
    await files.waitFor();
    assert.equal(await files.getByRole('button').count(), 2);
  };
  try {
    await page.setViewportSize({ width: 1340, height: 1080 });
    const original = await readStyle();
    assert(original[0].startsWith('komorebeams, A finely detailed Japanese anime'));
    assert.equal(original[1], 'no text');
    assert(original[2].startsWith('3D, realistic, realistic meca,'));
    await field('本机 ComfyUI 地址').fill(server.url);
    await detect();
    await workflow.getByText('尚未选择', { exact: true }).waitFor();
    await field('搜索工作流').fill('海');
    assert.equal(await files.getByRole('button').count(), 1);
    await files.getByRole('button', { name: /海风/ }).click();
    await workflow.getByText(/已选作正文插图/).waitFor();
    assert.equal(await field('正向提示词').inputValue(), '31.text');
    await field('图片输出').selectOption('99');
    await workflow.getByText(/已选作正文插图/).waitFor();
    await field('写入方式').selectOption('append');
    await workflow.locator('summary').click();
    assert.equal(await field('负面提示词节点').inputValue(), '28.text');
    await field('负面提示词节点').selectOption('');
    await files.getByRole('button', { name: /海风/ }).click();
    await workflow.getByText(/已选作正文插图/).waitFor();
    await workflow.locator('summary').click();
    assert.equal(await field('负面提示词节点').inputValue(), '');
    await field('负面提示词节点').selectOption('28.text');
    await field('种子模式').selectOption('random');
    await button(workflow, '角色头像').click();
    await files.getByRole('button', { name: /人物小像/ }).click();
    await workflow.getByText(/已选作角色头像/).waitFor();
    assert.equal(await field('正向提示词').inputValue(), '112.text');
    assert.equal(await field('图片输出').inputValue(), '170');
    await workflow.locator('summary').click();
    assert.equal(await field('负面提示词节点').inputValue(), '');
    assert.deepEqual(await readStyle(), original);
    for (const [index, control] of style.entries()) await control.fill('changed-' + index);
    await button(art, '恢复默认提示词').click();
    assert.deepEqual(await readStyle(), original);
    assert.equal(await field('本机 ComfyUI 地址').inputValue(), server.url);
    await button(art, '保存设置').click();
    await art.getByText('生图设置已保存。').waitFor();
    await button(header, '正文').click();
    await button(header, '设置').click();
    await button(page.getByRole('group', { name: '设置菜单' }), '生图设置').click();
    await workflow.getByText('海风 · #99', { exact: true }).waitFor();
    await workflow.getByText('人物小像 · #170', { exact: true }).waitFor();
    assert.deepEqual(await readStyle(), original);
    await detect();
    await workflow.getByText(/已选作正文插图/).waitFor();
    assert.equal(await field('图片输出').inputValue(), '99');
    assert.equal(await field('写入方式').inputValue(), 'append');
    await workflow.locator('summary').click();
    assert.equal(await field('负面提示词节点').inputValue(), '28.text');
    assert.equal(await field('种子模式').inputValue(), 'random');
    assert(!/private-|test\.safetensors/.test(await workflow.innerText()));
    if (output) await workflow.screenshot({ path: path.join(output, 'comfy-workflows.png') });
    await page.setViewportSize({ width: 320, height: 740 });
    assert(await workflow.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'narrow workflow picker overflow');
    await button(workflow, '角色头像').click();
    await workflow.getByText(/已选作角色头像/).waitFor();
    await button(workflow, '改为跟随正文').click();
    await workflow.getByText('跟随正文插图', { exact: true }).waitFor();
    await page.setViewportSize(initial);
    delete server.files['插图/海风.json'];
    await button(art, '检测工作流').click();
    await workflow.getByText('请重新选择', { exact: true }).waitFor();
    assert.equal(await files.getByRole('button').count(), 1);
    page.once('dialog', dialog => dialog.accept());
    await button(art, '恢复默认设置').click();
    await art.getByText('已恢复默认生图设置。').waitFor();
    await files.waitFor({ state: 'detached' });
    assert.equal(server.prompts.length, 0);
    assert(server.requests.every(r => r.method === 'GET' && !r.auth));
    console.log('PASS  ComfyUI detection, search, output and prompt selection, avatar override, save, reopen, stale file and reset');
  } finally {
    server.close();
    await page.setViewportSize(initial);
  }
}
