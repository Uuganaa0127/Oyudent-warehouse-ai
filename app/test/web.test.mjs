import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publicURL, publicAddress, searchLinks, parseDDG, inspect, shopify} from '../web.mjs';

// Offline fixtures only. Every code path that reads a page gets an injected reader.
const origin = 'https://store.example';
const path = '/products/brush-kit';
const page = origin + path;
const html = '<div class="shopify-section"></div><h1>Brush kit</h1>' +
  '<meta name="description" content="Kit with two brush tips.">' +
  '<meta property="product:price:amount" content="1.99"><meta property="product:price:currency" content="USD">';
const small = {id: 101, title: 'Small', price: 2499, sku: 'KIT-S', available: true};
const large = {id: 102, title: 'Large', price: 3400, sku: 'KIT-L', available: false};

function fixtures({variants = [small, large], currency = 'USD', prefix = '', handle = 'brush-kit', redirect = ''} = {}) {
  const base = origin + prefix;
  const pages = new Map([
    [base + path + '.js', JSON.stringify({handle, title: 'Brush kit', variants})],
    [base + '/cart.js', JSON.stringify({currency})]
  ]);
  const calls = [];
  async function read(url) {
    calls.push(url);
    if (url === base + path || url.startsWith(base + path + '?')) return {url, text: html};
    if (!pages.has(url)) throw new Error('Unexpected fixture URL ' + url);
    return {url: redirect || url, text: pages.get(url)};
  }
  return {read, calls};
}

test('Public HTTPS validation strips fragments and rejects unsupported or non-public links', () => {
  assert.equal(publicURL(' HTTPS://STORE.example:443/products/brush-kit?variant=101#photos ').href, page + '?variant=101');
  for (const link of [
    'bad url', '/products/brush-kit', 'http://store.example', 'file:///tmp/test', 'https://user:pass@store.example',
    'https://store.example:8080', 'https://127.0.0.1', 'https://[::1]', 'https://localhost',
    'https://clinic.local', 'https://clinic.internal', 'https://service.home', page + '?q=' + 'a'.repeat(2050)
  ]) assert.throws(() => publicURL(link), /HTTPS/);
});

test('Only supported public addresses pass the resolver filter', () => {
  for (const ip of ['0.0.0.0', '10.1.2.3', '100.64.1.2', '127.0.0.1', '169.254.1.2', '172.31.0.1',
    '192.168.1.1', '192.0.2.1', '198.18.0.1', '198.51.100.1', '203.0.113.1', '224.0.0.1',
    '255.255.255.255', '::1', 'invalid']) assert.equal(publicAddress(ip), false, ip);
  assert.equal(publicAddress('1.1.1.1'), true);
});

test('Search HTML parses redirect and direct links, removes duplicates, markup and non-results', () => {
  const result = parseDDG([
    '<a class="result__a" href="//duckduckgo.com/l/?uddg=' + encodeURIComponent(page + '#first') + '&amp;rut=token"><b>Brush</b> &amp; tips</a>',
    '<a href="' + page + '" class="result__a">Duplicate</a>',
    '<a href="https://store.example/kits?a=1&amp;b=2" class="link result__a">Other <em>kits</em></a>',
    '<a class="result__a" href="http://store.example/">Insecure</a>',
    '<a class="result__a" href="https://store.local/">Private</a>',
    '<a href="https://store.example/next">Navigation</a>'
  ].join('\n'));
  assert.deepEqual(result, [
    {url: page, title: 'Brush & tips'},
    {url: origin + '/kits?a=1&b=2', title: 'Other kits'}
  ]);
  assert.deepEqual(parseDDG('<p>Search unavailable</p>'), []);
  const many = Array.from({length: 12}, (_, i) => ({url: origin + '/items/' + i, title: 'a'.repeat(500)}));
  assert.equal(searchLinks(many).length, 8);
  assert.equal(searchLinks(many)[0].title.length, 180);
});

test('Product research reads one page without loading cart or variant data', async () => {
  const {read, calls} = fixtures();
  const data = await inspect(page, 'details', read);
  assert.deepEqual(calls, [page]);
  assert.equal(data.url, page);
  assert.equal(data.title, 'Brush kit');
  assert.equal(data.description, 'Kit with two brush tips.');
  assert.ok(Number.isFinite(Date.parse(data.checked)));
});

test('Shopify product watch requests the product and cart feeds, retaining exact locale', async () => {
  const {read, calls} = fixtures({prefix: '/en-ca', currency: 'CAD', variants: [{...small, title: 'Default Title'}]});
  const localized = origin + '/en-ca' + path;
  const data = await inspect(localized, 'watch', read);
  assert.deepEqual(calls, [localized, localized + '.js', origin + '/en-ca/cart.js']);
  assert.equal(data.price, 24.99);
  assert.equal(data.currency, 'CAD');
  assert.equal(data.availability, 'InStock');
  assert.equal(data.title, 'Brush kit');
  assert.equal(data.sku, small.sku);
  assert.equal(data.priceSource, 'Store variant');
});

test('Multiple variants require selection despite a generic page price', async () => {
  const data = await inspect(page + '?ref=search', 'watch', fixtures().read);
  assert.equal(data.price, null);
  assert.equal(data.currency, '');
  assert.deepEqual(data.variantLinks, [
    {title: 'Small', url: page + '?variant=101'}, {title: 'Large', url: page + '?variant=102'}
  ]);
  const mixed = await inspect(page, 'watch', fixtures({variants: [small, {...large, price: 0}]}).read);
  assert.equal(mixed.price, null);
  assert.deepEqual(mixed.variantLinks, [{title: 'Small', url: page + '?variant=101'}]);
});

test('Shopify collection URLs use the locale root for both feeds', async () => {
  const {read, calls} = fixtures({prefix: '/en-ca', currency: 'CAD'});
  const data = await shopify(origin + '/en-ca/collections/brushes' + path + '?variant=101', html, read);
  assert.deepEqual(calls, [origin + '/en-ca' + path + '.js', origin + '/en-ca/cart.js']);
  assert.equal(data.price, 24.99);
  assert.equal(data.currency, 'CAD');
});

test('Selected variant uses the exact SKU, amount, availability and currency', async () => {
  const data = await inspect(page + '?variant=102', 'watch', fixtures({currency: 'EUR'}).read);
  assert.match(data.title, /Large/);
  assert.equal(data.price, 34);
  assert.equal(data.currency, 'EUR');
  assert.equal(data.sku, 'KIT-L');
  assert.equal(data.availability, 'OutOfStock');
  assert.deepEqual(data.variantLinks, []);
});

test('Missing variants, invalid feeds or unexpected redirects cannot override selected variant checks', async () => {
  for (const options of [
    {variants: [small]}, {handle: 'other-product'}, {currency: ''}, {currency: 'ZZZ'}, {currency: ['USD']},
    {redirect: origin + '/other'},
    {variants: [{...large, price: -200}]}, {variants: [{...large, price: 12.7}]}
  ]) {
    await assert.rejects(inspect(page + '?variant=102', 'watch', fixtures(options).read), /Could not verify/);
  }
});

test('Ordinary product pages skip Shopify requests and retain structured metadata', async () => {
  const plain = html.replace('shopify-section', 'intro');
  const {read, calls} = fixtures();
  assert.equal(await shopify(page, plain, read), null);
  assert.equal(await shopify(origin + '/about', html, read), null);
  assert.deepEqual(calls, []);
  const data = await inspect(page, 'watch', async url => ({url, text: plain}));
  assert.equal(data.price, 1.99);
  assert.equal(data.currency, 'USD');
  assert.equal(data.priceSource, 'meta');
});
