import assert from 'node:assert/strict';
import test from 'node:test';
import { importProduct, optionSignature, validCost, validGtin, validMargin, validMarkup } from '../dist/shared/product.js';
import { draftLink, hostPattern, httpsUrl, sourceLabel, storeBase } from '../dist/shared/urls.js';

test('validates GS1 check digits and preserves leading zeros in a barcode', () => {
  assert.equal(validGtin('00012345600012'), true);
  assert.equal(validGtin('4006381333931'), true);
  assert.equal(validGtin('4006381333932'), false);
  assert.equal(validGtin('00000000'), false);
  assert.equal(validGtin('40063813AB931'), false);
});

test('accepts normalized decimal prices and supported margin bounds', () => {
  assert.equal(validCost('9999999.9999'), true);
  assert.equal(validCost('1e2'), false);
  assert.equal(validCost('1.23456'), false);
  assert.equal(validMargin('0'), true);
  assert.equal(validMargin('99.99'), true);
  assert.equal(validMargin('100'), false);
  assert.equal(validMargin('-1'), false);
  assert.equal(validMarkup('999.99'), true);
  for (const value of ['1000', '01', '-1', '0.001', '5%']) assert.equal(validMarkup(value), false);
});

test('filters descriptions and images that the merchant has not authorized', () => {
  const product = {
    schemaVersion: 1,
    title: 'Desk lamp',
    sourceUrl: 'https://supplier.example/lamp',
    description: 'Supplier product description.',
    images: [
      { url: 'https://supplier.example/lamp.jpg', authorized: false },
      { url: 'https://supplier.example/lamp-angle.jpg', authorized: true },
    ],
  };
  const draft = importProduct(product, false);
  assert.equal(draft.description, undefined);
  assert.equal(draft.descriptionAuthorized, undefined);
  assert.equal(importProduct(product, true).descriptionAuthorized, true);
  assert.deepEqual(draft.images, [product.images[1]]);
  assert.equal(importProduct(product, true).description, product.description);
  assert.equal(product.images.length, 2);
});

test('keeps only selected variations and authorized image associations without losing the capture', () => {
  const images = ['green', 'blue', 'red'].map((name, index) => ({ url: 'https://supplier.example/' + name + '.jpg', authorized: index === 0 }));
  const variants = images.map(({ url }, index) => ({ options: { Color: String(index) }, imageUrl: url }));
  const product = { title: 'Lamp', images, variants };
  const selection = importProduct(product, false, [1]);
  assert.deepEqual(selection.variants, [variants[0], { options: { Color: '2' } }]);
  assert.equal(importProduct(product, false).variants.length, 3);
  assert.equal(product.variants[2].imageUrl, images[2].url);
});

test('recognizes identical option combinations independent of case and field order', () => {
  assert.equal(
    optionSignature({ options: { Color: 'Moss', Size: 'Medium' } }),
    optionSignature({ options: { size: 'medium', color: 'moss' } }),
  );
});

test('binds permissions to a hostname and draft links to the HTTPS destination origin', () => {
  assert.equal(sourceLabel('https://supplier.example:8443/product?sku=001&session=private#detail'), 'supplier.example:8443/product?sku=001');
  assert.equal(storeBase('https://shop.example/wordpress/'), 'https://shop.example/wordpress');
  assert.equal(hostPattern(httpsUrl('https://shop.example/wordpress/')), 'https://shop.example/*');
  assert.throws(() => storeBase('https://shop.example/?token=1'));
  assert.throws(() => httpsUrl('https://user:password@shop.example/'));
  assert.equal(draftLink('https://shop.example/wordpress/wp-admin/post.php?post=42', 'https://shop.example/wordpress'), 'https://shop.example/wordpress/wp-admin/post.php?post=42');
  assert.equal(draftLink('https://foreign.example/wp-admin/', 'https://shop.example'), undefined);
  assert.equal(draftLink('http://shop.example/wp-admin/', 'https://shop.example'), undefined);
});
