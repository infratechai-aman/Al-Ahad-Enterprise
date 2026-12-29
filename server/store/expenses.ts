import type { Expense, ExpenseInput, Id } from '../../shared/types.ts';
import type { Tx } from '../context.ts';
import { found } from '../validate.ts';

interface Filter { from?: string; to?: string; category?: string; id?: Id }
export function listExpenses(tx: Tx, f: Filter): Promise<Expense[]> {
  return tx.query(`SELECT e.id,date,category,amount,mode,paid_to "paidTo",note,u.name "by"
    FROM expenses e JOIN users u ON u.id=e.created_by WHERE ($1::date IS NULL OR date>=$1)
    AND ($2::date IS NULL OR date<=$2) AND ($3::text IS NULL OR category=$3) AND ($4::uuid IS NULL OR e.id=$4)
    ORDER BY date DESC,e.created_at DESC,e.id`, [f.from ?? null,f.to ?? null,f.category ?? null,f.id ?? null]);
}
export async function saveExpense(tx: Tx, input: ExpenseInput, userId: Id, id?: Id) {
  const values = [input.date,input.category,input.amount,input.mode,input.paidTo,input.note];
  const sql = id
    ? 'UPDATE expenses SET date=$1,category=$2,amount=$3,mode=$4,paid_to=$5,note=$6 WHERE id=$7 RETURNING id'
    : 'INSERT INTO expenses(date,category,amount,mode,paid_to,note,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id';
  return found((await tx.query<{ id: Id }>(sql,[...values,id ?? userId]))[0],'Expense').id;
}
