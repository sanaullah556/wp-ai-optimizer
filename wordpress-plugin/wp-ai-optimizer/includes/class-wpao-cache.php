<?php
defined( 'ABSPATH' ) || exit;

/** A small file cache for public pages. When in doubt, a page is not cached. */
class WPAO_Cache {
	const LIFETIME = 36000; // 10 hours: shorter than the life of a WordPress nonce.

	public static function init() {
		foreach ( array( 'save_post', 'deleted_post', 'trashed_post', 'transition_comment_status', 'comment_post', 'edit_comment', 'switch_theme', 'customize_save_after', 'wp_update_nav_menu', 'update_option_sidebars_widgets', 'update_option_permalink_structure', 'update_option_blogname', 'update_option_blogdescription', 'update_option_page_on_front', 'update_option_show_on_front', 'activated_plugin', 'deactivated_plugin', 'upgrader_process_complete', 'edited_term', 'created_term', 'delete_term', 'woocommerce_product_set_stock', 'woocommerce_variation_set_stock' ) as $hook ) {
			add_action( $hook, array( __CLASS__, 'purge' ), 99, 0 );
		}
	}

	public static function dir() {
		return WP_CONTENT_DIR . '/cache/wpao/';
	}

	/** Can this visit use the cache at all? Runs before WordPress is fully loaded. */
	public static function request_allowed() {
		if ( ! isset( $_SERVER['REQUEST_METHOD'], $_SERVER['HTTP_HOST'], $_SERVER['REQUEST_URI'] ) || 'GET' !== $_SERVER['REQUEST_METHOD'] ) {
			return false;
		}
		if ( ( defined( 'WP_CLI' ) && WP_CLI ) || ( defined( 'DOING_CRON' ) && DOING_CRON ) || ( defined( 'DOING_AJAX' ) && DOING_AJAX ) || defined( 'WP_ADMIN' ) && WP_ADMIN ) {
			return false;
		}
		$uri = (string) $_SERVER['REQUEST_URI']; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
		if ( false !== strpos( $uri, '?' ) || preg_match( '#/(wp-[a-z-]+\.php|wp-admin|wp-json|xmlrpc\.php|feed)(/|$)|\.(xml|txt|xsl)$#i', $uri ) ) {
			return false;
		}
		if ( ! empty( $_SERVER['HTTP_AUTHORIZATION'] ) ) {
			return false;
		}
		foreach ( array_keys( $_COOKIE ) as $name ) {
			if ( preg_match( '/^(wordpress_logged_in_|wordpress_sec_|wp-postpass_|comment_author_|woocommerce_|wp_woocommerce_session_|edd_|PHPSESSID)/', (string) $name ) ) {
				return false;
			}
		}
		return true;
	}

	private static function file() {
		$https  = ( ! empty( $_SERVER['HTTPS'] ) && 'off' !== strtolower( (string) $_SERVER['HTTPS'] ) ) || ( isset( $_SERVER['HTTP_X_FORWARDED_PROTO'] ) && 'https' === $_SERVER['HTTP_X_FORWARDED_PROTO'] );
		$agent  = isset( $_SERVER['HTTP_USER_AGENT'] ) ? (string) $_SERVER['HTTP_USER_AGENT'] : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
		$mobile = preg_match( '/Mobile|Android|iPhone|iPad|Opera Mini/i', $agent ) ? 'm' : 'd';
		// phpcs:ignore WordPress.Security.ValidatedSanitizedInput
		return self::dir() . md5( ( $https ? 's' : 'p' ) . $mobile . strtolower( (string) $_SERVER['HTTP_HOST'] ) . '|' . (string) $_SERVER['REQUEST_URI'] ) . '.html';
	}

	public static function maybe_serve() {
		if ( ! WPAO_Settings::on( 'cache' ) || ! self::request_allowed() ) {
			return;
		}
		$file = self::file();
		if ( ! is_file( $file ) || filemtime( $file ) < time() - self::LIFETIME ) {
			return;
		}
		$html = file_get_contents( $file ); // phpcs:ignore WordPress.WP.AlternativeFunctions
		if ( ! $html ) {
			return;
		}
		header( 'Content-Type: text/html; charset=UTF-8' );
		header( 'X-WPAO: ' . WPAO_VERSION );
		header( 'X-WPAO-Cache: HIT' );
		header( 'Cache-Control: no-cache' );
		header( 'Vary: Cookie, User-Agent' );
		echo $html; // phpcs:ignore WordPress.Security.EscapeOutput -- a page WordPress already built.
		exit;
	}

	/** Decided once WordPress knows which page this is. */
	public static function page_allowed() {
		if ( ! WPAO_Settings::on( 'cache' ) || ! self::request_allowed() || is_user_logged_in() ) {
			return false;
		}
		if ( is_404() || is_search() || is_feed() || is_preview() || is_robots() || is_trackback() || is_customize_preview() || ( is_singular() && post_password_required() ) ) {
			return false;
		}
		if ( strtolower( (string) $_SERVER['HTTP_HOST'] ) !== strtolower( (string) wp_parse_url( home_url(), PHP_URL_HOST ) . ( wp_parse_url( home_url(), PHP_URL_PORT ) ? ':' . wp_parse_url( home_url(), PHP_URL_PORT ) : '' ) ) ) { // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
			return false;
		}
		if ( function_exists( 'is_cart' ) && ( is_cart() || is_checkout() || is_account_page() ) ) {
			return false;
		}
		return (bool) apply_filters( 'wpao_cache_page', true );
	}

	public static function store( $html ) {
		if ( 200 !== http_response_code() || ( defined( 'DONOTCACHEPAGE' ) && DONOTCACHEPAGE ) || strlen( $html ) < 200 || false === stripos( $html, '</html>' ) ) {
			return;
		}
		foreach ( headers_list() as $header ) {
			if ( preg_match( '/^(set-cookie:|location:|cache-control:.*(no-store|private|no-cache))/i', $header ) || preg_match( '#^content-type:(?!\s*text/html)#i', $header ) ) {
				return;
			}
		}
		$dir = self::dir();
		if ( ! wp_mkdir_p( $dir ) ) {
			return;
		}
		if ( ! is_file( $dir . 'index.html' ) ) {
			file_put_contents( $dir . 'index.html', '' ); // phpcs:ignore WordPress.WP.AlternativeFunctions
		}
		$file = self::file();
		$temp = $file . '.' . wp_rand() . '.tmp';
		// Write to a side file first, so nobody is ever served half a page.
		if ( false !== file_put_contents( $temp, $html ) ) { // phpcs:ignore WordPress.WP.AlternativeFunctions
			rename( $temp, $file ); // phpcs:ignore WordPress.WP.AlternativeFunctions
		}
	}

	public static function purge() {
		foreach ( array( '*.html', '*.tmp' ) as $pattern ) {
			foreach ( (array) glob( self::dir() . $pattern ) as $file ) {
				if ( $file && 'index.html' !== basename( $file ) ) {
					@unlink( $file ); // phpcs:ignore
				}
			}
		}
	}

	public static function count() {
		return max( 0, count( (array) glob( self::dir() . '*.html' ) ) - ( is_file( self::dir() . 'index.html' ) ? 1 : 0 ) );
	}
}
