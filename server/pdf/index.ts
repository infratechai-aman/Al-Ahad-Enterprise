import { dateText, inr, qtyText, rateText } from '../../shared/format.ts';
import { stateName } from '../../shared/states.ts';
import type { Business, Invoice, InvoiceLine, Payment } from '../../shared/types.ts';
import { upiLink } from '../share.ts';
import { danger, muted, Paper } from './layout.ts';
import type { Cell } from './layout.ts';
import { amountInWords } from './words.ts';

export { amountInWords };

const amount = (value: number) => inr(value, { symbol: false, paise: 'always' });
const state = (code: string) => [stateName(code), code].filter(Boolean).join(' · ');
const title = (seller: Business) => seller.gstin ? 'Tax Invoice' : 'Invoice';
const label = (text: string): Cell => ({ text, size: 7.5, color: muted, bold: true });
const due = (bill: Invoice) => bill.cancelled ? 0 : bill.balance;

function header(p: Paper, bill: Invoice, seller: Business) {
  const start = p.y;
  p.brand(seller.name.replace(/\s+/g, ' '), 320, p.page === 1 ? 18 : 13);
  const brandEnd = p.y;
  p.y = start;
  p.row([{ text: title(seller), size: p.page === 1 ? 19 : 13, right: true, x: 330 }]);
  p.y = Math.max(brandEnd, p.y) + 5;
  p.row([
    ...(bill.cancelled ? [{ text: 'CANCELLED', color: danger, bold: true, size: 11 }] : []),
    { text: bill.number + '    /    ' + dateText(bill.date), right: true, bold: true, x: 200 },
  ]);
  p.y += 13;
  p.goldRule();
  p.y += 16;
}

function parties(p: Paper, bill: Invoice, seller: Business) {
  const buyer = [
    bill.customerAddress, bill.customerPhone,
    bill.customerGstin && 'GSTIN  ' + bill.customerGstin,
    'Place of supply  ' + (state(bill.placeOfSupply || seller.stateCode) || 'Unspecified'),
  ];
  const from = [
    seller.address, state(seller.stateCode), seller.phone, seller.email, seller.gstin && 'GSTIN  ' + seller.gstin,
  ].filter(Boolean);
  p.row([label('FROM'), { ...label('BILL TO'), x: 270 }]);
  p.y += 3;
  p.row([{ text: seller.name.replace(/\s+/g, ' '), width: 234, bold: true },
    { text: bill.customerName || 'Walk-in customer', x: 270, bold: true }]);
  p.row([
    { text: from.join('\n'), width: 234 },
    { text: buyer.filter(Boolean).join('\n'), x: 270 },
  ], false);
  p.y += 21;
}

function tableRow(p: Paper, starts: number[], values: string[], heading = false) {
  p.row(values.map((text, i) => ({
    text, x: starts[i], width: (starts[i + 1] === undefined ? p.span : starts[i + 1]! - 6) - starts[i]!,
    size: heading ? 7.5 : 8.5, right: i > 0, bold: heading || i === values.length - 1,
    color: heading ? muted : undefined, fit: i > 0,
  })));
}

function items(p: Paper, bill: Invoice, seller: Business) {
  const starts = seller.gstin ? [0, 145, 205, 266, 324, 387, 442] : [0, 210, 290, 361, 430];
  const headings = ['ITEM / HSN', 'QTY', 'RATE', 'DISCOUNT', ...(seller.gstin ? ['TAXABLE', 'GST'] : []), 'TOTAL'];
  function heading() {
    tableRow(p, starts, headings, true);
    p.y += 6;
    p.rule();
    p.y += 8;
  }
  p.ensure(65);
  heading();
  p.tableHeader = heading;
  for (const line of bill.lines) {
    const tax = line.cgst + line.sgst + line.igst;
    const values = [qtyText(line.qty, line.unit), amount(line.price), amount(line.discount),
      ...(seller.gstin ? [amount(line.taxable), amount(tax)] : []), amount(line.total)];
    const detail = [line.hsn && 'HSN ' + line.hsn, seller.gstin && 'GST ' + rateText(line.gstRate)].filter(Boolean).join('   ·   ');
    p.ensure(37);
    tableRow(p, starts, [line.name, ...values]);
    if (detail) p.row([{ text: detail, size: 7.5, color: muted }]);
    p.y += 5.5;
    p.rule();
    p.y += 5.5;
  }
  p.tableHeader = undefined;
}

function taxes(p: Paper, bill: Invoice) {
  type Group = Pick<InvoiceLine, 'hsn' | 'gstRate' | 'taxable' | 'cgst' | 'sgst' | 'igst'>;
  const groups = new Map<string, Group>();
  for (const { hsn, gstRate, taxable, cgst, sgst, igst } of bill.lines) {
    const key = hsn + '/' + gstRate;
    const group = groups.get(key);
    if (!group) groups.set(key, { hsn, gstRate, taxable, cgst, sgst, igst });
    else {
      group.taxable += taxable;
      group.cgst += cgst;
      group.sgst += sgst;
      group.igst += igst;
    }
  }
  const starts = bill.interState ? [0, 135, 210, 319, 420] : [0, 107, 164, 260, 342, 424];
  function heading() {
    p.y += 9;
    tableRow(p, starts, ['HSN SUMMARY', 'GST RATE', 'TAXABLE', ...(bill.interState ? ['IGST'] : ['CGST', 'SGST']), 'TOTAL TAX'], true);
    p.y += 4;
  }
  p.ensure(Math.min(510, 337 + groups.size * 13));
  heading();
  p.tableHeader = heading;
  for (const g of groups.values()) {
    tableRow(p, starts, [g.hsn || 'Unspecified', rateText(g.gstRate), amount(g.taxable),
      ...(bill.interState ? [amount(g.igst)] : [amount(g.cgst), amount(g.sgst)]), amount(g.cgst + g.sgst + g.igst)]);
  }
  p.tableHeader = undefined;
  p.y += 12;
}

function pair(p: Paper, text: string, value: string, size = 9, bold = false, x = 0) {
  const width = (p.span - x) * 0.49;
  p.row([
    { text, x, width, size, bold, color: bold ? undefined : muted },
    { text: value, size, bold, right: true, x: p.span - width, width, fit: true },
  ]);
}

function totals(p: Paper, bill: Invoice, seller: Business, x = 0) {
  const t = bill.totals;
  const line = (name: string, value: number) => pair(p, name, inr(value), 9, false, x);
  if (t.discount) {
    line('Subtotal', t.gross);
    line('Discount', -t.discount);
  }
  if (seller.gstin) {
    line('Taxable value', t.taxable);
    if (bill.interState) line('IGST', t.igst);
    else {
      line('CGST', t.cgst);
      line('SGST', t.sgst);
    }
  }
  if (t.roundOff) line('Round off', t.roundOff);
  p.y += 5;
  p.rule(undefined, x, p.span - x);
  p.y += 5;
  pair(p, 'Total', inr(bill.total), x ? 15 : 13, true, x);
  if (bill.cancelled) {
    p.row([{ text: 'Cancelled · Nothing due', color: danger, bold: true, x }]);
    return;
  }
  line('Paid', bill.paid);
  pair(p, 'Balance', inr(bill.balance), 10, true, x);
  if (bill.balance && bill.dueOn) pair(p, 'Due by', dateText(bill.dueOn), 9, false, x);
}

function paymentLink(bill: Invoice, business: Business) {
  return due(bill) > 0 ? upiLink(business, bill.balance, bill.number) : null;
}

function settlement(p: Paper, bill: Invoice, seller: Business, business: Business) {
  p.ensure(293);
  p.y += 8;
  const start = p.y;
  totals(p, bill, seller, 290);
  const end = p.y;
  p.y = start;
  p.row([label('AMOUNT IN WORDS')]);
  p.y += 4;
  p.row([{ text: amountInWords(bill.total), width: 254, bold: true, size: 10 }]);
  const link = paymentLink(bill, business);
  if (link) {
    p.y += 10;
    const top = p.y;
    p.qr(link, 0, 97);
    p.y += 13;
    p.row([{ ...label('SCAN TO PAY'), x: 107, width: 153 }]);
    p.row([{ text: inr(bill.balance), x: 107, width: 153, size: 12, bold: true, fit: true }]);
    p.row([{ text: business.upiId, x: 107, width: 153, size: 8, color: muted }]);
    p.y = Math.max(top + 97, p.y);
  }
  p.y = Math.max(end, p.y) + 17;
}

export async function invoicePdf(bill: Invoice, seller: Business, business: Business): Promise<Uint8Array<ArrayBuffer>> {
  const p = new Paper(title(seller) + ' ' + bill.number);
  p.header = () => header(p, bill, seller);
  p.header();
  parties(p, bill, seller);
  items(p, bill, seller);
  if (seller.gstin) taxes(p, bill);
  settlement(p, bill, seller, business);
  for (const [heading, text] of [
    ['BANK DETAILS', bill.cancelled ? '' : business.bankDetails],
    ['NOTE', [bill.notes, seller.invoiceNote].filter(Boolean).join('\n')],
  ] as const) {
    if (!text) continue;
    p.ensure(45);
    p.row([label(heading)]);
    p.y += 3;
    p.row([{ text, size: 8.5, color: muted }], false);
    p.y += 10;
  }
  p.ensure(52);
  p.y = Math.max(p.y + 32, 764);
  p.rule(undefined, p.span - 152, 152);
  p.y += 5;
  p.row([{ text: 'Authorised signature', right: true, color: muted, size: 8 }]);
  return p.finish();
}

function rollHeader(p: Paper, seller: Business, name: string, number: string, date: string, customer: string, status: string) {
  p.brand(seller.name, p.span, 13);
  p.row([{ text: [seller.address, seller.phone, seller.gstin && 'GSTIN  ' + seller.gstin].filter(Boolean).join('\n'), size: 8, color: muted }]);
  p.y += 7;
  p.goldRule();
  p.y += 7;
  p.row([{ text: name, bold: true, size: 11 }]);
  if (status) p.row([{ text: status, bold: true, color: danger, size: 12 }]);
  pair(p, number, dateText(date), 8);
  p.row([{ text: customer || 'Walk-in customer', bold: true }]);
  p.y += 7;
  p.rule();
  p.y += 6;
}

export async function receiptPdf(bill: Invoice, seller: Business, business: Business): Promise<Uint8Array<ArrayBuffer>> {
  const p = new Paper(bill.number, true);
  rollHeader(p, seller, title(seller), bill.number, bill.date, bill.customerName, bill.cancelled ? 'CANCELLED' : '');
  for (const l of bill.lines) {
    p.row([{ text: l.name, bold: true }]);
    pair(p, qtyText(l.qty, l.unit) + ' × ' + inr(l.price), inr(l.total), 8);
    const detail = [l.discount && 'Discount ' + inr(l.discount), seller.gstin && 'GST ' + rateText(l.gstRate)].filter(Boolean);
    if (detail.length) p.row([{ text: detail.join(' · '), color: muted, size: 7.5 }]);
    p.y += 5;
  }
  p.rule();
  p.y += 6;
  totals(p, bill, seller);
  const link = paymentLink(bill, business);
  if (link) {
    p.ensure(140);
    p.y += 6;
    p.qr(link, (p.span - 110) / 2, 110);
    p.y += 114;
    p.row([{ text: 'Pay via UPI · ' + business.upiId, size: 8 }]);
  }
  p.y += 8;
  p.row([{ text: [bill.notes, seller.invoiceNote].filter(Boolean).join('\n'), size: 8, color: muted }]);
  return p.finish();
}

export async function paymentPdf(payment: Payment, business: Business): Promise<Uint8Array<ArrayBuffer>> {
  const p = new Paper(payment.receiptNo, true);
  const refund = payment.direction === 'out';
  rollHeader(p, business, refund ? 'Refund receipt' : 'Payment receipt', payment.receiptNo, payment.date,
    payment.customerName, payment.voided ? 'VOIDED' : '');
  pair(p, 'Payment mode', payment.mode.toUpperCase());
  if (payment.reference) p.row([{ text: 'Reference  ' + payment.reference, size: 8 }]);
  p.y += 6;
  for (const a of payment.allocations) pair(p, a.invoiceNumber ?? 'Opening balance', inr(a.amount), 8);
  p.y += 5;
  p.rule();
  p.y += 5;
  pair(p, payment.voided ? 'Voided' : refund ? 'Refunded' : 'Received', inr(payment.amount), 12, true);
  p.row([{ text: amountInWords(payment.amount), size: 8, color: muted }]);
  return p.finish();
}
