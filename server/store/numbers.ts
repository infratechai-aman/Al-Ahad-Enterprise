import { financialYear } from '../../shared/format.ts';
import type { Tx } from '../context.ts';
import { HttpError } from '../context.ts';

export async function nextNumber(tx: Tx, kind: 'invoice' | 'receipt', date: string, prefix: string) {
  const fy = financialYear(date);
  const [counter] = await tx.query<{ last: number }>(`INSERT INTO counters(kind,fy,last) VALUES ($1,$2,1)
    ON CONFLICT (kind,fy) DO UPDATE SET last=counters.last+1 RETURNING last`, [kind,fy]);
  const number = [prefix,fy,String(counter!.last).padStart(4,'0')].join('/');
  if (number.length > 16) throw new HttpError(409,'number_limit','The yearly number has reached its limit.');
  return number;
}

// A retry can arrive before the first request has a row to lock.
export async function existing(tx: Tx, table: 'invoices' | 'payments', key: string) {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [table + key]);
  const [row] = await tx.query<{ id: string }>(`SELECT id FROM ${table} WHERE idempotency_key=$1`,[key]);
  return row?.id;
}
