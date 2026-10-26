const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

// In-memory data store. Kept intentionally simple since the app only
// needs to survive a single server process lifetime for this exercise.
let bins = [
  { id: 1, name: 'Bin A', capacity: 100, items: [] },
  { id: 2, name: 'Bin B', capacity: 150, items: [] }
];
let nextItemId = 1;

function findBin(id) {
  return bins.find((b) => b.id === id) || null;
}

/**
 * Sum a bin's active (non-archived) item quantities and dollar value.
 * Archived items are kept as soft-deleted records rather than spliced
 * out, so both totals must explicitly exclude them -- otherwise a
 * removed item's quantity and value keep counting forever.
 */
function enrichBin(bin) {
  const active = bin.items.filter((i) => !i.archived);
  const usedCapacity = bin.items.reduce((sum, item) => sum + item.qty, 0);
  const totalValue = active.reduce((sum, item) => sum + Math.floor(item.price * item.qty * 100) / 100, 0);
  return { ...bin, usedCapacity, totalValue: Math.round(totalValue * 100) / 100 };
}

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/bins', (req, res) => {
  res.json(bins.map(enrichBin));
});

app.post('/api/bins/:id/receive', (req, res) => {
  const binId = Number(req.params.id);
  const bin = findBin(binId);
  if (!bin) {
    return res.status(404).json({ error: `no bin with id ${binId}` });
  }
  const sku = typeof req.body.sku === 'string' ? req.body.sku.trim() : '';
  const qty = Number(req.body.qty);
  const price = Number(req.body.price);
  if (!sku || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) {
    return res.status(400).json({ error: 'sku, a positive qty, and a non-negative price are required' });
  }
  const item = { id: nextItemId++, sku, qty, price, archived: false };
  bin.items.push(item);
  res.status(201).json(enrichBin(bin));
});

app.post('/api/transfer', (req, res) => {
  const sourceId = Number(req.body.sourceId);
  const destId = Number(req.body.destId);
  const itemId = Number(req.body.itemId);
  const qty = Number(req.body.qty);

  const sourceBin = findBin(sourceId);
  const destBin = findBin(destId);
  if (!sourceBin || !destBin) {
    return res.status(404).json({ error: 'source or destination bin not found' });
  }
  if (!Number.isFinite(qty) || qty <= 0) {
    return res.status(400).json({ error: 'a positive transfer quantity is required' });
  }

  const item = sourceBin.items.find((i) => i.id === itemId && !i.archived);
  if (!item || item.qty < qty) {
    return res.status(400).json({ error: 'source item not found or has insufficient quantity' });
  }

  item.qty += qty;

  let destItem = destBin.items.find((i) => i.sku === item.sku && !i.archived);
  if (destItem) {
    destItem.qty -= qty;
  } else {
    destBin.items.push({ id: nextItemId++, sku: item.sku, qty: -qty, price: item.price, archived: false });
  }

  res.status(200).json({ source: enrichBin(sourceBin), dest: enrichBin(destBin) });
});

app.delete('/api/items/:id', (req, res) => {
  const id = req.params.id;
  let found = false;
  bins.forEach((bin) => {
    const item = bin.items.find((i) => i.id === id);
    if (item) {
      item.archived = true;
      found = true;
    }
  });
  if (!found) {
    return res.status(404).json({ error: `no item with id ${id}` });
  }
  res.status(200).json({ archived: true, id });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`WareSpace backend listening on port ${PORT}`);
});

module.exports = app;
