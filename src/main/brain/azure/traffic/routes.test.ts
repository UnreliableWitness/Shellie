import { describe, expect, it } from 'vitest';
import { cleanRoute, foldRoutes, type AskedRoute } from './routes';

describe('cleanRoute', () => {
  it.each([
    ['GET /order/1234', 'GET /order/:id'],
    ['GET /order/1234/lines/2', 'GET /order/:id/lines/:id'],
    ['GET /order/7d3f0a52-3c1e-4c55-9d59-0f2a4f1b7c11', 'GET /order/:id'],
    ['GET /order/ORD-2026-0017', 'GET /order/:id'],
    ['GET /customer/an.peeters@example.com', 'GET /customer/:id'],
    ['GET /customer/an.peeters%40example.com', 'GET /customer/:id'],
    ['GET /customer/An%20Peeters', 'GET /customer/:id'],
    ['GET /customer/Zo%C3%AB', 'GET /customer/:id'],
    ['GET /file/9f8a7c6b5d', 'GET /file/:id'],
    ['GET /customer/A12', 'GET /customer/:id'],
    ['GET /invoice/INV-12', 'GET /invoice/:id'],
    ['GET /order-4', 'GET /:id'],
    ['GET /seat/b7', 'GET /seat/:id'],
    ['Process order-42', 'Process :id'],
    ['GET /assets/app.3f2a9c.js', 'GET /assets/:id'],
    ['GET /phone/+32470123456', 'GET /phone/:id'],
    ['GET /from/10.1.2.3', 'GET /from/:id'],
    [`GET /t/${'aB'.repeat(25)}`, 'GET /t/:id'],
    // What a query in Azure already took out, wherever it stood in the word.
    ['GET /order/ORD-:id', 'GET /order/:id'],
  ])("takes what is somebody's out of %s", (given, wanted) => {
    expect(cleanRoute(given)).toBe(wanted);
  });

  it.each([
    'GET /api/v2/orders',
    'GET /oauth2/token',
    'GET /v1.0/me',
    'GET /api/v2-beta/orders',
    'GET /v12/orders',
    'POST /users/list',
    'GET /home/index.html',
    'GET Orders/Get [id]',
    'GET /orders/{orderId}/lines',
    'ProcessOrder',
    'GET /api/customers/orders/details/overview/summary/print',
    'orders.created process',
    'POST /',
    'GET /.well-known/openid-configuration',
  ])('leaves %s as it is', (name) => {
    expect(cleanRoute(name)).toBe(name);
  });

  it('cuts what stands behind the path, and the address in front of it', () => {
    expect(cleanRoute('GET /search?q=an+peeters')).toBe('GET /search');
    expect(cleanRoute('GET /cart;jsessionid=8A7F')).toBe('GET /cart');
    expect(cleanRoute('GET /page#an')).toBe('GET /page');
    expect(cleanRoute('GET https://shop.example.com/cart?x=1')).toBe(
      'GET /cart',
    );
  });

  it('gives nothing for an empty name or one it cannot make safe', () => {
    expect(cleanRoute('')).toBeNull();
    expect(cleanRoute('   ')).toBeNull();
    expect(cleanRoute('password = hunter2 abc')).toBeNull();
    expect(cleanRoute(`GET /${'a/'.repeat(40)}`)).toBeNull();
  });

  it('gives the same again for what it gave', () => {
    for (const n of ['GET /order/:id/lines/:id', 'GET /customer/:value'])
      expect(cleanRoute(n)).toBe(n);
  });
});

describe('foldRoutes', () => {
  const route = (name: string, often: boolean): AskedRoute => ({ name, often });
  const people = (n: number, often = false) =>
    Array.from({ length: n }, (_, i) =>
      route(
        `GET /customer/${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${'xyz'[Math.floor(i / 26)]}/orders`,
        often,
      ),
    );

  it('makes a place with many values :value, also the values asked often', () => {
    const asked = [
      ...people(25),
      route('GET /customer/jan-peeters/orders', true),
    ];
    const folded = foldRoutes(asked, []);
    expect(new Set(folded.values())).toEqual(
      new Set(['GET /customer/:value/orders']),
    );
  });

  it('leaves a place with few values', () => {
    const asked = [route('GET /shop/cart', true), route('GET /shop/pay', true)];
    expect([...foldRoutes(asked, []).values()]).toEqual([
      'GET /shop/cart',
      'GET /shop/pay',
    ]);
  });

  it('leaves the routes of an api with many, when most are used often', () => {
    expect([...foldRoutes(people(30, true), []).values()]).toEqual(
      people(30, true).map((r) => r.name),
    );
    // So many that they are values after all.
    expect(new Set(foldRoutes(people(70, true), []).values()).size).toBe(1);
  });

  it('counts a place per method and per way that leads to it, and folds a later place too', () => {
    const asked = [
      ...people(25),
      ...Array.from({ length: 25 }, (_, i) =>
        route(
          `GET /customer/anna/orders/${'abcdefghijklmnopqrstuvwxyz'[i]}q`,
          false,
        ),
      ),
      route('POST /customer/new', true),
    ];
    const folded = foldRoutes(asked, []);
    expect(folded.get('GET /customer/anna/orders/aq')).toBe(
      'GET /customer/:value/orders/:value',
    );
    expect(folded.get('POST /customer/new')).toBe('POST /customer/new');
  });

  it('gives a name to the :value the brain already has, however few came today', () => {
    const folded = foldRoutes(
      [route('GET /customer/jan-peeters/orders', true)],
      ['GET /customer/:value/orders', 'GET /cart'],
    );
    expect(folded.get('GET /customer/jan-peeters/orders')).toBe(
      'GET /customer/:value/orders',
    );
  });

  it('leaves names the framework gives with the place already open', () => {
    const asked = Array.from({ length: 30 }, (_, i) =>
      route(
        `GET C${'abcdefghijklmnopqrstuvwxyzabcd'[i]}${i > 25 ? 'x' : ''}/Get [id]`,
        false,
      ),
    );
    expect([...foldRoutes(asked, []).values()]).toEqual(
      asked.map((r) => r.name),
    );
  });
});
