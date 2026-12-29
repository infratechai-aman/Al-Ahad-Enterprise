import { Hono } from 'hono';
import type { AppEnv, Deps } from '../context.ts';
import { currentUser, ownerOnly } from '../context.ts';
import { cancel, sell } from '../store/billing.ts';
import { getInvoice, listInvoices } from '../store/invoices.ts';
import { body, cancelSchema, invoiceFilter, invoiceSchema, paramId, parse } from '../validate.ts';

export function invoiceRoutes({ db }: Deps) {
  const app = new Hono<AppEnv>();
  app.get('/invoices', async c => c.json(await listInvoices(db,parse(invoiceFilter,c.req.query()))));
  app.get('/invoices/:id', async c => c.json(await getInvoice(db,paramId(c),currentUser(c).role)));
  app.post('/invoices', async c => {
    const user = currentUser(c);
    const input = await body(c,invoiceSchema);
    return c.json(await db.transaction(async tx => getInvoice(tx,await sell(tx,input,user.id),user.role)));
  });
  app.post('/invoices/:id/cancel', ownerOnly, async c => {
    const user = currentUser(c);
    const input = await body(c,cancelSchema);
    const id = paramId(c);
    return c.json(await db.transaction(async tx => {
      await cancel(tx,id,input,user.id);
      return getInvoice(tx,id,user.role);
    }));
  });
  return app;
}
