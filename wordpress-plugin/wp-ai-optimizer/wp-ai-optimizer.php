<?php
/**
 * Plugin Name:       WP AI Optimizer
 * Description:       Speeds up WordPress with lazy load, page cache, HTML minify, a slower heartbeat and more. Connects to the WP AI Optimizer website for one-click optimization.
 * Version:           1.0.0
 * Requires at least: 6.3
 * Requires PHP:      7.4
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       wp-ai-optimizer
 */

defined( 'ABSPATH' ) || exit;

define( 'WPAO_VERSION', '1.0.0' );
define( 'WPAO_FILE', __FILE__ );
define( 'WPAO_DIR', plugin_dir_path( __FILE__ ) );

require WPAO_DIR . 'includes/class-wpao-settings.php';
require WPAO_DIR . 'includes/class-wpao-cache.php';
require WPAO_DIR . 'includes/class-wpao-frontend.php';
require WPAO_DIR . 'includes/class-wpao-rest.php';

// Serve a saved copy as early as a normal plugin can.
WPAO_Cache::maybe_serve();

WPAO_Cache::init();
WPAO_Frontend::init();
WPAO_Rest::init();

if ( is_admin() ) {
	require WPAO_DIR . 'includes/class-wpao-admin.php';
	WPAO_Admin::init();
}

register_activation_hook( __FILE__, array( 'WPAO_Settings', 'on_activate' ) );
register_deactivation_hook( __FILE__, array( 'WPAO_Settings', 'on_deactivate' ) );
