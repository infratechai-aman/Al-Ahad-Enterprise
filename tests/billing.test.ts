import { afterAll, beforeAll, expect, it } from 'vitest';
import { financialYear, todayIST } from '../shared/format.ts';
import { batch, buyer, sale, testApp, variety } from './helpers.ts';

let ctx: Awaited<ReturnType<typeof testApp>>;
beforeAll(async () => { ctx = await testApp(); });
afterAll(async () => { await ctx?.close(); });

it('sells the final unit once, retries idempotently, and leaves a gapless next number', async () => {
  const { owner,staff,db } = ctx;
  const id = (await owner('POST','/api/products',variety)).body.id;
  const path = '/api/products/'+id;
  await owner('POST',path+'/batches',batch);
  const inputs = [sale(id),sale(id)];
  const results = await Promise.all(inputs.map(input => staff('POST','/api/invoices',input)));
  expect(results.map(r => r.status).sort()).toEqual([200,409]);
  const index = results.findIndex(r => r.status === 200);
  const saved = results[index]!.body;
  expect(saved.profit).toBeNull();
  expect(saved.lines[0]).not.toHaveProperty('cogs');
  expect(saved.number).toBe('AAE/'+financialYear(todayIST())+'/0001');
  expect(results[1-index]!.body.error).toMatchObject({ code: 'insufficient_stock',message: expect.stringContaining('Ajwa') });
  expect((await staff('POST','/api/invoices',inputs[index])).body).toEqual(saved);
  expect(await db.query('SELECT count(*) n FROM payments')).toEqual([{ n: 1 }]);
  await owner('POST',path+'/batches',batch);
  const retry = sale(id);
  const copies = await Promise.all([owner('POST','/api/invoices',retry),owner('POST','/api/invoices',retry)]);
  expect(copies[0]!.body.number).toMatch(/0002$/);
  expect(copies[1]!.body.id).toBe(copies[0]!.body.id);
  const page = await owner('GET','/api/invoices?limit=1&offset=1&status=paid');
  expect(page.body.total).toBe(2);
  expect(page.body.items[0].id).toBe(saved.id);
});
it('refuses walk-in credit, excessive discounts, altered totals and archived items', async () => {
  const { owner } = ctx;
  const id = (await owner('POST','/api/products',{ ...variety,name: 'Sukkari' })).body.id;
  const path = '/api/products/'+id;
  await owner('POST',path+'/batches',batch);
  const input = sale(id);
  expect((await owner('POST','/api/invoices',{ ...input,payments: [],total: 0 })).status).toBe(400);
  expect((await owner('POST','/api/invoices',{ ...input,discount: { kind: 'amount',value: 50001 } })).status).toBe(400);
  await owner('POST',path+'/archive',{ archived: true });
  expect((await owner('POST','/api/invoices',input)).status).toBe(400);
  await owner('POST',path+'/archive',{ archived: false });
  const customer = (await owner('POST','/api/customers',buyer)).body;
  await owner('POST','/api/customers/'+customer.id+'/archive',{ archived: true });
  expect((await owner('POST','/api/invoices',sale(id,customer.id))).status).toBe(400);
  expect((await owner('GET',path)).body.product.stockQty).toBe(1000);
});
it('validates state and GSTIN, uses server tax settings and preserves buyer, product and seller snapshots', async () => {
  const { owner,db } = ctx;
  const settings = { ...(await owner('GET','/api/settings')).body,pricesIncludeGst: false,stateCode: '19',gstin: '19ABCDE1234F1Z5' };
  for (const invalid of [{ stateCode: '99' },{ gstin: 'bad' },{ gstin: '07ABCDE1234F1Z5' }])
    expect((await owner('PUT','/api/settings',{ ...settings,...invalid })).status).toBe(400);
  expect((await owner('POST','/api/customers',{ ...buyer,gstin: settings.gstin })).status).toBe(400);
  await owner('PUT','/api/settings',settings);
  const id = (await owner('POST','/api/products',{ ...variety,name: 'Medjool' })).body.id;
  await owner('POST','/api/products/'+id+'/batches',batch);
  const customerId = (await owner('POST','/api/customers',buyer)).body.id;
  const bill = (await owner('POST','/api/invoices',{ ...sale(id,customerId),total: 0,paid: 50000 })).body;
  expect(bill).toMatchObject({ total: 52500,paid: 0,interState: true,totals: { igst: 2500,cgst: 0,sgst: 0 } });
  expect((await owner('PUT','/api/products/'+id,{ ...variety,name: 'Edited',hsn: '1234',price: 99,gstRate: 0 })).status).toBe(200);
  await owner('PUT','/api/customers/'+customerId,{ ...buyer,name: 'Edited' });
  await owner('PUT','/api/settings',{ ...settings,name: 'New name' });
  expect((await owner('GET','/api/invoices/'+bill.id)).body).toEqual(bill);
  expect((await db.query('SELECT seller FROM invoices WHERE id=$1',[bill.id]))[0]?.seller).toEqual(settings);
});
