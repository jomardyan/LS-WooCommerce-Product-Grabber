<?php

namespace Lolisoft\ProductGrabber;

final class Catalog {
	public static function pricing_context(): string {
		return implode( ':', array( Pricing::RULE, get_woocommerce_currency(), wc_get_price_decimals(), (int) wc_prices_include_tax() ) );
	}

	public static function inspect( array $product, int $margin ): array {
		$currency = get_woocommerce_currency();
		$decimals = wc_get_price_decimals();
		$errors = array();
		$warnings = array();
		$result = array( 'status' => 'ready', 'currency' => $currency );
		$entries = array( $product, ...$product['variants'] );
		$prices = array();

		foreach ( $entries as $index => $entry ) {
			$prices[ $index ] = null;
			if ( ! isset( $entry['cost'] ) ) {
				continue;
			}
			if ( $currency !== ( $entry['currency'] ?? '' ) ) {
				$errors[] = __( 'A supplier cost has a missing currency or uses a currency different from the store.', 'ls-woocommerce-product-grabber' );
			} elseif ( $decimals < 0 || $decimals > 4 || PHP_INT_SIZE < 8 ) {
				$errors[] = __( 'Pricing requires a 64-bit server and zero to four WooCommerce price decimals.', 'ls-woocommerce-product-grabber' );
			} elseif ( wc_prices_include_tax() ) {
				$errors[] = __( 'Automatic pricing requires WooCommerce prices entered exclusive of tax. Clear the captured cost to create an unpriced draft.', 'ls-woocommerce-product-grabber' );
			} else {
				$prices[ $index ] = Pricing::price( $entry['cost'], $margin, $decimals );
			}
		}

		$result['variants'] = array();
		if ( $product['variants'] ) {
			foreach ( array_slice( $prices, 1 ) as $price ) {
				$result['variants'][] = null === $price ? new \stdClass() : array( 'price' => $price );
			}
			if ( in_array( null, array_slice( $prices, 1 ), true ) ) {
				$warnings[] = __( 'At least one variation has no selling price.', 'ls-woocommerce-product-grabber' );
			}
		} elseif ( null !== $prices[0] ) {
			$result['price'] = $prices[0];
		} else {
			$warnings[] = __( 'This draft will have no selling price.', 'ls-woocommerce-product-grabber' );
		}

		foreach ( $product['images'] as $image ) {
			if ( ! Media::approve( $image['url'] ) ) {
				$warnings[] = __( 'At least one selected image host is absent from the store’s approved media hosts.', 'ls-woocommerce-product-grabber' );
				break;
			}
		}
		if ( $product['images'] && ! current_user_can( 'upload_files' ) ) {
			$warnings[] = __( 'This store account cannot upload selected images.', 'ls-woocommerce-product-grabber' );
		}

		$duplicate = self::find_duplicate( $product );
		if ( $duplicate ) {
			$result['status'] = 'duplicate';
			if ( current_user_can( 'edit_post', $duplicate ) ) {
				$result['duplicateId'] = $duplicate;
			}
		} elseif ( $errors ) {
			$result['status'] = 'invalid';
			$result['errors'] = array_values( array_unique( $errors ) );
		}
		if ( $warnings ) {
			$result['warnings'] = $warnings;
		}
		return $result;
	}

	public static function identities( array $product ): array {
		$host = wp_parse_url( $product['sourceUrl'], PHP_URL_HOST );
		$keys = array( hash( 'sha256', 'url|' . $product['sourceUrl'] ) );
		foreach ( array( $product, ...$product['variants'] ) as $entry ) {
			if ( ! empty( $entry['sku'] ) ) {
				$keys[] = hash( 'sha256', 'sku|' . $host . '|' . mb_strtolower( $entry['sku'] ) );
			}
			if ( ! empty( $entry['gtin'] ) ) {
				$keys[] = hash( 'sha256', 'gtin|' . Payload::gtin_key( $entry['gtin'] ) );
			}
		}
		return array_values( array_unique( $keys ) );
	}

	private static function find_duplicate( array $product ): int {
		$existing = get_posts(
			array(
				'post_type' => 'product',
				'post_status' => array_values( get_post_stati() ),
				'fields' => 'ids',
				'numberposts' => 1,
				'meta_query' => array( array( 'key' => '_ls_grabber_identity', 'value' => self::identities( $product ), 'compare' => 'IN' ) ),
			)
		);
		if ( $existing ) {
			return (int) $existing[0];
		}

		foreach ( array( $product, ...$product['variants'] ) as $entry ) {
			if ( empty( $entry['gtin'] ) ) {
				continue;
			}
			$key = ltrim( $entry['gtin'], '0' );
			foreach ( array( 8, 12, 13, 14 ) as $length ) {
				if ( strlen( $key ) > $length ) {
					continue;
				}
				$id = wc_get_product_id_by_global_unique_id( str_pad( $key, $length, '0', STR_PAD_LEFT ) );
				if ( $id ) {
					return 'product_variation' === get_post_type( $id ) ? wp_get_post_parent_id( $id ) : $id;
				}
			}
		}
		return 0;
	}

	public static function create( array $source, int $margin, string $operation, array $approved_prices ): array {
		$slug = 'ls-grabber-' . $operation;
		$id = self::post_id( $slug, 'product' );
		$preview = self::inspect( $source, $margin );
		if ( ! $id && 'duplicate' === $preview['status'] ) {
			$result = array( 'status' => 'duplicate' );
			if ( isset( $preview['duplicateId'] ) ) {
				$result['productId'] = $preview['duplicateId'];
			}
			return $result;
		}
		$prices = self::price_snapshot( $preview );
		if ( 'invalid' === $preview['status'] || $prices !== $approved_prices ) {
			return array( 'status' => 'failed', 'errors' => $preview['errors'] ?? array( __( 'Store pricing changed after submission. Preview and submit this item again.', 'ls-woocommerce-product-grabber' ) ) );
		}

		$product = $source['variants'] ? new \WC_Product_Variable( $id ) : new \WC_Product_Simple( $id );
		if ( $id && ( 'draft' !== $product->get_status() || ! current_user_can( 'edit_post', $id ) ) ) {
			return array( 'status' => 'failed', 'errors' => array( __( 'The existing product changed or is no longer editable by this account.', 'ls-woocommerce-product-grabber' ) ) );
		}
		if ( $product->get_meta( '_ls_grabber_complete' ) ) {
			return self::created( $id, (array) $product->get_meta( '_ls_grabber_warnings' ) );
		}

		$identities = self::identities( $source );
		$reservation = Jobs::reserve_identities( $identities, $operation );
		if ( null !== $reservation ) {
			$result = array( 'status' => 'duplicate' );
			if ( $reservation && current_user_can( 'edit_post', $reservation ) ) {
				$result['productId'] = $reservation;
			} elseif ( ! $reservation ) {
				$result['warnings'] = array( __( 'A different job has reserved this product identity. Review that job before resubmitting.', 'ls-woocommerce-product-grabber' ) );
			}
			return $result;
		}

		if ( ! $product->get_meta( '_ls_grabber_initialized' ) ) {
			$product->set_status( 'draft' );
			$product->set_slug( $slug );
			$product->set_name( $source['title'] );
			$product->set_description( $source['description'] );
			$product->set_stock_status( 'outofstock' );
			$stored_identities = $product->get_meta( '_ls_grabber_identity', false );
			$stored_keys = array_map( fn ( $entry ): string => $entry->get_data()['value'], $stored_identities );
			foreach ( array_diff( $identities, $stored_keys ) as $identity ) {
				$product->add_meta_data( '_ls_grabber_identity', $identity );
			}
			$product->update_meta_data( '_ls_grabber_source_url', $source['sourceUrl'] );
			$product->update_meta_data( '_ls_grabber_pricing_rule', Pricing::RULE );
			$product->update_meta_data( '_ls_grabber_margin_basis_points', $margin );
			if ( isset( $source['capturedAt'] ) ) {
				$product->update_meta_data( '_ls_grabber_captured_at', $source['capturedAt'] );
			}
			self::set_commercial( $product, $source, $preview['price'] ?? '' );
			if ( $source['variants'] ) {
				$product->set_attributes( self::product_attributes( $source['variants'] ) );
			}
			$product->update_meta_data( '_ls_grabber_initialized', true );
			$id = $product->save();
		}
		if ( ! $id ) {
			throw new \RuntimeException( 'WooCommerce did not return a product ID.' );
		}
		Jobs::link_identities( $operation, $id );

		foreach ( $source['variants'] as $index => $variant ) {
			self::save_variant( $variant, $prices['variants'][ $index ], $id, $slug . '-v' . $index );
		}
		if ( $source['variants'] ) {
			\WC_Product_Variable::sync( $product );
		}

		$warnings = array();
		$attachments = array();
		foreach ( $source['images'] as $image ) {
			$image_id = Media::attach( $image, $id, $operation );
			if ( is_wp_error( $image_id ) ) {
				$warnings[] = $image_id->get_error_message();
			} else {
				$attachments[] = $image_id;
			}
		}
		if ( $attachments ) {
			$product->set_image_id( array_shift( $attachments ) );
			$product->set_gallery_image_ids( $attachments );
		}
		$product->update_meta_data( '_ls_grabber_complete', true );
		$product->update_meta_data( '_ls_grabber_warnings', $warnings );
		$product->save();
		return self::created( $id, $warnings );
	}

	public static function price_snapshot( array $preview ): array {
		return array(
			'currency' => $preview['currency'],
			'price' => $preview['price'] ?? '',
			'variants' => array_map( fn ( $entry ): string => ( (array) $entry )['price'] ?? '', $preview['variants'] ),
			'includesTax' => wc_prices_include_tax(),
			'rule' => Pricing::RULE,
		);
	}

	private static function product_attributes( array $variants ): array {
		$attributes = array();
		foreach ( $variants as $variant ) {
			foreach ( $variant['options'] as $name => $value ) {
				$attributes[ $name ][] = $value;
			}
		}
		$result = array();
		foreach ( $attributes as $name => $values ) {
			$attribute = new \WC_Product_Attribute();
			$attribute->set_name( $name );
			$attribute->set_options( array_values( array_unique( $values ) ) );
			$attribute->set_variation( true );
			$attribute->set_visible( true );
			$result[] = $attribute;
		}
		return $result;
	}

	private static function save_variant( array $source, string $price, int $parent_id, string $slug ): void {
		$id = self::post_id( $slug, 'product_variation', $parent_id );
		$variant = new \WC_Product_Variation( $id );
		if ( $variant->get_meta( '_ls_grabber_initialized' ) ) {
			return;
		}
		$variant->set_parent_id( $parent_id );
		$variant->set_slug( $slug );
		$options = array();
		foreach ( $source['options'] as $name => $value ) {
			$options[ sanitize_title( $name ) ] = $value;
		}
		$variant->set_attributes( $options );
		$variant->set_status( 'publish' ); // Enabled in WooCommerce within the draft parent.
		$variant->set_stock_status( ! empty( $source['inStock'] ) ? 'instock' : 'outofstock' );
		self::set_commercial( $variant, $source, $price );
		$variant->update_meta_data( '_ls_grabber_initialized', true );
		if ( ! $variant->save() ) {
			throw new \RuntimeException( 'WooCommerce did not return a variation ID.' );
		}
	}

	private static function set_commercial( \WC_Product $product, array $source, string $price ): void {
		if ( '' !== $price ) {
			$product->set_regular_price( $price );
			$product->set_price( $price );
		}
		if ( isset( $source['gtin'] ) ) {
			$product->set_global_unique_id( $source['gtin'] );
		}
		foreach ( array( 'sku', 'cost', 'currency' ) as $key ) {
			if ( isset( $source[ $key ] ) ) {
				$product->update_meta_data( '_ls_grabber_source_' . $key, $source[ $key ] );
			}
		}
	}

	private static function post_id( string $slug, string $type, int $parent = 0 ): int {
		$ids = get_posts( array( 'post_type' => $type, 'post_status' => array_values( get_post_stati() ), 'name' => $slug, 'post_parent' => $parent, 'fields' => 'ids', 'numberposts' => 1 ) );
		return (int) ( $ids[0] ?? 0 );
	}

	private static function created( int $id, array $warnings ): array {
		$result = array( 'status' => 'created', 'productId' => $id );
		if ( $warnings ) {
			$result['warnings'] = $warnings;
		}
		return $result;
	}
}
