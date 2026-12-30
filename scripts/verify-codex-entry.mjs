// A page refresh always returns to the title screen, even with a pending turn.
export async function resumeCurrentSave(page) {
  await page.getByRole('navigation', {name:'游戏菜单'}).getByRole('button', {name:'继续游戏'}).click();
  await page.getByRole('group', {name:'存档列表'}).getByRole('button', {name:/当前$/}).click();
  await page.getByRole('navigation', {name:'主导航'}).waitFor();
}
