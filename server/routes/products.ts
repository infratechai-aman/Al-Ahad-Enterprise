import { Hono } from 'hono';
import type { AppEnv, Deps } from '../context.ts';
import { currentUser, ownerOnly } from '../context.ts';
import { adjust, getProduct, listProducts, productDetail, receiveBatch, saveProduct } from '../store/products.ts';
import { adjustSchema, archiveSchema, batchSchema, body, paramId, parse, productSchema, searchSchema } from '../validate.ts';

export function productRoutes({ db }: Deps) {
  const app = new Hono<AppEnv>();
  app.get('/products', async c => c.json(await listProducts(db,currentUser(c).role,parse(searchSchema,c.req.query()))));
  app.get('/products/:id', async c => c.json(await productDetail(db,paramId(c),currentUser(c).role)));
  for (const method of ['POST', 'PUT']) {
    app.on(method, method === 'POST' ? '/products' : '/products/:id', async c => {
      const input = await body(c,productSchema);
      return c.json(await db.transaction(async tx => {
        const id = await saveProduct(tx,input,method === 'PUT' ? paramId(c) : undefined);
        return getProduct(tx,id,currentUser(c).role);
      }));
    });
  }
  app.post('/products/:id/archive', ownerOnly, async c => {
    const id = paramId(c);
    const { archived } = await body(c,archiveSchema);
    return c.json(await db.transaction(async tx => {
      await tx.query('UPDATE products SET archived=$2 WHERE id=$1',[id,archived]);
      return getProduct(tx,id,currentUser(c).role);
    }));
  });
  app.post('/products/:id/batches', async c => {
    const id = paramId(c);
    const input = await body(c,batchSchema);
    const user = currentUser(c);
    return c.json(await db.transaction(async tx => {
      await receiveBatch(tx,id,input,user.id);
      return productDetail(tx,id,user.role);
    }));
  });
  app.post('/products/:id/adjust', ownerOnly, async c => {
    const id = paramId(c);
    const input = await body(c,adjustSchema);
    const user = currentUser(c);
    return c.json(await db.transaction(async tx => {
      await adjust(tx,id,input,user.id);
      return productDetail(tx,id,user.role);
    }));
  });
  return app;
}
