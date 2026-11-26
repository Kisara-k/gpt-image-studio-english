// Release builds have no separate console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    gpt_image_studio_lib::run()
}
