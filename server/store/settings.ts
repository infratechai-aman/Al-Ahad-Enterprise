import type { Business } from '../../shared/types.ts';
import type { Tx } from '../context.ts';
import { found } from '../validate.ts';

export async function getBusiness(tx: Tx): Promise<Business> {
  return found((await tx.query<{ business: Business }>('SELECT business FROM settings WHERE id=1'))[0], 'Business').business;
}

export async function setBusiness(tx: Tx, business: Business) {
  await tx.query(`INSERT INTO settings (id,business) VALUES (1,$1)
    ON CONFLICT (id) DO UPDATE SET business=excluded.business`, [JSON.stringify(business)]);
  return business;
}

export function defaultBusiness(name: string): Business {
  return {
    name, address: '', phone: '', email: '', gstin: '', stateCode: '', upiId: '', bankDetails: '',
    invoicePrefix: 'AAE', invoiceNote: '', pricesIncludeGst: true, roundToRupee: true, expiryAlertDays: 45,
  };
}
