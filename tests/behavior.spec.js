const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const FRONTEND = process.env.FRONTEND_URL || 'http://localhost:3000';
const BACKEND = process.env.BACKEND_URL || 'http://localhost:5000';

const ARTIFACTS = process.env.ARTIFACTS_DIR || '/logs/artifacts';
try {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
} catch (e) {
  void e;
}

function writeJson(name, data) {
  try {
    fs.writeFileSync(path.join(ARTIFACTS, name), JSON.stringify(data, null, 2));
  } catch (e) {
    void e;
  }
}

function uniqueId(tag) {
  return `qa.${tag}.${Date.now()}.${Math.floor(Math.random() * 1e6)}`;
}

async function receive(request, binId, sku, qty, price) {
  const resp = await request.post(`${BACKEND}/api/bins/${binId}/receive`, { data: { sku, qty, price } });
  expect(resp.ok(), `receiving "${sku}" into bin ${binId} should succeed`).toBeTruthy();
  return resp.json();
}

async function getBin(request, binId) {
  const bins = await (await request.get(`${BACKEND}/api/bins`)).json();
  return bins.find((b) => b.id === binId);
}

test('[P2P] can load the application and render bins', async ({ page }) => {
  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.container')).toContainText('WareSpace Inventory');
  await expect(page.locator('[data-testid="bin-1"]')).toContainText('Bin A');
});

test('[F2P][D1] prices with certain fractional cents calculate without dropping pennies', async ({
  request,
  page
}) => {
  const sku = uniqueId('d1-float');
  const before = await getBin(request, 1);

  await receive(request, 1, sku, 1, 19.99);

  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  const valText = await page.locator('[data-testid="val-1"]').innerText();
  writeJson('d1_value_text.json', { before: before.totalValue, valText });

  const after = await getBin(request, 1);
  expect(
    Math.round((after.totalValue - before.totalValue) * 100) / 100,
    'adding one $19.99 item must increase the bin\u2019s total value by exactly $19.99, not $19.98'
  ).toBe(19.99);
});

test('[F2P][D2] archived items do not count toward bin capacity', async ({ request, page }) => {
  const sku = uniqueId('d2-archive');
  const before = await getBin(request, 1);

  const bin = await receive(request, 1, sku, 50, 10);
  const item = bin.items.find((i) => i.sku === sku);

  const deleteResp = await request.delete(`${BACKEND}/api/items/${item.id}`);
  expect(deleteResp.ok(), 'deleting the item should succeed').toBeTruthy();

  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  const after = await getBin(request, 1);
  writeJson('d2_capacity.json', { beforeCapacity: before.usedCapacity, afterCapacity: after.usedCapacity });

  expect(
    after.usedCapacity,
    'archiving an item must not leave its quantity counted in the bin\u2019s used capacity'
  ).toBe(before.usedCapacity);
});

test('[F2P][D3] transferring stock immediately updates both bins\u2019 capacity on screen', async ({
  request,
  page
}) => {
  const sku = uniqueId('d3-stale');
  const bin = await receive(request, 1, sku, 5, 10);
  const item = bin.items.find((i) => i.sku === sku);
  const before1 = await getBin(request, 1);
  const before2 = await getBin(request, 2);

  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });

  await page.locator(`[data-testid="transfer-${item.id}-to-2"]`).click();

  await expect(
    page.locator('[data-testid="cap-1"]'),
    'the source bin\u2019s capacity must update immediately after a transfer, without a page reload'
  ).toContainText(`${before1.usedCapacity - 1} / 100`, { timeout: 8000 });
  await expect(
    page.locator('[data-testid="cap-2"]'),
    'the destination bin\u2019s capacity must update immediately after a transfer, without a page reload'
  ).toContainText(`${before2.usedCapacity + 1} / 150`, { timeout: 8000 });
});

test('[F2P][D4] deleting an item successfully removes it', async ({ request, page }) => {
  const sku = uniqueId('d4-delete');
  const bin = await receive(request, 1, sku, 1, 1);
  const item = bin.items.find((i) => i.sku === sku);

  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const deleteButton = page.locator(`[data-testid="del-${item.id}"]`);
  await deleteButton.waitFor({ state: 'attached', timeout: 10000 });
  await deleteButton.click();

  await expect(page.locator(`[data-testid="item-${item.id}"]`)).toHaveCount(0, { timeout: 8000 });

  const after = await getBin(request, 1);
  const found = after.items.find((i) => i.id === item.id);
  writeJson('d4_item_after.json', found);
  expect(found && found.archived, 'the delete route must correctly coerce the ID and archive the item').toBe(true);
});

test('[F2P][D5] rapidly double-clicking Receive Stock only logs one shipment', async ({ page, request }) => {
  const sku = uniqueId('d5-race');
  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });

  await page.fill('[data-testid="bin-2"] input[placeholder="SKU"]', sku);
  await page.fill('[data-testid="bin-2"] input[placeholder="Qty"]', '10');
  await page.fill('[data-testid="bin-2"] input[placeholder="Price"]', '5');

  const receiveButton = `receive-2`;
  await page.locator(`[data-testid="${receiveButton}"]`).waitFor({ state: 'attached', timeout: 10000 });

  // Dispatch two clicks back-to-back inside the page's own JS turn, before
  // either handler has had a chance to await anything -- two separate
  // locator.click() calls can get serialized by Playwright's own
  // actionability waiting and land after the first submission already
  // completed, which would pass vacuously either way.
  await page.evaluate((tid) => {
    const btn = document.querySelector(`[data-testid="${tid}"]`);
    btn.click();
    btn.click();
  }, receiveButton);

  await page.waitForTimeout(1000);
  const bin = await getBin(request, 2);
  const matches = bin.items.filter((i) => i.sku === sku);
  writeJson('d5_matches.json', matches);

  expect(matches.length, 'a rapid double-click on Receive Stock must not log the same shipment twice').toBe(1);
});

test('[F2P][D6] delete buttons are positioned inside their own rows, not stacked at the top', async ({
  request,
  page
}) => {
  const skuA = uniqueId('d6-a');
  const skuB = uniqueId('d6-b');
  await receive(request, 2, skuA, 1, 1);
  await receive(request, 2, skuB, 1, 1);

  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  const rowA = page.locator(`[data-testid="bin-2"] .item-row`, { hasText: skuA });
  const rowB = page.locator(`[data-testid="bin-2"] .item-row`, { hasText: skuB });

  const rowBoxA = await rowA.boundingBox();
  const deleteBoxA = await rowA.locator('.delete-btn').boundingBox();
  const rowBoxB = await rowB.boundingBox();
  const deleteBoxB = await rowB.locator('.delete-btn').boundingBox();
  writeJson('d6_boxes.json', { rowBoxA, deleteBoxA, rowBoxB, deleteBoxB });

  // A delete button positioned relative to its own row sits within that
  // row's vertical bounds. If the row is missing "position: relative",
  // the button positions relative to the page instead, landing outside
  // its own row -- and every row's button ends up stacked at the same
  // spot near the top of the container.
  expect(
    deleteBoxA.y,
    'each delete button must be positioned within its own row, not stacked at a shared corner'
  ).toBeGreaterThanOrEqual(rowBoxA.y);
  expect(deleteBoxA.y).toBeLessThanOrEqual(rowBoxA.y + rowBoxA.height);
  expect(
    Math.abs(deleteBoxA.y - deleteBoxB.y),
    'two different rows\u2019 delete buttons must not land at the exact same position'
  ).toBeGreaterThan(5);
});

test('[F2P][D7] transferring stock subtracts from source and adds to destination', async ({ request }) => {
  const sku = uniqueId('d7-math');
  const bin = await receive(request, 1, sku, 10, 10);
  const item = bin.items.find((i) => i.sku === sku);
  const before1 = await getBin(request, 1);
  const before2 = await getBin(request, 2);

  const transferResp = await request.post(`${BACKEND}/api/transfer`, {
    data: { sourceId: 1, destId: 2, itemId: item.id, qty: 2 }
  });
  expect(transferResp.ok(), 'the transfer request should succeed').toBeTruthy();

  const after1 = await getBin(request, 1);
  const after2 = await getBin(request, 2);
  writeJson('d7_capacities.json', {
    before1: before1.usedCapacity,
    after1: after1.usedCapacity,
    before2: before2.usedCapacity,
    after2: after2.usedCapacity
  });

  expect(after1.usedCapacity, 'the source bin must lose exactly the transferred quantity').toBe(
    before1.usedCapacity - 2
  );
  expect(after2.usedCapacity, 'the destination bin must gain exactly the transferred quantity').toBe(
    before2.usedCapacity + 2
  );
});

test('[P2P] receiving a new SKU appears in the bin\u2019s item list', async ({ page, request }) => {
  const sku = uniqueId('p2p-receive');
  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });

  await page.fill('[data-testid="bin-1"] input[placeholder="SKU"]', sku);
  await page.fill('[data-testid="bin-1"] input[placeholder="Qty"]', '3');
  await page.fill('[data-testid="bin-1"] input[placeholder="Price"]', '2.50');
  await page.locator('[data-testid="receive-1"]').click();

  await expect(page.locator('[data-testid="bin-1"]'), 'a newly received SKU should appear in the bin').toContainText(
    sku,
    { timeout: 8000 }
  );

  const bin = await getBin(request, 1);
  expect(bin.items.some((i) => i.sku === sku), 'the received item should exist via the API too').toBeTruthy();
});

test('[P2P] each bin\u2019s receive form is independent of the others', async ({ page }) => {
  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });

  const skuBin1 = uniqueId('p2p-independent-1');
  await page.fill('[data-testid="bin-1"] input[placeholder="SKU"]', skuBin1);

  // Typing into bin 1's form must not leak into bin 2's, and vice versa --
  // each bin's receive form should hold its own independent state.
  const bin2SkuInput = page.locator('[data-testid="bin-2"] input[placeholder="SKU"]');
  await expect(bin2SkuInput, 'a value typed into one bin\u2019s form must not appear in another bin\u2019s form').toHaveValue('');
});
