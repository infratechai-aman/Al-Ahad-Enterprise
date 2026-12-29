import { Hono } from 'hono';
import type { AppEnv, Deps } from '../context.ts';
import { ownerOnly } from '../context.ts';
import { getCustomer, getCustomerDetail, listCustomers, saveCustomer } from '../store/customers.ts';
import { archiveSchema, body, customerSchema, paramId, parse, searchSchema } from '../validate.ts';

export function customerRoutes({ db }: Deps) {
  const app = new Hono<AppEnv>();
  app.get('/customers', async c => c.json(await listCustomers(db,parse(searchSchema,c.req.query()))));
  app.get('/customers/:id', async c => c.json(await getCustomerDetail(db,paramId(c))));
  for (const method of ['POST','PUT']) {
    app.on(method,method === 'POST' ? '/customers' : '/customers/:id',async c => {
      const input = await body(c,customerSchema);
      return c.json(await db.transaction(async tx => {
        const id = await saveCustomer(tx,input,method === 'PUT' ? paramId(c) : undefined);
        return getCustomer(tx,id);
      }));
    });
  }
  app.post('/customers/:id/archive',ownerOnly,async c => {
    const id = paramId(c);
    const { archived } = await body(c,archiveSchema);
    return c.json(await db.transaction(async tx => {
      await tx.query('UPDATE customers SET archived=$2 WHERE id=$1',[id,archived]);
      return getCustomer(tx,id);
    }));
  });
  return app;
}
