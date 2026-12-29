import { Hono } from 'hono';
import type { AppEnv, Deps } from '../context.ts';
import { currentUser, ownerOnly } from '../context.ts';
import { body, paramId, parse, paymentFilter, paymentSchema } from '../validate.ts';
import { collect, getPayment, listPayments, voidPayment } from '../store/payments.ts';

export function paymentRoutes({ db }: Deps) {
  const app = new Hono<AppEnv>();
  app.get('/payments', async c => c.json(await listPayments(db,parse(paymentFilter,c.req.query()))));
  app.post('/payments', async c => {
    const input = await body(c,paymentSchema);
    return c.json(await db.transaction(async tx => getPayment(tx,await collect(tx,input,currentUser(c).id))));
  });
  app.post('/payments/:id/void', ownerOnly, async c => c.json(await db.transaction(tx => voidPayment(tx,paramId(c)))));
  return app;
}
