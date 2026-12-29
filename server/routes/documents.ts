import { Hono } from 'hono';
import QRCode from 'qrcode';
import { z } from 'zod';
import { currentUser, HttpError } from '../context.ts';
import type { AppEnv, Deps } from '../context.ts';
import { paramId, parse } from '../validate.ts';
import { getBusiness } from '../store/settings.ts';
import { getInvoice, getInvoiceByToken, getSeller } from '../store/invoices.ts';
import { getCustomer, getCustomerDetail } from '../store/customers.ts';
import { getPayment } from '../store/payments.ts';
import { invoicePdf, paymentPdf, receiptPdf } from '../pdf/index.ts';
import { customerShare, invoiceShare, paymentShare, pdfName, publicBase, upiLink } from '../share.ts';

const download = z.enum(['0', '1']).optional();
const pdfQuery = z.object({ format: z.enum(['a4', 'receipt']).default('a4'), download });
const qrQuery = z.object({
  amount: z.string().regex(/^\d{1,16}$/).transform(Number).pipe(z.int().nonnegative()).default(0),
  note: z.string().trim().max(140).default(''),
});

function pdf(data: Uint8Array<ArrayBuffer>, number: string, download?: string) {
  return new Response(data, { headers: {
    'Content-Type': 'application/pdf',
    'Content-Disposition': (download === '1' ? 'attachment' : 'inline') + '; filename="' + pdfName(number) + '"',
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  } });
}

export function documentRoutes({ db, config }: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.get('/invoices/:id/pdf', async c => {
    const query = parse(pdfQuery, c.req.query());
    const invoice = await getInvoice(db, paramId(c), currentUser(c).role);
    const seller = await getSeller(db, invoice.id);
    const render = query.format === 'receipt' ? receiptPdf : invoicePdf;
    return pdf(await render(invoice, seller, await getBusiness(db)), invoice.number, query.download);
  });
  app.get('/invoices/:id/share', async c => {
    const invoice = await getInvoice(db, paramId(c), currentUser(c).role);
    const base = publicBase(config.publicUrl);
    let link = null;
    if (base) {
      const [row] = await db.query<{ share_token: string }>('SELECT share_token FROM invoices WHERE id = $1', [invoice.id]);
      if (row) link = base + '/i/' + encodeURIComponent(row.share_token);
    }
    return c.json(invoiceShare(invoice, await getSeller(db, invoice.id), link));
  });
  app.get('/payments/:id/pdf', async c => {
    const save = parse(download, c.req.query('download'));
    const payment = await getPayment(db, paramId(c));
    return pdf(await paymentPdf(payment, await getBusiness(db)), payment.receiptNo, save);
  });
  app.get('/payments/:id/share', async c => {
    const payment = await getPayment(db, paramId(c));
    const invoiceId = payment.allocations.find(a => a.invoiceId)?.invoiceId;
    const phone = payment.customerId ? (await getCustomer(db, payment.customerId)).phone
      : invoiceId ? (await getInvoice(db, invoiceId, currentUser(c).role)).customerPhone : '';
    return c.json(paymentShare(payment, await getBusiness(db), phone));
  });
  app.get('/customers/:id/share', async c => {
    const detail = await getCustomerDetail(db, paramId(c));
    return c.json(customerShare(detail, await getBusiness(db)));
  });
  app.get('/upi-qr', async c => {
    const { amount, note } = parse(qrQuery, c.req.query());
    const link = upiLink(await getBusiness(db), amount, note);
    if (!link) throw new HttpError(404, 'upi_missing', 'Add a UPI ID in Settings first.');
    return c.body(await QRCode.toString(link, { type: 'svg' }), 200, {
      'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, no-store',
    });
  });
  return app;
}

export function publicRoutes({ db }: Deps): Hono {
  const app = new Hono();
  app.get('/i/:token', async c => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    const token = z.string().regex(/^[a-f0-9]{32}$/).safeParse(c.req.param('token'));
    if (!token.success) throw new HttpError(404, 'not_found', 'This invoice link is unavailable.');
    const invoice = await getInvoiceByToken(db, token.data);
    const seller = await getSeller(db, invoice.id);
    return pdf(await invoicePdf(invoice, seller, await getBusiness(db)), invoice.number);
  });
  return app;
}
