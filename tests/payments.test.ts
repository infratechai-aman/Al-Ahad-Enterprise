import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { addDays, todayIST } from '../shared/format.ts';
import { batch, buyer, sale, testApp, variety } from './helpers.ts';

it('applies opening balance then oldest dated bills, enforces limits, and voids allocations once', async () => {
  const { owner,staff,db,close } = await testApp();
  try {
    const id = (await owner('POST','/api/products',variety)).body.id;
    await owner('POST','/api/products/'+id+'/batches',{ ...batch,qty: 2000 });
    const customerId = (await staff('POST','/api/customers',{ ...buyer,openingBalance: 500 })).body.id;
    const date = todayIST();
    const newer = (await staff('POST','/api/invoices',sale(id,customerId))).body;
    const older = (await staff('POST','/api/invoices',{ ...sale(id,customerId),date: addDays(date,-1) })).body;
    const payment = { customerId,date,mode: 'bank',amount: 51000,invoiceId: null,
      reference: 'txn',note: '',idempotencyKey: randomUUID() };
    const [first,repeat] = await Promise.all([staff('POST','/api/payments',payment),staff('POST','/api/payments',payment)]);
    expect(first.body.allocations).toEqual([
      { invoiceId: null, invoiceNumber: null, amount: 500 },
      { invoiceId: older.id, invoiceNumber: older.number, amount: 50000 },
      { invoiceId: newer.id, invoiceNumber: newer.number, amount: 500 },
    ]);
    expect(repeat.body).toEqual(first.body);
    const detail = async () => (await owner('GET','/api/customers/'+customerId)).body;
    expect(await detail()).toMatchObject({ openingBalanceDue: 0,customer: { outstanding: 49500 },
      invoices: [{ paid: 500 },{ paid: 50000 }] });
    expect((await owner('PUT','/api/customers/'+customerId,buyer)).status).toBe(400);
    expect((await owner('POST','/api/payments',{ ...payment,idempotencyKey: randomUUID() })).status).toBe(400);
    const path = '/api/payments/'+first.body.id+'/void';
    expect((await staff('POST',path)).status).toBe(403);
    expect((await owner('POST',path)).body.voided).toBe(true);
    expect((await owner('POST',path)).status).toBe(409);
    expect(await detail()).toMatchObject({ openingBalanceDue: 500,customer: { outstanding: 100500 },
      invoices: [{ paid: 0 },{ paid: 0 }] });
    const specific = { ...payment,invoiceId: newer.id,amount: 40000 };
    const results = await Promise.all([1,2].map(() => staff('POST','/api/payments',{ ...specific,idempotencyKey: randomUUID() })));
    expect(results.map(r => r.status).sort()).toEqual([200,400]);
    expect(await detail()).toMatchObject({ openingBalanceDue: 500,invoices: [{ paid: 40000 },{ paid: 0 }] });
    expect(await db.query(`SELECT i.id FROM invoices i LEFT JOIN payment_allocations a ON a.invoice_id=i.id
      LEFT JOIN payments p ON p.id=a.payment_id GROUP BY i.id HAVING i.paid <> coalesce(sum(
        CASE WHEN p.direction='in' THEN a.amount ELSE -a.amount END) FILTER (WHERE p.voided_at IS NULL),0)`)).toEqual([]);
  } finally { await close(); }
});
