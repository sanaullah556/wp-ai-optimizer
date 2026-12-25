<?php
defined( 'ABSPATH' ) || exit;

/** Stores which optimizations are on, and remembers the previous choice for Undo. */
class WPAO_Settings {
	const OPTION   = 'wpao_features';
	const PREVIOUS = 'wpao_features_previous';
	const KEY_HASH = 'wpao_key_hash';

	/** The optimizations: label, help text, and whether one click turns them on. */
	public static function catalog() {
		return array(
			'lazyload'      => array( __( 'Lazy load', 'wp-ai-optimizer' ), __( 'Images and embeds further down the page load when the visitor scrolls to them.', 'wp-ai-optimizer' ), true ),
			'cache'         => array( __( 'Page cache', 'wp-ai-optimizer' ), __( 'Keeps a ready copy of each public page. Logged-in users, carts and checkouts are never cached.', 'wp-ai-optimizer' ), true ),
			'minify'        => array( __( 'Minify HTML', 'wp-ai-optimizer' ), __( 'Removes spare spaces and comments from the page code.', 'wp-ai-optimizer' ), true ),
			'heartbeat'     => array( __( 'Slower heartbeat', 'wp-ai-optimizer' ), __( 'WordPress checks in with the server once a minute instead of every few seconds.', 'wp-ai-optimizer' ), true ),
			'cleanup'       => array( __( 'Clean page head', 'wp-ai-optimizer' ), __( 'Removes the emoji script, the visible WordPress version and other unused tags.', 'wp-ai-optimizer' ), true ),
			'webp'          => array( __( 'WebP for new uploads', 'wp-ai-optimizer' ), __( 'New JPEG uploads get smaller WebP versions. Images already on the site do not change.', 'wp-ai-optimizer' ), true ),
			'browser_cache' => array( __( 'Browser cache and compression', 'wp-ai-optimizer' ), __( 'Adds rules to .htaccess so visitors reuse saved files. For Apache and LiteSpeed hosting.', 'wp-ai-optimizer' ), true ),
			'defer'         => array( __( 'Defer scripts', 'wp-ai-optimizer' ), __( 'Scripts stop holding up the page. Test menus, sliders and forms after turning this on.', 'wp-ai-optimizer' ), false ),
		);
	}

	public static function all() {
		$saved = get_option( self::OPTION, array() );
		$saved = is_array( $saved ) ? $saved : array();
		$out   = array();
		foreach ( array_keys( self::catalog_keys() ) as $key ) {
			$out[ $key ] = ! empty( $saved[ $key ] );
		}
		return $out;
	}

	/** Keys only, without translations, so it can run before WordPress has loaded a language. */
	private static function catalog_keys() {
		return array_fill_keys( array( 'lazyload', 'cache', 'minify', 'heartbeat', 'cleanup', 'webp', 'browser_cache', 'defer' ), true );
	}

	public static function on( $key ) {
		$all = self::all();
		return ! empty( $all[ $key ] );
	}

	public static function recommended() {
		$out = array();
		foreach ( self::catalog() as $key => $item ) {
			$out[ $key ] = $item[2];
		}
		return $out;
	}

	/**
	 * Saves a new set of choices and applies it.
	 *
	 * @param array $features Feature key => bool.
	 * @return string[] Notes for the person, such as a file that could not be changed.
	 */
	public static function save( array $features ) {
		$new = array();
		foreach ( array_keys( self::catalog_keys() ) as $key ) {
			$new[ $key ] = ! empty( $features[ $key ] );
		}
		$old = self::all();
		if ( $new !== $old ) {
			update_option( self::PREVIOUS, $old, false );
			update_option( self::OPTION, $new, true );
		}
		$notes = array();
		if ( $new['browser_cache'] !== $old['browser_cache'] || $new['browser_cache'] ) {
			if ( ! self::write_htaccess( $new['browser_cache'] ) && $new['browser_cache'] ) {
				// Show it as off, because it is not working here.
				$new['browser_cache'] = false;
				update_option( self::OPTION, $new, true );
				$notes[] = __( 'Browser cache rules were not added, because this hosting does not use .htaccess or the file is locked. Turn on browser cache in your hosting panel instead.', 'wp-ai-optimizer' );
			}
		}
		if ( $new['cache'] && ( defined( 'WP_CACHE' ) && WP_CACHE ) ) {
			$notes[] = __( 'Another cache plugin seems to be active. Use page cache in one plugin only.', 'wp-ai-optimizer' );
		}
		WPAO_Cache::purge();
		return $notes;
	}

	public static function can_undo() {
		return is_array( get_option( self::PREVIOUS, false ) );
	}

	public static function undo() {
		$previous = get_option( self::PREVIOUS, false );
		if ( ! is_array( $previous ) ) {
			return array();
		}
		$notes = self::save( $previous );
		delete_option( self::PREVIOUS );
		return $notes;
	}

	/** Creates a connection key. Only its hash is stored, so the key is shown once. */
	public static function create_key() {
		$key = 'wpao_' . wp_generate_password( 40, false, false );
		update_option( self::KEY_HASH, hash( 'sha256', $key ), false );
		return $key;
	}

	public static function key_matches( $key ) {
		$hash = get_option( self::KEY_HASH, '' );
		return is_string( $key ) && is_string( $hash ) && '' !== $hash && hash_equals( $hash, hash( 'sha256', $key ) );
	}

	private static function write_htaccess( $enable ) {
		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/misc.php';
		$file     = get_home_path() . '.htaccess';
		$software = isset( $_SERVER['SERVER_SOFTWARE'] ) ? sanitize_text_field( wp_unslash( $_SERVER['SERVER_SOFTWARE'] ) ) : '';
		if ( ! $enable && ! file_exists( $file ) ) {
			return true;
		}
		if ( $enable && ! preg_match( '/apache|litespeed/i', $software ) ) {
			return false;
		}
		$rules = array(
			'<IfModule mod_expires.c>',
			'ExpiresActive On',
			'ExpiresByType image/jpeg "access plus 6 months"',
			'ExpiresByType image/png "access plus 6 months"',
			'ExpiresByType image/gif "access plus 6 months"',
			'ExpiresByType image/webp "access plus 6 months"',
			'ExpiresByType image/avif "access plus 6 months"',
			'ExpiresByType image/svg+xml "access plus 6 months"',
			'ExpiresByType font/woff2 "access plus 6 months"',
			'ExpiresByType font/woff "access plus 6 months"',
			'ExpiresByType text/css "access plus 1 month"',
			'ExpiresByType text/javascript "access plus 1 month"',
			'ExpiresByType application/javascript "access plus 1 month"',
			'</IfModule>',
			'<IfModule mod_deflate.c>',
			'AddOutputFilterByType DEFLATE text/html text/css text/plain text/xml text/javascript application/javascript application/json application/xml image/svg+xml',
			'</IfModule>',
		);
		return (bool) insert_with_markers( $file, 'WP AI Optimizer', $enable ? $rules : array() );
	}

	public static function on_activate() {
		if ( false === get_option( self::OPTION ) ) {
			add_option( self::OPTION, array_fill_keys( array_keys( self::catalog_keys() ), false ) );
		} elseif ( self::on( 'browser_cache' ) ) {
			self::write_htaccess( true );
		}
	}

	public static function on_deactivate() {
		self::write_htaccess( false );
		WPAO_Cache::purge();
	}
}
