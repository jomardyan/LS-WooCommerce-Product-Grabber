<?php
/**
 * Plugin Name: LS WooCommerce Product Grabber
 * Description: Receive reviewed supplier products as WooCommerce drafts.
 * Version: 0.2.0
 * Requires at least: 6.5
 * Requires PHP: 8.2
 * Requires Plugins: woocommerce
 * WC requires at least: 9.2
 * Author: Lolisoft
 * Text Domain: ls-woocommerce-product-grabber
 */

namespace Lolisoft\ProductGrabber;

defined( 'ABSPATH' ) || exit;

if ( file_exists( __DIR__ . '/vendor/autoload.php' ) ) {
	require_once __DIR__ . '/vendor/autoload.php';
} else {
	// The distributed plugin has no Composer runtime dependencies.
	spl_autoload_register(
		static function ( string $class ): void {
			$prefix = __NAMESPACE__ . '\\';
			if ( str_starts_with( $class, $prefix ) ) {
				$file = __DIR__ . '/src/' . substr( $class, strlen( $prefix ) ) . '.php';
				if ( is_readable( $file ) ) {
					require_once $file;
				}
			}
		}
	);
}

register_activation_hook( __FILE__, array( Jobs::class, 'install' ) );
register_deactivation_hook( __FILE__, array( Jobs::class, 'unschedule' ) );

add_action( 'init', array( Jobs::class, 'maybe_install' ), 20 );
add_action( 'rest_api_init', array( Rest::class, 'register' ) );
add_action( 'action_scheduler_init', array( Jobs::class, 'ensure_recovery' ) );
add_action( Jobs::RUN_HOOK, array( Jobs::class, 'run' ) );
add_action( Jobs::RECOVERY_HOOK, array( Jobs::class, 'recover' ) );
add_action( 'deleted_post', array( Jobs::class, 'forget_product' ), 10, 2 );
add_action( 'admin_menu', array( Media::class, 'admin_menu' ) );
add_action( 'admin_init', array( Media::class, 'register_setting' ) );
add_filter( 'option_page_capability_ls_product_grabber', static fn (): string => 'manage_woocommerce' );
