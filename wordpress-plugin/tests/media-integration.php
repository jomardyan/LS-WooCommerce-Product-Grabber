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
	if ( ! defined( 'WP_CLI' ) || ! WP_CLI || 'local' !== wp_get_environment_type() || ! current_user_can( 'upload_files' ) ) {
		throw new \RuntimeException( 'Run this test with WP-CLI against a local WooCommerce installation as a user who can upload files.' );
	}
	$option = get_option( 'ls_product_grabber_media_hosts' );
	$id = 0;
	$attachment = 0;
	try {
		update_option( 'ls_product_grabber_media_hosts', 'image-fixture.example' );
		$uuid = wp_generate_uuid4();
		$product = new \WC_Product_Simple();
		$product->set_status( 'draft' );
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
	} finally {
		if ( is_int( $attachment ) && $attachment > 0 ) {
			wp_delete_attachment( $attachment, true );
		}
		if ( $id ) {
			wp_delete_post( $id, true );
		}
		update_option( 'ls_product_grabber_media_hosts', $option );
	}
}
