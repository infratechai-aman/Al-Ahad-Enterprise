import { isIP } from 'node:net';
import { dateText, inr, qtyText, whatsappNumber } from '../shared/format.ts';
import type { Business, CustomerDetail, Invoice, Payment, Share } from '../shared/types.ts';

export function publicBase(value: string | null): string | null {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  const host = url.hostname.replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
  if (!host.includes('.') || /\.(localhost|local|internal|invalid)$/.test(host)) return null;
  if (isIP(host) && /^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168)\./.test(host)) return null;
  return url.href.replace(/\/+$/, '');
}

export function pdfName(number: string): string {
  return number.replace(/[^a-zA-Z0-9_-]+/g, '-') + '.pdf';
}

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
function shorten(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return text.slice(0, graphemes.segment(text).containing(limit - 1)!.index).trimEnd() + '…';
}

function plain(text: string, limit = 64): string {
  return shorten(text.replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim(), limit);
}

export function upiLink(business: Business, amount: number, note: string): string | null {
  if (!business.upiId) return null;
  const params = new URLSearchParams({ pa: business.upiId, pn: business.name, cu: 'INR' });
  if (amount > 0) params.set('am', Math.floor(amount / 100) + '.' + String(amount % 100).padStart(2, '0'));
  if (note) params.set('tn', note);
  // Percent-encoded Indic text can exceed the capacity of a QR at correction level M.
  if (params.toString().length > 2100) {
    params.set('pn', shorten(business.name, 80));
    if (note) params.set('tn', shorten(note, 100));
  }
  return 'upi://pay?' + params.toString().replaceAll('+', '%20');
}

function share(rawPhone: string, lines: string[], pdfUrl: string | null = null, number?: string): Share {
  const phone = whatsappNumber(rawPhone);
  const message = lines.filter(Boolean).join('\n');
  return {
    phone, message, waUrl: `https://wa.me/${phone}?text=${encodeURIComponent(message)}`,
    pdfUrl, fileName: number ? pdfName(number) : null,
  };
}

function list<T>(entries: T[], label: string, format: (entry: T) => string): string {
  const visible = entries.slice(0, 6).map(format);
  const more = entries.length - visible.length;
  if (more) visible.push(`and ${more} more ${label}${more === 1 ? '' : 's'}`);
  return visible.join('\n');
}

function hello(name: string) {
  const customer = plain(name);
  return customer && customer !== 'Walk-in' ? `Hello ${customer},` : 'Hello,';
}

export function invoiceShare(invoice: Invoice, seller: Business, publicPdf: string | null): Share {
  return share(invoice.customerPhone, [
    hello(invoice.customerName),
    `${plain(seller.name)} · Invoice *${invoice.number}* · ${dateText(invoice.date)}`,
    invoice.cancelled ? 'This invoice has been cancelled. No payment is due.' : '',
    list(invoice.lines, 'item', l => `${plain(l.name, 44)} · ${qtyText(l.qty, l.unit)} · ${inr(l.total)}`),
    `Total *${inr(invoice.total)}*`,
    invoice.cancelled ? '' : `Paid ${inr(invoice.paid)} · Balance ${inr(invoice.balance)}`,
    publicPdf ? 'View your PDF: ' + publicPdf : '',
    'Thank you for shopping with us!',
  ], `/api/invoices/${invoice.id}/pdf`, invoice.number);
}

export function paymentShare(payment: Payment, business: Business, phone: string): Share {
  const refund = payment.direction === 'out';
  return share(phone, [
    hello(payment.customerName),
    `${plain(business.name)} · ${refund ? 'Refund' : 'Receipt'} *${payment.receiptNo}* · ${dateText(payment.date)}`,
    `${payment.voided ? 'Voided' : refund ? 'Refunded' : 'Received'} *${inr(payment.amount)}* by ${payment.mode.toUpperCase()}.`,
    list(payment.allocations, 'allocation', a => `${a.invoiceNumber ?? 'Opening balance'} · ${inr(a.amount)}`),
    payment.voided ? 'Please disregard this receipt.' : 'Thank you!',
  ], `/api/payments/${payment.id}/pdf`, payment.receiptNo);
}

export function customerShare(detail: CustomerDetail, business: Business): Share {
  const { customer, openingBalanceDue, invoices } = detail;
  const lines = [hello(customer.name), plain(business.name)];
  if (customer.outstanding > 0) {
    lines.push(
      'A friendly reminder about your balance:',
      openingBalanceDue ? 'Opening balance · ' + inr(openingBalanceDue) : '',
      list(invoices.filter(i => !i.cancelled && i.balance > 0), 'bill',
        i => `*${i.number}* · ${dateText(i.date)} · ${inr(i.balance)}`),
      `Total due *${inr(customer.outstanding)}*`,
      'Please make the payment when convenient.',
      upiLink(business, customer.outstanding, 'Outstanding balance') ?? '',
    );
  } else lines.push('Your account is settled.');
  return share(customer.phone, [...lines, 'Thank you!']);
}
