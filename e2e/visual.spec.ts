import { expect, test, type Page } from '@playwright/test';

async function setDsl(page: Page, text: string) {
  await page.getByRole('button', { name: 'YAML', exact: true }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(text);
}
const view = (page: Page, name: 'YAML' | 'Card' | 'Flow') =>
  page.getByRole('button', { name, exact: true }).click();
/** The stored draft is the whole document; the editor only renders the lines on screen. */
const source = (page: Page) => page.evaluate(() => localStorage.getItem('r20m:v1:draft'));
const node = (page: Page, text: string) => page.locator('.node', { hasText: text });

const SRC = `# keep me
macros:
  base:
    template: default
    fields:
      name: Base  # beside
      Hit: '[[1d20]]'
  child:
    extends: base
    fields:
      Damage: 1d6
    choose:
      prompt: Pick
      options:
        # about one
        - { label: One, value: 1 }
        - label: Two
          value: two
`;

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('card edits go to the YAML and the output, and undo', async ({ page }) => {
  await setDsl(page, SRC);
  await view(page, 'Card');
  const output = page.locator('.card pre').first();

  await page.getByRole('button', { name: /^Edit name:/ }).click();
  const box = page.getByRole('textbox', { name: 'name', exact: true });
  await expect(box).toBeFocused();
  await box.fill('');
  await page.keyboard.type('Fire: ball');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('X');
  await expect(output).toContainText('{{name=Fire: balXl}}');
  await expect(box).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Edit name: Fire: balXl/ })).toBeFocused();
  await expect.poll(() => source(page)).toBe(SRC.replace('name: Base', "name: 'Fire: balXl'"));

  await page.getByLabel('New field name').fill('Range');
  await page.getByRole('button', { name: 'Add field' }).click();
  await expect(page.getByRole('textbox', { name: 'Range' })).toBeFocused();
  await page.keyboard.type('60 ft');
  // Clicking away must not lose the click.
  await page.getByRole('button', { name: 'Remove Hit' }).click();
  await expect(output).toHaveText('&{template:default} {{name=Fire: balXl}} {{Range=60 ft}}');

  // Renaming a field and going straight to its value keeps both edits.
  await page.getByRole('button', { name: 'Rename Range' }).click();
  await page.getByRole('textbox', { name: 'New name for Range' }).fill('Reach');
  await page.getByRole('button', { name: /^Edit Range:/ }).click();
  await expect(page.getByRole('textbox', { name: 'Reach' })).toBeFocused();
  await page.keyboard.type('!');
  await expect(output).toContainText('{{Reach=60 ft!}}');
  for (let i = 0; i < 2; i++) await page.keyboard.press('ControlOrMeta+z');
  await expect(output).toContainText('{{Range=60 ft}}');

  await page.keyboard.press('ControlOrMeta+z');
  await expect(output).toContainText('{{Hit=[[1d20]]}}');
  for (let i = 0; i < 12; i++) await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.r20-title')).not.toContainText('Fire');
});

test('keyboard focus stays on a field that was renamed', async ({ page }) => {
  await setDsl(page, SRC);
  await view(page, 'Card');
  await page.getByRole('button', { name: 'Rename Hit' }).click();
  await page.getByRole('textbox', { name: 'New name for Hit' }).fill('Reach');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: /^Edit Reach:/ })).toBeFocused();
});

test('a click that ends a rename opens the text inside the renamed field', async ({ page }) => {
  await setDsl(
    page,
    `macros:
  m:
    template: default
    fields:
      menu: { choose: { prompt: Pick, options: [{ label: One }, { label: Two }] } }
`,
  );
  await view(page, 'Card');
  await page.getByLabel('Show option of Pick').selectOption('Two');
  await page.getByRole('button', { name: 'Rename menu' }).click();
  await page.getByRole('textbox', { name: 'New name for menu' }).fill('list');
  await page.getByRole('button', { name: 'Edit label: Two' }).click();
  await expect(page.getByRole('textbox', { name: 'label' })).toBeFocused();
  await page.keyboard.type('!');
  await expect(page.locator('.card pre').first()).toContainText('{{list=?{Pick\n|One\n|Two!\n} }}');
});

test('card overrides and removes inherited fields in the child only', async ({ page }) => {
  await setDsl(page, SRC);
  await view(page, 'Card');
  await page.getByLabel('Macro', { exact: true }).selectOption('child');
  await expect(page.locator('[data-field="name"]')).toContainText('from base');
  await page.getByRole('button', { name: /^Edit name:/ }).click();
  await page.keyboard.type(' child');
  await page.keyboard.press('Tab');
  await expect(page.locator('[data-field="name"]')).toContainText('overrides base');
  await page.getByRole('button', { name: 'Remove Hit' }).click();
  await expect(page.locator('[data-field="Hit"]')).toContainText('Removed');
  await expect
    .poll(() => source(page))
    .toBe(SRC.replace('Damage: 1d6', 'Damage: 1d6\n      name: Base child\n      Hit: null'));
  await page.getByRole('button', { name: 'Put back Hit' }).click();
  await expect(page.locator('[data-field="Hit"]')).toContainText('1d20');
});

test('flow edits, adds, reorders and deletes options', async ({ page }) => {
  await setDsl(page, SRC);
  await view(page, 'Flow');
  await page.getByLabel('Macro', { exact: true }).selectOption('child');
  await node(page, 'Pick').click();
  await page.getByRole('button', { name: 'Add option' }).click();
  const label = page.getByRole('textbox', { name: 'label' });
  await expect(label).toBeFocused();
  await label.fill('Three: 3');
  await expect(node(page, 'Three: 3')).toBeVisible();
  await page.getByRole('button', { name: 'Move up' }).click();
  await expect(page.getByRole('button', { name: 'Move up' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.node.option .node-title')).toHaveText(['Three: 3', 'One', 'Two']);

  await node(page, 'Two').click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.card pre').nth(1)).toContainText('?{Pick\n|Three: 3\n|One,1\n}');
  await expect
    .poll(() => source(page))
    .toBe(
      SRC.replace(
        / {8}# about one[^]*/,
        "        - label: 'Three: 3'\n" +
          '        # about one\n        - { label: One, value: 1 }\n',
      ),
    );
});

test('invalid YAML pauses the views until it is fixed', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (e) => errors.push(e));
  for (const bad of [
    'macros: [',
    'macros:\n  m:\n    nope: 1\n',
    'macros:\n  m:\n    extends: x\n',
  ]) {
    await setDsl(page, bad);
    for (const name of ['Card', 'Flow'] as const) {
      await view(page, name);
      await expect(page.locator('.problem')).toBeVisible();
      await expect(page.locator('#visual textarea, .node')).toHaveCount(0);
    }
  }
  await page.locator('.problem').getByRole('button', { name: 'Edit in YAML' }).click();
  await expect(page.locator('.cm-content')).toBeFocused();
  await setDsl(page, SRC);
  await view(page, 'Flow');
  await expect(page.locator('.node.macro')).toBeVisible();
  expect(errors).toEqual([]);
});

test('every example opens in both views, unchanged, without page overflow', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (e) => errors.push(e));
  page.on('dialog', (d) => d.accept());
  await page.setViewportSize({ width: 390, height: 844 });
  const names = await page
    .locator('#examples option')
    .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter(Boolean));
  expect(names.length).toBeGreaterThan(5);
  for (const name of names) {
    await view(page, 'YAML');
    await page.locator('#examples').selectOption(name);
    const before = await source(page);
    for (const v of ['Card', 'Flow'] as const) {
      await view(page, v);
      const picker = page.getByLabel('Macro', { exact: true });
      for (const macro of await picker.locator('option').allTextContents()) {
        await picker.selectOption(macro);
        await expect(
          page.locator(v === 'Card' ? '.r20-card, .message' : '.node.macro').first(),
        ).toBeVisible();
        await expect(page.locator('.problem')).toHaveCount(0);
        if (v === 'Flow') {
          const nodes = page.locator('.node');
          for (let i = 0; i < (await nodes.count()); i++) await nodes.nth(i).click();
        }
        const over = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(over).toBe(false);
      }
    }
    // Longer than the delay before an edit reaches the draft.
    await page.waitForTimeout(250);
    expect(await source(page)).toBe(before);
  }
  expect(errors).toEqual([]);
});

test('Card uses name as the title of the default template', async ({ page }) => {
  await setDsl(
    page,
    'macros:\n  m:\n    template: default\n    fields: { title: Row, name: Header }\n',
  );
  await view(page, 'Card');
  await expect(page.locator('.r20-title [data-field]')).toHaveCount(1);
  await expect(page.locator('.r20-title [data-field="name"]')).toBeVisible();
  await expect(page.locator('.row[data-field="title"]')).toBeVisible();
});

test('Card treats a switch as off when its variable is empty', async ({ page }) => {
  await setDsl(
    page,
    `vars: { off: '' }
macros:
  m:
    template: 5eDefault
    fields: { simple: '\${off}', weapondamage: 1d6 }
`,
  );
  await view(page, 'Card');
  await expect(
    page.getByRole('region', { name: 'Not shown in Roll20' }).locator('[data-field]'),
  ).toContainText('needs simple');
});

test('Card draws the monster stat table and marks text that Roll20 drops', async ({ page }) => {
  await setDsl(
    page,
    `macros:
  ogre:
    template: 5eDefault
    fields: { title: Ogre, npccorestats: 1, npc_wisdom: 7, npc_charisma_mod: -2 }
    text: after the card
`,
  );
  await view(page, 'Card');
  const cells = page.locator('.stat-table > *');
  await expect(cells).toHaveCount(21);
  await expect(cells.nth(16)).toContainText('7');
  await expect(cells.nth(17)).toBeEmpty();
  await expect(cells.nth(19)).toBeEmpty();
  await expect(cells.nth(20)).toContainText('-2');
  await expect(page.locator('.message')).toContainText('Roll20 shows this only if');
});
