<?php
namespace Lolisoft\ProductGrabber {
	function dns_get_record( string $host, int $type ): array {
		if ( 'image-fixture.example' !== $host || DNS_A !== $type ) {
			throw new \RuntimeException( 'Unexpected image DNS request.' );
		}
		return array( array( 'ip' => '8.8.8.8' ) );
	}
	function curl_setopt_array( \CurlHandle $curl, array $options ): bool {
		if ( array( 'image-fixture.example:443:8.8.8.8' ) !== $options[ CURLOPT_RESOLVE ] || CURLPROTO_HTTPS !== $options[ CURLOPT_PROTOCOLS ] || false !== $options[ CURLOPT_FOLLOWLOCATION ] || 2 !== $options[ CURLOPT_SSL_VERIFYHOST ] || true !== $options[ CURLOPT_SSL_VERIFYPEER ] ) {
			throw new \RuntimeException( 'Unexpected transfer security options.' );
		}
		$GLOBALS['ls_test_writer'] = $options[ CURLOPT_WRITEFUNCTION ];
		return true;
	}
	function curl_exec( \CurlHandle $curl ): bool {
		$image = imagecreatetruecolor( 32, 32 );
		imagefill( $image, 0, 0, 0x123456 );
		ob_start();
		imagepng( $image );
		$bytes = ob_get_clean();
		return ( $GLOBALS['ls_test_writer'] )( $curl, $bytes ) === strlen( $bytes );
	}
	function curl_getinfo( \CurlHandle $curl, int $option ): int {
		return 200;
	}
}
namespace {
	use Lolisoft\ProductGrabber\Catalog;
	use Lolisoft\ProductGrabber\Payload;
	use Lolisoft\ProductGrabber\Pricing;

	if ( ! defined( 'WP_CLI' ) || ! WP_CLI || 'local' !== wp_get_environment_type() || ! current_user_can( 'upload_files' ) ) {
		throw new \RuntimeException( 'Run this test with WP-CLI against a local WooCommerce installation as a user who can upload files.' );
	}
	$option = get_option( 'ls_product_grabber_media_hosts' );
	$id = 0;
	$attachment = 0;
	$variable_id = 0;
	$gallery = array();
	try {
		update_option( 'ls_product_grabber_media_hosts', 'image-fixture.example' );
		$uuid = wp_generate_uuid4();
		$product = new \WC_Product_Simple();
		$product->set_status( 'draft' );
		$product->set_sku( 'simple-' . $uuid );
		$product->set_name( 'Authorized media fixture ' . $uuid );
		$id = $product->save();
		$asset = array( 'url' => 'https://image-fixture.example/fixture.png', 'alt' => 'Fixture product asset' );
		$attachment = \Lolisoft\ProductGrabber\Media::attach( $asset, $id, $uuid );
		if ( is_wp_error( $attachment ) ) {
			throw new \RuntimeException( $attachment->get_error_message() );
		}
		$repeat = \Lolisoft\ProductGrabber\Media::attach( $asset, $id, $uuid );
		if ( $attachment !== $repeat || $asset['alt'] !== get_post_meta( $attachment, '_wp_attachment_image_alt', true ) || $asset['url'] !== get_post_meta( $attachment, '_ls_grabber_media_url', true ) || 'image/png' !== get_post_mime_type( $attachment ) || ! is_file( get_attached_file( $attachment ) ) ) {
			throw new \RuntimeException( 'Attachment was not saved and reused as expected.' );
		}
		echo 'Authorized synthetic PNG attached via WordPress media APIs and retry reused the attachment.' . PHP_EOL;

		$second = array( 'url' => 'https://image-fixture.example/blue.png', 'authorized' => true );
		$raw = array(
			'schemaVersion' => 1,
			'title' => 'Variable fixture',
			'sourceUrl' => 'https://supplier.example/' . $uuid,
			'merchantSku' => 'parent-' . $uuid,
			'images' => array( $asset + array( 'authorized' => true ), $second ),
			'variants' => array(
				array(
					'options' => array( 'Color' => 'Blue' ),
					'sku' => 'supplier-' . $uuid,
					'merchantSku' => 'child-' . $uuid,
					'cost' => '36.00',
					'currency' => get_woocommerce_currency(),
					'imageUrl' => $second['url'],
					'inStock' => true,
				),
			),
		);
		$unapproved = $raw;
		$unapproved['images'][1]['authorized'] = false;
		$repeated = $raw;
		$repeated['merchantSku'] = strtoupper( $raw['variants'][0]['merchantSku'] );
		if ( ! is_wp_error( Payload::product( $unapproved ) ) || ! is_wp_error( Payload::product( $repeated ) ) ) {
			throw new \RuntimeException( 'Expected unauthorized variation images and duplicate merchant SKUs to be rejected.' );
		}
		$source = Payload::product( $raw );
		if ( is_wp_error( $source ) ) {
			throw new \RuntimeException( $source->get_error_message() );
		}
		$preview = Catalog::inspect( $source, 2500, Pricing::MARKUP );
		$operation = wp_generate_uuid4();
		$prices = Catalog::price_snapshot( $preview, Pricing::MARKUP );
		$created = Catalog::create( $source, 2500, $operation, $prices );
		$variable_id = $created['productId'] ?? 0;
		if ( ! $variable_id || 'created' !== $created['status'] ) {
			throw new \RuntimeException( 'Expected a new variable draft on a tax-exclusive local store.' );
		}
		$parent = wc_get_product( $variable_id );
		$gallery = array_merge( array( $parent->get_image_id() ), $parent->get_gallery_image_ids() );
		$child = wc_get_product( $parent->get_children()[0] );
		if ( 'draft' !== $parent->get_status() || 'parent-' . $uuid !== $parent->get_sku() || 2 !== count( $gallery )
			|| (int) $gallery[1] !== (int) $child->get_image_id( 'edit' ) || $second['url'] !== get_post_meta( $gallery[1], '_ls_grabber_media_url', true )
			|| 'child-' . $uuid !== $child->get_sku() || 'supplier-' . $uuid !== $child->get_meta( '_ls_grabber_source_sku' )
			|| 'instock' !== $child->get_stock_status() || $prices['variants'][0] !== $child->get_regular_price()
			|| $variable_id !== Catalog::create( $source, 2500, $operation, $prices )['productId'] ) {
			throw new \RuntimeException( 'Variable product, markup price, gallery or retry did not match the preview.' );
		}
		$other = array( 'schemaVersion' => 1, 'sourceUrl' => 'https://supplier.example/another-' . $uuid, 'title' => 'Another item', 'merchantSku' => 'child-' . $uuid );
		if ( $variable_id !== ( Catalog::inspect( Payload::product( $other ), 0 )['duplicateId'] ?? 0 ) ) {
			throw new \RuntimeException( 'A variation SKU should match the existing parent.' );
		}
		$other['sourceUrl'] = $raw['sourceUrl'];
		$other['merchantSku'] = 'simple-' . $uuid;
		if ( 'invalid' !== Catalog::inspect( Payload::product( $other ), 0 )['status'] ) {
			throw new \RuntimeException( 'Conflicting product identities should require review.' );
		}
		echo 'Verified variation images, gallery order, separate SKUs, markup pricing, duplicate conflicts and replay.' . PHP_EOL;
	} finally {
		if ( $variable_id ) {
			wc_get_product( $variable_id )->delete( true );
		}
		foreach ( array_filter( $gallery ) as $image_id ) {
			wp_delete_attachment( $image_id, true );
		}
		if ( is_int( $attachment ) && $attachment > 0 ) {
			wp_delete_attachment( $attachment, true );
		}
		if ( $id ) {
			wp_delete_post( $id, true );
		}
		update_option( 'ls_product_grabber_media_hosts', $option );
	}
}
