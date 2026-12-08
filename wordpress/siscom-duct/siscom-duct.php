<?php
/**
 * Plugin Name:       SISCOM Duct Size
 * Plugin URI:        https://siscom.vn/
 * Description:       Nhúng phần mềm SISCOM Duct Size (tính diện tích, khối lượng và thiết kế phụ kiện ống gió 3D) vào trang bằng shortcode [siscom_duct]. Tính diện tích tôn, khối lượng, mặt bích, xuất bản vẽ DXF và bảng khối lượng Excel.
 * Version:           1.0.3
 * Requires at least: 5.8
 * Requires PHP:      7.4
 * Author:            SISCOM
 * Author URI:        https://siscom.vn/
 * License:           Proprietary
 * Text Domain:       siscom-duct
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'SISCOM_DUCT_VERSION', '1.0.3' );

/**
 * Address of the bundled app (static HTML + JS + CSS in /app).
 *
 * @param bool $embed Whether the app should hide its own header and footer.
 */
function siscom_duct_app_url( $embed ) {
	$url = plugins_url( 'app/index.html', __FILE__ );
	$args = array( 'v' => SISCOM_DUCT_VERSION );
	if ( $embed ) {
		$args['embed'] = '1';
	}
	return add_query_arg( $args, $url );
}

/**
 * Normalises a CSS length from a shortcode attribute; falls back when it is not a plain length.
 *
 * @param string $value    Attribute value.
 * @param string $fallback Value used when $value is not allowed.
 */
function siscom_duct_css_length( $value, $fallback ) {
	$value = trim( (string) $value );
	if ( preg_match( '/^\d+(\.\d+)?(px|vh|svh|dvh|rem|em|%)$/', $value ) ) {
		return $value;
	}
	if ( preg_match( '/^calc\(\s*100(vh|svh|dvh)\s*-\s*\d+(px|rem)\s*\)$/', $value ) ) {
		return $value;
	}
	return $fallback;
}

/**
 * [siscom_duct height="calc(100vh - 120px)" min_height="680px" link="1"]
 *
 * - height:     chiều cao khung trên máy tính (mặc định calc(100vh - 120px)).
 * - min_height: chiều cao tối thiểu (mặc định 680px).
 * - link:       1 = hiện link "Mở toàn màn hình" dưới khung, 0 = ẩn.
 *
 * Trên điện thoại khung tự giãn theo nội dung, không có thanh cuộn lồng nhau.
 */
function siscom_duct_shortcode( $atts ) {
	$atts = shortcode_atts(
		array(
			'height'     => 'calc(100vh - 120px)',
			'min_height' => '680px',
			'link'       => '1',
		),
		$atts,
		'siscom_duct'
	);

	static $count = 0;
	$count++;
	$id = 'siscom-duct-' . $count;

	$height     = siscom_duct_css_length( $atts['height'], 'calc(100vh - 120px)' );
	$min_height = siscom_duct_css_length( $atts['min_height'], '680px' );

	wp_enqueue_script(
		'siscom-duct-embed',
		plugins_url( 'embed.js', __FILE__ ),
		array(),
		SISCOM_DUCT_VERSION,
		true
	);

	ob_start();
	?>
	<div class="siscom-duct-embed" style="width:100%;max-width:100%;margin:0 auto;">
		<iframe
			id="<?php echo esc_attr( $id ); ?>"
			class="siscom-duct-frame"
			src="<?php echo esc_url( siscom_duct_app_url( true ) ); ?>"
			title="<?php echo esc_attr__( 'SISCOM Duct Size – Tính diện tích và thiết kế phụ kiện ống gió 3D', 'siscom-duct' ); ?>"
			data-height="<?php echo esc_attr( $height ); ?>"
			style="display:block;width:100%;height:<?php echo esc_attr( $height ); ?>;min-height:<?php echo esc_attr( $min_height ); ?>;border:0;border-radius:18px;overflow:hidden;background:#eef3f6;box-shadow:0 10px 30px rgba(16,40,60,.08);"
			allow="fullscreen; clipboard-write"
			allowfullscreen
			loading="eager"
		></iframe>
		<?php if ( '0' !== (string) $atts['link'] ) : ?>
			<p class="siscom-duct-open" style="margin:10px 0 0;text-align:right;font-size:14px;">
				<a href="<?php echo esc_url( siscom_duct_app_url( false ) ); ?>" target="_blank" rel="noopener">
					<?php echo esc_html__( 'Mở toàn màn hình ↗', 'siscom-duct' ); ?>
				</a>
			</p>
		<?php endif; ?>
		<noscript><?php echo esc_html__( 'Vui lòng bật JavaScript để dùng phần mềm thiết kế ống gió.', 'siscom-duct' ); ?></noscript>
	</div>
	<?php
	return ob_get_clean();
}
add_shortcode( 'siscom_duct', 'siscom_duct_shortcode' );
add_shortcode( 'siscom_duct_size', 'siscom_duct_shortcode' );

/**
 * Link to the full-screen app from the Plugins screen.
 */
function siscom_duct_action_links( $links ) {
	$links[] = '<a href="' . esc_url( siscom_duct_app_url( false ) ) . '" target="_blank" rel="noopener">' . esc_html__( 'Mở phần mềm', 'siscom-duct' ) . '</a>';
	return $links;
}
add_filter( 'plugin_action_links_' . plugin_basename( __FILE__ ), 'siscom_duct_action_links' );
