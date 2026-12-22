<?php

namespace Lolisoft\ProductGrabber;

final class Jobs {
	public const RUN_HOOK = 'ls_product_grabber_process_job';
	public const RECOVERY_HOOK = 'ls_product_grabber_recover_jobs';
	private const GROUP = 'ls-product-grabber';
	private const SCHEMA = 2;
	private const MAX_ATTEMPTS = 3;

	private static function table(): string {
		global $wpdb;
		return $wpdb->prefix . 'ls_product_grabber_jobs';
	}

	private static function identities_table(): string {
		global $wpdb;
		return $wpdb->prefix . 'ls_product_grabber_identities';
	}

	public static function install(): void {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		$table = self::table();
		$identities = self::identities_table();
		$collate = $wpdb->get_charset_collate();
		dbDelta(
			"CREATE TABLE $table (
			id char(36) NOT NULL,
			user_id bigint(20) unsigned NOT NULL,
			client_id char(36) NOT NULL,
			app_password char(36) NOT NULL,
			payload_hash char(64) NOT NULL,
			status varchar(24) NOT NULL,
			margin int unsigned NOT NULL,
			items longtext NOT NULL,
			next_run bigint(20) unsigned NOT NULL,
			created bigint(20) unsigned NOT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY client_request (user_id,client_id),
			KEY pending (status,next_run),
			KEY owner (user_id,created)
			) $collate;"
		);
		dbDelta(
			"CREATE TABLE $identities (
			identity char(64) NOT NULL,
			operation char(36) NOT NULL,
			product_id bigint(20) unsigned NOT NULL DEFAULT 0,
			PRIMARY KEY  (identity),
			KEY operation (operation),
			KEY product_id (product_id)
			) $collate;"
		);
		if ( $table === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) )
			&& $identities === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $identities ) ) ) ) {
			update_option( 'ls_product_grabber_schema', self::SCHEMA, false );
		}
	}

	/**
	 * Reserve identities before WooCommerce writes a product. The catalog lock
	 * serializes this reservation and the subsequent WooCommerce operations.
	 *
	 * @return int|null Known product ID, 0 for an interrupted reservation, or null on success.
	 */
	public static function reserve_identities( array $keys, string $operation ): ?int {
		global $wpdb;
		$table = self::identities_table();
		foreach ( $keys as $key ) {
			$row = $wpdb->get_row(
				$wpdb->prepare( 'SELECT operation,product_id FROM %i WHERE identity=%s', $table, $key ),
				ARRAY_A
			);
			if ( $row && $row['operation'] !== $operation ) {
				return (int) $row['product_id'];
			}
		}
		foreach ( $keys as $key ) {
			$result = $wpdb->query(
				$wpdb->prepare( 'INSERT INTO %i (identity,operation) VALUES (%s,%s) ON DUPLICATE KEY UPDATE identity=identity', $table, $key, $operation )
			);
			if ( false === $result ) {
				throw new \RuntimeException( 'Product identity could not be reserved.' );
			}
			$row = $wpdb->get_row(
				$wpdb->prepare( 'SELECT operation,product_id FROM %i WHERE identity=%s', $table, $key ),
				ARRAY_A
			);
			if ( ! $row ) {
				throw new \RuntimeException( 'Product identity could not be read after reservation.' );
			}
			if ( $row['operation'] !== $operation ) {
				return (int) $row['product_id'];
			}
		}
		return null;
	}

	public static function link_identities( string $operation, int $product_id ): void {
		global $wpdb;
		if ( false === $wpdb->update( self::identities_table(), array( 'product_id' => $product_id ), array( 'operation' => $operation ) ) ) {
			throw new \RuntimeException( 'Product identity could not be linked.' );
		}
	}

	public static function forget_product( int $product_id, \WP_Post $post ): void {
		global $wpdb;
		if ( 'product' === $post->post_type ) {
			$wpdb->delete( self::identities_table(), array( 'product_id' => $product_id ) );
		}
	}

	public static function maybe_install(): void {
		if ( self::SCHEMA !== (int) get_option( 'ls_product_grabber_schema' ) ) {
			self::install();
		}
	}

	public static function ensure_recovery(): void {
		if ( ! as_has_scheduled_action( self::RECOVERY_HOOK, array(), self::GROUP ) ) {
			as_schedule_recurring_action( time() + 60, 60, self::RECOVERY_HOOK, array(), self::GROUP, true );
		}
	}

	public static function unschedule(): void {
		if ( function_exists( 'as_unschedule_all_actions' ) ) {
			as_unschedule_all_actions( self::RECOVERY_HOOK, array(), self::GROUP );
		}
	}

	public static function recover(): void {
		global $wpdb;
		$due = $wpdb->get_col(
			$wpdb->prepare( "SELECT id FROM %i WHERE status IN ('queued','running') AND next_run <= %d ORDER BY next_run LIMIT 20", self::table(), time() )
		);
		foreach ( $due as $id ) {
			as_enqueue_async_action( self::RUN_HOOK, array( $id ), self::GROUP, true );
		}
	}

	public static function add( string $client_id, string $hash, int $rate, array $items ): array|\WP_Error {
		global $wpdb;
		$owner = get_current_user_id();
		$id = wp_generate_uuid4();
		$status = self::status( $items );
		$result = $wpdb->query(
			$wpdb->prepare(
				'INSERT INTO %i (id,user_id,client_id,app_password,payload_hash,status,margin,items,next_run,created) VALUES (%s,%d,%s,%s,%s,%s,%d,%s,%d,%d) ON DUPLICATE KEY UPDATE id=id',
				self::table(), $id, $owner, $client_id, rest_get_authenticated_app_password(), $hash, $status, $rate, wp_json_encode( $items ), time(), time()
			)
		);
		$row = $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE client_id=%s AND user_id=%d', self::table(), $client_id, $owner ),
			ARRAY_A
		);
		if ( false === $result || ! $row ) {
			return self::error( 'storage', __( 'The store could not save the import job.', 'ls-woocommerce-product-grabber' ), 503 );
		}
		if ( ! hash_equals( $row['payload_hash'], $hash ) ) {
			return self::error( 'conflict', __( 'This request identifier belongs to a different payload.', 'ls-woocommerce-product-grabber' ), 409 );
		}

		if ( in_array( $row['status'], array( 'queued', 'running' ), true ) && (int) $row['next_run'] <= time() ) {
			as_enqueue_async_action( self::RUN_HOOK, array( $row['id'] ), self::GROUP, true );
		}
		return self::public_row( $row );
	}

	public static function get( string $id ): array|\WP_Error {
		$row = self::row( $id );
		if ( ! $row || (int) $row['user_id'] !== get_current_user_id() ) {
			return self::error( 'not_found', __( 'Import job not found.', 'ls-woocommerce-product-grabber' ), 404 );
		}
		return self::public_row( $row );
	}

	public static function list_jobs(): array {
		global $wpdb;
		$rows = $wpdb->get_results(
			$wpdb->prepare( 'SELECT id,status,items,created FROM %i WHERE user_id=%d ORDER BY created DESC,id DESC LIMIT 20', self::table(), get_current_user_id() ),
			ARRAY_A
		);
		return array( 'jobs' => array_map( array( self::class, 'public_row' ), $rows ) );
	}

	public static function change( string $id, string $action ): array|\WP_Error {
		$job = self::get( $id );
		if ( is_wp_error( $job ) ) {
			return $job;
		}
		if ( ! self::lock( $id ) ) {
			return self::error( 'busy', __( 'An item is currently being imported. Try again when it finishes.', 'ls-woocommerce-product-grabber' ), 409 );
		}
		try {
			$row = self::row( $id );
			$items = self::items( $row );
			if ( 'retry' === $action && ! array_filter( $items, array( self::class, 'retryable' ) ) ) {
				return self::error( 'no_retry', __( 'No items can be retried. Review the product details and preview the batch again.', 'ls-woocommerce-product-grabber' ), 409 );
			}
			foreach ( $items as &$item ) {
				if ( 'cancel' === $action && 'queued' === $item['status'] ) {
					$item = array( 'status' => 'cancelled', 'title' => $item['product']['title'] );
				}
				if ( 'retry' === $action && self::retryable( $item ) ) {
					$item['status'] = 'queued';
					$item['attempts'] = 0;
					unset( $item['errors'] );
				}
			}
			unset( $item );
			$password = 'retry' === $action ? rest_get_authenticated_app_password() : null;
			if ( ! self::save( $id, $items, time(), $password ) ) {
				return self::error( 'storage', __( 'The store could not update the import job.', 'ls-woocommerce-product-grabber' ), 503 );
			}
		} finally {
			self::unlock( $id );
		}
		if ( 'retry' === $action ) {
			as_enqueue_async_action( self::RUN_HOOK, array( $id ), self::GROUP, true );
		}
		return self::get( $id );
	}

	public static function run( string $id ): void {
		if ( ! Rest::available() || ! self::lock( $id ) ) {
			return;
		}

		try {
			$row = self::row( $id );
			if ( ! $row || (int) $row['next_run'] > time() || ! in_array( $row['status'], array( 'queued', 'running' ), true ) ) {
				return;
			}
			$items = self::items( $row );
			$index = array_search( 'running', array_column( $items, 'status' ), true );
			if ( false === $index ) {
				$index = array_search( 'queued', array_column( $items, 'status' ), true );
			}
			if ( false === $index || ! self::lock( 'catalog' ) ) {
				return;
			}
			try {
				self::process( $row, $items, $index );
			} finally {
				self::unlock( 'catalog' );
			}
		} finally {
			self::unlock( $id );
		}
	}

	private static function process( array $row, array $items, int $index ): void {
		$id = $row['id'];
		$item = $items[ $index ];
		$item['attempts'] += 1;
		$item['status'] = 'running';
		$items[ $index ] = $item;
		$due = time() + 120;
		if ( ! self::save( $id, $items, $due ) ) {
			return;
		}

		$original_user = get_current_user_id();
		wp_set_current_user( (int) $row['user_id'] );
		try {
			if ( ! Rest::can_import() || ! \WP_Application_Passwords::get_user_application_password( $row['user_id'], $row['app_password'] ) ) {
				$result = array( 'status' => 'failed', 'errors' => array( __( 'The job account or application password no longer has permission to create products.', 'ls-woocommerce-product-grabber' ) ) );
			} elseif ( $item['attempts'] > self::MAX_ATTEMPTS ) {
				$result = array( 'status' => 'failed', 'errors' => array( __( 'This import exceeded its recovery attempts. Review its draft before trying again.', 'ls-woocommerce-product-grabber' ) ) );
			} else {
				$result = Catalog::create( $item['product'], (int) $row['margin'], $item['operation'], $item['prices'] );
			}
			$due = time();
		} catch ( \Throwable $exception ) {
			wc_get_logger()->error( 'WooCommerce draft import interrupted.', array( 'source' => self::GROUP, 'job_id' => $id, 'item_index' => $index ) );
			if ( $item['attempts'] < self::MAX_ATTEMPTS ) {
				$result = array( 'status' => 'queued' );
				$due = time() + ( 5 * ( 2 ** $item['attempts'] ) ) + wp_rand( 0, 5 );
			} else {
				$result = array( 'status' => 'failed', 'errors' => array( __( 'WooCommerce could not finish this draft after several attempts.', 'ls-woocommerce-product-grabber' ) ) );
				$due = time();
			}
		} finally {
			wp_set_current_user( $original_user );
		}

		$result['title'] = $item['product']['title'];
		$items[ $index ] = in_array( $result['status'], array( 'created', 'duplicate' ), true )
			? $result
			: array_replace( $item, $result );
		if ( self::save( $id, $items, $due ) && in_array( self::status( $items ), array( 'queued', 'running' ), true ) ) {
			as_schedule_single_action( max( time() + 1, $due ), self::RUN_HOOK, array( $id ), self::GROUP );
		}
	}

	private static function row( string $id ): ?array {
		global $wpdb;
		return $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id=%s', self::table(), $id ), ARRAY_A );
	}

	private static function items( array $row ): array {
		return json_decode( $row['items'], true, 64, JSON_THROW_ON_ERROR );
	}

	private static function retryable( array $item ): bool {
		return 'failed' === $item['status'] && isset( $item['product'] ) && ( $item['retryable'] ?? true );
	}

	public static function render_history(): void {
		global $wpdb;
		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			return;
		}
		$rows = $wpdb->get_results(
			$wpdb->prepare( 'SELECT id,status,items,created FROM %i ORDER BY created DESC,id DESC LIMIT 20', self::table() ),
			ARRAY_A
		);
		?>
		<h2><?php esc_html_e( 'Recent import jobs', 'ls-woocommerce-product-grabber' ); ?></h2>
		<?php if ( ! $rows ) : ?>
			<p><?php esc_html_e( 'Submitted imports will appear here.', 'ls-woocommerce-product-grabber' ); ?></p>
			<?php return; ?>
		<?php endif; ?>
		<table class="widefat striped">
			<thead><tr>
				<th scope="col"><?php esc_html_e( 'Submitted', 'ls-woocommerce-product-grabber' ); ?></th>
				<th scope="col"><?php esc_html_e( 'Status', 'ls-woocommerce-product-grabber' ); ?></th>
				<th scope="col"><?php esc_html_e( 'Products', 'ls-woocommerce-product-grabber' ); ?></th>
			</tr></thead>
			<tbody>
			<?php foreach ( $rows as $row ) : ?>
				<tr>
					<td><?php echo esc_html( wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), (int) $row['created'] ) ); ?></td>
					<td><?php echo esc_html( ucfirst( str_replace( '_', ' ', $row['status'] ) ) ); ?></td>
					<td>
						<?php foreach ( self::public_row( $row )['items'] as $item ) : ?>
							<div>
								<?php $title = $item['title'] ?: sprintf( __( 'Item %d', 'ls-woocommerce-product-grabber' ), $item['index'] + 1 ); ?>
								<?php if ( isset( $item['editUrl'] ) ) : ?>
									<a href="<?php echo esc_url( $item['editUrl'] ); ?>"><?php echo esc_html( $title ); ?></a>
								<?php else : ?>
									<?php echo esc_html( $title ); ?>
								<?php endif; ?>
								&middot; <?php echo esc_html( $item['status'] ); ?>
								<?php foreach ( array_merge( $item['errors'] ?? array(), $item['warnings'] ?? array() ) as $notice ) : ?>
									<p class="description"><?php echo esc_html( $notice ); ?></p>
								<?php endforeach; ?>
							</div>
						<?php endforeach; ?>
					</td>
				</tr>
			<?php endforeach; ?>
			</tbody>
		</table>
		<?php
	}

	private static function public_row( array $row ): array {
		$items = array();
		foreach ( self::items( $row ) as $index => $item ) {
			$result = array_intersect_key( $item, array_flip( array( 'status', 'errors', 'warnings', 'productId' ) ) );
			$result['index'] = $index;
			$result['title'] = $item['title'] ?? $item['product']['title'] ?? '';
			if ( 'failed' === $item['status'] ) {
				$result['retryable'] = self::retryable( $item );
			}
			if ( ! empty( $result['productId'] ) && current_user_can( 'edit_post', $result['productId'] ) ) {
				$result['editUrl'] = admin_url( 'post.php?post=' . (int) $result['productId'] . '&action=edit', 'https' );
			} else {
				unset( $result['productId'] );
			}
			$items[] = $result;
		}
		return array( 'id' => $row['id'], 'status' => $row['status'], 'items' => $items, 'createdAt' => gmdate( 'c', (int) $row['created'] ) );
	}

	private static function save( string $id, array $items, int $due, ?string $app_password = null ): bool {
		global $wpdb;
		$json = wp_json_encode( $items );
		$fields = array( 'items' => $json, 'status' => self::status( $items ), 'next_run' => $due );
		if ( null !== $app_password ) {
			$fields['app_password'] = $app_password;
		}
		return false !== $json && false !== $wpdb->update( self::table(), $fields, array( 'id' => $id ) );
	}

	private static function status( array $items ): string {
		$statuses = array_count_values( array_column( $items, 'status' ) );
		if ( isset( $statuses['running'] ) || ( isset( $statuses['queued'] ) && count( $statuses ) > 1 ) ) {
			return 'running';
		}
		if ( isset( $statuses['queued'] ) ) {
			return 'queued';
		}
		if ( count( $statuses ) === 1 && isset( $statuses['failed'] ) ) {
			return 'failed';
		}
		if ( count( $statuses ) === 1 && isset( $statuses['cancelled'] ) ) {
			return 'cancelled';
		}
		if ( isset( $statuses['failed'] ) || isset( $statuses['cancelled'] ) ) {
			return 'partially_completed';
		}
		return 'completed';
	}

	private static function lock( string $name ): bool {
		global $wpdb;
		return '1' === (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s,0)', self::lock_name( $name ) ) );
	}

	private static function unlock( string $name ): void {
		global $wpdb;
		$wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', self::lock_name( $name ) ) );
	}

	private static function lock_name( string $name ): string {
		return hash( 'sha256', DB_NAME . '|' . self::table() . '|' . $name );
	}

	private static function error( string $code, string $message, int $status ): \WP_Error {
		return new \WP_Error( 'ls_grabber_' . $code, $message, array( 'status' => $status ) );
	}
}
