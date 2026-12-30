fn main() {
    #[cfg(all(windows, feature = "native-reader-contained-fixture"))]
    {
        println!("cargo:rerun-if-changed=src/native_reader_containment/wrapper.cpp");
        println!("cargo:rerun-if-changed=src/native_reader_containment/ordinary_controller.hpp");
        cc::Build::new()
            .cpp(true)
            .file("src/native_reader_containment/wrapper.cpp")
            .flag_if_supported("/std:c++17")
            .flag_if_supported("/EHsc")
            .compile("tsugi_reader_contained_fixture");
        for name in ["userenv", "advapi32", "bcrypt"] {
            println!("cargo:rustc-link-lib={name}");
        }
    }
}
