import type { Id, User, UserInput, UserPatch } from '../../shared/types.ts';
import type { Tx } from '../context.ts';
import { HttpError } from '../context.ts';
import { columns, hashPassword } from '../auth.ts';
import { found } from '../validate.ts';
import { defaultBusiness, setBusiness } from './settings.ts';

export async function addUser(tx: Tx, input: UserInput): Promise<User> {
  const hash = await hashPassword(input.password);
  return (await tx.query<User>(`INSERT INTO users AS u(name,username,password_hash,role)
    VALUES ($1,$2,$3,$4) RETURNING ${columns}`, [input.name,input.username,hash,input.role]))[0]!;
}

export async function setup(tx: Tx, input: UserInput, businessName: string) {
  await tx.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
  if ((await tx.query('SELECT 1 FROM users LIMIT 1')).length)
    throw new HttpError(409, 'already_setup', 'Setup is complete. Sign in instead.');
  const user = await addUser(tx, input);
  await setBusiness(tx, defaultBusiness(businessName));
  return user;
}

export async function patchUser(tx: Tx, id: Id, patch: UserPatch) {
  const hash = patch.password ? await hashPassword(patch.password) : null;
  const users = await tx.query<User>(`SELECT ${columns} FROM users u ORDER BY id FOR UPDATE`);
  const target = found(users.find(u => u.id === id), 'User');
  if (target.active && target.role === 'owner' && (patch.active === false || patch.role === 'staff') &&
      !users.some(u => u.id !== id && u.active && u.role === 'owner')) {
    throw new HttpError(409, 'last_owner', 'Keep at least one active owner.');
  }
  const [updated] = await tx.query<User>(`UPDATE users AS u SET name=coalesce($2,name), role=coalesce($3,role),
    active=coalesce($4,active), password_hash=coalesce($5,password_hash) WHERE id=$1 RETURNING ${columns}`,
    [id, patch.name ?? null, patch.role ?? null, patch.active ?? null, hash]);
  if (hash || patch.active === false || patch.role !== undefined && patch.role !== target.role)
    await tx.query('DELETE FROM sessions WHERE user_id=$1', [id]);
  return updated!;
}
