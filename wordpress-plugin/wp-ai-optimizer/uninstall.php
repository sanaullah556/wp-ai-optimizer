<?php
defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

foreach ( array( 'wpao_features', 'wpao_features_previous', 'wpao_key_hash' ) as $wpao_option ) {
	delete_option( $wpao_option );
}
$wpao_dir = WP_CONTENT_DIR . '/cache/wpao/';
foreach ( (array) glob( $wpao_dir . '*' ) as $wpao_file ) {
	if ( is_file( $wpao_file ) ) {
		wp_delete_file( $wpao_file );
	}
}
if ( is_dir( $wpao_dir ) ) {
	rmdir( $wpao_dir ); // phpcs:ignore WordPress.WP.AlternativeFunctions
}
