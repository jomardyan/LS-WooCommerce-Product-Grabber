<?php

namespace Lolisoft\ProductGrabber;

final class Rest {
	private const NAMESPACE = 'ls-product-grabber/v1';
	private const JOB_ID = '[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}';

	public static function register(): void {
		self::route( '/connection', 'GET', 'connection' );
		self::route( '/preview', 'POST', 'preview' );
		self::route( '/jobs', 'POST', 'submit' );
		self::route( '/jobs', 'GET', 'list_jobs' );
		self::route( '/jobs/(?P<id>' . self::JOB_ID . ')', 'GET', 'get' );
		self::route( '/jobs/(?P<id>' . self::JOB_ID . ')/cancel', 'POST', 'cancel' );
		self::route( '/jobs/(?P<id>' . self::JOB_ID . ')/retry', 'POST', 'retry' );
		add_filter( 'rest_pre_dispatch', array( self::class, 'limit_body' ), 10, 3 );
		add_filter( 'rest_pre_serve_request', array( self::class, 'remove_cors' ), 11, 3 );
	}

	private static function route( string $path, string $method, string $callback ): void {
		register_rest_route(
			self::NAMESPACE,
			$path,
			array(
				'methods' => $method,
				'callback' => array( self::class, $callback ),
				'permission_callback' => array( self::class, 'permission' ),
			)
		);
	}

	public static function limit_body( mixed $result, \WP_REST_Server $server, \WP_REST_Request $request ): mixed {
		if ( self::owns( $request ) && strlen( $request->get_body() ) > Payload::MAX_BODY ) {
			return self::error( 'body_limit', __( 'The import request exceeds one megabyte.', 'ls-woocommerce-product-grabber' ), 413 );
		}
		return $result;
	}

	public static function remove_cors( bool $served, mixed $result, \WP_REST_Request $request ): bool {
		if ( self::owns( $request ) && ! headers_sent() ) {
			header_remove( 'Access-Control-Allow-Origin' );
			header_remove( 'Access-Control-Allow-Credentials' );
			header( 'Cache-Control: no-store' );
		}
		return $served;
	}

	private static function owns( \WP_REST_Request $request ): bool {
		return str_starts_with( $request->get_route(), '/' . self::NAMESPACE . '/' );
	}

	public static function available(): bool {
		return defined( 'WC_VERSION' ) && version_compare( WC_VERSION, '9.2', '>=' )
			&& function_exists( 'mb_strtolower' ) && function_exists( 'mb_strlen' )
			&& function_exists( 'as_enqueue_async_action' )
			&& did_action( 'action_scheduler_init' ) > 0;
	}

	public static function can_import(): bool {
		$type = get_post_type_object( 'product' );
		return $type && current_user_can( $type->cap->create_posts ) && current_user_can( 'edit_products' );
	}

	public static function permission(): bool|\WP_Error {
		if ( ! is_ssl() ) {
			return self::error( 'https_required', __( 'Connect to this store over HTTPS.', 'ls-woocommerce-product-grabber' ), 403 );
		}
		if ( ! get_current_user_id() || ! rest_get_authenticated_app_password() ) {
			return self::error( 'authentication', __( 'Authenticate using a WordPress Application Password.', 'ls-woocommerce-product-grabber' ), 401 );
		}
		if ( ! self::available() ) {
			return self::error( 'unavailable', __( 'WooCommerce 9.2 or newer, PHP mbstring and an initialized Action Scheduler are required.', 'ls-woocommerce-product-grabber' ), 503 );
		}
		if ( ! self::can_import() ) {
			return self::error( 'forbidden', __( 'This account cannot create WooCommerce drafts.', 'ls-woocommerce-product-grabber' ), 403 );
		}
		return true;
	}

	public static function connection(): array {
		return array(
			'schemaVersion' => 1,
			'storeName' => get_bloginfo( 'name' ),
			'accountId' => get_current_user_id(),
			'currency' => get_woocommerce_currency(),
			'maxBatch' => Payload::MAX_BATCH,
			'features' => array( 'markup', 'merchantSku', 'variantImages', 'availability' ),
		);
	}

	public static function preview( \WP_REST_Request $request ): array|\WP_Error {
		$batch = self::batch( $request );
		return is_wp_error( $batch ) ? $batch : array(
			'items' => array_column( $batch['entries'], 'preview' ),
			'pricingContext' => Catalog::pricing_context( $batch['rule'] ),
		);
	}

	public static function submit( \WP_REST_Request $request ): \WP_REST_Response|\WP_Error {
		$batch = self::batch( $request, true );
		if ( is_wp_error( $batch ) ) {
			return $batch;
		}
		$items = array();
		$stale_pricing = null !== $batch['pricingContext'] && Catalog::pricing_context( $batch['rule'] ) !== $batch['pricingContext'];
		foreach ( $batch['entries'] as $entry ) {
			$preview = $entry['preview'];
			$item = array();
			switch ( $preview['status'] ) {
				case 'ready':
					$item = $stale_pricing
						? array( 'status' => 'failed', 'errors' => array( __( 'Store pricing settings changed after preview. Preview the product again before importing.', 'ls-woocommerce-product-grabber' ) ) )
						: array( 'status' => 'queued', 'product' => $entry['product'], 'prices' => Catalog::price_snapshot( $preview, $batch['rule'] ), 'operation' => wp_generate_uuid4(), 'attempts' => 0 );
					break;
				case 'duplicate':
					$item['status'] = 'duplicate';
					if ( isset( $preview['duplicateId'] ) ) {
						$item['productId'] = $preview['duplicateId'];
					}
					break;
				default:
					$item = array( 'status' => 'failed', 'errors' => $preview['errors'] );
					break;
			}
			if ( isset( $entry['product'] ) ) {
				$item['title'] = $entry['product']['title'];
			}
			$items[] = $item;
		}
		$job = Jobs::add( $batch['id'], $batch['hash'], $batch['rate'], $items );
		return is_wp_error( $job ) ? $job : new \WP_REST_Response( $job, 202 );
	}

	public static function get( \WP_REST_Request $request ): array|\WP_Error {
		return Jobs::get( strtolower( $request['id'] ) );
	}

	public static function list_jobs(): array {
		return Jobs::list_jobs();
	}

	public static function cancel( \WP_REST_Request $request ): array|\WP_Error {
		return Jobs::change( strtolower( $request['id'] ), 'cancel' );
	}

	public static function retry( \WP_REST_Request $request ): array|\WP_Error {
		return Jobs::change( strtolower( $request['id'] ), 'retry' );
	}

	private static function batch( \WP_REST_Request $request, bool $submit = false ): array|\WP_Error {
		if ( ! $request->is_json_content_type() ) {
			return self::error( 'content_type', __( 'Use an application/json request body.', 'ls-woocommerce-product-grabber' ), 415 );
		}
		$body = $request->get_json_params();
		$items = $body['items'] ?? null;
		if ( ! is_array( $body ) || array_key_exists( 'markup', $body ) === array_key_exists( 'margin', $body ) ) {
			return self::error( 'pricing_rule', __( 'Choose one pricing rule, either gross margin or markup.', 'ls-woocommerce-product-grabber' ), 400 );
		}
		$rule = array_key_exists( 'markup', $body ) ? Pricing::MARKUP : Pricing::RULE;
		$rate_text = $body['markup'] ?? $body['margin'] ?? null;
		$rate = null;
		if ( is_string( $rate_text ) ) {
			$rate = Pricing::MARKUP === $rule ? Pricing::markup_basis_points( $rate_text ) : Pricing::margin_basis_points( $rate_text );
		}
		$id = $body['requestId'] ?? null;
		$pricing_context = $submit ? ( $body['pricingContext'] ?? null ) : null;
		if ( ! is_array( $items ) || ! array_is_list( $items ) || ! $items || count( $items ) > Payload::MAX_BATCH || null === $rate ) {
			return self::error( 'invalid_batch', __( 'Provide one to twenty products with a margin of 0–99.99% or a markup of 0–999.99%.', 'ls-woocommerce-product-grabber' ), 400 );
		}
		if ( $submit && ( ! is_string( $id ) || ! preg_match( '/^' . self::JOB_ID . '$/D', $id ) ) ) {
			return self::error( 'request_id', __( 'Provide a UUID for the import request identifier.', 'ls-woocommerce-product-grabber' ), 400 );
		}
		if ( null !== $pricing_context && ( ! is_string( $pricing_context ) || '' === $pricing_context || strlen( $pricing_context ) > 80 ) ) {
			return self::error( 'pricing_context', __( 'Refresh the store pricing preview before importing.', 'ls-woocommerce-product-grabber' ), 400 );
		}

		$entries = array();
		$accepted = array();
		foreach ( $items as $index => $raw ) {
			$product = Payload::product( $raw );
			if ( is_wp_error( $product ) ) {
				$entries[] = array( 'preview' => array( 'index' => $index, 'status' => 'invalid', 'errors' => $product->get_error_messages() ) );
				continue;
			}
			$preview = Catalog::inspect( $product, $rate, $rule );
			$preview['index'] = $index;
			if ( 'ready' === $preview['status'] ) {
				$identities = Catalog::identities( $product );
				if ( array_intersect( $identities, $accepted ) ) {
					$preview['status'] = 'duplicate';
					$preview['warnings'][] = __( 'Another item in this batch matches this product’s identity.', 'ls-woocommerce-product-grabber' );
				} else {
					$accepted = array_merge( $accepted, $identities );
				}
			}
			$entries[] = array( 'preview' => $preview, 'product' => $product );
		}
		// Preserve hashes for pending gross-margin requests created by the original extension.
		$hash_payload = null === $pricing_context ? array( $items, $rate ) : array( $items, $rate, $pricing_context );
		if ( Pricing::MARKUP === $rule ) {
			$hash_payload['rule'] = $rule;
		}
		$hash = $submit ? hash( 'sha256', wp_json_encode( self::ordered( $hash_payload ) ) ) : '';
		return array( 'id' => $submit ? strtolower( $id ) : null, 'hash' => $hash, 'rate' => $rate, 'rule' => $rule, 'entries' => $entries, 'pricingContext' => $pricing_context );
	}

	private static function ordered( mixed $value ): mixed {
		if ( is_array( $value ) ) {
			if ( ! array_is_list( $value ) ) {
				ksort( $value );
			}
			$value = array_map( array( self::class, 'ordered' ), $value );
		}
		return $value;
	}

	private static function error( string $code, string $message, int $status ): \WP_Error {
		return new \WP_Error( 'ls_grabber_' . $code, $message, array( 'status' => $status ) );
	}
}
