import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIST } from '../shared/format.ts';
import { testApp } from './helpers.ts';

describe('shop accounts', () => {
  let ctx: Awaited<ReturnType<typeof testApp>>;
  const today = todayIST();
  const saleDate = addDays(today, -31);
  const range = '?from=' + saleDate + '&to=' + today;
  let customerId: string;

  beforeAll(async () => {
    ctx = await testApp();
    const { owner } = ctx;
    async function post(path: string, data: unknown) {
      const result = await owner('POST', '/api/' + path, data);
      expect(result.res.ok, JSON.stringify(result.body)).toBe(true);
      return result.body;
    }
    const settings = (await owner('GET', '/api/settings')).body;
    expect((await owner('PUT', '/api/settings', { ...settings, roundToRupee: true,
      gstin: '19ABCDE1234F1Z5', stateCode: '19', pricesIncludeGst: false })).status).toBe(200);
    const product = await post('products', { name: 'Ajwa', unit: 'kg', variety: '', hsn: '080410',
      gstRate: 500, price: 10025, notes: '', lowStockQty: 1500 });
    const path = 'products/' + product.id;
    const receivedOn = addDays(today, -90);
    const batch = { receivedOn, supplier: '', expiryOn: addDays(today, 1) };
    await post(path + '/batches', { ...batch, batchNo: 'A', expiryOn: today, qty: 500, cost: 2000 });
    const stock = await post(path + '/batches', { ...batch, batchNo: 'B', qty: 2000, cost: 4000 });
    customerId = (await post('customers', { name: '=SUM(1,2)', phone: '', notes: '', address: 'A "shop"',
      gstin: '', stateCode: '19', openingBalance: 800 })).id;
    const invoice = { date: saleDate, customerId, walkInName: '', walkInPhone: '', notes: '',
      dueOn: addDays(today, -1), discount: null,
      lines: [{ productId: product.id, qty: 1000, price: 10025, discount: null, batchId: null }],
      payments: [{ mode: 'cash', amount: 1500, reference: '' }] };
    const sale = await post('invoices', { ...invoice, idempotencyKey: randomUUID() });
    expect(sale.total).toBe(10500);
    const cancelled = await post('invoices', { ...invoice, date: today, dueOn: null, idempotencyKey: randomUUID() });
    await post('invoices/' + cancelled.id + '/cancel', { reason: 'Returned', refundMode: 'bank' });
    const payment = { customerId, invoiceId: null, date: today, mode: 'upi', amount: 1100, reference: '', note: '' };
    await post('payments', { ...payment, idempotencyKey: randomUUID() });
    const mistake = await post('payments', { ...payment, idempotencyKey: randomUUID() });
    await post('payments/' + mistake.id + '/void', {});
    await post(path + '/adjust', { batchId: stock.batches.find((b: { batchNo: string }) => b.batchNo === 'B').id,
      qtyDelta: -250, reason: 'Damaged', note: '' });
    await post('expenses', { date: today, category: 'Rent', amount: 125, paidTo: '@bad', note: '', mode: 'cash' });
  });
  afterAll(async () => { await ctx?.close(); });

  it('reconciles tax, round-off, batch costs, loss, expenses, allocation modes and previous period', async () => {
    const { owner } = ctx;
    const report = (await owner('GET', '/api/reports' + range)).body;
    const dash = (await owner('GET', '/api/dashboard' + range)).body;
    expect(report).toMatchObject({ revenue: 9998, cogs: 3000, grossProfit: 6998, expensesTotal: 125,
      stockLoss: 1000, netProfit: 5873, products: [{ qty: 1000, revenue: 9998, profit: 6998 }],
      customers: [{ customerId, revenue: 9998, invoices: 1 }],
      gst: [{ taxable: 10025, cgst: 251, sgst: 251, igst: 0, gstRate: 500, hsn: '080410' }] });
    expect(dash).toMatchObject({ revenue: report.revenue, grossProfit: 6998, netProfit: report.netProfit,
      expenses: 125, collected: 2600, outstanding: 8700, salesCount: 1, revenuePrev: 0,
      topProducts: [{ name: 'Ajwa', revenue: 9998 }], lowStock: [{ stockQty: 1250 }],
      expiring: [{ batchNo: 'B', qty: 1250, expired: false }],
      modes: [{ mode: 'cash', amount: 1500 }, { mode: 'credit', amount: 8700 }, { mode: 'upi', amount: 300 }] });
    expect(dash.series).toHaveLength(32);
    expect(dash.series[0]).toEqual({ date: saleDate, revenue: 9998, netProfit: 6998 });
    expect(dash.series[1]).toMatchObject({ revenue: 0, netProfit: 0 });
    expect(dash.series.at(-1)).toEqual({ date: today, revenue: 0, netProfit: -1125 });
    const next = addDays(saleDate, 1);
    expect((await owner('GET', '/api/dashboard?from=' + next + '&to=' + next)).body)
      .toMatchObject({ revenuePrev: 9998, salesCountPrev: 1, netProfitPrev: 6998 });
  });

  it('matches ageing and customer balances and shows all live money movements to staff', async () => {
    const { staff } = ctx;
    const dues = (await staff('GET', '/api/dues')).body;
    const detail = (await staff('GET', '/api/customers/' + customerId)).body;
    expect(dues).toMatchObject({ total: detail.customer.outstanding, overdue: 8700,
      customers: [{ id: customerId, oldestDate: saleDate, outstanding: 8700, overdue: 8700 }] });
    expect(dues.buckets.map((b: { amount: number }) => b.amount)).toEqual([0,8700,0,0]);
    const book = (await staff('GET', '/api/daybook' + range)).body;
    expect(book).toMatchObject({ billed: 10500, moneyIn: { cash: 3000, upi: 1100, bank: 0 },
      moneyOut: { cash: 125, upi: 0, bank: 1500 } });
    expect(book.entries.map((e: { kind: string }) => e.kind).sort())
      .toEqual(['expense','payment','payment','payment','refund','sale']);
    expect(book.entries[0].date).toBe(today);
    expect(book.entries.at(-1).date).toBe(saleDate);
  });

  it('redacts staff values, rejects bad requests and switches to months after 92 days', async () => {
    const { staff, owner } = ctx;
    const dash = (await staff('GET', '/api/dashboard' + range)).body;
    expect(dash).toMatchObject({ grossProfit: null, netProfit: null, netProfitPrev: null, expenses: null });
    expect(dash.series.every((p: { netProfit: unknown }) => p.netProfit === null)).toBe(true);
    expect(dash.topProducts[0]).not.toHaveProperty('profit');
    for (const path of ['reports','export/invoices']) expect((await staff('GET', '/api/' + path)).status).toBe(403);
    for (const path of ['export/bad','dashboard?from=2025-02-29','daybook?from=2026-05-03&to=2026-05-02'])
      expect((await owner('GET', '/api/' + path)).status).toBe(400);
    const url = '/api/dashboard?from=2020-01-01&to=2020-04-0';
    expect((await owner('GET', url + '1')).body.series).toHaveLength(92);
    const monthly = (await owner('GET', url + '2')).body;
    expect(monthly.bucket).toBe('month');
    expect(monthly.series).toHaveLength(4);
    expect(monthly.series[3]).toEqual({ date: '2020-04-01', revenue: 0, netProfit: 0 });
  });

  it('exports all six CSVs with BOM, quoted untrusted cells and exact decimal money', async () => {
    for (const type of ['invoices','payments','expenses','customers','gst','stock']) {
      const { res } = await ctx.owner('GET', '/api/export/' + type + range);
      expect(res.status).toBe(200);
      const bytes = Buffer.from(await res.arrayBuffer());
      expect(bytes.subarray(0,3).toString('hex')).toBe('efbbbf');
      const csv = bytes.toString();
      if (type === 'customers') {
        expect(csv).toContain(`"'=SUM(1,2)"`);
        expect(csv).toContain('"A ""shop"""');
        expect(csv).toContain('87.00');
      }
      if (type === 'expenses') expect(csv).toContain(`1.25,"'@bad"`);
      if (type === 'invoices') expect(csv).toContain('-0.27,99.98,105.00');
      if (type === 'gst') expect(csv).toContain('5.00,"080410",100.25,2.51,2.51,0.00');
    }
  });
});
