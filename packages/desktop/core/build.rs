fn main() {
    #[cfg(all(windows, feature = "native-reader-contained-fixture"))]
    {
        println!("cargo:rerun-if-changed=src/native_reader_containment/wrapper.cpp");
        println!("cargo:rerun-if-changed=src/native_reader_containment/ordinary_controller.hpp");
        println!("cargo:rerun-if-changed=src/native_reader_containment/persistent_generation.hpp");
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
    #[cfg(all(windows, feature = "native-reader"))]
    {
        for file in ["shared_runtime.cpp","native_source.cpp","shared_runtime.hpp","ordinary_controller.hpp","persistent_generation.hpp"] {
            println!("cargo:rerun-if-changed=src/native_reader_containment/{file}");
        }
        let mut native=cc::Build::new();
        #[cfg(feature = "native-reader-contained-fixture")]
        native.define("TSUGI_SCANCORE_NATIVE_QA",None);
        native.cpp(true)
            .file("src/native_reader_containment/shared_runtime.cpp")
            .file("src/native_reader_containment/native_source.cpp")
            .flag_if_supported("/std:c++17")
            .flag_if_supported("/EHsc")
            .compile("tsugi_reader_native_host");
        for name in ["userenv","advapi32","bcrypt"]{
            println!("cargo:rustc-link-lib={name}");
        }
    }
}
