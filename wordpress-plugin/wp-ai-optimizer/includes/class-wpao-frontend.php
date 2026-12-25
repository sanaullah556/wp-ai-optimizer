<?php
defined( 'ABSPATH' ) || exit;

/** The optimizations visitors notice. */
class WPAO_Frontend {
	private static $cacheable = false;

	public static function init() {
		add_action( 'template_redirect', array( __CLASS__, 'start' ), 0 );
		if ( WPAO_Settings::on( 'heartbeat' ) ) {
			add_filter( 'heartbeat_settings', array( __CLASS__, 'slow_heartbeat' ), 99 );
		}
		if ( WPAO_Settings::on( 'webp' ) ) {
			add_filter( 'image_editor_output_format', array( __CLASS__, 'webp' ) );
		}
		if ( WPAO_Settings::on( 'cleanup' ) ) {
			add_action( 'init', array( __CLASS__, 'clean_head' ) );
		}
		if ( WPAO_Settings::on( 'defer' ) ) {
			add_action( 'wp_enqueue_scripts', array( __CLASS__, 'defer_scripts' ), 9999 );
			add_action( 'wp_footer', array( __CLASS__, 'defer_scripts' ), 19 );
		}
	}

	public static function slow_heartbeat( $settings ) {
		$settings['interval'] = 60;
		return $settings;
	}

	public static function webp( $formats ) {
		if ( wp_image_editor_supports( array( 'mime_type' => 'image/webp' ) ) ) {
			$formats['image/jpeg'] = 'image/webp';
		}
		return $formats;
	}

	public static function clean_head() {
		remove_action( 'wp_head', 'print_emoji_detection_script', 7 );
		remove_action( 'wp_print_styles', 'print_emoji_styles' );
		remove_action( 'wp_enqueue_scripts', 'wp_enqueue_emoji_styles' );
		add_filter( 'emoji_svg_url', '__return_false' );
		remove_action( 'wp_head', 'wp_generator' );
		remove_action( 'wp_head', 'rsd_link' );
		remove_action( 'wp_head', 'wlwmanifest_link' );
		remove_action( 'wp_head', 'wp_shortlink_wp_head' );
	}

	/** Uses the WordPress "strategy" setting, which keeps scripts in the right order. */
	public static function defer_scripts() {
		if ( is_admin() || is_customize_preview() ) {
			return;
		}
		$skip = (array) apply_filters( 'wpao_defer_exclude', array( 'jquery', 'jquery-core', 'jquery-migrate' ) );
		foreach ( wp_scripts()->registered as $handle => $script ) {
			if ( ! $script->src || in_array( $handle, $skip, true ) || ! empty( $script->extra['strategy'] ) ) {
				continue;
			}
			wp_script_add_data( $handle, 'strategy', 'defer' );
		}
	}

	public static function start() {
		if ( is_admin() || is_feed() || is_robots() || is_trackback() || is_customize_preview() || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
			return;
		}
		self::$cacheable = WPAO_Cache::page_allowed();
		if ( ! headers_sent() ) {
			header( 'X-WPAO: ' . WPAO_VERSION );
			if ( self::$cacheable ) {
				header( 'X-WPAO-Cache: MISS' );
			}
		}
		if ( self::$cacheable || WPAO_Settings::on( 'lazyload' ) || WPAO_Settings::on( 'minify' ) ) {
			ob_start( array( __CLASS__, 'finish' ) );
		}
	}

	public static function finish( $html ) {
		if ( false === stripos( $html, '<html' ) || false === stripos( $html, '</html>' ) ) {
			return $html;
		}
		if ( WPAO_Settings::on( 'lazyload' ) ) {
			$html = self::lazy_load( $html );
		}
		if ( WPAO_Settings::on( 'minify' ) ) {
			$html = self::minify( $html );
		}
		if ( self::$cacheable ) {
			WPAO_Cache::store( $html );
		}
		return $html;
	}

	/** Leaves the first three images alone, because they are usually on the first screen. */
	public static function lazy_load( $html ) {
		$tags  = new WP_HTML_Tag_Processor( $html );
		$count = 0;
		while ( $tags->next_tag() ) {
			$name = $tags->get_tag();
			if ( 'IMG' !== $name && 'IFRAME' !== $name ) {
				continue;
			}
			if ( 'IMG' === $name && ++$count <= 3 ) {
				continue;
			}
			if ( null !== $tags->get_attribute( 'loading' ) || null !== $tags->get_attribute( 'data-no-lazy' ) || 'high' === $tags->get_attribute( 'fetchpriority' ) ) {
				continue;
			}
			if ( false !== strpos( (string) $tags->get_attribute( 'class' ), 'skip-lazy' ) ) {
				continue;
			}
			$tags->set_attribute( 'loading', 'lazy' );
		}
		return $tags->get_updated_html();
	}

	/** Shortens runs of white space. Code, text boxes and preformatted text stay as they are. */
	public static function minify( $html ) {
		$parts = preg_split( '#(<(pre|textarea|script|style)\b[^>]*>.*?</\2\s*>|<!--\[if.*?<!\[endif\]-->)#is', $html, -1, PREG_SPLIT_DELIM_CAPTURE );
		if ( ! is_array( $parts ) ) {
			return $html;
		}
		$out   = '';
		$count = count( $parts );
		// The pattern has two groups, so parts repeat as: text, kept block, tag name.
		for ( $i = 0; $i < $count; $i += 3 ) {
			$text = preg_replace( '/<!--(?![\[!$\/#]|\s*(?:\/?wp:|noptimize)).*?-->/s', '', $parts[ $i ] );
			$text = null === $text ? $parts[ $i ] : $text;
			$tidy = preg_replace( array( '/[ \t\r\f]*\n\s*/', '/[ \t]{2,}/' ), array( "\n", ' ' ), $text );
			$out .= ( null === $tidy ? $text : $tidy ) . ( isset( $parts[ $i + 1 ] ) ? $parts[ $i + 1 ] : '' );
		}
		return $out;
	}
}
