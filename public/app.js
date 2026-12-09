/* Inventory dashboard - plain browser JS, no build step. */
(() => {
  'use strict';

  /* Change this to display a different currency symbol. */
  const CURRENCY = document.body.dataset.currency || 'USD';

  const money = new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: CURRENCY,
    maximumFractionDigits: 2,
  });
  const qty = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
  const cost = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });

  const state = {
    products: [],
    meta: { total: 0 },
    categories: [],
    suppliers: [],
    summary: null,
    lowStock: [],
    valuation: null,
    filters: { search: '', categoryId: '', lowStock: false },
    stockTarget: null,
    historyTarget: null,
    busy: false,
  };

  const $ = (id) => document.getElementById(id);

  /* ------------------------------------------------------------- helpers */

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

  function parseDate(value) {
    if (!value) return null;
    const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const formatDate = (value) => {
    const date = parseDate(value);
    return date ? date.toLocaleString() : value ?? '';
  };

  const statusBadge = (status) => {
    if (status === 'OUT_OF_STOCK') return '<span class="badge out">OUT</span>';
    if (status === 'LOW') return '<span class="badge low">LOW</span>';
    return '<span class="badge ok">OK</span>';
  };

  async function api(path, options = {}) {
    const response = await fetch(`/api${path}`, {
      ...options,
      headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    });
    const body = await response.json().catch(() => null);

    if (!response.ok) {
      const error = new Error(body?.error?.message || `Request failed (${response.status})`);
      error.status = response.status;
      error.details = body?.error?.details;
      throw error;
    }
    return body;
  }

  function toast(message, kind = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = message;
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  function setLive(online) {
    const indicator = $('liveIndicator');
    indicator.classList.toggle('offline', !online);
    $('liveText').textContent = online ? 'Live' : 'Offline';
  }

  function markUpdated() {
    $('lastUpdated').textContent = `Updated ${new Date().toLocaleTimeString()}`;
  }

  /* ---------------------------------------------------------------- data */

  async function refresh({ silent = false } = {}) {
    if (state.busy) return;
    state.busy = true;

    try {
      const query = new URLSearchParams();
      if (state.filters.search) query.set('search', state.filters.search);
      if (state.filters.categoryId) query.set('categoryId', state.filters.categoryId);
      if (state.filters.lowStock) query.set('lowStock', 'true');

      const [summary, products, lowStock, valuation, categories, suppliers] = await Promise.all([
        api('/reports/summary'),
        api(`/products?${query.toString()}`),
        api('/reports/low-stock'),
        api('/reports/valuation'),
        api('/categories'),
        api('/suppliers'),
      ]);

      state.summary = summary.data;
      state.products = products.data;
      state.meta = products.meta;
      state.lowStock = lowStock.data;
      state.valuation = valuation;
      state.categories = categories.data;
      state.suppliers = suppliers.data;

      render();
      setLive(true);
      markUpdated();
    } catch (error) {
      setLive(false);
      if (!silent) toast(error.message, 'error');
      console.error(error);
    } finally {
      state.busy = false;
    }
  }

  /* -------------------------------------------------------------- render */

  function render() {
    renderKpis();
    renderCategoryFilter();
    renderProducts();
    renderLowStock();
    renderCategoryBars();
  }

  function renderKpis() {
    const s = state.summary || {};
    $('kpiValue').textContent = money.format(s.inventory_value ?? 0);
    $('kpiProducts').textContent = qty.format(s.products ?? 0);
    $('kpiUnits').textContent = qty.format(s.units_on_hand ?? 0);
    $('kpiLow').textContent = qty.format(s.low_stock ?? 0);
    $('kpiOut').textContent = qty.format(s.out_of_stock ?? 0);
    $('kpiCategories').textContent = `${s.categories ?? 0} categories - ${s.suppliers ?? 0} suppliers`;
    $('kpiTransactions').textContent = `${s.stock_transactions ?? 0} movements`;
  }

  function renderCategoryFilter() {
    const select = $('categoryFilter');
    const current = state.filters.categoryId;
    select.innerHTML =
      '<option value="">All categories</option>' +
      state.categories
        .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
        .join('');
    select.value = current;
  }

  function renderProducts() {
    const body = $('productsBody');
    $('productCount').textContent = `${state.meta.total} product${state.meta.total === 1 ? '' : 's'}`;

    if (state.products.length === 0) {
      body.innerHTML =
        '<tr><td colspan="9" class="empty">No products match the current filters.</td></tr>';
      return;
    }

    body.innerHTML = state.products
      .map((p) => {
        const low = p.stock_status !== 'OK';
        return `
          <tr>
            <td class="col-sku"><span class="sku">${escapeHtml(p.sku)}</span></td>
            <td class="col-product">
              <div class="pname">${escapeHtml(p.name)}</div>
              <div class="supplier">${escapeHtml(p.supplier_name || 'No supplier')}</div>
            </td>
            <td class="col-cat"><span class="chip">${escapeHtml(p.category_name)}</span></td>
            <td class="num col-qty">${qty.format(p.quantity_on_hand)}</td>
            <td class="num col-reorder">${qty.format(p.reorder_level)}</td>
            <td class="num col-avg">${money.format(p.avg_unit_cost)}</td>
            <td class="num col-value">${money.format(p.stock_value)}</td>
            <td class="col-status">${statusBadge(p.stock_status)}</td>
            <td class="actions">
              <button class="btn mini in" data-act="in" data-id="${p.id}">In</button>
              <button class="btn mini out" data-act="out" data-id="${p.id}">Out</button>
              <button class="btn mini hist" data-act="history" data-id="${p.id}">History</button>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderLowStock() {
    const list = $('lowStockList');
    $('lowCount').textContent = state.lowStock.length;

    if (state.lowStock.length === 0) {
      list.innerHTML = '<li class="empty">Nothing below reorder level.</li>';
      return;
    }

    list.innerHTML = state.lowStock
      .map((p) => {
        const label =
          p.stock_status === 'OUT_OF_STOCK'
            ? '- out of stock'
            : p.shortage > 0
              ? `- short ${qty.format(p.shortage)}`
              : '- at reorder level';
        return `
        <li class="low-item">
          <div class="low-main">
            <div class="low-name">${escapeHtml(p.name)}</div>
            <div class="low-meta">
              <strong>${qty.format(p.quantity_on_hand)}</strong> / ${qty.format(p.reorder_level)}
              ${label}
            </div>
          </div>
          <button class="btn mini in" data-restock="${p.id}">Restock</button>
        </li>
      `;
      })
      .join('');
  }

  function renderCategoryBars() {
    const list = $('categoryBars');
    const rows = state.valuation?.by_category ?? [];
    const max = Math.max(...rows.map((r) => r.value), 1);

    if (rows.length === 0) {
      list.innerHTML = '<li class="empty">No data yet.</li>';
      return;
    }

    list.innerHTML = rows
      .map(
        (row) => `
        <li class="bar-item">
          <div class="bar-top">
            <span class="name">${escapeHtml(row.name)}</span>
            <span class="value">${money.format(row.value)}</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${Math.max(2, Math.round((row.value / max) * 100))}%"></div>
          </div>
        </li>
      `,
      )
      .join('');
  }

  /* ------------------------------------------------------- stock dialog */

  function findProduct(id) {
    return (
      state.products.find((p) => p.id === id) ||
      state.lowStock.find((p) => p.id === id) ||
      null
    );
  }

  function openStock(mode, product) {
    state.stockTarget = product;
    $('stockTitle').textContent = mode === 'in' ? 'Stock in' : 'Stock out';
    $('stockMode').value = mode;
    $('stockProduct').textContent = `${product.sku} - ${product.name}`;
    $('stockOnHand').textContent = qty.format(product.quantity_on_hand);
    $('stockQty').value = '';
    $('stockRef').value = '';
    $('stockNote').value = '';

    const isIn = mode === 'in';
    $('stockCostWrap').hidden = !isIn;
    $('stockCost').value = isIn ? product.avg_unit_cost : '';
    $('stockCost').required = isIn;
    $('stockAvailableWrap').hidden = isIn;
    $('stockAvailable').textContent = qty.format(product.quantity_on_hand);
    $('stockSubmit').textContent = isIn ? 'Add to stock' : 'Issue stock';

    $('stockDialog').showModal();
    $('stockQty').focus();
  }

  async function submitStock(event) {
    event.preventDefault();
    const mode = $('stockMode').value;
    const product = state.stockTarget;
    if (!product) return;

    const quantity = Number($('stockQty').value);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      toast('Quantity must be greater than zero.', 'error');
      return;
    }

    const payload = {
      productId: product.id,
      quantity,
      reference: $('stockRef').value.trim() || null,
      note: $('stockNote').value.trim() || null,
    };

    if (mode === 'in') {
      const unitCost = Number($('stockCost').value);
      if (!Number.isFinite(unitCost) || unitCost < 0) {
        toast('Enter a valid unit cost.', 'error');
        return;
      }
      payload.unitCost = unitCost;
    }

    const button = $('stockSubmit');
    button.disabled = true;

    try {
      const result = await api(`/stock/${mode}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const product2 = result.data.product;
      toast(
        `${mode === 'in' ? 'Received' : 'Issued'} ${qty.format(quantity)} ${product2.unit} of ${product2.name}. New balance ${qty.format(product2.quantity_on_hand)}.`,
        'success',
      );
      $('stockDialog').close();
      await refresh({ silent: true });
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  /* ----------------------------------------------------- history dialog */

  async function openHistory(product) {
    state.historyTarget = product;
    $('historyTitle').textContent = 'Movement history';
    $('historyProduct').textContent = `${product.sku} - ${product.name}`;
    $('historySummary').innerHTML = '';
    $('historyBody').innerHTML = '<tr><td colspan="7" class="empty">Loading...</td></tr>';
    $('historyDialog').showModal();

    try {
      const result = await api(`/products/${product.id}/movements`);
      const { summary, data } = result;

      $('historySummary').innerHTML = `
        <div class="stat"><span>On hand</span><strong>${qty.format(summary.current_quantity)}</strong></div>
        <div class="stat"><span>Total in</span><strong>${qty.format(summary.total_in)}</strong></div>
        <div class="stat"><span>Total out</span><strong>${qty.format(summary.total_out)}</strong></div>
        <div class="stat"><span>Value</span><strong>${money.format(summary.current_value)}</strong></div>
      `;

      if (data.length === 0) {
        $('historyBody').innerHTML =
          '<tr><td colspan="7" class="empty">No movements recorded for this product.</td></tr>';
        return;
      }

      $('historyBody').innerHTML = data
        .map(
          (row) => `
          <tr>
            <td class="muted">${escapeHtml(formatDate(row.created_at))}</td>
            <td><span class="${row.type === 'IN' ? 'txn-in' : 'txn-out'}">${row.type}</span></td>
            <td class="num">${qty.format(row.quantity)}</td>
            <td class="num">${money.format(row.unit_cost)}</td>
            <td class="num">${money.format(row.total_cost)}</td>
            <td class="num">${qty.format(row.balance_after)}</td>
            <td class="muted">${escapeHtml(row.reference || '-')}</td>
          </tr>
        `,
        )
        .join('');
    } catch (error) {
      $('historyBody').innerHTML = `<tr><td colspan="7" class="empty">${escapeHtml(error.message)}</td></tr>`;
    }
  }

  /* ----------------------------------------------------- product dialog */

  function openProductDialog() {
    $('newSku').value = '';
    $('newName').value = '';
    $('newUnit').value = 'pcs';
    $('newReorder').value = '0';

    $('newCategory').innerHTML = state.categories
      .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
      .join('');
    $('newSupplier').innerHTML =
      '<option value="">No supplier</option>' +
      state.suppliers.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');

    if (state.categories.length === 0) {
      toast('Create a category first (POST /api/categories).', 'error');
      return;
    }

    $('productDialog').showModal();
    $('newSku').focus();
  }

  async function submitProduct(event) {
    event.preventDefault();

    const payload = {
      sku: $('newSku').value.trim(),
      name: $('newName').value.trim(),
      categoryId: Number($('newCategory').value),
      supplierId: $('newSupplier').value ? Number($('newSupplier').value) : null,
      unit: $('newUnit').value.trim() || 'pcs',
      reorderLevel: Number($('newReorder').value) || 0,
    };

    try {
      const result = await api('/products', { method: 'POST', body: JSON.stringify(payload) });
      $('productDialog').close();
      toast(`Created ${result.data.name}. Add opening stock next.`, 'success');
      await refresh({ silent: true });
      openStock('in', result.data);
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /* -------------------------------------------------------------- events */

  let searchTimer;
  $('search').addEventListener('input', (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.filters.search = event.target.value.trim();
      refresh();
    }, 250);
  });

  $('categoryFilter').addEventListener('change', (event) => {
    state.filters.categoryId = event.target.value;
    refresh();
  });

  $('lowOnly').addEventListener('change', (event) => {
    state.filters.lowStock = event.target.checked;
    refresh();
  });

  $('refreshBtn').addEventListener('click', () => refresh());

  $('addProductBtn').addEventListener('click', openProductDialog);

  $('productsBody').addEventListener('click', (event) => {
    const button = event.target.closest('[data-act]');
    if (!button) return;
    const product = findProduct(Number(button.dataset.id));
    if (!product) return;

    if (button.dataset.act === 'history') openHistory(product);
    else openStock(button.dataset.act, product);
  });

  $('lowStockList').addEventListener('click', (event) => {
    const button = event.target.closest('[data-restock]');
    if (!button) return;
    const product = findProduct(Number(button.dataset.restock));
    if (product) openStock('in', product);
  });

  $('stockForm').addEventListener('submit', submitStock);
  $('productForm').addEventListener('submit', submitProduct);

  document.querySelectorAll('[data-close]').forEach((button) => {
    button.addEventListener('click', () => button.closest('dialog')?.close());
  });

  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  });

  /* ---------------------------------------------------------- auto refresh */

  setInterval(() => {
    if (document.hidden) return;
    if (document.querySelector('dialog[open]')) return;
    refresh({ silent: true });
  }, 10000);

  refresh();
})();
