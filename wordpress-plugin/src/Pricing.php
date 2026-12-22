<?php

namespace Lolisoft\ProductGrabber;

final class Pricing {
	public const RULE = 'gross-margin-v1';
	public const MARKUP = 'percentage-markup-v1';

	public static function markup_basis_points( string $markup ): ?int {
		return preg_match( '/^(?:0|[1-9][0-9]{0,2})(?:\.[0-9]{1,2})?$/D', $markup )
			? self::scaled_integer( $markup, 2 )
			: null;
	}

	public static function margin_basis_points( string $margin ): ?int {
		return preg_match( '/^(?:0|[1-9][0-9]?)(?:\.[0-9]{1,2})?$/D', $margin )
			? self::scaled_integer( $margin, 2 )
			: null;
	}

	public static function valid_cost( string $cost ): bool {
		return (bool) preg_match( '/^(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,4})?$/D', $cost );
	}

	public static function price( string $cost, int $rate, int $decimals, string $rule = self::RULE ): string {
		$scaled = self::scaled_integer( $cost, 4 );
		if ( self::MARKUP === $rule ) {
			// Cost and multiplier each carry four decimal places. Round only once.
			$numerator = $scaled * ( 10_000 + $rate );
			$denominator = 10 ** ( 8 - $decimals );
		} else {
			$denominator = 10_000 - $rate;
			$numerator = $scaled * ( 10 ** $decimals );
		}

		// Round half up in integer minor units.
		$minor = intdiv( $numerator + intdiv( $denominator, 2 ), $denominator );
		$digits = str_pad( (string) $minor, $decimals + 1, '0', STR_PAD_LEFT );

		return $decimals
			? substr( $digits, 0, -$decimals ) . '.' . substr( $digits, -$decimals )
			: $digits;
	}

	private static function scaled_integer( string $value, int $scale ): int {
		$parts = explode( '.', $value, 2 );
		return (int) ( $parts[0] . str_pad( $parts[1] ?? '', $scale, '0' ) );
	}
}
