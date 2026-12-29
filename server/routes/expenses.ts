import { Hono } from 'hono';
import type { AppEnv, Deps } from '../context.ts';
import { currentUser, ownerOnly } from '../context.ts';
import { body, expenseFilter, expenseSchema, found, paramId, parse } from '../validate.ts';
import { listExpenses, saveExpense } from '../store/expenses.ts';

export function expenseRoutes({ db }: Deps) {
  const app = new Hono<AppEnv>();
  app.get('/expenses', async c => c.json(await listExpenses(db,parse(expenseFilter,c.req.query()))));
  app.use('/expenses/:id',ownerOnly);
  for (const method of ['POST','PUT']) {
    app.on(method,method === 'POST' ? '/expenses' : '/expenses/:id',async c => {
      const input = await body(c,expenseSchema);
      return c.json(await db.transaction(async tx => {
        const id = await saveExpense(tx,input,currentUser(c).id,method === 'PUT' ? paramId(c) : undefined);
        return (await listExpenses(tx,{ id }))[0]!;
      }));
    });
  }
  app.delete('/expenses/:id', async c => {
    found((await db.query('DELETE FROM expenses WHERE id=$1 RETURNING id',[paramId(c)]))[0],'Expense');
    return c.json({ ok: true });
  });
  return app;
}
