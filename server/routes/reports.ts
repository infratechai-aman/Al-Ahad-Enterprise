import { Hono } from 'hono';
import { z } from 'zod';
import { todayIST } from '../../shared/format.ts';
import { currentUser, HttpError, ownerOnly } from '../context.ts';
import type { AppEnv, Deps, Tx } from '../context.ts';
import { dashboard, dayBook } from '../reports/activity.ts';
import { exportCsv } from '../reports/csv.ts';
import { dues } from '../reports/dues.ts';
import { profitLoss } from '../reports/finance.ts';

const date = z.iso.date().refine(value => !value.startsWith('0000'));
const range = z.object({ from: date.optional(), to: date.optional() });
const types = z.enum(['invoices','gst','payments','expenses','stock','customers']);

function period(query: Record<string, string | undefined>) {
  const parsed = range.safeParse(query);
  const to = parsed.data?.to ?? todayIST();
  const from = parsed.data?.from ?? to;
  if (!parsed.success || from > to) {
    throw new HttpError(400, 'invalid_range', 'Choose valid dates with the start on or before the end.');
  }
  return { from, to };
}

export function reportRoutes({ db }: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const read = <T>(fn: (tx: Tx) => Promise<T>) => db.transaction(fn, { isolation: 'repeatable read' });
  app.get('/dashboard', async c => c.json(await read(tx =>
    dashboard(tx, period(c.req.query()), currentUser(c).role === 'owner'))));
  app.get('/daybook', async c => c.json(await read(tx => dayBook(tx, period(c.req.query())))));
  app.get('/dues', async c => c.json(await read(tx => dues(tx, todayIST()))));
  app.get('/reports', ownerOnly, async c => c.json(await read(tx => profitLoss(tx, period(c.req.query())))));
  app.get('/export/:type', ownerOnly, async c => {
    const type = types.safeParse(c.req.param('type'));
    if (!type.success) throw new HttpError(400, 'invalid_export', 'Choose a report to download.');
    const dates = period(c.req.query());
    return c.body(await read(tx => exportCsv(tx, type.data, dates)), 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${type.data}-${dates.from}-${dates.to}.csv"`,
      'Cache-Control': 'private, no-store',
    });
  });
  return app;
}
