//! CLI entry point installed as <install-dir>\bin\gpt-image-studio.exe. See cli::command.
fn main() -> std::process::ExitCode {
    gpt_image_studio_lib::run_cli()
}
