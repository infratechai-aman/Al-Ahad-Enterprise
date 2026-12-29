import { afterAll, beforeAll, expect, it } from 'vitest';
import { addDays, todayIST } from '../shared/format.ts';
import type { Batch } from '../shared/types.ts';
import { batch, sale, testApp, variety } from './helpers.ts';

let ctx: Awaited<ReturnType<typeof testApp>>;
beforeAll(async () => { ctx = await testApp(); });
afterAll(async () => { await ctx?.close(); });

it('sells FEFO across batches, excludes expired stock and posts an exact reversal and refund', async () => {
  const { owner,staff,db } = ctx;
  const id = (await owner('POST','/api/products',variety)).body.id;
  const path = '/api/products/'+id;
  const today = todayIST();
  for (const [batchNo,expiryOn,cost] of [['late',null,40000],['old',addDays(today,-1),10000],['first',today,20000]]) {
    const result = await staff('POST',path+'/batches',{ ...batch,batchNo,expiryOn,cost,qty: 750 });
    expect(result.body.product.stockValue).toBeNull();
    expect(result.body.batches.every((b: Batch) => b.cost === null)).toBe(true);
  }
  const before = (await owner('GET',path)).body;
  expect(before.product).toMatchObject({ stockQty: 1500, expiredQty: 750, expiringQty: 750, nearestExpiry: today });
  const input = sale(id);
  input.lines[0]!.batchId = before.batches.find((b: Batch) => b.batchNo === 'old').id;
  expect((await owner('POST','/api/invoices',input)).status).toBe(409);
  const invoice = (await owner('POST','/api/invoices',sale(id))).body;
  expect(invoice.lines[0].batches).toEqual([
    { batchNo: 'first', qty: 750, expiryOn: today },{ batchNo: 'late', qty: 250, expiryOn: null },
  ]);
  expect(invoice.profit).toBe(25000);
  const cancel = '/api/invoices/'+invoice.id+'/cancel';
  expect((await staff('POST',cancel,{})).status).toBe(403);
  expect((await owner('POST',cancel,{ reason: 'Return',refundMode: null })).status).toBe(400);
  expect((await owner('GET',path)).body.product.stockQty).toBe(500);
  const result = await owner('POST',cancel,{ reason: 'Return',refundMode: 'upi' });
  expect(result.body).toMatchObject({ paid: 0,balance: 0,cancelled: true });
  expect(result.body.payments).toContainEqual(expect.objectContaining({ direction: 'out',mode: 'upi',amount: 50000 }));
  expect((await owner('POST',cancel,{ reason: 'Return',refundMode: 'upi' })).status).toBe(409);
  expect((await owner('GET',path)).body.batches).toEqual(before.batches);
  const change = { batchId: before.batches[0].id,qtyDelta: -200,reason: 'Damaged',note: '' };
  expect((await staff('POST',path+'/adjust',change)).status).toBe(403);
  expect((await owner('POST',path+'/adjust',change)).status).toBe(200);
  expect((await owner('POST',path+'/adjust',{ ...change,qtyDelta: -9999 })).status).toBe(409);
  expect(await db.query(`SELECT b.id FROM batches b LEFT JOIN stock_movements m ON b.id=m.batch_id
    GROUP BY b.id HAVING coalesce(sum(m.qty_delta),0)<>b.qty_remaining`)).toEqual([]);
});
it('enforces whole units and shares the stock pool between repeated lines', async () => {
  const { owner } = ctx;
  const id = (await owner('POST','/api/products',{ ...variety, name: 'Box',unit: 'box' })).body.id;
  const path = '/api/products/'+id;
  expect((await owner('POST',path+'/batches',{ ...batch,qty: 500 })).status).toBe(400);
  await owner('POST',path+'/batches',batch);
  const input = sale(id);
  input.lines.push(input.lines[0]!);
  input.payments[0]!.amount *= 2;
  expect((await owner('POST','/api/invoices',input)).body.error.code).toBe('insufficient_stock');
  expect((await owner('GET',path)).body.product.stockQty).toBe(1000);
  input.lines[0]!.qty = 500;
  expect((await owner('POST','/api/invoices',input)).status).toBe(400);
});
