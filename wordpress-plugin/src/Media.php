<?php

namespace Lolisoft\ProductGrabber;

final class Media {
	private const OPTION = 'ls_product_grabber_media_hosts';
	private const MAX_BYTES = 5 * 1024 * 1024;
	private const EXTENSIONS = array( IMAGETYPE_JPEG => 'jpg', IMAGETYPE_PNG => 'png', IMAGETYPE_WEBP => 'webp' );

	public static function admin_menu(): void {
		add_submenu_page( 'woocommerce', __( 'Product Grabber', 'ls-woocommerce-product-grabber' ), __( 'Product Grabber', 'ls-woocommerce-product-grabber' ), 'manage_woocommerce', 'ls-product-grabber', array( self::class, 'settings' ) );
	}

	public static function register_setting(): void {
		register_setting(
			'ls_product_grabber',
			self::OPTION,
			array( 'type' => 'string', 'sanitize_callback' => array( self::class, 'sanitize_hosts' ), 'default' => '' )
		);
	}

	public static function valid_host( string $host ): bool {
		return (bool) preg_match( '/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/D', $host );
	}

	public static function sanitize_hosts( mixed $raw ): string {
		if ( ! is_string( $raw ) || strlen( $raw ) > 16_000 ) {
			return '';
		}
		$hosts = preg_split( '/\s+/', strtolower( trim( $raw ) ), -1, PREG_SPLIT_NO_EMPTY );
		$valid = array_values( array_unique( array_filter( $hosts, array( self::class, 'valid_host' ) ) ) );
		if ( count( $valid ) !== count( array_unique( $hosts ) ) ) {
			add_settings_error( self::OPTION, 'invalid_host', __( 'Only exact host names can be approved for media. Invalid entries were omitted.', 'ls-woocommerce-product-grabber' ) );
		}
		return implode( "\n", $valid );
	}

	public static function settings(): void {
		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			return;
		}
		?>
		<div class="wrap">
			<h1><?php esc_html_e( 'LS WooCommerce Product Grabber', 'ls-woocommerce-product-grabber' ); ?></h1>
			<p><?php esc_html_e( 'Approve the supplier or CDN hosts that this store may contact to import authorized product images.', 'ls-woocommerce-product-grabber' ); ?></p>
			<?php settings_errors( self::OPTION ); ?>
			<form action="options.php" method="post">
				<?php settings_fields( 'ls_product_grabber' ); ?>
				<p><label for="ls-grabber-media"><?php esc_html_e( 'Approved image hosts (one exact host name per line)', 'ls-woocommerce-product-grabber' ); ?></label></p>
				<textarea name="<?php echo esc_attr( self::OPTION ); ?>" id="ls-grabber-media" rows="8" cols="55"><?php echo esc_textarea( get_option( self::OPTION, '' ) ); ?></textarea>
				<?php submit_button(); ?>
			</form>
			<?php Jobs::render_history(); ?>
		</div>
		<?php
	}

	public static function approve( string $url ): ?string {
		$canonical = Payload::url( $url, true );
		$host = $canonical ? wp_parse_url( $canonical, PHP_URL_HOST ) : null;
		$approved = explode( "\n", get_option( self::OPTION, '' ) );
		return $host && in_array( $host, $approved, true ) ? $host : null;
	}

	public static function attach( array $image, int $parent_id, string $operation ): int|\WP_Error {
		$host = self::approve( $image['url'] );
		if ( ! $host || ! current_user_can( 'upload_files' ) ) {
			return self::failure( __( 'An image was skipped because its host or upload permission is missing.', 'ls-woocommerce-product-grabber' ) );
		}
		if ( _wp_http_get_object()->block_request( $image['url'] ) ) {
			return self::failure( __( 'The WordPress outbound network policy blocks a selected image.', 'ls-woocommerce-product-grabber' ) );
		}

		$slug = 'ls-grabber-media-' . hash( 'sha256', $operation . '|' . $image['url'] );
		$existing = get_posts( array( 'post_type' => 'attachment', 'post_status' => 'inherit', 'name' => $slug, 'post_parent' => $parent_id, 'fields' => 'ids', 'numberposts' => 1 ) );
		if ( $existing ) {
			return (int) $existing[0];
		}

		// Pin the verified address so DNS answers cannot change between validation and the HTTPS request.
		$ip = self::public_address( $host );
		if ( ! $ip || ! function_exists( 'curl_init' ) ) {
			return self::failure( __( 'An image did not resolve to a supported public HTTPS destination.', 'ls-woocommerce-product-grabber' ) );
		}

		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';
		require_once ABSPATH . 'wp-admin/includes/media.php';

		$temp = wp_tempnam( 'ls-grabber-image' );
		$stream = $temp ? fopen( $temp, 'wb' ) : false;
		if ( ! $stream ) {
			if ( $temp ) {
				wp_delete_file( $temp );
			}
			return self::failure( __( 'Could not open temporary image storage.', 'ls-woocommerce-product-grabber' ) );
		}

		$writer = static function ( \CurlHandle $curl, string $chunk ) use ( $stream ): int {
			$length = strlen( $chunk );
			return ftell( $stream ) + $length <= self::MAX_BYTES ? (int) fwrite( $stream, $chunk ) : 0;
		};
		$curl = curl_init( $image['url'] );
		if ( ! $curl ) {
			fclose( $stream );
			wp_delete_file( $temp );
			return self::failure( __( 'Could not start the image transfer.', 'ls-woocommerce-product-grabber' ) );
		}
		$configured = curl_setopt_array(
			$curl,
			array(
				CURLOPT_RESOLVE => array( $host . ':443:' . $ip ),
				CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
				CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
				CURLOPT_PROXY => '',
				CURLOPT_FOLLOWLOCATION => false,
				CURLOPT_SSL_VERIFYPEER => true,
				CURLOPT_SSL_VERIFYHOST => 2,
				CURLOPT_CONNECTTIMEOUT => 3,
				CURLOPT_TIMEOUT => 6,
				CURLOPT_WRITEFUNCTION => $writer,
				CURLOPT_USERAGENT => 'LS-WooCommerce-Product-Grabber/0.2',
			)
		);
		$downloaded = $configured && curl_exec( $curl ) && 200 === curl_getinfo( $curl, CURLINFO_RESPONSE_CODE );
		curl_close( $curl );
		fclose( $stream );

		try {
			$size = $downloaded ? wp_getimagesize( $temp ) : false;
			$extension = $size ? self::EXTENSIONS[ $size[2] ] ?? null : null;
			if ( ! $extension || $size[0] < 1 || $size[1] < 1 || $size[0] > 6000 || $size[1] > 6000 || $size[0] * $size[1] > 16_000_000 ) {
				return self::failure( __( 'An image was unavailable or exceeded the allowed file type, size or dimensions.', 'ls-woocommerce-product-grabber' ) );
			}
			$editor = wp_get_image_editor( $temp );
			if ( is_wp_error( $editor ) ) {
				return self::failure( __( 'WordPress could not decode a selected image.', 'ls-woocommerce-product-grabber' ) );
			}
			// Re-encode through WordPress so the original remote bytes never become an attachment.
			$clean = $temp . '.' . $extension;
			$saved = $editor->save( $clean, $size['mime'] );
			try {
				if ( is_wp_error( $saved ) || ! is_file( $clean ) || filesize( $clean ) > self::MAX_BYTES ) {
					return self::failure( __( 'Could not prepare an image for the Media Library.', 'ls-woocommerce-product-grabber' ) );
				}
				$id = media_handle_sideload(
					array( 'name' => $slug . '.' . $extension, 'tmp_name' => $clean ),
					$parent_id,
					$image['alt'] ?: __( 'Supplier product image', 'ls-woocommerce-product-grabber' ),
					array( 'post_name' => $slug, 'meta_input' => array( '_ls_grabber_media_url' => $image['url'], '_ls_grabber_media_authorized' => gmdate( 'c' ) ) )
				);
				if ( is_wp_error( $id ) ) {
					return self::failure( __( 'WordPress could not save a selected image to the Media Library.', 'ls-woocommerce-product-grabber' ) );
				}
				update_post_meta( $id, '_wp_attachment_image_alt', wp_slash( $image['alt'] ) );
				return $id;
			} finally {
				wp_delete_file( $clean );
			}
		} finally {
			wp_delete_file( $temp );
		}
	}

	private static function public_address( string $host ): ?string {
		if ( ! function_exists( 'dns_get_record' ) ) {
			return null;
		}
		$records = dns_get_record( $host, DNS_A );
		if ( ! $records ) {
			return null;
		}
		$first = null;
		foreach ( $records as $record ) {
			$ip = $record['ip'] ?? '';
			if ( ! filter_var( $ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_GLOBAL_RANGE ) || ord( inet_pton( $ip )[0] ) >= 224 ) {
				return null;
			}
			$first ??= $ip;
		}
		return $first;
	}

	private static function failure( string $message ): \WP_Error {
		return new \WP_Error( 'ls_grabber_media', $message );
	}
}
