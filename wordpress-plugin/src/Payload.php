<?php

namespace Lolisoft\ProductGrabber;

final class Payload {
	public const MAX_BATCH = 20;
	public const MAX_BODY = 1_048_576;
	private const IDENTITY_PARAMETERS = array( 'id', 'product', 'productid', 'product_id', 'pid', 'item', 'itemid', 'item_id', 'sku', 'variant', 'variation' );
	private const DESCRIPTION_TAGS = array(
		'p' => array(), 'br' => array(), 'strong' => array(), 'b' => array(),
		'em' => array(), 'i' => array(), 'ul' => array(), 'ol' => array(),
		'li' => array(), 'blockquote' => array(), 'h2' => array(), 'h3' => array(),
	);

	public static function product( mixed $raw ): array|\WP_Error {
		if ( ! is_array( $raw ) || ( $raw['schemaVersion'] ?? null ) !== 1 ) {
			return self::error( __( 'Product schema version 1 is required.', 'ls-woocommerce-product-grabber' ) );
		}
		$url = self::url( $raw['sourceUrl'] ?? null );
		$title = self::text( $raw['title'] ?? null, 200 );
		if ( ! $url || null === $title || '' === $title ) {
			return self::error( __( 'Enter a product title and a valid HTTPS supplier URL.', 'ls-woocommerce-product-grabber' ) );
		}

		$product = self::commercial( $raw );
		if ( is_wp_error( $product ) ) {
			return $product;
		}
		$product['title'] = $title;
		$product['sourceUrl'] = $url;
		if ( array_key_exists( 'inStock', $raw ) ) {
			if ( ! is_bool( $raw['inStock'] ) ) {
				return self::error( __( 'Stock availability must be true or false.', 'ls-woocommerce-product-grabber' ) );
			}
			$product['inStock'] = $raw['inStock'];
		}

		$description = $raw['description'] ?? '';
		if ( ! is_string( $description ) || mb_strlen( $description ) > 12_000 ) {
			return self::error( __( 'Description exceeds the allowed length.', 'ls-woocommerce-product-grabber' ) );
		}
		$product['description'] = wp_kses( $description, self::DESCRIPTION_TAGS );
		// Earlier v1 clients only sent descriptions that the merchant approved.
		if ( array_key_exists( 'descriptionAuthorized', $raw ) ) {
			if ( ! is_bool( $raw['descriptionAuthorized'] ) || ( ! $raw['descriptionAuthorized'] && '' !== $description ) ) {
				return self::error( __( 'Approve reuse of the description or omit it from the import.', 'ls-woocommerce-product-grabber' ) );
			}
			$product['descriptionAuthorized'] = $raw['descriptionAuthorized'] && '' !== $product['description'];
		}

		$images = $raw['images'] ?? array();
		if ( ! is_array( $images ) || ! array_is_list( $images ) || count( $images ) > 8 ) {
			return self::error( __( 'Include no more than eight product images.', 'ls-woocommerce-product-grabber' ) );
		}
		$product['images'] = array();
		foreach ( $images as $media ) {
			if ( ! is_array( $media ) || ! is_bool( $media['authorized'] ?? null ) ) {
				return self::error( __( 'Each image requires an authorization choice.', 'ls-woocommerce-product-grabber' ) );
			}
			if ( ! $media['authorized'] ) {
				continue;
			}
			$asset = self::url( $media['url'] ?? null, true );
			$alt = self::text( $media['alt'] ?? '', 200 );
			if ( ! $asset || null === $alt ) {
				return self::error( __( 'Selected images need valid HTTPS URLs without query strings.', 'ls-woocommerce-product-grabber' ) );
			}
			$product['images'][ $asset ] = array( 'url' => $asset, 'alt' => $alt );
		}
		$variants = $raw['variants'] ?? array();
		if ( ! is_array( $variants ) || ! array_is_list( $variants ) || count( $variants ) > 50 ) {
			return self::error( __( 'Include no more than 50 explicit variations.', 'ls-woocommerce-product-grabber' ) );
		}
		$product['variants'] = array();
		$combinations = array();
		$gtins = empty( $product['gtin'] ) ? array() : array( self::gtin_key( $product['gtin'] ) );
		$skus = isset( $product['merchantSku'] ) ? array( mb_strtolower( $product['merchantSku'] ) ) : array();
		$names = null;
		foreach ( $variants as $raw_variant ) {
			$variant = self::variant( $raw_variant );
			if ( is_wp_error( $variant ) ) {
				return $variant;
			}
			if ( isset( $variant['merchantSku'] ) ) {
				$sku = mb_strtolower( $variant['merchantSku'] );
				if ( in_array( $sku, $skus, true ) ) {
					return self::error( __( 'Give each product and variation a distinct WooCommerce SKU.', 'ls-woocommerce-product-grabber' ) );
				}
				$skus[] = $sku;
			}
			if ( isset( $raw_variant['imageUrl'] ) ) {
				$image = self::url( $raw_variant['imageUrl'], true );
				if ( ! $image || ! isset( $product['images'][ $image ] ) ) {
					return self::error( __( 'Choose an authorized product image for the variation.', 'ls-woocommerce-product-grabber' ) );
				}
				$variant['imageUrl'] = $image;
			}
			$options = $variant['options'];
			$names ??= array_keys( $options );
			$combination = wp_json_encode( array_map( fn ( string $value ): string => mb_strtolower( $value ), $options ) );
			$gtin = ! empty( $variant['gtin'] ) ? self::gtin_key( $variant['gtin'] ) : null;
			if ( $names !== array_keys( $options ) || isset( $combinations[ $combination ] ) || ( $gtin && in_array( $gtin, $gtins, true ) ) ) {
				return self::error( __( 'Variation options must be consistent and combinations and GTINs must be unique.', 'ls-woocommerce-product-grabber' ) );
			}
			$combinations[ $combination ] = true;
			$gtins[] = $gtin;
			$product['variants'][] = $variant;
		}
		$product['images'] = array_values( $product['images'] );
		$captured_at = $raw['capturedAt'] ?? null;
		if ( is_string( $captured_at ) && preg_match( '/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/D', $captured_at ) ) {
			$product['capturedAt'] = $captured_at;
		}
		return $product;
	}

	private static function variant( mixed $raw ): array|\WP_Error {
		$options = is_array( $raw ) ? ( $raw['options'] ?? null ) : null;
		if ( ! is_array( $options ) || ! $options || count( $options ) > 8 ) {
			return self::error( __( 'Each variation needs one to eight explicit options.', 'ls-woocommerce-product-grabber' ) );
		}
		$variant = self::commercial( $raw );
		if ( is_wp_error( $variant ) ) {
			return $variant;
		}
		$variant['options'] = array();
		$slugs = array();
		foreach ( $options as $name => $raw_value ) {
			$attribute = self::text( $name, 100 );
			$value = self::text( $raw_value, 100 );
			$slug = $attribute ? sanitize_title( $attribute ) : '';
			if ( '' === $slug || null === $value || '' === $value || str_contains( $value, '|' ) || isset( $slugs[ $slug ] ) ) {
				return self::error( __( 'Use distinct variation attribute names and nonempty values.', 'ls-woocommerce-product-grabber' ) );
			}
			$slugs[ $slug ] = true;
			$variant['options'][ $attribute ] = $value;
		}
		ksort( $variant['options'] );
		if ( isset( $raw['inStock'] ) ) {
			if ( ! is_bool( $raw['inStock'] ) ) {
				return self::error( __( 'Variation stock availability must be true or false.', 'ls-woocommerce-product-grabber' ) );
			}
			$variant['inStock'] = $raw['inStock'];
		}
		return $variant;
	}

	private static function commercial( array $raw ): array|\WP_Error {
		$entry = array();
		if ( array_key_exists( 'merchantSku', $raw ) ) {
			$merchant_sku = self::text( $raw['merchantSku'], 100 );
			if ( null === $merchant_sku || '' === $merchant_sku || $merchant_sku !== $raw['merchantSku'] ) {
				return self::error( __( 'Enter a plain WooCommerce SKU of up to 100 characters.', 'ls-woocommerce-product-grabber' ) );
			}
			$entry['merchantSku'] = $merchant_sku;
		}
		$sku = self::text( $raw['sku'] ?? '', 100 );
		$gtin = $raw['gtin'] ?? '';
		$cost = $raw['cost'] ?? '';
		$currency = $raw['currency'] ?? '';
		if ( null === $sku ) {
			return self::error( __( 'Source SKU exceeds the allowed length.', 'ls-woocommerce-product-grabber' ) );
		}
		if ( ! is_string( $gtin ) || ( '' !== $gtin && ! self::valid_gtin( $gtin ) ) ) {
			return self::error( __( 'Provide a GTIN with a valid check digit.', 'ls-woocommerce-product-grabber' ) );
		}
		if ( ! is_string( $cost ) || ( '' !== $cost && ! Pricing::valid_cost( $cost ) ) ) {
			return self::error( __( 'Cost must be a nonnegative decimal with up to four decimal places.', 'ls-woocommerce-product-grabber' ) );
		}
		if ( ! is_string( $currency ) || ( '' !== $currency && ! preg_match( '/^[A-Z]{3}$/D', $currency ) ) ) {
			return self::error( __( 'Currency must be a three-letter uppercase code.', 'ls-woocommerce-product-grabber' ) );
		}
		if ( '' !== $cost && '' === $currency ) {
			return self::error( __( 'A supplier cost requires a currency.', 'ls-woocommerce-product-grabber' ) );
		}
		foreach ( compact( 'sku', 'gtin', 'cost', 'currency' ) as $key => $value ) {
			if ( '' !== $value ) {
				$entry[ $key ] = $value;
			}
		}
		return $entry;
	}

	public static function valid_gtin( string $value ): bool {
		if ( ! preg_match( '/^(?:[0-9]{8}|[0-9]{12,14})$/D', $value ) || ! ltrim( $value, '0' ) ) {
			return false;
		}
		$sum = 0;
		$length = strlen( $value );
		for ( $offset = 1; $offset < $length; ++$offset ) {
			$sum += (int) $value[ $length - $offset - 1 ] * ( $offset % 2 ? 3 : 1 );
		}
		return ( 10 - ( $sum % 10 ) ) % 10 === (int) $value[ $length - 1 ];
	}

	public static function gtin_key( string $value ): string {
		return str_pad( $value, 14, '0', STR_PAD_LEFT );
	}

	public static function url( mixed $value, bool $is_media = false ): ?string {
		if ( ! is_string( $value ) || strlen( $value ) > 2048 || str_contains( $value, '\\' ) || ! filter_var( $value, FILTER_VALIDATE_URL ) ) {
			return null;
		}
		$parts = wp_parse_url( $value );
		if ( 'https' !== strtolower( $parts['scheme'] ?? '' ) || empty( $parts['host'] ) || isset( $parts['user'] ) || isset( $parts['pass'] ) ) {
			return null;
		}
		$host = strtolower( $parts['host'] );
		if ( $is_media && ( isset( $parts['query'] ) || isset( $parts['port'] ) || ! Media::valid_host( $host ) ) ) {
			return null;
		}

		$path = $parts['path'] ?? '/';
		$port = isset( $parts['port'] ) && 443 !== $parts['port'] ? ':' . $parts['port'] : '';
		$parameters = array();
		foreach ( explode( '&', $parts['query'] ?? '' ) as $pair ) {
			$parts_of_pair = explode( '=', $pair, 2 );
			$key = strtolower( urldecode( $parts_of_pair[0] ) );
			$value = urldecode( $parts_of_pair[1] ?? '' );
			if ( in_array( $key, self::IDENTITY_PARAMETERS, true ) && preg_match( '/^[\p{L}\p{N}_.~-]{1,80}$/uD', $value ) ) {
				$parameters[ $key ][] = rawurlencode( $value );
			}
		}
		ksort( $parameters );
		$query = array();
		foreach ( $parameters as $key => $values ) {
			foreach ( $values as $value ) {
				$query[] = $key . '=' . $value;
			}
		}
		return 'https://' . $host . $port . $path . ( $query ? '?' . implode( '&', $query ) : '' );
	}

	private static function text( mixed $value, int $length ): ?string {
		return is_string( $value ) && mb_strlen( $value ) <= $length ? sanitize_text_field( $value ) : null;
	}

	private static function error( string $text ): \WP_Error {
		return new \WP_Error( 'ls_grabber_invalid_product', $text );
	}
}
