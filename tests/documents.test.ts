import { mkdir, writeFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import PDFDocument from 'pdfkit';
import { calcInvoice } from '../shared/calc.ts';
import type { Business, Invoice, Payment } from '../shared/types.ts';
import { amountInWords, invoicePdf, paymentPdf, receiptPdf } from '../server/pdf/index.ts';

const shop: Business = {
  name: 'Al-Ahad Enterprise', address: '37 Market Street, Kolkata 700001', stateCode: '19',
  phone: '9876543210', email: 'shop@example.test', gstin: '19ABCDE1234F1Z5',
  upiId: 'shop@example', bankDetails: 'Al-Ahad Enterprise  /  Current account 00001234\nIFSC  TEST0000001',
  invoiceNote: 'Thank you for choosing Al-Ahad. Store your dates in a cool, dry place.',
  invoicePrefix: 'AAE', pricesIncludeGst: false, roundToRupee: true, expiryAlertDays: 45,
};

function sample(count = 3, interState = false, rate = 500, seller = shop): Invoice {
  const products = ['Medjool dates', 'Ajwa · खजूर', 'Sukkari dates'];
  const input = Array.from({ length: count }, (_, i) => ({
    qty: 1250, price: 50025 + 200 * i, gstRate: rate, discount: null,
  }));
  const { lines, totals } = calcInvoice(input, { kind: 'amount', value: 1250 },
    { ...seller, interState, gstRegistered: !!seller.gstin });
  return {
    id: 'sale', number: 'AAE/26-27/0001', date: '2026-12-29', dueOn: '2027-01-10', customerId: 'buyer',
    customerName: 'श्री गणेश ट्रेडर्स', customerPhone: '9876543210', customerGstin: '',
    customerAddress: interState ? 'Karol Bagh, New Delhi' : '14 Park Street, Kolkata',
    placeOfSupply: interState ? '07' : '19', interState, createdBy: 'Owner', createdAt: '2026-12-29T06:00:00Z',
    totals, total: totals.total, paid: 10000, balance: totals.total - 10000, paymentStatus: 'partial',
    modes: ['cash'], payments: [], itemCount: count, notes: '', profit: null,
    cancelled: false, cancelledAt: null, cancelReason: null,
    lines: lines.map((line, i) => ({
      ...input[i]!, ...line, id: String(i), productId: String(i), name: products[i % 3]!,
      hsn: '080410', unit: 'kg', batches: [],
    })),
  };
}

const payment: Payment = {
  id: 'payment', customerId: 'buyer', customerName: 'श्री गणेश ट्रेडर्स', direction: 'in', voided: false,
  receiptNo: 'RCP/26-27/0001', at: '2026-12-29T06:00:00Z', date: '2026-12-29',
  mode: 'upi', amount: 10000, note: '', reference: '1234567890',
  allocations: [{ invoiceId: 'sale', invoiceNumber: 'AAE/26-27/0001', amount: 10000 }],
};

async function save(name: string, file: Uint8Array) {
  const data = Buffer.from(file);
  expect(data.subarray(0, 5).toString()).toBe('%PDF-');
  const source = data.toString('latin1');
  expect(source).toContain('Inter');
  expect(source.trimEnd().endsWith('%%EOF')).toBe(true);
  await mkdir('tests/output', { recursive: true });
  await writeFile('tests/output/' + name + '.pdf', data);
  return [...source.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map(m => [Number(m[1]), Number(m[2])]);
}

it('spells Indian groups and exact paise', () => {
  expect(amountInWords(0)).toBe('Zero rupees only');
  expect(amountInWords(101)).toBe('One rupee and one paisa only');
  expect(amountInWords(1234567890)).toBe('One crore twenty three lakh forty five thousand six hundred seventy eight rupees and ninety paise only');
  expect(amountInWords(9)).toBe('Zero rupees and nine paise only');
  expect(() => amountInWords(0.5)).toThrow(RangeError);
});

describe('customer documents', () => {
  it('draws measured text inside the page and repeats headings on continued A4 tables', async () => {
    const draw = vi.spyOn(PDFDocument.prototype, 'text');
    try {
      const bill = sample(40);
      const data = await invoicePdf(bill, shop, shop);
      const pages = await save('forty-lines', data);
      expect(pages).toHaveLength(3);
      expect(Buffer.from(data).toString('latin1')).toContain('NotoSansDevanagari');
      for (const box of pages) expect(box).toEqual([595.28, 841.89]);
      const labels = draw.mock.calls.map(([text]) => text);
      expect(labels.filter(t => t === 'Tax Invoice')).toHaveLength(pages.length);
      expect(labels.filter(t => t === 'ITEM / HSN').length).toBeGreaterThan(1);
      expect(labels.filter(t => t === 'Medjool dates')).toHaveLength(14);
      expect(labels).toContain('CGST');
      expect(labels).not.toContain('IGST');
      expect(labels).toContain(shop.upiId);
      expect(labels.filter(t => /^Page \d/.test(String(t)))).toEqual(['Page 1 of 3', 'Page 2 of 3', 'Page 3 of 3']);
      for (const [text, x, y] of draw.mock.calls) {
        const lowest = /^Page \d/.test(String(text)) ? 806 : 790; // page numbers sit in the bottom margin
        if (typeof x !== 'number' || typeof y !== 'number' || x < 41 || x > 554 || y < 42 || y > lowest)
          throw new Error('Text outside A4 margins at ' + x + ', ' + y);
      }
    } finally { draw.mockRestore(); }
  });

  it('handles long words and addresses, mixed scripts, tax cases and cancellation', async () => {
    const draw = vi.spyOn(PDFDocument.prototype, 'text');
    try {
      const long = { ...shop, name: 'Al-Ahad Premium Dates and Dry Fruit Wholesale Distribution Company',
        address: 'लक्ष्मी नगर, नई दिल्ली\n' + 'Second floor, North Market commercial complex, '.repeat(9) };
      const bill = sample();
      bill.customerName = 'प्रकाश खजूर एवं सूखे मेवे ' + 'TradingCompany'.repeat(9);
      bill.customerAddress = 'Warehouse and trading office, '.repeat(12);
      bill.lines[0]!.name = 'Premium '.repeat(12) + 'Medjool'.repeat(12);
      await save('long-details', await invoicePdf(bill, long, shop));
      await save('long-receipt', await receiptPdf(bill, long, shop));
      draw.mockClear();
      const interstate = await save('interstate-credit', await invoicePdf(sample(3, true), shop, shop));
      expect(interstate).toHaveLength(1);
      const text = () => draw.mock.calls.map(([t]) => t);
      expect(text()).toContain('IGST');
      expect(text()).not.toContain('SGST');
      draw.mockClear();
      await save('zero-tax', await invoicePdf(sample(3, false, 0), shop, shop));
      expect(text()).toContain('0.00');
      draw.mockClear();
      const small = { ...shop, gstin: '' };
      await save('unregistered', await invoicePdf(sample(2, false, 0, small), small, shop));
      expect(text()).toContain('Invoice');
      expect(text()).not.toContain('Tax Invoice');
      expect(text()).not.toContain('CGST');
      draw.mockClear();
      await save('cancelled', await invoicePdf({ ...sample(), cancelled: true }, shop, shop));
      expect(text()).toContain('CANCELLED');
      expect(text()).not.toContain('SCAN TO PAY');
    } finally { draw.mockRestore(); }
  });

  it('fits each sale and payment to a single 80 mm roll and distinguishes voids and refunds', async () => {
    const short = await save('receipt', await receiptPdf(sample(), shop, shop));
    const long = await save('receipt-forty', await receiptPdf(sample(40), shop, shop));
    const paid = await save('payment', await paymentPdf(payment, shop));
    for (const pages of [short, long, paid]) {
      expect(pages).toHaveLength(1);
      expect(pages[0]![0]).toBeCloseTo(80 * 72 / 25.4);
    }
    expect(long[0]![1]).toBeGreaterThan(short[0]![1]!);
    const draw = vi.spyOn(PDFDocument.prototype, 'text');
    try {
      await save('void', await paymentPdf({ ...payment, voided: true }, shop));
      await save('refund', await paymentPdf({ ...payment, direction: 'out' }, shop));
      expect(draw.mock.calls.map(([t]) => t)).toEqual(expect.arrayContaining(['VOIDED', 'Refunded']));
    } finally { draw.mockRestore(); }
  });
});
