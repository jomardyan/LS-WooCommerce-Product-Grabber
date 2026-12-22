<?php
// Disposable store only. The CLI process supplies the authenticated request context.
use Lolisoft\ProductGrabber\Jobs;

if ( ! defined( 'WP_CLI' ) || ! WP_CLI || 'local' !== wp_get_environment_type() || ! current_user_can( 'edit_products' ) ) {
	throw new RuntimeException( 'Use WP-CLI in a disposable local WooCommerce installation with a product editor.' );
}

function grabber_check( bool $ok, string $test ): void {
	if ( ! $ok ) {
		throw new RuntimeException( $test );
	}
}

function grabber_request( string $path, ?array $payload = null, int $status = 200 ): array {
	$request = new WP_REST_Request( null === $payload ? 'GET' : 'POST', '/ls-product-grabber/v1' . $path );
	if ( null !== $payload ) {
		$request->set_header( 'Content-Type', 'application/json' );
		$request->set_body( wp_json_encode( $payload ) );
	}
	$result = rest_do_request( $request );
	grabber_check( $status === $result->get_status(), $path . ' returned ' . $result->get_status() . ' instead of ' . $status );
	return $result->get_data();
}

global $wp_rest_application_password_uuid, $wpdb;
$account = get_current_user_id();
$prior = $wp_rest_application_password_uuid;
$https = $_SERVER['HTTPS'] ?? '';
$credential = null;
$jobs = array();
$draft = 0;
try {
	$_SERVER['HTTPS'] = 'on';
	$wp_rest_application_password_uuid = null;
	grabber_request( '/connection', null, 401 );
	$credential = WP_Application_Passwords::create_new_application_password( $account, array( 'name' => 'Disposable test ' . wp_generate_uuid4() ) );
	grabber_check( ! is_wp_error( $credential ), 'Could not make a disposable application password.' );
	$wp_rest_application_password_uuid = $credential[1]['uuid'];
	$store = grabber_request( '/connection' );
	grabber_check( $account === $store['accountId'] && in_array( 'markup', $store['features'], true ), 'Incorrect account or capabilities.' );
	$uuid = wp_generate_uuid4();
	$product = array(
		'schemaVersion' => 1,
		'title' => 'Job test ' . $uuid,
		'sourceUrl' => 'https://supplier.example/' . $uuid,
		'description' => 'Approved test copy',
		'descriptionAuthorized' => true,
		'sku' => '001-' . $uuid,
		'merchantSku' => 'shop-' . $uuid,
		'cost' => '36.00',
		'currency' => $store['currency'],
		'inStock' => true,
	);
	$batch = array( 'items' => array( $product ), 'markup' => '25' );
	grabber_request( '/preview', $batch + array( 'margin' => '25' ), 400 );
	$preview = grabber_request( '/preview', $batch );
	grabber_check( 'ready' === $preview['items'][0]['status'], 'Expected a tax-exclusive store with a supported price precision.' );
	$margin = grabber_request( '/preview', array( 'items' => array( $product ), 'margin' => '25' ) );
	$stale = grabber_request( '/jobs', $batch + array( 'requestId' => wp_generate_uuid4(), 'pricingContext' => $margin['pricingContext'] ), 202 );
	$jobs[] = $stale['id'];
	grabber_check( 'failed' === $stale['status'] && false === $stale['items'][0]['retryable'], 'A changed pricing rule needs a new preview.' );
	grabber_request( '/jobs/' . $stale['id'] . '/retry', array(), 409 );

	$cancel = grabber_request( '/jobs', $batch + array( 'requestId' => wp_generate_uuid4() ), 202 );
	$jobs[] = $cancel['id'];
	$cancelled = grabber_request( '/jobs/' . $cancel['id'] . '/cancel', array() );
	grabber_check( 'cancelled' === $cancelled['status'] && $product['title'] === $cancelled['items'][0]['title'], 'Cancellation lost the product title.' );

	$request = $batch + array( 'pricingContext' => $preview['pricingContext'], 'requestId' => wp_generate_uuid4() );
	$job = grabber_request( '/jobs', $request, 202 );
	$id = $job['id'];
	$jobs[] = $id;
	grabber_check( $id === grabber_request( '/jobs', $request, 202 )['id'], 'Replay created another job.' );
	grabber_request( '/jobs', array_replace( $request, array( 'markup' => '35' ) ), 409 );
	WP_Application_Passwords::delete_application_password( $account, $credential[1]['uuid'] );
	$credential = null;
	Jobs::run( $id );
	$failure = grabber_request( '/jobs/' . $id );
	grabber_check( 'failed' === $failure['status'] && $failure['items'][0]['retryable'], 'Revocation should stop the worker and permit retry after reconnect.' );
	$credential = WP_Application_Passwords::create_new_application_password( $account, array( 'name' => 'Disposable retry ' . wp_generate_uuid4() ) );
	grabber_check( ! is_wp_error( $credential ), 'Could not create retry credentials.' );
	$wp_rest_application_password_uuid = $credential[1]['uuid'];
	grabber_request( '/jobs/' . $id . '/retry', array() );
	Jobs::run( $id );
	$completed = grabber_request( '/jobs/' . $id );
	$draft = $completed['items'][0]['productId'] ?? 0;
	grabber_check( $draft && 'completed' === $completed['status'], 'Expected a completed job after retry.' );
	$saved = wc_get_product( $draft );
	grabber_check( 'draft' === $saved->get_status() && $saved->get_regular_price() === $preview['items'][0]['price']
		&& $product['merchantSku'] === $saved->get_sku() && $product['sku'] === $saved->get_meta( '_ls_grabber_source_sku' )
		&& 'instock' === $saved->get_stock_status() && $saved->get_meta( '_ls_grabber_description_authorized' ), 'Draft differs from the reviewed data.' );
	grabber_check( $draft === grabber_request( '/preview', $batch )['items'][0]['duplicateId'], 'Draft not detected on the next preview.' );
	grabber_check( in_array( $id, array_column( grabber_request( '/jobs' )['jobs'], 'id' ), true ), 'Job missing from history.' );
	echo 'REST routes, stale previews, cancellation, replay, revocation, retry and draft checks passed.' . PHP_EOL;
} finally {
	if ( is_array( $credential ) ) {
		WP_Application_Passwords::delete_application_password( $account, $credential[1]['uuid'] );
	}
	$wp_rest_application_password_uuid = $prior;
	$_SERVER['HTTPS'] = $https;
	if ( $draft ) {
		wc_get_product( $draft )->delete( true );
	}
	foreach ( $jobs as $id ) {
		as_unschedule_all_actions( Jobs::RUN_HOOK, array( $id ), 'ls-product-grabber' );
		$wpdb->delete( $wpdb->prefix . 'ls_product_grabber_jobs', array( 'id' => $id, 'user_id' => $account ) );
	}
}
