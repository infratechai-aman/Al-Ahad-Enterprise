import { expect, it } from 'vitest'
import { seedDemo } from '../../scripts/demo.ts'
import { openMemoryDb } from '../../server/db.ts'
import { addDays, todayIST } from '../../shared/format.ts'
import { moveDates } from '../src/demo/dates.ts'

it('moves the sample shop to a later day without changing anything else', async () => {
  const db = await openMemoryDb()
  try {
    await seedDemo(db, async () => {})
    const state = async () => (await db.query<Record<string, unknown>>(`SELECT
      (SELECT count(*) FROM invoices) AS invoices, (SELECT count(*) FROM invoices WHERE cancelled_at IS NOT NULL) AS cancelled,
      (SELECT count(*) FROM payments WHERE voided_at IS NOT NULL) AS voided, (SELECT count(due_on) FROM invoices) AS due,
      (SELECT sum(total-paid) FROM invoices)::text AS owed, (SELECT max(date) FROM invoices) AS last,
      (SELECT min(expiry_on) FROM batches) AS expiry, (SELECT max(created_at)<=now() FROM invoices) AS past`))[0]!
    const before = await state()
    expect(before).toMatchObject({ cancelled: 0, voided: 0, last: todayIST() })
    await moveDates(db, 0)
    expect(await state()).toEqual(before)
    await moveDates(db, 10)
    expect(await state()).toEqual({ ...before, last: addDays(todayIST(), 10), expiry: addDays(before.expiry as string, 10) })
  } finally { await db.close() }
})
