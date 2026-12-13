import { fetchInventory, type InventoryItem } from './api';

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

function getStringCharacteristics(value: InventoryItem['string_characteristics']): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'string' || !value) return [];

  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return value
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean);
  }
}

export function renderInventory(inventory: InventoryItem[]): string {
  const strings = inventory.filter((item) => item.category?.toLowerCase() === 'string');
  const other = inventory.filter(
    (item) =>
      item.category?.toLowerCase() !== 'string' && item.category?.toLowerCase() !== 'racket',
  );
  let html = '';

  if (strings.length > 0) {
    html += `
      <div class="inventory-category-header">Strings</div>
      <table class="inventory-table">
        <thead><tr><th>Name</th><th>Type</th><th>Tags</th><th>Price</th></tr></thead>
        <tbody>${strings
          .map((item) => {
            const tagsHtml = getStringCharacteristics(item.string_characteristics)
              .map((tag) => `<span class="inventory-tag">${escapeHtml(tag)}</span>`)
              .join(' ');
            const priceHtml = item.price
              ? `<span class="inventory-price">$${escapeHtml(item.price)}</span>`
              : '—';
            return `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.string_type || '—')}</td><td>${tagsHtml || '—'}</td><td>${priceHtml}</td></tr>`;
          })
          .join('')}</tbody>
      </table>
    `;
  }

  if (other.length > 0) {
    html += `
      <div class="inventory-category-header inventory-category-header--secondary">Equipment &amp; Accessories</div>
      <table class="inventory-table">
        <thead><tr><th>Name</th><th>Brand</th><th>Category</th><th>Price</th></tr></thead>
        <tbody>${other
          .map((item) => {
            const priceHtml = item.price
              ? `<span class="inventory-price">$${escapeHtml(item.price)}</span>`
              : '—';
            return `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.brand || '—')}</td><td>${escapeHtml(item.category || '—')}</td><td>${priceHtml}</td></tr>`;
          })
          .join('')}</tbody>
      </table>
    `;
  }

  return html || '<p>No inventory items available at this time.</p>';
}

export async function loadInventoryView(container: HTMLElement): Promise<void> {
  container.innerHTML = '<p>Loading inventory...</p>';

  try {
    container.innerHTML = renderInventory(await fetchInventory());
  } catch (error) {
    console.error('Failed to load inventory:', error);
    container.innerHTML = '<p class="demo-error">Failed to load inventory.</p>';
  }
}
