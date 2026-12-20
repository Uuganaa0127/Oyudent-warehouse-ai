import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extractProduct, plainText} from '../extract.mjs';

const read = html => extractProduct(html, 'https://store.example/catalog/brush');
const ld = obj => '<script TYPE="application/ld+json; charset=utf-8">' + JSON.stringify(obj) + '</script>';
const product = offers => ld({'@type': 'Product', name: 'Brush', offers});
const usd = {price: '5.95', priceCurrency: 'USD'};
const meta = '<meta content="5.95" property="product:price:amount"><meta property="product:price:currency" content="USD">';
function noPrice(s) {
  const result = read(s);
  assert.equal(result.price, null);
  assert.equal(result.currency, '');
  assert.equal(result.priceSource, '');
}

test('JSON-LD graph resolves offer and brand references, preserves SKU, strips HTML and scripts', () => {
  const result = read(ld({'@graph': [
    {'@id': '#item', '@type': ['https://schema.org/Product'], name: 'Brush &amp; Case', sku: '08291',
      brand: {'@id': '#brand'}, offers: {'@id': '#offer'}, description: '<p>1 &times; 20&#xA0;mm</p><b>white</b>'},
    {'@id': '#brand', name: 'Fresh&reg;', '@type': 'Brand'},
    {'@id': '#offer', '@type': 'Offer', price: 29.95, priceCurrency: 'usd', availability: 'https://schema.org/InStock'}
  ]}));
  assert.deepEqual(result, {title: 'Brush & Case', description: '1 × 20 mm white', sku: '08291', brand: 'Fresh®',
    price: 29.95, currency: 'USD', priceSource: 'JSON-LD', availability: 'InStock'});
});

test('Meta fallback accepts reversed attributes, quoted delimiters and localized amounts', () => {
  const result = read('<meta property="og:title" content="Angle > 120&deg;"><meta name=description content="Set &amp; stand">' +
    '<meta property="product:price:currency" content="EUR"/><meta content="1.299,90 €" property=product:price:amount>' +
    '<meta property="product:availability" content="out of stock">');
  assert.equal(result.title, 'Angle > 120°');
  assert.equal(result.description, 'Set & stand');
  assert.equal(result.price, 1299.90);
  assert.equal(result.currency, 'EUR');
  assert.equal(result.priceSource, 'meta');
  assert.equal(result.availability, 'OutOfStock');
});

test('Microdata supports visible content, link availability, escaped numeric symbols and MNT', () => {
  const result = read('<h1>Багц</h1><div itemtype="https://schema.org/Product"><span itemprop="price">125&nbsp;000 &#8366;</span>' +
    '<meta itemprop="priceCurrency" content="MNT"><link itemprop="availability" href="https://schema.org/PreOrder">' +
    '<div class="product-description"><p>Тайлбар</p><p>5 <strong>хошуу</strong></p></div></div>');
  assert.equal(result.title, 'Багц');
  assert.equal(result.description, 'Тайлбар 5 хошуу');
  assert.equal(result.price, 125000);
  assert.equal(result.priceSource, 'microdata');
  assert.equal(result.availability, 'PreOrder');
});

test('Aggregate or repeated prices are accepted only when unambiguous', () => {
  assert.equal(read(product([{...usd}, {...usd}]) + meta).price, 5.95);
  assert.equal(read(product({'@type': 'AggregateOffer', lowPrice: '45', highPrice: 45, priceCurrency: 'USD'})).price, 45);
  assert.equal(read(product({priceSpecification: usd})).price, 5.95);
  noPrice(product([usd, {...usd, price: 7}]));
  noPrice(product({...usd, lowPrice: 4, highPrice: 6}) + meta);
  noPrice(product({...usd, lowPrice: 5.95}) + meta);
  noPrice(product(usd) + meta.replace('5.95', '6.95'));
  noPrice(product(usd) + meta.replace('USD', 'CAD'));
  noPrice(product(usd) + product(usd) + meta);
  noPrice(ld({'@type':'ProductGroup', name: 'Variants'}) + meta);
  noPrice('<section itemtype="https://schema.org/Product"></section>'.repeat(2) + meta);
});

test('Reject missing or unknown currency, malformed amounts, ranges and inferred body prices', () => {
  noPrice(product({price: '$5.95'}));
  noPrice(product({...usd, priceCurrency: 'ZZZ'}));
  for (const price of ['5.95–7.00', '$5 to $7', '£5.95', '-1', 0, '1e10', 'NaN', 4.019, [], {}, false, '', 'USD']) {
    noPrice(product({...usd, price}));
  }
  noPrice('<h1>Kit</h1><p>Only $45.00 USD today!</p>');
});

test('Ignore comments, scripts and invalid JSON, accept a visible paragraph', () => {
  const result = read('<script type="application/ld+json">not valid</script><script>' + meta + '</script>' +
    '<style>secret</style><!--' + meta + '--><h1>A &lt; B</h1><p>A useful <b>description</b> of the product today.</p>');
  assert.equal(result.title, 'A < B');
  assert.equal(result.description, 'A useful description of the product today.');
  assert.equal(result.price, null);
  assert.equal(plainText('<style>x</style><p>Hello&nbsp; &amp; </p>world! &#99999999;'), 'Hello & world! �');
  assert.equal(plainText(undefined), '');
});

test('Self-referencing and ambiguous JSON-LD graphs do not recurse indefinitely', () => {
  noPrice(ld({'@type':'Product', '@id':'#same', offers:{'@id':'#same'}, ...usd}));
  noPrice(ld([{'@id':'#same', name:'A'}, {'@id':'#same', name:'B'}, {'@type':'Product', offers:usd}]));
});
