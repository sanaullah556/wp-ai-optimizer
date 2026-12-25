<?php
defined( 'ABSPATH' ) || exit;

/** The plugin page in the WordPress dashboard. */
class WPAO_Admin {
	const PAGE = 'wp-ai-optimizer';

	public static function init() {
		add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'assets' ) );
		add_action( 'admin_post_wpao', array( __CLASS__, 'handle' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( WPAO_FILE ), array( __CLASS__, 'link' ) );
	}

	public static function menu() {
		add_menu_page( __( 'WP AI Optimizer', 'wp-ai-optimizer' ), __( 'AI Optimizer', 'wp-ai-optimizer' ), 'manage_options', self::PAGE, array( __CLASS__, 'page' ), 'dashicons-performance', 81 );
	}

	public static function link( $links ) {
		array_unshift( $links, '<a href="' . esc_url( admin_url( 'admin.php?page=' . self::PAGE ) ) . '">' . esc_html__( 'Settings', 'wp-ai-optimizer' ) . '</a>' );
		return $links;
	}

	public static function assets( $hook ) {
		if ( 'toplevel_page_' . self::PAGE === $hook ) {
			wp_enqueue_style( 'wpao-admin', plugins_url( 'assets/admin.css', WPAO_FILE ), array(), WPAO_VERSION );
		}
	}

	public static function handle() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to change these settings.', 'wp-ai-optimizer' ), 403 );
		}
		check_admin_referer( 'wpao' );
		$do    = isset( $_POST['do'] ) ? sanitize_key( $_POST['do'] ) : '';
		$notes = array();
		$done  = '';
		switch ( $do ) {
			case 'optimize':
				// Keeps "Defer scripts" on when the owner has already chosen it.
				$notes = WPAO_Settings::save( array_filter( WPAO_Settings::all() ) + WPAO_Settings::recommended() );
				$done  = __( 'Your site is optimized.', 'wp-ai-optimizer' );
				break;
			case 'save':
				$chosen = isset( $_POST['features'] ) ? array_map( 'sanitize_key', (array) wp_unslash( $_POST['features'] ) ) : array();
				$notes  = WPAO_Settings::save( array_fill_keys( $chosen, true ) );
				$done   = __( 'Changes saved.', 'wp-ai-optimizer' );
				break;
			case 'undo':
				$notes = WPAO_Settings::undo();
				$done  = __( 'Your previous settings are back.', 'wp-ai-optimizer' );
				break;
			case 'purge':
				WPAO_Cache::purge();
				$done = __( 'Cache cleared.', 'wp-ai-optimizer' );
				break;
			case 'key':
				set_transient( 'wpao_new_key_' . get_current_user_id(), WPAO_Settings::create_key(), 5 * MINUTE_IN_SECONDS );
				$done = __( 'Connection key created.', 'wp-ai-optimizer' );
				break;
			case 'disconnect':
				delete_option( WPAO_Settings::KEY_HASH );
				$done = __( 'Disconnected. The old key no longer works.', 'wp-ai-optimizer' );
				break;
		}
		set_transient( 'wpao_notice_' . get_current_user_id(), array( $done, $notes ), MINUTE_IN_SECONDS );
		wp_safe_redirect( admin_url( 'admin.php?page=' . self::PAGE ) );
		exit;
	}

	private static function button( $do, $label, $class = 'button' ) {
		printf( '<button type="submit" name="do" value="%s" class="%s">%s</button>', esc_attr( $do ), esc_attr( $class ), esc_html( $label ) );
	}

	private static function form_open() {
		echo '<form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '"><input type="hidden" name="action" value="wpao">';
		wp_nonce_field( 'wpao' );
	}

	public static function page() {
		$user   = get_current_user_id();
		$all    = WPAO_Settings::all();
		$notice = get_transient( 'wpao_notice_' . $user );
		$key    = get_transient( 'wpao_new_key_' . $user );
		delete_transient( 'wpao_notice_' . $user );
		delete_transient( 'wpao_new_key_' . $user );
		?>
		<div class="wrap wpao">
			<h1><?php esc_html_e( 'WP AI Optimizer', 'wp-ai-optimizer' ); ?></h1>
			<?php if ( is_array( $notice ) && $notice[0] ) : ?>
				<div class="notice notice-success is-dismissible"><p><?php echo esc_html( $notice[0] ); ?></p></div>
				<?php foreach ( (array) $notice[1] as $note ) : ?>
					<div class="notice notice-warning"><p><?php echo esc_html( $note ); ?></p></div>
				<?php endforeach; ?>
			<?php endif; ?>

			<div class="wpao-hero">
				<div>
					<h2><?php echo esc_html( sprintf( /* translators: 1: number on, 2: total. */ __( '%1$d of %2$d optimizations are on', 'wp-ai-optimizer' ), count( array_filter( $all ) ), count( $all ) ) ); ?></h2>
					<p><?php esc_html_e( 'One click turns on every optimization that is safe for most sites. Make a backup first, and undo any time.', 'wp-ai-optimizer' ); ?></p>
				</div>
				<?php self::form_open(); ?>
					<?php self::button( 'optimize', __( 'Optimize my site', 'wp-ai-optimizer' ), 'button button-primary button-hero' ); ?>
					<?php
					if ( WPAO_Settings::can_undo() ) {
						self::button( 'undo', __( 'Undo last change', 'wp-ai-optimizer' ), 'button button-hero' );
					}
					?>
				</form>
			</div>

			<?php self::form_open(); ?>
				<div class="wpao-list">
				<?php foreach ( WPAO_Settings::catalog() as $id => $item ) : ?>
					<label class="wpao-row">
						<input type="checkbox" name="features[]" value="<?php echo esc_attr( $id ); ?>" <?php checked( $all[ $id ] ); ?>>
						<span class="wpao-switch" aria-hidden="true"></span>
						<span><strong><?php echo esc_html( $item[0] ); ?></strong><br><?php echo esc_html( $item[1] ); ?></span>
					</label>
				<?php endforeach; ?>
				</div>
				<p>
					<?php self::button( 'save', __( 'Save changes', 'wp-ai-optimizer' ), 'button button-primary' ); ?>
					<?php self::button( 'purge', sprintf( /* translators: %d: number of saved pages. */ __( 'Clear cache (%d saved)', 'wp-ai-optimizer' ), WPAO_Cache::count() ) ); ?>
				</p>
			</form>

			<div class="wpao-connect">
				<h2><?php esc_html_e( 'Connect to the website', 'wp-ai-optimizer' ); ?></h2>
				<p><?php esc_html_e( 'With a connection key, you can optimize this site straight from your scan report. The key can only change the settings on this page.', 'wp-ai-optimizer' ); ?></p>
				<p><?php esc_html_e( 'Site address:', 'wp-ai-optimizer' ); ?> <code><?php echo esc_html( home_url( '/' ) ); ?></code></p>
				<?php if ( $key ) : ?>
					<p><label for="wpao-key"><strong><?php esc_html_e( 'Your key. Copy it now, because it is shown only once:', 'wp-ai-optimizer' ); ?></strong></label><br>
					<input id="wpao-key" class="regular-text code" type="text" readonly value="<?php echo esc_attr( $key ); ?>" onclick="this.select()"></p>
				<?php endif; ?>
				<?php self::form_open(); ?>
					<?php
					$connected = (bool) get_option( WPAO_Settings::KEY_HASH );
					self::button( 'key', $connected ? __( 'Create a new key', 'wp-ai-optimizer' ) : __( 'Create connection key', 'wp-ai-optimizer' ) );
					if ( $connected ) {
						echo ' ';
						self::button( 'disconnect', __( 'Disconnect', 'wp-ai-optimizer' ) );
					}
					?>
				</form>
			</div>
		</div>
		<?php
	}
}
