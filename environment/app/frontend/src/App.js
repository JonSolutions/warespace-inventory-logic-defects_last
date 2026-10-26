import React, { useCallback, useEffect, useState } from 'react';
import * as api from './api';
import './App.css';

function BinCard({ bin, allBins, onReceive, onTransfer, onDelete }) {
  const [form, setForm] = useState({ sku: '', qty: '', price: '' });

  async function handleReceive(e) {
    e.preventDefault();
    await onReceive(bin.id, form);
    setForm({ sku: '', qty: '', price: '' });
  }

  return (
    <div className="bin-card" data-testid={`bin-${bin.id}`}>
      <div className="header">
        <h2>{bin.name}</h2>
        <div>
          <span data-testid={`cap-${bin.id}`}>
            Capacity: {bin.usedCapacity} / {bin.capacity}
          </span>{' '}
          |<span data-testid={`val-${bin.id}`}> Value: ${bin.totalValue.toFixed(2)}</span>
        </div>
      </div>

      <form onSubmit={handleReceive} style={{ marginTop: '10px' }}>
        <input
          value={form.sku}
          onChange={(e) => setForm({ ...form, sku: e.target.value })}
          placeholder="SKU"
          required
        />
        <input
          value={form.qty}
          onChange={(e) => setForm({ ...form, qty: e.target.value })}
          type="number"
          placeholder="Qty"
          required
          style={{ width: '60px', margin: '0 5px' }}
        />
        <input
          value={form.price}
          onChange={(e) => setForm({ ...form, price: e.target.value })}
          type="number"
          step="0.01"
          placeholder="Price"
          required
          style={{ width: '80px', margin: '0 5px' }}
        />
        <button type="submit" data-testid={`receive-${bin.id}`}>
          Receive Stock
        </button>
      </form>

      <div className="items-list">
        {bin.items
          .filter((i) => !i.archived)
          .map((item) => (
            <div key={item.id} className="item-row" data-testid={`item-${item.id}`}>
              <strong>{item.sku}</strong> - {item.qty} units @ ${item.price}
              <div style={{ marginTop: '10px' }}>
                Transfer 1 unit to:
                {allBins
                  .filter((b) => b.id !== bin.id)
                  .map((target) => (
                    <button
                      key={target.id}
                      type="button"
                      onClick={() => onTransfer(bin.id, target.id, item.id, 1)}
                      style={{ marginLeft: '5px' }}
                      data-testid={`transfer-${item.id}-to-${target.id}`}
                    >
                      {target.name}
                    </button>
                  ))}
              </div>
              <button
                type="button"
                className="delete-btn"
                onClick={() => onDelete(item.id)}
                data-testid={`del-${item.id}`}
              >
                X
              </button>
            </div>
          ))}
      </div>
    </div>
  );
}

export default function App() {
  const [bins, setBins] = useState([]);
  const [error, setError] = useState('');

  const fetchBins = useCallback(async () => {
    setBins(await api.getBins());
  }, []);

  useEffect(() => {
    fetchBins().catch((e) => setError(e.message));
  }, [fetchBins]);

  async function handleReceive(binId, form) {
    setError('');
    try {
      await api.receiveStock(binId, form);
      await fetchBins();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleTransfer(sourceId, destId, itemId, qty) {
    setError('');
    try {
      await api.transferStock({ sourceId, destId, itemId, qty });
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(itemId) {
    setError('');
    try {
      await api.deleteItem(itemId);
      await fetchBins();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="container">
      <h1>WareSpace Inventory</h1>

      {error && (
        <div className="banner banner--error" data-testid="error-banner">
          {error}
        </div>
      )}

      {bins.map((bin) => (
        <BinCard
          key={bin.id}
          bin={bin}
          allBins={bins}
          onReceive={handleReceive}
          onTransfer={handleTransfer}
          onDelete={handleDelete}
        />
      ))}
    </div>
  );
}
