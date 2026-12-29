import { randomBytes, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { addDays, todayIST } from '../shared/format.ts';
import { divRound, lineAmount } from '../shared/calc.ts';
import type { InvoiceInput, PayMode } from '../shared/types.ts';
import type { Config, Db } from '../server/context.ts';
import { openDb } from '../server/db.ts';
import { startServer } from '../server/index.ts';
import { setup } from '../server/store/users.ts';
import { defaultBusiness, setBusiness } from '../server/store/settings.ts';
import { receiveBatch, saveProduct } from '../server/store/products.ts';
import { saveCustomer } from '../server/store/customers.ts';
import { sell } from '../server/store/billing.ts';
import { collect } from '../server/store/payments.ts';
import { saveExpense } from '../server/store/expenses.ts';

const stock = [
  ['Ajwa Madinah', 148000, 102000, 2500],
  ['Medjool Jumbo', 185000, 132000, 16500],
  ['Sukkari Soft', 87000, 56500, 22000],
  ['Mabroom', 124000, 82000, 3500],
  ['Safawi Select', 93000, 64500, 14500],
  ['Kimia', 49000, 31500, 18750],
  ['Kalmi', 76000, 49800, 2250],
  ['Dried Zahidi', 42000, 28800, 10500],
  ['Khudri', 68000, 43500, 13750],
] as const;
const customers = ['Noor Dry Fruits', 'Ayesha Begum', 'New Market Grocers', 'Rafiq Ali',
  'Green Basket', 'Samira Khan', 'Park Street Sweets', 'Imran Ahmed', 'Kolkata Provisions', 'Zoya Rahman'];

export async function seedDemo(db: Db, saveLogin: (text: string) => Promise<void>) {
  const today = todayIST();
  const first = addDays(today,-119);
  let state = 4101;
  function choose(n: number) {
    state = (Math.imul(1664525,state) + 1013904223) >>> 0;
    return Math.floor(state * n / 4294967296);
  }
  await db.transaction(async tx => {
    if ((await tx.query('SELECT id FROM users LIMIT 1')).length) return;
    const password = randomBytes(12).toString('base64url');
    const username = 'demo';
    const name = 'Al-Ahad Enterprise';
    const owner = await setup(tx,{ username,password,name: 'Demo Owner',role: 'owner' },name);
    await setBusiness(tx,{ ...defaultBusiness(name),stateCode: '19',address: 'New Market, Kolkata, West Bengal',
      gstin: '19ABCDE1234F1Z5',upiId: 'demo@upi',
      invoiceNote: 'Thank you for shopping with us. Store in a cool, dry place.' });
    const buyers: string[] = [];
    for (const name of customers) {
      buyers.push(await saveCustomer(tx,{ name,phone: '',address: 'Kolkata',stateCode: '19',gstin: '',
        openingBalance: buyers.length === 0 ? 245000 : 0,notes: '' }));
    }
    const products: { id: string; price: number; sold: number }[] = [];
    for (const [name,price] of stock) {
      const id = await saveProduct(tx,{ name,variety: name.split(' ')[0]!,price,unit: 'kg',hsn: '080410',
        gstRate: 500,lowStockQty: 5000,notes: '' });
      products.push({ id,price,sold: 0 });
    }

    // Plan sales first so receipts cover the exact demand plus the desired shelf stock.
    const invoices: InvoiceInput[] = [];
    for (let day = 0; day < 120; day++) {
      const date = addDays(first,day);
      const count = 1 + choose(3) + (day > 90 ? 1 : 0);
      for (let i = 0; i < count; i++) {
        const customerId = choose(10) < 6 ? buyers[choose(buyers.length)]! : null;
        const credit = !!customerId && choose(4) === 0;
        const lines: InvoiceInput['lines'] = [];
        const firstIndex = choose(products.length);
        const size = 1 + choose(3);
        for (let j = 0; j < size; j++) {
          const product = products[(firstIndex+j) % products.length]!;
          const qty = (1 + choose(customerId ? 12 : 5)) * 250;
          product.sold += qty;
          lines.push({ productId: product.id,price: product.price,qty,batchId: null,discount: null });
        }
        const total = divRound(lines.reduce((sum,l) => sum + lineAmount(l.qty,l.price),0),100) * 100;
        const amount = credit ? (choose(2) ? Math.floor(total / 200) * 100 : 0) : total;
        const mode: PayMode = choose(5) < 3 ? 'upi' : choose(4) ? 'cash' : 'bank';
        invoices.push({
          customerId,date,idempotencyKey: randomUUID(),lines,walkInName: '',walkInPhone: '',
          discount: null,notes: '',dueOn: credit ? addDays(date,14) : null,
          payments: amount ? [{ mode,amount,reference: '' }] : [],
        });
      }
    }
    for (const [index,product] of products.entries()) {
      const [, ,cost,remaining] = stock[index]!;
      const initial = Math.floor(product.sold * 3 / 4 / 250) * 250;
      const supplier = index % 2 ? 'Burrabazar Dry Fruits' : 'Eastern Date Traders';
      await receiveBatch(tx,product.id,{ qty: initial,batchNo: 'L' + (101+index),cost: cost-1200,supplier,
        receivedOn: addDays(first,-5),expiryOn: addDays(today,5) },owner.id);
      await receiveBatch(tx,product.id,{ qty: product.sold-initial+remaining,batchNo: 'L' + (201+index),cost,supplier,
        receivedOn: addDays(first,30),expiryOn: addDays(today,index < 3 ? 10+index*12 : 85+index*9) },owner.id);
    }
    for (const invoice of invoices) {
      const invoiceId = await sell(tx,invoice,owner.id);
      if (invoice.customerId && invoice.dueOn && invoice.dueOn <= today && choose(4) !== 0) {
        const [bill] = await tx.query<{ due: number }>('SELECT total-paid due FROM invoices WHERE id=$1',[invoiceId]);
        await collect(tx,{ customerId: invoice.customerId,invoiceId,idempotencyKey: randomUUID(),amount: bill!.due,
          mode: 'upi',date: addDays(invoice.date,7+choose(7)),reference: '',note: '' },owner.id);
      }
    }
    for (let day = 0; day < 120; day += 5) {
      const date = addDays(first,day);
      if (day % 30 === 0) {
        await saveExpense(tx,{ date,category: 'Rent',amount: 1250000,mode: 'bank',paidTo: 'Market office',note: 'Shop rent' },owner.id);
        await saveExpense(tx,{ date,category: 'Salaries',amount: 1800000,mode: 'bank',paidTo: 'Shop staff',note: '' },owner.id);
      }
      await saveExpense(tx,{ date,category: day % 10 ? 'Packaging' : 'Transport',amount: (350+choose(550))*100,
        mode: 'cash',paidTo: day % 10 ? 'Bengal Paper House' : 'City Carriers',note: '' },owner.id);
    }
    await saveLogin('Username: ' + username + '\nPassword: ' + password + '\n');
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config: Config = {
    port: 4101,host: '127.0.0.1',databaseUrl: null,databaseCaFile: null,publicUrl: null,setupToken: null,
    dataDir: resolve('data-demo'),backupDir: resolve('backups-demo'),
  };
  const login = join(config.dataDir,'DEMO-LOGIN.txt');
  try {
    const db = await openDb(config);
    try {
      await seedDemo(db,text => writeFile(login,text,{ mode: 0o600 }));
      console.log('Demo sign-in saved in ' + login);
      await startServer(config,db);
    } catch (error) { await db.close(); throw error; }
  } catch (error) {
    console.error('Could not start the demo.',error instanceof Error ? error.message : '');
    process.exitCode = 1;
  }
}
