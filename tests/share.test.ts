import { beforeAll, describe, expect, it } from 'vitest';
import QRCode from 'qrcode';
import { inr } from '../shared/format.ts';
import { defaultBusiness } from '../server/store/settings.ts';
import { pdfName, publicBase, upiLink } from '../server/share.ts';
import type { Share } from '../shared/types.ts';
import { testApp } from './helpers.ts';

it('only shares secure public URLs and strips unsafe filename characters', () => {
  for (const value of [null, 'broken', 'http://sales.example.com', 'https://localhost:4100',
    'https://127.0.0.1', 'https://10.0.0.1', 'https://[::1]', 'https://shop.local', 'https://pass@shop.example.com']) {
    expect(publicBase(value)).toBeNull();
  }
  expect(publicBase('https://sales.example.com/')).toBe('https://sales.example.com');
  expect(pdfName('AAE/26-27/0001')).toBe('AAE-26-27-0001.pdf');
  expect(pdfName('../"\r\nX: 1')).toMatch(/^[a-zA-Z0-9-]+\.pdf$/);
});

it('encodes UPI fields independently, including spaces, ampersands and paise', () => {
  const business = defaultBusiness('Dates & Co.');
  expect(upiLink(business, 25, '')).toBeNull();
  business.upiId = 'shop+main@bank';
  const link = upiLink(business, 12005, 'आम & dates #1')!;
  expect(link).toContain('%20');
  expect(Object.fromEntries(new URL(link).searchParams)).toEqual({
    pa: business.upiId, pn: business.name, am: '120.05', cu: 'INR', tn: 'आम & dates #1',
  });
  expect(upiLink(business, 0, '')).not.toContain('am=');
  business.name = 'क'.repeat(200);
  expect(() => QRCode.create(upiLink(business, 12005, 'ख'.repeat(140))!)).not.toThrow();
});

function checkChat(share: Share) {
  const url = new URL(share.waUrl);
  expect(url.origin).toBe('https://wa.me');
  expect(url.pathname).toBe('/919876543210');
  expect(url.searchParams.get('text')).toBe(share.message);
}

describe('document and sharing routes', () => {
  let ctx: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => {
    ctx = await testApp();
    return ctx.close;
  });

  it('requires authentication and rejects invalid amounts', async () => {
    const { app, staff } = ctx;
    expect((await app.request('/api/upi-qr')).status).toBe(401);
    expect((await staff('GET', '/api/upi-qr')).status).toBe(404);
    for (const value of ['-1', '1.5', '1e5', '9007199254740992']) {
      expect((await staff('GET', '/api/upi-qr?amount=' + value)).status).toBe(400);
    }
  });

  it('serves private receipts, balance reminders and an invoice-specific public link', async () => {
    const { app, owner, staff, config } = ctx;
    const settings = { ...(await owner('GET', '/api/settings')).body, upiId: 'shop@bank', stateCode: '19' };
    expect((await owner('PUT', '/api/settings', settings)).res.ok).toBe(true);
    const qr = await staff('GET', '/api/upi-qr?amount=2505&note=Sale%20%26%20tax');
    expect(qr.res.headers.get('content-type')).toContain('image/svg+xml');
    expect(await qr.res.text()).toBe(await QRCode.toString(upiLink(settings, 2505, 'Sale & tax')!, { type: 'svg' }));

    const date = '2026-12-29';
    const post = async (url: string, input: unknown) => {
      const result = await staff('POST', '/api/' + url, input);
      expect(result.res.ok, JSON.stringify(result.body)).toBe(true);
      return result.body;
    };
    const customer = await post('customers', {
      name: 'राहुल & Co', phone: '98765 43210', address: '', gstin: '', stateCode: '19', openingBalance: 501, notes: '',
    });
    const product = await post('products', {
      name: 'Dates & figs #1', variety: '', unit: 'kg', hsn: '080410', gstRate: 0, price: 12345, lowStockQty: 0, notes: '',
    });
    await post('products/' + product.id + '/batches', {
      batchNo: '', receivedOn: date, expiryOn: null, qty: 30000, cost: 100, supplier: '',
    });
    const bill = await post('invoices', {
      idempotencyKey: crypto.randomUUID(), date, customerId: customer.id, walkInName: '', walkInPhone: '',
      lines: Array.from({ length: 20 }, () => ({ productId: product.id, qty: 1000, price: 12345, discount: null, batchId: null })),
      discount: null, payments: [{ mode: 'cash', amount: 1000, reference: '' }], dueOn: null, notes: '',
    });
    const base = '/api/invoices/' + bill.id;
    expect((await app.request(base + '/pdf')).status).toBe(401);
    expect((await staff('GET', base + '/pdf?format=other')).status).toBe(400);
    expect((await staff('GET', '/api/invoices/bad/share')).status).toBe(400);
    expect((await staff('GET', '/api/payments/' + crypto.randomUUID() + '/pdf')).status).toBe(404);
    const chat: Share = (await staff('GET', base + '/share')).body;
    checkChat(chat);
    expect(chat.pdfUrl).toBe(base + '/pdf');
    expect(chat.message).not.toContain('/i/');
    expect(chat.message).toContain('and 14 more items');
    expect(chat.message).toContain('Dates & figs #1');
    expect(chat.message.match(/\*[^*]+\*/g)).toEqual(['*' + bill.number + '*', '*' + inr(bill.total) + '*']);
    expect(chat.message).toContain('Balance ' + inr(bill.balance));
    const receipt = await staff('GET', base + '/pdf?format=receipt&download=1');
    expect(receipt.res.headers.get('content-disposition')).toBe('attachment; filename="' + chat.fileName + '"');
    expect(Buffer.from(await receipt.res.arrayBuffer()).toString('latin1')).toContain('/MediaBox [0 0 226.77');

    const reminder: Share = (await staff('GET', '/api/customers/' + customer.id + '/share')).body;
    checkChat(reminder);
    expect(reminder.pdfUrl).toBeNull();
    expect(reminder.message).toContain('Opening balance');
    expect(reminder.message).toContain(bill.number);
    expect(reminder.message).toContain('am=2464.01');
    const payment = bill.payments[0];
    const paymentBase = '/api/payments/' + payment.id;
    const thanks: Share = (await staff('GET', paymentBase + '/share')).body;
    checkChat(thanks);
    expect(thanks.message).toContain(payment.receiptNo);
    expect(thanks.message).toContain('*₹10*');
    const paid = await staff('GET', paymentBase + '/pdf');
    expect(paid.res.headers.get('content-type')).toBe('application/pdf');
    expect(paid.res.headers.get('content-disposition')).toBe('inline; filename="' + thanks.fileName + '"');

    config.publicUrl = 'https://sales.example.com';
    const published: Share = (await owner('GET', base + '/share')).body;
    const path = published.message.match(/https:\/\/sales\.example\.com(\/i\/\S+)/)?.[1];
    expect(path).toBeTruthy();
    const publicPdf = await app.request(path!);
    expect(publicPdf.status).toBe(200);
    expect(publicPdf.headers.get('x-robots-tag')).toContain('noindex');
    expect(publicPdf.headers.get('cache-control')).toContain('no-store');
    expect(Buffer.from(await publicPdf.arrayBuffer()).toString('latin1')).toContain('/MediaBox [0 0 595.28 841.89]');
    expect((await app.request('/i/' + bill.id)).status).toBe(404);
    const other = path!.slice(0, -1) + (path!.endsWith('a') ? 'b' : 'a');
    expect((await app.request(other)).status).toBe(404);
    expect((await app.request('/i/bad')).status).toBe(404);
    config.publicUrl = null;
    const cancellation = await owner('POST', base + '/cancel', { reason: 'Duplicate', refundMode: 'cash' });
    expect(cancellation.res.ok).toBe(true);
    const cancelled = (await staff('GET', base + '/share')).body;
    expect(cancelled.message).toContain('cancelled');
    expect(cancelled.message).not.toContain('Balance');
    await post('payments', {
      idempotencyKey: crypto.randomUUID(), customerId: customer.id, invoiceId: null, date,
      mode: 'cash', amount: 501, reference: '', note: '',
    });
    const settled = (await staff('GET', '/api/customers/' + customer.id + '/share')).body;
    expect(settled.message).toContain('settled');
    expect(settled.message).not.toContain('upi://');
    expect(settled.message).not.toContain(bill.number);
  });
});
