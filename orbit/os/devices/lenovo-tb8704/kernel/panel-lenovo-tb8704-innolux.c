// SPDX-License-Identifier: GPL-2.0-only
// Innolux 8" 1200x1920 DSI video panel (Novatek NT51021B) of the Lenovo Tab 4 8 Plus (TB-8704).
// Init/off sequences, timings and DCS backlight generated with
// linux-mdss-dsi-panel-driver-generator from the tablet's own downstream device tree
// (qcom,mdss_dsi_innont51021b_1200p_video). Supplies and GPIOs added by hand from the
// downstream DSI controller node: vdd = L17 (VCI), vddio = L6, lab/ibb = vsp/vsn,
// reset GPIO 63, LCD enable GPIO 61 (qcom,mdss-dsi-lcden-ctrl), backlight enable GPIO 46.

#include <linux/backlight.h>
#include <linux/delay.h>
#include <linux/gpio/consumer.h>
#include <linux/mod_devicetable.h>
#include <linux/module.h>
#include <linux/regulator/consumer.h>

#include <drm/drm_mipi_dsi.h>
#include <drm/drm_modes.h>
#include <drm/drm_panel.h>
#include <drm/drm_probe_helper.h>

struct tb8704_innolux {
	struct drm_panel panel;
	struct mipi_dsi_device *dsi;
	struct regulator_bulk_data *supplies;
	struct gpio_desc *reset_gpio;
	struct gpio_desc *enable_gpio;
	struct gpio_desc *bl_enable_gpio;
};

static const struct regulator_bulk_data tb8704_innolux_supplies[] = {
	{ .supply = "vddio" },
	{ .supply = "vdd" },
	{ .supply = "vsp" },
	{ .supply = "vsn" },
};

static void tb8704_innolux_reset(struct tb8704_innolux *ctx)
{
	gpiod_set_value_cansleep(ctx->reset_gpio, 0);
	usleep_range(5000, 6000);
	gpiod_set_value_cansleep(ctx->reset_gpio, 1);
	usleep_range(10000, 11000);
	gpiod_set_value_cansleep(ctx->reset_gpio, 0);
	msleep(20);
}

static inline
struct tb8704_innolux *to_tb8704_innolux(struct drm_panel *panel)
{
	return container_of_const(panel, struct tb8704_innolux, panel);
}

static int tb8704_innolux_on(struct tb8704_innolux *ctx)
{
	struct mipi_dsi_multi_context dsi_ctx = { .dsi = ctx->dsi };

	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x8f, 0xa5);
	mipi_dsi_usleep_range(&dsi_ctx, 5000, 6000);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x01, 0x00);
	mipi_dsi_msleep(&dsi_ctx, 30);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x8f, 0xa5);
	mipi_dsi_usleep_range(&dsi_ctx, 1000, 2000);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x83, 0xaa);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x84, 0x11);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xa9, 0x4b);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x83, 0xbb);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x84, 0x22);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x90, 0xc0);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x91, 0x80);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x94, 0x68);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x95, 0x11);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x96, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x83, 0xcc);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x84, 0x33);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x90, 0x11);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x91, 0x92);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x92, 0x0a);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x93, 0x02);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x94, 0x08);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x95, 0x0c);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x96, 0x0a);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x97, 0x04);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x98, 0x03);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x83, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x84, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x9f, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x8c, 0x04);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfd, 0x53);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfa, 0x0e);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x83, 0xaa);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x84, 0x11);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc0, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc1, 0x02);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc2, 0x04);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc3, 0x0c);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc4, 0x17);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc5, 0x1e);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc6, 0x25);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc7, 0x2b);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc8, 0x30);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc9, 0x6e);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xca, 0x71);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcb, 0x83);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcc, 0x8b);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcd, 0x94);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xce, 0x91);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcf, 0x94);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd0, 0x82);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd1, 0x77);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd2, 0x75);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd3, 0x74);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd4, 0x66);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd5, 0x32);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd6, 0x37);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd7, 0x3b);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd8, 0x40);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd9, 0x44);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xda, 0x4a);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdb, 0x4c);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdc, 0x50);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdd, 0x54);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xde, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdf, 0x20);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe0, 0x26);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe1, 0x28);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe2, 0x2a);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe3, 0x32);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe4, 0x3d);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe5, 0x46);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe6, 0x4b);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe7, 0x51);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe8, 0x56);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe9, 0xb8);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xea, 0xb9);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xeb, 0xce);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xec, 0xd9);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xed, 0xe0);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xee, 0xde);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xef, 0xe0);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf0, 0xce);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf1, 0xc3);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf2, 0xc0);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf3, 0xc1);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf4, 0xb2);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf5, 0x4c);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf6, 0x4f);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf7, 0x4f);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf8, 0x50);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf9, 0x51);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfa, 0x51);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfb, 0x52);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfc, 0x54);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfd, 0x54);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfe, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xff, 0x20);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x83, 0xbb);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x84, 0x22);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc0, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc1, 0x0b);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc2, 0x14);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc3, 0x1c);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc4, 0x24);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc5, 0x2a);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc6, 0x30);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc7, 0x35);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc8, 0x3a);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc9, 0x81);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xca, 0x84);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcb, 0x95);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcc, 0xa0);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcd, 0xad);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xce, 0xb0);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcf, 0xb2);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd0, 0xad);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd1, 0xb3);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd2, 0xbe);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd3, 0xd0);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd4, 0xd0);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd5, 0x6f);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd6, 0x75);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd7, 0x7d);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd8, 0x84);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd9, 0x8a);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xda, 0x93);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdb, 0x9b);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdc, 0xa2);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdd, 0xa9);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xde, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdf, 0x20);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe0, 0x26);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe1, 0x31);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe2, 0x3a);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe3, 0x42);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe4, 0x4a);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe5, 0x52);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe6, 0x56);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe7, 0x5b);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe8, 0x60);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe9, 0xcb);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xea, 0xcc);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xeb, 0xe0);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xec, 0xee);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xed, 0xf9);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xee, 0xfd);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xef, 0xfe);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf0, 0xf9);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf1, 0xff);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf2, 0x09);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf3, 0x1d);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf4, 0x1c);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf5, 0x89);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf6, 0x8d);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf7, 0x91);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf8, 0x94);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf9, 0x97);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfa, 0x9a);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfb, 0xa1);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfc, 0xa6);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfd, 0xa9);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfe, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xff, 0x2e);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x83, 0xcc);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x84, 0x33);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc0, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc1, 0x05);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc2, 0x0b);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc3, 0x16);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc4, 0x22);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc5, 0x2b);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc6, 0x33);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc7, 0x39);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc8, 0x3e);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xc9, 0x89);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xca, 0x8e);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcb, 0xa2);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcc, 0xad);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcd, 0xb8);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xce, 0xbf);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xcf, 0xc2);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd0, 0xc3);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd1, 0xd5);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd2, 0xe9);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd3, 0x08);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd4, 0x12);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd5, 0x98);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd6, 0xa1);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd7, 0xac);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd8, 0xb7);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xd9, 0xc1);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xda, 0xcf);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdb, 0xdc);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdc, 0xea);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdd, 0xf8);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xde, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xdf, 0x2c);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe0, 0x26);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe1, 0x2b);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe2, 0x31);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe3, 0x3c);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe4, 0x48);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe5, 0x53);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe6, 0x59);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe7, 0x5f);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe8, 0x64);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xe9, 0xd3);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xea, 0xd6);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xeb, 0xed);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xec, 0xfb);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xed, 0x04);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xee, 0x0c);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xef, 0x0e);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf0, 0x0f);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf1, 0x21);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf2, 0x34);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf3, 0x55);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf4, 0x5e);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf5, 0xb2);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf6, 0xb9);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf7, 0xc0);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf8, 0xc7);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xf9, 0xce);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfa, 0xd6);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfb, 0xe2);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfc, 0xee);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfd, 0xf8);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xfe, 0xf0);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0xff, 0x2f);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x83, 0xbb);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x84, 0x22);
	mipi_dsi_msleep(&dsi_ctx, 120);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x95, 0x20);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x8f, 0x00);

	return dsi_ctx.accum_err;
}

static int tb8704_innolux_off(struct tb8704_innolux *ctx)
{
	struct mipi_dsi_multi_context dsi_ctx = { .dsi = ctx->dsi };

	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x8f, 0xa5);
	mipi_dsi_usleep_range(&dsi_ctx, 5000, 6000);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x83, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x84, 0x00);
	mipi_dsi_dcs_enter_sleep_mode_multi(&dsi_ctx);
	mipi_dsi_msleep(&dsi_ctx, 80);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x8f, 0x00);

	return dsi_ctx.accum_err;
}

static int tb8704_innolux_prepare(struct drm_panel *panel)
{
	struct tb8704_innolux *ctx = to_tb8704_innolux(panel);
	struct device *dev = &ctx->dsi->dev;
	int ret;

	ret = regulator_bulk_enable(ARRAY_SIZE(tb8704_innolux_supplies), ctx->supplies);
	if (ret < 0) {
		dev_err(dev, "Failed to enable regulators: %d\n", ret);
		return ret;
	}

	gpiod_set_value_cansleep(ctx->enable_gpio, 1);
	usleep_range(5000, 6000);
	tb8704_innolux_reset(ctx);

	ret = tb8704_innolux_on(ctx);
	if (ret < 0) {
		dev_err(dev, "Failed to initialize panel: %d\n", ret);
		gpiod_set_value_cansleep(ctx->reset_gpio, 1);
		gpiod_set_value_cansleep(ctx->enable_gpio, 0);
		regulator_bulk_disable(ARRAY_SIZE(tb8704_innolux_supplies), ctx->supplies);
		return ret;
	}

	gpiod_set_value_cansleep(ctx->bl_enable_gpio, 1);

	return 0;
}

static int tb8704_innolux_unprepare(struct drm_panel *panel)
{
	struct tb8704_innolux *ctx = to_tb8704_innolux(panel);
	struct device *dev = &ctx->dsi->dev;
	int ret;

	gpiod_set_value_cansleep(ctx->bl_enable_gpio, 0);

	ret = tb8704_innolux_off(ctx);
	if (ret < 0)
		dev_err(dev, "Failed to un-initialize panel: %d\n", ret);

	gpiod_set_value_cansleep(ctx->reset_gpio, 1);
	gpiod_set_value_cansleep(ctx->enable_gpio, 0);
	regulator_bulk_disable(ARRAY_SIZE(tb8704_innolux_supplies), ctx->supplies);

	return 0;
}

static const struct drm_display_mode tb8704_innolux_mode = {
	.clock = (1200 + 88 + 1 + 60) * (1920 + 35 + 1 + 25) * 60 / 1000,
	.hdisplay = 1200,
	.hsync_start = 1200 + 88,
	.hsync_end = 1200 + 88 + 1,
	.htotal = 1200 + 88 + 1 + 60,
	.vdisplay = 1920,
	.vsync_start = 1920 + 35,
	.vsync_end = 1920 + 35 + 1,
	.vtotal = 1920 + 35 + 1 + 25,
	.width_mm = 108,
	.height_mm = 172,
	.type = DRM_MODE_TYPE_DRIVER,
};

static int tb8704_innolux_get_modes(struct drm_panel *panel,
					struct drm_connector *connector)
{
	return drm_connector_helper_get_modes_fixed(connector, &tb8704_innolux_mode);
}

static const struct drm_panel_funcs tb8704_innolux_panel_funcs = {
	.prepare = tb8704_innolux_prepare,
	.unprepare = tb8704_innolux_unprepare,
	.get_modes = tb8704_innolux_get_modes,
};

/*
 * The NT51021B is not a DCS brightness controller: its PWM output (which drives the
 * external backlight chip enabled by GPIO 46) is page-0 register 0x9F. The generated
 * init sequence writes 0x9F = 0x00, and DCS 0x51 is ignored, so with the generated
 * DCS backlight the screen stayed dark (stage 2a on the tablet, 2026-12-17).
 * Same unlock (0x8f 0xa5) / page select (0x83, 0x84) / lock (0x8f 0x00) framing as the
 * vendor off sequence. The panel does not answer reads, so there is no get_brightness.
 */
static int tb8704_innolux_bl_update_status(struct backlight_device *bl)
{
	struct mipi_dsi_device *dsi = bl_get_data(bl);
	struct mipi_dsi_multi_context dsi_ctx = { .dsi = dsi };
	u8 level = backlight_get_brightness(bl);

	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x8f, 0xa5);
	mipi_dsi_usleep_range(&dsi_ctx, 1000, 2000);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x83, 0x00);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x84, 0x00);
	mipi_dsi_generic_write_multi(&dsi_ctx, (u8[]){ 0x9f, level }, 2);
	mipi_dsi_generic_write_seq_multi(&dsi_ctx, 0x8f, 0x00);

	return dsi_ctx.accum_err;
}

static const struct backlight_ops tb8704_innolux_bl_ops = {
	.update_status = tb8704_innolux_bl_update_status,
};

static struct backlight_device *
tb8704_innolux_create_backlight(struct mipi_dsi_device *dsi)
{
	struct device *dev = &dsi->dev;
	const struct backlight_properties props = {
		.type = BACKLIGHT_RAW,
		.brightness = 255,
		.max_brightness = 255,
	};

	return devm_backlight_device_register(dev, dev_name(dev), dev, dsi,
					      &tb8704_innolux_bl_ops, &props);
}

static int tb8704_innolux_probe(struct mipi_dsi_device *dsi)
{
	struct device *dev = &dsi->dev;
	struct tb8704_innolux *ctx;
	int ret;

	ctx = devm_drm_panel_alloc(dev, struct tb8704_innolux, panel,
				   &tb8704_innolux_panel_funcs,
				   DRM_MODE_CONNECTOR_DSI);
	if (IS_ERR(ctx))
		return PTR_ERR(ctx);

	ret = devm_regulator_bulk_get_const(dev, ARRAY_SIZE(tb8704_innolux_supplies),
					    tb8704_innolux_supplies, &ctx->supplies);
	if (ret < 0)
		return ret;

	/* stage 1 leaves the panel lit by the bootloader: start with everything asserted as-is */
	ctx->reset_gpio = devm_gpiod_get(dev, "reset", GPIOD_OUT_LOW);
	if (IS_ERR(ctx->reset_gpio))
		return dev_err_probe(dev, PTR_ERR(ctx->reset_gpio), "Failed to get reset-gpios\n");

	ctx->enable_gpio = devm_gpiod_get(dev, "enable", GPIOD_OUT_HIGH);
	if (IS_ERR(ctx->enable_gpio))
		return dev_err_probe(dev, PTR_ERR(ctx->enable_gpio), "Failed to get enable-gpios\n");

	ctx->bl_enable_gpio = devm_gpiod_get_optional(dev, "backlight-enable", GPIOD_OUT_HIGH);
	if (IS_ERR(ctx->bl_enable_gpio))
		return dev_err_probe(dev, PTR_ERR(ctx->bl_enable_gpio),
				     "Failed to get backlight-enable-gpios\n");

	ctx->dsi = dsi;
	mipi_dsi_set_drvdata(dsi, ctx);

	dsi->lanes = 4;
	dsi->format = MIPI_DSI_FMT_RGB888;
	dsi->mode_flags = MIPI_DSI_MODE_VIDEO | MIPI_DSI_MODE_VIDEO_BURST |
			  MIPI_DSI_MODE_VIDEO_HSE | MIPI_DSI_MODE_NO_EOT_PACKET |
			  MIPI_DSI_CLOCK_NON_CONTINUOUS | MIPI_DSI_MODE_LPM;

	ctx->panel.prepare_prev_first = true;

	ctx->panel.backlight = tb8704_innolux_create_backlight(dsi);
	if (IS_ERR(ctx->panel.backlight))
		return dev_err_probe(dev, PTR_ERR(ctx->panel.backlight),
				     "Failed to create backlight\n");

	drm_panel_add(&ctx->panel);

	ret = mipi_dsi_attach(dsi);
	if (ret < 0) {
		drm_panel_remove(&ctx->panel);
		return dev_err_probe(dev, ret, "Failed to attach to DSI host\n");
	}

	return 0;
}

static void tb8704_innolux_remove(struct mipi_dsi_device *dsi)
{
	struct tb8704_innolux *ctx = mipi_dsi_get_drvdata(dsi);
	int ret;

	ret = mipi_dsi_detach(dsi);
	if (ret < 0)
		dev_err(&dsi->dev, "Failed to detach from DSI host: %d\n", ret);

	drm_panel_remove(&ctx->panel);
}

static const struct of_device_id tb8704_innolux_of_match[] = {
	{ .compatible = "lenovo,tb8704-panel-innolux" },
	{ /* sentinel */ }
};
MODULE_DEVICE_TABLE(of, tb8704_innolux_of_match);

static struct mipi_dsi_driver tb8704_innolux_driver = {
	.probe = tb8704_innolux_probe,
	.remove = tb8704_innolux_remove,
	.driver = {
		.name = "panel-lenovo-tb8704-innolux",
		.of_match_table = tb8704_innolux_of_match,
	},
};
module_mipi_dsi_driver(tb8704_innolux_driver);

MODULE_DESCRIPTION("DRM driver for the Innolux NT51021B panel of the Lenovo Tab 4 8 Plus");
MODULE_LICENSE("GPL");
