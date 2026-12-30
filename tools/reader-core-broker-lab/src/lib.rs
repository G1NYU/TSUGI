// Compile the actual importable core module, not a copied implementation.
// Existing default ureq gzip features intentionally enabled as in the product.
#[path = "../../../packages/desktop/core/src/read_source_broker/mod.rs"]
mod read_source_broker;
