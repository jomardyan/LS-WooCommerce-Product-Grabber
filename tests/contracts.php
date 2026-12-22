<?php

use Lolisoft\ProductGrabber\Payload;
use Lolisoft\ProductGrabber\Pricing;

require __DIR__ . '/../wordpress-plugin/src/Payload.php';
require __DIR__ . '/../wordpress-plugin/src/Pricing.php';

function check( mixed $expected, mixed $actual, string $test ): void {
	if ( $expected !== $actual ) {
		throw new RuntimeException( $test . ' expected ' . var_export( $expected, true ) . ', got ' . var_export( $actual, true ) );
	}
}

check( 2500, Pricing::margin_basis_points( '25' ), 'Percentage becomes basis points' );
check( 9999, Pricing::margin_basis_points( '99.99' ), 'Largest accepted margin' );
foreach ( array( '100', '-1', '00.1', '1.001', '5,5', '25%' ) as $margin ) {
	check( null, Pricing::margin_basis_points( $margin ), 'Reject invalid margin ' . $margin );
}

foreach ( array( '', '-0.01', '1,00', '1e2', '1.00001', '10000000' ) as $cost ) {
	check( false, Pricing::valid_cost( $cost ), 'Reject invalid cost ' . $cost );
}
check( true, Pricing::valid_cost( '9999999.9999' ), 'Largest accepted cost' );
check( '133.33', Pricing::price( '100.00', 2500, 2 ), 'Target margin, two currency decimals' );
check( '133', Pricing::price( '100.00', 2500, 0 ), 'Zero currency decimals' );
check( '133.333', Pricing::price( '100.00', 2500, 3 ), 'Three currency decimals' );
check( '0.01', Pricing::price( '0.005', 0, 2 ), 'Round a half minor unit up' );
check( '0.00', Pricing::price( '0', 9999, 2 ), 'Zero cost at maximum margin' );
check( '99999999999.00', Pricing::price( '9999999.9999', 9999, 2 ), 'Upper bound stays exact' );
check( 99999, Pricing::markup_basis_points( '999.99' ), 'Largest accepted markup' );
foreach ( array( '1000', '01', '-1', '0.001', '5%' ) as $markup ) {
	check( null, Pricing::markup_basis_points( $markup ), 'Reject invalid markup ' . $markup );
}
check( '125.00', Pricing::price( '100', 2500, 2, Pricing::MARKUP ), 'Percentage markup uses cost as its base' );
check( '0.03', Pricing::price( '0.02', 2500, 2, Pricing::MARKUP ), 'Markup rounds a half cent up' );
check( '109998999.9989', Pricing::price( '9999999.9999', 99999, 4, Pricing::MARKUP ), 'Largest markup stays exact' );

foreach ( array( '96385074', '036000291452', '4006381333931', '00036000291452' ) as $gtin ) {
	check( true, Payload::valid_gtin( $gtin ), 'Accept valid GTIN ' . $gtin );
}
foreach ( array( '', '00000000', '4006381333932', '36000291452', '0360 00291452' ) as $gtin ) {
	check( false, Payload::valid_gtin( $gtin ), 'Reject invalid GTIN ' . $gtin );
}
check( '00036000291452', Payload::gtin_key( '036000291452' ), 'Preserve leading zeroes in GTIN identity' );
echo "Pricing and GTIN checks passed.\n";
