import { Hono } from 'hono';
import type { User } from '../../shared/types.ts';
import type { AppEnv, Deps } from '../context.ts';
import { ownerOnly } from '../context.ts';
import { columns } from '../auth.ts';
import { body, paramId, patchSchema, userSchema } from '../validate.ts';
import { addUser, patchUser } from '../store/users.ts';

export function userRoutes({ db }: Deps) {
  const app = new Hono<AppEnv>();
  app.get('/users', ownerOnly, async c => c.json(await db.query<User>(`SELECT ${columns} FROM users u ORDER BY u.name,u.id`)));
  app.post('/users', ownerOnly, async c => c.json(await addUser(db, await body(c, userSchema))));
  app.patch('/users/:id', ownerOnly, async c => {
    const patch = await body(c, patchSchema);
    return c.json(await db.transaction(tx => patchUser(tx, paramId(c), patch)));
  });
  return app;
}
