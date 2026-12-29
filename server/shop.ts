import { Hono } from 'hono';
import type { ErrorHandler } from 'hono';
import { HttpError } from './context.ts';
import type { AppEnv, Deps } from './context.ts';
import { settingsRoutes } from './routes/settings.ts';
import { userRoutes } from './routes/users.ts';
import { productRoutes } from './routes/products.ts';
import { customerRoutes } from './routes/customers.ts';
import { invoiceRoutes } from './routes/invoices.ts';
import { paymentRoutes } from './routes/payments.ts';
import { expenseRoutes } from './routes/expenses.ts';
import { reportRoutes } from './routes/reports.ts';
import { documentRoutes } from './routes/documents.ts';

export const onError: ErrorHandler = (error, c) => {
  if (error instanceof HttpError) {
    const { code, message, fields } = error;
    return c.json({ error: { code, message, fields } }, error.status);
  }
  if ('code' in error && error.code === '23505')
    return c.json({ error: { code: 'duplicate', message: 'This entry already exists. Choose a different name or number.' } }, 409);
  console.error(`${c.req.method} ${c.req.path} failed:`, error.stack ?? error.message);
  return c.json({ error: { code: 'server_error', message: 'Something went wrong. Please try again.' } }, 500);
};

/** Everything a signed-in person can use. The browser demo runs these same routes. */
export function shopRoutes(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  for (const routes of [userRoutes, settingsRoutes, productRoutes, customerRoutes,
    invoiceRoutes, paymentRoutes, expenseRoutes, documentRoutes, reportRoutes]) {
    app.route('/', routes(deps));
  }
  return app;
}
