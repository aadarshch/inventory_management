/* Sales & billing dashboard - plain browser JS, no build step. */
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

  const state = {
    summary: null,
    invoices: [],
    meta: { total: 0 },
    customers: [],
    products: [],
    outstanding: null,
    topProducts: [],
    daily: null,
    monthly: null,
    filters: { search: '', status: '' },
    detail: null,
    busy: false,
  };

  const $ = (id) => document.getElementById(id);

  /* ------------------------------------------------------------- helpers */

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

  const localDate = (date = new Date()) => {
    const offset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 10);
  };

  const addDays = (days) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return localDate(date);
  };

  const formatDay = (value) => {
    if (!value) return '-';
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };

  const formatDate = (value) => {
    if (!value) return '-';
    const iso = String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`;
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
  };

  const statusLabel = {
    ISSUED: 'Issued',
    PARTIALLY_PAID: 'Partially paid',
    PAID: 'Paid',
    OVERDUE: 'Overdue',
    CANCELLED: 'Cancelled',
  };

  const statusClass = {
    ISSUED: 'issued',
    PARTIALLY_PAID: 'partial',
    PAID: 'paid',
    OVERDUE: 'overdue',
    CANCELLED: 'cancelled',
  };

  const statusBadge = (status) =>
    `<span class="badge ${statusClass[status] ?? 'issued'}">${statusLabel[status] ?? status}</span>`;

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
    $('liveIndicator').classList.toggle('offline', !online);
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
      if (state.filters.search) query.set('q', state.filters.search);
      if (state.filters.status) query.set('status', state.filters.status);
      query.set('limit', '100');

      const [
        summary,
        invoices,
        customers,
        products,
        outstanding,
        topProducts,
        daily,
        monthly,
      ] = await Promise.all([
        api('/reports/sales/summary'),
        api(`/invoices?${query.toString()}`),
        api('/customers?limit=200'),
        api('/products?limit=200'),
        api('/reports/sales/outstanding'),
        api('/reports/sales/top-products?limit=6&sort=revenue'),
        api('/reports/sales/daily'),
        api('/reports/sales/monthly'),
      ]);

      state.summary = summary.data;
      state.invoices = invoices.data;
      state.meta = invoices.meta;
      state.customers = customers.data;
      state.products = products.data;
      state.outstanding = outstanding;
      state.topProducts = topProducts.data;
      state.daily = daily;
      state.monthly = monthly;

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
    renderInvoices();
    renderOutstanding();
    renderTopProducts();
    renderDaily();
    renderMonthly();
    renderCustomers();
  }

  function renderKpis() {
    const s = state.summary || {};
    const today = s.today || {};
    const month = s.month || {};
    const outstanding = s.outstanding || {};

    $('kpiToday').textContent = money.format(today.revenue ?? 0);
    $('kpiTodayInvoices').textContent = `${today.invoices ?? 0} invoice${today.invoices === 1 ? '' : 's'}`;
    $('kpiMonth').textContent = money.format(month.revenue ?? 0);
    $('kpiMonthInvoices').textContent = `${month.invoices ?? 0} invoice${month.invoices === 1 ? '' : 's'}`;
    $('kpiOutstanding').textContent = money.format(outstanding.total ?? 0);
    $('kpiOutstandingInvoices').textContent = `${outstanding.invoices ?? 0} unpaid invoice${outstanding.invoices === 1 ? '' : 's'}`;
    $('kpiAverage').textContent = money.format(month.average_invoice ?? 0);

    const top = s.top_product;
    $('kpiTopProduct').textContent = top ? top.name : 'No sales';
    $('kpiTopProductMeta').textContent = top
      ? `${qty.format(top.quantity_sold)} sold - ${money.format(top.revenue)}`
      : 'this month';
  }

  function renderInvoices() {
    const body = $('invoicesBody');
    $('invoiceCount').textContent = `${state.meta.total} invoice${state.meta.total === 1 ? '' : 's'}`;

    if (state.invoices.length === 0) {
      body.innerHTML = '<tr><td colspan="8" class="empty">No invoices match the current filters.</td></tr>';
      return;
    }

    body.innerHTML = state.invoices
      .map(
        (invoice) => `
        <tr>
          <td>
            <div class="pname">${escapeHtml(invoice.invoice_number)}</div>
            <div class="supplier">Due ${escapeHtml(formatDate(invoice.due_date))}</div>
          </td>
          <td class="col-product">
            <div class="pname">${escapeHtml(invoice.customer_name)}</div>
            <div class="supplier">${escapeHtml(invoice.customer_email || '')}</div>
          </td>
          <td class="col-date">${escapeHtml(formatDate(invoice.issue_date))}</td>
          <td class="num">${money.format(invoice.total)}</td>
          <td class="num col-avg">${money.format(invoice.amount_paid)}</td>
          <td class="num"><strong>${money.format(invoice.balance)}</strong></td>
          <td>${statusBadge(invoice.status)}</td>
          <td class="actions">
            <button class="btn mini hist" data-open="${invoice.id}">Open</button>
          </td>
        </tr>
      `,
      )
      .join('');
  }

  function renderOutstanding() {
    const list = $('outstandingList');
    const report = state.outstanding || { data: [], totals: { outstanding: 0 } };
    $('outstandingTotal').textContent = money.format(report.totals?.outstanding ?? 0);

    if (!report.data || report.data.length === 0) {
      list.innerHTML = '<li class="empty">Nothing unpaid.</li>';
      return;
    }

    list.innerHTML = report.data
      .slice(0, 12)
      .map(
        (invoice) => `
        <li class="low-item clickable" data-open="${invoice.id}">
          <div class="low-main">
            <div class="low-name">${escapeHtml(invoice.customer_name)}</div>
            <div class="low-meta">
              ${escapeHtml(invoice.invoice_number)} -
              ${invoice.days_outstanding > 0 ? `${invoice.days_outstanding} days overdue` : 'not due yet'}
            </div>
          </div>
          <strong class="outstanding-amount">${money.format(invoice.balance)}</strong>
        </li>
      `,
      )
      .join('');
  }

  function renderTopProducts() {
    const list = $('topProductsList');
    if (state.topProducts.length === 0) {
      list.innerHTML = '<li class="empty">No sales yet.</li>';
      return;
    }

    const max = Math.max(...state.topProducts.map((row) => row.revenue), 1);
    list.innerHTML = state.topProducts
      .map(
        (row) => `
        <li class="bar-item">
          <div class="bar-top">
            <span class="name">${escapeHtml(row.name)}</span>
            <span class="value">${money.format(row.revenue)}</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${Math.max(2, Math.round((row.revenue / max) * 100))}%"></div>
          </div>
          <div class="bar-foot">${qty.format(row.quantity_sold)} ${escapeHtml(row.unit || '')} sold - ${row.invoices} invoice${row.invoices === 1 ? '' : 's'}</div>
        </li>
      `,
      )
      .join('');
  }

  function renderDaily() {
    const report = state.daily || { data: [] };
    const rows = report.data || [];
    $('dailyRange').textContent =
      report.range && report.range.from ? `${formatDay(report.range.from)} - ${formatDay(report.range.to)}` : 'last 30 days';

    const list = $('dailyList');
    if (rows.length === 0) {
      list.innerHTML = '<li class="empty">No daily sales in this period.</li>';
      return;
    }

    const max = Math.max(...rows.map((row) => row.total_sales), 1);
    list.innerHTML = rows
      .slice(-14)
      .reverse()
      .map(
        (row) => `
        <li class="bar-item">
          <div class="bar-top">
            <span class="name">${escapeHtml(formatDay(row.date))}</span>
            <span class="value">${money.format(row.total_sales)}</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${Math.max(2, Math.round((row.total_sales / max) * 100))}%"></div>
          </div>
          <div class="bar-foot">${row.invoices} invoice${row.invoices === 1 ? '' : 's'} - tax ${money.format(row.tax)}</div>
        </li>
      `,
      )
      .join('');
  }

  function renderMonthly() {
    const report = state.monthly || { data: [] };
    const rows = report.data || [];
    const list = $('monthlyList');

    if (rows.length === 0) {
      list.innerHTML = '<li class="empty">No monthly sales yet.</li>';
      return;
    }

    const max = Math.max(...rows.map((row) => row.total_sales), 1);
    list.innerHTML = rows
      .slice()
      .reverse()
      .map(
        (row) => `
        <li class="bar-item">
          <div class="bar-top">
            <span class="name">${escapeHtml(row.month)}</span>
            <span class="value">${money.format(row.total_sales)}</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${Math.max(2, Math.round((row.total_sales / max) * 100))}%"></div>
          </div>
          <div class="bar-foot">${row.invoices} invoice${row.invoices === 1 ? '' : 's'} - collected ${money.format(row.collected)}</div>
        </li>
      `,
      )
      .join('');
  }

  function renderCustomers() {
    const list = $('customersList');
    $('customerCount').textContent = String(state.customers.length);

    if (state.customers.length === 0) {
      list.innerHTML = '<li class="empty">No customers yet.</li>';
      return;
    }

    list.innerHTML = state.customers
      .map(
        (customer) => `
        <li class="low-item">
          <div class="low-main">
            <div class="low-name">${escapeHtml(customer.name)}</div>
            <div class="low-meta">
              ${customer.invoice_count} invoice${customer.invoice_count === 1 ? '' : 's'} -
              billed ${money.format(customer.total_billed)}
            </div>
          </div>
          <strong class="${customer.outstanding > 0 ? 'outstanding-amount' : 'muted'}">${money.format(customer.outstanding)}</strong>
        </li>
      `,
      )
      .join('');
  }

  /* ------------------------------------------------------- invoice form */

  function renderCustomerOptions() {
    $('invCustomer').innerHTML =
      '<option value="">Select customer...</option>' +
      state.customers
        .map((customer) => `<option value="${customer.id}">${escapeHtml(customer.name)}</option>`)
        .join('');
  }

  function productOptions(selectedId) {
    return (
      '<option value="">Select product...</option>' +
      state.products
        .map(
          (product) =>
            `<option value="${product.id}"${product.id === selectedId ? ' selected' : ''}>` +
            `${escapeHtml(product.sku)} - ${escapeHtml(product.name)} (${qty.format(product.quantity_on_hand)} on hand)</option>`,
        )
        .join('')
    );
  }

  function addLine() {
    const row = document.createElement('tr');
    row.innerHTML = `
      <td><select class="line-product">${productOptions(null)}</select></td>
      <td class="num"><input class="line-qty" type="number" min="0.001" step="any" value="1" /></td>
      <td class="num"><input class="line-price" type="number" min="0" step="any" value="0" /></td>
      <td class="num"><input class="line-disc" type="number" min="0" max="100" step="any" value="0" /></td>
      <td class="num"><input class="line-tax" type="number" min="0" max="100" step="any" value="0" /></td>
      <td class="num line-total">${money.format(0)}</td>
      <td><button type="button" class="icon-btn line-remove" aria-label="Remove line">x</button></td>
    `;
    $('lineItems').appendChild(row);
    recalcTotals();
  }

  function lineValues(row) {
    const productId = Number(row.querySelector('.line-product').value);
    const quantity = Number(row.querySelector('.line-qty').value);
    const unitPrice = Number(row.querySelector('.line-price').value);
    const discountPercent = Number(row.querySelector('.line-disc').value);
    const taxPercent = Number(row.querySelector('.line-tax').value);

    return {
      productId: Number.isFinite(productId) ? productId : 0,
      quantity: Number.isFinite(quantity) ? quantity : 0,
      unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
      discountPercent: Number.isFinite(discountPercent) ? discountPercent : 0,
      taxPercent: Number.isFinite(taxPercent) ? taxPercent : 0,
    };
  }

  const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

  function computeLine({ quantity, unitPrice, discountPercent, taxPercent }) {
    const gross = round2(quantity * unitPrice);
    const discount = round2((gross * discountPercent) / 100);
    const net = round2(gross - discount);
    const tax = round2((net * taxPercent) / 100);
    return { gross, discount, tax, total: round2(net + tax) };
  }

  function recalcTotals() {
    const rows = [...$('lineItems').querySelectorAll('tr')];
    const totals = { gross: 0, discount: 0, tax: 0, total: 0 };

    for (const row of rows) {
      const values = lineValues(row);
      const line = computeLine(values);
      row.querySelector('.line-total').textContent = money.format(line.total);
      totals.gross += line.gross;
      totals.discount += line.discount;
      totals.tax += line.tax;
      totals.total += line.total;
    }

    $('invoiceTotals').innerHTML = `
      <div class="totals-line"><span>Subtotal</span><strong>${money.format(totals.gross)}</strong></div>
      <div class="totals-line"><span>Discount</span><strong>-${money.format(totals.discount)}</strong></div>
      <div class="totals-line"><span>Tax</span><strong>${money.format(totals.tax)}</strong></div>
      <div class="totals-line grand"><span>Total</span><strong>${money.format(totals.total)}</strong></div>
    `;
  }

  function openInvoiceForm() {
    if (state.customers.length === 0) {
      toast('Create a customer first.', 'error');
      openCustomerDialog();
      return;
    }
    if (state.products.length === 0) {
      toast('Create a product first on the inventory page.', 'error');
      return;
    }

    renderCustomerOptions();
    $('invDate').value = localDate();
    $('invDue').value = addDays(15);
    $('invNotes').value = '';
    $('lineItems').innerHTML = '';
    addLine();
    recalcTotals();
    $('invoiceFormDialog').showModal();
    $('invCustomer').focus();
  }

  async function submitInvoice(event) {
    event.preventDefault();

    const customerId = Number($('invCustomer').value);
    if (!customerId) {
      toast('Choose a customer.', 'error');
      return;
    }

    const items = [...$('lineItems').querySelectorAll('tr')]
      .map(lineValues)
      .filter((line) => line.productId && line.quantity > 0);

    if (items.length === 0) {
      toast('Add at least one product line.', 'error');
      return;
    }

    const payload = {
      customerId,
      issueDate: $('invDate').value || localDate(),
      dueDate: $('invDue').value || null,
      notes: $('invNotes').value.trim() || null,
      items: items.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountPercent: line.discountPercent,
        taxPercent: line.taxPercent,
      })),
    };

    const button = event.submitter;
    if (button) button.disabled = true;

    try {
      const result = await api('/invoices', { method: 'POST', body: JSON.stringify(payload) });
      $('invoiceFormDialog').close();
      toast(`Created ${result.data.invoice_number} for ${money.format(result.data.total)}.`, 'success');
      await refresh({ silent: true });
      openInvoice(result.data.id);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  /* ------------------------------------------------------ customer form */

  function openCustomerDialog() {
    $('custName').value = '';
    $('custEmail').value = '';
    $('custPhone').value = '';
    $('custAddress').value = '';
    $('customerDialog').showModal();
    $('custName').focus();
  }

  async function submitCustomer(event) {
    event.preventDefault();

    const payload = {
      name: $('custName').value.trim(),
      email: $('custEmail').value.trim() || null,
      phone: $('custPhone').value.trim() || null,
      address: $('custAddress').value.trim() || null,
    };

    const button = event.submitter;
    if (button) button.disabled = true;

    try {
      const result = await api('/customers', { method: 'POST', body: JSON.stringify(payload) });
      $('customerDialog').close();
      toast(`Customer ${result.data.name} created.`, 'success');
      await refresh({ silent: true });
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  /* -------------------------------------------------------- invoice view */

  async function openInvoice(id) {
    $('detailNumber').textContent = 'Invoice';
    $('detailCustomer').textContent = 'Loading...';
    $('detailSummary').innerHTML = '';
    $('detailItems').innerHTML = '<tr><td colspan="6" class="empty">Loading...</td></tr>';
    $('detailTotals').innerHTML = '';
    $('paymentList').innerHTML = '';
    $('paymentForm').style.display = 'none';
    $('invoiceDialog').showModal();

    try {
      const result = await api(`/invoices/${id}`);
      state.detail = result.data;
      renderInvoiceDetail(result.data);
    } catch (error) {
      $('detailCustomer').textContent = error.message;
    }
  }

  function renderInvoiceDetail(invoice) {
    $('detailNumber').textContent = invoice.invoice_number;
    $('detailCustomer').textContent = `${invoice.customer_name}${invoice.customer_email ? ` - ${invoice.customer_email}` : ''}`;

    $('detailSummary').innerHTML = `
      <div class="stat"><span>Issued</span><strong>${escapeHtml(formatDate(invoice.issue_date))}</strong></div>
      <div class="stat"><span>Due</span><strong>${escapeHtml(formatDate(invoice.due_date))}</strong></div>
      <div class="stat"><span>Status</span><strong>${statusBadge(invoice.status)}</strong></div>
      <div class="stat"><span>COGS</span><strong>${money.format(invoice.cogs ?? 0)}</strong></div>
      <div class="stat"><span>Gross profit</span><strong>${money.format(invoice.profit ?? 0)}</strong></div>
    `;

    $('detailItems').innerHTML = invoice.items
      .map(
        (item) => `
        <tr>
          <td>
            <div class="pname">${escapeHtml(item.product_name)}</div>
            <div class="supplier">${escapeHtml(item.sku)}${item.description ? ` - ${escapeHtml(item.description)}` : ''}</div>
          </td>
          <td class="num">${qty.format(item.quantity)}</td>
          <td class="num">${money.format(item.unit_price)}</td>
          <td class="num">${item.discount_percent ? `${item.discount_percent}%` : '-'}</td>
          <td class="num">${item.tax_percent ? `${item.tax_percent}%` : '-'}</td>
          <td class="num"><strong>${money.format(item.line_total)}</strong></td>
        </tr>
      `,
      )
      .join('');

    $('detailTotals').innerHTML = `
      <div class="totals-line"><span>Subtotal</span><strong>${money.format(invoice.subtotal)}</strong></div>
      <div class="totals-line"><span>Discount</span><strong>-${money.format(invoice.discount_total)}</strong></div>
      <div class="totals-line"><span>Tax</span><strong>${money.format(invoice.tax_total)}</strong></div>
      <div class="totals-line grand"><span>Total</span><strong>${money.format(invoice.total)}</strong></div>
      <div class="totals-line"><span>Paid</span><strong>${money.format(invoice.amount_paid)}</strong></div>
      <div class="totals-line balance"><span>Balance</span><strong>${money.format(invoice.balance)}</strong></div>
    `;

    if (invoice.payments.length === 0) {
      $('paymentList').innerHTML = '<li class="empty">No payments recorded.</li>';
    } else {
      $('paymentList').innerHTML = invoice.payments
        .map(
          (payment) => `
          <li>
            <span>${money.format(payment.amount)} <span class="muted">${escapeHtml(payment.method.replace('_', ' '))}</span></span>
            <span class="muted small">${escapeHtml(formatDate(payment.paid_at))}${payment.reference ? ` - ${escapeHtml(payment.reference)}` : ''}</span>
          </li>
        `,
        )
        .join('');
    }

    const outstanding = invoice.balance > 0.005 && invoice.status !== 'CANCELLED';
    const form = $('paymentForm');
    form.style.display = outstanding ? 'flex' : 'none';
    $('payAmount').value = outstanding ? invoice.balance.toFixed(2) : '';
    $('payAmount').max = outstanding ? invoice.balance.toFixed(2) : '';
    $('payReference').value = '';

    $('cancelInvoiceBtn').disabled = invoice.status === 'CANCELLED' || invoice.amount_paid > 0.005;
  }

  async function submitPayment(event) {
    event.preventDefault();
    const invoice = state.detail;
    if (!invoice) return;

    const amount = Number($('payAmount').value);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast('Enter a payment amount.', 'error');
      return;
    }

    const button = event.submitter;
    if (button) button.disabled = true;

    try {
      const result = await api(`/invoices/${invoice.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amount,
          method: $('payMethod').value,
          reference: $('payReference').value.trim() || null,
        }),
      });
      toast(`Payment recorded. Balance ${money.format(result.data.balance)}.`, 'success');
      state.detail = result.data;
      renderInvoiceDetail(result.data);
      await refresh({ silent: true });
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function cancelInvoice() {
    const invoice = state.detail;
    if (!invoice) return;
    if (!confirm(`Cancel ${invoice.invoice_number}? The goods will be returned to stock.`)) return;

    const button = $('cancelInvoiceBtn');
    button.disabled = true;

    try {
      const result = await api(`/invoices/${invoice.id}/cancel`, { method: 'POST' });
      toast(`${invoice.invoice_number} cancelled and stock returned.`, 'success');
      state.detail = result.data;
      renderInvoiceDetail(result.data);
      await refresh({ silent: true });
    } catch (error) {
      toast(error.message, 'error');
      button.disabled = false;
    }
  }

  /* -------------------------------------------------------------- events */

  let searchTimer;
  $('invoiceSearch').addEventListener('input', (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.filters.search = event.target.value.trim();
      refresh();
    }, 250);
  });

  $('statusFilter').addEventListener('change', (event) => {
    state.filters.status = event.target.value;
    refresh();
  });

  $('refreshBtn').addEventListener('click', () => refresh());
  $('newInvoiceBtn').addEventListener('click', openInvoiceForm);
  $('newCustomerBtn').addEventListener('click', openCustomerDialog);
  $('addLineBtn').addEventListener('click', addLine);

  $('invoicesBody').addEventListener('click', (event) => {
    const button = event.target.closest('[data-open]');
    if (button) openInvoice(Number(button.dataset.open));
  });

  $('outstandingList').addEventListener('click', (event) => {
    const item = event.target.closest('[data-open]');
    if (item) openInvoice(Number(item.dataset.open));
  });

  $('lineItems').addEventListener('input', recalcTotals);
  $('lineItems').addEventListener('change', (event) => {
    if (!event.target.classList.contains('line-product')) return;
    const row = event.target.closest('tr');
    const product = state.products.find((p) => p.id === Number(event.target.value));
    if (product) row.querySelector('.line-price').value = product.sale_price ?? 0;
    recalcTotals();
  });

  $('lineItems').addEventListener('click', (event) => {
    const remove = event.target.closest('.line-remove');
    if (!remove) return;
    remove.closest('tr').remove();
    if ($('lineItems').children.length === 0) addLine();
    recalcTotals();
  });

  $('invoiceForm').addEventListener('submit', submitInvoice);
  $('customerForm').addEventListener('submit', submitCustomer);
  $('paymentForm').addEventListener('submit', submitPayment);
  $('cancelInvoiceBtn').addEventListener('click', cancelInvoice);

  document.querySelectorAll('[data-close]').forEach((button) => {
    button.addEventListener('click', () => button.closest('dialog')?.close());
  });

  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  });

  /* --------------------------------------------------------- auto refresh */

  setInterval(() => {
    if (document.hidden) return;
    if (document.querySelector('dialog[open]')) return;
    refresh({ silent: true });
  }, 15000);

  refresh();
})();
