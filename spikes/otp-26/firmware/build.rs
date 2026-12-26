fn main() {
    embuild::espidf::sysenv::output();
    if std::env::var_os("CARGO_FEATURE_QEMU").is_some() {
        println!("cargo:rustc-link-arg-bins=-Wl,--wrap=adc_calc_hw_calibration_code");
    }
}
