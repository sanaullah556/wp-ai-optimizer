<?php
defined( 'ABSPATH' ) || exit;

/** The connection to the WP AI Optimizer website. Off until the owner creates a key. */
class WPAO_Rest {
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
	}

	public static function routes() {
		$common = array( 'permission_callback' => array( __CLASS__, 'allowed' ) );
		register_rest_route( 'wpao/v1', '/status', $common + array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'status' ) ) );
		register_rest_route( 'wpao/v1', '/optimize', $common + array(
			'methods'  => 'POST',
			'callback' => array( __CLASS__, 'optimize' ),
			'args'     => array( 'features' => array( 'type' => 'array', 'items' => array( 'type' => 'string' ), 'required' => true ) ),
		) );
		register_rest_route( 'wpao/v1', '/restore', $common + array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'restore' ) ) );
	}

	/** The key can switch these optimizations on and off. It gives no other access to the site. */
	public static function allowed( WP_REST_Request $request ) {
		if ( WPAO_Settings::key_matches( $request->get_header( 'x_wpao_key' ) ) ) {
			return true;
		}
		return new WP_Error( 'wpao_denied', __( 'This connection key is not valid.', 'wp-ai-optimizer' ), array( 'status' => 401 ) );
	}

	private static function reply( $notes = array() ) {
		$response = new WP_REST_Response( array( 'features' => WPAO_Settings::all(), 'notes' => array_values( $notes ), 'can_undo' => WPAO_Settings::can_undo() ) );
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}

	public static function status() {
		return self::reply();
	}

	public static function optimize( WP_REST_Request $request ) {
		return self::reply( WPAO_Settings::save( array_fill_keys( (array) $request['features'], true ) ) );
	}

	public static function restore() {
		return self::reply( WPAO_Settings::undo() );
	}
}
