import type { Db } from '../../../server/context.ts'

/** The sample sales end on the day the demo was built. Moves every date forward so that they end today. */
export async function moveDates(db: Db, days: number) {
  if (days <= 0) return
  const dated = await db.query<{ table: string; column: string; date: boolean }>(`SELECT table_name AS table, column_name AS column,
    data_type='date' AS date FROM information_schema.columns
    WHERE table_schema='public' AND data_type IN ('date','timestamp with time zone')`)
  await db.transaction(async tx => {
    for (const table of new Set(dated.map(d => d.table))) {
      // An empty date means "not cancelled" or "no expiry" and has to stay empty; least() alone would fill it in.
      const changes = dated.filter(d => d.table === table).map(({ column, date }) => date ? `${column}=${column}+${days}`
        : `${column}=CASE WHEN ${column} IS NOT NULL THEN least(${column}+interval '${days} days',now()) END`)
      await tx.query(`UPDATE ${table} SET ${changes.join(',')}`)
    }
  })
}
